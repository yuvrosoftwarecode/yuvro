"""Project discussion budget: structured, per-project tracking of substantive project questions.

Stored in InterviewState.project_discussion (plain JSON, persisted with the session and shown to Alex in
INTERVIEW_STATE, so he plans within the budget before writing a question). Pure functions, no AI calls.

Per project:   target 3 substantive questions, maximum 4 (the 4th only as the one clarification).
Dimensions:    ownership (what it does / problem / own contribution), technical_depth (one relevant
               technical area), engineering_judgment (one of challenge / trade-off / debugging / result),
               clarification (at most one: unclear answer, claim to verify, contribution not explained).
Section:       at most MAX_PROJECTS projects and MAX_SECTION_QUESTIONS project questions per interview.
No minimum: Alex may move on early (evidence_sufficient). Question counts never feed into any score.
"""
from __future__ import annotations

import re
from difflib import SequenceMatcher

TARGET_QUESTIONS = 3
MAX_QUESTIONS = 4
MAX_PROJECTS = 2
MAX_SECTION_QUESTIONS = 6
DIMENSIONS = ("ownership", "technical_depth", "engineering_judgment", "clarification")
_ALIASES = {
    "understanding": "ownership", "project_understanding": "ownership", "contribution": "ownership",
    "depth": "technical_depth", "technical": "technical_depth", "implementation": "technical_depth",
    "design": "technical_depth", "judgment": "engineering_judgment", "judgement": "engineering_judgment",
    "engineering_judgement": "engineering_judgment", "challenge": "engineering_judgment",
    "trade_off": "engineering_judgment", "result": "engineering_judgment", "clarify": "clarification",
}
_STOP = {"the", "a", "an", "my", "your", "our", "project", "app", "application", "system", "its", "their"}


def dimension(value) -> str:
    """'' when the question is not about a candidate project."""
    raw = re.sub(r"[\s-]+", "_", str(value or "").strip().lower())
    raw = _ALIASES.get(raw, raw)
    return raw if raw in DIMENSIONS else ""


def _tokens(name: str) -> set[str]:
    return {t for t in re.findall(r"[a-z0-9]+", (name or "").lower()) if t not in _STOP}


