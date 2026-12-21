import os
import requests
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Sum
from .models import (
    TicketProgressStatus,
    UserLabSprintTicketSubmission,
    UserYPDeduction,
    YPDeductionStatus,
)

User = get_user_model()


class InsufficientYPError(Exception):
    """Raised when a user does not have enough available YP to deduct."""

    def __init__(self, message: str = "Insufficient YP balance", available: int = 0, required: int = 0):
        super().__init__(message)
        self.available = available
        self.required = required


class YPDeductionNotFoundError(Exception):
    """Raised when a YP deduction record cannot be found for reversal."""
    pass


def get_user_yp_summary(user) -> dict:
    """
    Compute the user's earned YP, deducted YP, and net available total_yp.
    """
    earned_yp = (
        UserLabSprintTicketSubmission.objects.filter(
            user=user,
            ticket_status__in=[TicketProgressStatus.IN_REVIEW, TicketProgressStatus.DONE],
        ).aggregate(total=Sum("yuvro_points"))["total"]
        or 0
    )
    deducted_yp = (
        UserYPDeduction.objects.filter(
            user=user,
            status=YPDeductionStatus.APPLIED,
        ).aggregate(total=Sum("yp_amount"))["total"]
        or 0
    )
    total_yp = max(0, int(earned_yp) - int(deducted_yp))
    return {
        "earned_yp": int(earned_yp),
        "deducted_yp": int(deducted_yp),
        "total_yp": total_yp,
        "available_yp": total_yp,
    }


def deduct_user_yp(
    user,
    yp_amount: int,
    idempotency_key: str,
    reason: str = "coin_conversion",
    metadata: dict | None = None,
):
    """
    Atomically deducts YP from the user's total_yp with row locking and idempotency.
    Returns (deduction_obj, updated_summary_dict, was_already_deducted).
    """
    if not isinstance(yp_amount, int) or isinstance(yp_amount, bool) or yp_amount <= 0:
        raise ValueError("yp_amount must be a positive integer.")

    clean_key = (idempotency_key or "").strip()
    if not clean_key:
        raise ValueError("idempotency_key is required.")

    with transaction.atomic():
        # Lock the user row to serialize concurrent YP deductions for the same user.
        User.objects.select_for_update().get(pk=user.pk)

        existing = UserYPDeduction.objects.filter(idempotency_key=clean_key).first()
        if existing:
            if existing.user_id != user.id:
                raise ValueError("idempotency_key belongs to a different user.")
            if existing.status == YPDeductionStatus.REVERSED:
                raise ValueError("This idempotency_key was previously reversed and cannot be reused.")
            if existing.yp_amount != yp_amount:
                raise ValueError("idempotency_key already used with a different yp_amount.")
            return existing, get_user_yp_summary(user), True

        summary = get_user_yp_summary(user)
        if summary["total_yp"] < yp_amount:
            raise InsufficientYPError(
                f"Insufficient YP balance. Available: {summary['total_yp']}, required: {yp_amount}.",
                available=summary["total_yp"],
                required=yp_amount,
            )

        deduction = UserYPDeduction.objects.create(
            user=user,
            yp_amount=yp_amount,
            reason=(reason or "coin_conversion")[:100],
            idempotency_key=clean_key,
            status=YPDeductionStatus.APPLIED,
            metadata=metadata or {},
        )
        return deduction, get_user_yp_summary(user), False


def reverse_user_yp_deduction(
    user,
    idempotency_key: str,
    reason: str = "conversion_rollback",
):
    """
    Atomically reverses an applied YP deduction by idempotency_key.
    Returns (deduction_obj, updated_summary_dict, was_already_reversed).
    """
    clean_key = (idempotency_key or "").strip()
    if not clean_key:
        raise ValueError("idempotency_key is required.")

    with transaction.atomic():
        User.objects.select_for_update().get(pk=user.pk)
        deduction = UserYPDeduction.objects.filter(
            user=user,
            idempotency_key=clean_key,
        ).first()
        if not deduction:
            raise YPDeductionNotFoundError(f"No YP deduction found for key '{clean_key}'.")

        if deduction.status == YPDeductionStatus.REVERSED:
            return deduction, get_user_yp_summary(user), True

        meta = dict(deduction.metadata or {})
        meta["reversal_reason"] = reason
        deduction.status = YPDeductionStatus.REVERSED
        deduction.metadata = meta
        deduction.save(update_fields=["status", "metadata", "updated_at"])
        return deduction, get_user_yp_summary(user), False

def evaluate_and_score_submission(submission):
    ticket = submission.lab_sprint_ticket
    scoring_rules = ticket.scoring_rules or {}
    expected_solution = ticket.solution or {}
    
    expected_query = expected_solution.get("query.sql", "").strip()
    user_query = submission.solution.strip()
    expected_output = expected_solution.get("expected_output", "")
    
    system_query = scoring_rules.get("system_query", "").strip()
    expected_result = scoring_rules.get("expected_result", "").strip()
    
    payload = {
        "database_engine": "sqlite",
        "user_id": str(submission.user.id),
        "lab_id": str(ticket.sprint.lab.id),
        "sprint_id": str(ticket.sprint.id),
        "user_query": user_query,
        "expected_query": expected_query,
        "user_output": submission.solution_output,
        "expected_output": expected_output,
        "scoring_rules": scoring_rules,
        "system_query": system_query,
        "expected_result": expected_result
    }
    
    if ticket.sprint.lab.type == 'DATABASE':
        try:
            executer_host = os.environ.get("CODE_EXECUTOR_URL", os.environ.get("CODE_EXECUTER_URL", "http://yuvro-code-executor:8009"))
            response = requests.post(f"{executer_host}/workspace/database_evaluate", json=payload, timeout=5)
            if response.status_code == 200:
                eval_data = response.json()
                final_score_pct = eval_data.get("final_score_pct", 0.0)
            else:
                final_score_pct = 0.0
        except requests.RequestException:
            final_score_pct = 0.0
            
        total_points = int(ticket.yuvro_points * final_score_pct)
    else:
        # For non-database labs, we trust the test results set by the frontend/other evaluators.
        # If no valid solution_output is present, award nothing (never infer a pass from status alone).
        try:
            import json
            parsed = json.loads(submission.solution_output)
            test_pct = parsed.get("percentage", parsed.get("total_score", 0.0))
            final_score_pct = max(0.0, min(float(test_pct), 100.0)) / 100.0
        except Exception:
            final_score_pct = 0.0
                
        total_points = int(ticket.yuvro_points * final_score_pct)
    
    if submission.solution_revealed:
        total_points = 0
    elif submission.hint_penalty_applied:
        total_points = total_points // 2
        
    submission.yuvro_points = total_points
    
    if total_points >= ticket.yuvro_points and ticket.yuvro_points > 0:
        submission.ticket_status = TicketProgressStatus.DONE
    elif total_points > 0:
        submission.ticket_status = TicketProgressStatus.IN_REVIEW
    elif final_score_pct < 0.7 and submission.ticket_status == TicketProgressStatus.DONE:
        submission.ticket_status = TicketProgressStatus.IN_PROGRESS
        
    return total_points
