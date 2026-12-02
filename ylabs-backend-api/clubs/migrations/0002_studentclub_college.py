import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("authentication", "0001_initial"),
        ("clubs", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="studentclub",
            name="college",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="clubs",
                to="authentication.college",
            ),
        ),
    ]
