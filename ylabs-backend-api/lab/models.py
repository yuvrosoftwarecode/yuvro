import uuid
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import models

User = get_user_model()


class BaseTimestampedModel(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True
        ordering = ["-created_at"]


class BaseTimestampedAdminModel(BaseTimestampedModel):
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="created_%(class)s_set",
        help_text="User who created this record",
    )

    class Meta:
        abstract = True
        ordering = ["-created_at"]


class ProgrammingLanguage(models.TextChoices):
    C = "C", "C"
    CPP = "C++", "C++"
    PYTHON = "PYTHON", "Python"
    JAVA = "JAVA", "Java"
    SQL = "SQL", "SQL"
    BASH = "BASH", "Bash"
    JAVASCRIPT = "JAVASCRIPT", "JavaScript"
    TYPESCRIPT = "TYPESCRIPT", "TypeScript"


class Difficulty(models.TextChoices):
    EASY = "EASY", "Easy"
    MEDIUM = "MEDIUM", "Medium"
    HARD = "HARD", "Hard"


class LabType(models.TextChoices):
    DATABASE = "DATABASE", "Database"
    BACKEND = "BACKEND", "Backend"
    FRONTEND = "FRONTEND", "Frontend"
    FULL_STACK = "FULL_STACK", "Full Stack"
    QUALITY_ASSURANCE = "QUALITY_ASSURANCE", "Quality Assurance"
    DEVOPS = "DEVOPS", "DevOps"
    AI = "AI", "AI"
    SYSTEM_DESIGN = "SYSTEM_DESIGN", "System Design"


class TicketProgressStatus(models.TextChoices):
    BACKLOG = "backlog", "Backlog"
    IN_PROGRESS = "in_progress", "In Progress"
    IN_REVIEW = "in_review", "In Review"
    DONE = "done", "Done"


class PaymentTier(models.TextChoices):
    FREE = "free", "Free"
    FREEMIUM = "freemium", "Freemium"
    PREMIUM = "premium", "Premium"


class LabStatus(models.TextChoices):
    ACTIVE = "active", "Active"
    INACTIVE = "inactive", "Inactive"
    DRAFT = "draft", "Draft"
    UPCOMING = "upcoming", "Upcoming"


class Lab(BaseTimestampedAdminModel):
    title = models.CharField(max_length=255)
    type = models.CharField(max_length=40, choices=LabType.choices, default=LabType.BACKEND)
    description = models.TextField(blank=True)
    icon = models.CharField(max_length=100, blank=True)
    prerequisites = models.TextField(blank=True)
    skills = models.JSONField(default=list, blank=True)
    git_repo_starter_url = models.URLField(blank=True)
    difficulty = models.CharField(max_length=10, choices=Difficulty.choices, default=Difficulty.EASY)
    status = models.CharField(max_length=20, choices=LabStatus.choices, default=LabStatus.ACTIVE)
    payment_tier = models.CharField(max_length=20, choices=PaymentTier.choices, default=PaymentTier.FREE)
    payment_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0)

    @property
    def is_active(self):
        return self.status == LabStatus.ACTIVE

    @is_active.setter
    def is_active(self, value):
        self.status = LabStatus.ACTIVE if value else LabStatus.INACTIVE

    def clean(self):
        super().clean()
        from django.core.exceptions import ValidationError
        if self.payment_tier == PaymentTier.FREE:
            self.payment_amount = 0
        elif self.payment_tier in [PaymentTier.FREEMIUM, PaymentTier.PREMIUM] and self.payment_amount <= 0:
            raise ValidationError({'payment_amount': f'Payment amount is required and must be greater than 0 for {self.payment_tier}.'})

    def save(self, *args, **kwargs):
        self.clean()
        is_new = self.pk is None

        super().save(*args, **kwargs)
        
        if not is_new:
            if self.payment_tier in [PaymentTier.FREE, PaymentTier.PREMIUM]:
                locked = (self.payment_tier == PaymentTier.PREMIUM)
                for sprint in self.sprints.all():
                    if sprint.is_locked != locked:
                        sprint.is_locked = locked
                        sprint.save(update_fields=['is_locked'])
            elif self.payment_tier == PaymentTier.FREEMIUM:
                sprints = list(self.sprints.all().order_by('order_index'))
                for i, sprint in enumerate(sprints):
                    locked = (i > 0)
                    if sprint.is_locked != locked:
                        sprint.is_locked = locked
                        sprint.save(update_fields=['is_locked'])

    def __str__(self):
        return self.title


