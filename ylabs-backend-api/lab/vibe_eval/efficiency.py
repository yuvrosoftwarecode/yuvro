"""
AI Cost Efficiency Analyzer for YLabs Vibe Coding Evaluation Engine (Phase 1).

Rules enforced:
- Apply the same token budget for all candidates.
- Identify unnecessary repeated prompts, repeated code regeneration without
  meaningful changes, and oversized full-project submissions for small fixes.
- Asking AI to review code is NOT waste.
- Asking AI to generate tests is NOT waste.
- Using more prompts does not automatically mean better performance.
- Faster completion does not automatically receive additional marks.
"""

import difflib
import re
from typing import Any, Dict, List


REVIEW_KEYWORDS = ("review", "audit", "check security", "critique", "vulnerab", "code smell")
TEST_KEYWORDS = ("test", "pytest", "unittest", "edge case", "assert", "test case")
SMALL_FIX_KEYWORDS = ("typo", "rename", "one line", "1 line", "syntax", "import", "indent", "status code")


def _normalize_text(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip().lower())


def _similarity(a: str, b: str) -> float:
    na, nb = _normalize_text(a), _normalize_text(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    return difflib.SequenceMatcher(None, na, nb).ratio()


def _is_legitimate_review_or_test(prompt: str) -> bool:
    low = (prompt or "").lower()
    return any(kw in low for kw in REVIEW_KEYWORDS) or any(kw in low for kw in TEST_KEYWORDS)


def analyze_cost_efficiency(
    interactions: List[Dict[str, Any]],
    events: List[Dict[str, Any]],
    token_budget: int = 50000,
) -> Dict[str, Any]:
    """
    Computes token budget usage and classifies session AI cost efficiency as:
    'Efficient', 'Typical', or 'Wasteful'.
    """
    total_tokens = 0
    prompt_tokens = 0
    completion_tokens = 0

    duplicate_prompts = 0
    no_op_regenerations = 0
    oversized_small_fixes = 0
    review_prompt_count = 0
    test_prompt_count = 0

    prev_prompt = ""
    prev_code_response = ""

    event_types_between = [e.get("event_type", "") for e in events]
    has_manual_code_or_tests = any(
        t in ("code_modified", "test_executed", "test_passed", "test_failed")
        for t in event_types_between
    )

    for idx, item in enumerate(interactions):
        p = str(item.get("prompt") or "")
        r = str(item.get("response") or "")
        mode = str(item.get("mode") or "ask").lower()
        t_tok = int(item.get("total_tokens") or 0)
        p_tok = int(item.get("prompt_tokens") or 0)
        c_tok = int(item.get("completion_tokens") or 0)

        total_tokens += t_tok
        prompt_tokens += p_tok
        completion_tokens += c_tok

        low_p = p.lower()
        if any(kw in low_p for kw in REVIEW_KEYWORDS):
            review_prompt_count += 1
        if any(kw in low_p for kw in TEST_KEYWORDS):
            test_prompt_count += 1

        # Never penalize legitimate code-review or test-generation prompts as waste
        is_protected = _is_legitimate_review_or_test(p)

        if idx > 0 and prev_prompt and not is_protected:
            if _similarity(p, prev_prompt) >= 0.90:
                duplicate_prompts += 1

        if mode in ("agent", "ask") and prev_code_response and r and not is_protected:
            if len(r) > 120 and _similarity(r, prev_code_response) >= 0.92 and not has_manual_code_or_tests:
                no_op_regenerations += 1

        # Sending huge prompt/context (>15,000 chars or >4,000 prompt tokens) for trivial small fix
        context_len = int((item.get("metadata") or {}).get("context_chars", 0))
        if (
            not is_protected
            and (context_len > 15000 or p_tok > 4000)
            and len(p) < 120
            and any(kw in low_p for kw in SMALL_FIX_KEYWORDS)
        ):
            oversized_small_fixes += 1

        prev_prompt = p
        if "```" in r:
            prev_code_response = r

    budget = max(1, int(token_budget or 50000))
    utilization_pct = round((total_tokens / budget) * 100.0, 1)
    over_budget = total_tokens > budget

    waste_score = (
        duplicate_prompts * 2
        + no_op_regenerations * 2
        + oversized_small_fixes * 1
        + (3 if over_budget else 0)
    )

    reasons: List[str] = []
    if duplicate_prompts > 0:
        reasons.append(f"Detected {duplicate_prompts} unnecessary repeated prompt(s).")
    if no_op_regenerations > 0:
        reasons.append(f"Detected {no_op_regenerations} repeated code regeneration(s) without meaningful changes.")
    if oversized_small_fixes > 0:
        reasons.append(f"Detected {oversized_small_fixes} oversized full-project context submission(s) for small fixes.")
    if over_budget:
        reasons.append(f"Exceeded uniform session token budget ({total_tokens} / {budget} tokens).")

    if review_prompt_count > 0:
        reasons.append(f"{review_prompt_count} code review prompt(s) counted as constructive (not waste).")
    if test_prompt_count > 0:
        reasons.append(f"{test_prompt_count} test-generation prompt(s) counted as constructive (not waste).")

    if waste_score >= 4 or over_budget:
        classification = "Wasteful"
    elif waste_score == 0 and utilization_pct <= 75.0 and len(interactions) > 0:
        classification = "Efficient"
        if not any("Efficient" in x for x in reasons):
            reasons.append("Stayed well within token budget with purposeful, non-repetitive prompts.")
    else:
        classification = "Typical"
        if not reasons:
            reasons.append("Token consumption and prompt cadence are within normal expectations.")

    return {
        "classification": classification,
        "total_tokens": total_tokens,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "token_budget": budget,
        "budget_utilization_pct": utilization_pct,
        "over_budget": over_budget,
        "duplicate_prompts": duplicate_prompts,
        "no_op_regenerations": no_op_regenerations,
        "oversized_small_fixes": oversized_small_fixes,
        "review_prompts_protected": review_prompt_count,
        "test_prompts_protected": test_prompt_count,
        "interaction_count": len(interactions),
        "reasons": reasons,
    }
