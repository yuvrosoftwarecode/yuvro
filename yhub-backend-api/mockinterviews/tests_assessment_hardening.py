"""Phase A hardening: label reliability, concept repetition, slot closure vs coverage, fallback.

Plain unittest (no database, scripted Alex replies):
    python manage.py test mockinterviews.tests_assessment_hardening
"""
import unittest
from unittest import mock

from mockinterviews.ai_interview import assessment_plan as ap
from mockinterviews.ai_interview import interview_engine as engine
from mockinterviews.tests_assessment_plan import IDX, MVCC, PRIMARY, SECONDARY, SQL, TX, Interview, alex, on


def plan():
    return ap.build_plan(PRIMARY, SECONDARY, 30)


class LabelTests(unittest.TestCase):
    @on
    def test_01_missing_label_counts_nothing_and_is_logged(self):
        iv = Interview()
        q, fake = iv.turn([alex("Explain how a B-tree index works.", "none", ttopic="indexing")], score=9)
        self.assertEqual(len(fake.prompts), 1, "never refused for a missing label")
        self.assertEqual(iv.plan["slots"], [])
        self.assertEqual(iv.plan["diagnostics"]["missing_label"], 1)
        self.assertTrue(all(s["status"] == "not_assessed" for s in iv.plan["skills"].values()))

    @on
    def test_02_04_invalid_skill_stays_unclassified(self):
        iv = Interview()
        iv.turn([alex("Explain Kubernetes pods.", "primary", "kubernetes", "pods"),
                 alex("Explain Kubernetes pods.", "primary", "kubernetes", "pods")], score=9)
        iv.sync()
        slot = iv.plan["slots"][0]
        self.assertEqual((slot["classification"], slot["skill"]), ("unclassified", ""))
        self.assertTrue(all(s["status"] == "not_assessed" for s in iv.plan["skills"].values()),
                        "unclassified is not 'assessed' for any skill")
        self.assertEqual(iv.plan["diagnostics"]["invalid_skill"], 1)

    @on
    def test_03_valid_question_wrong_skill_is_not_credited(self):
        iv = Interview()
        iv.turn([alex("When is a composite index useful?", "primary", TX, "composite index column order",
                      topic="B-Tree")], score=9)
        iv.sync()
        slot = iv.plan["slots"][0]
        self.assertEqual(slot["classification"], "unclassified")
        self.assertEqual(iv.plan["skills"][TX]["status"], "not_assessed", "Transactions not credited")
        self.assertEqual(iv.plan["skills"][IDX]["status"], "not_assessed", "never remapped to Indexing")
        self.assertEqual(iv.plan["diagnostics"]["inconsistent_label"], 1)

    def test_label_consistency_rules(self):
        p = plan()
        self.assertTrue(ap.label_consistent(p, IDX, "B-Tree", "composite index column order"))
        self.assertFalse(ap.label_consistent(p, TX, "", "VACUUM and dead tuples"))
        self.assertTrue(ap.label_consistent(p, SQL, "aggregation", "COUNT with NULL"), "names nobody's area")

    @on
    def test_06_fallback_keeps_conversation_and_marks_degraded(self):
        iv = Interview()
        iv.turn([alex("Explain ACID.", "primary", TX, "acid properties")])
        with mock.patch.object(ap, "record_question", side_effect=RuntimeError("boom")):
            q, _ = iv.turn([alex("Explain MVCC visibility.", "primary", MVCC, "row visibility")])
        self.assertIn("MVCC", q["question"])
        self.assertEqual(iv.session["assessment_status"], "degraded")
        self.assertEqual(iv.plan["diagnostics"]["fallback"], 1)

    @on
    def test_init_failure_marked_and_not_retried(self):
        iv = Interview()
        with mock.patch.object(ap, "build_plan", side_effect=RuntimeError("boom")) as build:
            iv.turn([alex("Explain ACID.", "primary", TX, "acid")])
            iv.turn([alex("Explain MVCC.", "primary", MVCC, "mvcc")])
        self.assertEqual(iv.session["assessment_status"], "init_failed")
        self.assertEqual(build.call_count, 1)

    @on
    def test_active_status(self):
        iv = Interview()
        iv.turn([alex("Explain ACID.", "primary", TX, "acid")])
        self.assertEqual(iv.session["assessment_status"], "active")


