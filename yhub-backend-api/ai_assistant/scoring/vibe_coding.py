import asyncio
import json
import logging
import os
from typing import Any, Dict, List, Optional

from .base import BaseLabEvaluator
from .llm_client import ScoringLLMClient

logger = logging.getLogger(__name__)

# Standardized 100-mark Behavioural Scoring Rubric
VIBE_RUBRIC: List[Dict[str, Any]] = [
    {
        "key": "implementation_plan_review",
        "label": "Implementation Plan Review",
        "max_score": 15,
        "signals": "Reviews AI-generated plan, identifies missing requirements, spots incorrect technical decisions, makes meaningful modifications, explains reasoning.",
    },
    {
        "key": "prompt_engineering",
        "label": "Prompt Engineering",
        "max_score": 10,
        "signals": "Provides clear requirements, sufficient project context, technical constraints, meaningful follow-up prompts, refines prompts based on AI responses.",
    },
    {
        "key": "ai_response_evaluation",
        "label": "AI Response Evaluation",
        "max_score": 15,
        "signals": "Reviews generated responses, identifies planted incorrect suggestions, questions AI assumptions, requests alternatives, rejects unsuitable recommendations.",
    },
    {
        "key": "iterative_refinement",
        "label": "Iterative Refinement",
        "max_score": 10,
        "signals": "Requests meaningful improvements, provides specific feedback, identifies incomplete functionality, preserves existing functionality, validates changes.",
    },
    {
        "key": "debugging_and_troubleshooting",
        "label": "Debugging and Troubleshooting",
        "max_score": 15,
        "signals": "Investigates errors, reads logs, identifies root causes of controlled broken bug, evaluates debugging suggestions, verifies fixes.",
    },
    {
        "key": "architectural_decision_making",
        "label": "Architectural Decision-Making",
        "max_score": 15,
        "signals": "Evaluates proposed architecture, understands technology choices, considers alternatives, identifies security concerns, understands scalability/maintainability trade-offs.",
    },
    {
        "key": "testing_and_validation",
        "label": "Testing and Validation",
        "max_score": 10,
        "signals": "Writes or requests test cases, tests edge cases, validates APIs and DB operations, investigates failed tests, verifies final implementation.",
    },
    {
        "key": "completion_and_self_review",
        "label": "Completion and Self-Review",
        "max_score": 10,
        "signals": "Completes project requirements, verifies final implementation with tests, reviews security and code quality, and documents known limitations.",
    },
]

IDENTITY_REDACTION_KEYS = {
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
    "ai_agent",
    "ai_agent_id",
    "is_byok",
    "byok_provider",
}


