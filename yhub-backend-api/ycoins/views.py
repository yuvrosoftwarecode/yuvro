import logging

from django.contrib.auth import get_user_model
from rest_framework import generics, permissions, status, views
from rest_framework.response import Response

from .exceptions import (
    InsufficientYPointsError,
    InsufficientYcoinsError,
    InvalidConversionAmountError,
    YPBackendSyncError,
    YPBackendUnavailableError,
)
from .models import CoinConversion, StoreOrder, YcoinLedgerEntry
from .pagination import YcoinHistoryPagination
from .serializers import (
    AdminAdjustYcoinsRequestSerializer,
    CoinConversionSerializer,
    ConvertYpRequestSerializer,
    DeductYcoinsRequestSerializer,
    RedeemStoreItemRequestSerializer,
    StoreOrderSerializer,
    YcoinLedgerEntrySerializer,
    YcoinWalletSerializer,
)
from .services import YcoinService
from .throttles import CoinConversionRateThrottle, YcoinDeductionRateThrottle

logger = logging.getLogger(__name__)
User = get_user_model()


def is_admin_or_staff(user) -> bool:
    if not user or not user.is_authenticated:
        return False
    if getattr(user, "is_staff", False) or getattr(user, "is_superuser", False):
        return True
    if hasattr(user, "is_admin") and callable(user.is_admin) and user.is_admin():
        return True
    if getattr(user, "role", None) == "admin":
        return True
    roles = getattr(user, "roles", None)
    if isinstance(roles, dict) and any(r == "admin" for r in roles.values()):
        return True
    return False


class YcoinWalletView(views.APIView):
    """
    Returns the authenticated user's Ycoin wallet balance alongside
    live available YP from YLabs and conversion rate details.
    """

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        summary = YcoinService.get_wallet_with_yp_summary(request.user)
        wallet_data = YcoinWalletSerializer(summary["wallet"]).data
        return Response(
            {
                **wallet_data,
                "ycoins": summary["wallet"].balance,
                "yp": summary["total_yp"],
                "total_yp": summary["total_yp"],
                "earned_yp": summary["earned_yp"],
                "deducted_yp": summary["deducted_yp"],
                "convertible_yp": summary["convertible_yp"],
                "convertible_ycoins": summary["convertible_ycoins"],
                "unconvertible_yp_remainder": summary["unconvertible_yp_remainder"],
                "yp_sync_available": summary["yp_sync_available"],
                "conversion_rate": summary["conversion_rate"],
            },
            status=status.HTTP_200_OK,
        )


