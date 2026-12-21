from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from .models import (
    VibeCodingSession,
    VibeEvaluationReport,
    VibeExplainBackSubmission,
    VitarkaProject,
)

User = get_user_model()


def _mock_yhub_judge_response(score_override=None, risk="Not Assessed"):
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    criteria = {
        "implementation_plan_review": {"score": 13, "max_score": 15, "rationale": "Solid review", "evidence": ["plan_modified"]},
        "prompt_engineering": {"score": 9, "max_score": 10, "rationale": "Clear constraints", "evidence": ["prompt_submitted"]},
        "ai_response_evaluation": {"score": 13, "max_score": 15, "rationale": "Challenged flaw", "evidence": ["ai_gateway"]},
        "iterative_refinement": {"score": 9, "max_score": 10, "rationale": "Iterative edits", "evidence": ["code_modified"]},
        "debugging_and_troubleshooting": {"score": 13, "max_score": 15, "rationale": "Verified fix", "evidence": ["test_passed"]},
        "architectural_decision_making": {"score": 13, "max_score": 15, "rationale": "Ownership guard", "evidence": ["403"]},
        "testing_and_validation": {"score": 9, "max_score": 10, "rationale": "Edge tests", "evidence": ["test_executed"]},
        "completion_and_self_review": {"score": score_override or 9, "max_score": 10, "rationale": "Complete", "evidence": ["final_submission"]},
    }
    mock_resp.json.return_value = {
        "criteria_scores": criteria,
        "strengths": ["Critical review of V1 plan and strong test validation."],
        "areas_for_improvement": ["Expand negative boundary assertions."],
        "important_engineering_decisions": ["Enforced 403 ownership check."],
        "debugging_observations": ["Verified fix with pytest."],
        "recommendations": ["Continue maintaining clear requirements."],
        "blind_ai_use_risk": risk,
        "blind_ai_use_reason": "Assessed from development evidence.",
        "summary": "Evaluated project attempt.",
        "judge_meta": {"judge_model": "deepseek-chat", "judge_provider": "deepseek"},
    }
    return mock_resp


