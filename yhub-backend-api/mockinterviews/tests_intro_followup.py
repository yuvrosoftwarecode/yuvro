"""Fix 1: the first turn after the self-introduction uses what the candidate already said.

Plain unittest: python manage.py test mockinterviews.tests_intro_followup
"""
import unittest

from mockinterviews.ai_interview.intro_analysis import (
    analyse_intro, contextual_intro_fallback, instant_intro_ask, project_name,
)

ROLE, STACK = "PostgreSQL", ["PostgreSQL", "SQL"]
ROHIT = ("I am Rohit. I have 4 years of experience in recruitment, currently working on different roles and recently "
         "I have developed Postgre SQL. uh like I have managed to you know did a project like student course "
         "management system. I developed a student course management system using PostgreSQL to manage student "
         "information.")


class IntroRoutingTests(unittest.TestCase):
    def route(self, text):
        return analyse_intro(text, ROLE, STACK)

    def test_1_relevant_experience_no_project_goes_to_alex(self):
        r = self.route("I have 3 years of experience as a PostgreSQL database administrator, tuning queries.")
        self.assertTrue(r["informative"]); self.assertTrue(r["skill"])

    def test_2_unrelated_domain_uses_instant_split_question(self):
        r = self.route("Hello, I am Priya. I have 5 years of experience in sales and customer support.")
        self.assertFalse(r["informative"])
        ask = instant_intro_ask(ROLE, 5.0)
        self.assertIn("how much of that has involved PostgreSQL", ask)
        self.assertNotIn("Have you built anything", ask)

    def test_3_project_without_years_goes_to_alex(self):
        r = self.route("I'm a final year student. I built a library management system using PostgreSQL.")
        self.assertTrue(r["informative"]); self.assertTrue(r["project"])

    def test_4_experience_and_project_users_case(self):
        r = self.route(ROHIT)
        self.assertTrue(r["informative"]); self.assertTrue(r["skill"]); self.assertTrue(r["project"])
        fallback = contextual_intro_fallback(ROLE, r, ROHIT)
        self.assertIn("student course management system", fallback)
        self.assertNotIn("Have you built anything", fallback)

    def test_5_short_intro_keeps_instant_shortcut(self):
        r = self.route("Hi, I'm Sneha from Hyderabad.")
        self.assertFalse(r["informative"])
        self.assertIn("how long have you been working", instant_intro_ask(ROLE, None))

    def test_6_multiple_projects_and_technologies(self):
        text = "2 years as a backend developer. I built an inventory app on PostgreSQL and a chat service with Redis."
        r = self.route(text)
        self.assertTrue(r["informative"])
        self.assertEqual(project_name(text), "inventory app")

    def test_speech_to_text_spellings_of_the_skill(self):
        for heard in ("Postgre SQL", "Postgres SQL", "postgres", "PostgreSQL"):
            self.assertTrue(self.route(f"I use {heard} daily")["skill"], heard)

    def test_short_skill_names_only_as_whole_words(self):
        self.assertFalse(analyse_intro("I maintain the payroll", "AI Engineering", ["AI"])["skill"])
        self.assertTrue(analyse_intro("I work on AI chatbots", "AI Engineering", ["AI"])["skill"])

    def test_fresher_gets_hands_on_question(self):
        self.assertIn("in a course or on your own", instant_intro_ask(ROLE, 0.0))


if __name__ == "__main__":
    unittest.main()
