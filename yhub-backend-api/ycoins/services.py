import logging
import uuid
from typing import Optional, Tuple

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction

from .exceptions import (
    InsufficientYPointsError,
    InsufficientYcoinsError,
    InvalidConversionAmountError,
    YPBackendSyncError,
    YPBackendUnavailableError,
)
from .models import (
    CoinConversion,
    CoinConversionStatus,
    YcoinEntryType,
    YcoinLedgerEntry,
    YcoinWallet,
)
from .ylabs_client import YLabsYPClient

logger = logging.getLogger(__name__)
User = get_user_model()


class YcoinService:
    """
    Business logic for Ycoin wallets, YP-to-Ycoin conversion,
    atomic debits, and immutable ledger logging.
    """

    @classmethod
    def get_conversion_rate(cls) -> Tuple[int, int]:
        yp_per_block = int(getattr(settings, "YCOIN_YP_PER_BLOCK", 100))
        ycoins_per_block = int(getattr(settings, "YCOIN_COINS_PER_BLOCK", 10))
        return yp_per_block, ycoins_per_block

    @classmethod
    def calculate_conversion(cls, yp_amount: int) -> dict:
        yp_per_block, ycoins_per_block = cls.get_conversion_rate()
        if yp_amount < 0:
            yp_amount = 0
        blocks = yp_amount // yp_per_block
        yp_used = blocks * yp_per_block
        ycoins_earned = blocks * ycoins_per_block
        yp_remainder = yp_amount % yp_per_block
        return {
            "yp_used": yp_used,
            "ycoins_earned": ycoins_earned,
            "yp_remainder": yp_remainder,
            "yp_per_block": yp_per_block,
            "ycoins_per_block": ycoins_per_block,
        }

    @classmethod
    def get_or_create_wallet(cls, user) -> Tuple[YcoinWallet, bool]:
        with transaction.atomic():
            wallet, created = YcoinWallet.objects.select_for_update().get_or_create(
                user=user,
                defaults={
                    "balance": 0,
                    "total_earned_from_conversion": 0,
                    "total_yp_converted": 0,
                    "total_spent": 0,
                },
            )
        return wallet, created

    @classmethod
    def get_wallet_with_yp_summary(cls, user) -> dict:
        wallet, _ = cls.get_or_create_wallet(user)
        yp_per_block, ycoins_per_block = cls.get_conversion_rate()

        yp_summary = {
            "earned_yp": None,
            "deducted_yp": None,
            "total_yp": None,
            "available_yp": None,
        }
        yp_sync_available = True
        convertible = {"yp_used": 0, "ycoins_earned": 0, "yp_remainder": 0}

        try:
            yp_summary = YLabsYPClient.get_yp_balance(user)
            convertible = cls.calculate_conversion(yp_summary["total_yp"])
        except (YPBackendUnavailableError, YPBackendSyncError) as exc:
            logger.warning(f"Could not fetch YP summary from YLabs for user {user.id}: {exc}")
            yp_sync_available = False

        return {
            "wallet": wallet,
            "yp_sync_available": yp_sync_available,
            "total_yp": yp_summary["total_yp"],
            "earned_yp": yp_summary["earned_yp"],
            "deducted_yp": yp_summary["deducted_yp"],
            "convertible_yp": convertible["yp_used"],
            "convertible_ycoins": convertible["ycoins_earned"],
            "unconvertible_yp_remainder": convertible["yp_remainder"],
            "conversion_rate": {
                "yp_per_block": yp_per_block,
                "ycoins_per_block": ycoins_per_block,
                "min_yp": yp_per_block,
            },
        }

    @classmethod
    def _format_conversion_result(
        cls,
        conversion: CoinConversion,
        wallet: YcoinWallet,
        was_already_converted: bool = False,
    ) -> dict:
        return {
            "conversion_id": str(conversion.id),
            "status": conversion.status,
            "was_already_converted": was_already_converted,
            "yp_requested": conversion.yp_requested,
            "yp_used": conversion.yp_converted,
            "yp_left": conversion.yp_balance_after,
            "yp_balance_before": conversion.yp_balance_before,
            "yp_balance_after": conversion.yp_balance_after,
            "ycoins_earned": conversion.ycoins_credited,
            "ycoins": wallet.balance,
            "wallet": wallet,
            "created_at": conversion.created_at,
        }

    @classmethod
    def convert_yp_to_ycoins(
        cls,
        user,
        yp_amount: Optional[int] = None,
        convert_all: bool = False,
        idempotency_key: Optional[str] = None,
    ) -> dict:
        """
        Converts YP to Ycoins at 100 YP = 10 Ycoins (enforcing blocks of 100),
        deducting converted YP directly from YLabs total_yp and crediting YcoinWallet.
        """
        yp_per_block, ycoins_per_block = cls.get_conversion_rate()
        clean_key = (idempotency_key or "").strip() or f"conv:{user.id}:{uuid.uuid4()}"

        # Fast-path idempotency check
        existing = CoinConversion.objects.select_related("wallet").filter(
            idempotency_key=clean_key
        ).first()
        if existing:
            if existing.user_id != user.id:
                raise InvalidConversionAmountError("idempotency_key belongs to another user.")
            if existing.status == CoinConversionStatus.COMPLETED:
                return cls._format_conversion_result(
                    existing, existing.wallet, was_already_converted=True
                )

        if not convert_all:
            if yp_amount is None or isinstance(yp_amount, bool) or not isinstance(yp_amount, int):
                raise InvalidConversionAmountError("yp_amount must be an integer.")
            if yp_amount < yp_per_block:
                raise InvalidConversionAmountError(
                    f"Minimum {yp_per_block} YP is required to convert to Ycoins."
                )

        # Fetch live YP balance from YLabs
        yp_summary = YLabsYPClient.get_yp_balance(user)
        available_yp = int(yp_summary["total_yp"])

        if convert_all:
            yp_requested = available_yp
            calc = cls.calculate_conversion(available_yp)
            yp_used = calc["yp_used"]
            ycoins_earned = calc["ycoins_earned"]
            if yp_used < yp_per_block:
                raise InsufficientYPointsError(
                    f"At least {yp_per_block} YP is required to convert. Available: {available_yp} YP.",
                    available=available_yp,
                    required=yp_per_block,
                )
        else:
            yp_requested = yp_amount
            calc = cls.calculate_conversion(yp_amount)
            yp_used = calc["yp_used"]
            ycoins_earned = calc["ycoins_earned"]
            if yp_used < yp_per_block:
                raise InvalidConversionAmountError(
                    f"Minimum {yp_per_block} YP is required to convert to Ycoins."
                )
            if available_yp < yp_used:
                raise InsufficientYPointsError(
                    f"Insufficient YP balance. Available: {available_yp} YP, required: {yp_used} YP.",
                    available=available_yp,
                    required=yp_used,
                )

        ylabs_idem_key = f"ycoin_conv:{clean_key}"
        deduct_resp = YLabsYPClient.deduct_yp(
            user=user,
            yp_amount=yp_used,
            idempotency_key=ylabs_idem_key,
            metadata={
                "yhub_idempotency_key": clean_key,
                "ycoins_to_credit": ycoins_earned,
            },
        )
        yp_balance_after = int(deduct_resp.get("total_yp", max(0, available_yp - yp_used)))
        yp_balance_before = yp_balance_after + yp_used
        external_deduction_id = str(deduct_resp.get("deduction_id", ""))

        try:
            with transaction.atomic():
                wallet, _ = YcoinWallet.objects.select_for_update().get_or_create(
                    user=user,
                    defaults={
                        "balance": 0,
                        "total_earned_from_conversion": 0,
                        "total_yp_converted": 0,
                        "total_spent": 0,
                    },
                )

                # Re-check inside lock in case of concurrent identical idempotency_key
                concurrent_existing = CoinConversion.objects.filter(
                    idempotency_key=clean_key
                ).first()
                if concurrent_existing:
                    return cls._format_conversion_result(
                        concurrent_existing, wallet, was_already_converted=True
                    )

                wallet.balance += ycoins_earned
                wallet.total_earned_from_conversion += ycoins_earned
                wallet.total_yp_converted += yp_used
                wallet.save(
                    update_fields=[
                        "balance",
                        "total_earned_from_conversion",
                        "total_yp_converted",
                        "updated_at",
                    ]
                )

                ledger_entry = YcoinLedgerEntry.objects.create(
                    wallet=wallet,
                    user=user,
                    entry_type=YcoinEntryType.YP_CONVERSION,
                    delta=ycoins_earned,
                    balance_after=wallet.balance,
                    idempotency_key=f"ledger_conv:{clean_key}",
                    description=f"Converted {yp_used} YP to {ycoins_earned} Ycoins",
                    metadata={
                        "yp_requested": yp_requested,
                        "yp_converted": yp_used,
                        "yp_balance_before": yp_balance_before,
                        "yp_balance_after": yp_balance_after,
                        "external_deduction_id": external_deduction_id,
                    },
                )

                conversion = CoinConversion.objects.create(
                    user=user,
                    wallet=wallet,
                    yp_requested=yp_requested,
                    yp_converted=yp_used,
                    ycoins_credited=ycoins_earned,
                    conversion_rate_yp=yp_per_block,
                    conversion_rate_ycoins=ycoins_per_block,
                    yp_balance_before=yp_balance_before,
                    yp_balance_after=yp_balance_after,
                    source="ylabs",
                    status=CoinConversionStatus.COMPLETED,
                    idempotency_key=clean_key,
                    external_deduction_id=external_deduction_id,
                    ledger_entry=ledger_entry,
                    metadata={
                        "was_already_deducted_on_ylabs": bool(
                            deduct_resp.get("was_already_deducted", False)
                        )
                    },
                )

                return cls._format_conversion_result(
                    conversion, wallet, was_already_converted=False
                )
        except Exception:
            # Compensate YLabs YP deduction if local credit persistence failed
            try:
                YLabsYPClient.reverse_yp_deduction(
                    user=user,
                    idempotency_key=ylabs_idem_key,
                    reason="yhub_conversion_persistence_failed",
                )
            except Exception as rollback_exc:
                logger.critical(
                    f"CRITICAL: Failed to compensate YLabs YP deduction {ylabs_idem_key} "
                    f"for user {user.id}: {rollback_exc}"
                )
            raise

    @classmethod
    def deduct_ycoins(
        cls,
        user,
        amount: int,
        description: str = "Store redemption",
        idempotency_key: Optional[str] = None,
        metadata: Optional[dict] = None,
    ) -> Tuple[YcoinWallet, YcoinLedgerEntry, bool]:
        """
        Atomically deducts Ycoins from the user's wallet with idempotency.
        """
        if not isinstance(amount, int) or isinstance(amount, bool) or amount <= 0:
            raise InvalidConversionAmountError("Deduction amount must be a positive integer.")

        clean_key = (idempotency_key or "").strip() or f"debit:{user.id}:{uuid.uuid4()}"

        with transaction.atomic():
            wallet, _ = YcoinWallet.objects.select_for_update().get_or_create(
                user=user,
                defaults={
                    "balance": 0,
                    "total_earned_from_conversion": 0,
                    "total_yp_converted": 0,
                    "total_spent": 0,
                },
            )

            existing = YcoinLedgerEntry.objects.filter(idempotency_key=clean_key).first()
            if existing:
                if existing.user_id != user.id:
                    raise InvalidConversionAmountError("idempotency_key belongs to another user.")
                return wallet, existing, True

            if wallet.balance < amount:
                raise InsufficientYcoinsError(
                    f"Insufficient Ycoins balance. Available: {wallet.balance}, required: {amount}.",
                    available=wallet.balance,
                    required=amount,
                )

            wallet.balance -= amount
            wallet.total_spent += amount
            wallet.save(update_fields=["balance", "total_spent", "updated_at"])

            entry = YcoinLedgerEntry.objects.create(
                wallet=wallet,
                user=user,
                entry_type=YcoinEntryType.STORE_REDEMPTION,
                delta=-amount,
                balance_after=wallet.balance,
                idempotency_key=clean_key,
                description=(description or "Store redemption")[:255],
                metadata=metadata or {},
            )
            return wallet, entry, False

    @classmethod
    def admin_adjust_ycoins(
        cls,
        email: str,
        amount: int,
        admin_user,
        description: str = "Admin Ycoin adjustment",
        idempotency_key: Optional[str] = None,
    ) -> Tuple[YcoinWallet, YcoinLedgerEntry]:
        """
        Administrative endpoint service to credit or debit Ycoins for a user by email.
        """
        if not isinstance(amount, int) or isinstance(amount, bool) or amount == 0:
            raise ValueError("Adjustment amount must be a non-zero integer.")

        target_user = User.objects.filter(email__iexact=email.strip()).first()
        if not target_user:
            raise ValueError(f"User with email '{email}' not found.")

        clean_key = (idempotency_key or "").strip() or f"admin_adj:{target_user.id}:{uuid.uuid4()}"

        with transaction.atomic():
            wallet, _ = YcoinWallet.objects.select_for_update().get_or_create(
                user=target_user,
                defaults={
                    "balance": 0,
                    "total_earned_from_conversion": 0,
                    "total_yp_converted": 0,
                    "total_spent": 0,
                },
            )

            existing = YcoinLedgerEntry.objects.filter(idempotency_key=clean_key).first()
            if existing:
                return wallet, existing

            if wallet.balance + amount < 0:
                raise InsufficientYcoinsError(
                    f"Cannot debit {abs(amount)} Ycoins; user only has {wallet.balance} Ycoins.",
                    available=wallet.balance,
                    required=abs(amount),
                )

            wallet.balance += amount
            if amount < 0:
                wallet.total_spent += abs(amount)
            wallet.save(update_fields=["balance", "total_spent", "updated_at"])

            entry = YcoinLedgerEntry.objects.create(
                wallet=wallet,
                user=target_user,
                entry_type=YcoinEntryType.ADMIN_ADJUSTMENT,
                delta=amount,
                balance_after=wallet.balance,
                idempotency_key=clean_key,
                description=(description or "Admin Ycoin adjustment")[:255],
                metadata={"admin_user_id": str(admin_user.id), "admin_email": admin_user.email},
            )
            return wallet, entry
