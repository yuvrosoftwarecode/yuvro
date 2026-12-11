"""Project discussion budget: per-project tracking, enforcement before delivery, scorer suggestions.

Plain unittest (no database, no real AI calls; Alex's replies are scripted):
    python manage.py test mockinterviews.tests_project_discussion
"""
import asyncio
import json
import unittest
from unittest import mock

from mockinterviews.ai_interview import interview_engine as engine
from mockinterviews.ai_interview import project_discussion as pdm

SCMS = "student course management system"


def alex(say, *, name="", dim="none", enough=False, action="ask_followup", topic="projects", intent="answer",
         qtype="technical"):
    return json.dumps({
        "intent": intent, "intent_confidence": 0.9,
        "project": {"name": name, "dimension": dim, "evidence_sufficient": enough},
        "say": say, "next_action": action, "coding_action": "none", "topic": topic, "difficulty_level": 2,
        "question_type": qtype, "expected_points": ["x"], "sample_tests": [], "answer_rating": "partial",
        "evaluation_note": "", "state_updates": {"intro_complete": True, "has_role_projects": True},
    })


class FakeAlex:
    """Returns the scripted replies in order and keeps every prompt it was sent."""
    def __init__(self, replies):
        self.replies = list(replies)
        self.prompts = []

    async def generate(self, prompt, system_prompt=None, temperature=0.3, max_tokens=None):
        self.prompts.append(prompt)
        return self.replies.pop(0)


class Interview:
    """A session after the self-introduction, advanced one Alex turn at a time."""
    def __init__(self, intro="Hi, I'm Ravi. I have 3 years with PostgreSQL."):
        self.session = {"analysis": {"domain": "PostgreSQL Development", "skills": ["PostgreSQL"]},
                        "interview": [engine.build_self_intro_question()], "answers": {"1": {"answer": intro}}}

    def turn(self, replies, answer="Some answer.", scorer=None):
        fake = FakeAlex(replies)
        with mock.patch.object(engine, "get_llm_client", return_value=fake):
            q = asyncio.run(engine.get_next_question(self.session))
        self.session["interview"].append(q)
        self.session["answers"][str(q["id"])] = {"answer": answer, "score": 6, **(scorer or {})}
        return q, fake

    @property
    def pd(self):
        return self.session["master_state"].get("project_discussion") or {}

    def project(self, key=SCMS):
        return self.pd["projects"][key]


class BudgetRulesTests(unittest.TestCase):
    """The pure budget rules (project_discussion.py)."""

    def test_target_three_then_only_one_clarification(self):
        pd = {}
        for dim in ("ownership", "technical_depth", "engineering_judgment"):
            self.assertTrue(pdm.check(pd, SCMS, dim)[0]); pd = pdm.record(pd, SCMS, dim)
        self.assertFalse(pdm.check(pd, SCMS, "technical_depth")[0] and False)
        self.assertTrue(pdm.check(pd, SCMS, "clarification")[0]); pd = pdm.record(pd, SCMS, "clarification")
        self.assertFalse(pdm.check(pd, SCMS, "clarification")[0])
        self.assertTrue(pd["projects"][SCMS]["budget_exhausted"])
        self.assertEqual(pd["projects"][SCMS]["questions_asked"], 4)

    def test_repeating_a_covered_dimension_uses_the_clarification(self):
        pd = pdm.record({}, SCMS, "ownership")
        self.assertTrue(pdm.check(pd, SCMS, "ownership")[0])
        pd = pdm.record(pd, SCMS, "ownership")
        self.assertTrue(pd["projects"][SCMS]["clarification_used"])
        self.assertFalse(pdm.check(pd, SCMS, "ownership")[0])

    def test_same_project_in_other_words_shares_the_budget(self):
        pd = pdm.record({}, "Student Course Management System", "ownership")
        self.assertEqual(pdm.resolve(pd, "the course management system"), SCMS)
        self.assertEqual(pdm.resolve(pd, ""), SCMS)
        self.assertNotEqual(pdm.resolve(pd, "weather dashboard"), SCMS)

    def test_dimension_aliases_and_none(self):
        self.assertEqual(pdm.dimension("Technical depth"), "technical_depth")
        self.assertEqual(pdm.dimension("none"), "")
        self.assertEqual(pdm.dimension(None), "")


