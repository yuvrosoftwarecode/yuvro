from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("lab", "0015_vibecoding_evaluation"),
    ]

    operations = [
        migrations.AddField(
            model_name="vibecodingsession",
            name="cost_efficiency_snapshot",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.AddField(
            model_name="vibecodingsession",
            name="ending_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="vibecodingsession",
            name="scoring_started_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="vibecodingsession",
            name="started_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AlterField(
            model_name="vibecodingsession",
            name="status",
            field=models.CharField(
                choices=[
                    ("STARTED", "Started"),
                    ("ENDING", "Ending"),
                    ("EXPLAIN_BACK", "Explain-Back"),
                    ("SCORING", "Scoring"),
                    ("COMPLETED", "Completed"),
                ],
                db_index=True,
                default="STARTED",
                max_length=30,
            ),
        ),
        migrations.AddField(
            model_name="vibeexplainbacksubmission",
            name="auto_submitted",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="vibeevaluationreport",
            name="explain_back_status",
            field=models.CharField(default="Completed", max_length=40),
        ),
        migrations.AddField(
            model_name="vibeevaluationreport",
            name="feedback_details",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
