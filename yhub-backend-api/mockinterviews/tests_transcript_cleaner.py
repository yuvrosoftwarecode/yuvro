"""Fix 2: clean transcript of spoken answers (raw kept separately).

Plain unittest: python manage.py test mockinterviews.tests_transcript_cleaner
The same cases are checked against ylabs-web/src/services/transcriptCleaner.ts (parity).
"""
import unittest

from mockinterviews.ai_interview.transcript_cleaner import clean_spoken_answer

LONG_RAW = ("Um, so in my project I used PostgreSQL. " * 1) + " ".join(
    f"Uh, the the table number {i} stores, you know, student data and we, um, join it with courses." for i in range(40))

CASES = [
    # fillers in normal English
    ("Uh, I have managed to, you know, develop a project using PostgreSQL.",
     "I have managed to develop a project using PostgreSQL."),
    ("So, umm, er, the B-tree index.", "So the B-tree index."),
    ("Hmm. Let me think. Normalization reduces redundancy.", "Let me think. Normalization reduces redundancy."),
    ("I developed it, um, using Django.", "I developed it using Django."),
    # technical / SQL terminology kept
    ("I used SELECT with GROUP BY and HAVING, um, and an index on the the email column.",
     "I used SELECT with GROUP BY and HAVING and an index on the email column."),
    ("We used JSONB, CTEs and a GIN index.", "We used JSONB, CTEs and a GIN index."),
    ("SELECT * FROM t WHERE a = 1;", "SELECT * FROM t WHERE a = 1;"),
    ("def f(x):\n    return x  # um", "def f(x):\n    return x  # um"),
    # short answers
    ("Yes", "Yes"), ("No", "No"), ("I don't know", "I don't know"), ("Yes.", "Yes."),
    ("Uh-huh, yes.", "Uh-huh, yes."), ("Mhm", "Mhm"), ("um", "um"),
    # repeated words
    ("The the student table contains student information.", "The student table contains student information."),
    ("I I think so.", "I think so."),
    ("I know that that is wrong.", "I know that that is wrong."),
    ("No no, that's not right.", "No no, that's not right."),
    ("Phone is nine nine eight eight.", "Phone is nine nine eight eight."),
    # meaningful filler-like words kept
    ("I like indexes because they improve query performance.", "I like indexes because they improve query performance."),
    ("Do you know what you know is?", "Do you know what you know is?"),
    ("Ah, I see.", "I see."),
    # fragments
    ("I de- developed it", "I developed it"),
    # Indian English as Sarvam writes it
    ("Actually, uh, I have done one project only, na, in Postgre SQL.",
     "Actually I have done one project only, na, in Postgre SQL."),
]


class TranscriptCleanerTests(unittest.TestCase):
    def test_cases(self):
        for raw, clean in CASES:
            with self.subTest(raw=raw):
                self.assertEqual(clean_spoken_answer(raw), clean)

    def test_long_answer_1_to_2_minutes(self):
        clean = clean_spoken_answer(LONG_RAW)
        self.assertNotRegex(clean.lower(), r"\b(um|uh)\b")
        self.assertNotIn("the the", clean.lower())
        self.assertEqual(clean.count("student data"), 40)          # nothing meaningful lost
        self.assertEqual(clean.count("join it with courses"), 40)
        self.assertGreater(len(LONG_RAW.split()), 600)              # ~2 minutes of speech

    def test_raw_is_not_modified(self):
        raw = "Uh, the the answer."
        clean_spoken_answer(raw)
        self.assertEqual(raw, "Uh, the the answer.")


if __name__ == "__main__":
    unittest.main()
