from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from rest_framework import status
from rest_framework.test import APITestCase

from .exceptions import YPBackendUnavailableError
from .models import CoinConversion, YcoinLedgerEntry, YcoinWallet
from .services import YcoinService

User = get_user_model()


class YcoinConversionAPITests(APITestCase):
    def setUp(self):
        self.student = User.objects.create_user(
            username="coin_student",
            email="coin_student@yuvro.test",
            password="Password123!",
            roles={"ylabs": "student"},
        )
        self.admin = User.objects.create_user(
            username="coin_admin",
            email="coin_admin@yuvro.test",
            password="Password123!",
            is_staff=True,
            roles={"ylabs": "admin"},
        )

    def test_conversion_rate_and_preview(self):
        self.client.force_authenticate(user=self.student)
        res = self.client.get("/api/coins/rate/?yp=350")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["yp_per_block"], 100)
        self.assertEqual(res.data["ycoins_per_block"], 10)
        self.assertEqual(res.data["preview"]["yp_used"], 300)
        self.assertEqual(res.data["preview"]["ycoins_earned"], 30)
        self.assertEqual(res.data["preview"]["yp_remainder"], 50)

    def test_wallet_fetches_live_yp_summary(self):
        self.client.force_authenticate(user=self.student)
        with patch(
            "ycoins.ylabs_client.YLabsYPClient.get_yp_balance",
            return_value={"earned_yp": 450, "deducted_yp": 100, "total_yp": 350, "available_yp": 350},
        ):
            res = self.client.get("/api/coins/wallet/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["ycoins"], 0)
        self.assertEqual(res.data["total_yp"], 350)
        self.assertEqual(res.data["convertible_yp"], 300)
        self.assertEqual(res.data["convertible_ycoins"], 30)
        self.assertEqual(res.data["unconvertible_yp_remainder"], 50)
        self.assertTrue(res.data["yp_sync_available"])

    def test_wallet_graceful_fallback_when_ylabs_unreachable(self):
        self.client.force_authenticate(user=self.student)
        with patch(
            "ycoins.ylabs_client.YLabsYPClient.get_yp_balance",
            side_effect=YPBackendUnavailableError("timeout"),
        ):
            res = self.client.get("/api/coins/wallet/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertFalse(res.data["yp_sync_available"])
        self.assertIsNone(res.data["total_yp"])
        self.assertEqual(res.data["ycoins"], 0)

    def test_convert_yp_enforces_blocks_of_100_and_deducts_from_total_yp(self):
        self.client.force_authenticate(user=self.student)
        with (
            patch(
                "ycoins.ylabs_client.YLabsYPClient.get_yp_balance",
                return_value={"earned_yp": 350, "deducted_yp": 0, "total_yp": 350, "available_yp": 350},
            ),
            patch(
                "ycoins.ylabs_client.YLabsYPClient.deduct_yp",
                return_value={
                    "deduction_id": "ded-1",
                    "yp_deducted": 200,
                    "total_yp": 150,
                    "was_already_deducted": False,
                },
            ) as mock_deduct,
        ):
            res = self.client.post(
                "/api/coins/convert/",
                {"yp_amount": 250, "idempotency_key": "req-1"},
                format="json",
            )

        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertFalse(res.data["was_already_converted"])
        self.assertEqual(res.data["yp_requested"], 250)
        self.assertEqual(res.data["yp_used"], 200)
        self.assertEqual(res.data["yp_left"], 150)
        self.assertEqual(res.data["ycoins_earned"], 20)
        self.assertEqual(res.data["ycoins"], 20)
        mock_deduct.assert_called_once()
        self.assertEqual(mock_deduct.call_args.kwargs["yp_amount"], 200)

        # Idempotent retry returns same response without calling YLabs again
        with patch("ycoins.ylabs_client.YLabsYPClient.deduct_yp") as mock_deduct_retry:
            retry_res = self.client.post(
                "/api/coins/convert/",
                {"yp_amount": 250, "idempotency_key": "req-1"},
                format="json",
            )
        self.assertEqual(retry_res.status_code, status.HTTP_200_OK)
        self.assertTrue(retry_res.data["was_already_converted"])
        self.assertEqual(retry_res.data["ycoins"], 20)
        mock_deduct_retry.assert_not_called()

    def test_convert_all_yp(self):
        self.client.force_authenticate(user=self.student)
        with (
            patch(
                "ycoins.ylabs_client.YLabsYPClient.get_yp_balance",
                return_value={"earned_yp": 560, "deducted_yp": 0, "total_yp": 560, "available_yp": 560},
            ),
            patch(
                "ycoins.ylabs_client.YLabsYPClient.deduct_yp",
                return_value={
                    "deduction_id": "ded-all",
                    "yp_deducted": 500,
                    "total_yp": 60,
                    "was_already_deducted": False,
                },
            ),
        ):
            res = self.client.post(
                "/api/coins/convert/",
                {"convert_all": True, "idempotency_key": "req-all"},
                format="json",
            )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res.data["yp_used"], 500)
        self.assertEqual(res.data["yp_left"], 60)
        self.assertEqual(res.data["ycoins_earned"], 50)
        self.assertEqual(res.data["ycoins"], 50)

    def test_convert_rejects_below_minimum_and_insufficient_yp(self):
        self.client.force_authenticate(user=self.student)

        low_res = self.client.post(
            "/api/coins/convert/",
            {"yp_amount": 90},
            format="json",
        )
        self.assertEqual(low_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(low_res.data["error"], "invalid_conversion_amount")

        with patch(
            "ycoins.ylabs_client.YLabsYPClient.get_yp_balance",
            return_value={"earned_yp": 150, "deducted_yp": 0, "total_yp": 150, "available_yp": 150},
        ):
            insuff_res = self.client.post(
                "/api/coins/convert/",
                {"yp_amount": 300},
                format="json",
            )
        self.assertEqual(insuff_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(insuff_res.data["error"], "insufficient_yp")
        self.assertEqual(insuff_res.data["available_yp"], 150)

    def test_compensating_rollback_when_local_persistence_fails(self):
        self.client.force_authenticate(user=self.student)
        with (
            patch(
                "ycoins.ylabs_client.YLabsYPClient.get_yp_balance",
                return_value={"earned_yp": 200, "deducted_yp": 0, "total_yp": 200, "available_yp": 200},
            ),
            patch(
                "ycoins.ylabs_client.YLabsYPClient.deduct_yp",
                return_value={"deduction_id": "ded-rb", "yp_deducted": 200, "total_yp": 0},
            ),
            patch(
                "ycoins.services.CoinConversion.objects.create",
                side_effect=RuntimeError("db failure"),
            ),
            patch("ycoins.ylabs_client.YLabsYPClient.reverse_yp_deduction") as mock_reverse,
        ):
            res = self.client.post(
                "/api/coins/convert/",
                {"yp_amount": 200, "idempotency_key": "req-rb"},
                format="json",
            )

        self.assertEqual(res.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)
        mock_reverse.assert_called_once()
        self.assertEqual(YcoinWallet.objects.filter(user=self.student, balance__gt=0).count(), 0)

    def test_deduct_history_admin_adjust_and_immutable_ledger(self):
        self.client.force_authenticate(user=self.admin)
        adj_res = self.client.post(
            "/api/coins/admin/adjust/",
            {
                "email": self.student.email,
                "amount": 100,
                "description": "Bonus grant",
                "idempotency_key": "adj-1",
            },
            format="json",
        )
        self.assertEqual(adj_res.status_code, status.HTTP_200_OK)
        self.assertEqual(adj_res.data["wallet"]["balance"], 100)

        self.client.force_authenticate(user=self.student)
        deduct_res = self.client.post(
            "/api/coins/deduct/",
            {"amount": 40, "description": "Voucher redeem", "idempotency_key": "spend-1"},
            format="json",
        )
        self.assertEqual(deduct_res.status_code, status.HTTP_200_OK)
        self.assertEqual(deduct_res.data["ycoins"], 60)

        insufficient = self.client.post(
            "/api/coins/deduct/",
            {"amount": 100, "description": "Too expensive", "idempotency_key": "spend-2"},
            format="json",
        )
        self.assertEqual(insufficient.status_code, status.HTTP_402_PAYMENT_REQUIRED)

        hist_res = self.client.get("/api/coins/history/")
        self.assertEqual(hist_res.status_code, status.HTTP_200_OK)
        self.assertEqual(hist_res.data["count"], 2)

        entry = YcoinLedgerEntry.objects.filter(user=self.student).first()
        with self.assertRaises(ValidationError):
            entry.delete()
        with self.assertRaises(ValidationError):
            YcoinLedgerEntry.objects.filter(pk=entry.pk).update(delta=999)

    def test_redeem_ai_credits_and_mock_interview_fulfillment(self):
        from decimal import Decimal
        from ai_credits.models import CreditPack, CreditWallet
        from mockinterviews.models import CandidateMockInterviewQuota, MockInterview

        CreditPack.objects.get_or_create(
            id="starter",
            defaults={
                "name": "Starter Pack",
                "credits": 500000,
                "price_inr": Decimal("199.00"),
                "price_paise": 19900,
                "is_active": True,
                "is_signup_bonus": False,
            },
        )
        mock_iv = MockInterview.objects.create(
            title="Python Development",
            description="Backend interview",
            instructions="Answer clearly",
            publish_status="active",
            products=["ylabs"],
            created_by=self.admin,
        )

        # Grant student 6,000 Ycoins
        self.client.force_authenticate(user=self.admin)
        self.client.post(
            "/api/coins/admin/adjust/",
            {"email": self.student.email, "amount": 6000, "idempotency_key": "seed-6k"},
            format="json",
        )

        self.client.force_authenticate(user=self.student)
        before_credits = CreditWallet.objects.get(user=self.student).total_available

        # Redeem AI credits
        res_cr = self.client.post(
            "/api/coins/redeem/",
            {
                "item_type": "ai_credits",
                "item_id": "starter",
                "item_name": "5,00,000 AI credits",
                "quantity": 500000,
                "idempotency_key": "redeem-cr-1",
            },
            format="json",
        )
        self.assertEqual(res_cr.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res_cr.data["ycoins"], 4010)
        self.assertEqual(res_cr.data["ai_credits_total_available"], before_credits + 500000)

        # Idempotent retry does not double-grant or double-deduct
        res_cr_retry = self.client.post(
            "/api/coins/redeem/",
            {
                "item_type": "ai_credits",
                "item_id": "starter",
                "idempotency_key": "redeem-cr-1",
            },
            format="json",
        )
        self.assertEqual(res_cr_retry.status_code, status.HTTP_200_OK)
        self.assertTrue(res_cr_retry.data["was_already_redeemed"])
        self.assertEqual(
            CreditWallet.objects.get(user=self.student).total_available,
            before_credits + 500000,
        )

        # Redeem 1 mock interview (price 2000 Ycoins)
        before_iv = CandidateMockInterviewQuota.get_or_create_quota(self.student).available_interviews
        res_iv = self.client.post(
            "/api/coins/redeem/",
            {
                "item_type": "mock_interview",
                "item_id": str(mock_iv.id),
                "quantity": 1,
                "idempotency_key": "redeem-iv-1",
            },
            format="json",
        )
        self.assertEqual(res_iv.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res_iv.data["ycoins"], 2010)
        self.assertEqual(res_iv.data["mock_interviews_available"], before_iv + 1)

        # Orders endpoint lists both persisted orders
        orders_res = self.client.get("/api/coins/orders/")
        self.assertEqual(orders_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(orders_res.data), 2)
