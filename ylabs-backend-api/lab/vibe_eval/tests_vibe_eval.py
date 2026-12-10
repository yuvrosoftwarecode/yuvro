import unittest
from pathlib import Path
import sys

# Ensure lab/vibe_eval can be imported directly without requiring Django
VIBE_EVAL_DIR = Path(__file__).resolve().parent
if str(VIBE_EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(VIBE_EVAL_DIR))

from challenges import (  # noqa: E402
    BASELINE_CHALLENGES,
    build_explain_back_prompt_bundle,
    get_challenge_definition,
    list_public_challenges,
    maybe_inject_planted_suggestion,
)
from efficiency import analyze_cost_efficiency  # noqa: E402
from judge import (  # noqa: E402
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
                "original_plan": cdef["baseline_plan_markdown"],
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


if __name__ == "__main__":
    unittest.main()
