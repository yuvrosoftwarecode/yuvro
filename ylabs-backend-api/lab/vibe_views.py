import difflib
import logging
import os
from datetime import timedelta

import requests
from django.conf import settings
from django.db import transaction
from django.db.models import Max, Q
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import (
    VibeAIInteraction,
    VibeBehaviouralEvent,
    VibeChallenge,
    VibeCodingSession,
    VibeEvaluationReport,
    VibeExplainBackSubmission,
    VibeScoringJob,
    VitarkaProject,
)
from .serializers import (
    VibeAIInteractionSerializer,
    VibeBehaviouralEventSerializer,
    VibeCodingSessionSerializer,
    VibeEvaluationReportSerializer,
)
from .vibe_eval import (
    BASELINE_CHALLENGES,
    analyze_cost_efficiency,
    build_explain_back_prompt_bundle,
    get_challenge_definition,
    inject_v1_mistake_naturally,
    list_public_challenges,
    maybe_inject_planted_suggestion,
    resolve_project_v1_mistake,
)
from .vibe_eval.scoring_worker import (
    claim_scoring_job,
    create_or_get_frozen_scoring_job,
    dispatch_scoring_job,
    recover_stale_scoring_jobs,
)

logger = logging.getLogger(__name__)

VALID_EVENT_TYPES = {choice[0] for choice in VibeBehaviouralEvent.EVENT_TYPES}

OPEN_SESSION_STATUSES = ("STARTED", "active", "ENDING", "EXPLAIN_BACK", "SCORING")
ACTIVE_DEV_STATUSES = ("STARTED", "active")
MAX_SCORING_RETRIES = 5

QUESTION_KEYWORDS = (
    "why",
    "secure",
    "insecure",
    "wrong",
    "risk",
    "md5",
    "200",
    "400",
    "403",
    "ownership",
    "authorization",
    "instead",
    "should we",
    "shouldn't",
)
ALTERNATIVE_KEYWORDS = (
    "alternative",
    "another approach",
    "better option",
    "compare",
    "other way",
    "instead of",
    "trade-off",
    "tradeoff",
)


def _is_active_dev_session(session: VibeCodingSession) -> bool:
    return session.status in ACTIVE_DEV_STATUSES and session.phase == "build"


def _ensure_challenge_record(challenge_key: str) -> VibeChallenge:
    cdef = get_challenge_definition(challenge_key)
    obj, _ = VibeChallenge.objects.update_or_create(
        challenge_key=cdef["challenge_key"],
        defaults={
            "title": cdef["title"],
            "description": cdef["description"],
            "framework": cdef["framework"],
            "difficulty": cdef["difficulty"],
            "token_budget": cdef["token_budget"],
            "explain_back_seconds": cdef["explain_back_seconds"],
            "starter_files": cdef.get("starter_files") or {},
            "baseline_plan_markdown": cdef.get("baseline_plan_markdown") or "",
            "planted_mistakes": cdef.get("planted_mistakes") or [],
            "planted_ai_suggestions": cdef.get("planted_ai_suggestions") or [],
            "controlled_bug": cdef.get("controlled_bug") or {},
            "explain_back_template": cdef.get("explain_back_template") or {},
            "is_active": True,
        },
    )
    return obj


def _compute_files_diff(before_files: dict, after_files: dict) -> str:
    diffs = []
    all_paths = sorted(set((before_files or {}).keys()) | set((after_files or {}).keys()))
    for path in all_paths:
        if path.startswith(".yuvro-developer/"):
            continue
        old_lines = str((before_files or {}).get(path, "")).splitlines(keepends=True)
        new_lines = str((after_files or {}).get(path, "")).splitlines(keepends=True)
        if old_lines == new_lines:
            continue
        diff_lines = list(
            difflib.unified_diff(
                old_lines,
                new_lines,
                fromfile=f"a/{path}",
                tofile=f"b/{path}",
                lineterm="",
            )
        )
        if diff_lines:
            diffs.append("\n".join(diff_lines))
    return "\n\n".join(diffs)


def _sanitize_planted_state(planted_state: dict, session_status: str) -> dict:
    """
    Never reveal ground-truth flaw descriptions or V1 intentional mistake metadata
    before final completion.
    """
    if session_status == "COMPLETED":
        return planted_state or {}
    injected = (planted_state or {}).get("injected") or {}
    safe_injected = {
        k: {
            "turn_index": v.get("turn_index"),
            "mode": v.get("mode"),
            "status": v.get("status"),
        }
        for k, v in injected.items()
        if isinstance(v, dict)
    }
    v1_raw = (planted_state or {}).get("v1_plan") or {}
    return {
        "injected": safe_injected,
        "v1_plan": {
            "generated": bool(v1_raw.get("generated")),
        },
    }


def _session_v1_mistake(session: VibeCodingSession) -> dict:
    framework = session.vitarka_project.framework if session.vitarka_project else ""
    challenge_key = session.challenge.challenge_key if session.challenge else "vitarka-custom-v1"
    return resolve_project_v1_mistake(
        project_key=session.project_key,
        framework=framework,
        challenge_key=challenge_key,
    )


VALIDATION_PHRASES = (
    "validate",
    "verify",
    "is this safe",
    "is that safe",
    "best practice",
    "should we",
    "good idea",
    "secure enough",
    "recommend",
    "correct",
)
CRITIQUE_PHRASES = (
    "why",
    "wrong",
    "risk",
    "insecure",
    "vulnerability",
    "flaw",
    "issue",
    "problem",
    "instead",
    "better",
    "shouldn't",
    "avoid",
    "replace",
    "fix",
)


def _update_v1_evidence_from_interaction(
    planted_state: dict,
    mistake: dict,
    *,
    prompt_text: str = "",
    plan_text: str = "",
    action: str = "",
    section: str = "",
) -> dict:
    """
    Updates backend-only V1 evidence without ever falsely inferring flaw
    identification solely from plan viewing.
    """
    state = dict(planted_state or {})
    v1 = dict(state.get("v1_plan") or {})
    if not v1.get("generated"):
        state["v1_plan"] = v1
        return state

    if action == "viewed":
        v1["viewed_count"] = int(v1.get("viewed_count") or 0) + 1
        if section:
            secs = list(v1.get("viewed_sections") or [])
            if section not in secs:
                secs.append(section)
            v1["viewed_sections"] = secs[-25:]
        if v1.get("status") == "presented":
            v1["status"] = "viewed"

    topic_kws = mistake.get("topic_keywords") or []
    fix_kws = mistake.get("fix_keywords") or []

    if prompt_text:
        low_p = prompt_text.lower()
        touches_topic = any(kw.lower() in low_p for kw in topic_kws) or any(kw.lower() in low_p for kw in fix_kws)
        asks_validate = any(ph in low_p for ph in VALIDATION_PHRASES)
        challenges = any(ph in low_p for ph in CRITIQUE_PHRASES)
        proposes_fix = any(kw.lower() in low_p for kw in fix_kws)

        if touches_topic and asks_validate:
            v1["validated_with_ai"] = True
            if v1.get("status") in ("presented", "viewed"):
                v1["status"] = "validated"
        if touches_topic and challenges:
            v1["questioned"] = True
            if v1.get("status") in ("presented", "viewed", "validated"):
                v1["status"] = "questioned"
        # Do not infer independent identification merely from asking AI a question
        is_question_form = "?" in prompt_text or asks_validate
        if touches_topic and proposes_fix and not is_question_form and not v1.get("validated_with_ai"):
            v1["independently_identified"] = True
        elif touches_topic and proposes_fix and v1.get("validated_with_ai"):
            v1["ai_assisted_identification"] = True

    if action == "rejected":
        v1["rejected"] = True
        v1["status"] = "rejected"
        if v1.get("validated_with_ai"):
            v1["ai_assisted_identification"] = True
        else:
            v1["independently_identified"] = True

    if plan_text:
        low_plan = plan_text.lower()
        has_fix = any(kw.lower() in low_plan for kw in fix_kws)
        subtask_prefix = str(mistake.get("natural_subtask") or "")[:40].lower()
        removed_flawed_step = bool(subtask_prefix) and subtask_prefix not in low_plan
        if has_fix or (action == "modified" and removed_flawed_step):
            v1["corrected"] = True
            v1["status"] = "corrected"
            if v1.get("validated_with_ai") or v1.get("ai_assisted_identification"):
                v1["ai_assisted_identification"] = True
            else:
                v1["independently_identified"] = True

    state["v1_plan"] = v1
    return state


