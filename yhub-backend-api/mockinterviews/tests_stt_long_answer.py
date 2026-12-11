"""Long-answer fix, backend part: live transcripts for the segment still being spoken.

Plain unittest (no database): python manage.py test mockinterviews.tests_stt_long_answer
"""
import unittest

from mockinterviews.test_stt.transcript_manager import TranscriptManager


class ParkedPartialsTests(unittest.TestCase):
    def test_only_newest_partial_is_parked_and_released_once(self):
        m = TranscriptManager()
        for text in ("I", "I used", "I used Redis"):
            self.assertEqual(m.on_partial("0:0", text), [])       # open segment: nothing released yet
        self.assertEqual(m.parked_count("0:0"), 1)
        self.assertFalse(m.is_committed("0:0"))
        m.on_commit_sent()
        seq, released = m.on_committed("0:0")
        self.assertEqual(seq, 0)
        self.assertEqual([(e["type"], e["text"]) for e in released], [("partial", "I used Redis")])
        self.assertTrue(m.is_committed("0:0"))
        final = m.on_completed("0:0", "I used Redis for caching.")
        self.assertEqual([(e["type"], e["text"]) for e in final], [("final", "I used Redis for caching.")])
        self.assertEqual(m.pending, 0)

    def test_early_final_is_kept_with_newest_partial(self):
        m = TranscriptManager()
        m.on_partial("0:0", "hello")
        m.on_completed("0:0", "hello world")
        m.on_commit_sent()
        _, released = m.on_committed("0:0")
        self.assertEqual([e["type"] for e in released], ["partial", "final"])
        self.assertEqual(released[-1]["text"], "hello world")

    def test_order_is_kept_across_segments(self):
        m = TranscriptManager()
        m.on_partial("0:0", "first")
        m.on_commit_sent(); m.on_committed("0:0")
        m.on_partial("0:1", "second")
        m.on_commit_sent(); m.on_committed("0:1")
        self.assertEqual(m.on_completed("0:1", "second part"), [])  # waits for the earlier segment
        out = m.on_completed("0:0", "first part")
        self.assertEqual([e["text"] for e in out], ["first part", "second part"])

    def test_cleared_segment_drops_parked_events(self):
        m = TranscriptManager()
        m.on_partial("0:0", "noise")
        self.assertEqual(m.drop_parked("0:0"), 1)
        self.assertEqual(m.parked_count("0:0"), 0)


if __name__ == "__main__":
    unittest.main()
