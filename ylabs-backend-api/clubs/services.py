from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Optional
from urllib.parse import quote

import requests
from django.conf import settings
from django.contrib.auth import get_user_model

from core.email_service import EmailService

logger = logging.getLogger(__name__)
User = get_user_model()


def get_yhub_url() -> str:
    return getattr(
        settings,
        "YHUB_INTERNAL_URL",
        os.environ.get("YHUB_INTERNAL_URL", "http://yhub-backend:8000"),
    ).rstrip("/")


def get_signup_url() -> str:
    return f"{EmailService.get_frontend_url()}/auth?tab=signup"


@dataclass
class AccountCheckResult:
    email: str
    account_exists: bool
    eligible: bool
    code: str
    message: str
    user: Optional[object] = None


def check_yhub_email_exists(email: str) -> Optional[bool]:
    """
    Query YHub's check-email endpoint to see if an account exists centrally.
    Returns True if an account exists in YHub, False if available (no account),
    or None if YHub could not be reached.
    """
    url = f"{get_yhub_url()}/api/auth/check-email/?email={quote(email)}"
    try:
        response = requests.get(url, timeout=5)
        if response.status_code == 200:
            data = response.json()
            # check-email returns available=False when an account already exists
            if "available" in data:
                return not bool(data["available"])
        logger.warning(
            "Unexpected response from YHub check-email (%s): %s",
            response.status_code,
            response.text[:200],
        )
        return None
    except requests.RequestException as exc:
        logger.warning("Unable to reach YHub check-email for %s: %s", email, exc)
        return None


def check_account_for_club_invite(email: str) -> AccountCheckResult:
    """
    Verify that an email belongs to an existing, student-eligible account.

    1. Check local YLabs User table first (non-guest users).
    2. If not found locally, check central YHub account registry.
    """
    normalized = (email or "").strip().lower()
    local_user = User.objects.filter(email__iexact=normalized, is_guest_user=False).first()

    if local_user is not None:
        if local_user.role != "student":
            return AccountCheckResult(
                email=normalized,
                account_exists=True,
                eligible=False,
                code="NOT_STUDENT",
                message="Only users with the student role can be invited to a student club.",
                user=local_user,
            )
        return AccountCheckResult(
            email=normalized,
            account_exists=True,
            eligible=True,
            code="OK",
            message="Student account found.",
            user=local_user,
        )

    yhub_exists = check_yhub_email_exists(normalized)
    if yhub_exists is True:
        return AccountCheckResult(
            email=normalized,
            account_exists=True,
            eligible=True,
            code="OK_YHUB",
            message="User account exists on Yuvro.",
            user=None,
        )
    if yhub_exists is False:
        return AccountCheckResult(
            email=normalized,
            account_exists=False,
            eligible=False,
            code="ACCOUNT_NOT_FOUND",
            message=(
                f"No account exists for {normalized}. "
                "Please ask the user to create an account before sending an invitation."
            ),
            user=None,
        )

    return AccountCheckResult(
        email=normalized,
        account_exists=False,
        eligible=False,
        code="ACCOUNT_NOT_FOUND",
        message=(
            f"No account found for {normalized} in Yuvro Labs. "
            "Please ask the user to create an account before sending an invitation."
        ),
        user=None,
    )


def send_club_invitation_email(invitation) -> tuple[bool, Optional[str]]:
    """Send club invitation email and return (sent, error_message)."""
    inviter = invitation.invited_by
    inviter_name = (
        f"{inviter.first_name} {inviter.last_name}".strip()
        or inviter.username
        or inviter.email
    )
    user_name = ""
    if invitation.invited_user:
        user_name = (
            f"{invitation.invited_user.first_name} {invitation.invited_user.last_name}".strip()
            or invitation.invited_user.username
        )

    try:
        sent = EmailService.send_club_invitation(
            to_email=invitation.email,
            club_name=invitation.club.name,
            invite_token=str(invitation.token),
            inviter_name=inviter_name,
            user_name=user_name,
            expiry_days=7,
        )
        return bool(sent), None
    except Exception as exc:
        logger.error("Failed sending club invitation email to %s: %s", invitation.email, exc, exc_info=True)
        return False, str(exc)
