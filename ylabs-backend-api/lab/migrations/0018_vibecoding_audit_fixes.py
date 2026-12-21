import uuid

from django.db import migrations, models
import django.db.models.deletion


def backfill_explain_back_and_reports(apps, schema_editor):
    VibeExplainBackSubmission = apps.get_model("lab", "VibeExplainBackSubmission")
    VibeEvaluationReport = apps.get_model("lab", "VibeEvaluationReport")

    for eb in VibeExplainBackSubmission.objects.select_related("session").all():
        sess = eb.session
        if sess:
            eb.vitarka_project_id = sess.vitarka_project_id
            eb.project_key = sess.project_key or ""
            eb.attempt_number = sess.attempt_number or 1
            eb.save(update_fields=["vitarka_project", "project_key", "attempt_number"])

    # Normalize existing fallback-labeled models if any were stored before scoring_method existed
    VibeEvaluationReport.objects.filter(judge_model="deterministic-rubric-v1").update(
        scoring_method="deterministic_fallback"
    )


def reverse_noop(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ("lab", "0017_vibecoding_project_centric"),
    ]

    operations = [
        migrations.AddField(
            model_name="vibecodingsession",
            name="scoring_attempts",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="vibecodingsession",
            name="scoring_error",
            field=models.TextField(blank=True),
        ),
        migrations.AddField(
            model_name="vibecodingsession",
            name="scoring_last_attempt_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="vibecodingsession",
            name="scoring_status",
            field=models.CharField(
                choices=[
                    ("PENDING", "Pending"),
                    ("IN_PROGRESS", "In Progress"),
                    ("FAILED", "Failed"),
                    ("COMPLETED", "Completed"),
                ],
                db_index=True,
                default="PENDING",
                max_length=20,
            ),
        ),
        migrations.AddField(
            model_name="vibeexplainbacksubmission",
            name="attempt_number",
            field=models.PositiveIntegerField(default=1),
        ),
        migrations.AddField(
            model_name="vibeexplainbacksubmission",
            name="project_key",
            field=models.CharField(blank=True, db_index=True, max_length=255),
        ),
        migrations.AddField(
            model_name="vibeexplainbacksubmission",
            name="vitarka_project",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="vibe_explain_backs",
                to="lab.vitarkaproject",
            ),
        ),
        migrations.AddField(
            model_name="vibeevaluationreport",
            name="judge_failure_reason",
            field=models.TextField(blank=True),
        ),
        migrations.AddField(
            model_name="vibeevaluationreport",
            name="scoring_method",
            field=models.CharField(
                choices=[
                    ("ai_judge", "Fixed AI Judge"),
                    ("deterministic_fallback", "Deterministic Rubric Fallback"),
                ],
                default="ai_judge",
                max_length=32,
            ),
        ),
        migrations.AddField(
            model_name="vibeevaluationreport",
            name="evidence_checksum",
            field=models.CharField(blank=True, db_index=True, max_length=64),
        ),
        migrations.AddField(
            model_name="vibeevaluationreport",
            name="scoring_job_id",
            field=models.UUIDField(blank=True, db_index=True, null=True),
        ),
        migrations.AlterField(
            model_name="vibeevaluationreport",
            name="blind_ai_use_risk",
            field=models.CharField(
                choices=[
                    ("Low", "Low"),
                    ("Medium", "Medium"),
                    ("High", "High"),
                    ("Not Assessed", "Not Assessed"),
                ],
                default="Not Assessed",
                max_length=20,
            ),
        ),
        migrations.AlterField(
            model_name="vibeevaluationreport",
            name="explain_back_status",
            field=models.CharField(default="Not Assessed", max_length=40),
        ),
        migrations.CreateModel(
            name="VibeScoringJob",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("project_key", models.CharField(blank=True, db_index=True, max_length=255)),
                ("attempt_number", models.PositiveIntegerField(default=1)),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("PENDING", "Pending"),
                            ("IN_PROGRESS", "In Progress"),
                            ("FAILED", "Failed"),
                            ("COMPLETED", "Completed"),
                        ],
                        db_index=True,
                        default="PENDING",
                        max_length=20,
                    ),
                ),
                ("attempt_count", models.PositiveIntegerField(default=0)),
                ("max_retries", models.PositiveIntegerField(default=5)),
                ("worker_id", models.CharField(blank=True, max_length=120)),
                ("claimed_at", models.DateTimeField(blank=True, null=True)),
                ("heartbeat_at", models.DateTimeField(blank=True, null=True)),
                ("lease_expires_at", models.DateTimeField(blank=True, db_index=True, null=True)),
                ("timeout_seconds", models.PositiveIntegerField(default=90)),
                ("allow_fallback", models.BooleanField(default=False)),
                ("evidence_version", models.CharField(default="v1", max_length=16)),
                ("evidence_checksum", models.CharField(blank=True, db_index=True, max_length=64)),
                ("frozen_evidence_packet", models.JSONField(blank=True, default=dict)),
                ("last_error", models.TextField(blank=True)),
                ("started_at", models.DateTimeField(blank=True, null=True)),
                ("completed_at", models.DateTimeField(blank=True, null=True)),
                (
                    "session",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="scoring_job",
                        to="lab.vibecodingsession",
                    ),
                ),
                (
                    "vitarka_project",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="vibe_scoring_jobs",
                        to="lab.vitarkaproject",
                    ),
                ),
            ],
            options={
                "ordering": ["-created_at"],
            },
        ),
        migrations.RunPython(backfill_explain_back_and_reports, reverse_noop),
    ]
