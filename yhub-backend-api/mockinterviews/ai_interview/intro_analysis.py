"""What the candidate's self-introduction already tells us (pure functions, no AI call).

Used by interview_engine._instant_intro_followup / get_next_question to decide the first turn after
the introduction:
- The introduction mentions the role's skill or a project -> Alex's normal AI turn writes a contextual
  follow-up (it is told never to ask for details already given).
- Otherwise -> the instant template (no AI call): ask what is missing, never a detail already given.
Years stated WITHOUT the role's skill are treated as overall work experience only, never as experience
with the role's skill (the starting difficulty uses the role's skill years only).
"""
from __future__ import annotations

import re

_GENERIC_TERMS = {"fundamentals", "thisrole", "general", "software", "engineering", "development", "developer"}

_PROJECT_RE = re.compile(
    r"\b(projects?|built|build|building|developed|develop|developing|created|create|creating|"
    r"implemented|implementing|designed|designing|deployed|worked on|working on|my own app|"
    r"application i|system i|website i)\b",
    re.IGNORECASE,
)


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9+#]", "", (text or "").lower())


def skill_terms(skill_label: str, stack: list[str] | None = None) -> list[str]:
    """Normalised names of the role's skill: the role label ('PostgreSQL') and the role's stack."""
    terms: list[str] = []
    for raw in [skill_label, *(stack or [])]:
        term = _norm(str(raw or ""))
        if len(term) >= 2 and term not in _GENERIC_TERMS and term not in terms:
            terms.append(term)
    return terms


def mentions_skill(text: str, terms: list[str]) -> bool:
    """True if the text names the role's skill, as speech-to-text writes it
    ('PostgreSQL', 'Postgre SQL', 'Postgres SQL', 'postgres'; 'Mongo DB', 'mongo')."""
    if not text:
        return False
    lowered = text.lower()
    joined = _norm(text)
    for term in terms:
        if len(term) <= 3:
            # Short names ('ai', 'go', 'sql') only as whole words, never inside other words.
            if re.search(rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])", lowered):
                return True
            continue
        if term in joined:
            return True
        if len(term) >= 7 and term[: max(5, len(term) - 3)] in joined:
            return True
    return False


def mentions_project(text: str) -> bool:
    return bool(text and _PROJECT_RE.search(text))


def analyse_intro(text: str, skill_label: str, stack: list[str] | None = None) -> dict:
    """{'skill': names the role's skill, 'project': describes something they built/worked on,
    'informative': Alex should write a contextual follow-up instead of the instant template}."""
    skill = mentions_skill(text, skill_terms(skill_label, stack))
    project = mentions_project(text)
    return {"skill": skill, "project": project, "informative": skill or project}


def _years_phrase(years: float) -> str:
    if years < 1:
        months = max(1, round(years * 12))
        return f"{months} month" + ("" if months == 1 else "s")
    return f"{years:g} year" + ("" if years == 1 else "s")


def instant_intro_ask(skill: str, stated_years: float | None) -> str:
    """The instant follow-up for an introduction WITHOUT role or project details: ask only what is missing.

    No years -> the experience split. Years given (in an unnamed field) -> how much of it involved the
    role's skill (never assume those years were with the skill). Student / fresher -> hands-on question.
    """
    if stated_years is None:
        return (f"So I can pitch the questions at the right level, how long have you been working, and how much "
                f"of that with {skill}? Or are you currently studying?")
    if stated_years == 0:
        return f"Have you built anything with {skill} yet, in a course or on your own?"
    return (f"You mentioned {_years_phrase(stated_years)} of experience. So I can pitch the questions at the "
            f"right level, how much of that has involved {skill}, if any?")


_PROJECT_NAME_RE = re.compile(
    r"\b(?:built|build|developed|develop|created|made|designed|implemented|project like|project called|"
    r"project named|project on|project is|worked on)\s+(?:an?\s+|the\s+|my\s+|our\s+)?"
    r"((?:[a-z0-9][a-z0-9'-]*\s+){0,5}?(?:system|app|application|website|site|portal|platform|dashboard|"
    r"service|tool|bot|chatbot|engine|tracker|api|pipeline))\b",
    re.IGNORECASE,
)


def project_name(text: str) -> str:
    """'... developed a student course management system using ...' -> 'student course management system'."""
    match = _PROJECT_NAME_RE.search(text or "")
    if not match:
        return ""
    name = " ".join(match.group(1).split())
    return "" if name.lower() in {"system", "app", "application", "website", "site", "tool", "api"} else name


def contextual_intro_fallback(skill: str, intro: dict, text: str) -> str:
    """Used only if Alex's AI turn fails after an informative introduction: still about what they said,
    never the generic textbook question and never a detail they already gave."""
    name = project_name(text) if intro.get("project") else ""
    if name:
        return (f"You mentioned your {name}. Could you walk me through how you designed it, and which part you "
                f"built yourself?")
    if intro.get("project"):
        return ("You mentioned a project you worked on. Could you walk me through how you designed it, and which "
                "part you built yourself?")
    return (f"You mentioned working with {skill}. Could you tell me about one specific thing you built or improved "
            f"with it, and what your part was?")
