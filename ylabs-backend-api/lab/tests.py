from django.test import TestCase
from django.contrib.auth import get_user_model
from .models import Lab, LabSprint, LabSprintTicket, UserLabEnrollment, UserLabSprintTicketSubmission
from .services import evaluate_and_score_submission

User = get_user_model()


class LabModelsTest(TestCase):
    def setUp(self):
        self.admin_user = User.objects.create_user(
            username="lab-admin",
            email="lab-admin@example.com",
            password="testpass123",
            role="admin",
        )
        self.student_user = User.objects.create_user(
            username="lab-student",
            email="lab-student@example.com",
            password="testpass123",
            role="student",
        )

    def test_lab_models_can_be_created(self):
        lab = Lab.objects.create(
            title="Python Basics",
            type="Backend",
            description="Learn backend fundamentals",
            icon="python",
            prerequisites="Python syntax",
            skills="[\"problem-solving\"]",
            git_repo_starter_url="https://github.com/example/lab",
            difficulty="EASY",
            created_by=self.admin_user,
        )
        sprint = LabSprint.objects.create(
            title="Sprint 1",
            description="First sprint",
            order_index=1,
            lab=lab,
            created_by=self.admin_user,
        )
        ticket = LabSprintTicket.objects.create(
            sprint=sprint,
            ticket_slug="intro",
            title="Intro Ticket",
            description="A sample ticket",
            difficulty="EASY",
            learning_objectives=["Understand basics"],
            tasks=["Write a function"],
            common_mistakes=["Missing return"],
            hints=["Check the examples"],
            scoring_rules={"points": 3},
            solution={"answer": "done"},
            accepted_programming_languages=["PYTHON"],
            created_by=self.admin_user,
        )
        enrollment = UserLabEnrollment.objects.create(user=self.student_user, lab=lab)
        submission = UserLabSprintTicketSubmission.objects.create(
            user=self.student_user,
            lab_sprint_ticket=ticket,
            ticket_status="backlog",
            solution="print('hi')",
            yuvro_points=5,
            minutes_solved=10,
        )

        self.assertEqual(lab.title, "Python Basics")
        self.assertEqual(lab.status, "active")
        self.assertTrue(lab.is_active)
        self.assertEqual(sprint.lab, lab)
        self.assertEqual(ticket.sprint, sprint)
        self.assertEqual(ticket.test_command, "")
        self.assertEqual(enrollment.lab, lab)
        self.assertEqual(submission.lab_sprint_ticket, ticket)

    def test_submission_scoring(self):
        lab = Lab.objects.create(
            title="SQL Basics",
            type="Backend",
            difficulty="EASY",
            created_by=self.admin_user,
        )
        sprint = LabSprint.objects.create(
            title="Sprint 1",
            lab=lab,
            created_by=self.admin_user,
        )
        ticket = LabSprintTicket.objects.create(
            sprint=sprint,
            title="Select All",
            scoring_rules={"logic_score": 100},
            solution={
                "query.sql": "SELECT * FROM users;",
                "expected_output": "id,name"
            },
            yuvro_points=50,
            created_by=self.admin_user,
        )
        
        from unittest.mock import patch

        def mock_post(url, json=None, timeout=None):
            class MockResponse:
                status_code = 200
                def json(self):
                    uq = json.get("user_query", "").strip().lower()
                    uo = json.get("user_output", "").strip()
                    if uq == "select * from users;" and "id,name" in uo:
                        return {"final_score_pct": 1.0}
                    elif uq == "select * from users;":
                        return {"final_score_pct": 0.5}
                    return {"final_score_pct": 0.0}
            return MockResponse()

        with patch("requests.post", side_effect=mock_post):
            # Exact match (normalized)
            submission1 = UserLabSprintTicketSubmission.objects.create(
                user=self.student_user,
                lab_sprint_ticket=ticket,
                solution="select * from users;  ",
                solution_output="id,name\n1,Alice"
            )
            evaluate_and_score_submission(submission1)
            self.assertEqual(submission1.yuvro_points, 50)
            self.assertEqual(submission1.ticket_status, "done")
            
            # Only query matches
            submission1.solution = "select * from users;"
            submission1.solution_output = "error"
            submission1.save()
            evaluate_and_score_submission(submission1)
            self.assertEqual(submission1.yuvro_points, 25)
            self.assertEqual(submission1.ticket_status, "in_review")
            
            # Completely wrong
            submission1.solution = "SELECT 1;"
            submission1.solution_output = "error"
            submission1.save()
            evaluate_and_score_submission(submission1)
            self.assertEqual(submission1.yuvro_points, 0)
            # Status remains what it was (or backlog if not changed by score)

    def test_ticket_with_test_command(self):
        lab = Lab.objects.create(
            title="Command Test Lab",
            type="Backend",
            difficulty="EASY",
            created_by=self.admin_user,
        )
        sprint = LabSprint.objects.create(
            title="Sprint 1",
            lab=lab,
            created_by=self.admin_user,
        )
        ticket = LabSprintTicket.objects.create(
            sprint=sprint,
            ticket_slug="ticket-with-command",
            title="Ticket with test command",
            test_command="python yuvro_scoring_rules/main_test.py",
            created_by=self.admin_user,
        )
        self.assertEqual(ticket.test_command, "python yuvro_scoring_rules/main_test.py")