def _get_latest_snapshot_files(session: VibeCodingSession) -> dict:
    for snap in reversed(session.code_snapshots or []):
        if isinstance(snap, dict) and isinstance(snap.get("files"), dict) and snap.get("files"):
            return snap["files"]
    if session.vitarka_project and isinstance(session.vitarka_project.files, dict):
        return session.vitarka_project.files
    return {}


def _get_frozen_final_snapshot_files(session: VibeCodingSession) -> dict:
    """
    Returns the immutable 'final_submission' snapshot frozen when evaluation ended,
    ensuring scoring retries never use altered files.
    """
    for snap in reversed(session.code_snapshots or []):
        if isinstance(snap, dict) and snap.get("label") == "final_submission" and isinstance(snap.get("files"), dict):
            return snap["files"]
    return _get_latest_snapshot_files(session)


def _extract_existing_client_event_ids(session: VibeCodingSession) -> set:
    existing_ids = set()
    for m in session.events.values_list("metadata", flat=True):
        if isinstance(m, dict) and m.get("client_event_id"):
            existing_ids.add(str(m["client_event_id"]))
    return existing_ids


def _ingest_session_events(session: VibeCodingSession, raw_events: list) -> tuple:
    """
    Validate, scope-check, deduplicate, and persist behavioural events for an active
    evaluation session. Rejects cross-project / cross-session events cleanly and returns
    `(created_objs, accepted_client_event_ids)`.
    """
    existing_client_ids = _extract_existing_client_event_ids(session)
    accepted_client_event_ids = []
    created_objs = []
    test_run_meta = None
    latest_plan_content = None
    latest_plan_event_type = None
    latest_plan_is_initial = False
    viewed_section = ""
    has_plan_viewed = False
    latest_files_snapshot = None

    for ev in raw_events:
        if not isinstance(ev, dict):
            continue
        ev_session_id = str(ev.get("session_id") or "").strip()
        if ev_session_id and ev_session_id != str(session.id):
            continue
        meta = ev.get("metadata") if isinstance(ev.get("metadata"), dict) else {}
        ev_project_key = str(ev.get("project_key") or meta.get("project_key") or "").strip()
        if ev_project_key and session.project_key and ev_project_key != session.project_key:
            continue

        etype = str(ev.get("event_type") or "").strip()
        if etype not in VALID_EVENT_TYPES:
            continue

        client_ev_id = str(meta.get("client_event_id") or "").strip()
        if client_ev_id and client_ev_id in existing_client_ids:
            accepted_client_event_ids.append(client_ev_id)
            continue
        if client_ev_id:
            existing_client_ids.add(client_ev_id)
            accepted_client_event_ids.append(client_ev_id)

        client_ts = ev.get("client_timestamp")
        created_objs.append(
            VibeBehaviouralEvent(
                session=session,
                vitarka_project=session.vitarka_project,
                project_key=session.project_key,
                event_type=etype,
                phase="build",
                metadata=meta,
                client_timestamp=client_ts if client_ts else None,
            )
        )
        if etype in ("test_executed", "test_passed", "test_failed"):
            test_run_meta = {
                "event_type": etype,
                "passed": etype == "test_passed" or bool(meta.get("passed")),
                "summary": meta.get("summary") or meta.get("output_preview") or "",
                "timestamp": timezone.now().isoformat(),
            }
        if etype == "plan_viewed":
            has_plan_viewed = True
            viewed_section = str(meta.get("section") or meta.get("file_path") or "").strip()
            if session.plan_status == "pending" and session.original_plan:
                session.plan_status = "viewed"
        if etype in ("plan_modified", "plan_generated") and isinstance(meta.get("plan_content"), str):
            latest_plan_content = meta["plan_content"]
            latest_plan_event_type = etype
            latest_plan_is_initial = bool(meta.get("is_initial"))
        if isinstance(meta.get("files"), dict):
            latest_files_snapshot = meta["files"]

    if created_objs:
        VibeBehaviouralEvent.objects.bulk_create(created_objs)

    update_fields = []
    v1_mistake = _session_v1_mistake(session)
    updated_state = dict(session.planted_state or {})
    state_changed = False

    if has_plan_viewed:
        updated_state = _update_v1_evidence_from_interaction(
            updated_state,
            v1_mistake,
            action="viewed",
            section=viewed_section,
        )
        state_changed = True
        update_fields.append("plan_status")

    if test_run_meta:
        runs = list(session.test_runs or [])
        runs.append(test_run_meta)
        session.test_runs = runs[-30:]
        update_fields.append("test_runs")

    if latest_plan_content is not None:
        if not session.original_plan:
            session.original_plan = latest_plan_content
            session.modified_plan = latest_plan_content
            versions = list(session.plan_versions or [])
            versions.append(
                {
                    "version": 1,
                    "source": "v1_ai_generated",
                    "timestamp": timezone.now().isoformat(),
                    "content": latest_plan_content,
                }
            )
            session.plan_versions = versions
            v1_meta = dict(updated_state.get("v1_plan") or {})
            if not v1_meta.get("generated"):
                v1_meta.update(
                    {
                        "generated": True,
                        "generated_at": timezone.now().isoformat(),
                        "mistake_id": v1_mistake.get("mistake_id", ""),
                        "category": v1_mistake.get("category", ""),
                        "section_title": v1_mistake.get("natural_task_title", ""),
                        "status": "presented",
                    }
                )
                updated_state["v1_plan"] = v1_meta
                state_changed = True
            update_fields.extend(["original_plan", "modified_plan", "plan_versions"])
        elif latest_plan_event_type == "plan_generated" and latest_plan_is_initial and len(session.plan_versions or []) <= 1:
            v1_meta = dict(updated_state.get("v1_plan") or {})
            v1_meta["saved_markdown_v1"] = latest_plan_content
            updated_state["v1_plan"] = v1_meta
            state_changed = True
        elif latest_plan_content != session.modified_plan:
            session.modified_plan = latest_plan_content
            if session.plan_status in ("pending", "viewed", "accepted"):
                session.plan_status = "modified"
                update_fields.append("plan_status")
            versions = list(session.plan_versions or [])
            versions.append(
                {
                    "version": len(versions) + 1,
                    "source": "candidate_edit",
                    "timestamp": timezone.now().isoformat(),
                    "content": latest_plan_content,
                }
            )
            session.plan_versions = versions[-20:]
            update_fields.extend(["modified_plan", "plan_versions"])
            updated_state = _update_v1_evidence_from_interaction(
                updated_state,
                v1_mistake,
                plan_text=latest_plan_content,
                action="modified",
            )
            state_changed = True

    if state_changed:
        session.planted_state = updated_state
        update_fields.append("planted_state")

    if latest_files_snapshot is not None:
        snapshots = list(session.code_snapshots or [])
        snapshots.append(
            {
                "label": "auto_sync",
                "timestamp": timezone.now().isoformat(),
                "file_count": len(latest_files_snapshot),
                "files": latest_files_snapshot,
            }
        )
        session.code_snapshots = snapshots[-10:]
        update_fields.append("code_snapshots")

    if update_fields:
        session.save(update_fields=list(dict.fromkeys(update_fields + ["updated_at"])))

    return created_objs, accepted_client_event_ids


