import uuid

from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from .models import Referral, ReferralCode

User = get_user_model()


class AdminStudentReferralCountsTests(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username="yhub_admin",
            email="admin@yuvro.test",
            password="Password123!",
            roles={"ylabs": "admin"},
            is_staff=True,
        )
        self.student_one = User.objects.create_user(
            username="student_one",
            email="student1@yuvro.test",
            password="Password123!",
            roles={"ylabs": "student"},
        )
        self.student_two = User.objects.create_user(
            username="student_two",
            email="student2@yuvro.test",
            password="Password123!",
            roles={"ylabs": "student"},
        )
        self.joined_a = User.objects.create_user(
            username="joined_a",
            email="joineda@yuvro.test",
            password="Password123!",
            roles={"ylabs": "student"},
        )
        self.joined_b = User.objects.create_user(
            username="joined_b",
            email="joinedb@yuvro.test",
            password="Password123!",
            roles={"ylabs": "student"},
        )

        ReferralCode.objects.create(user=self.student_one, code="YUVRO-ONE")
        Referral.objects.create(
            referrer=self.student_one,
            referred_user=self.joined_a,
            referral_code="YUVRO-ONE",
            status="accepted",
            referred_email=self.joined_a.email,
        )
        Referral.objects.create(
            referrer=self.student_one,
            referred_user=self.joined_b,
            referral_code="YUVRO-ONE",
            status="accepted",
            referred_email=self.joined_b.email,
        )
        Referral.objects.create(
            referrer=self.student_one,
            referred_email="pending@yuvro.test",
            referral_code="YUVRO-ONE",
            status="pending",
        )

    def test_requires_admin(self):
        self.client.force_authenticate(user=self.student_one)
        res = self.client.post(
            "/api/referrals/admin/student-counts/",
            {"users": [{"id": str(self.student_one.id), "email": self.student_one.email}]},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_batch_counts_by_id_and_email_fallback(self):
        self.client.force_authenticate(user=self.admin)
        fallback_key = str(uuid.uuid4())
        res = self.client.post(
            "/api/referrals/admin/student-counts/",
            {
                "users": [
                    {"id": str(self.student_one.id), "email": self.student_one.email},
                    {"id": fallback_key, "email": "STUDENT1@yuvro.test"},
                    {"id": str(self.student_two.id), "email": self.student_two.email},
                ]
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        counts = res.data["counts"]
        self.assertEqual(counts[str(self.student_one.id)]["joined_count"], 2)
        self.assertEqual(counts[str(self.student_one.id)]["pending_count"], 1)
        self.assertEqual(counts[str(self.student_one.id)]["referral_code"], "YUVRO-ONE")
        # Email fallback resolves to the same YHub user
        self.assertEqual(counts[fallback_key]["joined_count"], 2)
        self.assertEqual(counts[str(self.student_two.id)]["joined_count"], 0)