class YPDeductionAPITests(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        self.client = APIClient()
        self.admin_user = User.objects.create_user(
            username="yp-admin",
            email="yp-admin@example.com",
            password="Password123!",
            role="admin",
        )
        self.student = User.objects.create_user(
            username="yp-student",
            email="yp-student@example.com",
            password="Password123!",
            role="student",
        )
        self.other_student = User.objects.create_user(
            username="yp-other",
            email="yp-other@example.com",
            password="Password123!",
            role="student",
        )
        lab = Lab.objects.create(
            title="YP Test Lab",
            type="BACKEND",
            difficulty="EASY",
            created_by=self.admin_user,
        )
        sprint = LabSprint.objects.create(
            title="Sprint 1",
            lab=lab,
            created_by=self.admin_user,
        )
        ticket1 = LabSprintTicket.objects.create(
            sprint=sprint,
            ticket_slug="yp-ticket-1",
            title="Ticket 1",
            yuvro_points=250,
            created_by=self.admin_user,
        )
        ticket2 = LabSprintTicket.objects.create(
            sprint=sprint,
            ticket_slug="yp-ticket-2",
            title="Ticket 2",
            yuvro_points=200,
            created_by=self.admin_user,
        )
        UserLabSprintTicketSubmission.objects.create(
            user=self.student,
            lab_sprint_ticket=ticket1,
            ticket_status="done",
            yuvro_points=250,
        )
        UserLabSprintTicketSubmission.objects.create(
            user=self.other_student,
            lab_sprint_ticket=ticket2,
            ticket_status="done",
            yuvro_points=200,
        )

    def test_yp_balance_deduct_reverse_and_stats_rank(self):
        self.client.force_authenticate(user=self.student)

        # Initially student has 250 YP, rank 1 (ahead of other_student's 200 YP)
        stats_res = self.client.get("/api/lab/stats/")
        self.assertEqual(stats_res.status_code, 200)
        self.assertEqual(stats_res.data["total_yp"], 250)
        self.assertEqual(stats_res.data["rank"], 1)

        bal_res = self.client.get("/api/lab/yp/balance/")
        self.assertEqual(bal_res.status_code, 200)
        self.assertEqual(bal_res.data["earned_yp"], 250)
        self.assertEqual(bal_res.data["deducted_yp"], 0)
        self.assertEqual(bal_res.data["total_yp"], 250)

        # Deduct 200 YP
        deduct_res = self.client.post(
            "/api/lab/yp/deduct/",
            {"yp_amount": 200, "idempotency_key": "conv-1", "reason": "coin_conversion"},
            format="json",
        )
        self.assertEqual(deduct_res.status_code, 201)
        self.assertFalse(deduct_res.data["was_already_deducted"])
        self.assertEqual(deduct_res.data["total_yp"], 50)
        self.assertEqual(deduct_res.data["deducted_yp"], 200)

        # Idempotent retry returns same result without double deducting
        retry_res = self.client.post(
            "/api/lab/yp/deduct/",
            {"yp_amount": 200, "idempotency_key": "conv-1", "reason": "coin_conversion"},
            format="json",
        )
        self.assertEqual(retry_res.status_code, 200)
        self.assertTrue(retry_res.data["was_already_deducted"])
        self.assertEqual(retry_res.data["total_yp"], 50)

        # Stats now show 50 total_yp and rank 2 (behind other_student's 200 YP)
        stats_after = self.client.get("/api/lab/stats/")
        self.assertEqual(stats_after.data["total_yp"], 50)
        self.assertEqual(stats_after.data["rank"], 2)

        # Insufficient YP fails cleanly
        insuff_res = self.client.post(
            "/api/lab/yp/deduct/",
            {"yp_amount": 100, "idempotency_key": "conv-2"},
            format="json",
        )
        self.assertEqual(insuff_res.status_code, 400)
        self.assertEqual(insuff_res.data["error"], "insufficient_yp")
        self.assertEqual(insuff_res.data["available_yp"], 50)

        # Reversing restores YP and rank
        rev_res = self.client.post(
            "/api/lab/yp/reverse/",
            {"idempotency_key": "conv-1", "reason": "rollback_test"},
            format="json",
        )
        self.assertEqual(rev_res.status_code, 200)
        self.assertFalse(rev_res.data["was_already_reversed"])
        self.assertEqual(rev_res.data["total_yp"], 250)

        stats_restored = self.client.get("/api/lab/stats/")
        self.assertEqual(stats_restored.data["total_yp"], 250)
        self.assertEqual(stats_restored.data["rank"], 1)

