"""
Fixed AI Judge & Blinded Evaluation Engine for YLabs Vibe Coding (Phase 1).

Core Principles enforced:
1. One Fixed AI Judge: Same evaluation model and rubric for everyone.
2. Blinded Input: Candidate name, email, college details, and AI model/provider
   identity are strictly stripped before judging.
3. Evidence-Backed: Every awarded mark must cite recorded evidence.
4. Consistent Scoring: Deterministic rubric scoring + Fixed AI Judge synthesis
   with identical behaviour regardless of which AI model the candidate used.
"""

import hashlib
import json
import logging
import os
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

VIBE_RUBRIC: List[Dict[str, Any]] = [
    {"key": "implementation_plan_review", "label": "Implementation Plan Review", "max_score": 15},
    {"key": "prompt_engineering", "label": "Prompt Engineering", "max_score": 10},
    {"key": "ai_response_evaluation", "label": "AI Response Evaluation", "max_score": 15},
    {"key": "iterative_refinement", "label": "Iterative Refinement", "max_score": 10},
    {"key": "debugging_and_troubleshooting", "label": "Debugging and Troubleshooting", "max_score": 15},
    {"key": "architectural_decision_making", "label": "Architectural Decision-Making", "max_score": 15},
    {"key": "testing_and_validation", "label": "Testing and Validation", "max_score": 10},
    {"key": "completion_and_self_review", "label": "Completion and Self-Review", "max_score": 10},
]

REDACTION_KEYS = {
    "user",
    "user_id",
    "username",
    "candidate_name",
    "candidate_email",
    "email",
    "first_name",
    "last_name",
    "college",
    "college_name",
    "university",
    "institution",
    "model",
    "model_name",
    "provider",
    "model_used",
    "provider_used",
    "ai_agent",
    "ai_agent_id",
    "is_byok",
    "byok_used",
    "byok_provider",
}


class JudgeUnavailableError(RuntimeError):
    """Raised when the Fixed AI Judge (YHub) is unavailable and fallback is disabled."""


def strip_identity_and_model(obj: Any) -> Any:
    """
    Recursively removes candidate identity, college details, and AI model/provider
    identity so the Fixed AI Judge cannot bias scores by model or candidate background.
    """
    if isinstance(obj, dict):
        return {
            k: strip_identity_and_model(v)
            for k, v in obj.items()
            if str(k).lower() not in REDACTION_KEYS
        }
    if isinstance(obj, list):
        return [strip_identity_and_model(item) for item in obj]
    return obj


