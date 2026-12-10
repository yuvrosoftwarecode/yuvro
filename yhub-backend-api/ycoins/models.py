import uuid
from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models


class YcoinEntryType(models.TextChoices):
    YP_CONVERSION = "yp_conversion", "YP Conversion"
    STORE_REDEMPTION = "store_redemption", "Store Redemption"
    ADMIN_ADJUSTMENT = "admin_adjustment", "Admin Adjustment"
    REFUND = "refund", "Refund"


class CoinConversionStatus(models.TextChoices):
    COMPLETED = "completed", "Completed"
    FAILED = "failed", "Failed"
    REVERSED = "reversed", "Reversed"


class StoreItemType(models.TextChoices):
    AI_CREDITS = "ai_credits", "AI Credits"
    MOCK_INTERVIEW = "mock_interview", "Mock Interview"
    VOUCHER = "voucher", "Voucher"
    JOB_ACCOUNT = "job_account", "Premium Job Account"


class ImmutableYcoinLedgerQuerySet(models.QuerySet):
    """Blocks bulk updates and bulk deletes on append-only Ycoin ledger records."""

    def update(self, *args, **kwargs):
        raise ValidationError("YcoinLedgerEntry is append-only and cannot be updated.")

    def delete(self, *args, **kwargs):
        raise ValidationError("YcoinLedgerEntry is append-only and cannot be deleted.")


class YcoinWallet(models.Model):
    """
    User's Ycoin wallet storing current spendable Ycoins balance
    and lifetime conversion/spending counters.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="ycoin_wallet",
    )
    balance = models.BigIntegerField(
        default=0,
        help_text="Current spendable Ycoins balance",
    )
    total_earned_from_conversion = models.BigIntegerField(
        default=0,
        help_text="Lifetime Ycoins credited via YP conversions",
    )
    total_yp_converted = models.BigIntegerField(
        default=0,
        help_text="Lifetime YP converted into Ycoins",
    )
    total_spent = models.BigIntegerField(
        default=0,
        help_text="Lifetime Ycoins spent/deducted",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "ycoins_wallet"
        verbose_name = "Ycoin Wallet"
        verbose_name_plural = "Ycoin Wallets"
        constraints = [
            models.CheckConstraint(
                condition=models.Q(balance__gte=0),
                name="ycoins_wallet_balance_gte_0",
            ),
            models.CheckConstraint(
                condition=models.Q(total_earned_from_conversion__gte=0),
                name="ycoins_wallet_earned_gte_0",
            ),
            models.CheckConstraint(
                condition=models.Q(total_yp_converted__gte=0),
                name="ycoins_wallet_yp_converted_gte_0",
            ),
            models.CheckConstraint(
                condition=models.Q(total_spent__gte=0),
                name="ycoins_wallet_spent_gte_0",
            ),
        ]

    def __str__(self):
        user_label = getattr(self.user, "email", str(self.user_id))
        return f"YcoinWallet({user_label} - Balance: {self.balance})"


class YcoinLedgerEntry(models.Model):
    """
    Append-only immutable audit log of every Ycoin balance change.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    wallet = models.ForeignKey(
        YcoinWallet,
        on_delete=models.PROTECT,
        related_name="ledger_entries",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="ycoin_ledger_entries",
    )
    entry_type = models.CharField(
        max_length=32,
        choices=YcoinEntryType.choices,
        db_index=True,
    )
    delta = models.BigIntegerField(
        help_text="Signed Ycoin delta: positive for credits, negative for debits",
    )
    balance_after = models.BigIntegerField(
        help_text="Snapshot of Ycoin wallet balance after this entry",
    )
    idempotency_key = models.CharField(
        max_length=255,
        unique=True,
        db_index=True,
    )
    description = models.CharField(max_length=255, blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    objects = ImmutableYcoinLedgerQuerySet.as_manager()

    class Meta:
        db_table = "ycoins_ledger_entry"
        verbose_name = "Ycoin Ledger Entry"
        verbose_name_plural = "Ycoin Ledger Entries"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user", "created_at"]),
            models.Index(fields=["wallet", "created_at"]),
            models.Index(fields=["entry_type", "created_at"]),
        ]

    def save(self, *args, **kwargs):
        if self.pk and YcoinLedgerEntry.objects.filter(pk=self.pk).exists():
            raise ValidationError("YcoinLedgerEntry is append-only and cannot be modified.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError("YcoinLedgerEntry is append-only and cannot be deleted.")

    def __str__(self):
        return f"YcoinLedger({self.entry_type} | Delta: {self.delta})"


class CoinConversion(models.Model):
    """
    Record of each YP -> Ycoins conversion transaction, including
    exact YP deducted from YLabs and Ycoins credited to YHub.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="coin_conversions",
    )
    wallet = models.ForeignKey(
        YcoinWallet,
        on_delete=models.PROTECT,
        related_name="conversions",
    )
    yp_requested = models.PositiveIntegerField()
    yp_converted = models.PositiveIntegerField(
        help_text="Actual block-of-100 YP deducted from total_yp",
    )
    ycoins_credited = models.PositiveIntegerField()
    conversion_rate_yp = models.PositiveIntegerField(default=100)
    conversion_rate_ycoins = models.PositiveIntegerField(default=10)
    yp_balance_before = models.PositiveIntegerField(default=0)
    yp_balance_after = models.PositiveIntegerField(default=0)
    source = models.CharField(max_length=50, default="ylabs")
    status = models.CharField(
        max_length=20,
        choices=CoinConversionStatus.choices,
        default=CoinConversionStatus.COMPLETED,
        db_index=True,
    )
    idempotency_key = models.CharField(
        max_length=255,
        unique=True,
        db_index=True,
    )
    external_deduction_id = models.CharField(max_length=255, blank=True, default="")
    ledger_entry = models.OneToOneField(
        YcoinLedgerEntry,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="conversion",
    )
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "ycoins_conversion"
        verbose_name = "Coin Conversion"
        verbose_name_plural = "Coin Conversions"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user", "created_at"]),
            models.Index(fields=["user", "status"]),
        ]

    def __str__(self):
        user_label = getattr(self.user, "email", str(self.user_id))
        return f"Conversion({user_label}: {self.yp_converted} YP -> {self.ycoins_credited} Ycoins)"


class StoreOrder(models.Model):
    """
    Persisted Ycoin Store redemption order with atomic fulfillment metadata.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    order_code = models.CharField(max_length=24, unique=True, db_index=True)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="ycoin_store_orders",
    )
    wallet = models.ForeignKey(
        YcoinWallet,
        on_delete=models.PROTECT,
        related_name="store_orders",
    )
    item_type = models.CharField(
        max_length=32,
        choices=StoreItemType.choices,
        db_index=True,
    )
    item_id = models.CharField(max_length=100)
    item_name = models.CharField(max_length=255)
    quantity = models.PositiveIntegerField(default=1)
    price_ycoins = models.PositiveIntegerField()
    status = models.CharField(max_length=50, default="Active")
    email = models.EmailField(blank=True, default="")
    idempotency_key = models.CharField(max_length=255, unique=True, db_index=True)
    ledger_entry = models.OneToOneField(
        YcoinLedgerEntry,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="store_order",
    )
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "ycoins_store_order"
        verbose_name = "Ycoin Store Order"
        verbose_name_plural = "Ycoin Store Orders"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user", "created_at"]),
            models.Index(fields=["user", "item_type"]),
        ]

    def __str__(self):
        return f"StoreOrder({self.order_code} - {self.item_name} - {self.price_ycoins} Ycoins)"
