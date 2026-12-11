"""Structured assessment plan (Phase A, hardened): slots, coverage and progression for full-AI interviews.

Pure functions on plain JSON (full plan in state_data["assessment_plan"]; Alex sees view() in
INTERVIEW_STATE.assessment). No AI calls, no database access. Scoring is NOT changed here (Phase B).

Vocabulary: skill (administrator's competency) > topic (area within it) > concept (the specific knowledge a
question assesses) > question (the wording). Repetition protection works on concepts only.

- Skills only from the administrator: required_skills (primary, high) and optional_skills (secondary, medium).
  Alex's skill label must be a configured id or exact name; anything else stays "unclassified" (no guessing).
- Technical slots by admin duration (duration // 4): 30 -> 7, 45 -> 11, 60 -> 15. Maximums, not quotas.
- A slot = 1 primary + at most 1 probe + 2 follow-ups. Slot LIFECYCLE (when it closes) is separate from the
  EVIDENCE it produced (strong / weakness / partial / none), and from skill COVERAGE:
    skill sufficiently assessed = a strong slot, or weakness established in 2 different concepts;
    partially assessed = some evidence; not assessed = never asked. Question counts never decide coverage.
- No new slot without time for it (approximate backend clock); unasked slots stay "not assessed".
"""
from __future__ import annotations

import logging
import re
from datetime import datetime, timezone

logger = logging.getLogger("mockinterviews.assessment")

VERSION = 2
MAX_PROBES = 1
MAX_FOLLOWUPS = 2
MAX_SLOT_QUESTIONS = 4
STRONG_SCORE = 7          # existing evaluator, 1-10
WEAK_SCORE = 3
STRONG_HINT = 3           # an answer after a strong hint (H3/H4) is never "strong" evidence
MIN_SLOT_MINUTES = 2.5    # question + answer + scoring + reply
WRAP_UP_MINUTES = 2.0     # kept for the closing
ROLES = ("primary", "probe", "followup")

_STOP = {"the", "a", "an", "of", "in", "and", "or", "for", "to", "with", "on", "vs", "versus", "how", "what",
         "why", "when", "where", "which", "who", "is", "are", "do", "does", "would", "could", "should", "can",
         "using", "use", "used", "basic", "basics", "concept", "concepts", "question", "understanding", "general",
         "overview", "introduction", "intro", "knowledge", "it", "its", "this", "that", "be"}


def _log(event: str, **fields) -> None:
    """Structured diagnostic line (labels and counts only, never candidate answers)."""
    logger.info("[assessment] %s %s", event, " ".join(f"{k}={v!r}" for k, v in fields.items()))


