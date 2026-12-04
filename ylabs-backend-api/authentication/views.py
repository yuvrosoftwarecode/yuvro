from rest_framework import generics, status, viewsets, permissions
from rest_framework.response import Response
from rest_framework.decorators import api_view, permission_classes, action
from rest_framework.permissions import IsAuthenticated
from .permissions import IsAdminUser
from django.contrib.auth import get_user_model
from .models import College, Department, Profile
from .serializers import (
    UserSerializer,
    CollegeSerializer,
    DepartmentSerializer,
    ProfileDetailSerializer,
)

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