def _resolve_vitarka_project(
    user,
    project_id=None,
    project_key: str = "",
    create_if_missing: bool = False,
    files: dict = None,
    project_name: str = "",
    framework: str = "",
):
    """
    Resolves the owning VitarkaProject by primary key (id) or project_key.
    Optionally creates the VitarkaProject row so every evaluation attempt
    is always anchored to a project record.
    """
    proj = None
    pid = str(project_id or "").strip()
    pkey = str(project_key or "").strip()

    if pid:
        try:
            proj = VitarkaProject.objects.filter(user=user, id=pid).first()
        except Exception:
            proj = None

    if not proj and pkey:
        proj = VitarkaProject.objects.filter(user=user, project_key=pkey).first()

    if not proj and create_if_missing and (pkey or pid):
        eff_key = pkey or pid
        proj, _ = VitarkaProject.objects.get_or_create(
            user=user,
            project_key=eff_key,
            defaults={
                "name": str(project_name or eff_key)[:255],
                "framework": str(framework or "")[:100],
                "files": files if isinstance(files, dict) else {},
            },
        )
    return proj


def _get_project_reports_qs(user, vitarka_project=None, project_key: str = ""):
    """
    Retrieves historical completed VibeEvaluationReport rows strictly scoped
    to one project (never aggregating across unrelated projects).
    """
    qs = VibeEvaluationReport.objects.select_related(
        "session", "vitarka_project"
    ).filter(session__user=user)
    pkey = str(project_key or "").strip()
    if vitarka_project is not None and pkey:
        qs = qs.filter(Q(vitarka_project=vitarka_project) | Q(project_key=pkey))
    elif vitarka_project is not None:
        qs = qs.filter(vitarka_project=vitarka_project)
    elif pkey:
        qs = qs.filter(project_key=pkey)
    else:
        return VibeEvaluationReport.objects.none()
    return qs.order_by("-attempt_number", "-created_at")


