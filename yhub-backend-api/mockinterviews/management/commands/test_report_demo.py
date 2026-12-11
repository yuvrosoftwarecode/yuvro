"""TEST mock interview only: create sample finished attempts (a weaker attempt 1 and a passing attempt 2) for one
learner, so the report, Your progress, All attempts and the 80% certificate can be checked without sitting the
interview twice.

    python manage.py test_report_demo --user you@example.com [--interview "React.js Development"]

The answers and their marks are fixed sample data; everything else (ratings, points, scores, band, labels, skill
areas, certificate, progress) is worked out by the real Scoring Engine and Report Generator code. The report text
uses the real AI step when it is reachable, otherwise the plain fallback text. Nothing in the real interview is used.
"""
import time

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db.models import Q

# (topic, type, scenario, [(qid, kind, target, question, must_have points, depth points)])
TOPICS = [
    ("JavaScript in practice", "concept", "", [
        ("q1", "concept", "C1", "How does a closure help when you attach an event handler inside a loop?",
         ["the handler keeps access to the variables from where it was created", "using let gives each loop step its own variable"],
         ["a closure over a large object can keep that memory alive"]),
        ("q2", "concept", "C2", "What is the difference between == and === in JavaScript, and which would you use?",
         ["=== compares value and type without converting", "== converts types before comparing, which can surprise you"],
         ["null == undefined is the one case people use on purpose"]),
        ("c3a", "follow_up", "C3", "When would you use map instead of forEach on an array?",
         ["map returns a new array with the changed items", "forEach is only for side effects and returns nothing"], []),
    ]),
    ("Hooks in depth", "scenario", "A food delivery app shows a restaurant's menu that loads when the page opens.", [
        ("core", "core", "C1-C3", "How would you load the menu when the page opens without loading it again on every render?",
         ["load it inside useEffect so it runs after render", "pass an empty dependency array so it runs once",
          "keep the result in state so the screen updates"],
         ["ignore the response if the user leaves before it arrives"]),
        ("c4a", "follow_up", "C4", "What should happen if the user leaves the page before the menu arrives?",
         [], ["return a cleanup function that ignores the late response"]),
        ("c2a", "follow_up", "C2", "When would you add a value to the dependency array?",
         ["when the effect uses a value that can change like the restaurant id", "so the effect runs again when that value changes"], []),
    ]),
    ("State management", "scenario", "A job portal where several pages need the logged-in user's details.", [
        ("core", "core", "C1-C3", "Where would you keep the logged-in user so that several pages can use it?",
         ["put it in a context near the top of the app", "avoid passing it through many levels of props",
          "keep in shared state only what many pages need"],
         ["too much in one context makes every reader render again"]),
        ("c1a", "follow_up", "C1", "Why not keep a copy of the user in every page's own state?",
         ["copies get out of sync when one page updates", "one source of truth keeps the data the same everywhere"], []),
        ("c3a", "follow_up", "C3", "Would you store the number of saved jobs in state, or work it out?",
         ["work it out from the saved jobs list during render", "storing it separately can go out of sync"], []),
    ]),
    ("Forms and API integration", "scenario", "A train ticket booking form sends the passenger details to a server.", [
        ("core", "core", "C1-C3", "How would you handle the passenger form so errors show and the data reaches the server?",
         ["keep the input values in state as controlled inputs", "check the values and show an error next to each field",
          "send the data on submit and handle a failed request"],
         ["disable the button while sending so the form is not sent twice"]),
        ("c3a", "follow_up", "C3", "What would you show the user if the server is down when they submit?",
         ["show a clear error message and keep what they typed", "let them try again"], []),
        ("c2a", "follow_up", "C2", "When would you check each field, while typing or on submit?",
         ["check on submit or when the user leaves a field", "avoid showing errors before the user has finished typing"], []),
    ]),
    ("Rendering and performance basics", "scenario", "A shopping list page has a search box over a long list of products.", [
        ("core", "core", "C1-C3", "The list feels slow when the user types in the search box. How would you find and fix the cause?",
         ["check which components render again using the react profiler", "avoid rendering every list item again on each key press",
          "give each list item a stable key"],
         ["show only the visible rows for very long lists"]),
        ("c1a", "follow_up", "C1", "Why does a stable key on each list item matter?",
         ["react uses the key to match items between renders", "using the index as the key breaks when items move"], []),
        ("c2a", "follow_up", "C2", "When would you use memo on a list item?",
         ["when the item gets the same props most of the time", "to skip rendering items that did not change"], []),
    ]),
]
# Marks per question (one per must-have point, then depth shown) for each attempt.
MARKS = {
    1: [[([1, .5], False), ([1, 1], False), ([1, .5], False)],
        [([1, .5, 1], False), ([], False), ([1, .5], False)],
        [([1, 1, 0], False), ([1, 1], False), ([.5, .5], False)],
        [([1, 1, .5], False), ([1, 0], False), ([1, .5], False)],
        [([1, .5, 1], False), ([1, 1], False), ([.5, 0], False)]],
    2: [[([1, 1], True), ([1, 1], False), ([1, 1], False)],
        [([1, 1, 1], True), ([], True), ([1, 1], False)],
        [([1, 1, 1], True), ([1, 1], False), ([1, 1], False)],
        [([1, 1, 1], True), ([1, 1], False), ([1, .5], False)],
        [([1, 1, 1], True), ([1, 1], False), ([1, 1], False)]],
}
VAGUE = "something like "