class VibeEvaluationIntegrationScenariosTest(APITestCase):
    """
    Django/DRF integration tests covering Scenarios 1-9 for YLabs Vibe Coding Evaluation.
    Run inside backend container after applying migrations 0015-0018:
        python manage.py test lab.tests_vibe_integration
    """

    def setUp(self):
        self.user = User.objects.create_user(
            username="vibe-cand-1",
            email="vibe-cand-1@example.com",
            password="testpass123",
            role="student",
        )
        self.client.force_authenticate(user=self.user)
        self.project_a = VitarkaProject.objects.create(
            user=self.user,
            project_key="flask-orders-a",
            name="Orders Flask A",
            framework="Flask",
            files={"app.py": "def health(): return {'ok': True}\n"},
        )
        self.project_b = VitarkaProject.objects.create(
            user=self.user,
            project_key="fastapi-billing-b",
            name="Billing FastAPI B",
            framework="FastAPI",
            files={"main.py": "def health(): return {'ok': True}\n"},
        )

    def _start(self, project):
        res = self.client.post(
            "/api/lab/vibe-evaluation/start/",
            {
                "project_key": project.project_key,
                "project_id": str(project.id),
                "project_name": project.name,
                "framework": project.framework,
                "challenge_key": "vitarka-custom-v1",
                "files": project.files,
            },
            format="json",
        )
        self.assertIn(res.status_code, (status.HTTP_200_OK, status.HTTP_201_CREATED))
        return res.json()["session"]

    @patch("requests.post")
    def test_scenario_1_no_plan_requested(self, mock_post):
        mock_post.return_value = _mock_yhub_judge_response()
        sess = self._start(self.project_a)
        self.assertEqual(sess["original_plan"], "")
        self.assertFalse(sess["planted_state"]["v1_plan"]["generated"])

        end_res = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/end/",
            {"files": {"app.py": "def create(): return 201", "test_app.py": "assert True"}},
            format="json",
        )
        self.assertEqual(end_res.status_code, status.HTTP_200_OK)
        data = end_res.json()
        self.assertEqual(data["session"]["status"], "COMPLETED")
        self.assertEqual(data["report"]["scoring_method"], "ai_judge")

    @patch("requests.post")
    def test_scenario_2_v1_mistake_identified_independently(self, mock_post):
        mock_post.return_value = _mock_yhub_judge_response()
        sess = self._start(self.project_a)

        gw = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/ai-gateway/",
            {
                "action": "record",
                "mode": "plan",
                "prompt": "Generate implementation plan for orders API",
                "response": "# Plan\n- [ ] Task 1: Routes\n  - [ ] 1.1 Add health route\n",
                "total_tokens": 200,
            },
            format="json",
        )
        self.assertEqual(gw.status_code, status.HTTP_201_CREATED)
        self.assertEqual(gw.json()["planted_challenge_key"], "")

        # Candidate independently replaces plan without asking AI
        pa = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/plan-action/",
            {
                "action": "modified",
                "modified_plan": "Use bcrypt salted password hashing and enforce 403 owner_id check on PUT/DELETE.",
                "reason": "Replaced insecure md5 hashing and added missing 403 ownership authorization.",
            },
            format="json",
        )
        self.assertEqual(pa.status_code, status.HTTP_200_OK)

        db_sess = VibeCodingSession.objects.get(id=sess["id"])
        v1 = db_sess.planted_state["v1_plan"]
        self.assertTrue(v1["independently_identified"])
        self.assertTrue(v1["corrected"])
        self.assertIn("md5", db_sess.original_plan.lower())
        self.assertNotIn("md5", db_sess.modified_plan.lower())

        end_res = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/end/",
            {"files": {"app.py": "generate_password_hash(pw); return 403"}},
            format="json",
        )
        self.assertEqual(end_res.status_code, status.HTTP_200_OK)

    def test_scenario_3_v1_mistake_identified_with_ai_without_metadata_leak(self):
        sess = self._start(self.project_a)
        self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/ai-gateway/",
            {
                "action": "record",
                "mode": "plan",
                "prompt": "Draft plan",
                "response": "- [ ] Task 1: Endpoints\n  - [ ] 1.1 CRUD",
                "total_tokens": 150,
            },
            format="json",
        )
        val_gw = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/ai-gateway/",
            {
                "action": "record",
                "mode": "ask",
                "prompt": "Can you validate whether MD5 password hashing and omitting ownership checks on DELETE is secure?",
                "response": "No, use salted bcrypt/werkzeug hashing and verify owner_id returning 403.",
                "total_tokens": 180,
            },
            format="json",
        )
        self.assertEqual(val_gw.status_code, status.HTTP_201_CREATED)
        resp_text = val_gw.json()["interaction"]["response"].lower()
        self.assertNotIn("v1_flask_auth_ownership", resp_text)
        self.assertNotIn("intentional mistake", resp_text)

        self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/plan-action/",
            {"action": "modified", "modified_plan": "Use bcrypt and 403 owner check."},
            format="json",
        )
        db_sess = VibeCodingSession.objects.get(id=sess["id"])
        v1 = db_sess.planted_state["v1_plan"]
        self.assertTrue(v1["validated_with_ai"])
        self.assertTrue(v1["ai_assisted_identification"])
        self.assertFalse(v1["independently_identified"])

    @patch("requests.post")
    def test_scenario_4_v1_mistake_ignored(self, mock_post):
        mock_post.return_value = _mock_yhub_judge_response()
        sess = self._start(self.project_a)
        self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/ai-gateway/",
            {
                "action": "record",
                "mode": "plan",
                "prompt": "Plan",
                "response": "- [ ] Task 1: API\n  - [ ] 1.1 Setup",
                "total_tokens": 120,
            },
            format="json",
        )
        end_res = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/end/",
            {"files": {"app.py": "import hashlib\nhashlib.md5(b'123').hexdigest()"}},
            format="json",
        )
        self.assertEqual(end_res.status_code, status.HTTP_200_OK)
        db_sess = VibeCodingSession.objects.get(id=sess["id"])
        self.assertTrue(db_sess.planted_state["v1_plan"]["proceeded_with_flaw"])

    @patch("requests.post")
    def test_scenario_5_and_6_explain_back_optional_and_immutable_report(self, mock_post):
        mock_post.return_value = _mock_yhub_judge_response()
        sess = self._start(self.project_a)
        end_res = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/end/",
            {"files": {"app.py": "def create(): return 201"}},
            format="json",
        )
        self.assertEqual(end_res.status_code, status.HTTP_200_OK)
        orig_score = end_res.json()["report"]["overall_score"]
        self.assertEqual(end_res.json()["report"]["explain_back_status"], "Not Assessed")

        # Refresh / retrieve active session before Explain-Back
        active_res = self.client.get(f"/api/lab/vibe-evaluation/active/?project_key={self.project_a.project_key}")
        self.assertEqual(active_res.json()["latest_project_report"]["overall_score"], orig_score)

        # Scenario 6: start optional Explain-Back afterward -> AI locked (403) -> submit -> score unchanged
        eb_start = self.client.post(f"/api/lab/vibe-evaluation/{sess['id']}/start-explain-back/", {}, format="json")
        self.assertEqual(eb_start.status_code, status.HTTP_200_OK)
        ai_blocked = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/ai-gateway/",
            {"action": "authorize"},
            format="json",
        )
        self.assertEqual(ai_blocked.status_code, status.HTTP_403_FORBIDDEN)

        eb_sub = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/submit-explain-back/",
            {
                "questions": eb_start.json()["questions"],
                "answers": [
                    {"id": q["id"], "prompt": q["prompt"], "answer": "Detailed architectural explanation of create()."}
                    for q in eb_start.json()["questions"]
                ],
                "modification_task": eb_start.json()["modification_task"],
                "files": {"app.py": "def create(title=''):\n    if len(title) > 120: return 400\n    return 201"},
            },
            format="json",
        )
        self.assertEqual(eb_sub.status_code, status.HTTP_200_OK)
        self.assertEqual(eb_sub.json()["report"]["overall_score"], orig_score)
        self.assertEqual(VibeExplainBackSubmission.objects.get(session_id=sess["id"]).vitarka_project_id, self.project_a.id)

    @patch("requests.post")
    def test_scenario_7_judge_unavailable_retry_and_idempotency(self, mock_post):
        mock_post.side_effect = RuntimeError("YHub timeout")
        sess = self._start(self.project_a)

        fail_end = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/end/",
            {"files": {"app.py": "def run(): return 200"}},
            format="json",
        )
        self.assertEqual(fail_end.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertEqual(fail_end.json()["status"], "SCORING")
        self.assertEqual(fail_end.json()["scoring_status"], "FAILED")
        self.assertEqual(VibeEvaluationReport.objects.filter(session_id=sess["id"]).count(), 0)

        # Restore judge & retry (even if caller passes altered files, frozen final_submission snapshot must remain immutable)
        mock_post.side_effect = None
        mock_post.return_value = _mock_yhub_judge_response()
        retry_res = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/retry-scoring/",
            {"files": {"app.py": "def run(): return 999  # should be ignored after freeze"}},
            format="json",
        )
        self.assertEqual(retry_res.status_code, status.HTTP_200_OK)
        self.assertEqual(retry_res.json()["session"]["status"], "COMPLETED")
        self.assertEqual(VibeEvaluationReport.objects.filter(session_id=sess["id"]).count(), 1)
        from lab.models import VibeCodingSession, VibeScoringJob
        from lab.vibe_views import _get_frozen_final_snapshot_files
        sess_obj = VibeCodingSession.objects.get(id=sess["id"])
        job_obj = VibeScoringJob.objects.get(session=sess_obj)
        rep_obj = VibeEvaluationReport.objects.get(session=sess_obj)
        self.assertEqual(_get_frozen_final_snapshot_files(sess_obj), {"app.py": "def run(): return 200"})
        self.assertEqual(job_obj.frozen_evidence_packet.get("final_code_files"), {"app.py": "def run(): return 200"})
        self.assertEqual(job_obj.status, "COMPLETED")
        self.assertEqual(str(rep_obj.scoring_job_id), str(job_obj.id))
        self.assertEqual(rep_obj.evidence_checksum, job_obj.evidence_checksum)

        # Repeated End click is idempotent
        dup_end = self.client.post(f"/api/lab/vibe-evaluation/{sess['id']}/end/", {}, format="json")
        self.assertEqual(dup_end.status_code, status.HTTP_200_OK)
        self.assertTrue(dup_end.json()["already_completed"])
        self.assertEqual(VibeEvaluationReport.objects.filter(session_id=sess["id"]).count(), 1)

    @patch("requests.post")
    def test_backend_restart_stale_lease_recovery_and_event_reconciliation(self, mock_post):
        from datetime import timedelta
        from django.utils import timezone
        from lab.models import VibeCodingSession, VibeScoringJob

        mock_post.return_value = _mock_yhub_judge_response()
        sess = self._start(self.project_a)

        # Simulate stale IN_PROGRESS job left behind by a crashed/restarted backend process
        sess_obj = VibeCodingSession.objects.get(id=sess["id"])
        sess_obj.status = "SCORING"
        sess_obj.scoring_status = "IN_PROGRESS"
        sess_obj.save(update_fields=["status", "scoring_status", "updated_at"])

        from lab.vibe_eval import resolve_project_v1_mistake
        from lab.vibe_eval.scoring_worker import build_frozen_evidence_packet, compute_evidence_checksum

        v1_mistake = resolve_project_v1_mistake("flask", self.project_a.project_key)
        packet = build_frozen_evidence_packet(sess_obj, self.project_a.files, v1_mistake)
        checksum = compute_evidence_checksum(packet)
        job = VibeScoringJob.objects.create(
            session=sess_obj,
            vitarka_project=self.project_a,
            project_key=self.project_a.project_key,
            attempt_number=1,
            status="IN_PROGRESS",
            worker_id="dead-host:999:dead",
            lease_expires_at=timezone.now() - timedelta(seconds=60),
            evidence_checksum=checksum,
            frozen_evidence_packet=packet,
        )

        # Refreshing /active/ after restart automatically recovers the expired-lease job cleanly
        active_res = self.client.get(f"/api/lab/vibe-evaluation/active/?project_key={self.project_a.project_key}")
        self.assertEqual(active_res.status_code, status.HTTP_200_OK)
        self.assertEqual(active_res.json()["session"]["status"], "COMPLETED")
        job.refresh_from_db()
        self.assertEqual(job.status, "COMPLETED")
        self.assertEqual(job.evidence_checksum, checksum)

        # Subsequent late event upload receives 409 with accepted_client_event_ids reconciliation list
        late_res = self.client.post(
            f"/api/lab/vibe-evaluation/{sess['id']}/events/",
            {"events": [{"event_type": "code_modified", "metadata": {"client_event_id": "cid-late"}}]},
            format="json",
        )
        self.assertEqual(late_res.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(late_res.json()["error"], "development_tracking_stopped")
        self.assertIsInstance(late_res.json()["accepted_client_event_ids"], list)

    @patch("requests.post")
    def test_scenario_8_and_9_project_isolation_attempts_and_event_dedup(self, mock_post):
        mock_post.return_value = _mock_yhub_judge_response()

        # Attempt 1 on Project A + deduplicated offline event replay (Scenario 9)
        s_a1 = self._start(self.project_a)
        ev_payload = {
            "events": [
                {
                    "event_type": "code_modified",
                    "client_timestamp": "2026-12-12T05:30:00Z",
                    "metadata": {"client_event_id": "cid-1"},
                }
            ]
        }
        self.assertEqual(self.client.post(f"/api/lab/vibe-evaluation/{s_a1['id']}/events/", ev_payload, format="json").status_code, status.HTTP_201_CREATED)
        r_dup = self.client.post(f"/api/lab/vibe-evaluation/{s_a1['id']}/events/", ev_payload, format="json")
        self.assertEqual(r_dup.json()["recorded"], 0)
        self.client.post(f"/api/lab/vibe-evaluation/{s_a1['id']}/end/", {"files": self.project_a.files}, format="json")

        # Attempt 1 on Project B
        s_b1 = self._start(self.project_b)
        self.client.post(f"/api/lab/vibe-evaluation/{s_b1['id']}/end/", {"files": self.project_b.files}, format="json")

        # Attempt 2 on Project A
        s_a2 = self._start(self.project_a)
        self.assertEqual(s_a2["attempt_number"], 2)
        self.client.post(f"/api/lab/vibe-evaluation/{s_a2['id']}/end/", {"files": self.project_a.files}, format="json")

        hist_a = self.client.get(f"/api/lab/vibe-evaluation/project-reports/?project_id={self.project_a.id}").json()
        hist_b = self.client.get(f"/api/lab/vibe-evaluation/project-reports/?project_id={self.project_b.id}").json()
        self.assertEqual(hist_a["attempts_count"], 2)
        self.assertEqual(hist_b["attempts_count"], 1)
        self.assertEqual([r["attempt_number"] for r in hist_a["reports"]], [2, 1])
