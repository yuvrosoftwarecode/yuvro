import uuid
from unittest.mock import patch, MagicMock, AsyncMock
from django.test import TestCase
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from rest_framework import status

from .models import AIAgent, ChatSession, UserAIKey
from .encryption import encrypt_api_key, decrypt_api_key, mask_api_key
from .services import AIServiceFactory, normalize_stream_chunk
from .types import AIStreamChunk

User = get_user_model()


class EncryptionAndMaskingTests(TestCase):
    def test_masking(self):
        self.assertEqual(mask_api_key("sk-proj-1234567890abcdef"), "sk-proj...cdef")
        self.assertEqual(mask_api_key("AIzaSyD1234567890abcdef"), "AIzaSy...cdef")
        self.assertEqual(mask_api_key("short"), "••••••••")

    def test_encrypt_decrypt_roundtrip(self):
        secret = "sk-test-secret-api-key-12345"
        encrypted = encrypt_api_key(secret)
        self.assertNotEqual(encrypted, secret.encode("utf-8"))
        decrypted = decrypt_api_key(encrypted)
        self.assertEqual(decrypted, secret)


class ChunkNormalizationTests(TestCase):
    def test_openai_chunk(self):
        chunk = MagicMock()
        chunk.choices = [MagicMock()]
        chunk.choices[0].delta = MagicMock(content="hello ")
        chunk.usage = MagicMock(total_tokens=15)

        norm = normalize_stream_chunk(chunk)
        self.assertIsInstance(norm, AIStreamChunk)
        self.assertEqual(norm.text, "hello ")
        self.assertEqual(norm.tokens_used, 15)

    def test_gemini_chunk(self):
        chunk = MagicMock(spec=["text"])
        chunk.text = "world"
        norm = normalize_stream_chunk(chunk)
        self.assertEqual(norm.text, "world")

    def test_anthropic_chunk(self):
        chunk = MagicMock()
        chunk.type = "content_block_delta"
        chunk.delta = MagicMock(text="!")
        norm = normalize_stream_chunk(chunk)
        self.assertEqual(norm.text, "!")


class BYOKIntegrationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(
            username="student1",
            email="student1@yuvro.com",
            password="testpassword123",
        )
        self.client.force_authenticate(user=self.user)

        self.agent = AIAgent.objects.create(
            name="OpenAI GPT-4o",
            provider="openai",
            model_name="gpt-4o",
            is_active=True,
            temperature=0.7,
            max_tokens=2048,
        )

        self.session = ChatSession.objects.create(
            user=self.user,
            ai_agent=self.agent,
            title="Lab Sprint Ticket Chat",
        )

    @patch("ai_assistant.serializers.validate_provider_api_key", return_value=(True, ""))
    def test_user_can_save_and_list_byok_key(self, mock_validate):
        # 1. Create key
        resp = self.client.post(
            "/api/user-keys/",
            data={"provider": "openai", "api_key": "sk-proj-my-secret-key-1234"},
            format="json",
        )
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp.data["provider"], "openai")
        self.assertEqual(resp.data["key_hint"], "sk-proj...1234")
        self.assertTrue(resp.data["is_valid"])
        self.assertNotIn("api_key", resp.data)  # Raw key must not be exposed

        # 2. List keys
        list_resp = self.client.get("/api/user-keys/")
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        results = list_resp.data if isinstance(list_resp.data, list) else list_resp.data.get("results", [])
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["key_hint"], "sk-proj...1234")

    @patch("ai_credits.metering.CreditMeteringManager.reserve_for_chat")
    def test_byok_bypasses_credit_reservation_and_metering(self, mock_reserve):
        # Setup stored BYOK key
        UserAIKey.objects.create(
            user=self.user,
            provider="openai",
            encrypted_key=encrypt_api_key("sk-proj-my-student-key"),
            key_hint="sk-proj...key",
            is_active=True,
            is_valid=True,
        )

        mock_svc = MagicMock()
        mock_svc.generate_response = AsyncMock(return_value={
            "response": "Here is the code solution using your BYOK key.",
            "tokens_used": 150,
            "response_time_ms": 200,
            "metadata": {},
        })

        with patch.object(AIServiceFactory, "create_service", return_value=mock_svc) as mock_factory:
            resp = self.client.post(
                f"/api/sessions/{self.session.id}/send_message/",
                data={"message": "Help me with ticket 2", "stream": False},
                format="json",
            )

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data["response"], "Here is the code solution using your BYOK key.")
        self.assertTrue(resp.data["is_byok"])

        # Credit reservation must NEVER have been called for BYOK
        mock_reserve.assert_not_called()

        # Factory must have received the decrypted student key
        mock_factory.assert_called_with("openai", "gpt-4o", api_key="sk-proj-my-student-key")

    def test_byok_different_provider_does_not_deduct_50000_credits(self):
        """
        Even if the user has 50,000 credits and the default agent is OpenAI/DeepSeek,
        having an active Gemini BYOK key must route via BYOK and cut 0 credits.
        """
        from ai_credits.wallet_service import WalletService
        from ai_credits.models import CreditWallet

        with self.settings(AI_CREDITS_ENABLED=True):
            WalletService.grant_signup_bonus(self.user, amount=50000)

        UserAIKey.objects.create(
            user=self.user,
            provider="gemini",
            encrypted_key=encrypt_api_key("AIzaSyMyStudentGeminiKey1234"),
            key_hint="AIzaSy...1234",
            is_active=True,
            is_valid=True,
        )

        mock_svc = MagicMock()
        mock_svc.generate_response = AsyncMock(return_value={
            "response": "Solved via student Gemini BYOK.",
            "tokens_used": 500,
            "response_time_ms": 150,
            "metadata": {},
        })

        with patch.object(AIServiceFactory, "create_service", return_value=mock_svc) as mock_factory:
            with self.settings(AI_CREDITS_ENABLED=True):
                resp = self.client.post(
                    f"/api/sessions/{self.session.id}/send_message/",
                    data={"message": "Solve ticket", "stream": False},
                    format="json",
                )

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertTrue(resp.data["is_byok"])
        self.assertIsNone(resp.data.get("credits_used"))

        wallet = CreditWallet.objects.get(user=self.user)
        self.assertEqual(wallet.total_available, 50000)
        mock_factory.assert_called_with(
            "gemini", "gemini-2.5-flash", api_key="AIzaSyMyStudentGeminiKey1234"
        )

    def test_explicit_byok_missing_key_blocks_without_deducting_credits(self):
        """
        When user explicitly toggles BYOK ON (use_byok=True) and selects a model
        for a provider they haven't added a key for, do NOT charge platform credits.
        """
        from ai_credits.wallet_service import WalletService
        from ai_credits.models import CreditWallet

        with self.settings(AI_CREDITS_ENABLED=True):
            WalletService.grant_signup_bonus(self.user, amount=50000)

        with self.settings(AI_CREDITS_ENABLED=True):
            resp = self.client.post(
                f"/api/sessions/{self.session.id}/send_message/",
                data={"message": "Solve ticket", "stream": False, "use_byok": True},
                format="json",
            )

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(resp.data.get("error"), "byok_key_missing")

        wallet = CreditWallet.objects.get(user=self.user)
        self.assertEqual(wallet.total_available, 50000)