class LabSprint(BaseTimestampedAdminModel):
    title = models.CharField(max_length=255)
    description = models.TextField(blank=True)
    order_index = models.PositiveIntegerField(default=0)
    lab = models.ForeignKey(Lab, on_delete=models.CASCADE, related_name="sprints")
    is_locked = models.BooleanField(default=False)

    class Meta:
        ordering = ["order_index"]

    def save(self, *args, **kwargs):
        if self.lab_id:
            if self.pk is None:
                super().save(*args, **kwargs)
                is_new = True
            else:
                is_new = False
            
            sprints = list(self.lab.sprints.all().order_by('order_index'))
            try:
                i = sprints.index(self)
            except ValueError:
                i = len(sprints)
                
            if self.lab.payment_tier == PaymentTier.PREMIUM:
                self.is_locked = True
            elif self.lab.payment_tier == PaymentTier.FREE:
                self.is_locked = False
            elif is_new:
                self.is_locked = (i > 0)

        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.lab.title} - {self.title}"


class LabSprintTicket(BaseTimestampedAdminModel):
    sprint = models.ForeignKey(LabSprint, on_delete=models.CASCADE, related_name="tasks")
    ticket_slug = models.CharField(max_length=100)
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    difficulty = models.CharField(max_length=10, choices=Difficulty.choices, default=Difficulty.EASY)
    learning_objectives = models.JSONField(default=list, blank=True)
    tasks = models.JSONField(default=list, blank=True)
    common_mistakes = models.JSONField(default=list, blank=True)
    hints = models.JSONField(default=list, blank=True)
    scoring_rules = models.JSONField(default=dict, blank=True)
    solution = models.JSONField(default=dict, blank=True)
    system_design = models.JSONField(
        default=dict,
        blank=True,
        help_text="Single JSON containing all tabs: nodes, edges, seq, schema, apis, and notes"
    )
    test_command = models.TextField(
        blank=True,
        default="",
        help_text="Command to run scoring tests (e.g., 'python yuvro_scoring_rules/main_test.py')"
    )
    yuvro_points = models.PositiveIntegerField(default=5)
    minutes_max = models.PositiveIntegerField(default=30)
    accepted_programming_languages = models.JSONField(default=list, blank=True)
    order_index = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["order_index"]

    def __str__(self):
        return self.title


class UserLabEnrollment(BaseTimestampedModel):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="lab_enrollments")
    lab = models.ForeignKey(Lab, on_delete=models.CASCADE, related_name="enrollments")
    github_repo_name = models.CharField(max_length=255, blank=True)
    github_repo_url = models.URLField(blank=True)
    default_branch = models.CharField(max_length=100, blank=True)
    is_unlocked = models.BooleanField(default=False)

    class Meta:
        unique_together = ("user", "lab")

    def __str__(self):
        return f"{self.user.email} -> {self.lab.title}"


class UserLabSprintTicketSubmission(BaseTimestampedModel):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="lab_ticket_submissions")
    lab_sprint_ticket = models.ForeignKey(LabSprintTicket, on_delete=models.CASCADE, related_name="submissions")
    ticket_status = models.CharField(max_length=20, choices=TicketProgressStatus.choices, default=TicketProgressStatus.BACKLOG)
    solution = models.TextField(blank=True)
    system_design = models.JSONField(
        default=dict,
        blank=True,
        help_text="User's system design work containing nodes, edges, seq, schema, apis, and notes"
    )
    solution_output = models.TextField(blank=True, help_text="Output from the last validation run (stdout/stderr, test results)")
    feedback = models.TextField(blank=True, help_text="Manual feedback from an instructor or system hints")
    yuvro_points = models.PositiveIntegerField(default=0)
    minutes_solved = models.PositiveIntegerField(default=0)
    hint_penalty_applied = models.BooleanField(default=False)
    solution_revealed = models.BooleanField(default=False)
    revealed_hints = models.JSONField(default=list, blank=True)

    class Meta:
        unique_together = ("user", "lab_sprint_ticket")

    def __str__(self):
        return f"{self.user.email} -> {self.lab_sprint_ticket.title}"


