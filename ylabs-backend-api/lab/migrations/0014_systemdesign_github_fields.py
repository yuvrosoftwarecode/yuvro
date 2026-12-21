from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("lab", "0013_vitarkaproject"),
    ]

    operations = [
        migrations.AddField(
            model_name="systemdesign",
            name="project_key",
            field=models.CharField(blank=True, db_index=True, max_length=255),
        ),
        migrations.AddField(
            model_name="systemdesign",
            name="github_repo_name",
            field=models.CharField(blank=True, max_length=255),
        ),
        migrations.AddField(
            model_name="systemdesign",
            name="github_repo_url",
            field=models.URLField(blank=True),
        ),
        migrations.AddField(
            model_name="systemdesign",
            name="github_branch",
            field=models.CharField(blank=True, default="main", max_length=100),
        ),
    ]
