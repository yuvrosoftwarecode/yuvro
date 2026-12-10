from django.urls import path

from .views import (
    AdminAdjustYcoinsView,
    AdminUserYcoinWalletView,
    CoinConversionHistoryView,
    ConversionRateView,
    ConvertYpView,
    DeductYcoinsView,
    RedeemStoreItemView,
    StoreOrderListView,
    YcoinLedgerHistoryView,
    YcoinWalletView,
)

app_name = "ycoins"

urlpatterns = [
    path("wallet/", YcoinWalletView.as_view(), name="wallet"),
    path("rate/", ConversionRateView.as_view(), name="rate"),
    path("convert/", ConvertYpView.as_view(), name="convert"),
    path("conversions/", CoinConversionHistoryView.as_view(), name="conversions"),
    path("history/", YcoinLedgerHistoryView.as_view(), name="ledger_history"),
    path("deduct/", DeductYcoinsView.as_view(), name="deduct"),
    path("redeem/", RedeemStoreItemView.as_view(), name="redeem"),
    path("orders/", StoreOrderListView.as_view(), name="orders"),
    path("admin/adjust/", AdminAdjustYcoinsView.as_view(), name="admin_adjust"),
    path("admin/user-wallet/", AdminUserYcoinWalletView.as_view(), name="admin_user_wallet"),
]