class UserLabActivity(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="lab_activities")
    date = models.DateField(auto_now_add=True)

    class Meta:
        unique_together = ("user", "date")

    def __str__(self):
        return f"{self.user.email} -> {self.date}"


class SystemDesign(BaseTimestampedModel):
    """
    Stores a system design across all tabs in a single JSON structure:
    nodes, edges, seq, schema, apis, and notes.
    """
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="system_designs")
    title = models.CharField(max_length=255, blank=True)
    description = models.TextField(blank=True)
    lab = models.ForeignKey(Lab, on_delete=models.SET_NULL, null=True, blank=True, related_name="system_designs")
    ticket = models.ForeignKey(LabSprintTicket, on_delete=models.SET_NULL, null=True, blank=True, related_name="system_designs")
    design = models.JSONField(
        default=dict,
        help_text="Single JSON containing all tabs: nodes, edges, seq, schema, apis, and notes"
    )
    is_template = models.BooleanField(default=False, help_text="Whether this design is an official starter or reference template")
    is_submitted = models.BooleanField(default=False)
    project_key = models.CharField(max_length=255, blank=True, db_index=True)
    github_repo_name = models.CharField(max_length=255, blank=True)
    github_repo_url = models.URLField(blank=True)
    github_branch = models.CharField(max_length=100, default="main", blank=True)

    class Meta:
        ordering = ["-updated_at"]

    def __str__(self):
        return f"{self.title or 'System Design'} ({self.user.email})"


class LearnRecurringTask(BaseTimestampedAdminModel):
    TYPE_WEEKLY = "weekly"
    TYPE_MONTHLY = "monthly"
    TYPE_CHOICES = [
        (TYPE_WEEKLY, "Weekly"),
        (TYPE_MONTHLY, "Monthly"),
    ]

    name = models.CharField(max_length=255)
    description = models.TextField(blank=True)
    lab = models.ForeignKey(Lab, on_delete=models.CASCADE, related_name="recurring_tasks")
    type = models.CharField(max_length=20, choices=TYPE_CHOICES, default=TYPE_WEEKLY)
    start_date = models.DateField()
    end_date = models.DateField()
    days = models.JSONField(
        default=list,
        help_text="List of daily ticket assignments: [{'day_index': 0, 'day_name': 'Wednesday', 'sprint_id': '<uuid>', 'ticket_ids': ['<uuid>', ...], 'tickets': [...]}, ...]"
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["-start_date", "-created_at"]

    def clean(self):
        super().clean()
        from django.core.exceptions import ValidationError
        if self.start_date and self.end_date:
            duration = (self.end_date - self.start_date).days + 1
            expected = 7 if self.type == self.TYPE_WEEKLY else 30
            if duration != expected:
                raise ValidationError({
                    "end_date": f"{self.get_type_display()} task duration must be exactly {expected} days (start_date to start_date + {expected - 1} days)."
                })

    def __str__(self):
        return f"{self.name} [{self.get_type_display()}] ({self.lab.title}) [{self.start_date} to {self.end_date}]"


class LearnRecurringTaskEnrollment(BaseTimestampedModel):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="learn_recurring_task_enrollments"
    )
    recurring_task = models.ForeignKey(
        LearnRecurringTask,
        on_delete=models.CASCADE,
        related_name="enrollments"
    )

    class Meta:
        unique_together = ("user", "recurring_task")
        ordering = ["-created_at"]

    @property
    def weekly_task(self):
        return self.recurring_task

    def __str__(self):
        return f"{self.user.email} -> {self.recurring_task.name}"


class VitarkaProject(BaseTimestampedModel):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="vitarka_projects",
    )
    project_key = models.CharField(max_length=255)
    name = models.CharField(max_length=255)
    app_name = models.CharField(max_length=255, blank=True)
    framework = models.CharField(max_length=100, blank=True)
    tag = models.CharField(max_length=100, blank=True)
    category = models.CharField(max_length=50, default="project")
    template_id = models.CharField(max_length=100, blank=True)
    primary_file = models.CharField(max_length=500, blank=True)
    startup_command = models.CharField(max_length=500, blank=True)
    test_command = models.CharField(max_length=500, blank=True)
    files = models.JSONField(default=dict, blank=True)
    github_repo_name = models.CharField(max_length=255, blank=True)
    github_repo_url = models.URLField(blank=True)
    github_branch = models.CharField(max_length=100, default="main", blank=True)

    class Meta:
        unique_together = ("user", "project_key")
        ordering = ["-updated_at"]

    def __str__(self):
        return f"{self.name} ({self.user.email})"