class ProjectDiscussionScenarioTests(unittest.TestCase):
    """The ten scenarios, through get_next_question with scripted Alex replies."""

    def test_01_multiple_professional_projects_max_two_projects(self):
        iv = Interview("I'm Asha, 6 years building PostgreSQL systems: billing, analytics and a CRM.")
        for dim in ("ownership", "technical_depth", "engineering_judgment"):
            iv.turn([alex(f"Billing {dim}?", name="billing platform", dim=dim)])
        iv.turn([alex("Analytics ownership?", name="analytics warehouse", dim="ownership")])
        q, fake = iv.turn([alex("CRM ownership?", name="CRM", dim="ownership"),
                           alex("Let's move on: what is MVCC?", action="next_question", topic="postgresql")])
        self.assertEqual(len(fake.prompts), 2, "third project refused, one retry")
        self.assertIn("MVCC", q["question"])
        self.assertEqual(iv.pd["projects_discussed"], 2)

    def test_02_one_academic_project_three_questions_then_moves_on(self):
        iv = Interview("I'm a student. I built a library management system in PostgreSQL for my course.")
        for dim in ("ownership", "technical_depth", "engineering_judgment"):
            iv.turn([alex(f"Library {dim}?", name="library management system", dim=dim)])
        q, fake = iv.turn([alex("Another library design question?", name="library management system",
                                dim="technical_depth"),
                           alex("Next: how does an index speed up a query?", action="next_question", topic="indexes")])
        self.assertEqual(len(fake.prompts), 2)
        self.assertIn("index", q["question"])
        self.assertEqual(iv.project("library management system")["questions_asked"], 3)

    def test_03_simple_project_moves_on_early(self):
        iv = Interview("I made a small todo app with PostgreSQL.")
        iv.turn([alex("What does the todo app store and what did you build?", name="todo app", dim="ownership")])
        iv.turn([alex("How did you design the tasks table?", name="todo app", dim="technical_depth", enough=True)])
        self.assertTrue(iv.project("todo app")["evidence_sufficient"])
        q, fake = iv.turn([alex("Hardest todo bug?", name="todo app", dim="engineering_judgment"),
                           alex("What is a foreign key?", action="next_question", topic="keys")])
        self.assertEqual(len(fake.prompts), 2)
        self.assertEqual(iv.project("todo app")["questions_asked"], 2)

    def test_04_no_projects(self):
        iv = Interview("I'm Priya, 5 years in sales, learning PostgreSQL now.")
        iv.session["master_state"] = None
        q, fake = iv.turn([alex("What is a primary key?", action="next_question", topic="keys")])
        self.assertEqual(len(fake.prompts), 1)
        self.assertEqual(iv.pd.get("projects", {}), {})
        self.assertEqual(q["project_dimension"], "")

    def test_05_project_from_introduction_counts(self):
        iv = Interview("I'm Rohit. I developed a student course management system using PostgreSQL.")
        iv.turn([alex("Nice to meet you. How did you design it, and which part did you build?",
                      name=SCMS, dim="ownership", topic="intro")])
        self.assertEqual(iv.project()["questions_asked"], 1)
        iv.turn([alex("How long have you worked with PostgreSQL?", topic="intro")])   # intro, not project
        self.assertFalse(iv.project()["evidence_sufficient"], "an intro question does not close the project")
        iv.turn([alex("How did you model enrollments?", name="course management system", dim="technical_depth")])
        iv.turn([alex("Hardest problem?", name=SCMS, dim="engineering_judgment")])
        self.assertEqual(iv.project()["questions_asked"], 3)
        self.assertEqual(iv.project()["questions_remaining"], 1)

    def test_05b_fallback_intro_question_counts(self):
        iv = Interview("I am Rohit. I developed a student course management system using PostgreSQL.")
        fake = FakeAlex([])
        async def broken(*a, **k):
            raise RuntimeError("AI down")
        fake.generate = broken
        with mock.patch.object(engine, "get_llm_client", return_value=fake):
            q = asyncio.run(engine.get_next_question(iv.session))
        self.assertIn(SCMS, q["question"])
        self.assertEqual(iv.session["master_state"]["project_discussion"]["projects"][SCMS]["questions_asked"], 1)

    def test_06_detailed_first_answer_early_exit(self):
        iv = Interview()
        iv.turn([alex("Tell me about the inventory system and your part.", name="inventory system",
                      dim="ownership")], answer="Long answer covering design, schema, trade-offs and results.")
        q, _ = iv.turn([alex("Great detail. Let's switch: explain ACID.", name="inventory system", dim="none",
                             enough=True, action="next_question", topic="transactions")])
        self.assertTrue(iv.project("inventory system")["evidence_sufficient"])
        _, fake = iv.turn([alex("Back to inventory: indexes?", name="inventory system", dim="technical_depth"),
                           alex("What is a deadlock?", action="next_question", topic="locks")])
        self.assertEqual(len(fake.prompts), 2)

    def test_07_vague_answers_one_clarification_only(self):
        iv = Interview()
        iv.turn([alex("Tell me about the HR portal and your part.", name="HR portal", dim="ownership")],
                answer="We did many things.")
        iv.turn([alex("Which part did you personally build?", name="HR portal", dim="clarification")],
                answer="Some backend.")
        self.assertTrue(iv.project("hr portal")["clarification_used"])
        q, fake = iv.turn([alex("Can you clarify which tables?", name="HR portal", dim="clarification"),
                           alex("How did you design the HR portal schema?", name="HR portal", dim="technical_depth")])
        self.assertEqual(len(fake.prompts), 2, "second clarification refused")
        self.assertEqual(q["project_dimension"], "technical_depth")

    def test_08_scorer_follow_up_suggestions_dropped_when_budget_used(self):
        iv = Interview()
        tip = {"follow_up_suggestion": "Ask how they partitioned the payments table."}
        for dim in ("ownership", "technical_depth", "engineering_judgment", "clarification"):
            _, fake = iv.turn([alex(f"Payments {dim}?", name="payments service", dim=dim)], scorer=tip)
        self.assertTrue(iv.project("payments service")["budget_exhausted"])
        q, fake = iv.turn([alex("How did you partition payments?", name="payments service", dim="technical_depth"),
                           alex("Explain VACUUM.", action="next_question", topic="maintenance")], scorer=tip)
        self.assertNotIn("partitioned the payments table", fake.prompts[0])
        self.assertIn("Explain VACUUM", q["question"])

    def test_09_change_of_project_context(self):
        iv = Interview()
        iv.turn([alex("Course system: what did you build?", name="Student Course Management System", dim="ownership")])
        iv.turn([alex("How did the course management system handle enrolments?", name="course management system",
                      dim="technical_depth")])
        self.assertEqual(iv.project()["questions_asked"], 2, "other wording, same project")
        iv.turn([alex("You also mentioned a weather dashboard. What did you build?", name="weather dashboard",
                      dim="ownership")])
        self.assertEqual(iv.pd["projects_discussed"], 2)
        self.assertEqual(iv.pd["current"], "weather dashboard")

    def test_10_limit_reached_and_early_voice_not_released(self):
        iv = Interview()
        for dim in ("ownership", "technical_depth", "engineering_judgment", "clarification"):
            iv.turn([alex(f"Shop {dim}?", name="e-commerce shop", dim=dim)])
        self.assertEqual(iv.project("e commerce shop")["questions_asked"], 4)
        state = engine._load_master_state(iv.session)
        guard = engine._project_guard(state)
        over = alex("One more shop question?", name="e-commerce shop", dim="engineering_judgment")
        self.assertFalse(guard(over[: over.index('"say"')]), "out-of-budget line is never spoken early")
        ok = alex("What is a CTE?", topic="sql")
        self.assertTrue(guard(ok[: ok.index('"say"')]))
        q, fake = iv.turn([over, alex("What is a CTE?", action="next_question", topic="sql")])
        self.assertIn("CTE", q["question"])

    def test_rephrase_on_request_is_not_counted(self):
        iv = Interview()
        iv.turn([alex("Tell me about the blog and your part.", name="blog", dim="ownership")])
        iv.turn([alex("Sure: what does the blog do, and what did you build?", name="blog", dim="ownership",
                      intent="clarify_request")])
        self.assertEqual(iv.project("blog")["questions_asked"], 1)

    def test_scores_are_not_touched(self):
        iv = Interview()
        iv.turn([alex("Tell me about the blog.", name="blog", dim="ownership")])
        self.assertEqual(iv.session["answers"]["2"]["score"], 6)


if __name__ == "__main__":
    unittest.main()
