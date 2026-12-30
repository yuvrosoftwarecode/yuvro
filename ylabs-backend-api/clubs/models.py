import uuid
from datetime import timedelta

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils import timezone
from django.utils.text import slugify

from core.models import BaseTimestampedAdminModel, BaseTimestampedModel


def default_invitation_expiry():
    return timezone.now() + timedelta(days=7)


class ClubInvitationStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    ACCEPTED = "accepted", "Accepted"
    DECLINED = "declined", "Declined"
    REVOKED = "revoked", "Revoked"
    EXPIRED = "expired", "Expired"


class StudentClub(BaseTimestampedAdminModel):
    """Student or College club created and managed by YLabs/College administrators."""

    college = models.ForeignKey(
        "authentication.College",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="clubs",
    )
    name = models.CharField(max_length=255)
    slug = models.SlugField(max_length=255, unique=True, blank=True)
    description = models.TextField(blank=True, default="")
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["name"],
                condition=Q(college__isnull=True),
                name="unique_global_student_club_name",
            ),
            models.UniqueConstraint(
                fields=["college", "name"],
                condition=Q(college__isnull=False),
                name="unique_college_club_name",
            ),
        ]

    def save(self, *args, **kwargs):
        self.name = (self.name or "").strip()
        if not self.slug:
            base_slug = slugify(self.name) or "club"
            candidate = base_slug
            counter = 1
            while StudentClub.objects.filter(slug=candidate).exclude(pk=self.pk).exists():
                candidate = f"{base_slug}-{counter}"
                counter += 1
            self.slug = candidate
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name


class StudentClubMember(BaseTimestampedModel):
    """Membership linking a user to a StudentClub or College club."""

    ROLE_MEMBER = "member"
    ROLE_CLUB_HEAD = "college_club_head"
    ROLE_CLUB_MEMBER = "college_club_member"
    ROLE_CHOICES = [
        (ROLE_MEMBER, "Member"),
        (ROLE_CLUB_HEAD, "College Club Head"),
        (ROLE_CLUB_MEMBER, "College Club Member"),
    ]

    club = models.ForeignKey(
        StudentClub,
        on_delete=models.CASCADE,
        related_name="members",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="club_memberships",
    )
    role = models.CharField(
        max_length=30,
        choices=ROLE_CHOICES,
        default=ROLE_MEMBER,
    )
    added_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="added_club_members",
    )
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ("club", "user")
        ordering = ["-joined_at"]

    def __str__(self):
        return f"{self.user.email} in {self.club.name}"


class StudentClubInvitation(BaseTimestampedModel):
    """Email invitation for a student user to join a StudentClub."""

    club = models.ForeignKey(
        StudentClub,
        on_delete=models.CASCADE,
        related_name="invitations",
    )
    email = models.EmailField(db_index=True)
    invited_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="club_invitations",
    )
    invited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="sent_club_invitations",
    )
    token = models.UUIDField(default=uuid.uuid4, unique=True, editable=False, db_index=True)
    status = models.CharField(
        max_length=20,
        choices=ClubInvitationStatus.choices,
        default=ClubInvitationStatus.PENDING,
    )
    expires_at = models.DateTimeField(default=default_invitation_expiry)
    responded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["club", "email"],
                condition=models.Q(status=ClubInvitationStatus.PENDING),
                name="unique_pending_club_invitation_per_email",
            )
        ]

    @property
    def is_expired(self) -> bool:
        return self.expires_at <= timezone.now()

    def refresh_expiry_if_needed(self) -> bool:
        """Mark invitation expired if past expires_at while still pending."""
        if self.status == ClubInvitationStatus.PENDING and self.is_expired:
            self.status = ClubInvitationStatus.EXPIRED
            self.save(update_fields=["status", "updated_at"])
            return True
        return False

    def __str__(self):
        return f"Invite {self.email} -> {self.club.name} ({self.status})"