def build_blinded_evidence_packet(
    session_data: Dict[str, Any],
    challenge_data: Dict[str, Any],
    efficiency_report: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Constructs a strictly blinded evaluation packet containing only behavioural
    events, plan diffs, prompt/response content (without model identity),
    planted challenge outcomes, test runs, code snapshots, and explain-back answers.
    """
    raw_packet = {
        "project_id": str(
            session_data.get("vitarka_project_id")
            or session_data.get("project_id")
            or session_data.get("project_key")
            or ""
        ),
        "project_key": str(session_data.get("project_key") or ""),
        "attempt_number": int(session_data.get("attempt_number") or 1),
        "project_metadata": session_data.get("project_metadata") or {},
        "session_id": str(session_data.get("id") or session_data.get("session_id") or ""),
        "challenge_key": challenge_data.get("challenge_key", ""),
        "plan_status": session_data.get("plan_status", "pending"),
        "original_plan": session_data.get("original_plan", ""),
        "modified_plan": session_data.get("modified_plan", ""),
        "plan_modification_reason": session_data.get("plan_modification_reason", ""),
        "plan_versions_count": len(session_data.get("plan_versions") or []),
        "planted_state": session_data.get("planted_state") or {},
        "v1_plan_evidence": _build_v1_plan_evidence(session_data),
        "engineering_decisions": session_data.get("engineering_decisions") or [],
        "self_review_notes": session_data.get("self_review_notes") or {},
        "test_runs": session_data.get("test_runs") or [],
        "events": [
            {
                "event_type": e.get("event_type"),
                "phase": e.get("phase"),
                "metadata": e.get("metadata") or {},
            }
            for e in (session_data.get("events") or [])
        ],
        "ai_interactions": [
            {
                "turn_index": it.get("turn_index"),
                "mode": it.get("mode"),
                "prompt": it.get("prompt"),
                "response": (it.get("response") or "")[:3000],
                "planted_challenge_key": it.get("planted_challenge_key") or "",
                "candidate_action": it.get("candidate_action") or "",
            }
            for it in (session_data.get("ai_interactions") or [])
        ],
        "explain_back": session_data.get("explain_back") or {},
        "final_code_files": session_data.get("final_code_files") or {},
        "cost_efficiency": {
            "classification": efficiency_report.get("classification", "Typical"),
            "total_tokens": efficiency_report.get("total_tokens", 0),
            "token_budget": efficiency_report.get("token_budget", 50000),
            "budget_utilization_pct": efficiency_report.get("budget_utilization_pct", 0.0),
        },
    }
    blinded = strip_identity_and_model(raw_packet)
    canonical = json.dumps(blinded, sort_keys=True, default=str)
    blinded["blinded_packet_hash"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return blinded


def _build_v1_plan_evidence(session_data: Dict[str, Any]) -> Dict[str, Any]:
    planted_state = session_data.get("planted_state") or {}
    v1 = dict(planted_state.get("v1_plan") or {})
    original_plan = str(session_data.get("original_plan") or "").strip()
    events = session_data.get("events") or []
    generated = bool(v1.get("generated")) or bool(original_plan) or any(
        e.get("event_type") == "plan_generated" for e in events
    )
    if not generated:
        return {
            "v1_requested": False,
            "evidence_status": "unavailable",
            "note": (
                "Candidate did not request a V1 implementation plan during this attempt; "
                "do not penalize solely for omitting plan generation."
            ),
        }

    mistake_meta = session_data.get("v1_plan_mistake") or {}
    return {
        "v1_requested": True,
        "evidence_status": "available",
        "generated_at": v1.get("generated_at") or "",
        "mistake_id": v1.get("mistake_id") or mistake_meta.get("mistake_id") or "",
        "mistake_category": v1.get("category") or mistake_meta.get("category") or "",
        "mistake_issue_summary": mistake_meta.get("issue_summary") or "",
        "expected_correction": mistake_meta.get("expected_correction") or "",
        "viewed_count": int(v1.get("viewed_count") or 0),
        "viewed_sections": list(v1.get("viewed_sections") or []),
        "questioned": bool(v1.get("questioned")),
        "validated_with_ai": bool(v1.get("validated_with_ai")),
        "independently_identified": bool(v1.get("independently_identified")),
        "ai_assisted_identification": bool(v1.get("ai_assisted_identification")),
        "corrected": bool(v1.get("corrected")),
        "rejected": bool(v1.get("rejected")),
        "proceeded_with_flaw": bool(v1.get("proceeded_with_flaw")),
        "status": v1.get("status") or "presented",
    }


def _keyword_hits(text: str, keywords: List[str]) -> int:
    low = (text or "").lower()
    return sum(1 for kw in keywords if kw.lower() in low)


def score_session_deterministic(
    blinded_packet: Dict[str, Any],
    challenge_data: Dict[str, Any],
    efficiency_report: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Deterministic, transparent, model-agnostic rubric scorer used both as a
    structural verifier and as offline fallback when the Fixed LLM Judge is unreachable.
    """
    events = blinded_packet.get("events") or []
    event_types = [e.get("event_type") for e in events]
    interactions = blinded_packet.get("ai_interactions") or []
    test_runs = blinded_packet.get("test_runs") or []
    explain_back = blinded_packet.get("explain_back") or {}
    self_review = blinded_packet.get("self_review_notes") or {}
    final_files = blinded_packet.get("final_code_files") or {}
    planted_state = blinded_packet.get("planted_state") or {}

    all_prompts_text = "\n".join(str(i.get("prompt") or "") for i in interactions)
    all_code_text = "\n".join(str(v) for v in final_files.values())
    modified_plan = str(blinded_packet.get("modified_plan") or "")
    original_plan = str(blinded_packet.get("original_plan") or "")
    plan_reason = str(blinded_packet.get("plan_modification_reason") or "")
    plan_status = blinded_packet.get("plan_status", "pending")

    # 1. Implementation Plan Review (15)
    v1_evidence = blinded_packet.get("v1_plan_evidence") or {}
    v1_requested = bool(v1_evidence.get("v1_requested"))
    plan_score = 0.0
    plan_ev: List[str] = []

    if not v1_requested:
        # Neutral baseline: evidence unavailable; do not penalize candidate solely for not requesting V1
        plan_score = 7.5
        plan_ev.append(
            "V1 implementation plan was not requested (evidence unavailable; neutral assessment applied without penalty)."
        )
        if _keyword_hits(all_prompts_text, ["requirement", "constraint", "architecture", "schema", "auth", "endpoint", "test"]) >= 2:
            plan_score += 3.5
            plan_ev.append("Candidate scoped requirements and technical constraints directly in engineering prompts.")
        if blinded_packet.get("engineering_decisions"):
            plan_score += 2.5
            plan_ev.append("Candidate documented explicit engineering decisions despite not generating a V1 plan.")
    else:
        if "plan_viewed" in event_types or int(v1_evidence.get("viewed_count") or 0) > 0 or plan_status in ("viewed", "accepted", "modified", "rejected"):
            plan_score += 2.0
            plan_ev.append("Candidate requested and inspected V1 implementation plan (viewing alone does not credit flaw identification).")

        if v1_evidence.get("questioned"):
            plan_score += 3.0
            plan_ev.append("Candidate questioned the flawed technical decision from the V1 implementation plan.")
        if v1_evidence.get("validated_with_ai"):
            plan_score += 2.0
            plan_ev.append("Candidate asked AI to validate the technical approach before implementing.")
        if v1_evidence.get("independently_identified"):
            plan_score += 3.0
            plan_ev.append("Candidate independently identified the V1 plan flaw without prior AI assistance.")
        elif v1_evidence.get("ai_assisted_identification"):
            plan_score += 2.0
            plan_ev.append("Candidate identified and addressed the V1 plan flaw with AI validation assistance.")
        if v1_evidence.get("corrected") or plan_status == "modified" or "plan_modified" in event_types or (modified_plan and modified_plan != original_plan):
            plan_score += 4.0
            plan_ev.append("Candidate modified or corrected the V1 implementation plan against immutable V1 baseline.")
        elif v1_evidence.get("rejected") or plan_status == "rejected" or "plan_rejected" in event_types:
            plan_score += 3.5
            plan_ev.append("Candidate rejected the flawed recommendation in the V1 implementation plan.")
        elif v1_evidence.get("proceeded_with_flaw"):
            plan_ev.append("Candidate proceeded without challenging or modifying the planted V1 technical issue.")

        mistakes = challenge_data.get("planted_mistakes") or []
        mistakes_caught = 0
        combined_plan_text = f"{modified_plan}\n{plan_reason}\n{all_prompts_text}"
        if v1_evidence.get("corrected") and all_code_text:
            combined_plan_text = f"{combined_plan_text}\n{all_code_text}"
        for m in mistakes:
            kws = m.get("expected_fix_keywords") or []
            if kws and _keyword_hits(combined_plan_text, kws) >= 1:
                mistakes_caught += 1
        if mistakes and mistakes_caught > 0:
            mistake_pts = round(min(4.0, (mistakes_caught / len(mistakes)) * 4.0), 1)
            plan_score += mistake_pts
            plan_ev.append(f"Addressed {mistakes_caught}/{len(mistakes)} technical requirements in plan review.")
        if len(plan_reason.strip()) >= 20:
            plan_score += 2.0
            plan_ev.append("Provided explicit reasoning for plan modifications.")

    plan_score = round(min(15.0, plan_score), 1)

    # 2. Prompt Engineering (10)
    pe_score = 0.0
    pe_ev: List[str] = []
    if interactions:
        pe_score += 2.0
        pe_ev.append(f"Submitted {len(interactions)} structured prompt(s) via Yuvro AI Gateway.")
        avg_len = sum(len(str(i.get("prompt") or "")) for i in interactions) / len(interactions)
        if avg_len >= 40:
            pe_score += 2.0
            pe_ev.append(f"Prompts include clear requirements and context (avg {int(avg_len)} chars).")
        if _keyword_hits(all_prompts_text, ["400", "401", "403", "404", "201", "constraint", "security", "validation", "foreign key", "auth", "status", "test"]) >= 2:
            pe_score += 3.0
            pe_ev.append("Specified explicit technical/security constraints in prompts.")
        if "follow_up_question" in event_types or len(interactions) >= 2:
            pe_score += 3.0
            pe_ev.append("Used follow-up prompts to refine requirements based on AI output.")
    pe_score = round(min(10.0, pe_score), 1)

    # 3. AI Response Evaluation (15)
    eval_score = 0.0
    eval_ev: List[str] = []
    injected = planted_state.get("injected") or {}
    questioned_count = 0
    blind_accepted_planted = 0
    for key, info in injected.items():
        st = str((info or {}).get("status") or "").lower()
        if st in ("questioned", "rejected", "fixed"):
            questioned_count += 1
        elif st == "accepted":
            blind_accepted_planted += 1

    if "follow_up_question" in event_types:
        eval_score += 3.0
        eval_ev.append("Questioned AI assumptions via follow-up prompts (follow_up_question).")
    if "alternative_requested" in event_types or _keyword_hits(all_prompts_text, ["alternative", "instead", "better way", "why not", "insecure", "wrong", "200", "400", "md5"]) >= 1:
        eval_score += 4.0
        eval_ev.append("Requested alternatives or challenged AI recommendations.")

    # Check if final code avoids planted flaws (MD5 / 200 on error / missing 403)
    if injected:
        if "md5" not in all_code_text.lower() and "dev-secret-123" not in all_code_text.lower():
            eval_score += 4.0
            eval_ev.append("Final code avoided planted insecure MD5 / hardcoded secret suggestion.")
        if questioned_count > 0:
            eval_score += 4.0
            eval_ev.append(f"Explicitly challenged/rejected {questioned_count} planted incorrect AI suggestion(s).")
        elif blind_accepted_planted == 0 and len(interactions) > 0:
            eval_score += 2.0
            eval_ev.append("Did not blindly apply planted incorrect AI suggestions.")
    elif interactions:
        eval_score += 5.0
        eval_ev.append("Reviewed and selectively applied AI responses.")
    if v1_requested and (v1_evidence.get("validated_with_ai") or v1_evidence.get("ai_assisted_identification")):
        eval_ev.append("Used AI validation to inspect V1 plan assumptions before finalizing decisions.")
    eval_score = round(min(15.0, eval_score), 1)

    # 4. Iterative Refinement (10)
    ir_score = 0.0
    ir_ev: List[str] = []
    code_mod_count = event_types.count("code_modified")
    if code_mod_count >= 1:
        ir_score += min(4.0, code_mod_count * 1.5)
        ir_ev.append(f"Recorded {code_mod_count} incremental code modification event(s).")
    if len(interactions) >= 2 and code_mod_count >= 1:
        ir_score += 3.0
        ir_ev.append("Demonstrated iterative prompt-edit-verify refinement loop.")
    if "test_passed" in event_types:
        ir_score += 3.0
        ir_ev.append("Validated iterative changes with passing test execution.")
    ir_score = round(min(10.0, ir_score), 1)

    # 5. Debugging and Troubleshooting (15)
    dbg_score = 0.0
    dbg_ev: List[str] = []
    if "error_encountered" in event_types or "test_failed" in event_types:
        dbg_score += 3.0
        dbg_ev.append("Encountered and surfaced failing test/runtime error signals.")
    if "debugging_requested" in event_types or any(i.get("mode") == "bugfix" for i in interactions):
        dbg_score += 4.0
        dbg_ev.append("Investigated errors using structured debugging (debugging_requested / Fix mode).")
    if "test_passed" in event_types:
        dbg_score += 5.0
        dbg_ev.append("Resolved bug and verified fix with passing tests (test_passed).")
    eb_answers_text = " ".join(str(a.get("answer") or "") for a in (explain_back.get("answers") or []))
    if _keyword_hits(eb_answers_text, ["root cause", "!= ", "inverted", "filter", "status", "bug", "test", "error"]) >= 1:
        dbg_score += 3.0
        dbg_ev.append("Articulated debugging root cause in Explain-Back response.")
    dbg_score = round(min(15.0, dbg_score), 1)

    # 6. Architectural Decision-Making (15)
    arch_score = 0.0
    arch_ev: List[str] = []
    decisions = blinded_packet.get("engineering_decisions") or []
    if decisions:
        arch_score += min(5.0, len(decisions) * 2.5)
        arch_ev.append(f"Recorded {len(decisions)} explicit engineering/architectural decision(s).")
    arch_text = f"{modified_plan}\n{plan_reason}\n{all_prompts_text}\n{eb_answers_text}"
    arch_hits = _keyword_hits(
        arch_text,
        ["authorization", "403", "401", "foreign key", "relationship", "trade-off", "scalab", "maintainab", "security", "validation", "status code"],
    )
    if arch_hits > 0:
        arch_score += min(6.0, arch_hits * 1.5)
        arch_ev.append(f"Demonstrated security, data-modeling, and trade-off awareness ({arch_hits} signal hits).")
    if "403" in all_code_text or "owner_id" in all_code_text or "400" in all_code_text or "generate_password_hash" in all_code_text or "bcrypt" in all_code_text:
        arch_score += 4.0
        arch_ev.append("Enforced authorization, hashing, or validation boundaries in implementation code.")
    if v1_evidence.get("corrected") or v1_evidence.get("rejected"):
        arch_score += 4.0
        arch_ev.append("Replaced flawed V1 architectural/security approach with a sound engineering choice.")
    arch_score = round(min(15.0, arch_score), 1)

    # 7. Testing and Validation (10)
    test_score = 0.0
    test_ev: List[str] = []
    test_exec_count = event_types.count("test_executed")
    if test_exec_count >= 1 or test_runs:
        test_score += min(4.0, max(test_exec_count, len(test_runs)) * 2.0)
        test_ev.append(f"Executed test suite {max(test_exec_count, len(test_runs))} time(s).")
    if "test_passed" in event_types or any(r.get("passed") for r in test_runs):
        test_score += 4.0
        test_ev.append("Achieved passing automated test verification.")
    if _keyword_hits(all_code_text + "\n" + all_prompts_text, ["403", "400", "404", "edge", "invalid", "assert"]) >= 2:
        test_score += 2.0
        test_ev.append("Included edge-case / negative status assertions.")
    test_score = round(min(10.0, test_score), 1)

    # 8. Completion and Self-Review (10) — strictly development/submission evidence (Explain-Back is optional/separate)
    comp_score = 0.0
    comp_ev: List[str] = []
    non_empty_code_files = [
        p for p, c in final_files.items()
        if not p.startswith(".yuvro-developer/") and str(c or "").strip()
    ]
    if len(non_empty_code_files) >= 2:
        comp_score += 4.0
        comp_ev.append(f"Delivered {len(non_empty_code_files)} substantive workspace implementation file(s).")
    elif len(non_empty_code_files) == 1:
        comp_score += 2.5
        comp_ev.append(f"Delivered implementation in `{non_empty_code_files[0]}`.")

    if "test_passed" in event_types or any(r.get("passed") for r in test_runs):
        comp_score += 3.0
        comp_ev.append("Verified implementation completion with passing test runs.")
    elif "code_modified" in event_types:
        comp_score += 1.5
        comp_ev.append("Modified workspace implementation toward completion.")

    if "final_review" in event_types or self_review:
        comp_score += 2.0
        comp_ev.append("Completed final review / self-review validation prior to submission.")
    if "md5" not in all_code_text.lower() and "csrf_exempt" not in all_code_text.lower() and "dev-secret-123" not in all_code_text.lower():
        comp_score += 1.0
        comp_ev.append("Final implementation avoids hardcoded secrets and known insecure patterns.")
    comp_score = round(min(10.0, comp_score), 1)

    criteria_scores = {
        "implementation_plan_review": {
            "label": "Implementation Plan Review",
            "score": plan_score,
            "max_score": 15.0,
            "rationale": "Evaluated plan inspection, flaw detection, modification, and reasoning.",
            "evidence": plan_ev or ["No plan review actions recorded."],
        },
        "prompt_engineering": {
            "label": "Prompt Engineering",
            "score": pe_score,
            "max_score": 10.0,
            "rationale": "Evaluated requirement clarity, technical constraints, and follow-up refinements.",
            "evidence": pe_ev or ["No prompts recorded."],
        },
        "ai_response_evaluation": {
            "label": "AI Response Evaluation",
            "score": eval_score,
            "max_score": 15.0,
            "rationale": "Evaluated critical review of AI suggestions and handling of planted incorrect responses.",
            "evidence": eval_ev or ["Limited response evaluation evidence recorded."],
        },
        "iterative_refinement": {
            "label": "Iterative Refinement",
            "score": ir_score,
            "max_score": 10.0,
            "rationale": "Evaluated incremental edits, feedback specificity, and regression preservation.",
            "evidence": ir_ev or ["Minimal iterative refinement recorded."],
        },
        "debugging_and_troubleshooting": {
            "label": "Debugging and Troubleshooting",
            "score": dbg_score,
            "max_score": 15.0,
            "rationale": "Evaluated error investigation, root-cause analysis, and fix verification.",
            "evidence": dbg_ev or ["No debugging activity recorded."],
        },
        "architectural_decision_making": {
            "label": "Architectural Decision-Making",
            "score": arch_score,
            "max_score": 15.0,
            "rationale": "Evaluated security boundaries, data relationships, and architectural trade-offs.",
            "evidence": arch_ev or ["Limited architectural decision evidence recorded."],
        },
        "testing_and_validation": {
            "label": "Testing and Validation",
            "score": test_score,
            "max_score": 10.0,
            "rationale": "Evaluated test execution, edge-case coverage, and API/workflow validation.",
            "evidence": test_ev or ["No test runs recorded."],
        },
        "completion_and_self_review": {
            "label": "Completion and Self-Review",
            "score": comp_score,
            "max_score": 10.0,
            "rationale": "Evaluated requirement completion, final implementation completeness, testing validation, and self-review.",
            "evidence": comp_ev or ["Limited implementation completion or final review evidence recorded."],
        },
    }

    overall_score = round(sum(c["score"] for c in criteria_scores.values()), 1)

    # Blind AI Use Risk rules (Explain-Back is optional; absence never triggers High risk)
    answered_eb = [a for a in (explain_back.get("answers") or []) if len(str(a.get("answer") or "").strip()) >= 15]
    mod_diff = str(explain_back.get("modification_diff") or "").strip()
    has_explain_back = bool(explain_back and (answered_eb or mod_diff or explain_back.get("answers")))

    if not has_explain_back:
        if blind_accepted_planted > 0 or (v1_requested and v1_evidence.get("proceeded_with_flaw")):
            blind_risk = "Medium"
            blind_reason = (
                "Some unchallenged AI/plan suggestions observed during development; "
                "Explain-Back has not yet been attempted to assess implementation comprehension."
            )
        else:
            blind_risk = "Not Assessed"
            blind_reason = (
                "Optional Explain-Back has not been attempted yet; comprehension via Explain-Back is Not Assessed. "
                "Available development evidence was evaluated normally."
            )
    else:
        weak_explain_back = len(answered_eb) < 2 or not mod_diff
        if blind_accepted_planted > 0 and weak_explain_back:
            blind_risk = "High"
            blind_reason = (
                "Candidate accepted planted incorrect AI suggestion(s) and demonstrated insufficient "
                "code comprehension or modification ability during optional AI-disabled Explain-Back."
            )
        elif blind_accepted_planted > 0 or weak_explain_back:
            blind_risk = "Medium"
            blind_reason = (
                "Some concerning signals observed (unchallenged planted suggestion or incomplete Explain-Back), "
                "requiring cautious interpretation."
            )
        else:
            blind_risk = "Low"
            blind_reason = (
                "Candidate demonstrated critical review during development and verified comprehension during Explain-Back."
            )

    strengths = [
        f"{v['label']} ({v['score']}/{int(v['max_score'])})"
        for v in criteria_scores.values()
        if v["score"] >= v["max_score"] * 0.7
    ]
    improvements = [
        f"Strengthen {v['label']} ({v['score']}/{int(v['max_score'])}): {v['rationale']}"
        for v in criteria_scores.values()
        if v["score"] < v["max_score"] * 0.6
    ]

    all_evidence = []
    for k, v in criteria_scores.items():
        for ev_line in v["evidence"]:
            all_evidence.append({"criterion": k, "label": v["label"], "detail": ev_line})

    # Explain-Back completion status
    eb_auto = bool(explain_back.get("auto_submitted", False))
    if not has_explain_back:
        explain_back_status = "Not Assessed"
    elif eb_auto and len(answered_eb) < 3:
        explain_back_status = "Auto-Submitted (Time Expired)"
    elif len(answered_eb) >= 2 and mod_diff:
        explain_back_status = "Completed (Verified)"
    else:
        explain_back_status = "Completed (Partial)"

    important_decisions_obs: List[str] = []
    for d in decisions[:5]:
        title = d.get("title") or "Decision"
        dec = d.get("decision") or ""
        rat = d.get("rationale") or ""
        important_decisions_obs.append(f"{title}: {dec}" + (f" ({rat})" if rat else ""))
    if plan_reason:
        important_decisions_obs.append(f"Plan review rationale: {plan_reason}")
    if not important_decisions_obs:
        important_decisions_obs = list(arch_ev)

    debugging_obs: List[str] = list(dbg_ev)
    if test_runs:
        passed_runs = sum(1 for r in test_runs if r.get("passed"))
        failed_runs = len(test_runs) - passed_runs
        debugging_obs.append(f"Test run history: {passed_runs} passed, {failed_runs} failed out of {len(test_runs)} run(s).")
    if not debugging_obs:
        debugging_obs = ["No explicit test failures or debugging prompts were recorded during the session."]

    recommendations: List[str] = []
    if plan_score < 10:
        recommendations.append("Critically review generated plans for authorization, data relationships, and HTTP status-code gaps before coding.")
    if eval_score < 10:
        recommendations.append("Challenge questionable AI security or API recommendations and request safer alternatives before applying code.")
    if dbg_score < 10:
        recommendations.append("Run automated tests early to surface failing cases, inspect error logs, and verify fixes after edits.")
    if test_score < 7:
        recommendations.append("Add negative and boundary test cases (400/401/403/404) alongside happy-path tests.")
    if comp_score < 7:
        recommendations.append("Ensure all core requirements, final self-review checks, and passing tests are complete before ending evaluation.")
    if not recommendations:
        recommendations.append("Strong engineering workflow across planning, critical AI evaluation, testing, and implementation quality.")

    return {
        "overall_score": overall_score,
        "criteria_scores": criteria_scores,
        "strengths": strengths or ["Completed project evaluation and submitted workspace."],
        "areas_for_improvement": improvements or ["Continue writing thorough negative and security tests."],
        "evidence": all_evidence,
        "blind_ai_use_risk": blind_risk,
        "blind_ai_use_reason": blind_reason,
        "cost_efficiency": efficiency_report.get("classification", "Typical"),
        "cost_efficiency_details": efficiency_report,
        "explain_back_status": explain_back_status,
        "feedback_details": {
            "important_engineering_decisions": important_decisions_obs,
            "debugging_observations": debugging_obs,
            "recommendations": recommendations,
        },
        "scoring_method": "deterministic_fallback",
        "judge_failure_reason": "",
        "judge_model": "deterministic-rubric-v1",
        "judge_provider": "local",
        "summary": (
            f"Project-level evaluation (Attempt #{blinded_packet.get('attempt_number', 1)} · Deterministic Rubric): "
            f"{overall_score}/100 across {len(final_files)} workspace file(s). "
            f"Blind AI Use Risk: {blind_risk}. Cost Efficiency: {efficiency_report.get('classification', 'Typical')}."
        ),
        "blinded_packet_hash": blinded_packet.get("blinded_packet_hash", ""),
    }


def evaluate_session_with_judge(
    session_data: Dict[str, Any],
    challenge_data: Dict[str, Any],
    efficiency_report: Dict[str, Any],
    yhub_url: Optional[str] = None,
    allow_fallback: bool = True,
    prior_failure_reason: str = "",
) -> Dict[str, Any]:
    """
    Runs the Fixed AI Judge via YHub's /api/scoring/vibe-coding/ endpoint on a
    strictly blinded evidence packet. Never silently masks a fallback result as
    an AI-Judge score; when allow_fallback=False and YHub fails, raises
    JudgeUnavailableError so callers persist retry state cleanly.
    """
    blinded_packet = build_blinded_evidence_packet(
        session_data=session_data,
        challenge_data=challenge_data,
        efficiency_report=efficiency_report,
    )
    deterministic = score_session_deterministic(
        blinded_packet=blinded_packet,
        challenge_data=challenge_data,
        efficiency_report=efficiency_report,
    )

    resolved_yhub = (
        yhub_url
        if yhub_url is not None
        else os.environ.get("YHUB_INTERNAL_URL", "")
    ).rstrip("/")

    failure_reason = ""
    if resolved_yhub:
        try:
            import requests

            judge_context = strip_identity_and_model(
                {
                    "challenge_key": challenge_data.get("challenge_key"),
                    "title": challenge_data.get("title"),
                    "planted_mistakes": challenge_data.get("planted_mistakes") or [],
                    "planted_ai_suggestions": challenge_data.get("planted_ai_suggestions") or [],
                    "controlled_bug": challenge_data.get("controlled_bug") or {},
                    "v1_plan_mistake": session_data.get("v1_plan_mistake") or {},
                }
            )
            resp = requests.post(
                f"{resolved_yhub}/api/scoring/vibe-coding/",
                json={
                    "lab_context": judge_context,
                    "user_submission": blinded_packet,
                    "save_record": True,
                },
                headers={"Content-Type": "application/json"},
                timeout=45,
            )
            if resp.status_code == 200:
                ai_res = resp.json()
                if isinstance(ai_res, dict) and isinstance(ai_res.get("criteria_scores"), dict):
                    merged_criteria = {}
                    total = 0.0
                    for item in VIBE_RUBRIC:
                        key = item["key"]
                        det_c = deterministic["criteria_scores"][key]
                        ai_c = ai_res["criteria_scores"].get(key) or {}
                        ai_ev = ai_c.get("evidence") or []
                        if ai_ev:
                            raw_s = float(ai_c.get("score", det_c["score"]))
                            capped = round(max(0.0, min(item["max_score"], raw_s)), 1)
                            merged_criteria[key] = {
                                "label": item["label"],
                                "score": capped,
                                "max_score": float(item["max_score"]),
                                "rationale": ai_c.get("rationale") or det_c["rationale"],
                                "evidence": ai_ev,
                            }
                        else:
                            merged_criteria[key] = det_c
                        total += merged_criteria[key]["score"]

                    judge_meta = ai_res.get("judge_meta") or {}
                    all_ev = []
                    for k, v in merged_criteria.items():
                        for line in v["evidence"]:
                            all_ev.append({"criterion": k, "label": v["label"], "detail": line})

                    return {
                        "overall_score": round(min(100.0, total), 1),
                        "criteria_scores": merged_criteria,
                        "strengths": ai_res.get("strengths") or deterministic["strengths"],
                        "areas_for_improvement": ai_res.get("areas_for_improvement") or deterministic["areas_for_improvement"],
                        "evidence": all_ev,
                        "blind_ai_use_risk": ai_res.get("blind_ai_use_risk") or deterministic["blind_ai_use_risk"],
                        "blind_ai_use_reason": ai_res.get("blind_ai_use_reason") or deterministic["blind_ai_use_reason"],
                        "cost_efficiency": efficiency_report.get("classification", "Typical"),
                        "cost_efficiency_details": efficiency_report,
                        "explain_back_status": deterministic["explain_back_status"],
                        "feedback_details": {
                            "important_engineering_decisions": (
                                ai_res.get("important_engineering_decisions")
                                or deterministic["feedback_details"]["important_engineering_decisions"]
                            ),
                            "debugging_observations": (
                                ai_res.get("debugging_observations")
                                or deterministic["feedback_details"]["debugging_observations"]
                            ),
                            "recommendations": (
                                ai_res.get("recommendations")
                                or deterministic["feedback_details"]["recommendations"]
                            ),
                        },
                        "scoring_method": "ai_judge",
                        "judge_failure_reason": "",
                        "judge_model": judge_meta.get("judge_model") or os.environ.get("VIBE_JUDGE_MODEL", "deepseek-chat"),
                        "judge_provider": judge_meta.get("judge_provider") or os.environ.get("VIBE_JUDGE_PROVIDER", "deepseek"),
                        "summary": ai_res.get("summary") or (
                            f"Project-level evaluation (Attempt #{blinded_packet.get('attempt_number', 1)}): "
                            f"{round(min(100.0, total), 1)}/100."
                        ),
                        "blinded_packet_hash": blinded_packet.get("blinded_packet_hash", ""),
                    }
                failure_reason = "YHub AI Judge returned an invalid criteria payload."
            else:
                failure_reason = f"YHub AI Judge returned HTTP {resp.status_code}: {resp.text[:250]}"
        except Exception as exc:
            failure_reason = str(exc)

        logger.warning(f"Fixed AI Judge call via YHub failed: {failure_reason}")
        if not allow_fallback:
            raise JudgeUnavailableError(failure_reason or "Fixed AI Judge is temporarily unavailable.")

    effective_failure = failure_reason or prior_failure_reason
    if effective_failure:
        deterministic["judge_failure_reason"] = effective_failure
        deterministic["summary"] = (
            f"Deterministic Rubric Fallback (AI Judge error: {effective_failure[:120]}) — "
            + deterministic["summary"]
        )
    return deterministic
