from rest_framework import generics, status, viewsets, permissions
from rest_framework.response import Response
from rest_framework.decorators import api_view, permission_classes, action
from rest_framework.permissions import IsAuthenticated
from .permissions import (
    IsAdminOrCollegeAdmin,
    IsAdminUser,
    IsCollegeUser,
)
from django.contrib.auth import get_user_model
from .models import College, CollegeMember, Department, Profile, get_user_college
from .serializers import (
    UserSerializer,
    CollegeMemberSerializer,
    CollegeSerializer,
    CollegeUserProvisionSerializer,
    DepartmentSerializer,
    ProfileDetailSerializer,
)
from .services import provision_or_assign_college_user, sync_role_in_yhub

User = get_user_model()

@api_view(['GET', 'PUT', 'PATCH'])
@permission_classes([IsAuthenticated])
def user_info_view(request):
    if request.method == 'GET':
        serializer = UserSerializer(request.user)
        return Response(serializer.data)
    
    serializer = UserSerializer(request.user, data=request.data, partial=True)
    if serializer.is_valid():
        serializer.save()
        return Response(serializer.data)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsAdminUser])
def sync_shadow_user(request):
    data = request.data
    user_id = data.get("id")
    if not user_id:
        return Response({"error": "User ID is required"}, status=status.HTTP_400_BAD_REQUEST)

    email = data.get("email", "")
    username = data.get("username", email or str(user_id))
    first_name = data.get("first_name", "")
    last_name = data.get("last_name", "")
    roles = data.get("roles", {})
    password_hash = data.get("password_hash")
    is_active = data.get("is_active", True)
    
    local_role = roles.get("ylabs", "student")

    defaults = {
        "username": username,
        "email": email,
        "first_name": first_name,
        "last_name": last_name,
        "role": local_role,
        "is_active": is_active,
        "is_staff": (local_role == "admin"),
        "is_superuser": (local_role == "admin"),
    }

    existing_user = User.objects.filter(email=email).first()
    if existing_user and str(existing_user.id) != str(user_id):                 
        existing_user.delete()

    user, created = User.objects.update_or_create(
        id=user_id,
        defaults=defaults
    )

    if password_hash:
        user.password = password_hash
        user.save(update_fields=["password"])
    else:
        user.set_unusable_password()

    if local_role == "recruiter":
        from recruiter.models import Company, CompanyRecruiter
        if not CompanyRecruiter.objects.filter(user=user).exists():
            default_company, _ = Company.objects.get_or_create(
                name="Yuvro",
                defaults={"domain": "yuvro.com", "created_by": user}
            )
            CompanyRecruiter.objects.create(
                user=user,
                company=default_company,
                is_self_signup=False,
                created_by=user
            )

    return Response({"status": "success", "created": created})


from rest_framework.pagination import PageNumberPagination

class CustomPageNumberPagination(PageNumberPagination):
    page_size = 20
    page_size_query_param = 'page_size'
    max_page_size = 100

from django.db.models import Q

@api_view(["GET"])
@permission_classes([IsAdminUser])
def get_all_users(request):
    users = User.objects.select_related("profile", "profile__college").all().order_by('-date_joined')
    
    search = request.GET.get('search', '').strip()
    if search:
        users = users.filter(
            Q(first_name__icontains=search) | 
            Q(last_name__icontains=search) | 
            Q(email__icontains=search) | 
            Q(username__icontains=search)
        )
        
    role = request.GET.get('role', '').strip()
    if role and role.lower() != 'all':
        users = users.filter(role__iexact=role)

    paginator = CustomPageNumberPagination()
    paginated_users = paginator.paginate_queryset(users, request)

    result = []
    for u in paginated_users:
        college_name = None
        if hasattr(u, "profile"):
            college_name = (
                u.profile.college.name if u.profile.college else u.profile.college_other
            )
        result.append({
            "id": str(u.id),
            "username": u.username,
            "email": u.email,
            "first_name": u.first_name,
            "last_name": u.last_name,
            "role": u.role,
            "is_active": u.is_active,
            "date_joined": u.date_joined,
            "last_login": u.last_login,
            "college": college_name,
        })
    response = paginator.get_paginated_response(result)
    
    # Add stats to the response
    response.data['stats'] = {
        'total': users.count(),
        'active': users.filter(is_active=True).count(),
        'admins': users.filter(role='admin').count(),
        'suspended': users.filter(is_active=False).count(),
    }
    
    return response


class ProfileDetailView(generics.RetrieveUpdateAPIView):
    queryset = Profile.objects.all()
    serializer_class = ProfileDetailSerializer
    permission_classes = [IsAuthenticated]

    def get_object(self):
        profile, _ = Profile.objects.get_or_create(user=self.request.user)
        return profile


