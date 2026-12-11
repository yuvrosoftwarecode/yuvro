"""Phase A: structured assessment plan (slots, coverage, progression). Scoring is not changed.

Plain unittest (no database, scripted Alex replies):
    python manage.py test mockinterviews.tests_assessment_plan
"""
import asyncio
import json
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from mockinterviews.ai_interview import assessment_plan as ap
from mockinterviews.ai_interview import interview_engine as engine
from mockinterviews.ai_interview.config import settings

PRIMARY = ["PostgreSQL", "Advanced SQL & Window Functions (CTEs)", "MVCC & Concurrency Control (VACUUM)",
           "PostgreSQL Indexing (B-Tree, GIN, GiST, BRIN)", "Transactions, ACID & Locking Mechanisms"]
SECONDARY = ["JSONB Data Types & Indexing", "Query Planning & Performance Tuning (EXPLAIN ANALYZE)"]
IDX = ap.skill_id(PRIMARY[3])
SQL = ap.skill_id(PRIMARY[1])
TX = ap.skill_id(PRIMARY[4])
MVCC = ap.skill_id(PRIMARY[2])


def alex(say, role="none", skill="", concept="", topic="", hint=0, action=None, qtype="technical",
         intent="answer", project=None, ttopic="postgresql"):
    action = action or ("next_question" if role in ("primary", "none") else "ask_followup")
    return json.dumps({
        "intent": intent, "intent_confidence": 0.9,
        "project": project or {"name": "", "dimension": "none", "evidence_sufficient": False},
        "assessment": {"role": role, "skill": skill, "topic": topic, "concept": concept, "hint_level": hint},
        "say": say, "next_action": action, "coding_action": "none", "topic": ttopic, "difficulty_level": 2,
        "question_type": qtype, "expected_points": ["x"], "sample_tests": [], "answer_rating": "partial",
        "evaluation_note": "", "state_updates": {"intro_complete": True},
    })


class FakeAlex:
    def __init__(self, replies):
        self.replies, self.prompts = list(replies), []

    async def generate(self, prompt, system_prompt=None, temperature=0.3, max_tokens=None):
        self.prompts.append(prompt)
        return self.replies.pop(0)


class Interview:
    def __init__(self, minutes=30, started_minutes_ago=0, primary=PRIMARY, secondary=SECONDARY, **extra):
        start = (datetime.now(timezone.utc) - timedelta(minutes=started_minutes_ago)).isoformat()
        self.session = {"interview_type": "full_ai", "duration_minutes": minutes, "primary_skills": primary,
                        "secondary_skills": secondary, "interview_started_at": start,
                        "analysis": {"domain": "PostgreSQL Development", "skills": [{"skill": s} for s in primary]},
                        "interview": [engine.build_self_intro_question()],
                        "answers": {"1": {"answer": "Hi, I'm Ravi from Hyderabad."}},
                        # past the introduction (the intro shortcut is tested elsewhere)
                        "master_state": {"role": "PostgreSQL Development", "stack": ["PostgreSQL"],
                                         "intro_complete": True}, **extra}

    def turn(self, replies, score=6, scorer=None):
        fake = FakeAlex(replies)
        with mock.patch.object(engine, "get_llm_client", return_value=fake):
            q = asyncio.run(engine.get_next_question(self.session))
        self.session["interview"].append(q)
        self.session["answers"][str(q["id"])] = {"answer": "answer", "score": score, **(scorer or {})}
        return q, fake

    def sync(self):
        """Apply the latest answer's score now (the engine does it at the start of the next turn)."""
        q = self.session["interview"][-1]
        if self.plan and q.get("assessment_role"):
            ap.apply_answer_score(self.plan, q["id"], self.session["answers"][str(q["id"])]["score"])
        return self

    @property
    def plan(self):
        return self.session.get("assessment_plan") or {}

    def view(self):
        return ap.view(self.plan)


def on(test):
    return mock.patch.object(settings, "COVERAGE_ENGINE_ENABLED", True)(test)


