import uuid
from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    initial = True

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="YcoinWallet",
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
                (
                    "balance",
                    models.BigIntegerField(
                        default=0,
                        help_text="Current spendable Ycoins balance",
                    ),
                ),
                (
                    "total_earned_from_conversion",
                    models.BigIntegerField(
                        default=0,
                        help_text="Lifetime Ycoins credited via YP conversions",
                    ),
                ),
                (
                    "total_yp_converted",
                    models.BigIntegerField(
                        default=0,
                        help_text="Lifetime YP converted into Ycoins",
                    ),
                ),
                (
                    "total_spent",
                    models.BigIntegerField(
                        default=0,
                        help_text="Lifetime Ycoins spent/deducted",
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "user",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="ycoin_wallet",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "verbose_name": "Ycoin Wallet",
                "verbose_name_plural": "Ycoin Wallets",
                "db_table": "ycoins_wallet",
                "constraints": [
                    models.CheckConstraint(
                        condition=models.Q(("balance__gte", 0)),
                        name="ycoins_wallet_balance_gte_0",
                    ),
                    models.CheckConstraint(
                        condition=models.Q(("total_earned_from_conversion__gte", 0)),
                        name="ycoins_wallet_earned_gte_0",
                    ),
                    models.CheckConstraint(
                        condition=models.Q(("total_yp_converted__gte", 0)),
                        name="ycoins_wallet_yp_converted_gte_0",
                    ),
                    models.CheckConstraint(
                        condition=models.Q(("total_spent__gte", 0)),
                        name="ycoins_wallet_spent_gte_0",
                    ),
                ],
            },
        ),
        migrations.CreateModel(
            name="YcoinLedgerEntry",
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
                (
                    "entry_type",
                    models.CharField(
                        choices=[
                            ("yp_conversion", "YP Conversion"),
                            ("store_redemption", "Store Redemption"),
                            ("admin_adjustment", "Admin Adjustment"),
                            ("refund", "Refund"),
                        ],
                        db_index=True,
                        max_length=32,
                    ),
                ),
                (
                    "delta",
                    models.BigIntegerField(
                        help_text="Signed Ycoin delta: positive for credits, negative for debits",
                    ),
                ),
                (
                    "balance_after",
                    models.BigIntegerField(
                        help_text="Snapshot of Ycoin wallet balance after this entry",
                    ),
                ),
                (
                    "idempotency_key",
                    models.CharField(db_index=True, max_length=255, unique=True),
                ),
                ("description", models.CharField(blank=True, max_length=255)),
                ("metadata", models.JSONField(blank=True, default=dict)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="ycoin_ledger_entries",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    "wallet",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="ledger_entries",
                        to="ycoins.ycoinwallet",
                    ),
                ),
            ],
            options={
                "verbose_name": "Ycoin Ledger Entry",
                "verbose_name_plural": "Ycoin Ledger Entries",
                "db_table": "ycoins_ledger_entry",
                "ordering": ["-created_at"],
                "indexes": [
                    models.Index(
                        fields=["user", "created_at"],
                        name="ycoins_ledg_user_id_49be66_idx",
                    ),
                    models.Index(
                        fields=["wallet", "created_at"],
                        name="ycoins_ledg_wallet__e9b385_idx",
                    ),
                    models.Index(
                        fields=["entry_type", "created_at"],
                        name="ycoins_ledg_entry_t_99bb80_idx",
                    ),
                ],
            },
        ),
        migrations.CreateModel(
            name="CoinConversion",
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
                ("yp_requested", models.PositiveIntegerField()),
                (
                    "yp_converted",
                    models.PositiveIntegerField(
                        help_text="Actual block-of-100 YP deducted from total_yp",
                    ),
                ),
                ("ycoins_credited", models.PositiveIntegerField()),
                ("conversion_rate_yp", models.PositiveIntegerField(default=100)),
                ("conversion_rate_ycoins", models.PositiveIntegerField(default=10)),
                ("yp_balance_before", models.PositiveIntegerField(default=0)),
                ("yp_balance_after", models.PositiveIntegerField(default=0)),
                ("source", models.CharField(default="ylabs", max_length=50)),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("completed", "Completed"),
                            ("failed", "Failed"),
                            ("reversed", "Reversed"),
                        ],
                        db_index=True,
                        default="completed",
                        max_length=20,
                    ),
                ),
                (
                    "idempotency_key",
                    models.CharField(db_index=True, max_length=255, unique=True),
                ),
                (
                    "external_deduction_id",
                    models.CharField(blank=True, default="", max_length=255),
                ),
                ("metadata", models.JSONField(blank=True, default=dict)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "ledger_entry",
                    models.OneToOneField(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="conversion",
                        to="ycoins.ycoinledgerentry",
                    ),
                ),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="coin_conversions",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    "wallet",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="conversions",
                        to="ycoins.ycoinwallet",
                    ),
                ),
            ],
            options={
                "verbose_name": "Coin Conversion",
                "verbose_name_plural": "Coin Conversions",
                "db_table": "ycoins_conversion",
                "ordering": ["-created_at"],
                "indexes": [
                    models.Index(
                        fields=["user", "created_at"],
                        name="ycoins_conv_user_id_be110c_idx",
                    ),
                    models.Index(
                        fields=["user", "status"],
                        name="ycoins_conv_user_id_7d1149_idx",
                    ),
                ],
            },
        ),
    ]
