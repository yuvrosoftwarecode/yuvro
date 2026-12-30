import logging
import os
import secrets
import string

import requests
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction

from recruiter.services import delete_user_in_yhub, get_yhub_url, register_user_in_yhub

from .models import CollegeMember, Profile

logger = logging.getLogger(__name__)
User = get_user_model()


def _internal_secret() -> str:
    return getattr(
        settings,
        "INTERNAL_API_SECRET",
        os.environ.get("INTERNAL_API_SECRET", "dev-secret-key"),
    )


def sync_role_in_yhub(*, email: str = "", user_id: str | None = None, role: str, product: str = "ylabs") -> dict | None:
    url = f"{get_yhub_url()}/api/auth/internal/sync-role/"
    payload = {"role": role, "product": product}
    if user_id:
        payload["user_id"] = str(user_id)
    if email:
        payload["email"] = email

    try:
        response = requests.post(
            url,
            json=payload,
            headers={"X-Internal-Secret": _internal_secret()},
            timeout=10,
        )
        if response.status_code == 200:
            return response.json()
        if response.status_code == 404:
            return None
        try:
            detail = response.json()
        except Exception:
            detail = response.text
        raise ValueError(f"Failed to sync role in YHub: {detail}")
    except requests.exceptions.RequestException as exc:
        logger.error("Network error syncing role in YHub for %s: %s", email or user_id, exc)
        raise RuntimeError("Unable to reach YHub to sync user role.") from exc


def _generate_unique_username(email: str, preferred: str | None = None) -> str:
    base = (preferred or email.split("@")[0] or "collegeuser").strip()
    base = "".join(ch if (ch.isalnum() or ch in "._-") else "_" for ch in base)[:120] or "user"
    candidate = base
    counter = 1
    while User.objects.filter(username__iexact=candidate).exists():
        suffix = f"_{counter}"
        candidate = f"{base[: 150 - len(suffix)]}{suffix}"
        counter += 1
    return candidate


def provision_or_assign_college_user(
    *,
    college,
    email: str,
    role: str,
    first_name: str = "",
    last_name: str = "",
    username: str | None = None,
    password: str | None = None,
    created_by=None,
):
    """
    Create a new user (in YHub + YLabs) or assign an existing user to `college`
    with the given college role (`college_admin`, `college_club_head`, `college_club_member`),
    enforcing `college.college_email_regex` if configured.
    """
    valid_roles = {
        CollegeMember.ROLE_COLLEGE_ADMIN,
        CollegeMember.ROLE_CLUB_HEAD,
        CollegeMember.ROLE_CLUB_MEMBER,
    }
    if role not in valid_roles:
        raise ValueError(f"Invalid college role '{role}'.")

    normalized_email = (email or "").strip().lower()
    if not normalized_email:
        raise ValueError("Email is required.")

    if not college.matches_email_regex(normalized_email):
        raise ValueError(
            f"Email '{normalized_email}' does not match {college.name}'s required pattern ({college.college_email_regex})."
        )

    existing_user = User.objects.filter(email__iexact=normalized_email).first()
    if existing_user:
        if existing_user.role in ("admin", "recruiter") or existing_user.is_superuser:
            raise ValueError(
                f"Cannot assign user '{normalized_email}' because they already hold role '{existing_user.role}'."
            )
        if existing_user.role == CollegeMember.ROLE_COLLEGE_ADMIN and role != CollegeMember.ROLE_COLLEGE_ADMIN:
            raise ValueError(
                f"User '{normalized_email}' is a College Admin and cannot be assigned as a Club Head or Club Member."
            )
        if (
            existing_user.role == CollegeMember.ROLE_CLUB_HEAD
            and role == CollegeMember.ROLE_CLUB_MEMBER
        ):
            raise ValueError(
                f"User '{normalized_email}' is already a Club Head and cannot be downgraded to Club Member."
            )
        other_membership = (
            CollegeMember.objects.filter(user=existing_user, is_active=True)
            .exclude(college=college)
            .select_related("college")
            .first()
        )
        if other_membership:
            raise ValueError(
                f"User '{normalized_email}' is already assigned to {other_membership.college.name}."
            )
        profile_existing = getattr(existing_user, "profile", None)
        if (
            profile_existing
            and profile_existing.college_id
            and profile_existing.college_id != college.id
            and existing_user.role != "student"
        ):
            raise ValueError(
                f"User '{normalized_email}' belongs to a different college."
            )

        sync_role_in_yhub(email=existing_user.email, user_id=str(existing_user.id), role=role)
        with transaction.atomic():
            update_fields = []
            if existing_user.role != role:
                existing_user.role = role
                update_fields.append("role")
            if first_name and not existing_user.first_name:
                existing_user.first_name = first_name.strip()
                update_fields.append("first_name")
            if last_name and not existing_user.last_name:
                existing_user.last_name = last_name.strip()
                update_fields.append("last_name")
            if update_fields:
                existing_user.save(update_fields=update_fields)

            profile, _ = Profile.objects.get_or_create(user=existing_user)
            profile_changed = False
            if profile.college_id != college.id:
                profile.college = college
                profile_changed = True
            full_name = f"{existing_user.first_name} {existing_user.last_name}".strip()
            if full_name and not profile.full_name:
                profile.full_name = full_name
                profile_changed = True
            if profile_changed:
                profile.save()

            membership, _ = CollegeMember.objects.update_or_create(
                user=existing_user,
                college=college,
                defaults={
                    "role": role,
                    "is_active": True,
                    "created_by": created_by,
                },
            )
        return existing_user, membership, False

    # User does not exist locally yet -> check if they already exist in YHub or register new
    if password and len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")

    raw_password = password or "".join(
        secrets.choice(string.ascii_letters + string.digits) for _ in range(16)
    )
    chosen_username = _generate_unique_username(normalized_email, username)
    clean_first = (first_name or "").strip()
    clean_last = (last_name or "").strip()

    synced_existing = sync_role_in_yhub(email=normalized_email, role=role)
    created_in_yhub = False
    yhub_data = synced_existing

    if yhub_data is None:
        if not password:
            raise ValueError("Password (min 8 characters) is required when creating a new user account.")
        yhub_resp = register_user_in_yhub(
            email=normalized_email,
            username=chosen_username,
            password=raw_password,
            first_name=clean_first or chosen_username,
            last_name=clean_last,
            roles={"ylabs": role},
        )
        yhub_data = (yhub_resp or {}).get("user") or yhub_resp or {}
        created_in_yhub = True

    try:
        with transaction.atomic():
            user_kwargs = {
                "email": normalized_email,
                "username": yhub_data.get("username") or chosen_username,
                "first_name": clean_first or yhub_data.get("first_name", ""),
                "last_name": clean_last or yhub_data.get("last_name", ""),
                "role": role,
                "is_active": True,
            }
            yhub_user_id = yhub_data.get("id")
            if yhub_user_id:
                user_kwargs["id"] = yhub_user_id

            user = User(**user_kwargs)
            user.set_unusable_password()
            user.save()

            profile, _ = Profile.objects.get_or_create(user=user)
            profile.college = college
            full_name = f"{user.first_name} {user.last_name}".strip()
            if full_name:
                profile.full_name = full_name
            profile.save()

            membership, _ = CollegeMember.objects.update_or_create(
                user=user,
                college=college,
                defaults={
                    "role": role,
                    "is_active": True,
                    "created_by": created_by,
                },
            )
            return user, membership, created_in_yhub
    except Exception:
        if created_in_yhub:
            delete_user_in_yhub(normalized_email)
        raise