class PlanRulesTests(unittest.TestCase):
    def test_slots_by_admin_duration(self):
        self.assertEqual([ap.slots_for_duration(m) for m in (30, 45, 60)], [7, 11, 15])

    def test_admin_duration_cannot_be_overridden(self):
        self.assertEqual(ap.admin_duration(30, 60), (30, True))
        self.assertEqual(ap.admin_duration(45, None), (45, False))
        self.assertEqual(ap.admin_duration(None, 90), (30, True))
        self.assertEqual(ap.admin_duration(999, None), (30, False))

    def test_skills_keep_priority_and_topics(self):
        plan = ap.build_plan(PRIMARY, SECONDARY, 30)
        self.assertEqual(plan["skills"][IDX]["priority"], "high")
        self.assertEqual(plan["skills"][ap.skill_id(SECONDARY[0])]["priority"], "medium")
        self.assertEqual(plan["skills"][IDX]["topics"], ["PostgreSQL Indexing", "B-Tree", "GIN", "GiST", "BRIN"])
        self.assertIn("ACID", plan["skills"][TX]["topics"])

    def test_unknown_skill_is_not_mapped(self):
        plan = ap.build_plan(PRIMARY, SECONDARY, 30)
        self.assertEqual(ap.resolve_skill(plan, "Kubernetes networking"), "")
        self.assertEqual(ap.resolve_skill(plan, "GIN indexes"), "", "no keyword mapping")
        self.assertEqual(ap.resolve_skill(plan, IDX), IDX)
        self.assertEqual(ap.resolve_skill(plan, PRIMARY[3]), IDX, "exact name")

    def test_same_concept_in_other_words(self):
        plan = ap.build_plan(PRIMARY, SECONDARY, 30)
        k = lambda c: ap.concept_key(plan, SQL, c)  # noqa: E731
        self.assertTrue(ap.same_concept(k("COUNT(*) vs COUNT(column)"), k("count column versus count * with NULL")))
        self.assertFalse(ap.same_concept(k("COUNT NULL handling"), k("isolation levels")))


