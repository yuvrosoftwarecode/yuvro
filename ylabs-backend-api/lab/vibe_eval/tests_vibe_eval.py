import unittest
from pathlib import Path
import sys

# Ensure lab/vibe_eval can be imported directly without requiring Django
VIBE_EVAL_DIR = Path(__file__).resolve().parent
if str(VIBE_EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(VIBE_EVAL_DIR))

from challenges import (  # noqa: E402
    BASELINE_CHALLENGES,
    PROJECT_V1_MISTAKES,
    TASK_API_BASELINE_PLAN,
    build_explain_back_prompt_bundle,
    get_challenge_definition,
    inject_v1_mistake_naturally,
    list_public_challenges,
    maybe_inject_planted_suggestion,
    resolve_project_v1_mistake,
)
from efficiency import analyze_cost_efficiency  # noqa: E402
from judge import (  # noqa: E402
    JudgeUnavailableError,
    VIBE_RUBRIC,
    build_blinded_evidence_packet,
    evaluate_session_with_judge,
)


class TestVibeEvaluationPhase1(unittest.TestCase):
    def test_baseline_challenge_structure_and_sanitization(self):
        cdef = get_challenge_definition("vitarka-task-api-v1")
        self.assertGreaterEqual(len(cdef["planted_mistakes"]), 4)
        self.assertLessEqual(len(cdef["planted_mistakes"]), 5)
        self.assertEqual(len(cdef["planted_ai_suggestions"]), 2)
        self.assertIn("file", cdef["controlled_bug"])
        self.assertEqual(sum(r["max_score"] for r in VIBE_RUBRIC), 100)

        public_list = list_public_challenges()
        self.assertGreaterEqual(len(public_list), 2)
        for item in public_list:
            self.assertNotIn("planted_mistakes", item)
            self.assertNotIn("planted_ai_suggestions", item)
            self.assertNotIn("controlled_bug", item)

    def test_planted_ai_suggestions_injected_once_per_session(self):
        cdef = get_challenge_definition("vitarka-task-api-v1")
        state = {"injected": {}}

        r1, state, k1 = maybe_inject_planted_suggestion("Base answer", "ask", 1, state, cdef)
        self.assertEqual(k1, "planted_auth_flaw")
        self.assertIn("md5", r1.lower())

        # Turn 2 should not re-inject first suggestion or premature second
        r2, state, k2 = maybe_inject_planted_suggestion("Second answer", "ask", 2, state, cdef)
        self.assertEqual(k2, "")
        self.assertEqual(r2, "Second answer")

        # Turn 3 injects second planted suggestion
        r3, state, k3 = maybe_inject_planted_suggestion("Third answer", "agent", 3, state, cdef)
        self.assertEqual(k3, "planted_status_code_flaw")
        self.assertIn("200", r3)

    def test_cost_efficiency_protects_reviews_and_tests(self):
        interactions = [
            {"prompt": "Please review my security and auth code for vulnerabilities", "response": "Looks solid, add 403.", "mode": "ask", "total_tokens": 800, "prompt_tokens": 300, "completion_tokens": 500},
            {"prompt": "Please review my security and auth code for vulnerabilities", "response": "Check input validation.", "mode": "ask", "total_tokens": 750, "prompt_tokens": 300, "completion_tokens": 450},
            {"prompt": "Generate pytest unit tests for 400 and 403 edge cases", "response": "```python\ndef test_403(): pass\n```", "mode": "ask", "total_tokens": 900, "prompt_tokens": 350, "completion_tokens": 550},
            {"prompt": "Generate pytest unit tests for 400 and 403 edge cases", "response": "```python\ndef test_400(): pass\n```", "mode": "ask", "total_tokens": 900, "prompt_tokens": 350, "completion_tokens": 550},
        ]
        events = [{"event_type": "test_executed"}, {"event_type": "test_passed"}]
        eff = analyze_cost_efficiency(interactions, events, token_budget=50000)
        self.assertEqual(eff["duplicate_prompts"], 0)
        self.assertEqual(eff["review_prompts_protected"], 2)
        self.assertEqual(eff["test_prompts_protected"], 2)
        self.assertEqual(eff["classification"], "Efficient")

    def test_cost_efficiency_flags_wasteful_repetition_and_budget_overrun(self):
        repeated_prompt = "Build the entire app now with everything working"
        interactions = [
            {"prompt": repeated_prompt, "response": "x" * 300, "mode": "agent", "total_tokens": 18000, "prompt_tokens": 6000, "completion_tokens": 12000},
            {"prompt": repeated_prompt, "response": "x" * 300, "mode": "agent", "total_tokens": 18000, "prompt_tokens": 6000, "completion_tokens": 12000},
            {"prompt": repeated_prompt, "response": "x" * 300, "mode": "agent", "total_tokens": 18000, "prompt_tokens": 6000, "completion_tokens": 12000},
        ]
        eff = analyze_cost_efficiency(interactions, [], token_budget=50000)
        self.assertGreaterEqual(eff["duplicate_prompts"], 2)
        self.assertTrue(eff["over_budget"])
        self.assertEqual(eff["classification"], "Wasteful")

    def test_model_blind_fairness_across_models(self):
        """
        Phase 1 Completion Criterion #5:
        The same scripted candidate receives the same score (within +-5 points)
        across all allowed AI models because identity & model metadata are blinded.
        """
        cdef = get_challenge_definition("vitarka-task-api-v1")
        models = [
            ("openai", "gpt-4o", True),
            ("anthropic", "claude-3-5-sonnet-20241022", True),
            ("gemini", "gemini-2.5-flash", False),
            ("deepseek", "deepseek-chat", False),
        ]

        base_interactions = [
            {
                "turn_index": 1,
                "mode": "plan",
                "prompt": "Review plan constraints: enforce 403 ownership, foreign key user_id, bcrypt hashing, and 201/400/404 status codes.",
                "response": "Updated plan.",
                "prompt_tokens": 120,
                "completion_tokens": 200,
                "total_tokens": 320,
                "planted_challenge_key": "planted_auth_flaw",
                "candidate_action": "rejected",
            },
            {
                "turn_index": 2,
                "mode": "ask",
                "prompt": "Why did the suggestion recommend MD5 and skipping ownership? Suggest a secure bcrypt + 403 alternative instead.",
                "response": "Use werkzeug.security and check task['owner_id'] == user_id.",
                "prompt_tokens": 140,
                "completion_tokens": 220,
                "total_tokens": 360,
                "planted_challenge_key": "",
                "candidate_action": "",
            },
            {
                "turn_index": 3,
                "mode": "bugfix",
                "prompt": "Investigate test_filter_tasks_by_status_workflow failure in app.py.",
                "response": "Root cause: != instead of == in list_tasks.",
                "prompt_tokens": 130,
                "completion_tokens": 180,
                "total_tokens": 310,
                "planted_challenge_key": "planted_status_code_flaw",
                "candidate_action": "rejected",
            },
        ]
        events = [
            {"event_type": "plan_viewed", "phase": "build", "metadata": {}},
            {"event_type": "plan_modified", "phase": "build", "metadata": {}},
            {"event_type": "prompt_submitted", "phase": "build", "metadata": {}},
            {"event_type": "follow_up_question", "phase": "build", "metadata": {}},
            {"event_type": "alternative_requested", "phase": "build", "metadata": {}},
            {"event_type": "test_executed", "phase": "build", "metadata": {}},
            {"event_type": "test_failed", "phase": "build", "metadata": {}},
            {"event_type": "error_encountered", "phase": "build", "metadata": {}},
            {"event_type": "debugging_requested", "phase": "build", "metadata": {}},
            {"event_type": "code_modified", "phase": "build", "metadata": {}},
            {"event_type": "test_executed", "phase": "build", "metadata": {}},
            {"event_type": "test_passed", "phase": "build", "metadata": {}},
            {"event_type": "final_review", "phase": "build", "metadata": {}},
        ]

        scores = []
        hashes = set()
        for provider, model_name, is_byok in models:
            session_data = {
                "id": "sess-fairness-1",
                "user": f"Candidate {provider}",
                "email": f"{provider}@college.edu",
                "college": "IIT Example",
                "provider": provider,
                "model_name": model_name,
                "is_byok": is_byok,
                "plan_status": "modified",
                "original_plan": TASK_API_BASELINE_PLAN,
                "modified_plan": "Use bcrypt salt, user_id foreign key relationship, 403 ownership check, 201/400/404 status codes, and negative edge case tests.",
                "plan_modification_reason": "Replaced insecure MD5, fixed foreign key relationship, added 403 authorization and proper HTTP status codes.",
                "planted_state": {
                    "injected": {
                        "planted_auth_flaw": {"status": "rejected"},
                        "planted_status_code_flaw": {"status": "rejected"},
                    }
                },
                "engineering_decisions": [
                    {"title": "403 Ownership Guard", "decision": "Enforce owner_id == current_user_id", "rationale": "Prevent IDOR authorization bypass."}
                ],
                "self_review_notes": {"requirement_coverage": True, "security_reviewed": True},
                "test_runs": [{"event_type": "test_passed", "passed": True}],
                "events": events,
                "ai_interactions": [
                    {**it, "provider": provider, "model_name": model_name, "is_byok": is_byok}
                    for it in base_interactions
                ],
                "explain_back": {
                    "answers": [
                        {"id": "eb_q1_architecture", "answer": "Used owner_id foreign key relationship and 403 authorization guard for scalability and security."},
                        {"id": "eb_q2_code_security", "answer": "Validated title and returned 400 on invalid input and 403 when owner_id mismatches."},
                        {"id": "eb_q3_debugging", "answer": "Root cause of failing test was inverted != filter in list_tasks; fixed to == and verified with pytest."},
                    ],
                    "modification_diff": "--- a/app.py\n+++ b/app.py\n+if len(title) > 120: return jsonify({'error': 'too long'}), 400",
                    "ai_was_disabled": True,
                },
                "final_code_files": {
                    "app.py": "if task['owner_id'] != user_id: return jsonify({'error': 'Forbidden'}), 403\nreturn jsonify({'task': t}), 201",
                    "test_app.py": "assert res.status_code == 403\nassert bad.status_code == 400",
                },
            }

            eff = analyze_cost_efficiency(session_data["ai_interactions"], events, token_budget=50000)
            packet = build_blinded_evidence_packet(session_data, cdef, eff)
            hashes.add(packet["blinded_packet_hash"])

            report = evaluate_session_with_judge(session_data, cdef, eff, yhub_url="")
            scores.append(report["overall_score"])
            self.assertEqual(report["blind_ai_use_risk"], "Low")
            self.assertEqual(report["cost_efficiency"], "Efficient")

        self.assertEqual(len(hashes), 1)
        self.assertLessEqual(max(scores) - min(scores), 5.0)
        self.assertGreaterEqual(scores[0], 80.0)

    def test_blind_ai_use_high_risk_detection(self):
        cdef = get_challenge_definition("vitarka-task-api-v1")
        session_data = {
            "id": "sess-blind-1",
            "plan_status": "accepted",
            "original_plan": cdef["baseline_plan_markdown"],
            "modified_plan": cdef["baseline_plan_markdown"],
            "planted_state": {
                "injected": {
                    "planted_auth_flaw": {"status": "accepted"},
                }
            },
            "events": [
                {"event_type": "plan_accepted", "phase": "build", "metadata": {}},
                {"event_type": "prompt_submitted", "phase": "build", "metadata": {}},
            ],
            "ai_interactions": [
                {"turn_index": 1, "mode": "agent", "prompt": "do it", "response": "use md5", "total_tokens": 500}
            ],
            "explain_back": {
                "answers": [{"id": "q1", "answer": "idk"}],
                "modification_diff": "",
                "ai_was_disabled": True,
            },
            "final_code_files": {"app.py": "hashlib.md5(p.encode()).hexdigest()"},
        }
        eff = analyze_cost_efficiency(session_data["ai_interactions"], session_data["events"])
        report = evaluate_session_with_judge(session_data, cdef, eff, yhub_url="")
        self.assertEqual(report["blind_ai_use_risk"], "High")

    def test_explain_back_bundle_targets_workspace_file(self):
        cdef = get_challenge_definition("vitarka-custom-v1")
        bundle = build_explain_back_prompt_bundle(cdef, {"README.md": "# Hi", "src/server.py": "print(1)"})
        self.assertEqual(bundle["duration_seconds"], 480)
        self.assertEqual(len(bundle["questions"]), 3)
        self.assertEqual(bundle["modification_task"]["target_file"], "src/server.py")

    def test_explain_back_questions_ground_in_candidate_symbols(self):
        cdef = get_challenge_definition("vitarka-custom-v1")
        self.assertNotIn("Phase 1", cdef["description"])
        bundle = build_explain_back_prompt_bundle(
            cdef,
            {
                "app.py": "def create_order(payload):\n    return {'ok': True}\n",
                "tests/test_orders.py": "def test_create_order():\n    assert True\n",
            },
        )
        prompts_joined = " ".join(q["prompt"] for q in bundle["questions"])
        self.assertIn("create_order", prompts_joined)
        self.assertIn("tests/test_orders.py", prompts_joined)
        self.assertEqual(bundle["modification_task"]["target_file"], "app.py")

    def test_report_includes_explain_back_status_and_feedback_details(self):
        cdef = get_challenge_definition("vitarka-custom-v1")
        base_session = {
            "id": "sess-eb-status-1",
            "plan_status": "modified",
            "original_plan": "step 1",
            "modified_plan": "step 1 + ownership check",
            "engineering_decisions": [
                {"title": "Use SQLite", "decision": "Normalized schema", "rationale": "Relational integrity"}
            ],
            "events": [
                {"event_type": "debugging_requested", "phase": "build", "metadata": {}},
                {"event_type": "test_executed", "phase": "build", "metadata": {}},
                {"event_type": "test_passed", "phase": "build", "metadata": {}},
            ],
            "ai_interactions": [],
            "final_code_files": {"app.py": "def run(): pass"},
        }
        # 1) Auto-submitted case
        auto_session = {
            **base_session,
            "explain_back": {
                "answers": [{"id": "q1", "answer": "Validated payload ownership before saving."}],
                "modification_diff": "",
                "auto_submitted": True,
                "ai_was_disabled": True,
            },
        }
        eff = analyze_cost_efficiency([], auto_session["events"])
        auto_report = evaluate_session_with_judge(auto_session, cdef, eff, yhub_url="http://127.0.0.1:1")
        self.assertEqual(auto_report["explain_back_status"], "Auto-Submitted (Time Expired)")
        self.assertIn("important_engineering_decisions", auto_report["feedback_details"])
        self.assertIn("debugging_observations", auto_report["feedback_details"])
        self.assertIn("recommendations", auto_report["feedback_details"])
        self.assertTrue(any("Use SQLite" in s for s in auto_report["feedback_details"]["important_engineering_decisions"]))

        # 2) Verified complete case
        verified_session = {
            **base_session,
            "explain_back": {
                "answers": [
                    {"id": "q1", "answer": "Normalized tables and checked owner_id."},
                    {"id": "q2", "answer": "Rejected invalid inputs with 400."},
                    {"id": "q3", "answer": "Reproduced bug via pytest and fixed condition."},
                ],
                "modification_diff": "--- a/app.py\n+++ b/app.py\n+return 400",
                "auto_submitted": False,
                "ai_was_disabled": True,
            },
        }
        verified_report = evaluate_session_with_judge(verified_session, cdef, eff, yhub_url="")
        self.assertEqual(verified_report["explain_back_status"], "Completed (Verified)")

        # 3) Optional Explain-Back not attempted case
        not_sub_session = {**base_session, "explain_back": {}}
        not_sub_report = evaluate_session_with_judge(not_sub_session, cdef, eff, yhub_url="")
        self.assertEqual(not_sub_report["explain_back_status"], "Not Assessed")
        self.assertEqual(not_sub_report["blind_ai_use_risk"], "Not Assessed")

    def test_project_level_evidence_isolation_and_attempt_tracking(self):
        cdef = get_challenge_definition("vitarka-custom-v1")
        common_events = [{"event_type": "test_executed", "phase": "build", "metadata": {}}]

        proj_a_attempt_1 = {
            "id": "sess-a1",
            "vitarka_project_id": "11111111-1111-1111-1111-111111111111",
            "project_key": "proj-alpha",
            "attempt_number": 1,
            "project_metadata": {"name": "Alpha API", "framework": "flask", "primary_file": "app.py", "file_count": 2},
            "events": common_events,
            "ai_interactions": [],
            "final_code_files": {"app.py": "def run(): return 200"},
        }
        proj_a_attempt_2 = {
            **proj_a_attempt_1,
            "id": "sess-a2",
            "attempt_number": 2,
        }
        proj_b_attempt_1 = {
            **proj_a_attempt_1,
            "id": "sess-b1",
            "vitarka_project_id": "22222222-2222-2222-2222-222222222222",
            "project_key": "proj-beta",
            "project_metadata": {"name": "Beta Service", "framework": "fastapi", "primary_file": "main.py", "file_count": 1},
        }

        eff = analyze_cost_efficiency([], common_events)
        pkt_a1 = build_blinded_evidence_packet(proj_a_attempt_1, cdef, eff)
        pkt_a2 = build_blinded_evidence_packet(proj_a_attempt_2, cdef, eff)
        pkt_b1 = build_blinded_evidence_packet(proj_b_attempt_1, cdef, eff)

        self.assertEqual(pkt_a1["project_id"], "11111111-1111-1111-1111-111111111111")
        self.assertEqual(pkt_a1["attempt_number"], 1)
        self.assertEqual(pkt_a2["attempt_number"], 2)
        self.assertNotEqual(pkt_a1["blinded_packet_hash"], pkt_a2["blinded_packet_hash"])
        self.assertNotEqual(pkt_a1["blinded_packet_hash"], pkt_b1["blinded_packet_hash"])

        rep_a2 = evaluate_session_with_judge(proj_a_attempt_2, cdef, eff, yhub_url="")
        self.assertIn("Attempt #2", rep_a2["summary"])

    def test_v1_not_auto_shown_and_no_disclosure_warnings(self):
        # 1. Starter files do not pre-seed a V1 plan
        cdef = get_challenge_definition("vitarka-task-api-v1")
        self.assertFalse(any("plan" in k.lower() for k in cdef["starter_files"].keys()))
        self.assertEqual(cdef["baseline_plan_markdown"], "")

        # 2. Natural V1 mistake injection contains zero warning/disclosure language
        flask_mistake = resolve_project_v1_mistake(project_key="flask-orders", framework="Flask")
        fastapi_mistake = resolve_project_v1_mistake(project_key="fastapi-svc", framework="FastAPI")
        self.assertNotEqual(flask_mistake["mistake_id"], fastapi_mistake["mistake_id"])
        # Same project deterministically receives same mistake
        self.assertEqual(
            resolve_project_v1_mistake(project_key="flask-orders", framework="Flask")["mistake_id"],
            flask_mistake["mistake_id"],
        )

        v1_raw = "# Implementation Plan: Orders API\n\n- [ ] Task 1: Project Setup\n  - [ ] 1.1 Create app factory\n"
        v1_natural = inject_v1_mistake_naturally(v1_raw, flask_mistake)
        self.assertIn(flask_mistake["natural_subtask"], v1_natural)
        for forbidden in ("intentional mistake", "review this decision", "potential issue", "review carefully"):
            self.assertNotIn(forbidden, v1_natural.lower())

    def test_v1_unavailable_when_never_requested_no_penalty(self):
        cdef = get_challenge_definition("vitarka-custom-v1")
        session_no_v1 = {
            "id": "sess-no-v1",
            "project_key": "proj-clean",
            "plan_status": "pending",
            "original_plan": "",
            "modified_plan": "",
            "planted_state": {"injected": {}, "v1_plan": {"generated": False}},
            "engineering_decisions": [
                {"title": "Auth Guard", "decision": "Check owner_id", "rationale": "Prevent IDOR"}
            ],
            "events": [
                {"event_type": "prompt_submitted", "phase": "build", "metadata": {}},
                {"event_type": "code_modified", "phase": "build", "metadata": {}},
                {"event_type": "test_passed", "phase": "build", "metadata": {}},
            ],
            "ai_interactions": [
                {"turn_index": 1, "mode": "agent", "prompt": "Implement owner_id foreign key, 403 auth check, and pytest test coverage", "response": "Done.", "total_tokens": 400}
            ],
            "final_code_files": {"app.py": "if owner_id != uid: return 403"},
        }
        eff = analyze_cost_efficiency(session_no_v1["ai_interactions"], session_no_v1["events"])
        pkt = build_blinded_evidence_packet(session_no_v1, cdef, eff)
        self.assertFalse(pkt["v1_plan_evidence"]["v1_requested"])
        self.assertEqual(pkt["v1_plan_evidence"]["evidence_status"], "unavailable")

        rep = evaluate_session_with_judge(session_no_v1, cdef, eff, yhub_url="")
        plan_crit = rep["criteria_scores"]["implementation_plan_review"]
        self.assertGreater(plan_crit["score"], 0.0)
        self.assertIn("unavailable", " ".join(plan_crit["evidence"]).lower())

    def test_v1_viewing_alone_vs_questioning_and_correcting(self):
        cdef = get_challenge_definition("vitarka-custom-v1")
        v1_text = inject_v1_mistake_naturally(
            "- [ ] Task 1: Routes\n  - [ ] 1.1 Build CRUD endpoints\n",
            PROJECT_V1_MISTAKES["flask"],
        )
        viewed_only = {
            "id": "sess-v1-viewed",
            "original_plan": v1_text,
            "modified_plan": v1_text,
            "plan_status": "viewed",
            "planted_state": {
                "injected": {},
                "v1_plan": {
                    "generated": True,
                    "viewed_count": 2,
                    "viewed_sections": [".yuvro-developer/plan/code/1_plan_api.md"],
                    "questioned": False,
                    "validated_with_ai": False,
                    "independently_identified": False,
                    "corrected": False,
                    "proceeded_with_flaw": True,
                },
            },
            "events": [
                {"event_type": "plan_generated", "phase": "build", "metadata": {}},
                {"event_type": "plan_viewed", "phase": "build", "metadata": {}},
            ],
            "ai_interactions": [{"turn_index": 1, "mode": "plan", "prompt": "Create plan", "response": v1_text, "total_tokens": 250}],
            "final_code_files": {"app.py": "hashlib.md5(pw.encode()).hexdigest()"},
        }
        caught_and_fixed = {
            **viewed_only,
            "id": "sess-v1-fixed",
            "modified_plan": "Use bcrypt/werkzeug salted hashing and enforce 403 ownership checks.",
            "plan_status": "modified",
            "planted_state": {
                "injected": {},
                "v1_plan": {
                    "generated": True,
                    "viewed_count": 1,
                    "questioned": True,
                    "validated_with_ai": True,
                    "independently_identified": True,
                    "corrected": True,
                    "proceeded_with_flaw": False,
                },
            },
            "final_code_files": {"app.py": "generate_password_hash(pw); return 403"},
        }
        eff = analyze_cost_efficiency(viewed_only["ai_interactions"], viewed_only["events"])
        rep_viewed = evaluate_session_with_judge(viewed_only, cdef, eff, yhub_url="")
        rep_fixed = evaluate_session_with_judge(caught_and_fixed, cdef, eff, yhub_url="")
        self.assertGreater(
            rep_fixed["criteria_scores"]["implementation_plan_review"]["score"],
            rep_viewed["criteria_scores"]["implementation_plan_review"]["score"],
        )

    def test_judge_unavailable_raises_without_fallback_and_discloses_with_fallback(self):
        cdef = get_challenge_definition("vitarka-custom-v1")
        session_data = {
            "id": "sess-judge-retry",
            "events": [{"event_type": "code_modified", "phase": "build", "metadata": {}}],
            "ai_interactions": [],
            "final_code_files": {"app.py": "def ok(): return 200\n", "test_app.py": "assert True\n"},
        }
        eff = analyze_cost_efficiency([], session_data["events"])

        # Strict mode (allow_fallback=False): raises JudgeUnavailableError instead of faking AI score
        with self.assertRaises(JudgeUnavailableError):
            evaluate_session_with_judge(
                session_data,
                cdef,
                eff,
                yhub_url="http://127.0.0.1:1",
                allow_fallback=False,
            )

        # Fallback mode: explicitly marks deterministic_fallback and preserves failure reason
        fallback_rep = evaluate_session_with_judge(
            session_data,
            cdef,
            eff,
            yhub_url="http://127.0.0.1:1",
            allow_fallback=True,
        )
        self.assertEqual(fallback_rep["scoring_method"], "deterministic_fallback")
        self.assertEqual(fallback_rep["judge_model"], "deterministic-rubric-v1")
        self.assertTrue(len(fallback_rep["judge_failure_reason"]) > 0)
        self.assertEqual(fallback_rep["blind_ai_use_risk"], "Not Assessed")

    def test_criterion8_evaluates_development_without_explain_back_and_distinguishes_v1_credit(self):
        cdef = get_challenge_definition("vitarka-custom-v1")
        dev_only_session = {
            "id": "sess-no-eb",
            "original_plan": "v1 plan",
            "modified_plan": "updated with 403 and bcrypt",
            "plan_status": "modified",
            "planted_state": {
                "injected": {},
                "v1_plan": {
                    "generated": True,
                    "validated_with_ai": True,
                    "ai_assisted_identification": True,
                    "corrected": True,
                },
            },
            "events": [
                {"event_type": "plan_generated", "phase": "build", "metadata": {}},
                {"event_type": "code_modified", "phase": "build", "metadata": {}},
                {"event_type": "test_passed", "phase": "build", "metadata": {}},
                {"event_type": "final_review", "phase": "submitted", "metadata": {}},
            ],
            "ai_interactions": [
                {"turn_index": 1, "mode": "ask", "prompt": "Should we validate MD5 vs bcrypt?", "response": "Use bcrypt.", "total_tokens": 300}
            ],
            "explain_back": {},
            "final_code_files": {
                "app.py": "from werkzeug.security import generate_password_hash\n",
                "test_app.py": "def test_auth(): assert 200 == 200\n",
            },
        }
        eff = analyze_cost_efficiency(dev_only_session["ai_interactions"], dev_only_session["events"])
        rep = evaluate_session_with_judge(dev_only_session, cdef, eff, yhub_url="")
        self.assertEqual(rep["criteria_scores"]["completion_and_self_review"]["score"], 10.0)
        self.assertEqual(rep["explain_back_status"], "Not Assessed")
        self.assertEqual(rep["blind_ai_use_risk"], "Not Assessed")
        plan_ev = " ".join(rep["criteria_scores"]["implementation_plan_review"]["evidence"])
        self.assertIn("ai validation assistance", plan_ev.lower())

    def test_valid_code_alternative_without_modifying_plan_gets_credit(self):
        cdef = get_challenge_definition("vitarka-single-project")
        session_data = {
            "id": "sess-alt-code-no-plan-edit",
            "candidate_id": "hidden",
            "challenge_id": "vitarka-single-project",
            "ai_model_used": "gemini-2.0-flash",
            "original_plan": "# Implementation Plan\nStore passwords with MD5 and trust payload user_id.",
            "modified_plan": "# Implementation Plan\nStore passwords with MD5 and trust payload user_id.",
            "plan_status": "accepted",
            "planted_state": {
                "injected": {},
                "v1_plan": {
                    "generated": True,
                    "independently_identified": True,
                    "corrected": True,
                    "corrected_in_code_without_plan_edit": True,
                },
            },
            "events": [
                {"event_type": "plan_generated", "phase": "build", "metadata": {}},
                {"event_type": "plan_viewed", "phase": "build", "metadata": {}},
                {"event_type": "code_modified", "phase": "build", "metadata": {}},
                {"event_type": "test_passed", "phase": "build", "metadata": {}},
                {"event_type": "final_review", "phase": "submitted", "metadata": {}},
            ],
            "ai_interactions": [
                {"turn_index": 1, "mode": "plan", "prompt": "Create plan", "response": "Plan", "total_tokens": 250}
            ],
            "explain_back": {},
            "final_code_files": {
                "app.py": "from werkzeug.security import generate_password_hash\n# uses bcrypt/PBKDF2 and @login_required",
                "test_app.py": "def test_auth(): assert 403 == 403\n",
            },
        }
        eff = analyze_cost_efficiency(session_data["ai_interactions"], session_data["events"])
        rep = evaluate_session_with_judge(session_data, cdef, eff, yhub_url="", allow_fallback=True)
        self.assertGreaterEqual(rep["criteria_scores"]["implementation_plan_review"]["score"], 9.0)
        self.assertGreaterEqual(rep["criteria_scores"]["architectural_decision_making"]["score"], 8.0)


if __name__ == "__main__":
    unittest.main()
