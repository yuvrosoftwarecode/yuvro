import logging
import os
import requests
from django.conf import settings

from authentication.serializers import CustomTokenObtainPairSerializer
from .exceptions import (
    InsufficientYPointsError,
    YPBackendSyncError,
    YPBackendUnavailableError,
)

logger = logging.getLogger(__name__)


class YLabsYPClient:
    """
    HTTP client for reading and atomically deducting user YP from ylabs-backend-api.
    """

    TIMEOUT_SECONDS = 10

    @classmethod
    def get_base_url(cls) -> str:
        url = (
            getattr(settings, "YLABS_BACKEND_URL", None)
            or os.environ.get("YLABS_BACKEND_URL")
            or "http://ylabs-backend:8000"
        )
        return str(url).rstrip("/")

    @classmethod
    def _build_user_headers(cls, user) -> dict:
        token = CustomTokenObtainPairSerializer.get_token(user)
        token["products"] = ["ylabs"]
        access_token = str(token.access_token)
        return {
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        }

    @classmethod
    def get_yp_balance(cls, user) -> dict:
        """
        Fetch the user's current YP balance summary from ylabs-backend-api.
        Returns dict with earned_yp, deducted_yp, total_yp, available_yp.
        """
        url = f"{cls.get_base_url()}/api/lab/yp/balance/"
        headers = cls._build_user_headers(user)
        try:
            resp = requests.get(url, headers=headers, timeout=cls.TIMEOUT_SECONDS)
        except requests.RequestException as exc:
            logger.error(f"Failed to reach YLabs for YP balance (user={user.id}): {exc}")
            raise YPBackendUnavailableError("Unable to reach YLabs service to check YP balance.") from exc

        if resp.status_code != 200:
            logger.error(f"YLabs YP balance error {resp.status_code} (user={user.id}): {resp.text}")
            raise YPBackendSyncError(f"YLabs returned status {resp.status_code} while checking YP balance.")

        data = resp.json() if resp.content else {}
        return {
            "earned_yp": int(data.get("earned_yp", 0)),
            "deducted_yp": int(data.get("deducted_yp", 0)),
            "total_yp": int(data.get("total_yp", 0)),
            "available_yp": int(data.get("available_yp", data.get("total_yp", 0))),
        }

    @classmethod
    def deduct_yp(
        cls,
        user,
        yp_amount: int,
        idempotency_key: str,
        metadata: dict | None = None,
    ) -> dict:
        """
        Atomically deduct yp_amount from user's total_yp in ylabs-backend-api.
        """
        url = f"{cls.get_base_url()}/api/lab/yp/deduct/"
        headers = cls._build_user_headers(user)
        payload = {
            "yp_amount": int(yp_amount),
            "idempotency_key": idempotency_key,
            "reason": "coin_conversion",
            "metadata": metadata or {},
        }
        try:
            resp = requests.post(url, json=payload, headers=headers, timeout=cls.TIMEOUT_SECONDS)
        except requests.RequestException as exc:
            logger.error(f"Failed to reach YLabs to deduct YP (user={user.id}): {exc}")
            raise YPBackendUnavailableError("Unable to reach YLabs service to deduct YP.") from exc

        data = resp.json() if resp.content else {}
        if resp.status_code in (200, 201):
            return data

        if resp.status_code == 400 and data.get("error") == "insufficient_yp":
            raise InsufficientYPointsError(
                data.get("message", "Insufficient YP balance."),
                available=int(data.get("available_yp", 0)),
                required=int(data.get("required_yp", yp_amount)),
            )

        logger.error(f"YLabs YP deduct failed {resp.status_code} (user={user.id}): {resp.text}")
        raise YPBackendSyncError(
            data.get("message") or f"YLabs rejected YP deduction with status {resp.status_code}."
        )

    @classmethod
    def reverse_yp_deduction(
        cls,
        user,
        idempotency_key: str,
        reason: str = "yhub_conversion_rollback",
    ) -> dict:
        """
        Compensating rollback for a YP deduction if crediting Ycoins fails downstream.
        """
        url = f"{cls.get_base_url()}/api/lab/yp/reverse/"
        headers = cls._build_user_headers(user)
        payload = {
            "idempotency_key": idempotency_key,
            "reason": reason,
        }
        try:
            resp = requests.post(url, json=payload, headers=headers, timeout=cls.TIMEOUT_SECONDS)
        except requests.RequestException as exc:
            logger.error(f"Failed to reach YLabs to reverse YP deduction (key={idempotency_key}): {exc}")
            raise YPBackendUnavailableError("Unable to reach YLabs service to reverse YP deduction.") from exc

        if resp.status_code != 200:
            logger.error(f"YLabs YP reverse failed {resp.status_code} (key={idempotency_key}): {resp.text}")
            raise YPBackendSyncError(f"YLabs rejected YP reversal with status {resp.status_code}.")

        return resp.json() if resp.content else {}