def _key(name: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", (name or "").lower()))[:80]


def resolve(pd: dict, name: str) -> str:
    """Stable project key: an existing project when the name matches it (different wording of the same
    project counts against the same budget); the current project when no name is given."""
    projects = pd.get("projects") or {}
    key = _key(name)
    if not key:
        return pd.get("current") or ""
    if key in projects:
        return key
    new = _tokens(name)
    best, score = "", 0.0
    for existing, info in projects.items():
        old = _tokens(info.get("name") or existing)
        overlap = len(new & old) / max(1, min(len(new), len(old))) if new and old else 0.0
        ratio = SequenceMatcher(None, key, existing).ratio()
        s = max(overlap, ratio)
        if s > score:
            best, score = existing, s
    if score >= 0.6:
        return best
    # "the project", "it": only stopwords -> the project being discussed
    return pd.get("current") or key if not new else key


def _section_count(pd: dict) -> int:
    return sum(int(p.get("questions_asked", 0)) for p in (pd.get("projects") or {}).values())


def check(pd: dict, name: str, dim: str) -> tuple[bool, str]:
    """May Alex ask this project question now? (allowed, reason). Called BEFORE the line is spoken."""
    dim = dimension(dim)
    if not dim:
        return True, "not a project question"
    pd = pd or {}
    key = resolve(pd, name)
    projects = pd.get("projects") or {}
    info = projects.get(key)
    if info is None:
        if not key:
            return True, "first project question"
        if len(projects) >= MAX_PROJECTS:
            return False, f"already discussed {len(projects)} projects (max {MAX_PROJECTS})"
        if _section_count(pd) >= MAX_SECTION_QUESTIONS:
            return False, f"project section used its {MAX_SECTION_QUESTIONS} questions"
        return True, "new project"
    asked = int(info.get("questions_asked", 0))
    covered = set(info.get("dimensions_covered") or [])
    clar_used = bool(info.get("clarification_used"))
    if info.get("evidence_sufficient"):
        return False, f"enough evidence already collected for '{info.get('name') or key}'"
    if asked >= MAX_QUESTIONS:
        return False, f"'{info.get('name') or key}' reached the maximum of {MAX_QUESTIONS} questions"
    if _section_count(pd) >= MAX_SECTION_QUESTIONS:
        return False, f"project section used its {MAX_SECTION_QUESTIONS} questions"
    as_clarification = dim == "clarification" or dim in covered
    if as_clarification and clar_used:
        return False, f"the one clarification for '{info.get('name') or key}' is used and this area is covered"
    if asked >= TARGET_QUESTIONS and dim != "clarification":
        return False, f"'{info.get('name') or key}' reached its {TARGET_QUESTIONS} questions; only one explicit clarification is left"
    return True, "within budget"


def record(pd: dict | None, name: str, dim: str, evidence_sufficient: bool = False) -> dict:
    """Count one DELIVERED substantive project question. Returns the updated discussion state."""
    pd = dict(pd or {})
    dim = dimension(dim)
    projects = {k: dict(v) for k, v in (pd.get("projects") or {}).items()}
    pd["projects"] = projects
    if not dim:
        return pd
    key = resolve(pd, name) or _key(name) or "project"
    info = projects.get(key) or {"name": (name or "").strip()[:80] or key, "questions_asked": 0,
                                 "dimensions_covered": [], "clarification_used": False,
                                 "evidence_sufficient": False}
    covered = list(info.get("dimensions_covered") or [])
    if dim == "clarification" or dim in covered:
        info["clarification_used"] = True
    if dim != "clarification" and dim not in covered:
        covered.append(dim)
    info["dimensions_covered"] = covered
    info["questions_asked"] = int(info.get("questions_asked", 0)) + 1
    if evidence_sufficient:
        info["evidence_sufficient"] = True
    _refresh(info)
    projects[key] = info
    pd["current"] = key
    pd["section_questions_asked"] = _section_count(pd)
    pd["section_questions_remaining"] = max(0, MAX_SECTION_QUESTIONS - pd["section_questions_asked"])
    pd["projects_discussed"] = len(projects)
    return pd


def mark_sufficient(pd: dict | None, name: str) -> dict:
    """Alex says the evidence for this project is enough (he moved on early)."""
    pd = dict(pd or {})
    projects = {k: dict(v) for k, v in (pd.get("projects") or {}).items()}
    key = resolve(pd, name)
    if key in projects:
        projects[key]["evidence_sufficient"] = True
        _refresh(projects[key])
    pd["projects"] = projects
    return pd


def _refresh(info: dict) -> None:
    asked = int(info.get("questions_asked", 0))
    covered = set(info.get("dimensions_covered") or [])
    if info.get("evidence_sufficient") or asked >= MAX_QUESTIONS:
        remaining = 0
    elif asked >= TARGET_QUESTIONS:
        remaining = 0 if info.get("clarification_used") else 1
    else:
        remaining = TARGET_QUESTIONS - asked + (0 if info.get("clarification_used") else 1)
    info["questions_remaining"] = remaining
    info["dimensions_missing"] = [d for d in DIMENSIONS[:3] if d not in covered]
    info["budget_exhausted"] = remaining == 0


def exhausted(pd: dict | None, name: str = "") -> bool:
    pd = pd or {}
    info = (pd.get("projects") or {}).get(resolve(pd, name))
    return bool(info and info.get("budget_exhausted"))


def guard_note(reason: str) -> str:
    """Instruction for a retry after an out-of-budget project question (rare: the budget is in the state)."""
    return (f"Engine note: do NOT ask another question about this project ({reason}). Briefly acknowledge the "
            "answer and move to the next interview area (role fundamentals, coding, scenario...). "
            "Set project.dimension to \"none\".")
