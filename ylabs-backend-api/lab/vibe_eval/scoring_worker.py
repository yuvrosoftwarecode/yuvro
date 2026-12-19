"""
Durable database-backed background scoring worker for Vibe Coding evaluations.

No external task queue (Celery/Redis/RQ) exists in the project infrastructure,
so scoring jobs are persisted in PostgreSQL (`VibeScoringJob`) with atomic row
locking (`select_for_update`), worker leases & heartbeats, stale-lease recovery
across backend restarts, immutable frozen evidence checksums, and strict retry
bounds.
"""

import hashlib
import json
import logging
import os
import socket
import threading
import uuid
from datetime import timedelta
from typing import Any, Dict, Optional, Tuple

from django.conf import settings
from django.db import close_old_connections, connection, transaction
from django.db.models import Q
from django.utils import timezone

from lab.models import (
    VibeBehaviouralEvent,
    VibeCodingSession,
    VibeEvaluationReport,
    VibeScoringJob,
)
from lab.vibe_eval.challenges import get_challenge_definition
from lab.vibe_eval.efficiency import analyze_cost_efficiency
from lab.vibe_eval.judge import (
    JudgeUnavailableError,
    evaluate_session_with_judge,
)

logger = logging.getLogger(__name__)

JOB_LEASE_SECONDS = int(os.environ.get("VIBE_JOB_LEASE_SECONDS", "25"))
HEARTBEAT_INTERVAL_SECONDS = int(os.environ.get("VIBE_JOB_HEARTBEAT_SECONDS", "7"))
JOB_TIMEOUT_SECONDS = int(os.environ.get("VIBE_JOB_TIMEOUT_SECONDS", "90"))
DEFAULT_MAX_SCORING_RETRIES = 5


