import re
import uuid
from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    ROLE_CHOICES = [
        ("student", "Student"),
        ("recruiter", "Recruiter"),
        ("admin", "Administrator"),
        ("college_admin", "College Admin"),
        ("college_club_head", "College Club Head"),
        ("college_club_member", "College Club Member"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField(unique=True)
    username = models.CharField(max_length=150, unique=True)
    is_guest_user = models.BooleanField(default=False)
    role = models.CharField(max_length=30, choices=ROLE_CHOICES, default="student")

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["username"]

    def __str__(self):
        return self.email

    def is_admin(self):
        return self.role == "admin"

    def is_recruiter(self):
        return self.role == "recruiter"

    def is_student(self):
        return self.role == "student"

    def is_college_admin(self):
        return self.role == "college_admin"

    def is_college_club_head(self):
        return self.role == "college_club_head"

    def is_college_club_member(self):
        return self.role == "college_club_member"

    def is_college_user(self):
        return self.role in (
            "college_admin",
            "college_club_head",
            "college_club_member",
        )

    def can_manage_content(self):
        return self.role in ["admin", "recruiter"]

    def can_manage_users(self):
        return self.role == "admin"

    def save(self, *args, **kwargs):
        if self.is_superuser:
            self.role = "admin"
        super().save(*args, **kwargs)


class College(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=255, unique=True)
    college_email_regex = models.CharField(
        max_length=255,
        blank=True,
        default="",
        help_text="Optional regex pattern to validate official college email addresses (e.g. @mit\\.edu$)",
    )
    verification_status = models.CharField(
        max_length=20,
        choices=[("pending", "Pending"), ("approved", "Approved"), ("rejected", "Rejected")],
        default="pending"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.name

    def matches_email_regex(self, email: str) -> bool:
        pattern = (self.college_email_regex or "").strip()
        if not pattern:
            return True
        return bool(re.search(pattern, email or "", re.IGNORECASE))


class CollegeMember(models.Model):
    ROLE_COLLEGE_ADMIN = "college_admin"
    ROLE_CLUB_HEAD = "college_club_head"
    ROLE_CLUB_MEMBER = "college_club_member"
    ROLE_CHOICES = [
        (ROLE_COLLEGE_ADMIN, "College Admin"),
        (ROLE_CLUB_HEAD, "College Club Head"),
        (ROLE_CLUB_MEMBER, "College Club Member"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="college_memberships"
    )
    college = models.ForeignKey(
        College, on_delete=models.CASCADE, related_name="members"
    )
    role = models.CharField(max_length=30, choices=ROLE_CHOICES)
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_college_members",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ("user", "college")
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.user.email} - {self.college.name} ({self.role})"


def get_user_college(user):
    if not user or not getattr(user, "is_authenticated", False):
        return None
    membership = (
        CollegeMember.objects.filter(user=user, is_active=True)
        .select_related("college")
        .first()
    )
    if membership:
        return membership.college
    profile = getattr(user, "profile", None)
    return profile.college if profile else None


class Department(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=255, unique=True)
    verification_status = models.CharField(
        max_length=20,
        choices=[("pending", "Pending"), ("approved", "Approved"), ("rejected", "Rejected")],
        default="approved"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.name


class Profile(models.Model):
    GENDER_CHOICES = [
        ("male", "Male"),
        ("female", "Female"),
        ("other", "Other"),
        ("prefer_not_to_say", "Prefer not to say"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="profile")

    profile_image = models.URLField(blank=True, null=True)
    cover_image = models.URLField(blank=True, null=True)

    full_name = models.CharField(max_length=200, blank=True, null=True)
    title = models.CharField(max_length=200, blank=True, null=True)
    location = models.CharField(max_length=200, blank=True, null=True)

    college = models.ForeignKey(College, on_delete=models.SET_NULL, null=True, blank=True, related_name="students")
    college_other = models.CharField(max_length=255, blank=True, null=True, help_text="Free-text college name when student's college is not in verified list")
    department = models.ForeignKey(Department, on_delete=models.SET_NULL, null=True, blank=True, related_name="students")
    department_other = models.CharField(max_length=255, blank=True, null=True, help_text="Free-text department name when student's department is not in verified list")
    student_id = models.CharField(max_length=100, blank=True, null=True)
    id_card_image = models.URLField(blank=True, null=True)

    google_id = models.CharField(max_length=100, blank=True, null=True, unique=True)
    about = models.TextField(blank=True, null=True)
    gender = models.CharField(
        max_length=20, choices=GENDER_CHOICES, blank=True, null=True
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    resume_config = models.JSONField(
        default=dict,
        blank=True,
        null=True,
        help_text="Resume builder configuration: template, typography, colors, section order, etc."
    )
    resume_file = models.URLField(blank=True, null=True)

    def __str__(self):
        return f"{self.user.email}'s Profile"