class VibeChallenge(BaseTimestampedModel):
    """
    Standardized baseline challenge with controlled plan mistakes,
    planted incorrect AI suggestions, and a controlled broken bug.
    """
    challenge_key = models.CharField(max_length=120, unique=True)
    title = models.CharField(max_length=255)
    description = models.TextField(blank=True)
    framework = models.CharField(max_length=50, default="flask")
    difficulty = models.CharField(max_length=30, default="INTERMEDIATE")
    token_budget = models.PositiveIntegerField(default=50000)
    explain_back_seconds = models.PositiveIntegerField(default=480)
    starter_files = models.JSONField(default=dict, blank=True)
    baseline_plan_markdown = models.TextField(blank=True)
    planted_mistakes = models.JSONField(default=list, blank=True)
    planted_ai_suggestions = models.JSONField(default=list, blank=True)
    controlled_bug = models.JSONField(default=dict, blank=True)
    explain_back_template = models.JSONField(default=dict, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["challenge_key"]

    def __str__(self):
        return f"{self.title} ({self.challenge_key})"


class VibeCodingSession(BaseTimestampedModel):
    """
    Tracks a single Vitarka IDE Vibe Coding evaluation session, including
    token budget, plan versions, planted challenge states, and submission phase.
    """
    PHASE_CHOICES = [
        ("build", "Build & Collaborate"),
        ("explain_back", "Explain-Back (AI Disabled)"),
        ("submitted", "Submitted"),
    ]
    STATUS_CHOICES = [
        ("STARTED", "Started"),
        ("ENDING", "Ending"),
        ("EXPLAIN_BACK", "Explain-Back"),
        ("SCORING", "Scoring"),
        ("COMPLETED", "Completed"),
    ]
    PLAN_STATUS_CHOICES = [
        ("pending", "Pending"),
        ("viewed", "Viewed"),
        ("accepted", "Accepted"),
        ("modified", "Modified"),
        ("rejected", "Rejected"),
    ]

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="vibe_coding_sessions",
    )
    vitarka_project = models.ForeignKey(
        VitarkaProject,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="vibe_sessions",
    )
    project_key = models.CharField(max_length=255, db_index=True)
    challenge = models.ForeignKey(
        VibeChallenge,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="sessions",
    )
    attempt_number = models.PositiveIntegerField(default=1)
    phase = models.CharField(max_length=20, choices=PHASE_CHOICES, default="build")
    status = models.CharField(
        max_length=30, choices=STATUS_CHOICES, default="STARTED", db_index=True
    )

    # Uniform Token Budget & Metering
    token_budget = models.PositiveIntegerField(default=50000)
    tokens_used = models.PositiveIntegerField(default=0)
    prompt_tokens_used = models.PositiveIntegerField(default=0)
    completion_tokens_used = models.PositiveIntegerField(default=0)
    model_used = models.CharField(max_length=120, blank=True)
    provider_used = models.CharField(max_length=80, blank=True)
    byok_used = models.BooleanField(default=False)

    # Plan review & version tracking
    plan_status = models.CharField(
        max_length=20, choices=PLAN_STATUS_CHOICES, default="pending"
    )
    original_plan = models.TextField(blank=True)
    modified_plan = models.TextField(blank=True)
    plan_versions = models.JSONField(default=list, blank=True)
    plan_modification_reason = models.TextField(blank=True)

    # Planted challenges & behavioural artifacts
    planted_state = models.JSONField(default=dict, blank=True)
    code_snapshots = models.JSONField(default=list, blank=True)
    test_runs = models.JSONField(default=list, blank=True)
    engineering_decisions = models.JSONField(default=list, blank=True)
    self_review_notes = models.JSONField(default=dict, blank=True)
    cost_efficiency_snapshot = models.JSONField(default=dict, blank=True)

    SCORING_STATUS_CHOICES = [
        ("PENDING", "Pending"),
        ("IN_PROGRESS", "In Progress"),
        ("FAILED", "Failed"),
        ("COMPLETED", "Completed"),
    ]

    scoring_status = models.CharField(
        max_length=20, choices=SCORING_STATUS_CHOICES, default="PENDING", db_index=True
    )
    scoring_attempts = models.PositiveIntegerField(default=0)
    scoring_error = models.TextField(blank=True)
    scoring_last_attempt_at = models.DateTimeField(null=True, blank=True)

    started_at = models.DateTimeField(null=True, blank=True)
    ending_at = models.DateTimeField(null=True, blank=True)
    explain_back_started_at = models.DateTimeField(null=True, blank=True)
    explain_back_deadline_at = models.DateTimeField(null=True, blank=True)
    scoring_started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"VibeSession({self.project_key}, {self.phase})"


