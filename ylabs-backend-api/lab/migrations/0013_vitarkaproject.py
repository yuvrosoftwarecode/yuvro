import django.db.models.deletion
import uuid
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("lab", "0012_learnrecurringtask_learnrecurringtaskenrollment"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="VitarkaProject",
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
                ("project_key", models.CharField(max_length=255)),
                ("name", models.CharField(max_length=255)),
                ("app_name", models.CharField(blank=True, max_length=255)),
                ("framework", models.CharField(blank=True, max_length=100)),
                ("tag", models.CharField(blank=True, max_length=100)),
                ("category", models.CharField(default="project", max_length=50)),
                ("template_id", models.CharField(blank=True, max_length=100)),
                ("primary_file", models.CharField(blank=True, max_length=500)),
                ("startup_command", models.CharField(blank=True, max_length=500)),
                ("test_command", models.CharField(blank=True, max_length=500)),
                ("files", models.JSONField(blank=True, default=dict)),
                ("github_repo_name", models.CharField(blank=True, max_length=255)),
                ("github_repo_url", models.URLField(blank=True)),
                ("github_branch", models.CharField(blank=True, default="main", max_length=100)),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="vitarka_projects",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "ordering": ["-updated_at"],
                "unique_together": {("user", "project_key")},
            },
        ),
    ]
