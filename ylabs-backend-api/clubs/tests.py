from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from authentication.models import College

from .models import ClubInvitationStatus, StudentClub, StudentClubInvitation, StudentClubMember

User = get_user_model()


class StudentClubAPITests(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username="club_admin",
            email="admin@yuvro.test",
            password="Password123!",
            role="admin",
            first_name="Club",
            last_name="Admin",
        )
        self.student = User.objects.create_user(
            username="student_one",
            email="student1@yuvro.test",
            password="Password123!",
            role="student",
            first_name="Student",
            last_name="One",
        )
        self.student_two = User.objects.create_user(
            username="student_two",
            email="student2@yuvro.test",
            password="Password123!",
            role="student",
            first_name="Student",
            last_name="Two",
        )
        self.recruiter = User.objects.create_user(
            username="recruiter_one",
            email="recruiter@yuvro.test",
            password="Password123!",
            role="recruiter",
            first_name="Recruiter",
            last_name="One",
        )

    def test_non_admin_cannot_access_admin_clubs_endpoints(self):
        self.client.force_authenticate(user=self.student)
        res = self.client.get("/api/clubs/")
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

        res = self.client.post("/api/clubs/", {"name": "AI Club", "description": "ML"})
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_admin_can_create_and_list_clubs(self):
        self.client.force_authenticate(user=self.admin)
        res = self.client.post(
            "/api/clubs/",
            {"name": "AI & Robotics Club", "description": "Build intelligent systems."},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res.data["name"], "AI & Robotics Club")
        self.assertEqual(res.data["description"], "Build intelligent systems.")

        # Duplicate name (case-insensitive) should fail
        dup = self.client.post(
            "/api/clubs/",
            {"name": "ai & robotics club", "description": "Dup"},
            format="json",
        )
        self.assertEqual(dup.status_code, status.HTTP_400_BAD_REQUEST)

        list_res = self.client.get("/api/clubs/")
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(list_res.data), 1)

    def test_admin_can_create_update_and_search_club_with_college(self):
        existing_college = College.objects.create(name="IIT Madras", verification_status="approved")
        self.client.force_authenticate(user=self.admin)

        # Create club using existing college UUID
        res1 = self.client.post(
            "/api/clubs/",
            {
                "name": "Madras AI Club",
                "description": "AI & ML",
                "college": str(existing_college.id),
            },
            format="json",
        )
        self.assertEqual(res1.status_code, status.HTTP_201_CREATED)
        self.assertEqual(str(res1.data["college"]), str(existing_college.id))
        self.assertEqual(res1.data["college_name"], "IIT Madras")

        # Create club using free-text college_name (creates approved College record)
        res2 = self.client.post(
            "/api/clubs/",
            {
                "name": "Bombay Systems Club",
                "description": "Systems",
                "college_name": "IIT Bombay",
            },
            format="json",
        )
        self.assertEqual(res2.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res2.data["college_name"], "IIT Bombay")
        self.assertTrue(College.objects.filter(name="IIT Bombay").exists())

        # List colleges endpoint returns both
        colleges_res = self.client.get("/api/clubs/colleges/")
        self.assertEqual(colleges_res.status_code, status.HTTP_200_OK)
        college_names = [c["name"] for c in colleges_res.data]
        self.assertIn("IIT Madras", college_names)
        self.assertIn("IIT Bombay", college_names)

        # Search clubs by college name
        search_res = self.client.get("/api/clubs/?search=Bombay")
        self.assertEqual(search_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(search_res.data), 1)
        self.assertEqual(search_res.data[0]["name"], "Bombay Systems Club")

        # Clear college via PATCH
        patch_res = self.client.patch(
            f"/api/clubs/{res2.data['id']}/",
            {"college": None},
            format="json",
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)
        self.assertIsNone(patch_res.data["college"])
        self.assertIsNone(patch_res.data["college_name"])

    def test_admin_can_create_college_and_prevent_duplicates(self):
        self.client.force_authenticate(user=self.admin)

        res = self.client.post(
            "/api/clubs/colleges/",
            {"name": "CVR College of Engineering"},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res.data["name"], "CVR College of Engineering")
        self.assertEqual(res.data["verification_status"], "approved")

        dup = self.client.post(
            "/api/clubs/colleges/",
            {"name": "cvr college of engineering"},
            format="json",
        )
        self.assertEqual(dup.status_code, status.HTTP_400_BAD_REQUEST)

        empty = self.client.post("/api/clubs/colleges/", {"name": "   "}, format="json")
        self.assertEqual(empty.status_code, status.HTTP_400_BAD_REQUEST)

    def test_admin_can_add_only_student_members(self):
        club = StudentClub.objects.create(
            name="Systems Club",
            description="Distributed systems",
            created_by=self.admin,
        )
        self.client.force_authenticate(user=self.admin)

        # Adding non-student fails
        bad_res = self.client.post(
            f"/api/clubs/{club.id}/members/",
            {"user_id": str(self.recruiter.id)},
            format="json",
        )
        self.assertEqual(bad_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(bad_res.data["code"], "NOT_STUDENT")

        # Adding student succeeds
        ok_res = self.client.post(
            f"/api/clubs/{club.id}/members/",
            {"user_id": str(self.student.id)},
            format="json",
        )
        self.assertEqual(ok_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(ok_res.data["added_count"], 1)
        self.assertTrue(StudentClubMember.objects.filter(club=club, user=self.student).exists())

        # Duplicate member rejected
        dup_res = self.client.post(
            f"/api/clubs/{club.id}/members/",
            {"user_id": str(self.student.id)},
            format="json",
        )
        self.assertEqual(dup_res.status_code, status.HTTP_400_BAD_REQUEST)

    @patch("clubs.services.check_yhub_email_exists", return_value=False)
    def test_invite_nonexistent_account_asks_to_create_account(self, mock_yhub):
        club = StudentClub.objects.create(
            name="Cloud Club",
            description="Cloud engineering",
            created_by=self.admin,
        )
        self.client.force_authenticate(user=self.admin)

        res = self.client.post(
            f"/api/clubs/{club.id}/invitations/",
            {"email": "missing.user@example.com"},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(res.data["code"], "ACCOUNT_NOT_FOUND")
        self.assertIn("create an account", res.data["detail"].lower())
        self.assertIn("signup_url", res.data)
        mock_yhub.assert_called_once_with("missing.user@example.com")
        self.assertFalse(StudentClubInvitation.objects.filter(club=club).exists())

    @patch("clubs.views.send_club_invitation_email", return_value=(True, None))
    def test_invite_non_student_account_rejected(self, mock_send):
        club = StudentClub.objects.create(
            name="Cloud Club",
            description="Cloud engineering",
            created_by=self.admin,
        )
        self.client.force_authenticate(user=self.admin)

        res = self.client.post(
            f"/api/clubs/{club.id}/invitations/",
            {"email": self.recruiter.email},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(res.data["code"], "NOT_STUDENT")
        mock_send.assert_not_called()

    @patch("clubs.views.send_club_invitation_email", return_value=(True, None))
    def test_invite_existing_student_and_accept_flow(self, mock_send):
        club = StudentClub.objects.create(
            name="Open Source Club",
            description="Contribute to OSS",
            created_by=self.admin,
        )
        self.client.force_authenticate(user=self.admin)

        inv_res = self.client.post(
            f"/api/clubs/{club.id}/invitations/",
            {"email": self.student.email},
            format="json",
        )
        self.assertEqual(inv_res.status_code, status.HTTP_201_CREATED)
        self.assertTrue(inv_res.data["email_sent"])
        token = inv_res.data["token"]
        mock_send.assert_called_once()

        # Wrong user cannot accept
        self.client.force_authenticate(user=self.student_two)
        wrong_res = self.client.post(f"/api/clubs/invitations/{token}/accept/")
        self.assertEqual(wrong_res.status_code, status.HTTP_403_FORBIDDEN)

        # Invited student accepts
        self.client.force_authenticate(user=self.student)
        accept_res = self.client.post(f"/api/clubs/invitations/{token}/accept/")
        self.assertEqual(accept_res.status_code, status.HTTP_200_OK)
        self.assertEqual(accept_res.data["status"], ClubInvitationStatus.ACCEPTED)
        self.assertTrue(StudentClubMember.objects.filter(club=club, user=self.student).exists())

        # My clubs reflects membership
        my_clubs = self.client.get("/api/clubs/my-clubs/")
        self.assertEqual(my_clubs.status_code, status.HTTP_200_OK)
        self.assertEqual(len(my_clubs.data), 1)
        self.assertEqual(my_clubs.data[0]["club"]["name"], "Open Source Club")

    @patch("clubs.services.check_yhub_email_exists", return_value=True)
    @patch("clubs.views.send_club_invitation_email", return_value=(True, None))
    def test_invite_yhub_only_user_and_accept_after_shadow_sync(self, mock_send, mock_yhub):
        club = StudentClub.objects.create(
            name="Algorithms Club",
            description="Competitive programming",
            created_by=self.admin,
        )
        self.client.force_authenticate(user=self.admin)

        # User exists in YHub, not yet in YLabs local DB
        inv_res = self.client.post(
            f"/api/clubs/{club.id}/invitations/",
            {"email": "yhub.student@example.com"},
            format="json",
        )
        self.assertEqual(inv_res.status_code, status.HTTP_201_CREATED)
        token = inv_res.data["token"]
        mock_yhub.assert_called_once_with("yhub.student@example.com")

        # User later signs into YLabs (shadow user created as student) and accepts
        yhub_student = User.objects.create_user(
            username="yhub_student",
            email="yhub.student@example.com",
            password="Password123!",
            role="student",
        )
        self.client.force_authenticate(user=yhub_student)
        accept_res = self.client.post(f"/api/clubs/invitations/{token}/accept/")
        self.assertEqual(accept_res.status_code, status.HTTP_200_OK)
        self.assertTrue(StudentClubMember.objects.filter(club=club, user=yhub_student).exists())

    def test_expired_invitation_cannot_be_accepted(self):
        club = StudentClub.objects.create(
            name="Security Club",
            description="AppSec",
            created_by=self.admin,
        )
        inv = StudentClubInvitation.objects.create(
            club=club,
            email=self.student.email,
            invited_user=self.student,
            invited_by=self.admin,
            expires_at=timezone.now() - timedelta(hours=1),
        )
        self.client.force_authenticate(user=self.student)
        res = self.client.post(f"/api/clubs/invitations/{inv.token}/accept/")
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        inv.refresh_from_db()
        self.assertEqual(inv.status, ClubInvitationStatus.EXPIRED)
