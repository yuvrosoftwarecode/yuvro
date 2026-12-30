"""
AI-Powered Insights Service for YLabs Contests.
Calls YHub quick-chat AI endpoint when available, or returns a clean fallback dict.
"""
import json
import os
from typing import Any, Dict

import requests
from django.conf import settings


def _call_yhub_ai(system_prompt: str, user_prompt: str, max_tokens: int = 1500) -> Dict[str, Any]:
    yhub_base = (
        getattr(settings, "YHUB_API_URL", None)
        or os.environ.get("YHUB_API_URL")
        or ""
    ).rstrip("/")
    internal_secret = getattr(settings, "INTERNAL_SERVICE_SECRET", None) or os.environ.get(
        "INTERNAL_SERVICE_SECRET", ""
    )

    if not yhub_base:
        return {
            "error": "AI insights are not configured for this environment.",
            "ai_generated": False,
        }

    try:
        headers = {"Content-Type": "application/json"}
        if internal_secret:
            headers["X-Internal-Secret"] = internal_secret

        resp = requests.post(
            f"{yhub_base}/ai/quick-chat/",
            json={
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "temperature": 0.7,
                "max_tokens": max_tokens,
            },
            headers=headers,
            timeout=15,
        )
        if resp.status_code != 200:
            return {
                "error": "AI insights are temporarily unavailable. Please try again later.",
                "ai_generated": False,
            }
        data = resp.json()
        raw = str(data.get("content") or data.get("response") or "").strip()
        if "```json" in raw:
            raw = raw.split("```json", 1)[1].split("```", 1)[0].strip()
        elif "```" in raw:
            raw = raw.split("```", 1)[1].split("```", 1)[0].strip()
        parsed = json.loads(raw)
        parsed["ai_generated"] = True
        return parsed
    except Exception:
        return {
            "error": "AI insights are temporarily unavailable. Please try again later.",
            "ai_generated": False,
        }


def generate_student_insights_sync(
    student_analytics: Dict[str, Any], contest_title: str
) -> Dict[str, Any]:
    perf = student_analytics.get("performance_overview", {})
    difficulty = student_analytics.get("difficulty_analysis", {})
    time_info = student_analytics.get("time_analysis", {})
    prompt = (
        f'Analyze this student performance in "{contest_title}": '
        f"Score {perf.get('score')}/{perf.get('max_score')} ({perf.get('percentage')}%), "
        f"Rank #{perf.get('rank')} of {perf.get('total_participants')}, "
        f"Difficulty={json.dumps(difficulty)}, Time={json.dumps(time_info)}. "
        "Return JSON with keys: why_this_result, strengths, weaknesses, what_to_improve, "
        "how_to_improve_timing, integrity_feedback, recommendations, learning_path, "
        "motivational_message, comparison_insight."
    )
    return _call_yhub_ai(
        "You are an educational AI assistant analyzing technical contest performance.",
        prompt,
        max_tokens=1500,
    )


def generate_college_insights_sync(
    college_analytics: Dict[str, Any], contest_title: str
) -> Dict[str, Any]:
    overview = college_analytics.get("college_overview", {})
    depts = college_analytics.get("department_breakdown", [])
    prompt = (
        f'Analyze institutional performance for "{overview.get("college_name")}" in "{contest_title}": '
        f"Overview={json.dumps(overview)}, Departments={json.dumps(depts[:10])}. "
        "Return JSON with keys: strengths, weaknesses, recommendations, learning_path, "
        "motivational_message, comparison_insight."
    )
    return _call_yhub_ai(
        "You are an educational data analyst providing institutional contest insights.",
        prompt,
        max_tokens=1500,
    )


def generate_contest_insights_sync(
    contest_data: Dict[str, Any], contest_title: str
) -> Dict[str, Any]:
    summary = contest_data.get("summary", {})
    prompt = (
        f'Analyze overall contest "{contest_title}" report: '
        f"Summary={json.dumps(summary, default=str)}, "
        f"TopPerformers={len(contest_data.get('top_performers', []))}, "
        f"Colleges={len(contest_data.get('college_breakdown', []))}. "
        "Return JSON with keys: quality_assessment, strengths, areas_for_improvement, "
        "question_recommendations, future_suggestions, participation_insights."
    )
    return _call_yhub_ai(
        "You are a contest organizer analyst providing post-contest insights.",
        prompt,
        max_tokens=1800,
    )