class CollegeViewSet(viewsets.ModelViewSet):
    queryset = College.objects.all().order_by("name")
    serializer_class = CollegeSerializer

    def get_permissions(self):
        if self.action in ["list", "retrieve", "create"]:
            return [permissions.IsAuthenticated()]
        if self.action == "my_college":
            return [IsCollegeUser()]
        if self.action in ["members", "remove_member", "eligible_users"]:
            return [IsAdminOrCollegeAdmin()]
        return [IsAdminUser()]

    def get_queryset(self):
        queryset = super().get_queryset()
        verification_status = self.request.query_params.get("verification_status")
        if verification_status and verification_status != "all":
            queryset = queryset.filter(verification_status=verification_status)
        search = self.request.query_params.get("search", "").strip()
        if search:
            queryset = queryset.filter(name__icontains=search)
        return queryset

    def perform_create(self, serializer):
        user = self.request.user
        if user.is_staff or user.is_admin():
            vstatus = serializer.validated_data.get("verification_status") or "approved"
            serializer.save(verification_status=vstatus)
        else:
            serializer.save(verification_status="pending", college_email_regex="")

    @action(detail=True, methods=["post"], permission_classes=[IsAdminUser])
    def approve(self, request, pk=None):
        college = self.get_object()
        college.verification_status = "approved"
        college.save()
        return Response({"status": "approved"})

    @action(detail=True, methods=["post"], permission_classes=[IsAdminUser])
    def reject(self, request, pk=None):
        college = self.get_object()
        college.verification_status = "rejected"
        college.save()
        return Response({"status": "rejected"})

    def _provision_member(self, request, college, role):
        ser = CollegeUserProvisionSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        try:
            _, membership, created = provision_or_assign_college_user(
                college=college,
                email=data["email"],
                role=role,
                first_name=data.get("first_name", ""),
                last_name=data.get("last_name", ""),
                username=data.get("username") or None,
                password=data.get("password") or None,
                created_by=request.user,
            )
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as exc:
            return Response({"error": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)
        return Response(
            CollegeMemberSerializer(membership).data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    def _deactivate_member(self, college, member):
        user = member.user
        member.delete()
        try:
            from clubs.models import StudentClubMember
            StudentClubMember.objects.filter(club__college=college, user=user).delete()
        except Exception:
            pass
        remaining = CollegeMember.objects.filter(user=user, is_active=True).first()
        if remaining:
            if user.role != remaining.role:
                user.role = remaining.role
                user.save(update_fields=["role"])
                try:
                    sync_role_in_yhub(email=user.email, user_id=str(user.id), role=remaining.role)
                except Exception:
                    pass
        elif user.is_college_user():
            user.role = "student"
            user.save(update_fields=["role"])
            try:
                sync_role_in_yhub(email=user.email, user_id=str(user.id), role="student")
            except Exception:
                pass

    @action(detail=True, methods=["get", "post"], url_path="admins", permission_classes=[IsAdminUser])
    def admins(self, request, pk=None):
        college = self.get_object()
        if request.method == "GET":
            members = CollegeMember.objects.filter(
                college=college,
                role=CollegeMember.ROLE_COLLEGE_ADMIN,
                is_active=True,
            ).select_related("user", "college")
            return Response(CollegeMemberSerializer(members, many=True).data)
        return self._provision_member(request, college, CollegeMember.ROLE_COLLEGE_ADMIN)

    @action(
        detail=True,
        methods=["delete"],
        url_path=r"admins/(?P<member_id>[^/.]+)",
        permission_classes=[IsAdminUser],
    )
    def remove_admin(self, request, pk=None, member_id=None):
        college = self.get_object()
        member = CollegeMember.objects.filter(
            id=member_id,
            college=college,
            role=CollegeMember.ROLE_COLLEGE_ADMIN,
        ).select_related("user").first()
        if not member:
            return Response({"error": "College admin not found."}, status=status.HTTP_404_NOT_FOUND)
        self._deactivate_member(college, member)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(
        detail=True,
        methods=["get", "post"],
        url_path="members",
        permission_classes=[IsAdminOrCollegeAdmin],
    )
    def members(self, request, pk=None):
        college = self.get_object()
        if not request.user.is_admin():
            my_col = get_user_college(request.user)
            if not my_col or my_col.id != college.id:
                return Response({"error": "Forbidden"}, status=status.HTTP_403_FORBIDDEN)

        if request.method == "GET":
            qs = CollegeMember.objects.filter(college=college, is_active=True).select_related(
                "user", "college"
            )
            role_param = request.query_params.get("role")
            if role_param and role_param != "all":
                qs = qs.filter(role=role_param)
            search = request.query_params.get("search", "").strip()
            if search:
                qs = qs.filter(
                    Q(user__email__icontains=search)
                    | Q(user__first_name__icontains=search)
                    | Q(user__last_name__icontains=search)
                    | Q(user__username__icontains=search)
                )
            return Response(CollegeMemberSerializer(qs, many=True).data)

        requested_role = request.data.get("role") or CollegeMember.ROLE_CLUB_MEMBER
        if not request.user.is_admin() and requested_role == CollegeMember.ROLE_COLLEGE_ADMIN:
            return Response(
                {"error": "Only platform admins can assign college_admin role."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return self._provision_member(request, college, requested_role)

    @action(
        detail=True,
        methods=["delete"],
        url_path=r"members/(?P<member_id>[^/.]+)",
        permission_classes=[IsAdminOrCollegeAdmin],
    )
    def remove_member(self, request, pk=None, member_id=None):
        college = self.get_object()
        if not request.user.is_admin():
            my_col = get_user_college(request.user)
            if not my_col or my_col.id != college.id:
                return Response({"error": "Forbidden"}, status=status.HTTP_403_FORBIDDEN)

        member = CollegeMember.objects.filter(id=member_id, college=college).select_related("user").first()
        if not member:
            return Response({"error": "Member not found."}, status=status.HTTP_404_NOT_FOUND)
        if not request.user.is_admin() and member.role == CollegeMember.ROLE_COLLEGE_ADMIN:
            return Response(
                {"error": "Only platform admins can remove college_admin users."},
                status=status.HTTP_403_FORBIDDEN,
            )
        self._deactivate_member(college, member)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(
        detail=True,
        methods=["get"],
        url_path="eligible-users",
        permission_classes=[IsAdminOrCollegeAdmin],
    )
    def eligible_users(self, request, pk=None):
        college = self.get_object()
        if not request.user.is_admin():
            my_col = get_user_college(request.user)
            if not my_col or my_col.id != college.id:
                return Response({"error": "Forbidden"}, status=status.HTTP_403_FORBIDDEN)

        qs = (
            User.objects.filter(
                is_active=True,
                is_guest_user=False,
                is_superuser=False,
                role__in=["student", "college_club_head", "college_club_member"],
            )
            .filter(
                Q(profile__college=college)
                | Q(college_memberships__college=college, college_memberships__is_active=True)
            )
            .exclude(
                Q(college_memberships__is_active=True)
                & ~Q(college_memberships__college=college)
            )
            .distinct()
            .order_by("first_name", "last_name", "email")
        )
        search = (request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(
                Q(email__icontains=search)
                | Q(first_name__icontains=search)
                | Q(last_name__icontains=search)
                | Q(username__icontains=search)
            )
        result = [
            {
                "id": str(u.id),
                "email": u.email,
                "username": u.username,
                "first_name": u.first_name,
                "last_name": u.last_name,
                "full_name": f"{u.first_name} {u.last_name}".strip() or u.username or u.email,
                "role": u.role,
            }
            for u in qs[:100]
        ]
        return Response(result)

    @action(
        detail=False,
        methods=["get"],
        url_path="my-college",
        permission_classes=[IsCollegeUser],
    )
    def my_college(self, request):
        college = get_user_college(request.user)
        if not college:
            return Response(
                {"error": "No college associated with your account."},
                status=status.HTTP_404_NOT_FOUND,
            )
        membership = CollegeMember.objects.filter(
            user=request.user, college=college, is_active=True
        ).select_related("user", "college").first()

        from clubs.models import StudentClub
        from assessment.models import Contest, ContestRegistration

        club_heads_count = CollegeMember.objects.filter(
            college=college, role=CollegeMember.ROLE_CLUB_HEAD, is_active=True
        ).count()
        club_members_count = CollegeMember.objects.filter(
            college=college, role=CollegeMember.ROLE_CLUB_MEMBER, is_active=True
        ).count()
        clubs_count = StudentClub.objects.filter(college=college).count()
        contests_qs = Contest.objects.filter(
            Q(allowed_colleges=college) | Q(club__college=college)
        ).distinct()
        contests_count = contests_qs.count()
        referral_registrations_count = ContestRegistration.objects.filter(
            Q(contest__allowed_colleges=college) | Q(contest__club__college=college),
            referred_by__isnull=False,
        ).distinct().count()

        return Response(
            {
                "college": CollegeSerializer(college).data,
                "membership": CollegeMemberSerializer(membership).data if membership else None,
                "stats": {
                    "clubs_count": clubs_count,
                    "club_heads_count": club_heads_count,
                    "club_members_count": club_members_count,
                    "contests_count": contests_count,
                    "referral_registrations_count": referral_registrations_count,
                },
            }
        )


class DepartmentViewSet(viewsets.ModelViewSet):
    queryset = Department.objects.all().order_by("name")
    serializer_class = DepartmentSerializer

    def get_permissions(self):
        if self.action in ["list", "retrieve", "create"]:
            return [permissions.IsAuthenticated()]
        return [IsAdminUser()]

    def get_queryset(self):
        queryset = super().get_queryset()
        verification_status = self.request.query_params.get("verification_status")
        if verification_status:
            queryset = queryset.filter(verification_status=verification_status)
        return queryset

    def perform_create(self, serializer):
        user = self.request.user
        if user.is_staff or getattr(user, "role", "") == "admin":
            serializer.save(verification_status="approved")
        else:
            serializer.save(verification_status="pending")

    @action(detail=True, methods=["post"], permission_classes=[IsAdminUser])
    def approve(self, request, pk=None):
        dept = self.get_object()
        dept.verification_status = "approved"
        dept.save()
        return Response({"status": "approved"})

    @action(detail=True, methods=["post"], permission_classes=[IsAdminUser])
    def reject(self, request, pk=None):
        dept = self.get_object()
        dept.verification_status = "rejected"
        dept.save()
        return Response({"status": "rejected"})