# ── plan ────────────────────────────────────────────────────────────────
def slots_for_duration(minutes) -> int:
    try:
        minutes = int(minutes)
    except (TypeError, ValueError):
        minutes = 30
    return max(3, min(20, minutes // 4))


def skill_id(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", (name or "").lower()).strip("_")[:48]


def topics_from_skill(name: str) -> list[str]:
    """'PostgreSQL Indexing (B-Tree, GIN)' -> ['PostgreSQL Indexing', 'B-Tree', 'GIN'];
    'Transactions, ACID & Locking Mechanisms' -> ['Transactions', 'ACID', 'Locking Mechanisms']."""
    name = (name or "").strip()
    inner = re.findall(r"\(([^)]*)\)", name)
    outer = re.sub(r"\([^)]*\)", " ", name)
    parts = re.split(r",|&|/|\band\b", outer) + [p for chunk in inner for p in re.split(r",|/|&", chunk)]
    out: list[str] = []
    for part in parts:
        part = " ".join(part.split()).strip(" -")
        if len(part) >= 2 and part.lower() not in {t.lower() for t in out}:
            out.append(part)
    return out[:8] or [name]


def build_plan(primary: list[str], secondary: list[str], duration_minutes, started_at: str = "") -> dict:
    skills: dict[str, dict] = {}
    for priority, names in (("high", primary or []), ("medium", secondary or [])):
        for name in names:
            sid = skill_id(str(name))
            if sid and sid not in skills:
                skills[sid] = {"name": str(name)[:100], "priority": priority, "topics": topics_from_skill(str(name)),
                               "status": "not_assessed", "performance": "unknown", "concepts": [],
                               "strong_concepts": [], "weak_concepts": [], "slots": []}
    plan = {
        "version": VERSION,
        "duration_minutes": int(duration_minutes or 30),
        "slots_planned": slots_for_duration(duration_minutes),
        "started_at": started_at or now_iso(),
        "skills": skills,
        "slots": [],
        "current_slot": None,
        "diagnostics": {"missing_label": 0, "invalid_skill": 0, "inconsistent_label": 0, "ambiguous_concept": 0,
                        "outside_plan": 0, "spoken_before_check": 0},
    }
    _log("plan_active", slots=plan["slots_planned"], duration=plan["duration_minutes"],
         primary=sum(1 for s in skills.values() if s["priority"] == "high"),
         secondary=sum(1 for s in skills.values() if s["priority"] == "medium"))
    return plan


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def minutes_left(plan: dict, now: datetime | None = None) -> float | None:
    """Approximate (backend clock, ignores browser pauses). None if unknown."""
    try:
        started = datetime.fromisoformat(str(plan.get("started_at")))
    except (TypeError, ValueError):
        return None
    if started.tzinfo is None:
        started = started.replace(tzinfo=timezone.utc)
    now = now or datetime.now(timezone.utc)
    return round(float(plan.get("duration_minutes") or 30) - (now - started).total_seconds() / 60, 1)


def _note(plan: dict, key: str) -> None:
    diag = plan.setdefault("diagnostics", {})
    diag[key] = int(diag.get(key, 0)) + 1


# ── labels ──────────────────────────────────────────────────────────────
def _stem(token: str) -> str:
    for suffix in ("ing", "es", "s"):
        if len(token) > len(suffix) + 2 and token.endswith(suffix):
            return token[: -len(suffix)]
    return token


def _tokens(text: str) -> set[str]:
    return {_stem(t) for t in re.findall(r"[a-z0-9]+", (text or "").lower()) if t not in _STOP and len(t) > 1}


def resolve_skill(plan: dict, label: str) -> str:
    """Alex's skill label -> configured skill id, only by exact id or exact name. Otherwise '' (unclassified):
    a wrong or unknown label is never mapped to some other skill."""
    skills = plan.get("skills") or {}
    if not label:
        return ""
    if label in skills:
        return label
    sid = skill_id(label)
    if sid in skills:
        return sid
    for k, info in skills.items():
        if info.get("name", "").strip().lower() == label.strip().lower():
            return k
    return ""


def _skill_core_tokens(info: dict | None) -> set[str]:
    """Words of the skill's own name outside parentheses ('PostgreSQL Indexing (...)' -> postgresql, index)."""
    if not info:
        return set()
    return _tokens(re.sub(r"\([^)]*\)", " ", info.get("name", "")))


def label_consistent(plan: dict, sid: str, topic: str, concept: str) -> bool:
    """Lightweight sanity check of a valid-looking label (no AI call, no remapping): inconsistent when the
    topic/concept names a topic of ANOTHER configured skill and nothing of the labelled skill."""
    skills = plan.get("skills") or {}
    if sid not in skills:
        return True
    words = _tokens(f"{topic} {concept}")
    if not words:
        return True
    mine = _skill_core_tokens(skills[sid]) | {t for top in skills[sid]["topics"] for t in _tokens(top)}
    if words & mine:
        return True
    for other, info in skills.items():
        if other != sid:
            theirs = (_skill_core_tokens(info) | {t for top in info["topics"] for t in _tokens(top)}) - mine
            if words & theirs:
                return False      # names another skill's area and nothing of its own
    return True                   # names nobody's area: cannot tell, keep the label


def concept_key(plan: dict, sid: str, concept: str) -> frozenset:
    """Distinguishing words of a concept: its words minus the skill's own name words and filler words.
    Empty = vague ('SQL', 'Indexing', 'PostgreSQL'): never used to block, never stored as assessed."""
    info = (plan.get("skills") or {}).get(sid)
    words = _tokens(concept) - _skill_core_tokens(info)
    if info and len(words) == 1 and any(_tokens(t) == words for t in info["topics"]):
        return frozenset()   # just a topic name ('B-Tree', 'ACID'): too broad to be one concept
    return frozenset(words)


def same_concept(a: frozenset, b: frozenset) -> bool:
    """Same underlying concept: mostly the same distinguishing words (Jaccard >= 0.6), or one contained in the
    other when the smaller has at least two words. 'COUNT(*) vs COUNT(column)' == 'count column versus count *
    with NULL'; 'composite index column order' != 'B-tree structure'."""
    if not a or not b:
        return False
    inter = len(a & b)
    if inter / len(a | b) >= 0.6:
        return True
    small = a if len(a) <= len(b) else b
    return len(small) >= 2 and small <= (a | b) and inter == len(small)


# ── slot state ─────────────────────────────────────────────────────────
def current(plan: dict) -> dict | None:
    idx = plan.get("current_slot")
    slots = plan.get("slots") or []
    return slots[idx] if isinstance(idx, int) and 0 <= idx < len(slots) and slots[idx]["status"] == "open" else None


def slot_evidence(slot: dict) -> str:
    """Evidence a slot produced (independent of why it closed): strong / weakness / partial / none."""
    scored = [t for t in slot["turns"] if t.get("score") is not None]
    if not scored:
        return "none"
    if any(t["score"] >= STRONG_SCORE and int(t.get("hint", 0)) < STRONG_HINT for t in scored):
        return "strong"
    if sum(1 for t in scored if t["score"] <= WEAK_SCORE) >= 2:
        return "weakness"
    return "partial"


def _close(plan: dict, slot: dict, reason: str) -> None:
    slot["status"] = "closed"
    slot["close_reason"] = reason
    slot["evidence"] = slot_evidence(slot)
    _log("slot_closed", slot=slot["n"], skill=slot.get("skill") or "unclassified", reason=reason,
         evidence=slot["evidence"], questions=len(slot["turns"]))
    _refresh_skill(plan, slot.get("skill"))


def _refresh_skill(plan: dict, sid: str | None) -> None:
    info = (plan.get("skills") or {}).get(sid or "")
    if not info:
        return
    mine = [s for s in plan.get("slots", []) if s.get("skill") == sid and s.get("classification") == "classified"]
    evid = [slot_evidence(s) for s in mine]
    strong = [s for s, e in zip(mine, evid) if e == "strong"]
    weak = [s for s, e in zip(mine, evid) if e == "weakness" and s["status"] == "closed"]
    before = info["status"]
    if strong or len(weak) >= 2:
        info["status"] = "sufficiently_assessed"
    elif any(e != "none" for e in evid):
        info["status"] = "partially_assessed"
    else:
        info["status"] = "not_assessed"
    info["strong_concepts"] = [s["concept"] for s in strong if s.get("concept")][:6]
    info["weak_concepts"] = [s["concept"] for s in weak if s.get("concept")][:6]
    if strong and weak:
        info["performance"] = "mixed"
    elif strong:
        info["performance"] = "strong"
    elif len(weak) >= 2:
        info["performance"] = "weak"
    elif any(e != "none" for e in evid):
        info["performance"] = "inconclusive"     # one weak concept is not a weakness of the whole skill
    else:
        info["performance"] = "unknown"
    if info["status"] != before:
        _log("coverage", skill=sid, status=info["status"], performance=info["performance"])


def apply_answer_score(plan: dict, question_id, score) -> dict:
    """The evaluator scored the answer to a slot question: record it; close the slot when its evidence is
    enough (strong answer - one optional probe after a strong primary - / two weak answers / 4 questions)."""
    slot = current(plan)
    if slot is None:
        return plan
    turn = next((t for t in slot["turns"] if str(t.get("qid")) == str(question_id)), None)
    if turn is None or turn.get("score") is not None:
        return plan
    try:
        turn["score"] = float(score)
    except (TypeError, ValueError):
        return plan
    strong_now = turn["score"] >= STRONG_SCORE and int(turn.get("hint", 0)) < STRONG_HINT
    if slot.get("strong_primary") and turn["role"] != "primary":
        _close(plan, slot, "probe_done")
    elif strong_now:
        if turn["role"] == "primary" and not _count(slot, "probe"):
            slot["strong_primary"] = True
        else:
            _close(plan, slot, "strong_answer")
    elif sum(1 for t in slot["turns"] if t.get("score") is not None and t["score"] <= WEAK_SCORE) >= 2:
        _close(plan, slot, "weak_twice")
    elif len(slot["turns"]) >= MAX_SLOT_QUESTIONS:
        _close(plan, slot, "max_questions")
    _refresh_skill(plan, slot.get("skill"))
    return plan


def _count(slot: dict, role: str) -> int:
    return sum(1 for t in slot["turns"] if t["role"] == role)


def _role(plan: dict, role: str) -> str:
    role = (role or "").strip().lower().replace("-", "_").replace(" ", "_")
    role = {"follow_up": "followup", "main": "primary", "new": "primary"}.get(role, role)
    if role not in ROLES:
        return ""
    if role in ("probe", "followup") and current(plan) is None:
        return "primary"   # nothing open to probe: it is a new assessment
    return role


def check(plan: dict, role: str, skill: str, concept: str, now: datetime | None = None,
          topic: str = "") -> tuple[bool, str, bool]:
    """May Alex ask this assessment question now? -> (allowed, reason, hard). The engine applies soft refusals
    only while another attempt is left, and on the last attempt accepts any refused question as outside the
    plan (never counted), so a refusal never ends in a generic backup question."""
    role = _role(plan, role)
    if not role:
        return True, "not an assessment question", False
    slot = current(plan)
    if role in ("probe", "followup"):
        if slot.get("strong_primary") and (role == "followup" or _count(slot, "probe")):
            return False, "the answer was already strong: close this slot and move to the next assessment", True
        if len(slot["turns"]) >= MAX_SLOT_QUESTIONS:
            return False, f"this slot already used its {MAX_SLOT_QUESTIONS} questions", True
        if role == "probe" and _count(slot, "probe") >= MAX_PROBES:
            role = "followup"
        if role == "followup" and _count(slot, "followup") >= MAX_FOLLOWUPS:
            return False, "this slot already used its 2 follow-ups", True
        return True, "within slot", False
    used = sum(1 for s in plan.get("slots") or [] if s.get("in_plan", True))
    if used >= int(plan.get("slots_planned") or 0):
        return False, f"wrap: all {plan.get('slots_planned')} planned assessment slots are used", True
    left = minutes_left(plan, now)
    if left is not None and left < MIN_SLOT_MINUTES + WRAP_UP_MINUTES:
        return False, f"wrap: about {max(0, left):g} min left, no new assessment", True
    sid = resolve_skill(plan, skill)
    if not sid:
        return False, "the question must assess one of the configured skills (use its id from assessment.skills)", False
    key = concept_key(plan, sid, concept)
    if key:
        for s in plan.get("slots") or []:
            if s.get("concept_key") and same_concept(key, frozenset(s["concept_key"])):
                return False, f"concept '{concept}' was already assessed: choose a different concept", True
    info = plan["skills"][sid]
    remaining = int(plan.get("slots_planned") or 0) - used
    open_primary = [k for k, v in plan["skills"].items() if v["priority"] == "high" and v["status"] == "not_assessed"]
    if info["status"] == "sufficiently_assessed" and open_primary and remaining <= len(open_primary):
        return False, "primary skills still unassessed need the remaining slots: choose one of them", False
    return True, "new slot", False


def record_question(plan: dict, question_id, role: str, skill: str, topic: str, concept: str,
                    hint_level=0, outside_plan: bool = False) -> dict:
    """Count a DELIVERED assessment question (only for the question actually returned to the candidate).
    outside_plan: accepted although the plan refused it (last attempt / already spoken): never counted."""
    raw_role = role
    role = _role(plan, role)
    if not role:
        return plan
    try:
        hint = max(0, min(4, int(hint_level or 0)))
    except (TypeError, ValueError):
        hint = 0
    slot = current(plan)
    if outside_plan:
        _note(plan, "outside_plan")
        _log("outside_plan", role=raw_role, skill=skill, concept=concept)
        if role == "primary" and slot is not None:
            _close(plan, slot, "moved_on")
        return plan
    if role == "primary":
        if slot is not None:
            _close(plan, slot, "moved_on")
        sid = resolve_skill(plan, skill)
        classification = "classified"
        if not sid:
            classification = "unclassified"
            _note(plan, "invalid_skill")
            _log("label_invalid_skill", label=skill)
        elif not label_consistent(plan, sid, topic, concept):
            classification = "unclassified"
            _note(plan, "inconsistent_label")
            _log("label_inconsistent", skill=sid, topic=topic, concept=concept)
        key = concept_key(plan, sid, concept) if sid else frozenset()
        if not key:
            _note(plan, "ambiguous_concept")
            _log("concept_ambiguous", skill=sid or "unclassified", concept=concept)
        slot = {"n": len(plan["slots"]) + 1, "skill": sid if classification == "classified" else "",
                "skill_label": skill[:100], "classification": classification, "topic": (topic or "")[:80],
                "concept": (concept or "")[:80], "concept_key": sorted(key), "status": "open", "turns": [],
                "in_plan": True}
        plan["slots"].append(slot)
        plan["current_slot"] = len(plan["slots"]) - 1
        if classification == "classified":
            info = plan["skills"][sid]
            if concept and concept[:80] not in info["concepts"]:
                info["concepts"].append(concept[:80])   # shown to Alex; only specific ones block repeats
            info["slots"].append(slot["n"])
    elif role == "probe" and _count(slot, "probe") >= MAX_PROBES:
        role = "followup"
    slot["turns"].append({"qid": question_id, "role": role, "hint": hint, "score": None})
    return plan


def close_current(plan: dict, reason: str) -> dict:
    slot = current(plan)
    if slot is not None:
        _close(plan, slot, reason)
    return plan


def note_missing_label(plan: dict, question_type: str, topic: str) -> None:
    _note(plan, "missing_label")
    _log("label_missing", question_type=question_type, topic=topic)


def note_spoken_before_check(plan: dict, reason: str) -> None:
    _note(plan, "spoken_before_check")
    _log("spoken_before_check", reason=reason)


# ── what Alex sees ──────────────────────────────────────────────────────
def view(plan: dict, now: datetime | None = None) -> dict:
    """Compact progression summary put in INTERVIEW_STATE.assessment (no history, no long text)."""
    slot = current(plan)
    used = sum(1 for s in plan.get("slots") or [] if s.get("in_plan", True))
    planned = int(plan.get("slots_planned") or 0)
    left = minutes_left(plan, now)
    wrap = used >= planned or (left is not None and left < MIN_SLOT_MINUTES + WRAP_UP_MINUTES)
    skills = []
    for sid, info in (plan.get("skills") or {}).items():
        entry = {"id": sid, "priority": info["priority"], "status": info["status"]}
        if info["status"] != "sufficiently_assessed":
            entry["topics"] = info["topics"]          # topics only where a new slot may still go
        if info["concepts"]:
            entry["concepts_assessed"] = info["concepts"]
        skills.append(entry)
    cur = None
    if slot is not None:
        probes, follows = _count(slot, "probe"), _count(slot, "followup")
        strong = bool(slot.get("strong_primary"))
        cur = {"slot": slot["n"], "skill": slot["skill"] or "unclassified", "concept": slot["concept"],
               "questions_used": len(slot["turns"]),
               "can_probe": probes < MAX_PROBES and len(slot["turns"]) < MAX_SLOT_QUESTIONS,
               "can_follow_up": (not strong) and follows < MAX_FOLLOWUPS and len(slot["turns"]) < MAX_SLOT_QUESTIONS,
               "strong_answer_already": strong}
    open_primary = [s["id"] for s in skills if s["priority"] == "high" and s["status"] == "not_assessed"]
    open_secondary = [s["id"] for s in skills if s["priority"] == "medium" and s["status"] == "not_assessed"]
    if wrap:
        action = "wrap_up"
    elif cur and (cur["can_probe"] or cur["can_follow_up"]):
        action = "continue_slot_if_useful_else_next_slot"
    elif open_primary:
        action = "next_slot_primary_skill"
    elif open_secondary:
        action = "next_slot_secondary_skill"
    else:
        action = "next_slot_revisit_partial_or_new_concept"
    return {
        "slots_planned": planned, "slots_used": used, "slots_remaining": max(0, planned - used),
        "minutes_left_approx": left, "current_slot": cur, "recommended_action": action,
        "next_skill_candidates": (open_primary or open_secondary)[:3], "skills": skills,
    }


def guard_note(reason: str) -> str:
    return (f"Engine note: that question is not allowed now ({reason}). Ask a different question that follows "
            "INTERVIEW_STATE.assessment, and label it correctly in the output \"assessment\" field.")


def admin_duration(max_duration, requested=None) -> tuple[int, bool]:
    """(minutes, request_ignored): always the administrator's max_duration, validated (5-180, else 30)."""
    try:
        minutes = int(max_duration or 30)
    except (TypeError, ValueError):
        minutes = 30
    minutes = minutes if 5 <= minutes <= 180 else 30
    ignored = False
    if requested not in (None, "", 0, "0"):
        try:
            ignored = int(requested) != minutes
        except (TypeError, ValueError):
            ignored = True
    return minutes, ignored