class ConceptTests(unittest.TestCase):
    def test_07_same_concept_other_wording(self):
        p = plan()
        a = ap.concept_key(p, SQL, "COUNT(*) vs COUNT(column)")
        b = ap.concept_key(p, SQL, "what count star and count column return with NULL")
        self.assertTrue(ap.same_concept(a, b))

    def test_08_09_different_concepts_and_topics_allowed(self):
        p = plan()
        keys = [ap.concept_key(p, IDX, c) for c in ("composite index column ordering",
                                                    "why the planner ignores an available index",
                                                    "investigating a slow query", "GIN for JSONB containment")]
        for i in range(len(keys)):
            for j in range(i + 1, len(keys)):
                self.assertFalse(ap.same_concept(keys[i], keys[j]), (keys[i], keys[j]))

    def test_10_vague_labels_never_block(self):
        p = plan()
        for vague in ("Indexing", "PostgreSQL Indexing", "B-Tree", "GIN"):
            self.assertEqual(ap.concept_key(p, IDX, vague), frozenset(), vague)
        self.assertEqual(ap.concept_key(p, SQL, "SQL"), frozenset())

    @on
    def test_10b_vague_concept_does_not_block_a_later_question(self):
        iv = Interview()
        iv.turn([alex("What is an index?", "primary", IDX, "Indexing")], score=8)
        q, fake = iv.turn([alex("When is a composite index useful?", "primary", IDX, "composite index column order")])
        self.assertEqual(len(fake.prompts), 1)
        self.assertEqual(len(iv.plan["slots"]), 2)
        self.assertGreaterEqual(iv.plan["diagnostics"]["ambiguous_concept"], 1)

    @on
    def test_11_12_repeat_refused_once_then_kept_never_generic(self):
        iv = Interview()
        iv.turn([alex("COUNT(*) vs COUNT(student_id)?", "primary", SQL, "COUNT(*) vs COUNT(column)")], score=8)
        iv.turn([alex("Explain ACID.", "primary", TX, "acid properties")], score=8)
        repeat = alex("What do count star and count column return with a NULL?", "primary", SQL,
                      "count column versus count * with NULL")
        q, fake = iv.turn([repeat, repeat])
        self.assertEqual(len(fake.prompts), 2, "one retry only")
        self.assertIn("count star", q["question"], "Alex's own question kept, not a generic backup")
        self.assertTrue(q.get("assessment_outside_plan"))
        self.assertEqual(len(iv.plan["slots"]), 2, "the repeat is not counted as a new slot")