class PhaseAScenarioTests(unittest.TestCase):
    @on
    def test_01_30_minute_plan_has_7_slots_and_wraps_up(self):
        iv = Interview(30)
        concepts = ["window functions", "MVCC visibility", "btree selection", "isolation levels", "deadlocks",
                    "CTE recursion", "dead tuples vacuum"]
        skills = [SQL, MVCC, IDX, TX, ap.skill_id(PRIMARY[0]), SQL, MVCC]
        for c, s in zip(concepts, skills):
            iv.turn([alex(f"Q {c}?", "primary", s, c)], score=8)
        self.assertEqual(len(iv.plan["slots"]), 7)
        q, fake = iv.turn([alex("Q json path?", "primary", ap.skill_id(SECONDARY[0]), "jsonb operators"),
                           alex("Tell me about a time you learned something fast.", ttopic="behavioral")])
        self.assertEqual(len(fake.prompts), 1, "wrap-up: kept without a retry")
        self.assertEqual(len(iv.plan["slots"]), 7, "the 8th question is not a slot")
        self.assertEqual(iv.plan["diagnostics"]["outside_plan"], 1)
        self.assertEqual(iv.view()["recommended_action"], "wrap_up")

    @on
    def test_02_45_and_60_minute_plans(self):
        self.assertEqual(Interview(45).turn([alex("Q?", "primary", SQL, "window functions")])[0]["assessment_role"],
                         "primary")
        iv45, iv60 = Interview(45), Interview(60)
        iv45.turn([alex("Q?", "primary", SQL, "ctes")]); iv60.turn([alex("Q?", "primary", SQL, "ctes")])
        self.assertEqual(iv45.plan["slots_planned"], 11)
        self.assertEqual(iv60.plan["slots_planned"], 15)

    @on
    def test_03_project_questions_are_outside_slots(self):
        iv = Interview()
        iv.turn([alex("Tell me about the library system.", project={"name": "library system", "dimension":
                                                                     "ownership", "evidence_sufficient": False})])
        self.assertEqual(iv.plan["slots"], [])
        self.assertEqual(iv.session["master_state"]["project_discussion"]["projects"]["library system"]
                         ["questions_asked"], 1)

    @on
    def test_04_strong_answer_probe_only_then_next_slot(self):
        iv = Interview()
        iv.turn([alex("Explain B-tree index selection.", "primary", IDX, "btree selection")], score=9)
        self.assertTrue(iv.sync().view()["current_slot"]["strong_answer_already"])
        _, fake = iv.turn([alex("Another follow-up on btree?", "followup", IDX, "btree selection"),
                           alex("Why does a composite index column order matter?", "probe", IDX, "btree selection")],
                          score=8)
        self.assertEqual(len(fake.prompts), 2, "follow-up refused after a strong answer, probe allowed")
        self.assertIsNone(iv.sync().view()["current_slot"], "slot closed after the probe")
        self.assertEqual(iv.plan["skills"][IDX]["status"], "sufficiently_assessed")
        self.assertEqual(iv.plan["skills"][IDX]["performance"], "strong")

    @on
    def test_05_partial_answer_gets_probe_and_followups_within_limits(self):
        iv = Interview()
        iv.turn([alex("What does MVCC do?", "primary", MVCC, "MVCC visibility")], score=5)
        iv.turn([alex("How do concurrent readers see rows?", "probe", MVCC, "MVCC visibility")], score=5)
        iv.turn([alex("What happens to old row versions?", "followup", MVCC, "MVCC visibility")], score=6)
        iv.turn([alex("How does VACUUM relate?", "followup", MVCC, "MVCC visibility")], score=6)
        self.assertIsNone(iv.sync().view()["current_slot"], "closed after 4 questions")
        self.assertEqual(iv.plan["slots"][0]["close_reason"], "max_questions")
        _, fake = iv.turn([alex("And autovacuum?", "followup", MVCC, "MVCC visibility"),
                           alex("Explain isolation levels.", "primary", TX, "isolation levels")], score=6)
        self.assertEqual(len(fake.prompts), 2, "5th question on the same concept refused")

    @on
    def test_06_weak_twice_closes_slot_and_records_weakness(self):
        iv = Interview()
        iv.turn([alex("What is a deadlock?", "primary", TX, "deadlocks")], score=2)
        iv.turn([alex("Think of two transactions waiting on each other. What happens?", "followup", TX,
                      "deadlocks", hint=2)], score=3)
        iv.sync()
        self.assertEqual(iv.plan["slots"][0]["close_reason"], "weak_twice")
        self.assertEqual(iv.plan["slots"][0]["evidence"], "weakness")
        # one weak concept is not a weakness of the whole skill
        self.assertEqual(iv.plan["skills"][TX]["status"], "partially_assessed")
        self.assertEqual(iv.plan["skills"][TX]["performance"], "inconclusive")
        self.assertEqual(iv.plan["skills"][TX]["weak_concepts"], ["deadlocks"])
        self.assertEqual(iv.plan["slots"][0]["turns"][1]["hint"], 2)

    @on
    def test_07_repeated_concept_refused_in_other_words(self):
        iv = Interview()
        iv.turn([alex("Difference between COUNT(*) and COUNT(student_id)?", "primary", SQL,
                      "COUNT(*) vs COUNT(column)")], score=8)
        iv.turn([alex("Why does a composite index help?", "primary", IDX, "composite index")], score=8)
        q, fake = iv.turn([alex("What do count star and count column return with a NULL?", "primary", SQL,
                                "count column versus count * with NULL"),
                           alex("How does a window function differ from GROUP BY?", "primary", SQL,
                                "window functions")])
        self.assertEqual(len(fake.prompts), 2)
        self.assertIn("window function", q["question"])

    @on
    def test_08_follow_up_cannot_re_ask_an_older_question(self):
        iv = Interview()
        iv.turn([alex("Difference between COUNT(*) and COUNT(student_id)?", "primary", SQL, "count")], score=5)
        iv.turn([alex("When do the two produce different results?", "probe", SQL, "count")], score=5)
        q, fake = iv.turn([alex("Difference between COUNT(*) and COUNT(student_id)?", "followup", SQL, "count"),
                           alex("What would they return if one of three rows has a NULL id?", "followup", SQL,
                                "count")], score=5)
        self.assertEqual(len(fake.prompts), 2, "re-asking question 1 as a follow-up is refused")
        self.assertIn("NULL", q["question"])

    @on
    def test_09_scorer_suggestion_dropped_when_slot_cannot_follow_up(self):
        iv = Interview()
        tip = {"follow_up_suggestion": "Ask about GIN index internals in more depth."}
        iv.turn([alex("Explain GIN indexes.", "primary", IDX, "gin")], score=9, scorer=tip)
        iv.turn([alex("When would you avoid GIN?", "probe", IDX, "gin")], score=9, scorer=tip)
        _, fake = iv.turn([alex("Explain ACID.", "primary", TX, "acid")])
        self.assertNotIn("GIN index internals", fake.prompts[0])

    @on
    def test_10_primary_skills_before_extra_secondary_when_slots_are_short(self):
        iv = Interview(30, primary=PRIMARY[1:4], secondary=SECONDARY)
        plan = None
        for c in ("ctes", "window functions", "lateral joins", "grouping sets", "pivot queries"):
            iv.turn([alex(f"{c}?", "primary", SQL, c)], score=8)
        plan = iv.sync().plan
        self.assertEqual(len(plan["slots"]), 5)
        ok, reason, hard = ap.check(plan, "primary", SQL, "rollup")
        self.assertFalse(ok, reason)   # 2 slots left, 2 primary skills not assessed yet
        self.assertFalse(hard)

    @on
    def test_11_no_new_slot_when_time_is_short(self):
        iv = Interview(30, started_minutes_ago=27)
        q, fake = iv.turn([alex("Explain partial indexes.", "primary", IDX, "partial index")])
        self.assertEqual(len(fake.prompts), 1, "no retry near the end")
        self.assertEqual(iv.plan["slots"], [], "no new slot opened")
        self.assertEqual(iv.view()["recommended_action"], "wrap_up")

    @on
    def test_12_unknown_skill_not_forced(self):
        iv = Interview()
        q, fake = iv.turn([alex("Explain Kubernetes pods.", "primary", "kubernetes", "pods"),
                           alex("Explain Kubernetes pods.", "primary", "kubernetes", "pods")])
        self.assertEqual(len(fake.prompts), 2, "asked once to stay within the configured skills")
        self.assertEqual(iv.plan["slots"][0]["skill"], "", "accepted on the last attempt but never mapped")
        self.assertTrue(all(s["status"] == "not_assessed" for s in iv.plan["skills"].values()))

    @on
    def test_13_coding_question_outside_slots(self):
        iv = Interview()
        iv.turn([alex("Write the SQL query in the editor.", "primary", SQL, "ranking query", qtype="coding")])
        self.assertEqual(iv.plan["slots"], [])

    @on
    def test_14_early_voice_never_speaks_an_out_of_plan_line(self):
        iv = Interview()
        iv.turn([alex("Explain B-tree.", "primary", IDX, "btree")], score=9)
        iv.turn([alex("Composite order?", "probe", IDX, "btree")], score=9)
        state = engine._load_master_state(iv.session)
        state.assessment = iv.view()
        guard = engine._early_voice_guard(state, iv.plan)
        bad = alex("Btree again?", "primary", IDX, "btree")
        good = alex("Explain ACID.", "primary", TX, "acid")
        self.assertFalse(guard(bad[: bad.index('"say"')]))
        self.assertTrue(guard(good[: good.index('"say"')]))

    def test_15_feature_off_previous_behaviour(self):
        iv = Interview()
        q, fake = iv.turn([alex("Explain B-tree.", "primary", IDX, "btree")])
        self.assertNotIn("assessment_plan", iv.session)
        self.assertEqual(iv.session["master_state"]["assessment"], {})
        self.assertEqual(len(fake.prompts), 1)

    @on
    def test_16_plan_error_falls_back(self):
        iv = Interview()
        with mock.patch.object(ap, "build_plan", side_effect=RuntimeError("boom")):
            q, fake = iv.turn([alex("Explain B-tree.", "primary", IDX, "btree")])
        self.assertIn("B-tree", q["question"])
        self.assertNotIn("assessment_plan", iv.session)

    @on
    def test_17_question_bank_interviews_unaffected(self):
        iv = Interview()
        iv.session["interview_type"] = "predefined"
        iv.turn([alex("Explain B-tree.", "primary", IDX, "btree")])
        self.assertNotIn("assessment_plan", iv.session)

    @on
    def test_18_older_sessions_use_their_skill_list(self):
        iv = Interview()
        for k in ("primary_skills", "secondary_skills", "interview_started_at"):
            iv.session.pop(k)
        iv.turn([alex("Explain B-tree.", "primary", IDX, "btree")])
        self.assertEqual(len(iv.plan["skills"]), len(PRIMARY))
        self.assertTrue(all(s["priority"] == "high" for s in iv.plan["skills"].values()))

    @on
    def test_19_scores_untouched(self):
        iv = Interview()
        iv.turn([alex("Explain B-tree.", "primary", IDX, "btree")], score=7)
        self.assertEqual(iv.session["answers"]["2"]["score"], 7)
        self.assertNotIn("marks", json.dumps(iv.plan))


if __name__ == "__main__":
    unittest.main()