def compute_evidence_checksum(packet: Dict[str, Any]) -> str:
    """Compute a stable SHA-256 checksum over the canonical frozen evidence packet."""
    canonical = json.dumps(packet or {}, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def make_worker_id() -> str:
    """Build a unique worker identifier per claimed execution."""
    host = socket.gethostname() or "ylabs"
    return f"{host}:{os.getpid()}:{uuid.uuid4().hex[:10]}"


def build_frozen_evidence_packet(
    session: VibeCodingSession,
    frozen_files: Dict[str, str],
    v1_mistake: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Freeze and snapshot every evaluation artifact into a single immutable packet
    before scoring begins so retries and crash recoveries always score identical
    evidence.
    """
    proj = session.vitarka_project
    interactions = list(
        session.ai_interactions.order_by("turn_index", "created_at").values(
            "turn_index",
            "mode",
            "prompt",
            "response",
            "prompt_tokens",
            "completion_tokens",
            "total_tokens",
            "planted_challenge_key",
            "candidate_action",
            "metadata",
        )
    )
    events = []
    for ev in session.events.order_by("created_at").values(
        "event_type",
        "phase",
        "metadata",
        "client_timestamp",
    ):
        ts = ev.get("client_timestamp")
        events.append(
            {
                "event_type": ev.get("event_type"),
                "phase": ev.get("phase"),
                "metadata": ev.get("metadata") or {},
                "client_timestamp": ts.isoformat() if hasattr(ts, "isoformat") else ts,
            }
        )
    efficiency_report = session.cost_efficiency_snapshot or analyze_cost_efficiency(
        interactions=interactions,
        events=events,
        token_budget=session.token_budget,
    )
    clean_files = dict(frozen_files or {})

    raw_packet = {
        "evidence_version": "v1",
        "id": str(session.id),
        "vitarka_project_id": str(proj.id) if proj else "",
        "project_key": session.project_key,
        "attempt_number": int(session.attempt_number or 1),
        "challenge_key": session.challenge.challenge_key if session.challenge else "vitarka-custom-v1",
        "project_metadata": {
            "name": proj.name if proj else session.project_key,
            "framework": proj.framework if proj else "",
            "primary_file": proj.primary_file if proj else "",
            "file_count": len(clean_files),
        },
        "plan_status": session.plan_status,
        "original_plan": session.original_plan,
        "modified_plan": session.modified_plan,
        "plan_modification_reason": session.plan_modification_reason,
        "plan_versions": list(session.plan_versions or []),
        "planted_state": dict(session.planted_state or {}),
        "v1_plan_mistake": {
            "mistake_id": v1_mistake.get("mistake_id", ""),
            "category": v1_mistake.get("category", ""),
            "issue_summary": v1_mistake.get("issue_summary", ""),
            "expected_correction": v1_mistake.get("expected_correction", ""),
        },
        "engineering_decisions": list(session.engineering_decisions or []),
        "self_review_notes": dict(session.self_review_notes or {}),
        "test_runs": list(session.test_runs or []),
        "events": events,
        "ai_interactions": interactions,
        "explain_back": {},
        "final_code_files": clean_files,
        "cost_efficiency_snapshot": efficiency_report,
    }
    return json.loads(json.dumps(raw_packet, sort_keys=True, default=str))


def create_or_get_frozen_scoring_job(
    session: VibeCodingSession,
    frozen_files: Dict[str, str],
    v1_mistake: Dict[str, Any],
    max_retries: int = DEFAULT_MAX_SCORING_RETRIES,
) -> Tuple[VibeScoringJob, bool]:
    """
    Create the persistent VibeScoringJob once with its frozen evidence packet
    and SHA-256 checksum. Never overwrites existing frozen evidence.
    """
    existing = VibeScoringJob.objects.filter(session=session).first()
    if existing and existing.frozen_evidence_packet:
        return existing, False

    packet = build_frozen_evidence_packet(
        session=session,
        frozen_files=frozen_files,
        v1_mistake=v1_mistake,
    )
    checksum = compute_evidence_checksum(packet)
    job, created = VibeScoringJob.objects.get_or_create(
        session=session,
        defaults={
            "vitarka_project": session.vitarka_project,
            "project_key": session.project_key,
            "attempt_number": int(session.attempt_number or 1),
            "status": "PENDING",
            "attempt_count": 0,
            "max_retries": max_retries,
            "timeout_seconds": JOB_TIMEOUT_SECONDS,
            "evidence_version": "v1",
            "evidence_checksum": checksum,
            "frozen_evidence_packet": packet,
        },
    )
    if not job.frozen_evidence_packet:
        job.frozen_evidence_packet = packet
        job.evidence_checksum = checksum
        job.save(update_fields=["frozen_evidence_packet", "evidence_checksum", "updated_at"])
    return job, created


def is_job_lease_stale(job: VibeScoringJob, now=None) -> bool:
    """Return True if an IN_PROGRESS job's worker lease or hard timeout expired."""
    if job.status != "IN_PROGRESS":
        return False
    ref = now or timezone.now()
    if job.lease_expires_at is None or job.lease_expires_at <= ref:
        return True
    if job.started_at and (ref - job.started_at).total_seconds() > max(30, int(job.timeout_seconds or JOB_TIMEOUT_SECONDS)):
        return True
    return False


def claim_scoring_job(
    job_id,
    allow_fallback: bool = False,
) -> Tuple[Optional[VibeScoringJob], str, Optional[str]]:
    """
    Atomically claim a VibeScoringJob using row locking + worker lease.

    Returns `(job, claim_state, worker_id)` where `claim_state` is one of:
    - `"claimed"` (caller holds lease with `worker_id`)
    - `"already_completed"`
    - `"in_progress"` (active unexpired lease held by another worker)
    - `"max_retries_exceeded"`
    """
    now = timezone.now()
    with transaction.atomic():
        job = (
            VibeScoringJob.objects.select_for_update()
            .select_related("session")
            .get(pk=job_id)
        )
        session = VibeCodingSession.objects.select_for_update().get(pk=job.session_id)

        if session.status == "COMPLETED" or VibeEvaluationReport.objects.filter(session=session).exists():
            if job.status != "COMPLETED":
                job.status = "COMPLETED"
                job.completed_at = job.completed_at or now
                job.lease_expires_at = None
                job.save(update_fields=["status", "completed_at", "lease_expires_at", "updated_at"])
            return job, "already_completed", None

        stale = is_job_lease_stale(job, now=now)
        if job.status == "IN_PROGRESS" and not stale:
            return job, "in_progress", None

        effective_fallback = bool(allow_fallback or job.allow_fallback)
        if job.attempt_count >= job.max_retries and not effective_fallback:
            recovery_msg = job.last_error or "Maximum scoring retry limit reached."
            if job.status != "FAILED":
                job.status = "FAILED"
                job.lease_expires_at = None
                job.last_error = recovery_msg
                job.save(update_fields=["status", "lease_expires_at", "last_error", "updated_at"])
            if session.scoring_status != "FAILED":
                session.status = "SCORING"
                session.scoring_status = "FAILED"
                session.scoring_error = recovery_msg
                session.scoring_attempts = job.attempt_count
                session.save(
                    update_fields=[
                        "status",
                        "scoring_status",
                        "scoring_error",
                        "scoring_attempts",
                        "updated_at",
                    ]
                )
            return job, "max_retries_exceeded", None

        worker_id = make_worker_id()
        lease_ttl = max(15, JOB_LEASE_SECONDS)
        if stale:
            stale_note = f"Recovered stale worker lease ({job.worker_id}) after restart/timeout."
            logger.warning("Vibe scoring job %s: %s", job.id, stale_note)
            if not job.last_error:
                job.last_error = stale_note

        job.status = "IN_PROGRESS"
        job.worker_id = worker_id
        job.claimed_at = now
        job.heartbeat_at = now
        job.lease_expires_at = now + timedelta(seconds=lease_ttl)
        job.started_at = job.started_at or now
        job.attempt_count = int(job.attempt_count or 0) + 1
        job.allow_fallback = effective_fallback
        job.save(
            update_fields=[
                "status",
                "worker_id",
                "claimed_at",
                "heartbeat_at",
                "lease_expires_at",
                "started_at",
                "attempt_count",
                "allow_fallback",
                "last_error",
                "updated_at",
            ]
        )

        session.status = "SCORING"
        session.scoring_status = "IN_PROGRESS"
        session.scoring_attempts = job.attempt_count
        session.scoring_started_at = session.scoring_started_at or now
        session.scoring_last_attempt_at = now
        session.save(
            update_fields=[
                "status",
                "scoring_status",
                "scoring_attempts",
                "scoring_started_at",
                "scoring_last_attempt_at",
                "updated_at",
            ]
        )
        return job, "claimed", worker_id


def execute_claimed_scoring_job(
    job_id,
    worker_id: str,
    close_conns: bool = True,
) -> str:
    """
    Execute a previously claimed VibeScoringJob against its immutable frozen
    evidence packet while maintaining a DB lease heartbeat.

    Returns `"COMPLETED"`, `"FAILED"`, or `"SUPERSEDED"`.
    """
    stop_heartbeat = threading.Event()

    def _heartbeat_loop():
        lease_ttl = max(15, JOB_LEASE_SECONDS)
        while not stop_heartbeat.wait(HEARTBEAT_INTERVAL_SECONDS):
            try:
                now = timezone.now()
                updated = VibeScoringJob.objects.filter(
                    pk=job_id,
                    worker_id=worker_id,
                    status="IN_PROGRESS",
                ).update(
                    heartbeat_at=now,
                    lease_expires_at=now + timedelta(seconds=lease_ttl),
                    updated_at=now,
                )
                if not updated:
                    break
            except Exception:
                break
            finally:
                if close_conns:
                    close_old_connections()

    hb_thread: Optional[threading.Thread] = None
    if not connection.in_atomic_block and os.environ.get("VIBE_SYNC_SCORING") != "1":
        hb_thread = threading.Thread(
            target=_heartbeat_loop,
            name=f"vibe-hb-{job_id}",
            daemon=True,
        )
        hb_thread.start()

    try:
        job = VibeScoringJob.objects.select_related("session", "vitarka_project").get(pk=job_id)
        session = job.session
        if session.status == "COMPLETED" or VibeEvaluationReport.objects.filter(session=session).exists():
            return "COMPLETED"
        if job.worker_id != worker_id:
            return "SUPERSEDED"

        frozen_packet = dict(job.frozen_evidence_packet or {})
        expected_checksum = job.evidence_checksum or compute_evidence_checksum(frozen_packet)
        actual_checksum = compute_evidence_checksum(frozen_packet)
        if actual_checksum != expected_checksum:
            raise RuntimeError(
                f"Evidence checksum mismatch on job {job.id}: expected {expected_checksum}, got {actual_checksum}"
            )

        efficiency_report = frozen_packet.get("cost_efficiency_snapshot") or session.cost_efficiency_snapshot or {}
        cdef = get_challenge_definition(
            frozen_packet.get("challenge_key")
            or (session.challenge.challenge_key if session.challenge else "vitarka-custom-v1")
        )
        yhub_url = os.environ.get(
            "YHUB_INTERNAL_URL",
            getattr(settings, "YHUB_INTERNAL_URL", "http://yhub-backend:8000"),
        )
        prior_failure_reason = job.last_error or session.scoring_error or ""

        try:
            judge_result = evaluate_session_with_judge(
                session_data=frozen_packet,
                challenge_data=cdef,
                efficiency_report=efficiency_report,
                yhub_url=yhub_url,
                allow_fallback=bool(job.allow_fallback),
                prior_failure_reason=prior_failure_reason,
            )
        except JudgeUnavailableError as exc:
            err_msg = str(exc)[:1000]
            _mark_job_failed(job_id, worker_id, err_msg)
            return "FAILED"

        with transaction.atomic():
            locked_job = VibeScoringJob.objects.select_for_update().get(pk=job_id)
            locked_sess = VibeCodingSession.objects.select_for_update().get(pk=locked_job.session_id)

            if locked_sess.status == "COMPLETED" or VibeEvaluationReport.objects.filter(session=locked_sess).exists():
                locked_job.status = "COMPLETED"
                locked_job.completed_at = locked_job.completed_at or timezone.now()
                locked_job.lease_expires_at = None
                locked_job.save(update_fields=["status", "completed_at", "lease_expires_at", "updated_at"])
                return "COMPLETED"

            if locked_job.worker_id != worker_id:
                logger.warning(
                    "Vibe scoring job %s worker %s superseded by %s before write; aborting cleanly.",
                    job_id,
                    worker_id,
                    locked_job.worker_id,
                )
                return "SUPERSEDED"

            now = timezone.now()
            locked_sess.phase = "submitted"
            locked_sess.status = "COMPLETED"
            locked_sess.scoring_status = "COMPLETED"
            locked_sess.scoring_error = ""
            locked_sess.completed_at = now
            locked_sess.cost_efficiency_snapshot = efficiency_report
            locked_sess.save(
                update_fields=[
                    "phase",
                    "status",
                    "scoring_status",
                    "scoring_error",
                    "completed_at",
                    "cost_efficiency_snapshot",
                    "updated_at",
                ]
            )

            if not VibeBehaviouralEvent.objects.filter(
                session=locked_sess,
                event_type="submission_completed",
            ).exists():
                VibeBehaviouralEvent.objects.create(
                    session=locked_sess,
                    vitarka_project=locked_sess.vitarka_project,
                    project_key=locked_sess.project_key,
                    event_type="submission_completed",
                    phase="submitted",
                    metadata={
                        "tokens_used": locked_sess.tokens_used,
                        "scoring_job_id": str(locked_job.id),
                        "evidence_checksum": expected_checksum,
                    },
                )

            # Strictly get_or_create so completed reports are immutable and never overwritten
            VibeEvaluationReport.objects.get_or_create(
                session=locked_sess,
                defaults={
                    "vitarka_project": locked_sess.vitarka_project,
                    "project_key": locked_sess.project_key,
                    "attempt_number": locked_sess.attempt_number,
                    "scoring_job_id": locked_job.id,
                    "evidence_checksum": expected_checksum,
                    "overall_score": judge_result["overall_score"],
                    "criteria_scores": judge_result["criteria_scores"],
                    "strengths": judge_result["strengths"],
                    "areas_for_improvement": judge_result["areas_for_improvement"],
                    "evidence": judge_result["evidence"],
                    "blind_ai_use_risk": judge_result["blind_ai_use_risk"],
                    "blind_ai_use_reason": judge_result["blind_ai_use_reason"],
                    "cost_efficiency": judge_result["cost_efficiency"],
                    "cost_efficiency_details": judge_result["cost_efficiency_details"],
                    "explain_back_status": judge_result.get("explain_back_status", "Not Assessed"),
                    "feedback_details": judge_result.get("feedback_details", {}),
                    "scoring_method": judge_result.get("scoring_method", "ai_judge"),
                    "judge_failure_reason": judge_result.get("judge_failure_reason", ""),
                    "judge_model": judge_result["judge_model"],
                    "judge_provider": judge_result["judge_provider"],
                    "summary": judge_result["summary"],
                    "blinded_packet_hash": judge_result["blinded_packet_hash"],
                },
            )

            locked_job.status = "COMPLETED"
            locked_job.last_error = ""
            locked_job.completed_at = now
            locked_job.lease_expires_at = None
            locked_job.save(
                update_fields=["status", "last_error", "completed_at", "lease_expires_at", "updated_at"]
            )
            return "COMPLETED"
    except Exception as exc:
        err_msg = str(exc)[:1000]
        logger.exception("Unexpected error executing VibeScoringJob %s", job_id)
        _mark_job_failed(job_id, worker_id, err_msg)
        return "FAILED"
    finally:
        stop_heartbeat.set()
        if hb_thread is not None and hb_thread.is_alive():
            hb_thread.join(timeout=1.0)
        if close_conns:
            close_old_connections()


def _mark_job_failed(job_id, worker_id: str, err_msg: str) -> None:
    try:
        now = timezone.now()
        with transaction.atomic():
            locked_job = VibeScoringJob.objects.select_for_update().get(pk=job_id)
            locked_sess = VibeCodingSession.objects.select_for_update().get(pk=locked_job.session_id)
            if locked_sess.status == "COMPLETED" or locked_job.worker_id != worker_id:
                return
            locked_job.status = "FAILED"
            locked_job.last_error = err_msg
            locked_job.lease_expires_at = None
            locked_job.heartbeat_at = now
            locked_job.save(
                update_fields=["status", "last_error", "lease_expires_at", "heartbeat_at", "updated_at"]
            )

            locked_sess.status = "SCORING"
            locked_sess.scoring_status = "FAILED"
            locked_sess.scoring_error = err_msg
            locked_sess.scoring_last_attempt_at = now
            locked_sess.save(
                update_fields=[
                    "status",
                    "scoring_status",
                    "scoring_error",
                    "scoring_last_attempt_at",
                    "updated_at",
                ]
            )
    except Exception:
        pass


def dispatch_scoring_job(
    job_id,
    worker_id: str,
    wait_seconds: float = 2.0,
) -> None:
    """
    Run a claimed scoring job inline under Django TestCase atomic transactions,
    or asynchronously in a worker thread while waiting up to `wait_seconds`.
    """
    if connection.in_atomic_block or os.environ.get("VIBE_SYNC_SCORING") == "1":
        execute_claimed_scoring_job(job_id, worker_id, close_conns=False)
        return

    worker = threading.Thread(
        target=execute_claimed_scoring_job,
        args=(job_id, worker_id),
        kwargs={"close_conns": True},
        name=f"vibe-job-{job_id}",
        daemon=False,
    )
    worker.start()
    if wait_seconds > 0:
        worker.join(timeout=wait_seconds)


def recover_stale_scoring_jobs(
    session_id=None,
    limit: int = 10,
    sync: bool = False,
) -> int:
    """
    Find PENDING or lease-expired IN_PROGRESS jobs (e.g. after backend restart),
    atomically claim each recoverable job, and execute or dispatch it.
    Returns number of jobs claimed & dispatched/processed.
    """
    now = timezone.now()
    qs = VibeScoringJob.objects.filter(
        Q(status="PENDING")
        | Q(status="IN_PROGRESS", lease_expires_at__isnull=True)
        | Q(status="IN_PROGRESS", lease_expires_at__lte=now)
    ).exclude(session__status="COMPLETED")
    if session_id is not None:
        qs = qs.filter(session_id=session_id)

    reclaimed = 0
    for job_pk in qs.order_by("created_at").values_list("pk", flat=True)[:limit]:
        job, claim_state, worker_id = claim_scoring_job(job_pk, allow_fallback=False)
        if claim_state == "claimed" and worker_id:
            reclaimed += 1
            if sync or connection.in_atomic_block or os.environ.get("VIBE_SYNC_SCORING") == "1":
                execute_claimed_scoring_job(job_pk, worker_id, close_conns=False)
            else:
                dispatch_scoring_job(job_pk, worker_id, wait_seconds=0.0)
    return reclaimed
