import logging
import uuid
from django.conf import settings
from django.db import models
from django.utils import timezone

from core.models import BaseTimestampedModel, BaseTimestampedAdminModel, Difficulty

logger = logging.getLogger(__name__)


def default_questions_config():
    return {
        "lab": [],
        "knowledge": [],
        "system_design": [],
    }


def default_questions_random_config():
    return {
        "lab": 0,
        "knowledge": 0,
        "system_design": 0,
    }


class Contest(BaseTimestampedAdminModel):
    """Contest assessment stored natively in YLabs."""

    TYPE_COMPANY = "company"
    TYPE_COLLEGE = "college"
    TYPE_WEEKLY = "weekly"
    TYPE_MONTHLY = "monthly"
    TYPE_CHOICES = [
        (TYPE_COMPANY, "Company"),
        (TYPE_COLLEGE, "College"),
        (TYPE_WEEKLY, "Weekly"),
        (TYPE_MONTHLY, "Monthly"),
    ]

    STATUS_UPCOMING = "upcoming"
    STATUS_ONGOING = "ongoing"
    STATUS_PAST = "past"
    STATUS_CHOICES = [
        (STATUS_UPCOMING, "Upcoming"),
        (STATUS_ONGOING, "Ongoing"),
        (STATUS_PAST, "Past"),
    ]

    PUBLISH_DRAFT = "draft"
    PUBLISH_ACTIVE = "active"
    PUBLISH_INACTIVE = "inactive"
    PUBLISH_ARCHIVED = "archived"
    PUBLISH_STATUS_CHOICES = [
        (PUBLISH_DRAFT, "Draft"),
        (PUBLISH_ACTIVE, "Active"),
        (PUBLISH_INACTIVE, "Inactive"),
        (PUBLISH_ARCHIVED, "Archived"),
    ]

    PAYMENT_UNPAID = "unpaid"
    PAYMENT_PAID = "paid"
    PAYMENT_TYPE_CHOICES = [
        (PAYMENT_UNPAID, "Unpaid (Free)"),
        (PAYMENT_PAID, "Paid"),
    ]

    VISIBILITY_PUBLIC = "public"
    VISIBILITY_SELECTED_COLLEGES = "selected_colleges"
    VISIBILITY_CHOICES = [
        (VISIBILITY_PUBLIC, "Public"),
        (VISIBILITY_SELECTED_COLLEGES, "Selected Colleges"),
    ]

    title = models.CharField(max_length=255)
    organizer = models.CharField(max_length=255)
    type = models.CharField(max_length=20, choices=TYPE_CHOICES, default=TYPE_COMPANY)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_UPCOMING)
    publish_status = models.CharField(
        max_length=20, choices=PUBLISH_STATUS_CHOICES, default=PUBLISH_DRAFT
    )

    start_datetime = models.DateTimeField()
    end_datetime = models.DateTimeField()
    registration_start_datetime = models.DateTimeField(null=True, blank=True)
    registration_end_datetime = models.DateTimeField(null=True, blank=True)
    allow_late_entry = models.BooleanField(default=False)

    duration = models.PositiveIntegerField(help_text="Duration in minutes")
    prize = models.CharField(max_length=255, blank=True, null=True)
    payment_type = models.CharField(
        max_length=20, choices=PAYMENT_TYPE_CHOICES, default=PAYMENT_UNPAID
    )
    amount = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    difficulty = models.CharField(
        max_length=20, choices=Difficulty.choices, default=Difficulty.MEDIUM
    )
    description = models.TextField(blank=True)
    instructions = models.TextField(blank=True)

    total_marks = models.PositiveIntegerField(default=100)
    passing_marks = models.PositiveIntegerField(default=60)

    enable_proctoring = models.BooleanField(default=True)
    tab_switch_threshold = models.PositiveIntegerField(default=3)
    violation_threshold = models.PositiveIntegerField(default=5)

    questions_config = models.JSONField(default=default_questions_config, blank=True)
    questions_random_config = models.JSONField(
        default=default_questions_random_config, blank=True
    )

    visibility = models.CharField(
        max_length=30, choices=VISIBILITY_CHOICES, default=VISIBILITY_PUBLIC
    )
    club = models.ForeignKey(
        "clubs.StudentClub",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="contests",
    )
    open_for_all_colleges = models.BooleanField(default=True)
    allowed_colleges = models.ManyToManyField(
        "authentication.College", blank=True, related_name="contests"
    )
    open_for_all_departments = models.BooleanField(default=True)
    allowed_departments = models.ManyToManyField(
        "authentication.Department", blank=True, related_name="contests"
    )
    require_student_id = models.BooleanField(default=False)

    public_registrations = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["-start_datetime", "-created_at"]
        indexes = [
            models.Index(fields=["status", "publish_status"]),
            models.Index(fields=["start_datetime", "end_datetime"]),
        ]

    def __str__(self):
        return f"{self.title} ({self.organizer})"

    def compute_status(self) -> str:
        now = timezone.now()
        if self.start_datetime and now < self.start_datetime:
            return self.STATUS_UPCOMING
        if self.end_datetime and now > self.end_datetime:
            return self.STATUS_PAST
        return self.STATUS_ONGOING

    def update_status(self, save: bool = True) -> str:
        new_status = self.compute_status()
        if new_status != self.status:
            self.status = new_status
            if save:
                self.save(update_fields=["status", "updated_at"])
        return self.status


