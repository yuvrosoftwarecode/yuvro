from datetime import timedelta

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email as django_validate_email
from django.db import transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from authentication.models import CollegeMember, get_user_college
from authentication.permissions import IsAdminOrCollegeAdmin, IsAdminUser, IsCollegeUser
from authentication.services import provision_or_assign_college_user, sync_role_in_yhub

from .models import ClubInvitationStatus, StudentClub, StudentClubInvitation, StudentClubMember
from .serializers import (
    AddClubMemberSerializer,
    InviteClubMemberSerializer,
    StudentClubInvitationSerializer,
    StudentClubMemberSerializer,
    StudentClubSerializer,
    _format_user_summary,
)
from .services import (
    check_account_for_club_invite,
    get_signup_url,
    send_club_invitation_email,
)

User = get_user_model()


class StudentClubViewSet(viewsets.ModelViewSet):
    """Admin and College Admin CRUD and membership/invitation management for Clubs."""

    serializer_class = StudentClubSerializer
    permission_classes = [IsAuthenticated, IsAdminUser]

    def get_permissions(self):
        if self.action in ["list", "retrieve"]:
            return [IsAuthenticated(), IsCollegeUser()] if (
                getattr(self.request.user, "is_authenticated", False)
                and self.request.user.is_college_user()
            ) else [IsAuthenticated(), IsAdminUser()]
        if self.action == "members" and self.request.method == "GET":
            if getattr(self.request.user, "is_authenticated", False) and self.request.user.is_college_user():
                return [IsAuthenticated(), IsCollegeUser()]
            return [IsAuthenticated(), IsAdminUser()]
        if self.action in [
            "create",
            "update",
            "partial_update",
            "destroy",
            "summary",
            "members",
            "remove_member",
            "assign_college_member",
            "assign_club_head",
            "assign_club_members",
        ]:
            return [IsAuthenticated(), IsAdminOrCollegeAdmin()]
        return [IsAuthenticated(), IsAdminUser()]

    def get_queryset(self):
        qs = StudentClub.objects.annotate(
            member_count=Count("members", distinct=True),
            head_count=Count(
                "members",
                filter=Q(members__role=StudentClubMember.ROLE_CLUB_HEAD),
                distinct=True,
            ),
            club_member_count=Count(
                "members",
                filter=Q(
                    members__role__in=[
                        StudentClubMember.ROLE_CLUB_MEMBER,
                        StudentClubMember.ROLE_MEMBER,
                    ]
                ),
                distinct=True,
            ),
            pending_invitations_count=Count(
                "invitations",
                filter=Q(invitations__status=ClubInvitationStatus.PENDING),
                distinct=True,
            ),
        ).select_related("created_by", "college")

        user = self.request.user
        if user.is_authenticated and not (user.is_admin() or user.is_staff or user.is_superuser):
            college = get_user_college(user)
            if college:
                qs = qs.filter(college=college)
            else:
                qs = qs.none()

        college_id = (self.request.query_params.get("college_id") or "").strip()
        if college_id:
            qs = qs.filter(college_id=college_id)

        scope = (self.request.query_params.get("scope") or "").strip().lower()
        if scope == "global":
            qs = qs.filter(college__isnull=True)
        elif scope == "college":
            qs = qs.filter(college__isnull=False)

        search = (self.request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(Q(name__icontains=search) | Q(description__icontains=search))
        return qs.order_by("-created_at")

    def perform_create(self, serializer):
        user = self.request.user
        if user.is_college_admin() and not user.is_admin():
            college = get_user_college(user)
            if not college:
                from rest_framework.exceptions import ValidationError
                raise ValidationError({"college": "No college is associated with your college admin account."})
            serializer.save(created_by=user, college=college)
            return
        serializer.save(created_by=user)

    @action(detail=False, methods=["get"])
    def summary(self, request):
        clubs_qs = self.get_queryset()
        members_qs = StudentClubMember.objects.filter(club__in=clubs_qs)
        invitations_qs = StudentClubInvitation.objects.filter(
            club__in=clubs_qs,
            status=ClubInvitationStatus.PENDING,
        )
        return Response(
            {
                "total_clubs": clubs_qs.count(),
                "active_clubs": clubs_qs.filter(is_active=True).count(),
                "total_members": members_qs.count(),
                "pending_invitations": invitations_qs.count(),
            }
        )

    @action(detail=True, methods=["get", "post"], url_path="members")
    def members(self, request, pk=None):
        club = self.get_object()

        if request.method == "GET":
            members_qs = (
                StudentClubMember.objects.filter(club=club)
                .select_related("user", "user__profile", "user__profile__college", "added_by")
                .order_by("-joined_at")
            )
            search = (request.query_params.get("search") or "").strip()
            if search:
                members_qs = members_qs.filter(
                    Q(user__email__icontains=search)
                    | Q(user__username__icontains=search)
                    | Q(user__first_name__icontains=search)
                    | Q(user__last_name__icontains=search)
                )
            serializer = StudentClubMemberSerializer(members_qs, many=True)
            return Response(serializer.data)

        serializer = AddClubMemberSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        target_users = []
        if data.get("user_ids"):
            target_users = list(
                User.objects.filter(id__in=data["user_ids"], is_guest_user=False)
            )
            if len(target_users) != len(set(data["user_ids"])):
                return Response(
                    {"detail": "One or more selected users were not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
        elif data.get("user_id"):
            user = User.objects.filter(id=data["user_id"], is_guest_user=False).first()
            if not user:
                return Response(
                    {"detail": "User not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            target_users = [user]
        elif data.get("email"):
            user = User.objects.filter(email__iexact=data["email"], is_guest_user=False).first()
            if not user:
                return Response(
                    {
                        "code": "ACCOUNT_NOT_FOUND",
                        "detail": (
                            f"No account exists for {data['email']}. "
                            "Ask the user to create an account before adding them."
                        ),
                        "signup_url": get_signup_url(),
                    },
                    status=status.HTTP_404_NOT_FOUND,
                )
            target_users = [user]

        non_students = [u.email for u in target_users if u.role != "student"]
        if non_students:
            return Response(
                {
                    "code": "NOT_STUDENT",
                    "detail": (
                        "Only users with the student role can be added to a club. "
                        f"Ineligible: {', '.join(non_students)}"
                    ),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        existing_ids = set(
            StudentClubMember.objects.filter(
                club=club, user__in=target_users
            ).values_list("user_id", flat=True)
        )
        if len(target_users) == 1 and target_users[0].id in existing_ids:
            return Response(
                {"detail": "This student is already a member of the club."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        created_members = []
        with transaction.atomic():
            for user in target_users:
                if user.id in existing_ids:
                    continue
                member = StudentClubMember.objects.create(
                    club=club,
                    user=user,
                    added_by=request.user,
                )
                created_members.append(member)
                # Fulfill any pending invitation for this student on this club
                StudentClubInvitation.objects.filter(
                    club=club,
                    email__iexact=user.email,
                    status=ClubInvitationStatus.PENDING,
                ).update(
                    status=ClubInvitationStatus.ACCEPTED,
                    invited_user=user,
                    responded_at=timezone.now(),
                )

        response_serializer = StudentClubMemberSerializer(created_members, many=True)
        return Response(
            {
                "added_count": len(created_members),
                "skipped_count": len(existing_ids),
                "members": response_serializer.data,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["delete"], url_path=r"members/(?P<member_id>[^/.]+)")
    def remove_member(self, request, pk=None, member_id=None):
        club = self.get_object()
        member = get_object_or_404(StudentClubMember, id=member_id, club=club)
        user = member.user
        member.delete()

        if club.college_id:
            is_cadmin = CollegeMember.objects.filter(
                user=user,
                college=club.college,
                role=CollegeMember.ROLE_COLLEGE_ADMIN,
                is_active=True,
            ).exists()
            if not is_cadmin:
                remaining_roles = set(
                    StudentClubMember.objects.filter(
                        user=user, club__college=club.college
                    ).values_list("role", flat=True)
                )
                if StudentClubMember.ROLE_CLUB_HEAD in remaining_roles:
                    next_role = CollegeMember.ROLE_CLUB_HEAD
                elif remaining_roles:
                    next_role = CollegeMember.ROLE_CLUB_MEMBER
                else:
                    next_role = "student"

                if next_role == "student":
                    CollegeMember.objects.filter(
                        user=user, college=club.college
                    ).delete()
                else:
                    CollegeMember.objects.filter(
                        user=user, college=club.college
                    ).update(role=next_role)

                if user.role != next_role and user.role in (
                    CollegeMember.ROLE_CLUB_HEAD,
                    CollegeMember.ROLE_CLUB_MEMBER,
                ):
                    user.role = next_role
                    user.save(update_fields=["role"])
                    try:
                        sync_role_in_yhub(
                            email=user.email, user_id=str(user.id), role=next_role
                        )
                    except Exception:
                        pass

        return Response(status=status.HTTP_204_NO_CONTENT)

    def _assign_single_college_user(
        self,
        request,
        club,
        *,
        role: str,
        email: str,
        first_name: str = "",
        last_name: str = "",
        password: str | None = None,
    ):
        normalized_email = (email or "").strip().lower()
        if not normalized_email:
            raise ValueError("Email is required.")

        existing_user = User.objects.filter(email__iexact=normalized_email).first()
        if existing_user:
            existing_membership = StudentClubMember.objects.filter(
                club=club, user=existing_user
            ).first()
            if existing_membership:
                if existing_membership.role == role:
                    label = (
                        "Club Head"
                        if role == CollegeMember.ROLE_CLUB_HEAD
                        else "Club Member"
                    )
                    raise ValueError(
                        f"'{normalized_email}' is already assigned as {label} in {club.name}."
                    )
                if (
                    existing_membership.role == StudentClubMember.ROLE_CLUB_HEAD
                    and role == CollegeMember.ROLE_CLUB_MEMBER
                ):
                    raise ValueError(
                        f"'{normalized_email}' is already Club Head of {club.name}. Remove their Club Head role first before assigning as Club Member."
                    )

        user, _, created = provision_or_assign_college_user(
            college=club.college,
            email=normalized_email,
            role=role,
            first_name=first_name,
            last_name=last_name,
            password=password,
            created_by=request.user,
        )
        member, _ = StudentClubMember.objects.update_or_create(
            club=club,
            user=user,
            defaults={
                "role": role,
                "added_by": request.user,
            },
        )
        return member, created

    @action(detail=True, methods=["post"], url_path="assign-club-head")
    def assign_club_head(self, request, pk=None):
        club = self.get_object()
        if not club.college:
            return Response(
                {"error": "This action is only valid for college clubs."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        email = (request.data.get("email") or "").strip()
        first_name = (request.data.get("first_name") or "").strip()
        last_name = (request.data.get("last_name") or "").strip()
        password = (request.data.get("password") or "").strip() or None

        try:
            member, created = self._assign_single_college_user(
                request,
                club,
                role=CollegeMember.ROLE_CLUB_HEAD,
                email=email,
                first_name=first_name,
                last_name=last_name,
                password=password,
            )
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as exc:
            return Response({"error": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

        return Response(
            {
                "created_user": created,
                "member": StudentClubMemberSerializer(member).data,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="assign-club-members")
    def assign_club_members(self, request, pk=None):
        club = self.get_object()
        if not club.college:
            return Response(
                {"error": "This action is only valid for college clubs."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        items = request.data.get("members")
        if not isinstance(items, list) or len(items) == 0:
            emails = request.data.get("emails")
            if isinstance(emails, list) and emails:
                items = [{"email": em} for em in emails]
            elif request.data.get("email"):
                items = [
                    {
                        "email": request.data.get("email"),
                        "first_name": request.data.get("first_name", ""),
                        "last_name": request.data.get("last_name", ""),
                        "password": request.data.get("password") or None,
                    }
                ]
            else:
                return Response(
                    {"error": "Provide at least one member email to assign."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        added_members = []
        errors = []
        seen_emails = set()

        for entry in items:
            if isinstance(entry, str):
                entry = {"email": entry}
            if not isinstance(entry, dict):
                continue
            raw_email = (entry.get("email") or "").strip().lower()
            if not raw_email:
                continue
            if raw_email in seen_emails:
                errors.append({"email": raw_email, "error": "Duplicate email in request."})
                continue
            seen_emails.add(raw_email)
            try:
                member, _ = self._assign_single_college_user(
                    request,
                    club,
                    role=CollegeMember.ROLE_CLUB_MEMBER,
                    email=raw_email,
                    first_name=(entry.get("first_name") or "").strip(),
                    last_name=(entry.get("last_name") or "").strip(),
                    password=(entry.get("password") or "").strip() or None,
                )
                added_members.append(member)
            except Exception as exc:
                errors.append({"email": raw_email, "error": str(exc)})

        if not added_members and errors:
            return Response(
                {
                    "error": errors[0]["error"],
                    "errors": errors,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        return Response(
            {
                "added_count": len(added_members),
                "members": StudentClubMemberSerializer(added_members, many=True).data,
                "errors": errors,
            },
            status=status.HTTP_201_CREATED if added_members else status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="assign-college-member")
    def assign_college_member(self, request, pk=None):
        club = self.get_object()
        if not club.college:
            return Response(
                {"error": "This action is only valid for college clubs."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        role = (request.data.get("role") or StudentClubMember.ROLE_CLUB_MEMBER).strip()
        if role not in (
            CollegeMember.ROLE_CLUB_HEAD,
            CollegeMember.ROLE_CLUB_MEMBER,
        ):
            return Response(
                {"error": "Role must be college_club_head or college_club_member."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        email = (request.data.get("email") or "").strip()
        first_name = (request.data.get("first_name") or "").strip()
        last_name = (request.data.get("last_name") or "").strip()
        password = (request.data.get("password") or "").strip() or None

        try:
            member, created = self._assign_single_college_user(
                request,
                club,
                role=role,
                email=email,
                first_name=first_name,
                last_name=last_name,
                password=password,
            )
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as exc:
            return Response({"error": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

        return Response(
            {
                "created_user": created,
                "member": StudentClubMemberSerializer(member).data,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @action(detail=True, methods=["get", "post"], url_path="invitations")
    def invitations(self, request, pk=None):
        club = self.get_object()

        if request.method == "GET":
            invitations = (
                StudentClubInvitation.objects.filter(club=club)
                .select_related("club", "invited_user", "invited_by")
                .order_by("-created_at")
            )
            for inv in invitations:
                inv.refresh_expiry_if_needed()

            status_filter = (request.query_params.get("status") or "").strip().lower()
            if status_filter and status_filter != "all":
                invitations = invitations.filter(status=status_filter)

            serializer = StudentClubInvitationSerializer(invitations, many=True)
            return Response(serializer.data)

        serializer = InviteClubMemberSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"]

        account_check = check_account_for_club_invite(email)
        if not account_check.account_exists:
            return Response(
                {
                    "code": "ACCOUNT_NOT_FOUND",
                    "detail": account_check.message,
                    "email": email,
                    "signup_url": get_signup_url(),
                },
                status=status.HTTP_404_NOT_FOUND,
            )

        if not account_check.eligible:
            return Response(
                {
                    "code": account_check.code,
                    "detail": account_check.message,
                    "email": email,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        if StudentClubMember.objects.filter(club=club, user__email__iexact=email).exists():
            return Response(
                {"detail": "This student is already a member of the club."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        existing_pending = StudentClubInvitation.objects.filter(
            club=club,
            email__iexact=email,
            status=ClubInvitationStatus.PENDING,
        ).first()
        if existing_pending:
            if not existing_pending.refresh_expiry_if_needed():
                return Response(
                    {
                        "code": "INVITATION_ALREADY_PENDING",
                        "detail": "An active invitation has already been sent to this email.",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

        invitation = StudentClubInvitation.objects.create(
            club=club,
            email=email,
            invited_user=account_check.user,
            invited_by=request.user,
        )
        email_sent, email_error = send_club_invitation_email(invitation)

        payload = StudentClubInvitationSerializer(invitation).data
        payload["email_sent"] = email_sent
        if email_error:
            payload["email_warning"] = f"Invitation saved, but email delivery failed: {email_error}"
        return Response(payload, status=status.HTTP_201_CREATED)

    @action(
        detail=True,
        methods=["post"],
        url_path=r"invitations/(?P<invite_id>[^/.]+)/resend",
    )
    def resend_invitation(self, request, pk=None, invite_id=None):
        club = self.get_object()
        invitation = get_object_or_404(StudentClubInvitation, id=invite_id, club=club)

        if invitation.status == ClubInvitationStatus.ACCEPTED:
            return Response(
                {"detail": "This invitation has already been accepted."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if invitation.status in (ClubInvitationStatus.REVOKED, ClubInvitationStatus.DECLINED):
            return Response(
                {"detail": f"Cannot resend a {invitation.status} invitation."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        account_check = check_account_for_club_invite(invitation.email)
        if not account_check.account_exists:
            return Response(
                {
                    "code": "ACCOUNT_NOT_FOUND",
                    "detail": account_check.message,
                    "signup_url": get_signup_url(),
                },
                status=status.HTTP_404_NOT_FOUND,
            )
        if not account_check.eligible:
            return Response(
                {"code": account_check.code, "detail": account_check.message},
                status=status.HTTP_400_BAD_REQUEST,
            )

        invitation.status = ClubInvitationStatus.PENDING
        invitation.expires_at = timezone.now() + timedelta(days=7)
        invitation.invited_user = account_check.user
        invitation.save(update_fields=["status", "expires_at", "invited_user", "updated_at"])

        email_sent, email_error = send_club_invitation_email(invitation)
        payload = StudentClubInvitationSerializer(invitation).data
        payload["email_sent"] = email_sent
        if email_error:
            payload["email_warning"] = f"Invitation updated, but email delivery failed: {email_error}"
        return Response(payload, status=status.HTTP_200_OK)

    @action(
        detail=True,
        methods=["delete"],
        url_path=r"invitations/(?P<invite_id>[^/.]+)",
    )
    def revoke_invitation(self, request, pk=None, invite_id=None):
        club = self.get_object()
        invitation = get_object_or_404(StudentClubInvitation, id=invite_id, club=club)
        if invitation.status != ClubInvitationStatus.PENDING:
            return Response(
                {"detail": "Only pending invitations can be revoked."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        invitation.status = ClubInvitationStatus.REVOKED
        invitation.responded_at = timezone.now()
        invitation.save(update_fields=["status", "responded_at", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["GET"])
@permission_classes([IsAuthenticated, IsAdminUser])
def check_invite_email_view(request):
    """Pre-check whether an email has an eligible student account before inviting."""
    raw_email = (request.query_params.get("email") or "").strip().lower()
    if not raw_email:
        return Response(
            {"detail": "Email query parameter is required."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    try:
        django_validate_email(raw_email)
    except DjangoValidationError:
        return Response(
            {
                "email": raw_email,
                "account_exists": False,
                "eligible": False,
                "code": "INVALID_EMAIL",
                "message": "Please enter a valid email address.",
                "signup_url": get_signup_url(),
                "user": None,
            },
            status=status.HTTP_200_OK,
        )

    result = check_account_for_club_invite(raw_email)
    return Response(
        {
            "email": result.email,
            "account_exists": result.account_exists,
            "eligible": result.eligible,
            "code": result.code,
            "message": result.message,
            "signup_url": get_signup_url(),
            "user": _format_user_summary(result.user) if result.user else None,
        },
        status=status.HTTP_200_OK,
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def my_clubs_view(request):
    """List student clubs the authenticated student belongs to."""
    memberships = (
        StudentClubMember.objects.filter(user=request.user, club__is_active=True)
        .select_related("club")
        .annotate(club_member_count=Count("club__members", distinct=True))
        .order_by("-joined_at")
    )
    return Response(
        [
            {
                "membership_id": str(m.id),
                "joined_at": m.joined_at,
                "club": {
                    "id": str(m.club.id),
                    "name": m.club.name,
                    "slug": m.club.slug,
                    "description": m.club.description,
                    "member_count": m.club_member_count,
                },
            }
            for m in memberships
        ]
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def my_club_invitations_view(request):
    """List pending club invitations for the authenticated user's email."""
    invitations = (
        StudentClubInvitation.objects.filter(
            email__iexact=request.user.email,
            status=ClubInvitationStatus.PENDING,
        )
        .select_related("club", "invited_by", "invited_user")
        .order_by("-created_at")
    )
    active = []
    for inv in invitations:
        if not inv.refresh_expiry_if_needed():
            active.append(inv)
    return Response(StudentClubInvitationSerializer(active, many=True).data)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def invitation_detail_by_token_view(request, token):
    """Inspect a club invitation by its UUID token."""
    invitation = get_object_or_404(
        StudentClubInvitation.objects.select_related("club", "invited_by", "invited_user"),
        token=token,
    )
    invitation.refresh_expiry_if_needed()

    if invitation.email.lower() != (request.user.email or "").lower():
        return Response(
            {
                "code": "EMAIL_MISMATCH",
                "detail": (
                    f"This invitation was sent to {invitation.email}. "
                    f"You are currently signed in as {request.user.email}."
                ),
            },
            status=status.HTTP_403_FORBIDDEN,
        )

    return Response(StudentClubInvitationSerializer(invitation).data)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def accept_club_invitation_view(request, token):
    """Accept a pending club invitation as the invited student."""
    if request.user.role != "student":
        return Response(
            {"detail": "Only student accounts can join student clubs."},
            status=status.HTTP_403_FORBIDDEN,
        )

    invitation = get_object_or_404(
        StudentClubInvitation.objects.select_related("club"),
        token=token,
    )
    invitation.refresh_expiry_if_needed()

    if invitation.email.lower() != (request.user.email or "").lower():
        return Response(
            {
                "code": "EMAIL_MISMATCH",
                "detail": (
                    f"This invitation was sent to {invitation.email}. "
                    f"Please sign in with {invitation.email} to accept."
                ),
            },
            status=status.HTTP_403_FORBIDDEN,
        )

    if invitation.status == ClubInvitationStatus.ACCEPTED:
        return Response(
            StudentClubInvitationSerializer(invitation).data,
            status=status.HTTP_200_OK,
        )

    if invitation.status != ClubInvitationStatus.PENDING:
        return Response(
            {"detail": f"This invitation is {invitation.status} and cannot be accepted."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    with transaction.atomic():
        StudentClubMember.objects.get_or_create(
            club=invitation.club,
            user=request.user,
            defaults={"added_by": invitation.invited_by},
        )
        invitation.status = ClubInvitationStatus.ACCEPTED
        invitation.invited_user = request.user
        invitation.responded_at = timezone.now()
        invitation.save(update_fields=["status", "invited_user", "responded_at", "updated_at"])

    return Response(StudentClubInvitationSerializer(invitation).data, status=status.HTTP_200_OK)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def decline_club_invitation_view(request, token):
    """Decline a pending club invitation."""
    invitation = get_object_or_404(
        StudentClubInvitation.objects.select_related("club"),
        token=token,
    )
    invitation.refresh_expiry_if_needed()

    if invitation.email.lower() != (request.user.email or "").lower():
        return Response(
            {
                "code": "EMAIL_MISMATCH",
                "detail": f"This invitation was sent to {invitation.email}.",
            },
            status=status.HTTP_403_FORBIDDEN,
        )

    if invitation.status != ClubInvitationStatus.PENDING:
        return Response(
            {"detail": f"This invitation is {invitation.status} and cannot be declined."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    invitation.status = ClubInvitationStatus.DECLINED
    invitation.invited_user = request.user
    invitation.responded_at = timezone.now()
    invitation.save(update_fields=["status", "invited_user", "responded_at", "updated_at"])

    return Response(StudentClubInvitationSerializer(invitation).data, status=status.HTTP_200_OK)