class SlotCoverageTests(unittest.TestCase):
    def slot(self, scores, hints=None, reason="moved_on"):
        p = plan()
        ap.record_question(p, 2, "primary", IDX, "B-Tree", "composite index column order")
        for i, s in enumerate(scores):
            if i:
                ap.record_question(p, 2 + i, "followup", IDX, "", "composite index column order")
            if hints:
                p["slots"][0]["turns"][i]["hint"] = hints[i]
            ap.apply_answer_score(p, 2 + i, s)
        ap.close_current(p, reason)
        return p

    def test_13_strong_answer(self):
        p = self.slot([9])
        self.assertEqual(p["slots"][0]["evidence"], "strong")
        self.assertEqual((p["skills"][IDX]["status"], p["skills"][IDX]["performance"]),
                         ("sufficiently_assessed", "strong"))

    def test_14_weakness_needs_two_concepts_for_the_skill(self):
        p = self.slot([2, 3])
        self.assertEqual(p["slots"][0]["evidence"], "weakness")
        self.assertEqual(p["skills"][IDX]["status"], "partially_assessed")
        ap.record_question(p, 9, "primary", IDX, "GIN", "GIN for full text search")
        ap.apply_answer_score(p, 9, 2)
        ap.record_question(p, 10, "followup", IDX, "", "GIN for full text search")
        ap.apply_answer_score(p, 10, 1)
        self.assertEqual((p["skills"][IDX]["status"], p["skills"][IDX]["performance"]),
                         ("sufficiently_assessed", "weak"))

    def test_15_partial_after_four_questions_stays_partial(self):
        p = self.slot([5, 5, 6, 5])
        self.assertEqual(p["slots"][0]["close_reason"], "max_questions")
        self.assertEqual(p["slots"][0]["evidence"], "partial")
        self.assertEqual(p["skills"][IDX]["status"], "partially_assessed", "question count never decides coverage")

    def test_16_unasked_skill_not_assessed(self):
        p = self.slot([9])
        self.assertEqual((p["skills"][TX]["status"], p["skills"][TX]["performance"]), ("not_assessed", "unknown"))

    def test_17_one_weak_concept_is_not_a_weak_skill(self):
        p = self.slot([1, 2])
        self.assertEqual(p["skills"][IDX]["performance"], "inconclusive")

    def test_18_closure_and_sufficiency_independent(self):
        p = self.slot([6])                    # closed (moved on) with partial evidence
        self.assertEqual(p["slots"][0]["status"], "closed")
        self.assertEqual(p["skills"][IDX]["status"], "partially_assessed")
        p2 = plan()
        ap.record_question(p2, 2, "primary", IDX, "B-Tree", "composite index column order")
        ap.apply_answer_score(p2, 2, 9)       # strong, slot still open for the optional probe
        self.assertEqual(p2["slots"][0]["status"], "open")
        self.assertEqual(p2["skills"][IDX]["status"], "sufficiently_assessed")

    def test_strong_after_strong_hint_is_not_strong_evidence(self):
        p = self.slot([9], hints=[3])
        self.assertEqual(p["slots"][0]["evidence"], "partial")


class FeatureOffTests(unittest.TestCase):
    def capture(self, enabled):
        from mockinterviews.ai_interview.config import settings
        seen = {}

        class Capture:
            async def generate(self, prompt, system_prompt=None, temperature=0.3, max_tokens=None):
                seen["system"], seen["prompt"] = system_prompt, prompt
                return alex("Explain ACID.", "primary", TX, "acid properties")
        iv = Interview()
        with mock.patch.object(settings, "COVERAGE_ENGINE_ENABLED", enabled), \
                mock.patch.object(engine, "get_llm_client", return_value=Capture()):
            import asyncio
            asyncio.run(engine.get_next_question(iv.session))
        return seen, iv

    def test_21_feature_off_prompt_and_state_unchanged(self):
        from mockinterviews.ai_interview import prompts
        seen, iv = self.capture(False)
        self.assertEqual(seen["system"], prompts.MASTER_INTERVIEWER_SYSTEM_PROMPT)
        self.assertNotIn('"assessment"', seen["prompt"])
        self.assertNotIn("assessment_plan", iv.session)
        self.assertNotIn("assessment_status", iv.session)

    def test_feature_on_adds_rules_and_state(self):
        from mockinterviews.ai_interview import prompts
        seen, iv = self.capture(True)
        self.assertTrue(seen["system"].endswith(prompts.ASSESSMENT_PLAN_PROMPT_SECTION))
        self.assertIn('"slots_planned"', seen["prompt"])


class TimeTests(unittest.TestCase):
    @on
    def test_wrap_up_still_allows_closing_questions(self):
        iv = Interview(30, started_minutes_ago=28)
        q, fake = iv.turn([alex("How do you use AI tools in your work?", ttopic="ai usage", qtype="behavioral")])
        self.assertEqual(len(fake.prompts), 1)
        self.assertIn("AI tools", q["question"])
        self.assertEqual(iv.view()["recommended_action"], "wrap_up")


if __name__ == "__main__":
    unittest.main()