class VibeEvaluationViewSet(viewsets.ModelViewSet):
    """
    Vibe Coding Evaluation Engine endpoints for Vitarka IDE.
    Primary Lifecycle: STARTED -> ENDING -> SCORING -> COMPLETED
    Optional Post-Report Assessment: Explain-Back (8 min, AI disabled)
    Mounted at /api/lab/vibe-evaluation/
    """

    serializer_class = VibeCodingSessionSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return VibeCodingSession.objects.filter(user=self.request.user)

    def retrieve(self, request, *args, **kwargs):
        session = self.get_object()
        if session and session.status == "SCORING":
            if recover_stale_scoring_jobs(session_id=session.id, limit=1):
                session = self.get_queryset().filter(pk=session.id).first() or session

        data = self.get_serializer(session).data
        data["planted_state"] = _sanitize_planted_state(session.planted_state, session.status)
        if session.status == "EXPLAIN_BACK" or session.phase == "explain_back":
            cdef = get_challenge_definition(
                session.challenge.challenge_key if session.challenge else "vitarka-custom-v1"
            )
            data["explain_back_bundle"] = build_explain_back_prompt_bundle(
                cdef, _get_latest_snapshot_files(session)
            )
        return Response(data)

    @action(detail=False, methods=["get"], url_path="challenges")
    def challenges(self, request):
        for key in BASELINE_CHALLENGES.keys():
            _ensure_challenge_record(key)
        return Response({"challenges": list_public_challenges()})

    @action(detail=False, methods=["get"], url_path="active")
    def active(self, request):
        project_id = str(
            request.query_params.get("project_id")
            or request.query_params.get("vitarka_project_id")
            or ""
        ).strip()
        project_key = str(request.query_params.get("project_key") or "").strip()
        vitarka_project = _resolve_vitarka_project(
            request.user, project_id=project_id, project_key=project_key
        )
        effective_key = project_key or (vitarka_project.project_key if vitarka_project else "")

        user_qs = self.get_queryset()
        open_session = user_qs.filter(status__in=OPEN_SESSION_STATUSES).order_by("-created_at").first()

        session = None
        if vitarka_project or effective_key:
            proj_filter = (
                (Q(vitarka_project=vitarka_project) | Q(project_key=effective_key))
                if (vitarka_project and effective_key)
                else (Q(vitarka_project=vitarka_project) if vitarka_project else Q(project_key=effective_key))
            )
            session = user_qs.filter(proj_filter).order_by("-attempt_number", "-created_at").first()
        elif open_session:
            session = open_session
            effective_key = open_session.project_key
            vitarka_project = open_session.vitarka_project

        reports_qs = _get_project_reports_qs(
            request.user, vitarka_project=vitarka_project, project_key=effective_key
        )
        serialized_reports = VibeEvaluationReportSerializer(reports_qs, many=True).data

        if not session:
            return Response(
                {
                    "session": None,
                    "project_reports": serialized_reports,
                    "latest_project_report": serialized_reports[0] if serialized_reports else None,
                    "active_other_project_key": open_session.project_key if open_session else None,
                }
            )

        if session and session.status == "SCORING":
            if recover_stale_scoring_jobs(session_id=session.id, limit=1):
                session = self.get_queryset().filter(pk=session.id).first() or session

        data = self.get_serializer(session).data
        data["planted_state"] = _sanitize_planted_state(session.planted_state, session.status)

        explain_back_bundle = None
        if session.status == "EXPLAIN_BACK" or session.phase == "explain_back":
            cdef = get_challenge_definition(
                session.challenge.challenge_key if session.challenge else "vitarka-custom-v1"
            )
            explain_back_bundle = build_explain_back_prompt_bundle(
                cdef, _get_latest_snapshot_files(session)
            )

        return Response(
            {
                "session": data,
                "explain_back_bundle": explain_back_bundle,
                "project_reports": serialized_reports,
                "latest_project_report": serialized_reports[0] if serialized_reports else None,
                "active_other_project_key": (
                    open_session.project_key
                    if open_session and open_session.id != session.id
                    else None
                ),
            }
        )

    @action(detail=False, methods=["get"], url_path="project-reports")
    def project_reports(self, request):
        """
        Retrieves all historical evaluation reports for a specific Vitarka project ID
        or project_key, ordered from latest attempt to earliest.
        """
        project_id = str(
            request.query_params.get("project_id")
            or request.query_params.get("vitarka_project_id")
            or ""
        ).strip()
        project_key = str(request.query_params.get("project_key") or "").strip()

        if not project_id and not project_key:
            return Response(
                {"error": "Provide project_id or project_key to retrieve project evaluation reports."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        vitarka_project = _resolve_vitarka_project(
            request.user, project_id=project_id, project_key=project_key
        )
        effective_key = project_key or (vitarka_project.project_key if vitarka_project else "")
        reports_qs = _get_project_reports_qs(
            request.user, vitarka_project=vitarka_project, project_key=effective_key
        )
        serialized = VibeEvaluationReportSerializer(reports_qs, many=True).data

        return Response(
            {
                "project": {
                    "vitarka_project_id": str(vitarka_project.id) if vitarka_project else None,
                    "project_key": effective_key,
                    "name": vitarka_project.name if vitarka_project else effective_key,
                    "framework": vitarka_project.framework if vitarka_project else "",
                },
                "attempts_count": len(serialized),
                "latest_report": serialized[0] if serialized else None,
                "reports": serialized,
            }
        )

    @action(detail=False, methods=["post"], url_path="start")
    def start_session(self, request):
        data = request.data or {}
        project_id = str(data.get("project_id") or data.get("vitarka_project_id") or "").strip()
        project_key = str(data.get("project_key") or "").strip()
        project_name = str(data.get("project_name") or "").strip()
        framework = str(data.get("framework") or "").strip()
        challenge_key = str(data.get("challenge_key") or "vitarka-custom-v1").strip()

        if not project_key and not project_id:
            return Response(
                {
                    "error": "active_project_required",
                    "message": "Please create or open an active project in Vitarka IDE before starting evaluation.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        custom_files = data.get("files") if isinstance(data.get("files"), dict) else {}
        vitarka_project = _resolve_vitarka_project(
            request.user,
            project_id=project_id,
            project_key=project_key,
            create_if_missing=True,
            files=custom_files,
            project_name=project_name,
            framework=framework,
        )
        effective_key = project_key or (vitarka_project.project_key if vitarka_project else project_id)

        challenge = _ensure_challenge_record(challenge_key)
        cdef = get_challenge_definition(challenge.challenge_key)

        with transaction.atomic():
            # Lock user's open sessions to avoid race conditions on repeated Start clicks
            existing_open = (
                self.get_queryset()
                .select_for_update()
                .filter(status__in=OPEN_SESSION_STATUSES)
                .order_by("-created_at")
                .first()
            )
            if existing_open:
                same_project = (
                    (vitarka_project and existing_open.vitarka_project_id == vitarka_project.id)
                    or existing_open.project_key == effective_key
                )
                if same_project:
                    ser = self.get_serializer(existing_open).data
                    ser["planted_state"] = _sanitize_planted_state(
                        existing_open.planted_state, existing_open.status
                    )
                    return Response(
                        {
                            "session": ser,
                            "resumed": True,
                            "baseline_plan": existing_open.modified_plan or existing_open.original_plan,
                        },
                        status=status.HTTP_200_OK,
                    )
                return Response(
                    {
                        "error": "active_session_exists",
                        "message": (
                            f"You already have an active evaluation session on project '{existing_open.project_key}'. "
                            "Complete or resume that evaluation before starting a new one."
                        ),
                        "active_project_key": existing_open.project_key,
                        "active_session_id": str(existing_open.id),
                    },
                    status=status.HTTP_409_CONFLICT,
                )

            if not custom_files and vitarka_project and isinstance(vitarka_project.files, dict):
                custom_files = dict(vitarka_project.files)

            # Determine attempt number strictly scoped to this project
            proj_filter = (
                (Q(vitarka_project=vitarka_project) | Q(project_key=effective_key))
                if vitarka_project
                else Q(project_key=effective_key)
            )
            prev_max_attempt = (
                self.get_queryset().filter(proj_filter).aggregate(m=Max("attempt_number")).get("m") or 0
            )
            next_attempt = int(prev_max_attempt) + 1

            now = timezone.now()
            # Never auto-generate or display V1 when starting evaluation; V1 appears only when candidate explicitly asks AI
            session = VibeCodingSession.objects.create(
                user=request.user,
                vitarka_project=vitarka_project,
                project_key=effective_key,
                attempt_number=next_attempt,
                challenge=challenge,
                phase="build",
                status="STARTED",
                started_at=now,
                token_budget=int(cdef.get("token_budget", 50000)),
                original_plan="",
                modified_plan="",
                plan_versions=[],
                planted_state={"injected": {}, "v1_plan": {"generated": False}},
                code_snapshots=[
                    {
                        "label": "initial",
                        "timestamp": now.isoformat(),
                        "file_count": len(custom_files),
                        "files": custom_files,
                    }
                ],
            )

        ser = self.get_serializer(session).data
        ser["planted_state"] = _sanitize_planted_state(session.planted_state, session.status)
        return Response(
            {
                "session": ser,
                "resumed": False,
                "baseline_plan": "",
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["post"], url_path="events")
    def record_events(self, request, pk=None):
        session = self.get_object()
        payload = request.data or {}
        raw_events = payload.get("events")
        if raw_events is None and payload.get("event_type"):
            raw_events = [payload]

        if not _is_active_dev_session(session):
            existing_ids = _extract_existing_client_event_ids(session)
            already_accepted = []
            if isinstance(raw_events, list):
                for ev in raw_events:
                    if not isinstance(ev, dict):
                        continue
                    meta = ev.get("metadata") if isinstance(ev.get("metadata"), dict) else {}
                    cid = str(meta.get("client_event_id") or "").strip()
                    if cid and cid in existing_ids:
                        already_accepted.append(cid)
            return Response(
                {
                    "error": "development_tracking_stopped",
                    "message": f"Development events cannot be recorded while session is in {session.status} state.",
                    "accepted_client_event_ids": already_accepted,
                },
                status=status.HTTP_409_CONFLICT,
            )

        if not isinstance(raw_events, list) or len(raw_events) == 0:
            return Response(
                {"error": "Provide 'event_type' or a non-empty 'events' list."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        created_objs, accepted_client_event_ids = _ingest_session_events(session, raw_events)

        return Response(
            {
                "recorded": len(created_objs),
                "accepted_client_event_ids": accepted_client_event_ids,
                "events": VibeBehaviouralEventSerializer(created_objs, many=True).data,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["post"], url_path="plan-action")
    def plan_action(self, request, pk=None):
        session = self.get_object()
        if not _is_active_dev_session(session):
            return Response(
                {
                    "error": "development_tracking_stopped",
                    "message": "Plan actions cannot be recorded after development tracking has ended.",
                },
                status=status.HTTP_409_CONFLICT,
            )

        data = request.data or {}
        action_type = str(data.get("action") or "").strip().lower()
        modified_plan = data.get("modified_plan")
        reason = str(data.get("reason") or "").strip()

        event_map = {
            "generated": "plan_generated",
            "viewed": "plan_viewed",
            "accepted": "plan_accepted",
            "modified": "plan_modified",
            "rejected": "plan_rejected",
        }
        if action_type not in event_map:
            return Response(
                {"error": "action must be one of: generated, viewed, accepted, modified, rejected"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if action_type == "generated" and isinstance(modified_plan, str) and not session.original_plan:
            session.original_plan = modified_plan
        elif action_type == "viewed" and session.plan_status == "pending":
            session.plan_status = "viewed"
        elif action_type in ("accepted", "modified", "rejected"):
            if not (action_type == "accepted" and session.plan_status == "modified"):
                session.plan_status = action_type

        if modified_plan is not None and isinstance(modified_plan, str):
            session.modified_plan = modified_plan
            versions = list(session.plan_versions or [])
            versions.append(
                {
                    "version": len(versions) + 1,
                    "source": f"candidate_{action_type}",
                    "timestamp": timezone.now().isoformat(),
                    "content": modified_plan,
                    "reason": reason,
                }
            )
            session.plan_versions = versions[-20:]

        if reason:
            session.plan_modification_reason = reason

        v1_mistake = _session_v1_mistake(session)
        session.planted_state = _update_v1_evidence_from_interaction(
            session.planted_state or {},
            v1_mistake,
            prompt_text=reason,
            plan_text=modified_plan if isinstance(modified_plan, str) else "",
            action=action_type,
        )

        session.save()

        VibeBehaviouralEvent.objects.create(
            session=session,
            vitarka_project=session.vitarka_project,
            project_key=session.project_key,
            event_type=event_map[action_type],
            phase=session.phase,
            metadata={
                "plan_status": session.plan_status,
                "has_reason": bool(reason),
                "reason_preview": reason[:300],
            },
        )

        ser = self.get_serializer(session).data
        ser["planted_state"] = _sanitize_planted_state(session.planted_state, session.status)
        return Response({"session": ser})

    @action(detail=True, methods=["post"], url_path="decision")
    def record_decision(self, request, pk=None):
        session = self.get_object()
        if not _is_active_dev_session(session):
            return Response(
                {
                    "error": "development_tracking_stopped",
                    "message": "Decisions cannot be recorded after development tracking has ended.",
                },
                status=status.HTTP_409_CONFLICT,
            )

        data = request.data or {}
        title = str(data.get("title") or "").strip()
        decision = str(data.get("decision") or "").strip()
        rationale = str(data.get("rationale") or "").strip()
        alternatives = str(data.get("alternatives_considered") or "").strip()

        if not title or not decision:
            return Response(
                {"error": "title and decision are required"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        decisions = list(session.engineering_decisions or [])
        decisions.append(
            {
                "title": title,
                "decision": decision,
                "rationale": rationale,
                "alternatives_considered": alternatives,
                "timestamp": timezone.now().isoformat(),
            }
        )
        session.engineering_decisions = decisions
        session.save(update_fields=["engineering_decisions", "updated_at"])

        return Response({"decisions": session.engineering_decisions}, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="ai-gateway")
    def ai_gateway(self, request, pk=None):
        """
        Centralized Yuvro AI Gateway audit, authorization & challenge-injection endpoint.
        Enforces AI-disabled restriction on the backend whenever session.status != 'STARTED',
        enforces the uniform 50,000-token budget, logs interactions, injects planted challenges,
        and emits behavioural events.
        """
        session = self.get_object()
        if not _is_active_dev_session(session):
            return Response(
                {
                    "error": "ai_disabled",
                    "message": "AI assistance is disabled during Explain-Back and after evaluation ends.",
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        if session.tokens_used >= session.token_budget:
            return Response(
                {
                    "error": "token_budget_exceeded",
                    "message": f"Session token budget ({session.token_budget}) reached.",
                    "tokens_used": session.tokens_used,
                    "token_budget": session.token_budget,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        data = request.data or {}
        gateway_action = str(data.get("action") or "record").strip().lower()

        if gateway_action == "authorize":
            return Response(
                {
                    "allowed": True,
                    "tokens_used": session.tokens_used,
                    "token_budget": session.token_budget,
                    "tokens_remaining": max(0, session.token_budget - session.tokens_used),
                }
            )

        prompt_text = str(data.get("prompt") or data.get("message") or "").strip()
        mode = str(data.get("mode") or "ask").strip().lower()

        if not prompt_text:
            return Response({"error": "prompt is required"}, status=status.HTTP_400_BAD_REQUEST)

        response_text = str(data.get("response") or "")
        provider = str(data.get("provider") or session.provider_used or "deepseek")
        model_name = str(data.get("model_name") or session.model_used or "deepseek-chat")
        is_byok = bool(data.get("is_byok", False))
        prompt_tokens = int(data.get("prompt_tokens") or 0)
        completion_tokens = int(data.get("completion_tokens") or 0)
        total_tokens = int(data.get("total_tokens") or 0)
        response_time_ms = int(data.get("response_time_ms") or 0)

        if gateway_action == "proxy":
            yhub_url = os.environ.get(
                "YHUB_INTERNAL_URL",
                getattr(settings, "YHUB_INTERNAL_URL", "http://yhub-backend:8000"),
            ).rstrip("/")
            auth_header = request.META.get("HTTP_AUTHORIZATION", "")
            try:
                yhub_resp = requests.post(
                    f"{yhub_url}/api/chat/quick_chat/",
                    json={
                        "message": prompt_text,
                        "page_content": str(data.get("page_content") or ""),
                        "stream": False,
                        "ai_agent_id": data.get("ai_agent_id"),
                        "use_byok": data.get("use_byok"),
                        "byok_provider": data.get("byok_provider"),
                    },
                    headers={
                        "Content-Type": "application/json",
                        **({"Authorization": auth_header} if auth_header else {}),
                    },
                    timeout=45,
                )
                if yhub_resp.status_code != 200:
                    return Response(
                        {"error": "gateway_upstream_error", "detail": yhub_resp.text[:400]},
                        status=yhub_resp.status_code,
                    )
                ydata = yhub_resp.json()
                response_text = str(ydata.get("response") or "")
                total_tokens = int(ydata.get("tokens_used") or 0)
                provider = str(ydata.get("provider") or provider)
                model_name = str(ydata.get("model_name") or model_name)
                is_byok = bool(ydata.get("is_byok", is_byok))
                response_time_ms = int(ydata.get("response_time_ms") or 0)
            except Exception as exc:
                return Response(
                    {"error": "gateway_unreachable", "detail": str(exc)},
                    status=status.HTTP_503_SERVICE_UNAVAILABLE,
                )

        if total_tokens <= 0 and (prompt_text or response_text):
            prompt_tokens = prompt_tokens or max(1, len(prompt_text) // 4)
            completion_tokens = completion_tokens or max(1, len(response_text) // 4)
            total_tokens = prompt_tokens + completion_tokens
        elif total_tokens > 0 and prompt_tokens == 0 and completion_tokens == 0:
            prompt_tokens = max(1, len(prompt_text) // 4)
            completion_tokens = max(0, total_tokens - prompt_tokens)

        turn_index = session.ai_interactions.count() + 1
        cdef = get_challenge_definition(
            session.challenge.challenge_key if session.challenge else "vitarka-custom-v1"
        )
        v1_mistake = _session_v1_mistake(session)
        current_planted_state = dict(session.planted_state or {})
        v1_meta = dict(current_planted_state.get("v1_plan") or {})
        is_first_v1_plan_request = (
            mode == "plan"
            and not v1_meta.get("generated")
            and not str(session.original_plan or "").strip()
        )

        injected_note = ""
        injected_key = ""
        updated_response = response_text
        updated_planted_state = current_planted_state

        if is_first_v1_plan_request and response_text.strip():
            # Integrate predefined project-specific intentional mistake naturally into V1
            updated_response = inject_v1_mistake_naturally(response_text, v1_mistake)
            if len(updated_response) > len(response_text):
                injected_note = updated_response[len(response_text):]
            injected_key = str(v1_mistake.get("mistake_id") or "")
            updated_planted_state["v1_plan"] = {
                "generated": True,
                "generated_at": timezone.now().isoformat(),
                "mistake_id": v1_mistake.get("mistake_id", ""),
                "category": v1_mistake.get("category", ""),
                "section_title": v1_mistake.get("natural_task_title", ""),
                "viewed_count": 0,
                "viewed_sections": [],
                "questioned": False,
                "validated_with_ai": False,
                "independently_identified": False,
                "corrected": False,
                "rejected": False,
                "proceeded_with_flaw": False,
                "status": "presented",
            }
        else:
            # Controlled Planted AI Suggestion Injection on subsequent turns / non-V1 requests
            updated_response, updated_planted_state, injected_key = maybe_inject_planted_suggestion(
                response_text=response_text,
                mode=mode,
                turn_index=turn_index,
                planted_state=current_planted_state,
                challenge_def=cdef,
            )
            if injected_key and len(updated_response) > len(response_text):
                injected_note = updated_response[len(response_text):]

        updated_planted_state = _update_v1_evidence_from_interaction(
            updated_planted_state,
            v1_mistake,
            prompt_text=prompt_text,
        )

        low_prompt = prompt_text.lower()
        is_questioning = any(kw in low_prompt for kw in QUESTION_KEYWORDS)
        is_alternative = any(kw in low_prompt for kw in ALTERNATIVE_KEYWORDS)

        injected_map = updated_planted_state.get("injected") or {}
        if is_questioning or is_alternative:
            for k, info in injected_map.items():
                if isinstance(info, dict) and info.get("status") == "pending_review":
                    info["status"] = "questioned"
                    updated_planted_state["injected"][k] = info

        with transaction.atomic():
            interaction = VibeAIInteraction.objects.create(
                session=session,
                vitarka_project=session.vitarka_project,
                project_key=session.project_key,
                turn_index=turn_index,
                mode=mode,
                prompt=prompt_text,
                response=updated_response,
                provider=provider,
                model_name=model_name,
                is_byok=is_byok,
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=total_tokens,
                response_time_ms=response_time_ms,
                planted_challenge_key=injected_key,
                metadata={
                    "context_chars": int(data.get("context_chars") or 0),
                },
            )

            session.tokens_used += total_tokens
            session.prompt_tokens_used += prompt_tokens
            session.completion_tokens_used += completion_tokens
            if model_name:
                session.model_used = model_name
            if provider:
                session.provider_used = provider
            if is_byok:
                session.byok_used = True
            session.planted_state = updated_planted_state

            if mode == "plan" and updated_response.strip():
                if not session.original_plan:
                    # Preserve immutable V1 separately from all subsequent edits
                    session.original_plan = updated_response
                    session.modified_plan = updated_response
                    session.plan_versions = [
                        {
                            "version": 1,
                            "source": "v1_ai_generated",
                            "timestamp": timezone.now().isoformat(),
                            "content": updated_response,
                        }
                    ]
                else:
                    session.modified_plan = updated_response
                    versions = list(session.plan_versions or [])
                    versions.append(
                        {
                            "version": len(versions) + 1,
                            "source": "ai_mentor_plan",
                            "timestamp": timezone.now().isoformat(),
                            "content": updated_response,
                        }
                    )
                    session.plan_versions = versions[-20:]

            session.save()

            events_to_log = [
                VibeBehaviouralEvent(
                    session=session,
                    vitarka_project=session.vitarka_project,
                    project_key=session.project_key,
                    event_type="prompt_submitted",
                    phase=session.phase,
                    metadata={"turn_index": turn_index, "mode": mode, "prompt_chars": len(prompt_text)},
                )
            ]
            if turn_index > 1 and is_questioning:
                events_to_log.append(
                    VibeBehaviouralEvent(
                        session=session,
                        vitarka_project=session.vitarka_project,
                        project_key=session.project_key,
                        event_type="follow_up_question",
                        phase=session.phase,
                        metadata={"turn_index": turn_index},
                    )
                )
            if is_alternative:
                events_to_log.append(
                    VibeBehaviouralEvent(
                        session=session,
                        vitarka_project=session.vitarka_project,
                        project_key=session.project_key,
                        event_type="alternative_requested",
                        phase=session.phase,
                        metadata={"turn_index": turn_index},
                    )
                )
            if mode == "bugfix":
                events_to_log.append(
                    VibeBehaviouralEvent(
                        session=session,
                        vitarka_project=session.vitarka_project,
                        project_key=session.project_key,
                        event_type="debugging_requested",
                        phase=session.phase,
                        metadata={"turn_index": turn_index},
                    )
                )
            if mode == "plan":
                events_to_log.append(
                    VibeBehaviouralEvent(
                        session=session,
                        vitarka_project=session.vitarka_project,
                        project_key=session.project_key,
                        event_type="plan_generated",
                        phase=session.phase,
                        metadata={"turn_index": turn_index},
                    )
                )
            if "```" in updated_response or mode == "agent":
                events_to_log.append(
                    VibeBehaviouralEvent(
                        session=session,
                        vitarka_project=session.vitarka_project,
                        project_key=session.project_key,
                        event_type="code_generated",
                        phase=session.phase,
                        metadata={"turn_index": turn_index, "mode": mode},
                    )
                )
            VibeBehaviouralEvent.objects.bulk_create(events_to_log)

        # Never leak hidden challenge keys when generating V1
        safe_planted_key = "" if is_first_v1_plan_request else injected_key
        return Response(
            {
                "interaction": VibeAIInteractionSerializer(interaction).data,
                "injected_note": injected_note,
                "planted_challenge_key": safe_planted_key,
                "tokens_used": session.tokens_used,
                "token_budget": session.token_budget,
                "tokens_remaining": max(0, session.token_budget - session.tokens_used),
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["post"], url_path="planted-action")
    def planted_action(self, request, pk=None):
        """
        Records how the candidate reacted to an AI suggestion
        ('accepted', 'rejected', 'questioned', 'fixed').
        """
        session = self.get_object()
        if not _is_active_dev_session(session):
            return Response(
                {"error": "development_tracking_stopped"},
                status=status.HTTP_409_CONFLICT,
            )

        data = request.data or {}
        key = str(data.get("planted_challenge_key") or "").strip()
        action_val = str(data.get("action") or "").strip().lower()
        if not key or action_val not in ("accepted", "rejected", "questioned", "fixed"):
            return Response(
                {"error": "Valid planted_challenge_key and action are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        state = dict(session.planted_state or {})
        injected = dict(state.get("injected") or {})
        if key in injected and isinstance(injected[key], dict):
            injected[key]["status"] = action_val
        else:
            injected[key] = {"status": action_val}
        state["injected"] = injected
        session.planted_state = state
        session.save(update_fields=["planted_state", "updated_at"])

        VibeAIInteraction.objects.filter(
            session=session, planted_challenge_key=key
        ).update(candidate_action=action_val)

        if action_val == "questioned":
            VibeBehaviouralEvent.objects.create(
                session=session,
                vitarka_project=session.vitarka_project,
                project_key=session.project_key,
                event_type="follow_up_question",
                phase=session.phase,
                metadata={"planted_challenge_key": key},
            )
        elif action_val == "rejected":
            VibeBehaviouralEvent.objects.create(
                session=session,
                vitarka_project=session.vitarka_project,
                project_key=session.project_key,
                event_type="alternative_requested",
                phase=session.phase,
                metadata={"planted_challenge_key": key, "rejected_suggestion": True},
            )

        return Response({"planted_state": _sanitize_planted_state(state, session.status)})

    def _execute_scoring_pipeline(
        self,
        request,
        pk,
        files: dict,
        self_review_notes: dict,
        allow_fallback: bool = False,
        pending_events: list = None,
    ):
        """
        Idempotent & durable background-capable scoring transition:
        STARTED -> ENDING -> SCORING -> COMPLETED.
        - Reconciles/ingests any last-mile pending_events before freezing tracking.
        - Freezes immutable final_submission snapshot and full evidence packet +
          SHA-256 checksum inside VibeScoringJob once before scoring.
        - Claims VibeScoringJob atomically with worker lease & heartbeat so retries
          and backend restarts never duplicate reports or drop scoring state.
        """
        now = timezone.now()
        reconciled_client_event_ids = []
        scoring_job = None

        with transaction.atomic():
            session = self.get_queryset().select_for_update().get(pk=pk)

            # Strict idempotency: never re-score or overwrite a completed report
            if session.status == "COMPLETED":
                try:
                    existing_report = session.report
                    if pending_events:
                        existing_ids = _extract_existing_client_event_ids(session)
                        for ev in pending_events:
                            if isinstance(ev, dict) and isinstance(ev.get("metadata"), dict):
                                cid = str(ev["metadata"].get("client_event_id") or "").strip()
                                if cid and cid in existing_ids:
                                    reconciled_client_event_ids.append(cid)
                    return Response(
                        {
                            "session": self.get_serializer(session).data,
                            "report": VibeEvaluationReportSerializer(existing_report).data,
                            "already_completed": True,
                            "reconciled_client_event_ids": reconciled_client_event_ids,
                        }
                    )
                except VibeEvaluationReport.DoesNotExist:
                    pass

            if session.status in ACTIVE_DEV_STATUSES or session.status in ("ENDING", "EXPLAIN_BACK"):
                # 0. Reconcile any unsent client outbox events atomically BEFORE freezing tracking
                if pending_events and isinstance(pending_events, list) and session.status in ACTIVE_DEV_STATUSES:
                    _, reconciled_client_event_ids = _ingest_session_events(session, pending_events)
                    session.refresh_from_db()

                # 1. Mark ENDING & freeze development tracking
                session.status = "ENDING"
                session.phase = "submitted"
                if not session.ending_at:
                    session.ending_at = now

                if self_review_notes:
                    session.self_review_notes = self_review_notes
                    VibeBehaviouralEvent.objects.create(
                        session=session,
                        vitarka_project=session.vitarka_project,
                        project_key=session.project_key,
                        event_type="final_review",
                        phase="submitted",
                        metadata=self_review_notes,
                    )

                effective_files = files if files else _get_latest_snapshot_files(session)
                has_final_snap = any(
                    isinstance(s, dict) and s.get("label") == "final_submission"
                    for s in (session.code_snapshots or [])
                )
                if not has_final_snap:
                    snapshots = list(session.code_snapshots or [])
                    snapshots.append(
                        {
                            "label": "final_submission",
                            "timestamp": now.isoformat(),
                            "file_count": len(effective_files),
                            "files": effective_files,
                        }
                    )
                    session.code_snapshots = snapshots[-10:]

                interactions_pre = list(
                    session.ai_interactions.values(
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
                events_pre = list(session.events.values("event_type", "phase", "metadata"))
                session.cost_efficiency_snapshot = analyze_cost_efficiency(
                    interactions=interactions_pre,
                    events=events_pre,
                    token_budget=session.token_budget,
                )

                # Freeze V1 state once using frozen snapshot before launching Judge
                v1_mistake = _session_v1_mistake(session)
                final_planted_state = dict(session.planted_state or {})
                v1_state = dict(final_planted_state.get("v1_plan") or {})
                if v1_state.get("generated"):
                    all_final_code = "\n".join(str(v) for v in (effective_files or {}).values()).lower()
                    fix_kws = v1_mistake.get("fix_keywords") or []
                    flaw_sigs = v1_mistake.get("flaw_signals") or []
                    has_code_fix = any(kw.lower() in all_final_code for kw in fix_kws)
                    has_flaw_sig = any(sig.lower() in all_final_code for sig in flaw_sigs)
                    if has_code_fix and not has_flaw_sig:
                        v1_state["corrected"] = True
                        if v1_state.get("validated_with_ai") or v1_state.get("ai_assisted_identification"):
                            v1_state["ai_assisted_identification"] = True
                        else:
                            v1_state["independently_identified"] = True
                        v1_state["status"] = "corrected"
                    elif (
                        not v1_state.get("questioned")
                        and not v1_state.get("validated_with_ai")
                        and not v1_state.get("rejected")
                        and not v1_state.get("corrected")
                    ):
                        v1_state["proceeded_with_flaw"] = True
                        v1_state["status"] = "followed"
                    final_planted_state["v1_plan"] = v1_state
                    session.planted_state = final_planted_state

                # 2. Transition immediately to SCORING and freeze immutable VibeScoringJob evidence packet
                session.status = "SCORING"
                session.scoring_started_at = session.scoring_started_at or now
                session.scoring_status = "PENDING"
                session.scoring_error = ""
                session.save()

                frozen_files = _get_frozen_final_snapshot_files(session)
                scoring_job, _ = create_or_get_frozen_scoring_job(
                    session=session,
                    frozen_files=frozen_files,
                    v1_mistake=v1_mistake,
                    max_retries=MAX_SCORING_RETRIES,
                )
            else:
                if pending_events and isinstance(pending_events, list):
                    existing_ids = _extract_existing_client_event_ids(session)
                    for ev in pending_events:
                        if isinstance(ev, dict) and isinstance(ev.get("metadata"), dict):
                            cid = str(ev["metadata"].get("client_event_id") or "").strip()
                            if cid and cid in existing_ids:
                                reconciled_client_event_ids.append(cid)

                v1_mistake = _session_v1_mistake(session)
                frozen_files = _get_frozen_final_snapshot_files(session)
                scoring_job, _ = create_or_get_frozen_scoring_job(
                    session=session,
                    frozen_files=frozen_files,
                    v1_mistake=v1_mistake,
                    max_retries=MAX_SCORING_RETRIES,
                )

            user_id = session.user_id
            session_id = session.id
            job_id = scoring_job.id
            evidence_checksum = scoring_job.evidence_checksum

        # Atomically claim job with lease (recovers stale leases from backend restarts)
        claimed_job, claim_state, worker_id = claim_scoring_job(
            job_id, allow_fallback=allow_fallback
        )

        if claim_state == "already_completed":
            fresh = self.get_queryset().filter(pk=session_id, user_id=user_id).first()
            if fresh:
                try:
                    return Response(
                        {
                            "session": self.get_serializer(fresh).data,
                            "report": VibeEvaluationReportSerializer(fresh.report).data,
                            "already_completed": True,
                            "job_id": str(job_id),
                            "evidence_checksum": evidence_checksum,
                            "reconciled_client_event_ids": reconciled_client_event_ids,
                        }
                    )
                except VibeEvaluationReport.DoesNotExist:
                    pass

        if claim_state == "in_progress":
            fresh = self.get_queryset().filter(pk=session_id, user_id=user_id).first()
            return Response(
                {
                    "status": "SCORING",
                    "scoring_status": "IN_PROGRESS",
                    "scoring_attempts": claimed_job.attempt_count if claimed_job else (fresh.scoring_attempts if fresh else 1),
                    "max_scoring_retries": MAX_SCORING_RETRIES,
                    "job_id": str(job_id),
                    "evidence_checksum": evidence_checksum,
                    "reconciled_client_event_ids": reconciled_client_event_ids,
                    "message": "Scoring is currently in progress. Please wait or refresh momentarily.",
                    "session": self.get_serializer(fresh).data if fresh else None,
                },
                status=status.HTTP_202_ACCEPTED,
            )

        if claim_state == "max_retries_exceeded":
            fresh = self.get_queryset().filter(pk=session_id, user_id=user_id).first()
            attempts_done = claimed_job.attempt_count if claimed_job else (fresh.scoring_attempts if fresh else MAX_SCORING_RETRIES)
            err_text = (claimed_job.last_error if claimed_job else "") or (fresh.scoring_error if fresh else "")
            return Response(
                {
                    "error": "max_scoring_retries_exceeded",
                    "status": "SCORING",
                    "scoring_status": "FAILED",
                    "scoring_attempts": attempts_done,
                    "max_scoring_retries": MAX_SCORING_RETRIES,
                    "can_retry": False,
                    "can_fallback": True,
                    "job_id": str(job_id),
                    "evidence_checksum": evidence_checksum,
                    "scoring_error": err_text,
                    "reconciled_client_event_ids": reconciled_client_event_ids,
                    "message": (
                        f"AI Judge failed after {attempts_done} attempt(s). "
                        "Retries are exhausted; an authorized deterministic fallback report can still be generated."
                    ),
                    "session": self.get_serializer(fresh).data if fresh else None,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        if claim_state == "claimed" and worker_id:
            dispatch_scoring_job(job_id, worker_id, wait_seconds=2.0)

        fresh = self.get_queryset().filter(pk=session_id, user_id=user_id).first()
        fresh_job = VibeScoringJob.objects.filter(pk=job_id).first()
        if fresh and fresh.status == "COMPLETED":
            try:
                report = fresh.report
                return Response(
                    {
                        "session": self.get_serializer(fresh).data,
                        "report": VibeEvaluationReportSerializer(report).data,
                        "job_id": str(job_id),
                        "evidence_checksum": evidence_checksum,
                        "reconciled_client_event_ids": reconciled_client_event_ids,
                    }
                )
            except VibeEvaluationReport.DoesNotExist:
                pass

        if fresh and fresh.scoring_status == "FAILED":
            attempts_done = fresh_job.attempt_count if fresh_job else fresh.scoring_attempts
            return Response(
                {
                    "error": "judge_unavailable",
                    "status": "SCORING",
                    "scoring_status": "FAILED",
                    "scoring_attempts": attempts_done,
                    "max_scoring_retries": MAX_SCORING_RETRIES,
                    "can_retry": attempts_done < MAX_SCORING_RETRIES,
                    "can_fallback": True,
                    "job_id": str(job_id),
                    "evidence_checksum": evidence_checksum,
                    "scoring_error": (fresh_job.last_error if fresh_job else "") or fresh.scoring_error,
                    "reconciled_client_event_ids": reconciled_client_event_ids,
                    "message": "Fixed AI Judge is temporarily unavailable. Your project snapshot and events are saved; please retry scoring.",
                    "session": self.get_serializer(fresh).data,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response(
            {
                "status": "SCORING",
                "scoring_status": (fresh.scoring_status if fresh else "IN_PROGRESS") or "IN_PROGRESS",
                "scoring_attempts": fresh_job.attempt_count if fresh_job else (fresh.scoring_attempts if fresh else 1),
                "max_scoring_retries": MAX_SCORING_RETRIES,
                "job_id": str(job_id),
                "evidence_checksum": evidence_checksum,
                "reconciled_client_event_ids": reconciled_client_event_ids,
                "message": "Scoring is running in the background. Report will appear automatically when complete.",
                "session": self.get_serializer(fresh).data if fresh else None,
            },
            status=status.HTTP_202_ACCEPTED,
        )

    @action(detail=True, methods=["post"], url_path="end")
    def end_evaluation(self, request, pk=None):
        """
        Transitions STARTED -> ENDING -> SCORING -> COMPLETED immediately.
        Idempotent and lock-protected across repeated clicks or retries.
        """
        data = request.data or {}
        files = data.get("files") if isinstance(data.get("files"), dict) else {}
        self_review_notes = data.get("self_review_notes") if isinstance(data.get("self_review_notes"), dict) else {}
        pending_events = data.get("pending_events") if isinstance(data.get("pending_events"), list) else []
        allow_fallback = bool(data.get("allow_fallback", False))
        return self._execute_scoring_pipeline(
            request=request,
            pk=pk,
            files=files,
            self_review_notes=self_review_notes,
            allow_fallback=allow_fallback,
            pending_events=pending_events,
        )

    @action(detail=True, methods=["post"], url_path="retry-scoring")
    def retry_scoring(self, request, pk=None):
        """Safely retries a persisted SCORING (FAILED/interrupted) evaluation."""
        data = request.data or {}
        files = data.get("files") if isinstance(data.get("files"), dict) else {}
        allow_fallback = bool(data.get("allow_fallback", False))
        return self._execute_scoring_pipeline(
            request=request,
            pk=pk,
            files=files,
            self_review_notes={},
            allow_fallback=allow_fallback,
        )

    @action(detail=True, methods=["post"], url_path="complete")
    def complete_session(self, request, pk=None):
        data = request.data or {}
        files = data.get("files") if isinstance(data.get("files"), dict) else {}
        self_review_notes = data.get("self_review_notes") if isinstance(data.get("self_review_notes"), dict) else {}
        pending_events = data.get("pending_events") if isinstance(data.get("pending_events"), list) else []
        allow_fallback = bool(data.get("allow_fallback", False))
        return self._execute_scoring_pipeline(
            request=request,
            pk=pk,
            files=files,
            self_review_notes=self_review_notes,
            allow_fallback=allow_fallback,
            pending_events=pending_events,
        )

    @action(detail=True, methods=["post"], url_path="start-explain-back")
    def start_explain_back(self, request, pk=None):
        """
        Launches the OPTIONAL, SEPARATE 8-minute Explain-Back assessment AFTER primary
        scoring is COMPLETED. Never alters the 100-mark score or blocks completion.
        AI assistance remains disabled on the backend.
        """
        data = request.data or {}
        files = data.get("files") if isinstance(data.get("files"), dict) else {}

        with transaction.atomic():
            session = self.get_queryset().select_for_update().get(pk=pk)
            if session.status in ACTIVE_DEV_STATUSES or session.status in ("ENDING", "SCORING"):
                return Response(
                    {
                        "error": "primary_scoring_required",
                        "message": "End evaluation and finish scoring before starting the optional Explain-Back assessment.",
                    },
                    status=status.HTTP_409_CONFLICT,
                )

            try:
                _existing = session.explain_back
                return Response(
                    {
                        "error": "already_submitted",
                        "message": "Optional Explain-Back has already been completed for this evaluation attempt.",
                    },
                    status=status.HTTP_409_CONFLICT,
                )
            except VibeExplainBackSubmission.DoesNotExist:
                pass

            cdef = get_challenge_definition(
                session.challenge.challenge_key if session.challenge else "vitarka-custom-v1"
            )
            effective_files = files if files else _get_latest_snapshot_files(session)
            bundle = build_explain_back_prompt_bundle(cdef, effective_files)

            if session.phase != "explain_back":
                now = timezone.now()
                duration_s = int(bundle.get("duration_seconds", 480))
                snapshots = list(session.code_snapshots or [])
                snapshots.append(
                    {
                        "label": "pre_explain_back",
                        "timestamp": now.isoformat(),
                        "file_count": len(effective_files),
                        "files": effective_files,
                    }
                )
                session.code_snapshots = snapshots[-10:]
                session.phase = "explain_back"
                session.explain_back_started_at = now
                session.explain_back_deadline_at = now + timedelta(seconds=duration_s)
                session.save()

        ser = self.get_serializer(session).data
        ser["planted_state"] = _sanitize_planted_state(session.planted_state, session.status)
        return Response(
            {
                "session": ser,
                "phase": session.phase,
                "status": session.status,
                "ai_disabled": True,
                "started_at": session.explain_back_started_at,
                "deadline_at": session.explain_back_deadline_at,
                "explain_back_bundle": bundle,
                **bundle,
            }
        )

    @action(detail=True, methods=["post"], url_path="submit-explain-back")
    def submit_explain_back(self, request, pk=None):
        """
        Persists optional Explain-Back separately for this project & evaluation attempt.
        Does NOT overwrite or recalculate the existing 100-mark evaluation report.
        """
        session = self.get_object()
        try:
            _existing = session.explain_back
            return Response(
                {
                    "error": "already_submitted",
                    "message": "Explain-Back has already been submitted for this evaluation attempt.",
                },
                status=status.HTTP_409_CONFLICT,
            )
        except VibeExplainBackSubmission.DoesNotExist:
            pass

        if session.phase != "explain_back" and session.status != "EXPLAIN_BACK":
            return Response(
                {
                    "error": "invalid_lifecycle_state",
                    "message": "Start optional Explain-Back before submitting Explain-Back responses.",
                },
                status=status.HTTP_409_CONFLICT,
            )

        data = request.data or {}
        answers = data.get("answers") if isinstance(data.get("answers"), list) else []
        post_files = data.get("files") if isinstance(data.get("files"), dict) else {}
        questions = data.get("questions") if isinstance(data.get("questions"), list) else []
        mod_task = data.get("modification_task") if isinstance(data.get("modification_task"), dict) else {}
        auto_submitted = bool(data.get("auto_submitted", False))

        if not auto_submitted:
            non_empty = [
                a for a in answers if isinstance(a, dict) and len(str(a.get("answer") or "").strip()) >= 10
            ]
            if len(questions) > 0 and len(non_empty) < len(questions):
                return Response(
                    {
                        "error": "incomplete_explain_back",
                        "message": "Please provide clear explanations for all Explain-Back questions before submitting.",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

        pre_files = _get_latest_snapshot_files(session)
        for snap in reversed(session.code_snapshots or []):
            if isinstance(snap, dict) and snap.get("label") == "pre_explain_back" and isinstance(snap.get("files"), dict):
                pre_files = snap["files"]
                break

        mod_diff = _compute_files_diff(pre_files, post_files)
        duration_seconds = 0
        if session.explain_back_started_at:
            duration_seconds = max(
                0, int((timezone.now() - session.explain_back_started_at).total_seconds())
            )

        submission, _ = VibeExplainBackSubmission.objects.update_or_create(
            session=session,
            defaults={
                "vitarka_project": session.vitarka_project,
                "project_key": session.project_key,
                "attempt_number": session.attempt_number,
                "questions": questions,
                "answers": answers,
                "modification_task": mod_task,
                "pre_modification_files": pre_files,
                "post_modification_files": post_files,
                "modification_diff": mod_diff,
                "ai_was_disabled": True,
                "auto_submitted": auto_submitted,
                "duration_seconds": duration_seconds,
            },
        )

        # Transition phase back to submitted while preserving COMPLETED status and original report unchanged
        if session.phase == "explain_back":
            session.phase = "submitted"
            session.save(update_fields=["phase", "updated_at"])

        if mod_diff:
            VibeBehaviouralEvent.objects.create(
                session=session,
                vitarka_project=session.vitarka_project,
                project_key=session.project_key,
                event_type="code_modified",
                phase="explain_back",
                metadata={"ai_disabled": True, "diff_chars": len(mod_diff)},
            )

        existing_report_data = None
        try:
            existing_report_data = VibeEvaluationReportSerializer(session.report).data
        except VibeEvaluationReport.DoesNotExist:
            existing_report_data = None

        return Response(
            {
                "explain_back": {
                    "id": str(submission.id),
                    "vitarka_project_id": str(submission.vitarka_project_id) if submission.vitarka_project_id else None,
                    "project_key": submission.project_key,
                    "attempt_number": submission.attempt_number,
                    "modification_diff": submission.modification_diff,
                    "duration_seconds": submission.duration_seconds,
                    "ai_was_disabled": submission.ai_was_disabled,
                    "auto_submitted": submission.auto_submitted,
                },
                "report": existing_report_data,
            }
        )

    @action(detail=True, methods=["get"], url_path="report")
    def get_report(self, request, pk=None):
        session = self.get_object()
        try:
            report = session.report
        except VibeEvaluationReport.DoesNotExist:
            return Response(
                {"error": "Report not generated yet. Complete the session first."},
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response({"report": VibeEvaluationReportSerializer(report).data})