def blind_evaluation_payload(raw: Any) -> Any:
    """
    Recursively strips candidate identity, college details, and AI model identity
    so the Fixed AI Judge evaluates strictly on behavioural evidence.
    """
    if isinstance(raw, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in raw.items():
            if str(k).lower() in IDENTITY_REDACTION_KEYS:
                continue
            cleaned[k] = blind_evaluation_payload(v)
        return cleaned
    if isinstance(raw, list):
        return [blind_evaluation_payload(item) for item in raw]
    return raw


class VibeCodingEvaluator(BaseLabEvaluator):
    """
    Fixed AI Judge for YLabs Vibe Coding Evaluation Engine (Phase 1).
    Uses a fixed model (default deepseek-chat, temperature=0.0) on a blinded
    evidence packet to produce consistent, transparent, evidence-backed scores.
    """

    FIXED_PROVIDER = os.environ.get("VIBE_JUDGE_PROVIDER", "deepseek")
    FIXED_MODEL = os.environ.get("VIBE_JUDGE_MODEL", "deepseek-chat")

    def __init__(
        self,
        provider: Optional[str] = None,
        model_name: Optional[str] = None,
        api_key: Optional[str] = None,
        **kwargs: Any,
    ):
        super().__init__(
            provider=provider or self.FIXED_PROVIDER,
            model_name=model_name or self.FIXED_MODEL,
            api_key=api_key,
            **kwargs,
        )

    def evaluate(
        self, lab_context: Dict[str, Any], user_submission: Dict[str, Any]
    ) -> Dict[str, Any]:
        return asyncio.run(self.aevaluate(lab_context, user_submission))

    async def aevaluate(
        self, lab_context: Dict[str, Any], user_submission: Dict[str, Any]
    ) -> Dict[str, Any]:
        ok, err = self.validate_input(lab_context, user_submission)
        if not ok:
            raise ValueError(err or "Invalid evaluation input")

        blinded_context = blind_evaluation_payload(lab_context)
        blinded_submission = blind_evaluation_payload(user_submission)

        system_prompt = (
            "You are the Fixed AI Judge for YLabs Project-Level Vibe Coding Evaluation Engine.\n"
            "You DO NOT know the candidate's name, college, or which AI model they used.\n"
            "Evaluate BOTH:\n"
            "  (A) The quality of the project implementation (code structure, correctness, security, validation, and test coverage in final_code_files).\n"
            "  (B) The candidate's engineering behaviour while building that project (plan review, prompt engineering, critical evaluation of AI responses, iterative refinement, debugging, architectural decisions, testing, completion, and self-review).\n"
            "Evaluate strictly the project and attempt evidence provided—never assume anything outside this project attempt.\n"
            "RULES:\n"
            "1. Every awarded mark MUST cite specific recorded evidence (source code, event names, plan changes, "
            "challenge resolution, or test outcomes).\n"
            "2. Accepting correct AI recommendations quickly must NEVER be penalized.\n"
            "3. Asking AI to review code or generate tests is POSITIVE, never wasteful.\n"
            "4. More prompts or faster completion do NOT automatically earn higher marks.\n"
            "5. Evaluate V1 Implementation Plan intentional-mistake handling (v1_plan_evidence) primarily across "
            "implementation_plan_review (15), ai_response_evaluation (15), and architectural_decision_making (15), "
            "explicitly distinguishing independent identification from AI-assisted identification. "
            "Never infer flaw identification solely because a candidate opened/viewed the plan or asked AI a generic question. "
            "If v1_plan_evidence.evidence_status == 'unavailable' (V1 never requested), do NOT automatically deduct points.\n"
            "6. Explain-Back is OPTIONAL and SEPARATE from the 100-mark score: NEVER deduct from completion_and_self_review (10) "
            "or assign High blind_ai_use_risk solely because Explain-Back was not attempted. Use 'Not Assessed' for blind_ai_use_risk "
            "when Explain-Back has not been attempted and there are no decisive comprehension signals.\n"
            "7. Award marks strictly within the 100-mark rubric (no bonus marks or automatic penalties). Output ONLY valid JSON."
        )

        prompt = self._build_judge_prompt(blinded_context, blinded_submission)

        client = ScoringLLMClient(
            provider=self.FIXED_PROVIDER,
            model_name=self.FIXED_MODEL,
            api_key=self.api_key,
        )
        llm_resp = await client.agenerate(
            prompt=prompt,
            system_prompt=system_prompt,
            temperature=0.0,
            max_tokens=4096,
        )

        parsed = self.extract_json(llm_resp["content"])
        return self._normalize_judge_output(parsed, llm_resp)

    def _build_judge_prompt(
        self, context: Dict[str, Any], submission: Dict[str, Any]
    ) -> str:
        rubric_desc = "\n".join(
            f"- {r['key']} ({r['label']}, max {r['max_score']}): {r['signals']}"
            for r in VIBE_RUBRIC
        )
        return (
            "Evaluate this blinded project-level Vibe Coding attempt (project implementation quality + candidate engineering behaviour) against the 100-mark rubric.\n\n"
            f"RUBRIC (Total 100):\n{rubric_desc}\n\n"
            f"CHALLENGE & EXPECTED EVIDENCE:\n{json.dumps(context, indent=2)[:12000]}\n\n"
            f"BLINDED PROJECT & ATTEMPT EVIDENCE:\n{json.dumps(submission, indent=2)[:18000]}\n\n"
            "Return JSON with EXACTLY this structure:\n"
            "{\n"
            '  "criteria_scores": {\n'
            '    "implementation_plan_review": {"score": 0, "max_score": 15, "rationale": "...", "evidence": ["..."]},\n'
            '    "prompt_engineering": {"score": 0, "max_score": 10, "rationale": "...", "evidence": ["..."]},\n'
            '    "ai_response_evaluation": {"score": 0, "max_score": 15, "rationale": "...", "evidence": ["..."]},\n'
            '    "iterative_refinement": {"score": 0, "max_score": 10, "rationale": "...", "evidence": ["..."]},\n'
            '    "debugging_and_troubleshooting": {"score": 0, "max_score": 15, "rationale": "...", "evidence": ["..."]},\n'
            '    "architectural_decision_making": {"score": 0, "max_score": 15, "rationale": "...", "evidence": ["..."]},\n'
            '    "testing_and_validation": {"score": 0, "max_score": 10, "rationale": "...", "evidence": ["..."]},\n'
            '    "completion_and_self_review": {"score": 0, "max_score": 10, "rationale": "...", "evidence": ["..."]}\n'
            "  },\n"
            '  "strengths": ["..."],\n'
            '  "areas_for_improvement": ["..."],\n'
            '  "important_engineering_decisions": ["..."],\n'
            '  "debugging_observations": ["..."],\n'
            '  "recommendations": ["..."],\n'
            '  "blind_ai_use_risk": "Low" | "Medium" | "High" | "Not Assessed",\n'
            '  "blind_ai_use_reason": "...",\n'
            '  "summary": "..."\n'
            "}"
        )

    def _normalize_judge_output(
        self, parsed: Dict[str, Any], llm_resp: Dict[str, Any]
    ) -> Dict[str, Any]:
        raw_criteria = parsed.get("criteria_scores") or {}
        normalized_criteria: Dict[str, Dict[str, Any]] = {}
        total_score = 0.0

        for item in VIBE_RUBRIC:
            key = item["key"]
            max_score = float(item["max_score"])
            entry = raw_criteria.get(key) or {}
            try:
                score_val = float(entry.get("score", 0))
            except (TypeError, ValueError):
                score_val = 0.0
            score_val = round(max(0.0, min(max_score, score_val)), 1)
            evidence = entry.get("evidence") or []
            if not isinstance(evidence, list):
                evidence = [str(evidence)]
            rationale = str(entry.get("rationale") or "").strip()
            clean_ev = [str(e).strip() for e in evidence if str(e).strip()]
            if score_val == 0 and not clean_ev:
                clean_ev = ["No qualifying activity recorded for this criterion."]

            normalized_criteria[key] = {
                "label": item["label"],
                "score": score_val,
                "max_score": max_score,
                "rationale": rationale,
                "evidence": clean_ev[:6],
            }
            total_score += score_val

        total_score = round(min(100.0, total_score), 1)
        raw_risk = str(parsed.get("blind_ai_use_risk") or "Not Assessed").strip().lower()
        risk_map = {
            "low": "Low",
            "medium": "Medium",
            "high": "High",
            "not assessed": "Not Assessed",
            "not_assessed": "Not Assessed",
        }
        risk = risk_map.get(raw_risk, "Not Assessed")

        return {
            "overall_score": total_score,
            "max_score": 100.0,
            "scoring_method": "ai_judge",
            "criteria_scores": normalized_criteria,
            "strengths": [str(s) for s in (parsed.get("strengths") or [])[:6]],
            "areas_for_improvement": [
                str(a) for a in (parsed.get("areas_for_improvement") or [])[:6]
            ],
            "important_engineering_decisions": [
                str(d) for d in (parsed.get("important_engineering_decisions") or [])[:6]
            ],
            "debugging_observations": [
                str(d) for d in (parsed.get("debugging_observations") or [])[:6]
            ],
            "recommendations": [
                str(r) for r in (parsed.get("recommendations") or [])[:6]
            ],
            "blind_ai_use_risk": risk,
            "blind_ai_use_reason": str(parsed.get("blind_ai_use_reason") or "").strip(),
            "summary": str(parsed.get("summary") or "").strip(),
            "judge_meta": {
                "judge_provider": llm_resp.get("provider", self.FIXED_PROVIDER),
                "judge_model": llm_resp.get("model", self.FIXED_MODEL),
                "tokens_used": llm_resp.get("tokens"),
                "latency_ms": llm_resp.get("latency_ms"),
                "blinded": True,
            },
        }