def _answer(must, depth, marks, depth_shown):
    parts, form_points = [], []
    for i, (point, m) in enumerate(zip(must, marks)):
        if m >= 1:
            parts.append(point)
            form_points.append({"index": i, "mark": 1, "quote": point, "note": ""})
        elif m > 0:
            vague = VAGUE + " ".join(point.split()[:3])
            parts.append(vague)
            form_points.append({"index": i, "mark": 0.5, "quote": vague, "note": "Named the idea but didn't explain it."})
        else:
            form_points.append({"index": i, "mark": 0, "quote": "", "note": "Not in your answer."})
    form_depth = []
    for i, d in enumerate(depth):
        shown = depth_shown and (i == 0)
        if shown:
            parts.append(d)
        form_depth.append({"index": i, "shown": shown, "quote": d if shown else ""})
    text = "I would say " + ", and ".join(parts) + "." if parts else "I'm not sure about this one."
    return text, {"answer_type": "normal", "points": form_points, "depth": form_depth, "wrong_ideas": [],
                  "missing": [], "possible_read": False}


class Command(BaseCommand):
    help = "TEST: create a weaker attempt 1 and a passing attempt 2 of the test React interview for one learner."

    def add_arguments(self, parser):
        parser.add_argument("--user", required=True, help="email or username of the learner")
        parser.add_argument("--interview", default="React.js", help="part of the mock interview title (default React.js)")
        parser.add_argument("--attempts", default="1,2", help="which sample attempts to create (default 1,2)")

    def handle(self, *args, **opts):
        from ai_assistant.models import AIAgent, ChatMessage, ChatSession, InterviewSession
        from mockinterviews.models import MockInterview, MockInterviewSubmission
        from mockinterviews.test_ai_interview import question_bank as qb, scoring as sc, report as rep

        U = get_user_model()
        user = U.objects.filter(Q(email__iexact=opts["user"]) | Q(username__iexact=opts["user"])).first()
        if not user:
            raise CommandError(f"No user {opts['user']}")
        mi = MockInterview.objects.filter(title__icontains=opts["interview"]).order_by("id").first()
        if not mi:
            raise CommandError(f"No mock interview with '{opts['interview']}' in its title")
        bp, _ = qb.load_blueprint(mi.title)
        if not bp:
            raise CommandError(f"'{mi.title}' has no blueprint")
        agent = AIAgent.objects.filter(name="DeepSeek Flash").first() or AIAgent.objects.first()
        if not agent:
            raise CommandError("No AI agent configured")
        for n in [int(x) for x in str(opts["attempts"]).split(",") if x.strip()]:
            finished = time.time() - (2 - n) * 86400 - 600  # attempt 1 two days ago... attempt 2 ten minutes ago
            cs = ChatSession.objects.create(user=user, ai_agent=agent, title=f"Mock Interview - {mi.title}",
                                            page="mock_interview", context={"role": mi.title})
            isess = InterviewSession.objects.create(user=user, chat_session=cs, role_title=mi.title, role_level="junior",
                                                    difficulty="junior", duration_minutes=30)
            sub = MockInterviewSubmission.objects.create(mock_interview=mi, user=user, chat_session=cs,
                                                         old_chat_session_id=str(cs.id), interview_type="full_ai",
                                                         status=MockInterviewSubmission.STATUS_COMPLETED,
                                                         experience_level="junior", selected_duration=30)
            bank = {"status": "ready", "interview": bp.get("interview"), "version": bp.get("version", 1), "level": "junior",
                    "years": 2.0, "stack": {"language": "JavaScript", "framework": "plain React"}, "order": [t[0] for t in TOPICS],
                    "code": qb.BANK_CODE, "topics": {}, "demo": True}
            plan, scores, transcript = [], {"topics": {}}, [("assistant", "Hello! I'm your AI interviewer today. To start, could you please introduce yourself?"),
                                                           ("user", "Hi, I'm learning React and have built a few small apps.")]
            for ti, (name, ttype, scenario, qs) in enumerate(TOPICS):
                qset = {"scenario": scenario, "follow_ups": [], "questions": [], "easier": [] if ttype == "concept" else {}}
                asked, scored = [], []
                for qi, (qid, kind, target, text, must, depth) in enumerate(qs):
                    q = {"id": qid, "kind": kind, "target": target, "text": text,
                         "key": {"must_have": [{"criterion": "C1", "point": p, "alternatives": [], "concept": ""} for p in must],
                                 "depth": [{"criterion": "C4", "point": p, "alternatives": [], "concept": ""} for p in depth]}}
                    if kind == "core":
                        qset["core"] = q
                    elif kind == "concept":
                        qset["questions"].append(q)
                    else:
                        qset["follow_ups"].append(q)
                    marks, dshown = MARKS[n][ti][qi]
                    answer, form = _answer(must, depth, marks, dshown)
                    slot = {"qid": qid, "kind": kind, "target": target, "text": text, "key": q["key"], "answer": answer, "how": "answer"}
                    scored.append(sc.score_slot(slot, sc.clean_form(form, slot)))
                    asked.append({"qid": qid, "kind": kind, "target": target, "outcomes": ["answer"], "reply": answer})
                    transcript += [("assistant", text), ("user", answer)]
                bank["topics"][name] = {"name": name, "type": ttype, "approved": True, "usable": True, "set": qset,
                                        "criteria": {}, "inputs": {"domain": scenario}}
                plan.append({"name": name, "type": ttype, "status": "done", "asked": asked, "mains": [], "pool": []})
                try:
                    fb = qb.run_on_ai_loop(rep.topic_feedback(name, ttype, scored)).result(timeout=30)
                except Exception:  # noqa: BLE001 - no AI reachable: plain feedback
                    fb = rep._fallback_topic(scored)
                scores["topics"][name] = {"status": "done", "type": ttype, "questions": scored, "feedback": fb,
                                          "skipped_follow_ups": 0, "finished_at": finished, "tries": 1}
            ctx = dict(cs.context or {})
            ctx[qb.BANK_KEY] = bank
            ctx[sc.SCORES_KEY] = dict(scores, version=sc.SCORE_VERSION)
            ChatSession.objects.filter(pk=cs.pk).update(context=ctx)
            isess.state_data = {"topics_phase": {"active": False, "plan": plan, "end_reason": "topics_complete", "level": "junior"},
                                "elapsed_seconds": 1500, "test_report_demo": True}
            isess.save(update_fields=["state_data"])
            for who, text in transcript:
                ChatMessage.objects.create(chat_session=cs, message_type=who, content=text)
            report = rep.build(cs.pk)
            sc.scores_update(cs.pk, lambda d: d.__setitem__("report", report))  # kept even with fallback text (sample data)
            cert = report.get("certificate")
            self.stdout.write(f"Attempt {report['attempt']}: {report['overall']} / 10 ({report['band_label']}), "
                              f"certificate {'YES ' + cert['id'] if cert else 'no'}, text {report['text_source']}, "
                              f"interview session {isess.id}")
        self.stdout.write(f"Open the test interview list, '{mi.title}', and click View report.")
