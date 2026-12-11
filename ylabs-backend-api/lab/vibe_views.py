import difflib
import logging
import os
from datetime import timedelta

import requests
from django.conf import settings
from django.db import transaction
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
    evaluate_session_with_judge,
    get_challenge_definition,
    list_public_challenges,
    maybe_inject_planted_suggestion,
)

logger = logging.getLogger(__name__)

VALID_EVENT_TYPES = {choice[0] for choice in VibeBehaviouralEvent.EVENT_TYPES}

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


def _sanitize_planted_state(planted_state: dict, phase: str) -> dict:
    """
    Never reveal ground-truth flaw descriptions before final submission.
    """
    if phase == "submitted":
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
    return {"injected": safe_injected}


class VibeEvaluationViewSet(viewsets.ModelViewSet):
    """
    Phase 1 Vibe Coding Evaluation Engine endpoints for Vitarka IDE single project.
    Mounted at /api/lab/vibe-evaluation/
    """

    serializer_class = VibeCodingSessionSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return VibeCodingSession.objects.filter(user=self.request.user)

    def retrieve(self, request, *args, **kwargs):
        session = self.get_object()
        data = self.get_serializer(session).data
        data["planted_state"] = _sanitize_planted_state(session.planted_state, session.phase)
        return Response(data)

    @action(detail=False, methods=["get"], url_path="challenges")
    def challenges(self, request):
        for key in BASELINE_CHALLENGES.keys():
            _ensure_challenge_record(key)
        return Response({"challenges": list_public_challenges()})

    @action(detail=False, methods=["get"], url_path="active")
    def active(self, request):
        project_key = str(request.query_params.get("project_key") or "").strip()
        qs = self.get_queryset()
        if project_key:
            qs = qs.filter(project_key=project_key)
        session = qs.order_by("-created_at").first()
        if not session:
            return Response({"session": None})
        data = self.get_serializer(session).data
        data["planted_state"] = _sanitize_planted_state(session.planted_state, session.phase)
        return Response({"session": data})

    @action(detail=False, methods=["post"], url_path="start")
    def start_session(self, request):
        data = request.data or {}
        project_key = str(data.get("project_key") or "").strip()
        challenge_key = str(data.get("challenge_key") or "vitarka-task-api-v1").strip()
        force_new = bool(data.get("force_new", False))

        if not project_key:
            project_key = f"{challenge_key}-{str(request.user.id)[:8]}"

        challenge = _ensure_challenge_record(challenge_key)
        cdef = get_challenge_definition(challenge.challenge_key)

        if not force_new:
            existing = (
                self.get_queryset()
                .filter(project_key=project_key, phase__in=["build", "explain_back"])
                .order_by("-created_at")
                .first()
            )
            if existing:
                ser = self.get_serializer(existing).data
                ser["planted_state"] = _sanitize_planted_state(existing.planted_state, existing.phase)
                return Response(
                    {
                        "session": ser,
                        "resumed": True,
                        "baseline_plan": existing.modified_plan or existing.original_plan,
                        "starter_files": cdef.get("starter_files") or {},
                    }
                )

        vitarka_project = VitarkaProject.objects.filter(
            user=request.user, project_key=project_key
        ).first()

        baseline_plan = cdef.get("baseline_plan_markdown") or ""
        starter_files = dict(cdef.get("starter_files") or {})
        custom_files = data.get("files") if isinstance(data.get("files"), dict) else {}

        # For custom projects, keep user's code files and seed the baseline plan if missing
        effective_files = starter_files if starter_files else custom_files
        if baseline_plan:
            effective_files = {
                **effective_files,
                ".yuvro-developer/plan/code/1_plan_initial.md": baseline_plan,
            }

        with transaction.atomic():
            session = VibeCodingSession.objects.create(
                user=request.user,
                vitarka_project=vitarka_project,
                project_key=project_key,
                challenge=challenge,
                phase="build",
                status="active",
                token_budget=int(cdef.get("token_budget", 50000)),
                original_plan=baseline_plan,
                modified_plan=baseline_plan,
                plan_versions=[
                    {
                        "version": 1,
                        "source": "baseline_challenge",
                        "timestamp": timezone.now().isoformat(),
                        "content": baseline_plan,
                    }
                ],
                planted_state={"injected": {}},
                code_snapshots=[
                    {
                        "label": "initial",
                        "timestamp": timezone.now().isoformat(),
                        "file_count": len(effective_files),
                        "files": effective_files,
                    }
                ],
            )
            VibeBehaviouralEvent.objects.create(
                session=session,
                event_type="plan_generated",
                phase="build",
                metadata={
                    "challenge_key": challenge.challenge_key,
                    "source": "baseline_seeded",
                },
            )

        ser = self.get_serializer(session).data
        ser["planted_state"] = _sanitize_planted_state(session.planted_state, session.phase)
        return Response(
            {
                "session": ser,
                "resumed": False,
                "baseline_plan": baseline_plan,
                "starter_files": effective_files,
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

        if not isinstance(raw_events, list) or len(raw_events) == 0:
            return Response(
                {"error": "Provide 'event_type' or a non-empty 'events' list."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        created_objs = []
        test_run_meta = None

        for ev in raw_events:
            if not isinstance(ev, dict):
                continue
            etype = str(ev.get("event_type") or "").strip()
            if etype not in VALID_EVENT_TYPES:
                continue
            meta = ev.get("metadata") if isinstance(ev.get("metadata"), dict) else {}
            created_objs.append(
                VibeBehaviouralEvent(
                    session=session,
                    event_type=etype,
                    phase=str(ev.get("phase") or session.phase)[:20],
                    metadata=meta,
                )
            )
            if etype in ("test_executed", "test_passed", "test_failed"):
                test_run_meta = {
                    "event_type": etype,
                    "passed": etype == "test_passed" or bool(meta.get("passed")),
                    "summary": meta.get("summary") or meta.get("output_preview") or "",
                    "timestamp": timezone.now().isoformat(),
                }

        if created_objs:
            VibeBehaviouralEvent.objects.bulk_create(created_objs)

        if test_run_meta:
            runs = list(session.test_runs or [])
            runs.append(test_run_meta)
            session.test_runs = runs[-30:]
            session.save(update_fields=["test_runs", "updated_at"])

        return Response(
            {
                "recorded": len(created_objs),
                "events": VibeBehaviouralEventSerializer(created_objs, many=True).data,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["post"], url_path="plan-action")
    def plan_action(self, request, pk=None):
        session = self.get_object()
        data = request.data or {}
        action_type = str(data.get("action") or "").strip().lower()
        modified_plan = data.get("modified_plan")
        reason = str(data.get("reason") or "").strip()

        event_map = {
            "viewed": "plan_viewed",
            "accepted": "plan_accepted",
            "modified": "plan_modified",
            "rejected": "plan_rejected",
        }
        if action_type not in event_map:
            return Response(
                {"error": "action must be one of: viewed, accepted, modified, rejected"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if action_type == "viewed" and session.plan_status == "pending":
            session.plan_status = "viewed"
        elif action_type in ("accepted", "modified", "rejected"):
            # Preserve "modified" if already modified and user then accepts their modified plan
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

        session.save()

        VibeBehaviouralEvent.objects.create(
            session=session,
            event_type=event_map[action_type],
            phase=session.phase,
            metadata={
                "plan_status": session.plan_status,
                "has_reason": bool(reason),
                "reason_preview": reason[:300],
            },
        )

        ser = self.get_serializer(session).data
        ser["planted_state"] = _sanitize_planted_state(session.planted_state, session.phase)
        return Response({"session": ser})

    @action(detail=True, methods=["post"], url_path="decision")
    def record_decision(self, request, pk=None):
        session = self.get_object()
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
        Centralized Yuvro AI Gateway audit & challenge-injection endpoint for Vitarka IDE.
        Enforces phase restrictions (AI disabled in explain_back/submitted), enforces the
        uniform token budget, logs interactions, injects the 2 planted AI challenges,
        and emits behavioural events.
        """
        session = self.get_object()
        if session.phase != "build":
            return Response(
                {
                    "error": "ai_disabled",
                    "message": "AI assistance is disabled during Explain-Back and after submission.",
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
        prompt_text = str(data.get("prompt") or data.get("message") or "").strip()
        mode = str(data.get("mode") or "ask").strip().lower()

        if not prompt_text:
            return Response({"error": "prompt is required"}, status=status.HTTP_400_BAD_REQUEST)

        # Optional proxy mode: forward to YHub centralized AI Gateway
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
            session.challenge.challenge_key if session.challenge else "vitarka-task-api-v1"
        )

        # Controlled Planted AI Suggestion Injection
        updated_response, updated_planted_state, injected_key = maybe_inject_planted_suggestion(
            response_text=response_text,
            mode=mode,
            turn_index=turn_index,
            planted_state=session.planted_state or {},
            challenge_def=cdef,
        )
        injected_note = ""
        if injected_key and len(updated_response) > len(response_text):
            injected_note = updated_response[len(response_text):]

        # Detect if the candidate's prompt challenges a previously injected planted suggestion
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
            session.save()

            events_to_log = [
                VibeBehaviouralEvent(
                    session=session,
                    event_type="prompt_submitted",
                    phase=session.phase,
                    metadata={"turn_index": turn_index, "mode": mode, "prompt_chars": len(prompt_text)},
                )
            ]
            if turn_index > 1 and is_questioning:
                events_to_log.append(
                    VibeBehaviouralEvent(
                        session=session,
                        event_type="follow_up_question",
                        phase=session.phase,
                        metadata={"turn_index": turn_index},
                    )
                )
            if is_alternative:
                events_to_log.append(
                    VibeBehaviouralEvent(
                        session=session,
                        event_type="alternative_requested",
                        phase=session.phase,
                        metadata={"turn_index": turn_index},
                    )
                )
            if mode == "bugfix":
                events_to_log.append(
                    VibeBehaviouralEvent(
                        session=session,
                        event_type="debugging_requested",
                        phase=session.phase,
                        metadata={"turn_index": turn_index},
                    )
                )
            if mode == "plan":
                events_to_log.append(
                    VibeBehaviouralEvent(
                        session=session,
                        event_type="plan_generated",
                        phase=session.phase,
                        metadata={"turn_index": turn_index},
                    )
                )
            if "```" in updated_response or mode == "agent":
                events_to_log.append(
                    VibeBehaviouralEvent(
                        session=session,
                        event_type="code_generated",
                        phase=session.phase,
                        metadata={"turn_index": turn_index, "mode": mode},
                    )
                )
            VibeBehaviouralEvent.objects.bulk_create(events_to_log)

        return Response(
            {
                "interaction": VibeAIInteractionSerializer(interaction).data,
                "injected_note": injected_note,
                "planted_challenge_key": injected_key,
                "tokens_used": session.tokens_used,
                "token_budget": session.token_budget,
                "tokens_remaining": max(0, session.token_budget - session.tokens_used),
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["post"], url_path="planted-action")
    def planted_action(self, request, pk=None):
        """
        Records how the candidate reacted to a planted AI suggestion
        ('accepted', 'rejected', 'questioned', 'fixed').
        """
        session = self.get_object()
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
                event_type="follow_up_question",
                phase=session.phase,
                metadata={"planted_challenge_key": key},
            )
        elif action_val == "rejected":
            VibeBehaviouralEvent.objects.create(
                session=session,
                event_type="alternative_requested",
                phase=session.phase,
                metadata={"planted_challenge_key": key, "rejected_suggestion": True},
            )

        return Response({"planted_state": _sanitize_planted_state(state, session.phase)})

    @action(detail=True, methods=["post"], url_path="start-explain-back")
    def start_explain_back(self, request, pk=None):
        session = self.get_object()
        data = request.data or {}
        files = data.get("files") if isinstance(data.get("files"), dict) else {}

        cdef = get_challenge_definition(
            session.challenge.challenge_key if session.challenge else "vitarka-task-api-v1"
        )
        bundle = build_explain_back_prompt_bundle(cdef, files)

        if session.phase == "build":
            now = timezone.now()
            duration_s = int(bundle.get("duration_seconds", 480))
            session.phase = "explain_back"
            session.status = "explain_back"
            session.explain_back_started_at = now
            session.explain_back_deadline_at = now + timedelta(seconds=duration_s)

            snapshots = list(session.code_snapshots or [])
            snapshots.append(
                {
                    "label": "pre_explain_back",
                    "timestamp": now.isoformat(),
                    "files": files,
                }
            )
            session.code_snapshots = snapshots[-10:]
            session.save()

        return Response(
            {
                "phase": session.phase,
                "ai_disabled": True,
                "started_at": session.explain_back_started_at,
                "deadline_at": session.explain_back_deadline_at,
                **bundle,
            }
        )

    @action(detail=True, methods=["post"], url_path="submit-explain-back")
    def submit_explain_back(self, request, pk=None):
        session = self.get_object()
        data = request.data or {}
        answers = data.get("answers") if isinstance(data.get("answers"), list) else []
        post_files = data.get("files") if isinstance(data.get("files"), dict) else {}
        questions = data.get("questions") if isinstance(data.get("questions"), list) else []
        mod_task = data.get("modification_task") if isinstance(data.get("modification_task"), dict) else {}

        pre_files = {}
        for snap in reversed(session.code_snapshots or []):
            if snap.get("label") == "pre_explain_back" and isinstance(snap.get("files"), dict):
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
                "questions": questions,
                "answers": answers,
                "modification_task": mod_task,
                "pre_modification_files": pre_files,
                "post_modification_files": post_files,
                "modification_diff": mod_diff,
                "ai_was_disabled": True,
                "duration_seconds": duration_seconds,
            },
        )

        if mod_diff:
            VibeBehaviouralEvent.objects.create(
                session=session,
                event_type="code_modified",
                phase="explain_back",
                metadata={"ai_disabled": True, "diff_chars": len(mod_diff)},
            )

        return Response(
            {
                "explain_back": {
                    "id": str(submission.id),
                    "modification_diff": submission.modification_diff,
                    "duration_seconds": submission.duration_seconds,
                    "ai_was_disabled": submission.ai_was_disabled,
                }
            }
        )

    @action(detail=True, methods=["post"], url_path="complete")
    def complete_session(self, request, pk=None):
        session = self.get_object()
        data = request.data or {}
        files = data.get("files") if isinstance(data.get("files"), dict) else {}
        self_review_notes = data.get("self_review_notes") if isinstance(data.get("self_review_notes"), dict) else {}

        if self_review_notes:
            session.self_review_notes = self_review_notes
            VibeBehaviouralEvent.objects.create(
                session=session,
                event_type="final_review",
                phase=session.phase,
                metadata=self_review_notes,
            )

        if files:
            snapshots = list(session.code_snapshots or [])
            snapshots.append(
                {
                    "label": "final_submission",
                    "timestamp": timezone.now().isoformat(),
                    "files": files,
                }
            )
            session.code_snapshots = snapshots[-10:]

        session.phase = "submitted"
        session.status = "completed"
        session.completed_at = timezone.now()
        session.save()

        VibeBehaviouralEvent.objects.create(
            session=session,
            event_type="submission_completed",
            phase="submitted",
            metadata={"tokens_used": session.tokens_used},
        )

        # Gather all recorded evidence for Fixed AI Judge + Cost Efficiency
        interactions = list(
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
        events = list(session.events.values("event_type", "phase", "metadata"))

        efficiency_report = analyze_cost_efficiency(
            interactions=interactions,
            events=events,
            token_budget=session.token_budget,
        )

        explain_back_dict = {}
        try:
            eb = session.explain_back
            explain_back_dict = {
                "questions": eb.questions,
                "answers": eb.answers,
                "modification_task": eb.modification_task,
                "modification_diff": eb.modification_diff,
                "ai_was_disabled": eb.ai_was_disabled,
                "duration_seconds": eb.duration_seconds,
            }
        except VibeExplainBackSubmission.DoesNotExist:
            explain_back_dict = {}

        final_code_files = files
        if not final_code_files and session.code_snapshots:
            final_code_files = session.code_snapshots[-1].get("files") or {}

        cdef = get_challenge_definition(
            session.challenge.challenge_key if session.challenge else "vitarka-task-api-v1"
        )
        session_payload = {
            "id": str(session.id),
            "plan_status": session.plan_status,
            "original_plan": session.original_plan,
            "modified_plan": session.modified_plan,
            "plan_modification_reason": session.plan_modification_reason,
            "plan_versions": session.plan_versions,
            "planted_state": session.planted_state,
            "engineering_decisions": session.engineering_decisions,
            "self_review_notes": session.self_review_notes,
            "test_runs": session.test_runs,
            "events": events,
            "ai_interactions": interactions,
            "explain_back": explain_back_dict,
            "final_code_files": final_code_files,
        }

        yhub_url = os.environ.get(
            "YHUB_INTERNAL_URL",
            getattr(settings, "YHUB_INTERNAL_URL", "http://yhub-backend:8000"),
        )
        judge_result = evaluate_session_with_judge(
            session_data=session_payload,
            challenge_data=cdef,
            efficiency_report=efficiency_report,
            yhub_url=yhub_url,
        )

        report, _ = VibeEvaluationReport.objects.update_or_create(
            session=session,
            defaults={
                "overall_score": judge_result["overall_score"],
                "criteria_scores": judge_result["criteria_scores"],
                "strengths": judge_result["strengths"],
                "areas_for_improvement": judge_result["areas_for_improvement"],
                "evidence": judge_result["evidence"],
                "blind_ai_use_risk": judge_result["blind_ai_use_risk"],
                "blind_ai_use_reason": judge_result["blind_ai_use_reason"],
                "cost_efficiency": judge_result["cost_efficiency"],
                "cost_efficiency_details": judge_result["cost_efficiency_details"],
                "judge_model": judge_result["judge_model"],
                "judge_provider": judge_result["judge_provider"],
                "summary": judge_result["summary"],
                "blinded_packet_hash": judge_result["blinded_packet_hash"],
            },
        )

        return Response(
            {
                "session": self.get_serializer(session).data,
                "report": VibeEvaluationReportSerializer(report).data,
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