class VibeBehaviouralEvent(BaseTimestampedModel):
    """
    Immutable behavioural event timeline for a Vitarka IDE Vibe Coding session.
    """
    EVENT_TYPES = [
        ("prompt_submitted", "Prompt Submitted"),
        ("plan_generated", "Plan Generated"),
        ("plan_viewed", "Plan Viewed"),
        ("plan_accepted", "Plan Accepted"),
        ("plan_modified", "Plan Modified"),
        ("plan_rejected", "Plan Rejected"),
        ("follow_up_question", "Follow-up Question"),
        ("alternative_requested", "Alternative Requested"),
        ("code_generated", "Code Generated"),
        ("code_modified", "Code Modified"),
        ("error_encountered", "Error Encountered"),
        ("debugging_requested", "Debugging Requested"),
        ("test_executed", "Test Executed"),
        ("test_failed", "Test Failed"),
        ("test_passed", "Test Passed"),
        ("final_review", "Final Review"),
        ("submission_completed", "Submission Completed"),
    ]

    session = models.ForeignKey(
        VibeCodingSession,
        on_delete=models.CASCADE,
        related_name="events",
    )
    vitarka_project = models.ForeignKey(
        VitarkaProject,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="vibe_events",
    )
    project_key = models.CharField(max_length=255, blank=True, db_index=True)
    event_type = models.CharField(max_length=40, choices=EVENT_TYPES, db_index=True)
    phase = models.CharField(max_length=20, default="build")
    metadata = models.JSONField(default=dict, blank=True)
    client_timestamp = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at"]

    def save(self, *args, **kwargs):
        if self.session_id:
            if self.vitarka_project_id is None and self.session.vitarka_project_id is not None:
                self.vitarka_project_id = self.session.vitarka_project_id
            if not self.project_key and self.session.project_key:
                self.project_key = self.session.project_key
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.project_key or self.session_id} · {self.event_type}"


class VibeAIInteraction(BaseTimestampedModel):
    """
    Full auditable log of every AI interaction routed through the Yuvro AI Gateway.
    """
    session = models.ForeignKey(
        VibeCodingSession,
        on_delete=models.CASCADE,
        related_name="ai_interactions",
    )
    vitarka_project = models.ForeignKey(
        VitarkaProject,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="vibe_interactions",
    )
    project_key = models.CharField(max_length=255, blank=True, db_index=True)
    turn_index = models.PositiveIntegerField(default=1)
    mode = models.CharField(max_length=20, default="ask")
    prompt = models.TextField()
    response = models.TextField(blank=True)
    provider = models.CharField(max_length=60, blank=True)
    model_name = models.CharField(max_length=120, blank=True)
    is_byok = models.BooleanField(default=False)
    prompt_tokens = models.PositiveIntegerField(default=0)
    completion_tokens = models.PositiveIntegerField(default=0)
    total_tokens = models.PositiveIntegerField(default=0)
    response_time_ms = models.PositiveIntegerField(default=0)
    planted_challenge_key = models.CharField(max_length=80, blank=True)
    candidate_action = models.CharField(max_length=40, blank=True)
    metadata = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ["turn_index", "created_at"]

    def save(self, *args, **kwargs):
        if self.session_id:
            if self.vitarka_project_id is None and self.session.vitarka_project_id is not None:
                self.vitarka_project_id = self.session.vitarka_project_id
            if not self.project_key and self.session.project_key:
                self.project_key = self.session.project_key
        super().save(*args, **kwargs)

    def __str__(self):
        return f"Turn {self.turn_index} ({self.mode}) - {self.total_tokens} tok"


