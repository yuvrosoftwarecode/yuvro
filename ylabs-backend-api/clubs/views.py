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

from authentication.models import College, Profile
from authentication.permissions import IsAdminUser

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
    """Admin CRUD and membership/invitation management for Student Clubs."""

    serializer_class = StudentClubSerializer
    permission_classes = [IsAuthenticated, IsAdminUser]

    def get_queryset(self):
        qs = StudentClub.objects.annotate(
            member_count=Count("members", distinct=True),
            pending_invitations_count=Count(
                "invitations",
                filter=Q(invitations__status=ClubInvitationStatus.PENDING),
                distinct=True,
            ),
        ).select_related("created_by", "college")

        search = (self.request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(
                Q(name__icontains=search)
                | Q(description__icontains=search)
                | Q(college__name__icontains=search)
            )
        college_id = (self.request.query_params.get("college") or "").strip()
        if college_id:
            qs = qs.filter(college_id=college_id)
        return qs.order_by("-created_at")

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)

    @action(detail=False, methods=["get"])
    def summary(self, request):
        return Response(
            {
                "total_clubs": StudentClub.objects.count(),
                "active_clubs": StudentClub.objects.filter(is_active=True).count(),
                "total_members": StudentClubMember.objects.count(),
                "pending_invitations": StudentClubInvitation.objects.filter(
                    status=ClubInvitationStatus.PENDING
                ).count(),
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
        member.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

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


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated, IsAdminUser])
def list_club_colleges_view(request):
    """List verified/existing colleges (plus student-entered college_other suggestions) or create a college."""
    if request.method == "POST":
        cleaned_name = (request.data.get("name") or "").strip()
        if not cleaned_name:
            return Response(
                {
                    "detail": "College name is required.",
                    "name": ["College name is required."],
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(cleaned_name) > 255:
            return Response(
                {
                    "detail": "College name must be 255 characters or fewer.",
                    "name": ["College name must be 255 characters or fewer."],
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        if College.objects.filter(name__iexact=cleaned_name).exists():
            return Response(
                {
                    "detail": "A college with this name already exists.",
                    "name": ["A college with this name already exists."],
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        college = College.objects.create(name=cleaned_name, verification_status="approved")
        return Response(
            {
                "id": str(college.id),
                "name": college.name,
                "verification_status": college.verification_status,
                "created_at": college.created_at,
            },
            status=status.HTTP_201_CREATED,
        )

    search = (request.query_params.get("search") or "").strip()

    colleges_qs = College.objects.all().order_by("name")
    if search:
        colleges_qs = colleges_qs.filter(name__icontains=search)

    results = []
    seen_names = set()
    for college in colleges_qs[:100]:
        cleaned = (college.name or "").strip()
        if not cleaned:
            continue
        seen_names.add(cleaned.lower())
        results.append(
            {
                "id": str(college.id),
                "name": cleaned,
                "verification_status": college.verification_status,
            }
        )

    other_qs = (
        Profile.objects.exclude(college_other__isnull=True)
        .exclude(college_other__exact="")
        .values_list("college_other", flat=True)
        .distinct()
    )
    if search:
        other_qs = other_qs.filter(college_other__icontains=search)

    for raw_name in other_qs[:50]:
        cleaned = (raw_name or "").strip()
        if not cleaned or cleaned.lower() in seen_names:
            continue
        seen_names.add(cleaned.lower())
        results.append(
            {
                "id": None,
                "name": cleaned,
                "verification_status": "other",
            }
        )

    results.sort(key=lambda item: item["name"].lower())
    return Response(results, status=status.HTTP_200_OK)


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
        .select_related("club", "club__college")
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
                    "college": str(m.club.college_id) if m.club.college_id else None,
                    "college_name": m.club.college.name if m.club.college else None,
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
        .select_related("club", "club__college", "invited_by", "invited_user")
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
        StudentClubInvitation.objects.select_related("club", "club__college", "invited_by", "invited_user"),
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
