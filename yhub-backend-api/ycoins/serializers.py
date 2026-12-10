from rest_framework import serializers

from .models import CoinConversion, StoreItemType, StoreOrder, YcoinLedgerEntry, YcoinWallet


class YcoinWalletSerializer(serializers.ModelSerializer):
    """Read-only representation of a user's Ycoin wallet."""

    class Meta:
        model = YcoinWallet
        fields = [
            "id",
            "balance",
            "total_earned_from_conversion",
            "total_yp_converted",
            "total_spent",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields


class ConvertYpRequestSerializer(serializers.Serializer):
    """Validates YP-to-Ycoins conversion requests."""

    yp_amount = serializers.IntegerField(required=False, min_value=1)
    yp_to_convert = serializers.IntegerField(required=False, min_value=1)
    convert_all = serializers.BooleanField(required=False, default=False)
    idempotency_key = serializers.CharField(required=False, allow_blank=True, max_length=255, default=None)
    client_request_id = serializers.CharField(required=False, allow_blank=True, max_length=255, default=None)

    def validate(self, attrs):
        yp_amount = attrs.get("yp_amount")
        yp_to_convert = attrs.get("yp_to_convert")
        convert_all = attrs.get("convert_all", False)

        resolved_amount = yp_amount if yp_amount is not None else yp_to_convert
        if not convert_all and resolved_amount is None:
            raise serializers.ValidationError(
                {"yp_amount": "Provide yp_amount (or yp_to_convert), or set convert_all=true."}
            )

        attrs["resolved_yp_amount"] = resolved_amount
        attrs["resolved_idempotency_key"] = (
            attrs.get("idempotency_key") or attrs.get("client_request_id") or None
        )
        return attrs


class CoinConversionSerializer(serializers.ModelSerializer):
    """Read-only serializer for YP-to-Ycoin conversion history."""

    class Meta:
        model = CoinConversion
        fields = [
            "id",
            "yp_requested",
            "yp_converted",
            "ycoins_credited",
            "conversion_rate_yp",
            "conversion_rate_ycoins",
            "yp_balance_before",
            "yp_balance_after",
            "source",
            "status",
            "created_at",
        ]
        read_only_fields = fields


class YcoinLedgerEntrySerializer(serializers.ModelSerializer):
    """Read-only serializer for immutable Ycoin ledger history."""

    class Meta:
        model = YcoinLedgerEntry
        fields = [
            "id",
            "entry_type",
            "delta",
            "balance_after",
            "description",
            "created_at",
        ]
        read_only_fields = fields


class DeductYcoinsRequestSerializer(serializers.Serializer):
    """Validates requests to deduct Ycoins from the authenticated user's wallet."""

    amount = serializers.IntegerField(required=True, min_value=1)
    description = serializers.CharField(required=False, allow_blank=True, max_length=255, default="Store redemption")
    idempotency_key = serializers.CharField(required=False, allow_blank=True, max_length=255, default=None)
    metadata = serializers.DictField(required=False, default=dict)


class AdminAdjustYcoinsRequestSerializer(serializers.Serializer):
    """Validates admin Ycoin adjustment requests."""

    email = serializers.EmailField(required=True)
    amount = serializers.IntegerField(required=True)
    description = serializers.CharField(required=False, allow_blank=True, max_length=255, default="Admin Ycoin adjustment")
    idempotency_key = serializers.CharField(required=False, allow_blank=True, max_length=255, default=None)

    def validate_amount(self, value):
        if value == 0:
            raise serializers.ValidationError("Adjustment amount cannot be zero.")
        return value


class RedeemStoreItemRequestSerializer(serializers.Serializer):
    """Validates Ycoin Store item redemptions."""

    item_type = serializers.ChoiceField(choices=StoreItemType.choices, required=True)
    item_id = serializers.CharField(required=True, max_length=100)
    item_name = serializers.CharField(required=False, allow_blank=True, max_length=255, default="")
    quantity = serializers.IntegerField(required=False, min_value=1, default=1)
    amount_inr = serializers.IntegerField(required=False, min_value=1, default=None, allow_null=True)
    email = serializers.EmailField(required=False, allow_blank=True, default="")
    idempotency_key = serializers.CharField(required=False, allow_blank=True, max_length=255, default=None)


class StoreOrderSerializer(serializers.ModelSerializer):
    """Read-only serializer for Ycoin Store orders."""

    class Meta:
        model = StoreOrder
        fields = [
            "id",
            "order_code",
            "item_type",
            "item_id",
            "item_name",
            "quantity",
            "price_ycoins",
            "status",
            "email",
            "metadata",
            "created_at",
        ]
        read_only_fields = fields
