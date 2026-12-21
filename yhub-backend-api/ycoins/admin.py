from django.contrib import admin

from .models import CoinConversion, StoreOrder, YcoinLedgerEntry, YcoinWallet


@admin.register(YcoinWallet)
class YcoinWalletAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "user",
        "balance",
        "total_earned_from_conversion",
        "total_yp_converted",
        "total_spent",
        "updated_at",
    )
    search_fields = ("user__email", "user__username", "id")
    readonly_fields = ("id", "created_at", "updated_at")


@admin.register(YcoinLedgerEntry)
class YcoinLedgerEntryAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "user",
        "entry_type",
        "delta",
        "balance_after",
        "idempotency_key",
        "created_at",
    )
    search_fields = ("user__email", "idempotency_key", "description")
    list_filter = ("entry_type", "created_at")
    readonly_fields = [f.name for f in YcoinLedgerEntry._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(CoinConversion)
class CoinConversionAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "user",
        "yp_requested",
        "yp_converted",
        "ycoins_credited",
        "yp_balance_before",
        "yp_balance_after",
        "status",
        "created_at",
    )
    search_fields = ("user__email", "idempotency_key", "external_deduction_id")
    list_filter = ("status", "source", "created_at")
    readonly_fields = ("id", "created_at", "updated_at")


@admin.register(StoreOrder)
class StoreOrderAdmin(admin.ModelAdmin):
    list_display = (
        "order_code",
        "user",
        "item_type",
        "item_name",
        "quantity",
        "price_ycoins",
        "status",
        "created_at",
    )
    search_fields = ("order_code", "user__email", "item_name", "idempotency_key")
    list_filter = ("item_type", "status", "created_at")
    readonly_fields = ("id", "created_at", "updated_at")
