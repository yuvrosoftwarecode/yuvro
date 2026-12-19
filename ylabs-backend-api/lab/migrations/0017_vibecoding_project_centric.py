from django.db import migrations, models
import django.db.models.deletion


def backfill_project_links(apps, schema_editor):
    VibeCodingSession = apps.get_model("lab", "VibeCodingSession")
    VitarkaProject = apps.get_model("lab", "VitarkaProject")
    VibeBehaviouralEvent = apps.get_model("lab", "VibeBehaviouralEvent")
    VibeAIInteraction = apps.get_model("lab", "VibeAIInteraction")
    VibeEvaluationReport = apps.get_model("lab", "VibeEvaluationReport")

    attempt_counters = {}
    for session in VibeCodingSession.objects.all().order_by("created_at"):
        key = (session.user_id, session.project_key)
        attempt_counters[key] = attempt_counters.get(key, 0) + 1
        session.attempt_number = attempt_counters[key]

        if session.vitarka_project_id is None and session.project_key:
            proj = VitarkaProject.objects.filter(
                user_id=session.user_id, project_key=session.project_key
            ).first()
            if proj:
                session.vitarka_project_id = proj.id
        session.save(update_fields=["attempt_number", "vitarka_project"])

        VibeBehaviouralEvent.objects.filter(session_id=session.id).update(
            vitarka_project_id=session.vitarka_project_id,
            project_key=session.project_key or "",
        )
        VibeAIInteraction.objects.filter(session_id=session.id).update(
            vitarka_project_id=session.vitarka_project_id,
            project_key=session.project_key or "",
        )
        VibeEvaluationReport.objects.filter(session_id=session.id).update(
            vitarka_project_id=session.vitarka_project_id,
            project_key=session.project_key or "",
            attempt_number=session.attempt_number,
        )


def reverse_noop(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ("lab", "0016_vibecoding_lifecycle"),
    ]

    operations = [
        migrations.AddField(
            model_name="vibecodingsession",
            name="attempt_number",
            field=models.PositiveIntegerField(default=1),
        ),
        migrations.AddField(
            model_name="vibebehaviouralevent",
            name="project_key",
            field=models.CharField(blank=True, db_index=True, max_length=255),
        ),
        migrations.AddField(
            model_name="vibebehaviouralevent",
            name="vitarka_project",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="vibe_events",
                to="lab.vitarkaproject",
            ),
        ),
        migrations.AddField(
            model_name="vibeaiinteraction",
            name="project_key",
            field=models.CharField(blank=True, db_index=True, max_length=255),
        ),
        migrations.AddField(
            model_name="vibeaiinteraction",
            name="vitarka_project",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="vibe_interactions",
                to="lab.vitarkaproject",
            ),
        ),
        migrations.AddField(
            model_name="vibeevaluationreport",
            name="attempt_number",
            field=models.PositiveIntegerField(default=1),
        ),
        migrations.AddField(
            model_name="vibeevaluationreport",
            name="project_key",
            field=models.CharField(blank=True, db_index=True, max_length=255),
        ),
        migrations.AddField(
            model_name="vibeevaluationreport",
            name="vitarka_project",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="vibe_reports",
                to="lab.vitarkaproject",
            ),
        ),
        migrations.RunPython(backfill_project_links, reverse_noop),
    ]