class ConversionRateView(views.APIView):
    """
    Returns the current YP -> Ycoins conversion rate configuration.
    Supports optional `?yp=<int>` preview calculation.
    """

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        yp_per_block, ycoins_per_block = YcoinService.get_conversion_rate()
        payload = {
            "yp_per_block": yp_per_block,
            "ycoins_per_block": ycoins_per_block,
            "min_yp": yp_per_block,
        }
        raw_yp = request.query_params.get("yp")
        if raw_yp is not None:
            try:
                yp_val = max(0, int(raw_yp))
            except (TypeError, ValueError):
                return Response(
                    {"error": "invalid_yp", "message": "Query parameter 'yp' must be an integer."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            payload["preview"] = YcoinService.calculate_conversion(yp_val)
        return Response(payload, status=status.HTTP_200_OK)


class ConvertYpView(views.APIView):
    """
    Converts the authenticated user's YP into Ycoins in blocks of 100
    (100 YP = 10 Ycoins), deducting converted YP directly from YLabs total_yp.
    """

    permission_classes = [permissions.IsAuthenticated]
    throttle_classes = [CoinConversionRateThrottle]

    def post(self, request):
        serializer = ConvertYpRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        yp_amount = serializer.validated_data.get("resolved_yp_amount")
        convert_all = serializer.validated_data.get("convert_all", False)
        idempotency_key = serializer.validated_data.get("resolved_idempotency_key")

        try:
            result = YcoinService.convert_yp_to_ycoins(
                user=request.user,
                yp_amount=yp_amount,
                convert_all=convert_all,
                idempotency_key=idempotency_key,
            )
            wallet_data = YcoinWalletSerializer(result["wallet"]).data
            response_body = {
                "conversion_id": result["conversion_id"],
                "status": result["status"],
                "was_already_converted": result["was_already_converted"],
                "yp_requested": result["yp_requested"],
                "yp_used": result["yp_used"],
                "yp_left": result["yp_left"],
                "yp_balance_before": result["yp_balance_before"],
                "yp_balance_after": result["yp_balance_after"],
                "ycoins_earned": result["ycoins_earned"],
                "ycoins": result["ycoins"],
                "wallet": wallet_data,
                "created_at": result["created_at"].isoformat() if result["created_at"] else None,
            }
            return Response(
                response_body,
                status=status.HTTP_200_OK if result["was_already_converted"] else status.HTTP_201_CREATED,
            )
        except InvalidConversionAmountError as exc:
            return Response(
                {"error": "invalid_conversion_amount", "message": str(exc)},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except InsufficientYPointsError as exc:
            return Response(
                {
                    "error": "insufficient_yp",
                    "message": str(exc),
                    "available_yp": exc.available,
                    "required_yp": exc.required,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        except YPBackendUnavailableError as exc:
            return Response(
                {"error": "ylabs_unavailable", "message": str(exc)},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except YPBackendSyncError as exc:
            return Response(
                {"error": "ylabs_sync_failed", "message": str(exc)},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        except Exception as exc:
            logger.error(f"Coin conversion failed for user {request.user.id}: {exc}", exc_info=True)
            return Response(
                {"error": "conversion_failed", "message": "Failed to complete coin conversion."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class CoinConversionHistoryView(generics.ListAPIView):
    """Paginated list of the authenticated user's YP-to-Ycoin conversions."""

    permission_classes = [permissions.IsAuthenticated]
    serializer_class = CoinConversionSerializer
    pagination_class = YcoinHistoryPagination

    def get_queryset(self):
        return CoinConversion.objects.filter(user=self.request.user).order_by("-created_at")


class YcoinLedgerHistoryView(generics.ListAPIView):
    """Paginated append-only Ycoin ledger history for the authenticated user."""

    permission_classes = [permissions.IsAuthenticated]
    serializer_class = YcoinLedgerEntrySerializer
    pagination_class = YcoinHistoryPagination

    def get_queryset(self):
        return YcoinLedgerEntry.objects.filter(user=self.request.user).order_by("-created_at")


class DeductYcoinsView(views.APIView):
    """Atomically deducts Ycoins from the authenticated user's wallet."""

    permission_classes = [permissions.IsAuthenticated]
    throttle_classes = [YcoinDeductionRateThrottle]

    def post(self, request):
        serializer = DeductYcoinsRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        amount = serializer.validated_data["amount"]
        description = serializer.validated_data.get("description") or "Store redemption"
        idempotency_key = serializer.validated_data.get("idempotency_key")
        metadata = serializer.validated_data.get("metadata") or {}

        try:
            wallet, entry, was_already_deducted = YcoinService.deduct_ycoins(
                user=request.user,
                amount=amount,
                description=description,
                idempotency_key=idempotency_key,
                metadata=metadata,
            )
            return Response(
                {
                    "success": True,
                    "was_already_deducted": was_already_deducted,
                    "ycoins_deducted": amount,
                    "ycoins": wallet.balance,
                    "wallet": YcoinWalletSerializer(wallet).data,
                    "ledger_entry": YcoinLedgerEntrySerializer(entry).data,
                },
                status=status.HTTP_200_OK,
            )
        except InsufficientYcoinsError as exc:
            return Response(
                {
                    "error": "insufficient_ycoins",
                    "message": str(exc),
                    "available": exc.available,
                    "required": exc.required,
                },
                status=status.HTTP_402_PAYMENT_REQUIRED,
            )
        except InvalidConversionAmountError as exc:
            return Response(
                {"error": "invalid_request", "message": str(exc)},
                status=status.HTTP_400_BAD_REQUEST,
            )


class AdminAdjustYcoinsView(views.APIView):
    """Staff/Admin endpoint to credit or debit Ycoins on a user's wallet."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        if not is_admin_or_staff(request.user):
            return Response(
                {"error": "forbidden", "message": "Administrative privileges required."},
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = AdminAdjustYcoinsRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        email = serializer.validated_data["email"]
        amount = serializer.validated_data["amount"]
        description = serializer.validated_data.get("description") or "Admin Ycoin adjustment"
        idempotency_key = serializer.validated_data.get("idempotency_key")

        try:
            wallet, entry = YcoinService.admin_adjust_ycoins(
                email=email,
                amount=amount,
                admin_user=request.user,
                description=description,
                idempotency_key=idempotency_key,
            )
            return Response(
                {
                    "status": "success",
                    "wallet": YcoinWalletSerializer(wallet).data,
                    "ledger_entry": YcoinLedgerEntrySerializer(entry).data,
                },
                status=status.HTTP_200_OK,
            )
        except InsufficientYcoinsError as exc:
            return Response(
                {
                    "error": "insufficient_ycoins",
                    "message": str(exc),
                    "available": exc.available,
                    "required": exc.required,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        except ValueError as exc:
            return Response(
                {"error": "invalid_request", "message": str(exc)},
                status=status.HTTP_400_BAD_REQUEST,
            )


class AdminUserYcoinWalletView(views.APIView):
    """Staff/Admin endpoint to inspect a user's Ycoin wallet by email."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        if not is_admin_or_staff(request.user):
            return Response(
                {"error": "forbidden", "message": "Administrative privileges required."},
                status=status.HTTP_403_FORBIDDEN,
            )

        email = (request.query_params.get("email") or "").strip()
        if not email:
            return Response(
                {"error": "missing_email", "message": "Email query parameter is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        target_user = User.objects.filter(email__iexact=email).first()
        if not target_user:
            return Response(
                {
                    "balance": 0,
                    "total_earned_from_conversion": 0,
                    "total_yp_converted": 0,
                    "total_spent": 0,
                },
                status=status.HTTP_200_OK,
            )

        wallet, _ = YcoinService.get_or_create_wallet(target_user)
        return Response(YcoinWalletSerializer(wallet).data, status=status.HTTP_200_OK)


class RedeemStoreItemView(views.APIView):
    """
    Atomically deducts Ycoins and fulfills the redeemed store item
    (AI credits, mock interviews, shopping voucher, or premium job account).
    """

    permission_classes = [permissions.IsAuthenticated]
    throttle_classes = [YcoinDeductionRateThrottle]

    def post(self, request):
        serializer = RedeemStoreItemRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        try:
            result = YcoinService.redeem_store_item(
                user=request.user,
                item_type=data["item_type"],
                item_id=data["item_id"],
                item_name=data.get("item_name", ""),
                quantity=data.get("quantity", 1),
                amount_inr=data.get("amount_inr"),
                email=data.get("email", ""),
                idempotency_key=data.get("idempotency_key"),
            )
            order = result["order"]
            return Response(
                {
                    "order_id": order.order_code,
                    "status": order.status,
                    "ycoins": result["wallet"].balance,
                    "was_already_redeemed": result["was_already_redeemed"],
                    "ai_credits_total_available": result["ai_credits_total_available"],
                    "mock_interviews_available": result["mock_interviews_available"],
                    "order": StoreOrderSerializer(order).data,
                },
                status=status.HTTP_200_OK if result["was_already_redeemed"] else status.HTTP_201_CREATED,
            )
        except InsufficientYcoinsError as exc:
            return Response(
                {
                    "error": "insufficient_ycoins",
                    "message": str(exc),
                    "available": exc.available,
                    "required": exc.required,
                },
                status=status.HTTP_402_PAYMENT_REQUIRED,
            )
        except InvalidConversionAmountError as exc:
            return Response(
                {"error": "invalid_store_item", "message": str(exc)},
                status=status.HTTP_400_BAD_REQUEST,
            )


class StoreOrderListView(generics.ListAPIView):
    """Lists persisted Ycoin Store orders for the authenticated user."""

    permission_classes = [permissions.IsAuthenticated]
    serializer_class = StoreOrderSerializer
    pagination_class = None

    def get_queryset(self):
        return StoreOrder.objects.filter(user=self.request.user).order_by("-created_at")