class ContestReferralLink(BaseTimestampedModel):
    """Tracked referral link generated by a college club head/member or admin for a contest."""

    contest = models.ForeignKey(
        Contest, on_delete=models.CASCADE, related_name="referral_links"
    )
    shared_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="shared_contest_links",
    )
    code = models.CharField(max_length=40, unique=True, db_index=True)
    clicks_count = models.PositiveIntegerField(default=0)

    class Meta:
        unique_together = ("contest", "shared_by")
        ordering = ["-created_at"]

    def save(self, *args, **kwargs):
        if not self.code:
            self.code = f"yl-{uuid.uuid4().hex[:8]}"
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.contest.title} <- {self.shared_by.email} ({self.code})"


class ContestRegistration(BaseTimestampedModel):
    """Registered participant for a contest."""

    PAYMENT_FREE = "free"
    PAYMENT_PENDING = "pending"
    PAYMENT_COMPLETED = "completed"
    PAYMENT_STATUS_CHOICES = [
        (PAYMENT_FREE, "Free"),
        (PAYMENT_PENDING, "Pending"),
        (PAYMENT_COMPLETED, "Completed"),
    ]

    contest = models.ForeignKey(
        Contest, on_delete=models.CASCADE, related_name="registrations"
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="contest_registrations",
    )
    student_id = models.CharField(max_length=100, blank=True, null=True)
    registered_at = models.DateTimeField(auto_now_add=True)
    payment_status = models.CharField(
        max_length=20, choices=PAYMENT_STATUS_CHOICES, default=PAYMENT_FREE
    )
    payment_id = models.CharField(max_length=100, blank=True, null=True)
    referred_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="referred_contest_registrations",
    )
    referral_link = models.ForeignKey(
        ContestReferralLink,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="registrations",
    )

    class Meta:
        unique_together = ("contest", "user")
        ordering = ["-registered_at"]

    def __str__(self):
        return f"{self.user} -> {self.contest}"


class ContestSubmission(BaseTimestampedModel):
    """Candidate attempt/submission for a contest."""

    STATUS_IN_PROGRESS = "in_progress"
    STATUS_SUBMITTED = "submitted"
    STATUS_COMPLETED = "completed"
    STATUS_CANCELLED = "cancelled"
    STATUS_CHOICES = [
        (STATUS_IN_PROGRESS, "In Progress"),
        (STATUS_SUBMITTED, "Submitted"),
        (STATUS_COMPLETED, "Completed"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    contest = models.ForeignKey(
        Contest, on_delete=models.CASCADE, related_name="submissions"
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="contest_submissions",
    )
    status = models.CharField(
        max_length=20, choices=STATUS_CHOICES, default=STATUS_IN_PROGRESS
    )
    marks = models.IntegerField(default=0)
    started_at = models.DateTimeField(auto_now_add=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    is_passed = models.BooleanField(default=False)
    total_time_spent = models.FloatField(default=0.0)

    question_ids = models.JSONField(default=list, blank=True)
    answers = models.JSONField(default=dict, blank=True)
    explanations = models.JSONField(default=dict, blank=True)
    proctoring_events = models.JSONField(default=list, blank=True)
    general_events = models.JSONField(default=list, blank=True)

    class Meta:
        unique_together = ("contest", "user")
        ordering = ["-marks", "submitted_at"]

    def __str__(self):
        return f"{self.user} - {self.contest} ({self.status})"


class ContestQuestionActivity(BaseTimestampedModel):
    """Per-question attempt, timing, and proctoring activity for a contest submission."""

    contest_submission = models.ForeignKey(
        ContestSubmission, on_delete=models.CASCADE, related_name="question_activities"
    )
    question = models.ForeignKey(
        "skill_evaluation.KnowledgeQuestionBank",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="contest_activities",
    )
    question_ref = models.CharField(max_length=120, blank=True)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="contest_question_activities",
    )
    is_final_answer = models.BooleanField(default=False)
    answer_data = models.JSONField(default=dict, blank=True)
    marks_obtained = models.FloatField(null=True, blank=True)
    is_correct = models.BooleanField(null=True, blank=True)
    total_question_time = models.FloatField(default=0.0)
    answer_attempt_count = models.PositiveIntegerField(default=0)
    has_violations = models.BooleanField(default=False)
    violation_count = models.PositiveIntegerField(default=0)
    navigation_activities = models.JSONField(default=list, blank=True)
    proctoring_activities = models.JSONField(default=list, blank=True)
    camera_snapshots = models.JSONField(default=list, blank=True)
    screen_snapshots = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["created_at"]

    def __str__(self):
        q_label = self.question.title if self.question else (self.question_ref or "Question")
        return f"{self.user} - {q_label}"