class VibeExplainBackSubmission(BaseTimestampedModel):
    """
    Records the candidate's 8-minute AI-disabled Explain-Back answers
    and small code modification.
    """
    session = models.OneToOneField(
        VibeCodingSession,
        on_delete=models.CASCADE,
        related_name="explain_back",
    )
    vitarka_project = models.ForeignKey(
        VitarkaProject,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="vibe_explain_backs",
    )
    project_key = models.CharField(max_length=255, blank=True, db_index=True)
    attempt_number = models.PositiveIntegerField(default=1)
    questions = models.JSONField(default=list, blank=True)
    answers = models.JSONField(default=list, blank=True)
    modification_task = models.JSONField(default=dict, blank=True)
    pre_modification_files = models.JSONField(default=dict, blank=True)
    post_modification_files = models.JSONField(default=dict, blank=True)
    modification_diff = models.TextField(blank=True)
    ai_was_disabled = models.BooleanField(default=True)
    auto_submitted = models.BooleanField(default=False)
    duration_seconds = models.PositiveIntegerField(default=0)
    submitted_at = models.DateTimeField(auto_now_add=True)

    def save(self, *args, **kwargs):
        if self.session_id:
            if self.vitarka_project_id is None and self.session.vitarka_project_id is not None:
                self.vitarka_project_id = self.session.vitarka_project_id
            if not self.project_key and self.session.project_key:
                self.project_key = self.session.project_key
            if self.attempt_number == 1 and getattr(self.session, "attempt_number", 1) > 1:
                self.attempt_number = self.session.attempt_number
        super().save(*args, **kwargs)

    def __str__(self):
        return f"ExplainBack({self.project_key or self.session_id} #{self.attempt_number})"


class VibeEvaluationReport(BaseTimestampedModel):
    """
    Project-level evaluation report generated by the Fixed AI Judge for a specific evaluation attempt.
    """
    RISK_CHOICES = [
        ("Low", "Low"),
        ("Medium", "Medium"),
        ("High", "High"),
        ("Not Assessed", "Not Assessed"),
    ]
    EFFICIENCY_CHOICES = [
        ("Efficient", "Efficient"),
        ("Typical", "Typical"),
        ("Wasteful", "Wasteful"),
    ]
    SCORING_METHOD_CHOICES = [
        ("ai_judge", "Fixed AI Judge"),
        ("deterministic_fallback", "Deterministic Rubric Fallback"),
    ]

    session = models.OneToOneField(
        VibeCodingSession,
        on_delete=models.CASCADE,
        related_name="report",
    )
    vitarka_project = models.ForeignKey(
        VitarkaProject,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="vibe_reports",
    )
    project_key = models.CharField(max_length=255, blank=True, db_index=True)
    attempt_number = models.PositiveIntegerField(default=1)
    overall_score = models.FloatField(default=0.0)
    criteria_scores = models.JSONField(default=dict, blank=True)
    strengths = models.JSONField(default=list, blank=True)
    areas_for_improvement = models.JSONField(default=list, blank=True)
    evidence = models.JSONField(default=list, blank=True)
    blind_ai_use_risk = models.CharField(max_length=20, choices=RISK_CHOICES, default="Not Assessed")
    blind_ai_use_reason = models.TextField(blank=True)
    cost_efficiency = models.CharField(max_length=20, choices=EFFICIENCY_CHOICES, default="Typical")
    cost_efficiency_details = models.JSONField(default=dict, blank=True)
    explain_back_status = models.CharField(max_length=40, default="Not Assessed")
    feedback_details = models.JSONField(default=dict, blank=True)
    scoring_method = models.CharField(
        max_length=32, choices=SCORING_METHOD_CHOICES, default="ai_judge"
    )
    judge_failure_reason = models.TextField(blank=True)
    scoring_job_id = models.UUIDField(null=True, blank=True, db_index=True)
    evidence_checksum = models.CharField(max_length=64, blank=True, db_index=True)
    judge_model = models.CharField(max_length=120, default="deepseek-chat")
    judge_provider = models.CharField(max_length=60, default="deepseek")
    summary = models.TextField(blank=True)
    blinded_packet_hash = models.CharField(max_length=64, blank=True)

    def save(self, *args, **kwargs):
        if self.session_id:
            if self.vitarka_project_id is None and self.session.vitarka_project_id is not None:
                self.vitarka_project_id = self.session.vitarka_project_id
            if not self.project_key and self.session.project_key:
                self.project_key = self.session.project_key
            if self.attempt_number == 1 and getattr(self.session, "attempt_number", 1) > 1:
                self.attempt_number = self.session.attempt_number
        super().save(*args, **kwargs)

    def __str__(self):
        return f"Report({self.project_key or self.session_id} #{self.attempt_number}) - {self.overall_score}/100"


