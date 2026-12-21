import uuid
from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("ycoins", "0001_initial"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="StoreOrder",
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
                ("order_code", models.CharField(db_index=True, max_length=24, unique=True)),
                (
                    "item_type",
                    models.CharField(
                        choices=[
                            ("ai_credits", "AI Credits"),
                            ("mock_interview", "Mock Interview"),
                            ("voucher", "Voucher"),
                            ("job_account", "Premium Job Account"),
                        ],
                        db_index=True,
                        max_length=32,
                    ),
                ),
                ("item_id", models.CharField(max_length=100)),
                ("item_name", models.CharField(max_length=255)),
                ("quantity", models.PositiveIntegerField(default=1)),
                ("price_ycoins", models.PositiveIntegerField()),
                ("status", models.CharField(default="Active", max_length=50)),
                ("email", models.EmailField(blank=True, default="", max_length=254)),
                ("idempotency_key", models.CharField(db_index=True, max_length=255, unique=True)),
                ("metadata", models.JSONField(blank=True, default=dict)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "ledger_entry",
                    models.OneToOneField(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="store_order",
                        to="ycoins.ycoinledgerentry",
                    ),
                ),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="ycoin_store_orders",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    "wallet",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="store_orders",
                        to="ycoins.ycoinwallet",
                    ),
                ),
            ],
            options={
                "verbose_name": "Ycoin Store Order",
                "verbose_name_plural": "Ycoin Store Orders",
                "db_table": "ycoins_store_order",
                "ordering": ["-created_at"],
                "indexes": [
                    models.Index(fields=["user", "created_at"], name="ycoins_stor_user_id_245196_idx"),
                    models.Index(fields=["user", "item_type"], name="ycoins_stor_user_id_ea24c1_idx"),
                ],
            },
        ),
    ]
