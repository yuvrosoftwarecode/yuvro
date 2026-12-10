import django.db.models.deletion
import uuid
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("lab", "0014_systemdesign_github_fields"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="VibeChallenge",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("challenge_key", models.CharField(max_length=120, unique=True)),
                ("title", models.CharField(max_length=255)),
                ("description", models.TextField(blank=True)),
                ("framework", models.CharField(default="flask", max_length=50)),
                ("difficulty", models.CharField(default="INTERMEDIATE", max_length=30)),
                ("token_budget", models.PositiveIntegerField(default=50000)),
                ("explain_back_seconds", models.PositiveIntegerField(default=480)),
                ("starter_files", models.JSONField(blank=True, default=dict)),
                ("baseline_plan_markdown", models.TextField(blank=True)),
                ("planted_mistakes", models.JSONField(blank=True, default=list)),
                ("planted_ai_suggestions", models.JSONField(blank=True, default=list)),
                ("controlled_bug", models.JSONField(blank=True, default=dict)),
                ("explain_back_template", models.JSONField(blank=True, default=dict)),
                ("is_active", models.BooleanField(default=True)),
            ],
            options={
                "ordering": ["challenge_key"],
            },
        ),
        migrations.CreateModel(
            name="VibeCodingSession",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("project_key", models.CharField(db_index=True, max_length=255)),
                (
                    "phase",
                    models.CharField(
                        choices=[
                            ("build", "Build & Collaborate"),
                            ("explain_back", "Explain-Back (AI Disabled)"),
                            ("submitted", "Submitted"),
                        ],
                        default="build",
                        max_length=20,
                    ),
                ),
                ("status", models.CharField(default="active", max_length=30)),
                ("token_budget", models.PositiveIntegerField(default=50000)),
                ("tokens_used", models.PositiveIntegerField(default=0)),
                ("prompt_tokens_used", models.PositiveIntegerField(default=0)),
                ("completion_tokens_used", models.PositiveIntegerField(default=0)),
                ("model_used", models.CharField(blank=True, max_length=120)),
                ("provider_used", models.CharField(blank=True, max_length=80)),
                ("byok_used", models.BooleanField(default=False)),
                (
                    "plan_status",
                    models.CharField(
                        choices=[
                            ("pending", "Pending"),
                            ("viewed", "Viewed"),
                            ("accepted", "Accepted"),
                            ("modified", "Modified"),
                            ("rejected", "Rejected"),
                        ],
                        default="pending",
                        max_length=20,
                    ),
                ),
                ("original_plan", models.TextField(blank=True)),
                ("modified_plan", models.TextField(blank=True)),
                ("plan_versions", models.JSONField(blank=True, default=list)),
                ("plan_modification_reason", models.TextField(blank=True)),
                ("planted_state", models.JSONField(blank=True, default=dict)),
                ("code_snapshots", models.JSONField(blank=True, default=list)),
                ("test_runs", models.JSONField(blank=True, default=list)),
                ("engineering_decisions", models.JSONField(blank=True, default=list)),
                ("self_review_notes", models.JSONField(blank=True, default=dict)),
                ("explain_back_started_at", models.DateTimeField(blank=True, null=True)),
                ("explain_back_deadline_at", models.DateTimeField(blank=True, null=True)),
                ("completed_at", models.DateTimeField(blank=True, null=True)),
                (
                    "challenge",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="sessions",
                        to="lab.vibechallenge",
                    ),
                ),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="vibe_coding_sessions",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    "vitarka_project",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="vibe_sessions",
                        to="lab.vitarkaproject",
                    ),
                ),
            ],
            options={
                "ordering": ["-created_at"],
            },
        ),
        migrations.CreateModel(
            name="VibeBehaviouralEvent",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "event_type",
                    models.CharField(
                        choices=[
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
                        ],
                        db_index=True,
                        max_length=40,
                    ),
                ),
                ("phase", models.CharField(default="build", max_length=20)),
                ("metadata", models.JSONField(blank=True, default=dict)),
                ("client_timestamp", models.DateTimeField(blank=True, null=True)),
                (
                    "session",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="events",
                        to="lab.vibecodingsession",
                    ),
                ),
            ],
            options={
                "ordering": ["created_at"],
            },
        ),
        migrations.CreateModel(
            name="VibeAIInteraction",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("turn_index", models.PositiveIntegerField(default=1)),
                ("mode", models.CharField(default="ask", max_length=20)),
                ("prompt", models.TextField()),
                ("response", models.TextField(blank=True)),
                ("provider", models.CharField(blank=True, max_length=60)),
                ("model_name", models.CharField(blank=True, max_length=120)),
                ("is_byok", models.BooleanField(default=False)),
                ("prompt_tokens", models.PositiveIntegerField(default=0)),
                ("completion_tokens", models.PositiveIntegerField(default=0)),
                ("total_tokens", models.PositiveIntegerField(default=0)),
                ("response_time_ms", models.PositiveIntegerField(default=0)),
                ("planted_challenge_key", models.CharField(blank=True, max_length=80)),
                ("candidate_action", models.CharField(blank=True, max_length=40)),
                ("metadata", models.JSONField(blank=True, default=dict)),
                (
                    "session",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="ai_interactions",
                        to="lab.vibecodingsession",
                    ),
                ),
            ],
            options={
                "ordering": ["turn_index", "created_at"],
            },
        ),
        migrations.CreateModel(
            name="VibeExplainBackSubmission",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("questions", models.JSONField(blank=True, default=list)),
                ("answers", models.JSONField(blank=True, default=list)),
                ("modification_task", models.JSONField(blank=True, default=dict)),
                ("pre_modification_files", models.JSONField(blank=True, default=dict)),
                ("post_modification_files", models.JSONField(blank=True, default=dict)),
                ("modification_diff", models.TextField(blank=True)),
                ("ai_was_disabled", models.BooleanField(default=True)),
                ("duration_seconds", models.PositiveIntegerField(default=0)),
                ("submitted_at", models.DateTimeField(auto_now_add=True)),
                (
                    "session",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="explain_back",
                        to="lab.vibecodingsession",
                    ),
                ),
            ],
            options={
                "ordering": ["-created_at"],
            },
        ),
        migrations.CreateModel(
            name="VibeEvaluationReport",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("overall_score", models.FloatField(default=0.0)),
                ("criteria_scores", models.JSONField(blank=True, default=dict)),
                ("strengths", models.JSONField(blank=True, default=list)),
                ("areas_for_improvement", models.JSONField(blank=True, default=list)),
                ("evidence", models.JSONField(blank=True, default=list)),
                (
                    "blind_ai_use_risk",
                    models.CharField(
                        choices=[
                            ("Low", "Low"),
                            ("Medium", "Medium"),
                            ("High", "High"),
                        ],
                        default="Medium",
                        max_length=20,
                    ),
                ),
                ("blind_ai_use_reason", models.TextField(blank=True)),
                (
                    "cost_efficiency",
                    models.CharField(
                        choices=[
                            ("Efficient", "Efficient"),
                            ("Typical", "Typical"),
                            ("Wasteful", "Wasteful"),
                        ],
                        default="Typical",
                        max_length=20,
                    ),
                ),
                ("cost_efficiency_details", models.JSONField(blank=True, default=dict)),
                ("judge_model", models.CharField(default="deepseek-chat", max_length=120)),
                ("judge_provider", models.CharField(default="deepseek", max_length=60)),
                ("summary", models.TextField(blank=True)),
                ("blinded_packet_hash", models.CharField(blank=True, max_length=64)),
                (
                    "session",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="report",
                        to="lab.vibecodingsession",
                    ),
                ),
            ],
            options={
                "ordering": ["-created_at"],
            },
        ),
    ]