class VibeScoringJob(BaseTimestampedModel):
    """
    Persistent, database-backed background scoring job for a single evaluation
    attempt. Enforces atomic claiming, worker heartbeats/leases, timeout recovery
    across backend restarts, immutable frozen evidence packets, and retry limits.
    """

    STATUS_CHOICES = [
        ("PENDING", "Pending"),
        ("IN_PROGRESS", "In Progress"),
        ("FAILED", "Failed"),
        ("COMPLETED", "Completed"),
    ]

    session = models.OneToOneField(
        VibeCodingSession,
        on_delete=models.CASCADE,
        related_name="scoring_job",
    )
    vitarka_project = models.ForeignKey(
        VitarkaProject,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="vibe_scoring_jobs",
    )
    project_key = models.CharField(max_length=255, blank=True, db_index=True)
    attempt_number = models.PositiveIntegerField(default=1)
    status = models.CharField(
        max_length=20, choices=STATUS_CHOICES, default="PENDING", db_index=True
    )
    attempt_count = models.PositiveIntegerField(default=0)
    max_retries = models.PositiveIntegerField(default=5)
    worker_id = models.CharField(max_length=120, blank=True)
    claimed_at = models.DateTimeField(null=True, blank=True)
    heartbeat_at = models.DateTimeField(null=True, blank=True)
    lease_expires_at = models.DateTimeField(null=True, blank=True, db_index=True)
    timeout_seconds = models.PositiveIntegerField(default=90)
    allow_fallback = models.BooleanField(default=False)
    evidence_version = models.CharField(max_length=16, default="v1")
    evidence_checksum = models.CharField(max_length=64, blank=True, db_index=True)
    frozen_evidence_packet = models.JSONField(default=dict, blank=True)
    last_error = models.TextField(blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def save(self, *args, **kwargs):
        if self.session_id:
            if self.vitarka_project_id is None and self.session.vitarka_project_id is not None:
                self.vitarka_project_id = self.session.vitarka_project_id
            if not self.project_key and self.session.project_key:
                self.project_key = self.session.project_key
            if self.attempt_number == 1 and getattr(self.session, "attempt_number", 1) > 1:
                self.attempt_number = self.session.attempt_number
        super().save(*args, **kwargs)

    def __str__(self):
        return f"ScoringJob({self.id} · {self.project_key or self.session_id} #{self.attempt_number} [{self.status}])"


# Backward compatibility aliases
WeeklyTask = LearnRecurringTask
WeeklyTaskEnrollment = LearnRecurringTaskEnrollment


class YPDeductionStatus(models.TextChoices):
    APPLIED = "applied", "Applied"
    REVERSED = "reversed", "Reversed"


class UserYPDeduction(BaseTimestampedModel):
    """
    Auditable record of Yuvro Points (YP) deducted from a user's earned total_yp
    (e.g. when converting YP into Ycoins).
    """
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="yp_deductions",
    )
    yp_amount = models.PositiveIntegerField()
    reason = models.CharField(max_length=100, default="coin_conversion")
    idempotency_key = models.CharField(max_length=255, unique=True, db_index=True)
    status = models.CharField(
        max_length=20,
        choices=YPDeductionStatus.choices,
        default=YPDeductionStatus.APPLIED,
        db_index=True,
    )
    metadata = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user", "status"]),
        ]

    def __str__(self):
        return f"{self.user.email}: -{self.yp_amount} YP ({self.status})"

