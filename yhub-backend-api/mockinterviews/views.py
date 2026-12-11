import logging
import time
import traceback
import random
import re
import json

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from django.db.models import Q
from rest_framework import viewsets, filters, status, permissions
from rest_framework.decorators import action
from rest_framework.response import Response

from authentication.permissions import IsOwnerOrInstructorOrAdmin

from .models import (
    MockInterview,
    MockInterviewSubmission,
    PredefinedInterviewQuestion,
    UserInterviewProgress,
    CandidateMockInterviewQuota,
    MockInterviewPack,
    MockInterviewCreditLedger,
    DEFAULT_MOCK_PACKS,
)
from .serializers import (
    MockInterviewSerializer,
    MockInterviewSubmissionSerializer,
    CandidateMockInterviewQuotaSerializer,
    MockInterviewPackSerializer,
    MockInterviewCreditLedgerSerializer,
)
from payment.models import Payment, PaymentStatus, PurchasableItem, PurchasableType, UserEntitlement
from payment.payment_service import PaymentService
from payment.gateways.razorpay import RazorpayGateway

from ai_assistant.models import AIAgent, ChatSession, InterviewSession, ChatMessage, InterviewReport
from ai_assistant.serializers import InterviewReportSerializer
from ai_assistant.services import InterviewReportGenerator
from asgiref.sync import async_to_sync
# Evidence for the post-interview evaluation engine: records only, never changes a turn (see module).
from mockinterviews.evaluation_v2 import recording as evidence_recording
from mockinterviews.dynamic_engine.models import (
    InterviewCreateRequest,
    InterviewMode as DynMode,
    CandidateContext,
    InterviewSession as DynamicInterviewSession,
    InterviewQuestion,
    QuestionKind,
    Competency,
    new_id,
    AssessmentEvent,
    InterviewStatus as DynamicInterviewStatus,
    UnifiedAssessmentPayload,
    sanitize_null_bytes,
)
from mockinterviews.dynamic_engine.evaluator import InterviewEvaluator
from mockinterviews.dynamic_engine.reporting import InterviewReportService
from mockinterviews.dynamic_engine.payload_adapter import UnifiedPayloadAdapter

from mockinterviews.dynamic_engine.question_engine import DynamicQuestionEngine
from mockinterviews.dynamic_engine.llm import OpenAIInterviewLLM
from mockinterviews.dynamic_engine.config import get_settings

logger = logging.getLogger(__name__)

# Mock interview silence handling (the client runs the timer and sends status="silence").
SILENCE_TIMEOUT_SECONDS = 15   # react after 15s without speech
WAIT_TIMEOUT_SECONDS = 60      # after "give me a minute", wait 60s before checking in
# Introduction turns (self-intro and Alex's experience/role/project asks) are context, not graded answers.
INTRO_QUESTION_TOPICS = {"self introduction", "intro"}


def _is_intro_question(question) -> bool:
    return isinstance(question, dict) and str(question.get("topic") or "").strip().lower() in INTRO_QUESTION_TOPICS


INTERVIEW_TRANSITIONS = {
    'ask_missing_name': [
        "Before we dive in, what's your name?",
        "Could you tell me your name first?",
    ],
    'ask_missing_experience': [
        "Thanks {name}. To help me tailor the questions, how many years of experience do you have?",
    ],
    'ask_missing_skills': [
        "Got it, {name}. And what are your core technical skills or primary tech stack?",
    ],
    'repeat': [
        "Could you elaborate more on that? ",
        "Can you clarify your last point? ",
    ],
    'skip_topic': [
        "No problem, let's skip that. ",
        "Moving on then. ",
    ],
    'next_topic': [
        "Let's move to a different topic. ",
        "Great, let's switch gears. ",
    ],
    'acknowledgment': [
        "Understood. ",
        "Got it. ",
        "Okay, thanks. ",
    ],
    'first_question_intro': [
        "Thanks {name}. Let's get started. ",
        "Perfect {name}. Here is your first question: ",
    ]
}


def _admin_duration(mock_interview, requested=None) -> int:
    """Interview length in minutes: always the administrator's MockInterview.max_duration (validated).
    A value sent by the browser is ignored (logged when it differs)."""
    from mockinterviews.ai_interview.assessment_plan import admin_duration
    minutes, ignored = admin_duration(getattr(mock_interview, "max_duration", None), requested)
    if ignored:
        logger.info("Ignoring requested duration %s; administrator duration is %s", requested, minutes)
    return minutes


class MockInterviewViewSet(viewsets.ModelViewSet):
    queryset = MockInterview.objects.all()
    serializer_class = MockInterviewSerializer
    permission_classes = [IsOwnerOrInstructorOrAdmin]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]

    def get_permissions(self):
        if self.action in ["list", "retrieve", "packs"]:
            return [permissions.AllowAny()]
        if self.action in ["quota", "create_order", "verify_payment", "start_interview", "get_next_question", "my_interviews"]:
            return [permissions.IsAuthenticated()]
        return super().get_permissions()

    @action(detail=False, methods=["get"], permission_classes=[permissions.IsAuthenticated])
    def quota(self, request):
        """
        Returns the candidate's available mock interview quota.
        Guarantees 1 initial free mock interview for every candidate.
        """
        quota = CandidateMockInterviewQuota.get_or_create_quota(request.user)
        serializer = CandidateMockInterviewQuotaSerializer(quota)
        return Response(serializer.data)

    @action(detail=False, methods=["get"], permission_classes=[permissions.AllowAny])
    def packs(self, request):
        """
        Returns the catalog of available mock interview packs.
        Tiers:
          1  : ₹99/-
          5  : ₹399/-
          10 : ₹700/-
        """
        packs = list(MockInterviewPack.objects.filter(is_active=True).order_by("sort_order", "price_inr"))
        if not packs:
            for p_data in DEFAULT_MOCK_PACKS:
                p_obj, _ = MockInterviewPack.objects.get_or_create(
                    id=p_data["id"],
                    defaults=p_data
                )
                packs.append(p_obj)
        serializer = MockInterviewPackSerializer(packs, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def create_order(self, request):
        """
        Initiates a server-side validated Razorpay order for purchasing mock interviews.
        """
        pack_id = request.data.get("pack_id")
        if not pack_id:
            return Response({"error": "pack_id is required"}, status=status.HTTP_400_BAD_REQUEST)

        pack = MockInterviewPack.objects.filter(id=pack_id, is_active=True).first()
        if not pack:
            for p_data in DEFAULT_MOCK_PACKS:
                if p_data["id"] == pack_id:
                    pack, _ = MockInterviewPack.objects.get_or_create(
                        id=p_data["id"],
                        defaults=p_data
                    )
                    break

        if not pack:
            return Response({"error": f"Invalid pack_id: {pack_id}"}, status=status.HTTP_400_BAD_REQUEST)

        purchasable_item, _ = PurchasableItem.objects.get_or_create(
            item_type=PurchasableType.MOCK_INTERVIEW,
            item_id=pack.id,
            defaults={
                "name": pack.name,
                "product": "ylabs",
                "current_price": pack.price_inr,
                "is_active": True,
                "metadata": {"interviews_count": pack.interviews_count},
            }
        )

        try:
            payment_service = PaymentService()
            payment = payment_service.create_payment(
                user=request.user,
                amount=float(pack.price_inr),
                currency="INR",
                purpose=f"Mock Interview - {pack.name}",
                description=pack.description or f"Purchase of {pack.interviews_count} mock interviews",
                product="ylabs",
                gateway_name="razorpay",
                metadata={
                    "pack_id": pack.id,
                    "interviews_count": pack.interviews_count,
                    "product": "ylabs",
                },
            )
            payment.purchasable_item = purchasable_item
            payment.save(update_fields=["purchasable_item"])
        except Exception as e:
            logger.error(f"Error creating Razorpay order for user {request.user.id}: {str(e)}", exc_info=True)
            return Response(
                {"error": f"Failed to create payment order with gateway: {str(e)}"},
                status=status.HTTP_502_BAD_GATEWAY
            )

        return Response({
            "order_id": payment.gateway_order_or_intent_id,
            "payment_id": str(payment.id),
            "amount": pack.price_paise,
            "currency": "INR",
            "key_id": getattr(settings, "RAZORPAY_KEY_ID", ""),
            "name": "Yuvro Mock Interviews",
            "description": pack.name,
            "pack_id": pack.id,
            "interviews_count": pack.interviews_count,
        }, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def verify_payment(self, request):
        """
        Cryptographically verifies the Razorpay payment signature and credits mock interviews.
        """
        gateway_order_id = request.data.get("gateway_order_id")
        gateway_payment_id = request.data.get("gateway_payment_id")
        signature = request.data.get("signature")

        if not all([gateway_order_id, gateway_payment_id, signature]):
            return Response(
                {"error": "gateway_order_id, gateway_payment_id, and signature are required"},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            payment = Payment.objects.select_related("purchasable_item", "user").get(
                gateway_order_or_intent_id=gateway_order_id,
                user=request.user
            )
        except Payment.DoesNotExist:
            return Response({"error": "Payment order not found"}, status=status.HTTP_404_NOT_FOUND)

        gateway = RazorpayGateway()
        is_valid = gateway.verify_signature(
            order_id=gateway_order_id,
            payment_id=gateway_payment_id,
            signature=signature,
        )
        if not is_valid:
            logger.error(f"Invalid Razorpay signature for mock interview order {gateway_order_id}")
            return Response(
                {"status": "FAILED", "error": "Invalid signature"},
                status=status.HTTP_400_BAD_REQUEST
            )

        quota = CandidateMockInterviewQuota.get_or_create_quota(request.user)

        with transaction.atomic():
            if payment.status in [PaymentStatus.SUCCESS_OR_CAPTURED, PaymentStatus.AUTHORIZED]:
                serializer = CandidateMockInterviewQuotaSerializer(quota)
                return Response({
                    "status": "SUCCESS",
                    "message": "Payment was already verified and credited.",
                    "quota": serializer.data,
                })

            payment.gateway_payment_or_charge_id = gateway_payment_id
            payment.status = PaymentStatus.SUCCESS_OR_CAPTURED
            payment.completed_at = timezone.now()
            payment.latest_successfull_payment = {
                "status": payment.status,
                "amount": float(payment.amount),
                "signature": signature,
                "verified_at": payment.completed_at.isoformat(),
            }
            payment.save(update_fields=["gateway_payment_or_charge_id", "status", "completed_at", "latest_successfull_payment"])

            pack_id = payment.metadata.get("pack_id")
            interviews_count = int(payment.metadata.get("interviews_count", 0))
            if not interviews_count and pack_id:
                pack = MockInterviewPack.objects.filter(id=pack_id).first()
                if pack:
                    interviews_count = pack.interviews_count

            if not interviews_count and payment.purchasable_item and payment.purchasable_item.metadata:
                interviews_count = int(payment.purchasable_item.metadata.get("interviews_count", 1))

            if not interviews_count:
                interviews_count = 1

            quota = CandidateMockInterviewQuota.objects.select_for_update().get(id=quota.id)
            quota.purchased_interviews += interviews_count
            quota.save(update_fields=["purchased_interviews", "updated_at"])

            MockInterviewCreditLedger.objects.create(
                user=request.user,
                quota=quota,
                entry_type=MockInterviewCreditLedger.TYPE_PURCHASE,
                delta=interviews_count,
                balance_after=quota.available_interviews,
                payment=payment,
                description=f"Purchased {interviews_count} mock interview(s)",
            )

            if payment.purchasable_item:
                UserEntitlement.objects.get_or_create(
                    user=request.user,
                    payment=payment,
                    purchasable_item=payment.purchasable_item,
                )

        serializer = CandidateMockInterviewQuotaSerializer(quota)
        return Response({
            "status": "SUCCESS",
            "message": f"Successfully added {interviews_count} mock interview(s) to your balance.",
            "quota": serializer.data,
        })

    @action(detail=False, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def polish_query(self, request):
        """
        Turns code the candidate DICTATED by voice into clean code for the editor.

        It is a transcriber, never a solver:
        - Conversation (thinking aloud, questions, "end the interview") is NOT code.
          It is returned as speech (`is_speech`, `speech_text`) and `polished_code`
          stays empty, so it never lands in the editor.
        - An end-interview request is flagged with `end_intent` so the client can
          send `speech_text` to the interview endpoint for confirmation.
        - The LLM never sees the interview question, so it cannot write the answer,
          and output much longer than what was dictated is rejected.
        """
        raw_text = (request.data.get("text") or "").strip()
        language = (request.data.get("language") or "code").strip() or "code"

        def speech_response(end_intent=False, error=None):
            payload = {
                "polished_code": "",
                "is_speech": True,
                "end_intent": end_intent,
                "speech_text": raw_text,
            }
            if error:
                payload["error"] = error
            return Response(payload, status=status.HTTP_200_OK)

        if not raw_text:
            return Response(
                {"polished_code": "", "is_speech": False, "end_intent": False, "speech_text": ""},
                status=status.HTTP_200_OK,
            )

        from mockinterviews.ai_interview.interview_engine import detect_end_interview_intent

        # Dictation only happens while coding, so "I'm done" here means the code is done.
        has_end_intent, confidence = detect_end_interview_intent(raw_text, during_coding=True)
        if has_end_intent and confidence >= 0.7:
            return speech_response(end_intent=True)

        system_prompt = (
            f"You transcribe {language} code that a candidate dictates out loud in a live coding interview.\n"
            "You are a transcriber, NOT a programmer. The candidate must write the solution themselves.\n"
            "Rules:\n"
            "1. Output only code the speaker explicitly dictated: the keywords, names, operators and values they said.\n"
            "2. Never add lines, logic, conditions, imports, fixes or completions the speaker did not say. "
            "Never solve the problem or guess what comes next. Partial or broken code stays partial or broken.\n"
            "3. You may fix speech-recognition mishearings and formatting only "
            "(e.g. 'total under score count' -> 'total_count', 'equals equals' -> '==', indentation, casing of keywords).\n"
            "4. If the transcript is conversation rather than dictated code (thinking aloud, explaining an approach, "
            "asking a question, asking for a hint, saying they are stuck, asking to skip, stop or end), it is speech.\n"
            'Return ONLY JSON: {"kind": "code" | "speech", "code": "<dictated code, or empty string for speech>"}'
        )

        try:
            from asgiref.sync import async_to_sync
            from mockinterviews.ai_interview.json_parser import parse_json_response
            from mockinterviews.ai_interview.llm_client import get_llm_client

            llm = get_llm_client()
            raw_reply = async_to_sync(llm.generate)(
                prompt=f"Raw dictated transcript:\n{raw_text}",
                system_prompt=system_prompt,
                max_tokens=600,
                temperature=0.0,
            )
            parsed = parse_json_response(raw_reply)
        except Exception as e:
            logger.warning(f"Error polishing dictated code with LLM: {e}")
            return speech_response(error=str(e))

        if not isinstance(parsed, dict) or str(parsed.get("kind", "")).lower() != "code":
            return speech_response()

        clean_code = str(parsed.get("code") or "")
        clean_code = re.sub(r"^```[a-zA-Z]*\n?", "", clean_code.strip())
        clean_code = re.sub(r"\n?```$", "", clean_code).strip()
        if not clean_code:
            return speech_response()

        # Guard against the model writing code nobody dictated.
        dictated_tokens = len(re.findall(r"\w+", raw_text))
        code_tokens = len(re.findall(r"\w+", clean_code))
        if code_tokens > dictated_tokens * 2 + 10:
            logger.warning(
                "polish_query rejected invented code: %d code tokens from %d dictated tokens",
                code_tokens,
                dictated_tokens,
            )
            return speech_response(error="output_longer_than_dictation")

        return Response(
            {"polished_code": clean_code, "is_speech": False, "end_intent": False, "speech_text": ""},
            status=status.HTTP_200_OK,
        )

    search_fields = ["title", "description"]
    ordering_fields = ["created_at", "updated_at"]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)

    def get_queryset(self):
        try:
            if not MockInterview.objects.filter(title__iexact="MongoDB Development").exists():
                from django.contrib.auth import get_user_model
                User = get_user_model()
                admin_user = User.objects.filter(is_superuser=True).first() or User.objects.first()
                if admin_user:
                    MockInterview.objects.create(
                        title="MongoDB Development",
                        description="Adaptive AI-powered MongoDB technical interview. Evaluates document schema design, aggregation pipelines, indexing, replica sets, sharding, and query performance in real-time.",
                        instructions="Hands-free interactive AI interview. Answer aloud through your microphone or text. The Vitarka Dynamic Engine adapts questions dynamically based on your candidate responses.",
                        max_duration=30,
                        interview_mode="automatic",
                        products=["ylabs", "ycode", "ycampus"],
                        required_skills=[
                            "MongoDB",
                            "NoSQL",
                            "Aggregation Pipeline",
                            "Indexing & Query Optimization",
                            "Schema Design",
                            "Replica Sets & Sharding"
                        ],
                        optional_skills=[
                            "Mongoose",
                            "MongoDB Atlas",
                            "WiredTiger",
                            "Transactions",
                            "Data Modeling"
                        ],
                        publish_status="active",
                        created_by=admin_user
                    )
        except Exception:
            pass

        qs = super().get_queryset()
        publish_status_param = self.request.query_params.get("publish_status")
        product_param = self.request.query_params.get("product")

        q = Q()
        if publish_status_param:
            q &= Q(publish_status=publish_status_param)
        if product_param:
            q &= Q(products__contains=[product_param]) | Q(products__contains=[product_param.lower()])

        if q:
            qs = qs.filter(q)

        return qs.prefetch_related('predefined_questions')

    def _analyze_intro_answer(self, text):
        if not text or len(text.strip()) < 2:
            return {}

        clean = text.strip()
        extracted = {}

        # 1. Fast regex extraction (instant <1ms response)
        # "I'm a fresher" / "I am from Hyderabad" must not become the name "A" / "From".
        not_names = {
            "a", "an", "the", "from", "working", "currently", "fresher", "student", "studying", "here",
            "going", "doing", "interested", "in", "at", "with", "and", "so", "also", "very", "really",
            "just", "trying", "looking", "passionate", "learning", "pursuing", "graduate", "graduated",
            "developer", "engineer", "software", "full", "backend", "frontend", "good", "fine", "ok", "okay",
            "not", "ready", "sorry", "fine", "glad", "happy", "excited", "new", "into", "basically", "actually",
            "having", "intern", "interning", "employed", "unemployed", "final", "third", "second", "first",
        }
        for name_match in re.finditer(r"\b(?:my name is|name is|i am|i'm|im|this is|myself|call me)\s+([A-Za-z]+)", clean, re.IGNORECASE):
            candidate = name_match.group(1)
            if candidate.lower() not in not_names and len(candidate) >= 2:
                extracted["name"] = candidate.capitalize()
                break

        # Digits or words: speech-to-text often writes "eight years" instead of "8 years".
        exp_match = re.search(
            r"((?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|a|an)"
            r"(?:\s+and\s+a\s+half)?\s*\+?\s*(?:plus\s+)?(?:years?|yrs?|months?)(?:\s+of\s+experience)?|fresher|graduate|intern|student)",
            clean, re.IGNORECASE,
        )
        if exp_match:
            extracted["experience"] = exp_match.group(1)

        known_skills = ["python", "javascript", "typescript", "react", "django", "node", "sql", "java", "c++", "aws", "docker"]
        found_skills = [s.capitalize() for s in known_skills if re.search(rf"\b{s}\b", clean, re.IGNORECASE)]
        if found_skills:
            extracted["skills"] = ", ".join(found_skills)

        # No LLM call here: it added a full extra round-trip before the first technical
        # question. Alex reads the whole introduction itself and asks for missing details
        # (experience, role, projects) politely in the following turns.
        return extracted

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def start_interview(self, request, pk=None):
        try:
            # Determine interview source: "student" (student mock interview) vs "evaluation" (lab assessment discussion)
            source = request.data.get('source') or request.data.get('interview_source') or request.data.get('origin')
            if not source:
                # If evaluation parameters are present, mark as evaluation; otherwise default to student side
                if (
                    request.data.get('discussion_max_score') is not None or 
                    request.data.get('max_score') is not None or 
                    request.data.get('candidate_context')
                ):
                    source = 'evaluation'
                else:
                    source = 'student'

            # 1. Student Mock Interview -> Route to Engine 1 (AI Interview Engine)
            if source == 'student':
                return self.start_ai_interview(request, pk)

            # 2. Evaluation Assessment Discussion -> Proceed with Engine 2 (Dynamic Question Engine)
            user = request.user
            mock_interview = self.get_object()

            force = request.data.get('force', False)
            active_session = not force and MockInterviewSubmission.objects.filter(
                user=user,
                status__in=[MockInterviewSubmission.STATUS_STARTED, MockInterviewSubmission.STATUS_IN_PROGRESS]
            ).exists()
            if active_session:
                return Response(
                    {'error': 'You already have an active test, assessment, or interview session in progress. Please complete or cancel it before starting a new one.'},
                    status=status.HTTP_400_BAD_REQUEST
                )

            experience_level = request.data.get('experience_level', 'Beginner')
            selected_duration = request.data.get('selected_duration')
            resume_file = request.FILES.get('resume')

            progress, created = UserInterviewProgress.objects.get_or_create(
                user=user,
                mock_interview=mock_interview
            )

            current_cycle_step = progress.completed_count
            is_master = current_cycle_step >= 5
            
            mode_str = getattr(mock_interview, 'interview_mode', 'automatic').lower()
            try:
                engine_mode = DynMode(mode_str)
            except ValueError:
                engine_mode = DynMode.AUTOMATIC
                mode_str = "automatic"
            
            interview_type = mode_str
            
            context_text = ""
            if resume_file:
                try:
                    from pypdf import PdfReader
                    reader = PdfReader(resume_file)
                    for page in reader.pages:
                        text = page.extract_text()
                        if text: context_text += text + "\n"
                except Exception as e:
                    logger.warning(f"Error parsing resume: {e}")

            if not context_text.strip():
                context_text = "No specific background provided."

            resume_context_text = context_text
            candidate_context_frontend = request.data.get('candidate_context', '')
            if candidate_context_frontend:
                context_text += f"\n\nCandidate Assessment & Labs Context:\n{candidate_context_frontend}"

            ai_agent = (
                AIAgent.objects.filter(name="DeepSeek Flash").first()
                or AIAgent.objects.filter(is_active=True).first()
                or AIAgent.objects.first()
            )
            
            # The administrator's duration is authoritative (the request can no longer override it).
            duration_mins = _admin_duration(mock_interview, selected_duration)
            
            chat_session = None
            interview_session = None
            if ai_agent:
                chat_session = ChatSession.objects.create(
                    user=user,
                    ai_agent=ai_agent,
                    title=f"Mock Interview - {mock_interview.title}",
                    page="mock_interview",
                    context={
                        "role": mock_interview.title,
                        "level": experience_level,
                        "difficulty": experience_level,
                        "duration_minutes": duration_mins,
                        "candidate_info": context_text,
                        "required_skills": mock_interview.required_skills
                    }
                )
                
                interview_session = InterviewSession.objects.create(
                    user=user,
                    chat_session=chat_session,
                    role_title=mock_interview.title,
                    role_level=experience_level,
                    difficulty=experience_level,
                    duration_minutes=duration_mins,
                    resume_file=resume_file
                )

            submission = MockInterviewSubmission.objects.create(
                mock_interview=mock_interview,
                user=user,
                status=MockInterviewSubmission.STATUS_STARTED,
                experience_level=experience_level,
                chat_session=chat_session,
                old_chat_session_id=str(chat_session.id) if chat_session else None,
                interview_type=interview_type,
                selected_duration=duration_mins or 0,
                resume=resume_file
            )

            recruiter_qs = []
            if engine_mode in [DynMode.HYBRID, DynMode.CUSTOM]:
                tree = mock_interview.predefined_questions.filter(level=1).order_by('id')
                recruiter_qs = [q.text for q in tree]
                
                # Ensure Pydantic constraints are met
                if not recruiter_qs:
                    recruiter_qs = ["Could you please introduce yourself and discuss your relevant background?"]
                
                if engine_mode == DynMode.HYBRID and len(recruiter_qs) > 2:
                    recruiter_qs = recruiter_qs[:2]

            disc_max_val = request.data.get('discussion_max_score') or request.data.get('max_score')
            session_metadata = {
                "mock_interview_id": mock_interview.id,
                "selected_duration": duration_mins or 0,
            }
            if disc_max_val is not None:
                try:
                    session_metadata["discussion_max_score"] = float(disc_max_val)
                except (ValueError, TypeError):
                    pass

            if candidate_context_frontend:
                adapter = UnifiedPayloadAdapter()
                dynamic_payload = UnifiedAssessmentPayload.model_validate({
                    "candidate_context": candidate_context_frontend,
                    "force": force,
                    "sequential": request.data.get('sequential'),
                    "discussion_mode": engine_mode.value,
                    "candidate": {
                        "id": str(user.id),
                        "experience_level": experience_level,
                        "resume_summary": resume_context_text,
                    },
                    "job_description": {
                        "role": mock_interview.title,
                        "summary": mock_interview.description,
                        "requirements": mock_interview.required_skills,
                    },
                    "recruiter_questions": recruiter_qs,
                    "metadata": session_metadata,
                })
                req = adapter.to_create_request(dynamic_payload)
                dyn_session = DynamicInterviewSession.from_create_request(req)
                settings = get_settings()
                dynamic_engine = DynamicQuestionEngine(
                    max_followups_per_topic=settings.max_followups_per_topic,
                )
                for event in adapter.to_assessment_events(dynamic_payload):
                    dynamic_engine.ingest_event(dyn_session, event)
            else:
                req = InterviewCreateRequest(
                    mode=engine_mode,
                    candidate=CandidateContext(
                        candidate_id=str(user.id),
                        target_role=mock_interview.title,
                        resume=context_text,
                        job_description=mock_interview.description
                    ),
                    recruiter_questions=recruiter_qs,
                    metadata=session_metadata,
                )
                dyn_session = DynamicInterviewSession.from_create_request(req)

            candidate_name = f"{user.first_name} {user.last_name}".strip() or user.username or ""
            if candidate_name:
                dyn_session.candidate.metadata["profile_name"] = candidate_name

            greeting = f"Hello! I'm your AI interviewer today. We'll be discussing the {mock_interview.title} role. To start, could you please introduce yourself?"
            
            # Register greeting as the active initial question in the dynamic session
            intro_q = InterviewQuestion(
                id=new_id("q-intro"),
                prompt=greeting,
                kind=QuestionKind.DYNAMIC_FOLLOW_UP,
                competency_targets=[Competency.COMMUNICATION],
                rationale="Candidate introduction and ice-breaker",
                metadata={"is_intro": True, "probe_axis": "introduction", "topic_key": "introduction"},
            )
            dyn_session.questions.append(intro_q)
            dyn_session.current_question_id = intro_q.id
            dyn_session.turn_index = 0

            submission.session_state = sanitize_null_bytes(dyn_session.model_dump(mode='json'))
            submission.state_data = {
                "source": "evaluation",
                "interview_type": "evaluation"
            }
            submission.save(update_fields=['session_state', 'state_data'])
            
            if chat_session:
                ChatMessage.objects.create(
                    chat_session=chat_session,
                    message_type="assistant",
                    content=greeting
                )
            
            first_question_text = greeting

            return Response({
                'submission_id': submission.id,
                'interview_session_id': str(interview_session.id) if interview_session else None,
                'chat_session_id': str(chat_session.id) if chat_session else None,
                'status': submission.status,
                'interview_type': mode_str,
                'interview_mode': mode_str,
                'first_question': first_question_text,
                'progress': {
                    "completed_count": current_cycle_step,
                    "is_master": is_master
                }
            })

        except Exception as e:
            logger.error(f"Error starting interview: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def get_next_question(self, request, pk=None):
        try:
            mock_interview = self.get_object()
            interview_session_id = request.data.get('interview_session_id')
            user_answer = request.data.get('user_answer', '')
            status_code = request.data.get('status', 'normal')

            if not interview_session_id:
                return Response({"error": "No interview session ID provided"}, status=status.HTTP_400_BAD_REQUEST)

            interview_session = InterviewSession.objects.filter(id=interview_session_id).first()
            if not interview_session:
                sub = MockInterviewSubmission.objects.filter(id=interview_session_id).first()
                if sub and sub.chat_session and hasattr(sub.chat_session, 'interview_session'):
                    interview_session = sub.chat_session.interview_session
            if not interview_session:
                return Response({"error": "Session not found"}, status=status.HTTP_404_NOT_FOUND)
                
            chat_session = interview_session.chat_session

            sub = MockInterviewSubmission.objects.filter(
                user=request.user, 
                mock_interview=mock_interview, 
                chat_session=chat_session
            ).first()

            # Determine whether interview is from student side or from evaluation
            source = request.data.get('source') or request.data.get('interview_source')
            if not source:
                if sub and sub.state_data and sub.state_data.get('source'):
                    source = sub.state_data.get('source')
                elif interview_session and interview_session.state_data and interview_session.state_data.get('source'):
                    source = interview_session.state_data.get('source')
                elif sub and (sub.interview_type == 'full_ai' or (sub.state_data and sub.state_data.get('interview_type') == 'full_ai')):
                    source = 'student'
                elif sub and sub.session_state and not (sub.state_data and sub.state_data.get('interview_type')):
                    source = 'evaluation'
                else:
                    source = 'student'

            # 1. Student Mock Interview -> Route to Engine 1
            if source == 'student':
                return self.get_next_ai_question(request, pk)

            # 2. Evaluation Assessment Discussion -> Proceed with Engine 2 (Dynamic Question Engine)

            state = interview_session.state_data or {}

            if user_answer and user_answer.strip():
                ChatMessage.objects.create(
                    chat_session=chat_session,
                    message_type="user",
                    content=user_answer
                )

            # Use Dynamic Engine if initialized
            submission = MockInterviewSubmission.objects.filter(
                user=request.user, 
                mock_interview=mock_interview, 
                chat_session=chat_session
            ).first()
            if submission and submission.session_state:
                dyn_session = DynamicInterviewSession.model_validate(submission.session_state)
                settings = get_settings()
                engine = DynamicQuestionEngine(
                    llm_client=OpenAIInterviewLLM.from_settings(settings),
                    max_followups_per_topic=settings.max_followups_per_topic,
                )
                
                # Store profile name if not present; candidate conversational name is learned from spoken intro
                if not dyn_session.candidate.metadata.get("profile_name") and request.user:
                    user_display = f"{request.user.first_name} {request.user.last_name}".strip() or request.user.username
                    if user_display:
                        dyn_session.candidate.metadata["profile_name"] = user_display

                # First handle any answer provided
                if user_answer and user_answer.strip():
                    target_q_id = dyn_session.current_question_id
                    if not target_q_id and dyn_session.questions:
                        target_q_id = dyn_session.questions[-1].id
                    if target_q_id:
                        engine.record_answer(dyn_session, target_q_id, user_answer)
                
                # Advance question
                force_new = (status_code == 'skip')
                question = engine.next_question(dyn_session, force_new=force_new)
                
                submission.session_state = sanitize_null_bytes(dyn_session.model_dump(mode='json'))
                submission.save(update_fields=['session_state'])
                
                if chat_session:
                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=question.prompt
                    )
                return Response({
                    "question": question.prompt,
                    "is_finished": False,
                    "question_id": question.id,
                    "question_kind": question.kind.value,
                    "competency_targets": [competency.value for competency in question.competency_targets],
                    "evidence_event_ids": question.evidence_event_ids,
                    "evidence_answer_ids": question.evidence_answer_ids,
                    "rationale": question.rationale,
                    "metadata": question.metadata,
                    "llm_calls": [call.model_dump(mode='json') for call in dyn_session.llm_calls[-3:]],
                })


            planned_questions = state.get('planned_questions', [])
            current_main_index = state.get('current_main_index', -1)
            current_node_id = state.get('current_node_id')

            intro_details = state.get('intro_details', {'name': None, 'experience': None, 'skills': None, 'attempts': 0, 'completed': False})

            if current_main_index == -1 and not intro_details.get('completed'):
                if user_answer and user_answer.strip():
                    intro_details['attempts'] = intro_details.get('attempts', 0) + 1
                    new_details = self._analyze_intro_answer(user_answer)
                    if new_details.get('name'): intro_details['name'] = new_details['name']
                    if new_details.get('experience'): intro_details['experience'] = new_details['experience']
                    if new_details.get('skills'): intro_details['skills'] = new_details['skills']

                    intro_details['completed'] = True
                    state['intro_details'] = intro_details
                    
                    interview_session.state_data = state
                    interview_session.save()
                else:
                    state['intro_details'] = intro_details
                    interview_session.state_data = state
                    interview_session.save()
                    
                    ask_phrase = ""
                    if not intro_details.get('name'):
                        ask_phrase = random.choice(INTERVIEW_TRANSITIONS['ask_missing_name'])
                    elif not intro_details.get('experience'):
                        name = intro_details.get('name') or request.user.first_name or request.user.username or "there"
                        ask_phrase = random.choice(INTERVIEW_TRANSITIONS['ask_missing_experience']).format(name=name)
                    elif not intro_details.get('skills'):
                        name = intro_details.get('name') or request.user.first_name or request.user.username or "there"
                        ask_phrase = random.choice(INTERVIEW_TRANSITIONS['ask_missing_skills']).format(name=name)

                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=ask_phrase
                    )
                    return Response({
                        "question": ask_phrase,
                        "is_finished": False
                    })

            if status_code == 'repeat' and current_node_id:
                try:
                    curr_node = PredefinedInterviewQuestion.objects.get(id=current_node_id)
                    transition = random.choice(INTERVIEW_TRANSITIONS['repeat'])
                    return Response({
                        "question": transition + curr_node.text,
                        "is_finished": False
                    })
                except PredefinedInterviewQuestion.DoesNotExist:
                    pass

            next_node = None
            is_new_main_topic = False
            is_skip = (status_code == 'skip')
            
            if current_node_id and status_code == 'normal':
                try:
                    curr_node = PredefinedInterviewQuestion.objects.get(id=current_node_id)
                    follow_ups = curr_node.follow_ups.all().order_by('created_at')
                    
                    asked_in_session = state.get('asked_in_session', [])
                    for fu in follow_ups:
                        if str(fu.id) not in asked_in_session:
                            next_node = fu
                            break
                except PredefinedInterviewQuestion.DoesNotExist:
                    pass
            
            if not next_node:
                current_main_index += 1
                if current_main_index < len(planned_questions):
                    next_node_id = planned_questions[current_main_index]
                    try:
                        next_node = PredefinedInterviewQuestion.objects.get(id=next_node_id)
                        is_new_main_topic = True
                    except PredefinedInterviewQuestion.DoesNotExist:
                        return self.get_next_question(request, pk)
                else:
                    farewell = "Thank you! That concludes our discussion for today. I'll now finalize your performance report."
                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=farewell
                    )
                    return Response({
                        "question": farewell,
                        "is_finished": True
                    })

            transition = ""
            if current_node_id is None:
                intro_details = state.get('intro_details', {})
                first_name = intro_details.get('name') or request.user.first_name or request.user.username

                transition_template = random.choice(INTERVIEW_TRANSITIONS['first_question_intro'])
                transition = transition_template.format(name=first_name)
            else:
                if is_skip:
                    transition = random.choice(INTERVIEW_TRANSITIONS['skip_topic'])
                elif is_new_main_topic:
                    transition = random.choice(INTERVIEW_TRANSITIONS['next_topic'])
                elif status_code == 'normal':
                    transition = random.choice(INTERVIEW_TRANSITIONS['acknowledgment'])
                    
            final_question_text = transition + next_node.text

            asked_in_session = state.get('asked_in_session', [])
            asked_in_session.append(str(next_node.id))
            
            state['current_main_index'] = current_main_index
            state['current_node_id'] = str(next_node.id)
            state['asked_in_session'] = list(set(asked_in_session))
            
            interview_session.state_data = state
            interview_session.save()

            ChatMessage.objects.create(
                chat_session=chat_session,
                message_type="assistant",
                content=final_question_text
            )

            return Response({
                "question": final_question_text,
                "is_finished": False
            })

        except Exception as e:
            logger.error(f"Error in get_next_question: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": "Internal server error during question progression"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def start_ai_interview(self, request, pk=None):
        try:
            user = request.user
            mock_interview = self.get_object()

            force = request.data.get('force', False)
            active_session = not force and MockInterviewSubmission.objects.filter(
                user=user,
                status__in=[MockInterviewSubmission.STATUS_STARTED, MockInterviewSubmission.STATUS_IN_PROGRESS]
            ).exists()
            if active_session:
                return Response(
                    {'error': 'You already have an active test, assessment, or interview session in progress. Please complete or cancel it before starting a new one.'},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # Check candidate mock interview quota
            quota = CandidateMockInterviewQuota.get_or_create_quota(user)
            if quota.available_interviews <= 0:
                return Response(
                    {
                        "error": "You have 0 mock interviews remaining. Please purchase more mock interviews to continue.",
                        "code": "INSUFFICIENT_MOCK_INTERVIEWS",
                        "available_interviews": 0,
                    },
                    status=status.HTTP_402_PAYMENT_REQUIRED
                )

            experience_level = request.data.get('experience_level', 'Beginner')
            selected_duration = request.data.get('selected_duration') or request.data.get('duration')
            resume_file = request.FILES.get('resume')

            progress, created = UserInterviewProgress.objects.get_or_create(
                user=user,
                mock_interview=mock_interview
            )

            current_cycle_step = progress.completed_count
            is_master = current_cycle_step >= 5
            
            main_pool = PredefinedInterviewQuestion.objects.filter(
                mock_interview=mock_interview,
                level=1
            )
            has_predefined = main_pool.exists() and getattr(mock_interview, "interview_mode", "") != "automatic"

            if is_master or not has_predefined:
                interview_type = "full_ai"
            else:
                interview_type = "predefined"

            context_text = ""
            if resume_file:
                try:
                    from pypdf import PdfReader
                    reader = PdfReader(resume_file)
                    for page in reader.pages:
                        text = page.extract_text()
                        if text: context_text += text + "\n"
                except Exception as e:
                    logger.warning(f"Error parsing resume: {e}")

            if not context_text.strip():
                try:
                    if hasattr(user, "profile"):
                        profile = user.profile
                        context_text += f"Name: {profile.user.get_full_name()}\n"
                        context_text += f"Title: {getattr(profile, 'title', '')}\n"
                        context_text += f"About: {getattr(profile, 'about', '')}\n"
                except Exception:
                    pass

            if not context_text.strip():
                context_text = "No specific background provided."

            ai_agent = (
                AIAgent.objects.filter(name="DeepSeek Flash").first()
                or AIAgent.objects.filter(is_active=True).first()
                or AIAgent.objects.first()
            )

            # The administrator's duration is authoritative (the request can no longer override it).
            duration_mins = _admin_duration(mock_interview, selected_duration)

            chat_session = None
            interview_session = None
            if ai_agent:
                chat_session = ChatSession.objects.create(
                    user=user,
                    ai_agent=ai_agent,
                    title=f"Mock Interview - {mock_interview.title}",
                    page="mock_interview",
                    context={
                        "role": mock_interview.title,
                        "level": experience_level,
                        "difficulty": experience_level,
                        "duration_minutes": duration_mins,
                        "candidate_info": context_text,
                        "required_skills": mock_interview.required_skills
                    }
                )

                interview_session = InterviewSession.objects.create(
                    user=user,
                    chat_session=chat_session,
                    role_title=mock_interview.title,
                    role_level=experience_level,
                    difficulty=experience_level,
                    duration_minutes=duration_mins,
                    resume_file=resume_file
                )

            submission = MockInterviewSubmission.objects.create(
                mock_interview=mock_interview,
                user=user,
                status=MockInterviewSubmission.STATUS_STARTED,
                experience_level=experience_level,
                chat_session=chat_session,
                old_chat_session_id=str(chat_session.id) if chat_session else None,
                interview_type=interview_type,
                selected_duration=duration_mins or 0,
                resume=resume_file
            )

            # Deduct 1 mock interview from quota
            with transaction.atomic():
                q = CandidateMockInterviewQuota.objects.select_for_update().get(id=quota.id)
                q.used_interviews += 1
                q.save(update_fields=["used_interviews", "updated_at"])
                MockInterviewCreditLedger.objects.create(
                    user=user,
                    quota=q,
                    entry_type=MockInterviewCreditLedger.TYPE_CONSUME,
                    delta=-1,
                    balance_after=q.available_interviews,
                    submission=submission,
                    description=f"Mock interview started: {mock_interview.title}",
                )

            is_sequential = str(request.data.get('sequential', '')).lower() in ['true', '1', 'yes']

            greeting = f"Hello! I'm your AI interviewer today. We'll be discussing the {mock_interview.title} role. To start, could you please introduce yourself?"
            if chat_session:
                ChatMessage.objects.create(
                    chat_session=chat_session,
                    message_type="assistant",
                    content=greeting
                )
            first_question_text = greeting
            first_question_id = "intro"

            if interview_type == "predefined":
                if is_sequential:
                    selected_mains = list(main_pool.order_by('created_at'))
                else:
                    available_pool = main_pool.exclude(id__in=progress.asked_questions)
                    if available_pool.count() < 10:
                        progress.asked_questions = []
                        progress.save()
                        available_pool = main_pool
                    selected_mains = list(available_pool.order_by('?')[:10])

                planned_ids = [str(q.id) for q in selected_mains]

                state_data = {
                    "source": "student",
                    "interview_type": "predefined",
                    "current_main_index": -1,
                    "current_node_id": None,
                    "planned_questions": planned_ids,
                    "asked_in_session": [],
                    "intro_details": {"name": None, "experience": None, "skills": None, "attempts": 0, "completed": False}
                }
            else:
                duration_mins = _admin_duration(mock_interview, selected_duration)
                # Full AI mode: adaptive questions flow continuously for the interview duration without an artificial count ceiling
                num_questions = None

                all_skills = list(mock_interview.required_skills or [])
                for opt in (mock_interview.optional_skills or []):
                    if opt not in all_skills:
                        all_skills.append(opt)
                if not all_skills:
                    all_skills = [mock_interview.title]

                if "python" in mock_interview.title.lower():
                    python_core_topics = [
                        "Data Structures (Lists, Tuples, Sets, Dicts)",
                        "Functions, Scopes & Decorators",
                        "OOP Design & Inheritance",
                        "Exception Handling & Debugging",
                        "Iterators, Generators & Comprehensions",
                        "AsyncIO & Asynchronous Programming",
                        "Web Frameworks (FastAPI / Django)",
                        "Unit Testing & Pytest",
                        "Memory Management & Mutability"
                    ]
                    for pt in python_core_topics:
                        if pt not in all_skills:
                            all_skills.append(pt)
                elif "node" in mock_interview.title.lower():
                    node_core_topics = [
                        "Event Loop, Libuv & Concurrency",
                        "Asynchronous JavaScript (Promises, Async/Await, Microtasks)",
                        "Streams, Buffers & File System",
                        "Modules (CommonJS vs ES Modules)",
                        "HTTP, REST APIs & Frameworks (Express / NestJS / Fastify)",
                        "Middleware, Error Handling & Logging",
                        "Database Integration (SQL / NoSQL / ORMs)",
                        "Authentication & Security (JWT, CORS, OWASP, Rate Limiting)",
                        "Performance Optimization, Clustering & Worker Threads",
                        "Unit Testing & Integration Testing (Jest, Supertest)"
                    ]
                    for nt in node_core_topics:
                        if nt not in all_skills:
                            all_skills.append(nt)
                elif "mongodb" in mock_interview.title.lower() or "mongo" in mock_interview.title.lower():
                    mongo_core_topics = [
                        "Document Data Modeling & Schema Design",
                        "CRUD Operations & Query Operators",
                        "Aggregation Framework & Pipeline Stages ($match, $group, $project)",
                        "Indexing Strategies (Compound, Multikey, Text, TTL)",
                        "Replication & Replica Sets (Election, Heartbeats, Oplog)",
                        "Sharding Architecture & Chunk Balancing",
                        "ACID Multi-Document Transactions",
                        "Performance Tuning, Explain Plans & Profiling",
                        "Storage Engine (WiredTiger) & Concurrency Control",
                        "Security, Access Control & MongoDB Atlas"
                    ]
                    for mt in mongo_core_topics:
                        if mt not in all_skills:
                            all_skills.append(mt)
                elif "llm" in mock_interview.title.lower() or "agent" in mock_interview.title.lower():
                    llm_agent_core_topics = [
                        "AI Agent Architecture & Reasoning Loops (ReAct, Plan-and-Solve, Reflection)",
                        "Tool Calling, Function Execution & Schema Definition (Pydantic / JSON Schema)",
                        "Production Resiliency: Model Fallbacks, Timeouts, Retries & Circuit Breakers",
                        "RAG Architecture: Semantic Chunking, Vector Embeddings, Hybrid Search & Reranking",
                        "Model Selection & Dynamic Routing (Tiered Latency, Cost, Task Complexity)",
                        "Agent Memory Patterns (Working Context, Conversation Buffers, Long-term Vector Memory)",
                        "Vibe Coding Workflows: Validating, Linting, Testing & Sandboxing LLM-Generated Code",
                        "Multi-Agent Orchestration & Subagent Delegation (Supervisor vs Peer-to-Peer)",
                        "Context Window Optimization, Prompt Caching & Token Management",
                        "LLM Guardrails, Safety Validation & Hallucination Detection (NeMo, Guardrails AI, Ragas)"
                    ]
                    for lt in llm_agent_core_topics:
                        if lt not in all_skills:
                            all_skills.append(lt)
                elif "django" in mock_interview.title.lower():
                    django_core_topics = [
                        "Django Request-Response Lifecycle & Custom Middleware",
                        "Django ORM Optimization (select_related, prefetch_related, N+1 query problem, indexing)",
                        "Django REST Framework (Serializers, ModelSerializer validation, ViewSets, Permissions)",
                        "Authentication & Security (Custom User Models, JWT, Session auth, CSRF & XSS protection)",
                        "Database Migrations, Schema Evolution & Transaction Management (atomic)",
                        "Asynchronous Background Processing (Celery, Redis, Task queuing & Retry policies)",
                        "Caching Strategies (Redis cache backend, per-view caching, low-level cache API)",
                        "Django Channels, WebSockets & ASGI Architecture",
                        "Automated Testing (pytest-django, APITestCase, factory_boy, mocking)",
                        "Production Deployment & Performance Tuning (Gunicorn, Uvicorn, Database connection pooling)"
                    ]
                    for dt in django_core_topics:
                        if dt not in all_skills:
                            all_skills.append(dt)
                elif "forward deployed" in mock_interview.title.lower() or "fde" in mock_interview.title.lower():
                    fde_core_topics = [
                        "Enterprise Systems Integration & Custom API Connectors (REST, GraphQL, gRPC, Webhooks)",
                        "Data Pipeline Engineering, Ingestion & Schema Reconciliation for Messy Client Data",
                        "Cloud Infrastructure, Containerization & On-prem / Air-gapped VPC Deployments (Docker, K8s)",
                        "Enterprise Security, Single Sign-On (SAML/OAuth2) & Compliance (SOC2, RBAC, Encryption)",
                        "Rapid Prototyping, MVP Scoping & Translating Ambiguous Business Needs into Architecture",
                        "Production Troubleshooting & Live Incident Resolution in Distributed Environments",
                        "Data Synchronization, Conflict Resolution & Idempotency in Enterprise Integrations",
                        "Stakeholder Management, Requirement Negotiation & Cross-Functional Technical Communication",
                        "Observability, Telemetry & Logging in Hybrid/Multi-Cloud Deployments (OpenTelemetry)",
                        "Feedback Loop Engineering: Feeding Client Edge Cases & Feature Requests back to Core Platform"
                    ]
                    for ft in fde_core_topics:
                        if ft not in all_skills:
                            all_skills.append(ft)
                elif "ai" in mock_interview.title.lower() or "machine learning" in mock_interview.title.lower():
                    ai_core_topics = [
                        "Machine Learning Fundamentals & Optimization",
                        "Deep Neural Networks & Transformer Architectures",
                        "Large Language Models (LLMs) & Tokenization",
                        "Retrieval-Augmented Generation (RAG) & Embedding Models",
                        "Vector Search & Vector Databases (Chroma / Pinecone / Milvus)",
                        "Prompt Engineering, Few-shot Learning & Chain-of-Thought",
                        "Model Fine-Tuning (PEFT, LoRA, QLoRA)",
                        "AI Frameworks (PyTorch, Hugging Face, LangChain, LlamaIndex)",
                        "Model Evaluation, Hallucination Detection & Safety Guardrails",
                        "MLOps & Model Serving (vLLM, TensorRT, Quantization, CI/CD)"
                    ]
                    for at in ai_core_topics:
                        if at not in all_skills:
                            all_skills.append(at)
                elif "react" in mock_interview.title.lower():
                    react_core_topics = [
                        "Virtual DOM, Reconciliation & Fiber Architecture",
                        "React Component Lifecycle & Rendering Phases",
                        "React Hooks (useState, useEffect, useMemo, useCallback, useRef, custom hooks)",
                        "Hook Rules & Stale Closure Pitfalls",
                        "State Management (Context API vs Redux Toolkit / Zustand)",
                        "Performance Optimization (React.memo, code splitting, lazy loading)",
                        "Error Boundaries & React Suspense",
                        "Controlled vs Uncontrolled Components & Form Handling",
                        "SSR, SSG & Next.js Architecture Principles",
                        "Unit Testing React Components (Jest & React Testing Library)"
                    ]
                    for rt in react_core_topics:
                        if rt not in all_skills:
                            all_skills.append(rt)
                elif "html" in mock_interview.title.lower() or "css" in mock_interview.title.lower() or "javascript" in mock_interview.title.lower():
                    frontend_core_topics = [
                        "Semantic HTML5 Elements & Document Structure",
                        "CSS Box Model, Specificity & Cascade Rules",
                        "Modern CSS Layouts (Flexbox, CSS Grid & Positioning)",
                        "Responsive Web Design, Media Queries & Viewport Units",
                        "JavaScript Fundamentals, Scopes, Closures & Hoisting",
                        "DOM Tree Manipulation, Selectors & Browser Event Handling",
                        "Event Bubbling, Event Capturing & Event Delegation",
                        "Asynchronous JavaScript (Promises, Async/Await & Fetch API)",
                        "Browser Rendering Pipeline (Critical Rendering Path, Repaints & Reflows)",
                        "Web Accessibility (ARIA, Semantic Markup, Keyboard Navigation) & Security (XSS, CORS)"
                    ]
                    for ft in frontend_core_topics:
                        if ft not in all_skills:
                            all_skills.append(ft)
                elif "postgres" in mock_interview.title.lower() or "postgresql" in mock_interview.title.lower():
                    postgres_core_topics = [
                        "Relational Modeling & Schema Design in PostgreSQL",
                        "Advanced SQL Queries, Window Functions & Common Table Expressions (CTEs)",
                        "MVCC Architecture, Tuple Versioning, VACUUM & AUTOVACUUM Tuning",
                        "PostgreSQL Indexing Mechanisms (B-Tree, GIN, GiST, BRIN, Partial & Expression Indexes)",
                        "Query Performance Optimization & EXPLAIN ANALYZE Execution Plans",
                        "Transactions, ACID Isolation Levels & PostgreSQL Lock Modes",
                        "JSON / JSONB Storage, Query Operators & GIN Indexing",
                        "PostgreSQL Extensions (pg_stat_statements, PostGIS, pgcrypto)",
                        "Replication, Write-Ahead Logging (WAL) & High Availability (Patroni, PgBouncer)",
                        "Database Backup (pg_dump, pg_basebackup) & Point-in-Time Recovery (PITR)"
                    ]
                    for pt in postgres_core_topics:
                        if pt not in all_skills:
                            all_skills.append(pt)
                elif "mysql" in mock_interview.title.lower() or "sql" in mock_interview.title.lower():
                    mysql_core_topics = [
                        "Relational Modeling & Schema Normalization (1NF to BCNF)",
                        "Advanced SQL Queries, Subqueries & Complex Joins",
                        "Indexing Architecture (B-Tree, Clustered vs Secondary Indexes, Covering Indexes)",
                        "Query Performance Tuning & EXPLAIN Query Plan Analysis",
                        "Transactions, ACID Properties & Concurrency Control (MVCC, Lock Modes)",
                        "Transaction Isolation Levels (Read Committed, Repeatable Read, Serializable)",
                        "Storage Engines (InnoDB vs MyISAM architecture and row-level locking)",
                        "Database Constraints, Keys, Cascading & Data Integrity",
                        "High Availability, Replication Strategies & Failover",
                        "Database Backup, Point-in-Time Recovery & Security Best Practices"
                    ]
                    for mt in mysql_core_topics:
                        if mt not in all_skills:
                            all_skills.append(mt)

                analysis = {
                    "candidate_name": user.get_full_name() or user.username,
                    "experience_level": experience_level,
                    "domain": mock_interview.title,
                    "match_score": 80,
                    "skills": [{"skill": s} for s in all_skills],
                    "strengths": mock_interview.required_skills or [mock_interview.title],
                    "gaps": [],
                    "candidate_info": context_text
                }
                diff = experience_level.lower() if experience_level.lower() in ["easy", "medium", "hard"] else "medium"
                state_data = {
                    "source": "student",
                    "interview_type": "full_ai",
                    "analysis": analysis,
                    "difficulty": diff,
                    "num_questions": num_questions,
                    "duration_minutes": duration_mins,
                    # Assessment plan inputs (ai_interview/assessment_plan.py): admin skills kept apart by priority.
                    "primary_skills": list(mock_interview.required_skills or []) or [mock_interview.title],
                    "secondary_skills": [s for s in (mock_interview.optional_skills or [])
                                         if s not in (mock_interview.required_skills or [])],
                    "interview_started_at": timezone.now().isoformat(),
                    "adaptive": True,
                    "interview": [{
                        "id": 1,
                        "question": greeting,
                        "topic": "Self introduction",
                        "difficulty": "easy",
                        "question_type": "behavioral",
                        "expected_points": ["Professional background", "Relevant experience", "Interest in role"]
                    }],
                    "answers": {},
                    "current_question_index": 0,
                    "intro_details": {"name": None, "experience": None, "skills": None, "attempts": 0, "completed": False}
                }

            if interview_session:
                interview_session.state_data = state_data
                interview_session.save()
            submission.state_data = state_data
            submission.save(update_fields=['state_data'])

            return Response({
                'submission_id': submission.id,
                'interview_session_id': str(interview_session.id) if interview_session else None,
                'chat_session_id': str(chat_session.id) if chat_session else None,
                'status': submission.status,
                'interview_type': interview_type,
                'first_question': first_question_text,
                'first_question_id': first_question_id,
                'first_question_type': 'behavioral',
                'num_questions': state_data.get('num_questions', 5),
                'progress': {
                    "completed_count": current_cycle_step,
                    "is_master": is_master
                },
                'available_interviews': q.available_interviews
            })
        except Exception as e:
            logger.error(f"Error starting AI interview: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def get_next_ai_question(self, request, pk=None):
        # TEST mock interview only: the test page sends a one-time answer_id so it can retry safely
        # (each answer is processed once). Without it (the real interview) this is a plain pass-through.
        answer_id = request.data.get('answer_id') if hasattr(request.data, 'get') else None
        if answer_id and not getattr(request, '_answer_turn_claimed', False):
            from mockinterviews.test_stt.answer_turns import run_once
            if request.data.get('stream'):
                # TEST interview: same single request, streamed as lines of JSON so Alex's spoken line
                # can reach the browser as soon as it is written (see test_stt/turn_stream.py).
                from mockinterviews.test_stt.turn_stream import stream_turn
                return stream_turn(request, lambda: run_once(request, answer_id, lambda: self._get_next_ai_question_impl(request, pk)))
            return run_once(request, answer_id, lambda: self._get_next_ai_question_impl(request, pk))
        return self._get_next_ai_question_impl(request, pk)

    def _get_next_ai_question_impl(self, request, pk=None):
        turn_t0 = time.monotonic()
        turn_timings = {}  # TEST interview: returned only when the test page sends answer_id
        try:
            mock_interview = self.get_object()
            interview_session_id = request.data.get('interview_session_id')
            user_answer = request.data.get('user_answer', '')
            status_code = request.data.get('status', 'normal')

            if not interview_session_id:
                return Response({"error": "No interview session ID provided"}, status=status.HTTP_400_BAD_REQUEST)

            interview_session = InterviewSession.objects.filter(id=interview_session_id).first()
            submission = None
            if not interview_session:
                submission = MockInterviewSubmission.objects.filter(id=interview_session_id).first()
                if submission and submission.chat_session and hasattr(submission.chat_session, 'interview_session'):
                    interview_session = submission.chat_session.interview_session
            else:
                submission = MockInterviewSubmission.objects.filter(
                    chat_session=interview_session.chat_session
                ).first()

            if not interview_session:
                return Response({"error": "Session not found"}, status=status.HTTP_404_NOT_FOUND)

            chat_session = interview_session.chat_session

            # Two versions of the answer: the raw speech-to-text output is kept unchanged (audit/debug);
            # the clean one (hesitation sounds and accidental repeats removed, code untouched) is what
            # Alex, the scorer, the transcript and the reports use.
            from mockinterviews.ai_interview.transcript_cleaner import clean_spoken_answer
            raw_answer = (user_answer or "").strip()
            clean_answer = clean_spoken_answer(raw_answer)
            raw_if_changed = {"raw_answer": raw_answer} if clean_answer != raw_answer else {}
            if clean_answer:
                ChatMessage.objects.create(
                    chat_session=chat_session,
                    message_type="user",
                    content=clean_answer,
                    metadata=raw_if_changed,
                )

            # Global Check for End Interview intent or Confirmation response across all student/ai interview routes
            state = interview_session.state_data or {}
            from mockinterviews.ai_interview.interview_engine import (
                detect_end_interview_intent,
                check_end_confirmation_response,
            )

            # 1. Already awaiting confirmation for "Do you want to end this interview?"
            if state.get("awaiting_end_confirmation") and clean_answer:
                confirmation = check_end_confirmation_response(clean_answer)
                if confirmation == "yes":
                    state["awaiting_end_confirmation"] = False
                    evidence_recording.record_end(state, "ended_by_learner_voice")
                    interview_session.state_data = state
                    interview_session.save()
                    if submission:
                        submission.status = MockInterviewSubmission.STATUS_COMPLETED
                        submission.state_data = state
                        submission.save(update_fields=['status', 'state_data'])

                    farewell = "Thank you! That completes the interview. I'll now finalize your performance report."
                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=farewell
                    )
                    return Response({
                        "question": farewell,
                        "is_finished": True,
                        "question_id": None,
                        "proceed": True
                    })
                elif confirmation == "no":
                    state["awaiting_end_confirmation"] = False
                    # If Alex asked the end-confirmation as a turn, drop it so the next answer
                    # is recorded against the real question, not "Do you want to end?".
                    _interview = state.get("interview") or []
                    if _interview and isinstance(_interview[-1], dict) and _interview[-1].get("next_action") == "confirm_end":
                        _interview.pop()
                        state["interview"] = _interview
                    interview_session.state_data = state
                    interview_session.save()
                    if submission:
                        submission.state_data = state
                        submission.save(update_fields=['state_data'])

                    resume_msg = "Alright, let's continue! Whenever you're ready, please share your answer or approach."
                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=resume_msg
                    )
                    return Response({
                        "question": resume_msg,
                        "is_finished": False,
                        "question_id": None,
                        "proceed": False
                    })
                else:
                    clarify_msg = "Do you want to end this interview? Please reply yes to end or no to continue."
                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=clarify_msg
                    )
                    return Response({
                        "question": clarify_msg,
                        "is_finished": False,
                        "question_id": None,
                        "proceed": False
                    })

            # 2. Check if candidate explicitly expresses intent to end/stop/quit the interview
            if clean_answer:
                _last_q = (state.get("interview") or [{}])[-1] or {}
                has_end_intent, confidence = detect_end_interview_intent(
                    clean_answer, during_coding=_last_q.get("question_type") == "coding"
                )
                if has_end_intent and confidence >= 0.7:
                    state["awaiting_end_confirmation"] = True
                    interview_session.state_data = state
                    interview_session.save()
                    if submission:
                        submission.state_data = state
                        submission.save(update_fields=['state_data'])

                    confirm_prompt = "Do you want to end this interview? Your report will be generated."
                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=confirm_prompt
                    )
                    return Response({
                        "question": confirm_prompt,
                        "is_finished": False,
                        "question_id": None,
                        "proceed": False
                    })

            state = interview_session.state_data or {}
            interview_type = state.get("interview_type") or (submission.interview_type if submission else "predefined")
            planned_questions = state.get('planned_questions', [])

            # Fallback to full_ai if no predefined questions exist
            if interview_type == "predefined" and not planned_questions:
                interview_type = "full_ai"
                state["interview_type"] = "full_ai"

            # ==========================================================
            # 1. FULL AI / ADAPTIVE ENGINE MODE
            # ==========================================================
            if interview_type == "full_ai":
                from asgiref.sync import async_to_sync
                from mockinterviews.ai_interview.interview_engine import get_next_question
                from mockinterviews.ai_interview.evaluator import evaluate_answer

                num_questions = state.get("num_questions", 5)
                current_question_index = state.get("current_question_index", 0)
                intro_details = state.get("intro_details", {"name": None, "experience": None, "skills": None, "attempts": 0, "completed": False})
                answers = state.get("answers", {})
                interview = state.get("interview", [])

                if not interview:
                    interview = [{
                        "id": 1,
                        "question": f"Hello! To start our interview for {mock_interview.title}, could you please introduce yourself?",
                        "topic": "Self introduction",
                        "difficulty": "easy",
                        "question_type": "behavioral",
                        "expected_points": ["Professional background", "Relevant experience", "Interest in role"]
                    }]
                    state["interview"] = interview

                # Live coding coaching: idle / Run events from the editor. Not an answer: nothing is
                # recorded or scored, and the reply is not added to the question list.
                if status_code == 'coding_event':
                    from mockinterviews.ai_interview.interview_engine import get_coding_event_reply
                    event = {
                        "type": request.data.get('event_type') or 'idle',
                        "code": request.data.get('code') or '',
                        "language": request.data.get('language') or '',
                        "idle_seconds": request.data.get('idle_seconds') or 15,
                        "idle_count": request.data.get('idle_count') or 1,
                        "run": request.data.get('run') or None,
                        "last_run": request.data.get('last_run') or None,
                        "repeat_failure": bool(request.data.get('repeat_failure')),
                    }
                    reply = ""
                    try:
                        reply = async_to_sync(get_coding_event_reply)(state, event)
                    except Exception as e:
                        logger.warning(f"Coding event failed: {e}")
                    evidence_recording.record_coding_event(state, interview[-1] if interview else None, event, reply)
                    interview_session.state_data = state
                    interview_session.save()
                    if submission:
                        submission.state_data = state
                        submission.save(update_fields=['state_data'])
                    if reply:
                        ChatMessage.objects.create(
                            chat_session=chat_session,
                            message_type="assistant",
                            content=reply
                        )
                    return Response({
                        "question": reply,
                        "is_finished": False,
                        "question_id": interview[-1].get("id") if interview else None,
                        "question_type": "coding",
                        "coding_event": True,
                        "hints_used": (state.get("master_state") or {}).get("hint_level_given", 0),
                        "silence_timeout_seconds": SILENCE_TIMEOUT_SECONDS
                    })

                # If answering the introduction:
                if current_question_index == 0:
                    is_meaningful = len(clean_answer.split()) >= 2 or len(clean_answer) >= 8

                    if not is_meaningful and not intro_details.get("completed"):
                        intro_details["attempts"] = intro_details.get("attempts", 0) + 1
                        state["intro_details"] = intro_details
                        interview_session.state_data = state
                        interview_session.save()
                        if submission:
                            submission.state_data = state
                            submission.save(update_fields=['state_data'])

                        rep = "Whenever you're ready, please share a brief introduction of yourself to get started."
                        ChatMessage.objects.create(
                            chat_session=chat_session,
                            message_type="assistant",
                            content=rep
                        )
                        return Response({
                            "question": rep,
                            "is_finished": False,
                            "question_id": "intro"
                        })

                    # Intro answered:
                    intro_details["completed"] = True
                    new_details = self._analyze_intro_answer(clean_answer)
                    if new_details.get('name'): intro_details['name'] = new_details['name']
                    if new_details.get('experience'): intro_details['experience'] = new_details['experience']
                    if new_details.get('skills'): intro_details['skills'] = new_details['skills']
                    state["intro_details"] = intro_details

                    answers["1"] = {
                        "answer": clean_answer,
                        **raw_if_changed,
                        "score": None,
                        "feedback": "Self-introduction completed (not scored).",
                        "exclude_from_score": True
                    }
                    state["answers"] = answers
                    state["current_question_index"] = 1

                    # Generate opening technical Question 2 dynamically based on candidate's introduction
                    next_q = None
                    try:
                        next_q = async_to_sync(get_next_question)(state)
                    except Exception as e:
                        logger.error(f"Error in get_next_question (full_ai intro): {e}")

                    first_name = (intro_details.get('name') or request.user.first_name or "there").strip().title()
                    if not next_q:
                        title_lower = mock_interview.title.lower()
                        if "node" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first technical question: In Node.js, can you explain how the Event Loop works and what distinguishes microtasks from macrotasks?",
                                "topic": "Node.js Event Loop & Concurrency",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "Libuv event loop phases (timers, I/O callbacks, check, close)",
                                    "Microtask queue priority (process.nextTick, Promise callbacks)",
                                    "Non-blocking I/O and asynchronous event-driven design"
                                ]
                            }
                        elif "mongodb" in title_lower or "mongo" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first technical question: In MongoDB, can you explain the key trade-offs between embedding documents versus referencing them with ObjectIDs, and how you decide which pattern to use for one-to-many relationships?",
                                "topic": "Document Schema Design (Embedding vs Referencing)",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "Embedding for 1:few or data frequently queried together",
                                    "Referencing for 1:many or unbound growth to stay within 16MB document limit",
                                    "Read vs write performance and atomicity considerations"
                                ]
                            }
                        elif "data structure" in title_lower or "algorithm" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first technical question: Can you explain the fundamental differences between an array and a linked list in terms of memory layout and time complexity?",
                                "topic": "Data Structures (Arrays vs Linked Lists)",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "Contiguous memory vs dispersed pointer-linked nodes",
                                    "O(1) index access in arrays vs O(N) access in linked lists",
                                    "Insertion and deletion trade-offs"
                                ]
                            }
                        elif "llm" in title_lower or "agent" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first practical technical question: When designing a production AI agent to accomplish multi-step workflows, what core architectural components (such as planning loops, tool integration, and memory) do you configure, and how do you handle resilience when an underlying LLM provider encounters rate limits or downtime?",
                                "topic": "AI Agent Architecture & Production Resiliency",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "Core agent components: Reasoning/planning loop (e.g. ReAct), tool schemas & function calling, working memory, and execution environment",
                                    "Resilience strategies: Fallback cascades to secondary models or backup providers, retries with exponential backoff, and circuit breakers",
                                    "Handling partial failures: Maintaining task state so failed steps can resume without restarting the entire workflow"
                                ]
                            }
                        elif "django" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first technical question: In Django and Django REST Framework, can you explain the N+1 query problem in the Django ORM, how select_related and prefetch_related differ under the hood, and how you profile and optimize heavy database queries?",
                                "topic": "Django ORM Query Optimization & Database Performance",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "N+1 query issue occurs when accessing related models inside a loop executing a separate query per iteration",
                                    "select_related performs a SQL JOIN for single-valued relationships (ForeignKey, OneToOne)",
                                    "prefetch_related executes a separate batch query with IN operator in Python for multi-valued relationships (ManyToMany, reverse ForeignKey)",
                                    "Profiling tools like django-debug-toolbar and connection.queries to evaluate execution plans"
                                ]
                            }
                        elif "forward deployed" in title_lower or "fde" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first practical scenario question: As a Forward Deployed Engineer, suppose an enterprise client needs our platform to integrate with their legacy internal system that has inconsistent data schemas, rate-limited APIs, and strict on-premise VPC security constraints. How would you approach the technical discovery, architect the ingestion pipeline, and ensure reliable data synchronization without disrupting their production systems?",
                                "topic": "Enterprise Integration Architecture & Legacy System Ingestion",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "Technical discovery: Auditing schema contracts, rate limits, network access, and failure modes",
                                    "Pipeline architecture: Decoupled asynchronous ingestion (event queues/webhooks), idempotency keys, and dead-letter queues",
                                    "Schema reconciliation & validation: Intermediate canonical data model with transformation layer",
                                    "Security compliance: Secure proxies, VPN/privatelink VPC peering, and credential rotation"
                                ]
                            }
                        elif "ai" in title_lower or "machine learning" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first technical question: Can you explain the fundamental architectural differences between fine-tuning a Large Language Model and implementing a Retrieval-Augmented Generation (RAG) system, and in what scenarios would you choose one over the other?",
                                "topic": "Generative AI Systems (Fine-Tuning vs RAG)",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "RAG grounds models dynamically on external knowledge bases without updating weights",
                                    "Fine-tuning modifies model parameters to specialize in tone, format, or niche domains",
                                    "Latency, computational cost, data freshness, and maintenance trade-offs"
                                ]
                            }
                        elif "react" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first technical question: In React, can you explain how the Virtual DOM and the reconciliation process work, and how the React Fiber architecture optimizes component rendering?",
                                "topic": "React Virtual DOM & Fiber Reconciliation",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "Virtual DOM as an in-memory representation synchronized with the real DOM",
                                    "Diffing algorithm and batched updates to minimize DOM operations",
                                    "React Fiber incremental rendering and prioritized concurrent work"
                                ]
                            }
                        elif "html" in title_lower or "css" in title_lower or "javascript" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first technical question: In modern web development, can you explain the CSS Box Model, how the box-sizing property (content-box vs border-box) affects element sizing and layout calculations, and how the browser's Critical Rendering Path turns HTML and CSS into visible pixels on screen?",
                                "topic": "CSS Box Model & Browser Rendering Pipeline",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "Box model layers: content, padding, border, and margin",
                                    "Differences between content-box and border-box in sizing calculations",
                                    "Critical Rendering Path stages: DOM tree + CSSOM tree -> Render Tree -> Layout (reflow) -> Paint"
                                ]
                            }
                        elif "postgres" in title_lower or "postgresql" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first technical question: In PostgreSQL, can you explain how Multi-Version Concurrency Control (MVCC) works under the hood, how dead tuples accumulate, and what role VACUUM and AUTOVACUUM play in maintaining database health?",
                                "topic": "PostgreSQL MVCC Internals & VACUUM Architecture",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "MVCC allows readers and writers not to block each other by maintaining multiple tuple versions with xmin and xmax",
                                    "Updates and deletes create dead tuples that consume disk space and degrade query performance over time",
                                    "VACUUM reclaims dead tuple storage for reuse, and AUTOVACUUM automatically triggers vacuum and analyze operations based on update/delete thresholds"
                                ]
                            }
                        elif "mysql" in title_lower or "sql" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first technical question: In MySQL, can you explain the architectural difference between a Clustered Index and a Secondary Index in the InnoDB storage engine, and how index selection impacts query performance?",
                                "topic": "MySQL Indexing & InnoDB Architecture (Clustered vs Secondary Indexes)",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "In InnoDB, the primary key forms the clustered index where leaf nodes store the actual row data",
                                    "Secondary indexes store the column value and point to the primary key, requiring a bookmark lookup unless covering",
                                    "Impact of index selection on write amplification, memory footprint, and query execution speed with EXPLAIN"
                                ]
                            }
                        elif "python" in title_lower:
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first technical question: In Python, can you explain the difference between a list and a tuple?",
                                "topic": "Data Structures (Lists vs Tuples)",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    "Lists are mutable while tuples are immutable",
                                    "Syntax differences [] vs ()",
                                    "Use cases when to choose a tuple over a list"
                                ]
                            }
                        else:
                            primary_topic = (
                                (mock_interview.required_skills[0] if mock_interview.required_skills else None)
                                or mock_interview.title
                            )
                            next_q = {
                                "id": 2,
                                "question": f"Nice to meet you, {first_name}! Let's start with our first technical question: In {mock_interview.title}, could you explain the core concepts of {primary_topic} and how you apply them in real-world software development?",
                                "topic": f"{primary_topic} Core Principles",
                                "difficulty": "easy",
                                "question_type": "technical",
                                "expected_points": [
                                    f"Fundamental principles and best practices in {primary_topic}",
                                    "Common architecture patterns and usage scenarios",
                                    "Key trade-offs and error handling strategies"
                                ]
                            }

                    if next_q not in interview:
                        interview.append(next_q)
                    state["interview"] = interview

                    interview_session.state_data = state
                    interview_session.save()
                    if submission:
                        submission.state_data = state
                        submission.save(update_fields=['state_data'])

                    final_q_text = next_q["question"]

                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=final_q_text
                    )
                    return Response({
                        "question": final_q_text,
                        "is_finished": False,
                        "question_id": next_q["id"],
                        "question_type": next_q.get("question_type", "technical"),
                        "sample_tests": next_q.get("sample_tests") or [],
                        "silence_timeout_seconds": SILENCE_TIMEOUT_SECONDS
                    })

                # Candidate is answering a technical question:
                # Answer the last real question (an Alex "Do you want to end?" turn is not a question).
                real_questions = [q for q in interview if isinstance(q, dict) and q.get("next_action") != "confirm_end"]
                curr_q = real_questions[-1] if real_questions else (interview[-1] if interview else {"id": 1, "question": "", "expected_points": []})

                # Spoken repeat requests ("can you repeat that?") are not answers: repeat without scoring.
                is_repeat_request = bool(
                    len(clean_answer.split()) <= 8
                    and re.search(r"\b(repeat|say (that|it) again|once more|pardon|come again)\b", clean_answer.lower())
                )
                # "Yes" right after "Would you like me to repeat the question?" also means repeat.
                presence_q = state.pop("presence_check_question_id", None)
                if (
                    presence_q == str(curr_q.get("id"))
                    and len(clean_answer.split()) <= 4
                    and re.match(r"^(yes|yeah|yep|yup|ok|okay|sure|please)\b", clean_answer.lower())
                ):
                    is_repeat_request = True
                if status_code == 'repeat' or is_repeat_request:
                    rep = f"Certainly, let me repeat the question: {curr_q.get('question')}"
                    interview_session.state_data = state
                    interview_session.save()
                    if submission:
                        submission.state_data = state
                        submission.save(update_fields=['state_data'])
                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=rep
                    )
                    return Response({
                        "question": rep,
                        "is_finished": False,
                        "question_id": curr_q.get("id")
                    })

                # Candidate asks us to wait ("give me a minute, I'm charging my phone"): don't score it,
                # tell the client to wait WAIT_TIMEOUT_SECONDS before the next silence check.
                from mockinterviews.ai_interview.interview_engine import detect_wait_request
                if clean_answer and detect_wait_request(clean_answer):
                    state["wait_until"] = timezone.now().timestamp() + WAIT_TIMEOUT_SECONDS
                    state.setdefault("silence_counts", {})[str(curr_q.get("id"))] = 0
                    wait_msg = "Sure, take your time. I'll check back with you in a minute."
                    interview_session.state_data = state
                    interview_session.save()
                    if submission:
                        submission.state_data = state
                        submission.save(update_fields=['state_data'])
                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=wait_msg
                    )
                    return Response({
                        "question": wait_msg,
                        "is_finished": False,
                        "question_id": curr_q.get("id"),
                        "question_type": curr_q.get("question_type", "technical"),
                        "wait_seconds": WAIT_TIMEOUT_SECONDS,
                        "silence_timeout_seconds": WAIT_TIMEOUT_SECONDS
                    })

                # Candidate silent / no answer: check presence instead of scoring an empty answer.
                # The client sends status="silence" (or an empty answer) after SILENCE_TIMEOUT_SECONDS
                # without speech (WAIT_TIMEOUT_SECONDS after a wait request).
                silence_evaluation = None
                if not clean_answer and status_code in ('normal', 'silence', 'idle', 'no_response', 'timeout'):
                    wait_until = state.get("wait_until")
                    now_ts = timezone.now().timestamp()
                    if wait_until and now_ts < float(wait_until):
                        # Still inside the minute they asked for: stay quiet, tell the client how long is left.
                        return Response({
                            "question": "",
                            "is_finished": False,
                            "question_id": curr_q.get("id"),
                            "question_type": curr_q.get("question_type", "technical"),
                            "waiting": True,
                            "silence_timeout_seconds": max(1, int(float(wait_until) - now_ts))
                        })
                    returning_from_wait = bool(wait_until)
                    state.pop("wait_until", None)
                    silence_counts = state.get("silence_counts", {})
                    q_key = str(curr_q.get("id"))
                    silence_count = int(silence_counts.get(q_key, 0)) + 1
                    silence_counts[q_key] = silence_count
                    state["silence_counts"] = silence_counts

                    if silence_count < 3:
                        presence_messages = {
                            1: "Take your time, there's no rush. Would you like me to repeat the question?",
                            2: "Are you still with me? If this one feels tricky, just say 'next' and we'll try a different question.",
                        }
                        presence_msg = presence_messages[silence_count]
                        if returning_from_wait and silence_count == 1:
                            presence_msg = "Welcome back! Whenever you're ready, shall I repeat the question?"
                        state["presence_check_question_id"] = q_key
                        interview_session.state_data = state
                        interview_session.save()
                        if submission:
                            submission.state_data = state
                            submission.save(update_fields=['state_data'])
                        ChatMessage.objects.create(
                            chat_session=chat_session,
                            message_type="assistant",
                            content=presence_msg
                        )
                        return Response({
                            "question": presence_msg,
                            "is_finished": False,
                            "question_id": curr_q.get("id"),
                            "question_type": curr_q.get("question_type", "technical"),
                            "presence_check": True,
                            "silence_timeout_seconds": SILENCE_TIMEOUT_SECONDS
                        })

                    # Third silence on the same question: record no response and move on.
                    clean_answer = "[no response]"
                    silence_evaluation = {
                        "score": 1,
                        "feedback": "No response from the candidate after repeated check-ins.",
                        "covered_points": [],
                        "missed_points": curr_q.get("expected_points", []),
                        "follow_up_suggestion": "Say warmly that it's fine and ask a different, more accessible question.",
                        "no_response": True
                    }

                state.pop("wait_until", None)

                # Detect candidate intent to revisit, recall, or answer a previous topic
                backtrack_patterns = [
                    "remember about", "i remember", "can i say that", "can i answer",
                    "which you ask", "which you asked", "ask 2 minutes before", "asked 2 minutes before",
                    "asked before", "earlier question", "previous question", "go back to",
                    "answer about list", "answer about tuple", "add to my answer"
                ]
                clean_lower = clean_answer.lower()
                is_backtrack_request = any(p in clean_lower for p in backtrack_patterns)

                # Detect candidate meta-comments, questions, or remarks on interview phrasing
                meta_patterns = [
                    "why are you saying", "why you are saying", "saying got it", "saying god it",
                    "repeating", "why do you keep", "what are you getting", "are you an ai",
                    "can you hear me", "are you listening", "what do you mean"
                ]
                is_meta_comment = any(p in clean_lower for p in meta_patterns)

                # Detect candidate expressing unfamiliarity or requesting to skip
                dont_know_patterns = [
                    "don't know", "dont know", "do not know", "no idea", "not sure",
                    "skip", "skip this", "haven't worked", "havent worked", "never used",
                    "pass", "not aware", "no clue"
                ]
                # Only short replies count as "I don't know"; a full answer that says "not sure"
                # or mentions "pass"/"bypass" must still be evaluated.
                is_dont_know = (
                    len(re.findall(r"[a-z']+", clean_lower)) <= 12
                    and any(re.search(rf"\b{re.escape(p)}\b", clean_lower) for p in dont_know_patterns)
                )

                # Evaluate answer
                evaluation = {"score": 6, "feedback": "Answer recorded."}
                if silence_evaluation:
                    evaluation = silence_evaluation
                elif _is_intro_question(curr_q):
                    evaluation = {
                        "score": None,
                        "feedback": "Introduction detail (experience, role or projects); not scored.",
                        "covered_points": [],
                        "missed_points": [],
                        "exclude_from_score": True
                    }
                elif is_backtrack_request:
                    evaluation = {
                        "score": 7,
                        "feedback": f"Candidate requested to return and elaborate on an earlier question: '{clean_answer}'.",
                        "covered_points": [],
                        "missed_points": [],
                        "follow_up_suggestion": "Warmly grant permission and invite the candidate to share their answer on the requested topic."
                    }
                elif is_meta_comment:
                    evaluation = {
                        "score": 6,
                        "feedback": f"Candidate made a conversational observation/remark: '{clean_answer}'.",
                        "covered_points": [],
                        "missed_points": [],
                        "follow_up_suggestion": "Address the candidate's remark naturally with poise and professional humor, avoid canned fillers, and proceed with the technical discussion."
                    }
                elif is_dont_know or status_code == 'skip':
                    evaluation = {
                        "score": 2,
                        "feedback": f"Candidate indicated unfamiliarity with this topic: '{clean_answer}'.",
                        "covered_points": [],
                        "missed_points": curr_q.get("expected_points", []),
                        "follow_up_suggestion": "Reassure the candidate warmly with empathy (e.g. 'That is completely okay, no problem at all!' or 'No worries, that is totally fine!') and smoothly transition to a more accessible foundational concept in another topic."
                    }
                elif clean_answer:
                    scoring_started = time.monotonic()
                    try:
                        eval_kwargs = dict(
                            question=curr_q.get("question", ""),
                            expected_points=curr_q.get("expected_points", []),
                            answer=clean_answer,
                            question_type=curr_q.get("question_type", "technical")
                        )
                        if request.data.get('answer_id'):
                            # TEST interview: same scorer call, on a warm AI connection.
                            from mockinterviews.test_stt import latency as test_latency
                            evaluation = test_latency.run(lambda: evaluate_answer(**eval_kwargs), timeout=60)
                        else:
                            evaluation = async_to_sync(evaluate_answer)(**eval_kwargs)
                    except Exception as e:
                        logger.warning(f"AI answer evaluation failed: {e}")
                    turn_timings["scoring_ms"] = round((time.monotonic() - scoring_started) * 1000)

                answers[str(curr_q.get("id"))] = {
                    "answer": clean_answer or "Candidate skipped question.",
                    **evaluation,
                    **raw_if_changed,
                }
                state["answers"] = answers
                evidence_recording.record_answer(
                    state, curr_q, status_code=status_code, clean_answer=clean_answer, evaluation=evaluation,
                    backtrack=is_backtrack_request, remark=is_meta_comment, dont_know=is_dont_know,
                    input_quality=request.data.get('input_quality'), end_reason=request.data.get('end_reason'),
                )

                # Save answer in state right away so evaluated answers are permanently recorded
                interview_session.state_data = state
                interview_session.save()
                if submission:
                    submission.state_data = state
                    submission.save(update_fields=['state_data'])

                # Only conclude if user explicitly requested finish / timer ended
                if status_code in ['finish', 'end', 'complete']:
                    farewell = "Thank you! That concludes our interview for today. I'll now finalize your performance report."
                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=farewell
                    )
                    if submission:
                        submission.status = MockInterviewSubmission.STATUS_COMPLETED
                        submission.save(update_fields=['status'])
                    return Response({
                        "question": farewell,
                        "is_finished": True,
                        "question_id": None
                    })

                # Generate next adaptive question without arbitrary count limitation
                next_q = None
                alex_started = time.monotonic()
                try:
                    if request.data.get('answer_id'):
                        # TEST interview: same Alex call (after the scorer, with its output) on a warm
                        # connection; his spoken line goes to the browser as soon as it is written.
                        from mockinterviews.test_stt import latency as test_latency
                        say_sink = getattr(request, '_say_sink', None)
                        next_q = test_latency.run(lambda: get_next_question(state, on_say=say_sink), timeout=40)
                    else:
                        next_q = async_to_sync(get_next_question)(state)
                except Exception as e:
                    logger.error(f"Error in get_next_question (full_ai turn): {e}")
                turn_timings["alex_ms"] = round((time.monotonic() - alex_started) * 1000)

                if not next_q:
                    # Never conclude prematurely on question failures; fall back to deterministic unique technical question
                    from mockinterviews.ai_interview.interview_engine import _build_fallback_question, _get_all_topics
                    all_topics = _get_all_topics(state.get("analysis", {}))
                    next_q = _build_fallback_question(
                        question_id=len(interview) + 1,
                        topics=all_topics,
                        difficulty=state.get("difficulty", "medium"),
                        existing_questions=interview,
                    )

                interview.append(next_q)
                state["interview"] = interview
                state["current_question_index"] = len(interview) - 1
                evidence_recording.record_turn(state, curr_q, next_q)

                interview_session.state_data = state
                interview_session.save()
                if submission:
                    submission.state_data = state
                    submission.save(update_fields=['state_data'])

                final_q_text = next_q["question"]
                ChatMessage.objects.create(
                    chat_session=chat_session,
                    message_type="assistant",
                    content=final_q_text
                )
                turn_payload = {
                    "question": final_q_text,
                    "is_finished": False,
                    "question_id": next_q["id"],
                    "question_type": next_q.get("question_type", "technical"),
                    "sample_tests": next_q.get("sample_tests") or [],
                    "hints_used": (state.get("master_state") or {}).get("hint_level_given", 0),
                    # Client: send status="silence" after this many seconds without speech.
                    "silence_timeout_seconds": SILENCE_TIMEOUT_SECONDS
                }
                if request.data.get('answer_id'):
                    turn_timings["server_total_ms"] = round((time.monotonic() - turn_t0) * 1000)
                    turn_payload["timings"] = turn_timings
                    logger.info("[test-timing] answer %s: %s", request.data.get('answer_id'), turn_timings)
                return Response(turn_payload)

            # ==========================================================
            # 2. PREDEFINED TREE ENGINE MODE
            # ==========================================================
            current_main_index = state.get('current_main_index', -1)
            current_node_id = state.get('current_node_id')
            intro_details = state.get('intro_details', {'name': None, 'experience': None, 'skills': None, 'attempts': 0, 'completed': False})

            if current_main_index == -1 and not intro_details.get('completed'):
                is_meaningful = len(clean_answer.split()) >= 2 or len(clean_answer) >= 8

                if not is_meaningful:
                    intro_details['attempts'] = intro_details.get('attempts', 0) + 1
                    state['intro_details'] = intro_details
                    interview_session.state_data = state
                    interview_session.save()
                    if submission:
                        submission.state_data = state
                        submission.save(update_fields=['state_data'])

                    ask_phrase = "Whenever you're ready, please share a brief introduction of yourself to get started."
                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=ask_phrase
                    )
                    return Response({
                        "question": ask_phrase,
                        "is_finished": False,
                        "question_id": "intro"
                    })

                # Intro provided:
                intro_details['completed'] = True
                new_details = self._analyze_intro_answer(clean_answer)
                if new_details.get('name'): intro_details['name'] = new_details['name']
                if new_details.get('experience'): intro_details['experience'] = new_details['experience']
                if new_details.get('skills'): intro_details['skills'] = new_details['skills']
                state['intro_details'] = intro_details

                current_main_index = 0
                next_node_id = planned_questions[0]
                next_node = PredefinedInterviewQuestion.objects.get(id=next_node_id)

                state['current_main_index'] = 0
                state['current_node_id'] = str(next_node.id)
                state['asked_in_session'] = [str(next_node.id)]

                interview_session.state_data = state
                interview_session.save()
                if submission:
                    submission.state_data = state
                    submission.save(update_fields=['state_data'])

                first_name = intro_details.get('name') or request.user.first_name or "there"
                transition_template = random.choice(INTERVIEW_TRANSITIONS['first_question_intro'])
                transition = transition_template.format(name=first_name)
                final_question_text = transition + next_node.text

                ChatMessage.objects.create(
                    chat_session=chat_session,
                    message_type="assistant",
                    content=final_question_text
                )
                return Response({
                    "question": final_question_text,
                    "is_finished": False,
                    "question_id": str(next_node.id)
                })

            # Handled technical predefined turns:
            if status_code == 'repeat' and current_node_id:
                try:
                    curr_node = PredefinedInterviewQuestion.objects.get(id=current_node_id)
                    transition = random.choice(INTERVIEW_TRANSITIONS['repeat'])
                    return Response({
                        "question": transition + curr_node.text,
                        "is_finished": False,
                        "question_id": str(curr_node.id)
                    })
                except PredefinedInterviewQuestion.DoesNotExist:
                    pass

            next_node = None
            is_new_main_topic = False
            is_skip = (status_code == 'skip')

            if current_node_id and status_code == 'normal':
                try:
                    curr_node = PredefinedInterviewQuestion.objects.get(id=current_node_id)
                    follow_ups = curr_node.follow_ups.all().order_by('created_at')

                    asked_in_session = state.get('asked_in_session', [])
                    for fu in follow_ups:
                        if str(fu.id) not in asked_in_session:
                            next_node = fu
                            break
                except PredefinedInterviewQuestion.DoesNotExist:
                    pass

            if not next_node:
                current_main_index += 1
                if current_main_index < len(planned_questions):
                    next_node_id = planned_questions[current_main_index]
                    try:
                        next_node = PredefinedInterviewQuestion.objects.get(id=next_node_id)
                        is_new_main_topic = True
                    except PredefinedInterviewQuestion.DoesNotExist:
                        state['current_main_index'] = current_main_index
                        interview_session.state_data = state
                        interview_session.save()
                        return self.get_next_ai_question(request, pk)
                else:
                    farewell = "Thank you! That concludes our interview for today. I'll now finalize your performance report."
                    ChatMessage.objects.create(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=farewell
                    )
                    if submission:
                        submission.status = MockInterviewSubmission.STATUS_COMPLETED
                        submission.save(update_fields=['status'])
                    return Response({
                        "question": farewell,
                        "is_finished": True,
                        "question_id": None
                    })

            if is_skip:
                transition = random.choice(INTERVIEW_TRANSITIONS['skip_topic'])
            elif is_new_main_topic:
                transition = random.choice(INTERVIEW_TRANSITIONS['next_topic'])
            else:
                transition = random.choice(INTERVIEW_TRANSITIONS['acknowledgment'])

            final_question_text = transition + next_node.text

            asked_in_session = state.get('asked_in_session', [])
            asked_in_session.append(str(next_node.id))

            state['current_main_index'] = current_main_index
            state['current_node_id'] = str(next_node.id)
            state['asked_in_session'] = list(set(asked_in_session))

            interview_session.state_data = state
            interview_session.save()

            if submission:
                submission.state_data = state
                submission.save(update_fields=['state_data'])

            ChatMessage.objects.create(
                chat_session=chat_session,
                message_type="assistant",
                content=final_question_text
            )

            return Response({
                "question": final_question_text,
                "is_finished": False,
                "question_id": str(next_node.id),
                "level": getattr(next_node, 'level', 1)
            })
        except Exception as e:
            logger.error(f"Error in get_next_ai_question: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": "Internal server error during question progression"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def submissions(self, request, pk=None):
        mock_interview = self.get_object()
        user = request.user
        
        qs = MockInterviewSubmission.objects.filter(mock_interview=mock_interview).order_by('-created_at')
        is_privileged = user.is_staff or (hasattr(user, 'role') and user.role in ['admin', 'instructor'])
        
        if not is_privileged:
            qs = qs.filter(user=user)
            
        serializer = MockInterviewSubmissionSerializer(qs, many=True, context={'request': request, 'view': self})
        return Response(serializer.data)

    @action(detail=False, methods=['get'], permission_classes=[permissions.AllowAny])
    def my_interviews(self, request):
        user = request.user
        if not user or not user.is_authenticated:
            return Response([])
        qs = MockInterviewSubmission.objects.filter(user=user).order_by('-created_at')
        product_param = request.query_params.get("product")
        if product_param:
            qs = qs.filter(
                Q(mock_interview__products__contains=[product_param]) |
                Q(mock_interview__products__contains=[product_param.lower()])
            )
        serializer = MockInterviewSubmissionSerializer(qs, many=True, context={'request': request, 'view': self})
        return Response(serializer.data)


class MockInterviewSubmissionViewSet(viewsets.ModelViewSet):
    queryset = MockInterviewSubmission.objects.all()
    serializer_class = MockInterviewSubmissionSerializer
    permission_classes = [IsOwnerOrInstructorOrAdmin]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["user__username", "mock_interview__title"]
    ordering_fields = ['created_at', 'marks']
    
    def get_queryset(self):
        qs = super().get_queryset()
        mock_interview_id = self.request.query_params.get('mock_interview')
        if mock_interview_id:
            qs = qs.filter(mock_interview_id=mock_interview_id)
        
        user_id = self.request.query_params.get('user')
        if user_id:
            qs = qs.filter(user_id=user_id)
            
        email = self.request.query_params.get('email')
        if email:
            qs = qs.filter(user__email__iexact=email)
            
        user = self.request.user
        is_privileged = (
            user.is_staff
            or user.is_superuser
            or (hasattr(user, 'is_admin') and user.is_admin())
            or (hasattr(user, 'is_instructor') and user.is_instructor())
            or (hasattr(user, 'is_recruiter') and user.is_recruiter())
            or (hasattr(user, 'role') and user.role in ['admin', 'instructor', 'recruiter'])
        )
        if not is_privileged:
            qs = qs.filter(user=user)
            
        return qs.order_by('-created_at')

    def perform_update(self, serializer):
        instance = serializer.save()
        
        if instance.status == MockInterviewSubmission.STATUS_COMPLETED:
            logger.info(f"--- Interview Completed detected for submission {instance.id} ---")
            
            progress, created = UserInterviewProgress.objects.get_or_create(
                user=instance.user,
                mock_interview=instance.mock_interview
            )
            
            progress.completed_count += 1
            
            asked_ids = self.request.data.get('asked_question_ids', [])
            if not asked_ids:
                try:
                    chat_session = instance.chat_session or ChatSession.objects.filter(id=instance.old_chat_session_id).first()
                    if chat_session and hasattr(chat_session, 'interview_session'):
                        state = chat_session.interview_session.state_data or {}
                        if instance.interview_type == 'predefined':
                            asked_ids = state.get('asked_in_session', []) or state.get('planned_questions', [])
                except Exception as e:
                    logger.error(f"Failed to fetch state for perform_update: {e}")

            if asked_ids:
                if not isinstance(progress.asked_questions, list):
                    progress.asked_questions = []
                progress.asked_questions.extend(asked_ids)
                progress.asked_questions = list(set(progress.asked_questions))
            
            if progress.completed_count >= 6:
                progress.completed_count = 0
                progress.asked_questions = []
                
            progress.save()

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def upload_resume(self, request):
        try:
            jd_text = request.data.get('jd_text', '')
            resume_text = request.data.get('resume_text', '')
            if not jd_text.strip() or not resume_text.strip():
                return Response({"error": "Both Job Description and Resume text are required."}, status=status.HTTP_400_BAD_REQUEST)
            
            from mockinterviews.ai_interview.resume_parser import analyze_resume
            
            analysis = async_to_sync(analyze_resume)(resume_text, jd_text)
            return Response(analysis)
        except Exception as e:
            logger.error(f"Error in upload_resume: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def upload_resume_pdf(self, request):
        try:
            jd_text = request.data.get('jd_text', '')
            resume_file = request.FILES.get('resume')
            if not jd_text.strip() or not resume_file:
                return Response({"error": "Both Job Description and Resume PDF file are required."}, status=status.HTTP_400_BAD_REQUEST)
            
            from mockinterviews.ai_interview.resume_parser import extract_text_from_pdf, analyze_resume
            
            pdf_bytes = resume_file.read()
            resume_text = async_to_sync(extract_text_from_pdf)(pdf_bytes)
            if not resume_text.strip():
                return Response({"error": "Could not extract text from the provided PDF. Please try pasting the text instead."}, status=status.HTTP_400_BAD_REQUEST)
            
            analysis = async_to_sync(analyze_resume)(resume_text, jd_text)
            return Response(analysis)
        except Exception as e:
            logger.error(f"Error in upload_resume_pdf: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def start_interview(self, request):
        try:
            user = request.user
            force = request.data.get('force', False)
            active_session = not force and MockInterviewSubmission.objects.filter(
                user=user,
                status__in=[MockInterviewSubmission.STATUS_STARTED, MockInterviewSubmission.STATUS_IN_PROGRESS]
            ).exists()
            if active_session:
                return Response(
                    {'error': 'You already have an active test, assessment, or interview session in progress. Please complete or cancel it before starting a new one.'},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # Check candidate mock interview quota
            quota = CandidateMockInterviewQuota.get_or_create_quota(user)
            if quota.available_interviews <= 0:
                return Response(
                    {
                        "error": "You have 0 mock interviews remaining. Please purchase more mock interviews to continue.",
                        "code": "INSUFFICIENT_MOCK_INTERVIEWS",
                        "available_interviews": 0,
                    },
                    status=status.HTTP_402_PAYMENT_REQUIRED
                )
            
            analysis = request.data.get('analysis')
            difficulty = request.data.get('difficulty', 'medium').lower()
            num_questions = int(request.data.get('num_questions', 5))
            adaptive = True  # Alex (Master Interviewer) is always adaptive; request flag kept for API compatibility
            # Raw texts for admin visibility
            jd_text = request.data.get('jd_text', '')
            resume_text = request.data.get('resume_text', '')
            
            if not analysis:
                return Response({"error": "Resume/JD analysis is required to start the interview."}, status=status.HTTP_400_BAD_REQUEST)
            
            # Get AI Agent
            ai_agent = AIAgent.objects.filter(is_active=True).first()
            if not ai_agent:
                return Response({"error": "No active AI agent available."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
            
            role_title = analysis.get('_jd_requirements', {}).get('title') or analysis.get('domain') or 'Custom Role'
            
            # Create ChatSession
            chat_session = ChatSession.objects.create(
                user=user,
                ai_agent=ai_agent,
                title=f"Custom JD/Resume Interview: {role_title}",
                page="mock_interview",
                context={
                    "role": role_title,
                    "difficulty": difficulty,
                    "interview_type": "jd_resume",
                    "adaptive": adaptive,
                    "candidate_info": f"Candidate Analysis: {json.dumps(analysis)}"
                }
            )
            
            # Create InterviewSession
            interview_session = InterviewSession.objects.create(
                user=user,
                chat_session=chat_session,
                role_title=role_title,
                role_level=difficulty,
                duration_minutes=30,
                status="started"
            )
            
            # Initialize State
            state_data = {
                "analysis": analysis,
                "difficulty": difficulty,
                "num_questions": num_questions,
                "adaptive": adaptive,
                "interview": [],
                "answers": {},
                "current_question_index": 0,
                "hints": {},
                "face_checks": [],
                "face_enrollment": None,
                # Raw JD + resume for admin review
                "jd_text": jd_text,
                "resume_text": resume_text,
            }
            
            from mockinterviews.ai_interview.interview_engine import get_next_question
            
            # Master Interviewer (Alex) drives every interview turn-by-turn; there is no batch mode.
            first_q = async_to_sync(get_next_question)(state_data, num_questions)
            if first_q:
                state_data["interview"] = [first_q]
            
            if not state_data["interview"]:
                return Response({"error": "Failed to generate interview questions. Please try again."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
            
            # Create Submission
            submission = MockInterviewSubmission.objects.create(
                mock_interview=None,
                user=user,
                status=MockInterviewSubmission.STATUS_STARTED,
                experience_level=difficulty,
                chat_session=chat_session,
                interview_type="full_ai",
                selected_duration=30,
                state_data=state_data
            )

            # Deduct 1 mock interview from quota
            with transaction.atomic():
                q = CandidateMockInterviewQuota.objects.select_for_update().get(id=quota.id)
                q.used_interviews += 1
                q.save(update_fields=["used_interviews", "updated_at"])
                MockInterviewCreditLedger.objects.create(
                    user=user,
                    quota=q,
                    entry_type=MockInterviewCreditLedger.TYPE_CONSUME,
                    delta=-1,
                    balance_after=q.available_interviews,
                    submission=submission,
                    description=f"Mock interview started: {role_title}",
                )
            
            # Save first question as ChatMessage
            first_question = state_data["interview"][0]
            ChatMessage.objects.create(
                chat_session=chat_session,
                message_type="assistant",
                content=first_question["question"]
            )
            
            return Response({
                'submission_id': submission.id,
                'interview_session_id': interview_session.id,
                'chat_session_id': chat_session.id,
                'first_question': first_question["question"],
                'first_question_id': first_question["id"],
                'status': submission.status,
                'is_finished': False,
                'available_interviews': q.available_interviews
            })
        except Exception as e:
            logger.error(f"Error in start_interview: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def next_question(self, request, pk=None):
        try:
            submission = self.get_object()
            state = submission.state_data or {}
            
            interview = state.get("interview", [])
            current_index = state.get("current_question_index", 0)
            num_questions = state.get("num_questions", 5)
            
            # Increment question index
            next_index = current_index + 1
            state["current_question_index"] = next_index
            
            if next_index >= num_questions:
                # End of interview
                farewell = "Thank you! That completes the interview. I'll now finalize your performance report."
                ChatMessage.objects.create(
                    chat_session=submission.chat_session,
                    message_type="assistant",
                    content=farewell
                )
                submission.status = MockInterviewSubmission.STATUS_COMPLETED
                submission.save()
                return Response({
                    "question": farewell,
                    "is_finished": True
                })
            
            next_q = None
            if next_index < len(interview):
                # Session started before the switch to Alex: use its pre-generated question
                next_q = interview[next_index]
            else:
                # Master Interviewer (Alex): generate the next turn on the fly
                from mockinterviews.ai_interview.interview_engine import get_next_question
                next_q = async_to_sync(get_next_question)(state, num_questions)
                if next_q:
                    interview.append(next_q)
                    state["interview"] = interview
            
            if not next_q:
                # Fallback to farewell if we couldn't retrieve/generate the question
                farewell = "Thank you! That completes the interview. I'll now finalize your performance report."
                ChatMessage.objects.create(
                    chat_session=submission.chat_session,
                    message_type="assistant",
                    content=farewell
                )
                submission.status = MockInterviewSubmission.STATUS_COMPLETED
                submission.save()
                return Response({
                    "question": farewell,
                    "is_finished": True
                })
            
            # Save next question as ChatMessage
            ChatMessage.objects.create(
                chat_session=submission.chat_session,
                message_type="assistant",
                content=next_q["question"]
            )
            
            submission.state_data = state
            submission.save()
            
            return Response({
                "question": next_q["question"],
                "question_id": next_q["id"],
                "is_finished": False
            })
        except Exception as e:
            logger.error(f"Error in next_question: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def submit_answer(self, request, pk=None):
        try:
            submission = self.get_object()
            state = submission.state_data or {}
            
            question_id = int(request.data.get('question_id'))
            user_answer = request.data.get('answer', '')
            answer_duration_seconds = request.data.get('answer_duration_seconds')
            if answer_duration_seconds is not None:
                answer_duration_seconds = float(answer_duration_seconds)
            
            # Find the question
            interview = state.get("interview", [])
            target_q = None
            for q in interview:
                if q.get("id") == question_id:
                    target_q = q
                    break
            
            if not target_q:
                return Response({"error": "Question not found in this interview session."}, status=status.HTTP_400_BAD_REQUEST)
            
            # Log user's answer as ChatMessage
            ChatMessage.objects.create(
                chat_session=submission.chat_session,
                message_type="user",
                content=user_answer
            )

            # Check for End Interview intent or Confirmation response
            from mockinterviews.ai_interview.interview_engine import (
                detect_end_interview_intent,
                check_end_confirmation_response,
            )

            # Case A: Already asked "Do you want to end this interview?"
            if state.get("awaiting_end_confirmation"):
                confirmation = check_end_confirmation_response(user_answer)
                if confirmation == "yes":
                    state["awaiting_end_confirmation"] = False
                    submission.status = MockInterviewSubmission.STATUS_COMPLETED
                    submission.state_data = state
                    submission.save()

                    farewell = "Thank you! That completes the interview. I'll now finalize your performance report."
                    ChatMessage.objects.create(
                        chat_session=submission.chat_session,
                        message_type="assistant",
                        content=farewell
                    )
                    return Response({
                        "is_finished": True,
                        "proceed": True,
                        "cue": {"message": farewell, "action": "end_assessment"},
                        "evaluation": {
                            "score": 10,
                            "feedback": "Interview ended by user request.",
                            "covered_points": [],
                            "missed_points": []
                        }
                    })
                elif confirmation == "no":
                    state["awaiting_end_confirmation"] = False
                    _interview = state.get("interview") or []
                    if _interview and isinstance(_interview[-1], dict) and _interview[-1].get("next_action") == "confirm_end":
                        _interview.pop()
                        state["interview"] = _interview
                        state["current_question_index"] = max(0, len(_interview) - 1)
                    submission.state_data = state
                    submission.save()

                    resume_msg = "Alright, let's continue! Whenever you're ready, please share your answer or approach."
                    ChatMessage.objects.create(
                        chat_session=submission.chat_session,
                        message_type="assistant",
                        content=resume_msg
                    )
                    return Response({
                        "is_finished": False,
                        "proceed": False,
                        "cue": {"message": resume_msg, "action": "continue"},
                        "evaluation": {
                            "score": 0,
                            "feedback": "Resumed interview. Awaiting candidate answer.",
                            "covered_points": [],
                            "missed_points": []
                        }
                    })
                else:
                    # Unclear: repeat confirmation question once
                    clarify_msg = "Do you want to end this interview? Please say yes to end or no to continue."
                    ChatMessage.objects.create(
                        chat_session=submission.chat_session,
                        message_type="assistant",
                        content=clarify_msg
                    )
                    return Response({
                        "is_finished": False,
                        "proceed": False,
                        "cue": {"message": clarify_msg, "action": "confirm_end"},
                        "evaluation": {
                            "score": 0,
                            "feedback": "Awaiting confirmation.",
                            "covered_points": [],
                            "missed_points": []
                        }
                    })

            # Case B: Check if user expresses intent to end the interview
            _last_q = (state.get("interview") or [{}])[-1] or {}
            has_end_intent, confidence = detect_end_interview_intent(
                user_answer, during_coding=_last_q.get("question_type") == "coding"
            )
            if has_end_intent and confidence >= 0.7:
                state["awaiting_end_confirmation"] = True
                submission.state_data = state
                submission.save()

                confirm_prompt = "Do you want to end this interview? Your report will be generated."
                ChatMessage.objects.create(
                    chat_session=submission.chat_session,
                    message_type="assistant",
                    content=confirm_prompt
                )
                return Response({
                    "is_finished": False,
                    "proceed": False,
                    "cue": {"message": confirm_prompt, "action": "confirm_end"},
                    "evaluation": {
                        "score": 0,
                        "feedback": "Candidate requested to end assessment. Confirmation requested.",
                        "covered_points": [],
                        "missed_points": []
                    }
                })
            
            # Update answers dict in state_data
            answers = state.get("answers", {})
            is_follow_up = str(question_id) in answers
            previous_answer_data = answers.get(str(question_id))
            
            is_negative_followup = False
            if is_follow_up and previous_answer_data:
                clean_ans = user_answer.strip().lower().rstrip('.!?')
                negative_phrases = {
                    "no", "nothing", "nothing else", "no nothing else", "skip", "next", 
                    "pass", "move on", "go ahead", "no thanks", "no, thank you", "none",
                    "no other details", "done", "that's it", "thats it", "no more"
                }
                if clean_ans in negative_phrases or len(clean_ans.split()) < 4:
                    is_negative_followup = True
            
            if is_negative_followup:
                # Use the previous evaluation, don't overwrite with low score
                evaluation = {
                    k: v for k, v in previous_answer_data.items()
                    if k not in ["answer", "duration_seconds"]
                }
                proceed = True
                num_questions = state.get("num_questions", 5)
                is_finished = len(answers) >= num_questions
                from mockinterviews.ai_interview.conversation_cues import closing_ack, next_question_ack
                cue = closing_ack() if is_finished else next_question_ack()
            else:
                # If follow up and not negative, evaluate combined answer
                eval_answer = user_answer
                if is_follow_up and previous_answer_data:
                    eval_answer = previous_answer_data.get("answer", "") + "\n" + user_answer
                
                # Evaluate answer (introduction turns are context, not graded)
                from mockinterviews.ai_interview.evaluator import evaluate_answer
                
                is_intro_q = _is_intro_question(target_q)
                if is_intro_q:
                    evaluation = {
                        "score": None,
                        "feedback": "Introduction detail; not scored.",
                        "covered_points": [],
                        "missed_points": [],
                        "exclude_from_score": True
                    }
                else:
                    evaluation = async_to_sync(evaluate_answer)(
                        question=target_q.get("question"),
                        expected_points=target_q.get("expected_points", []),
                        answer=eval_answer,
                        question_type=target_q.get("question_type", "technical")
                    )
                
                answers[str(question_id)] = {
                    "answer": eval_answer,
                    "duration_seconds": (previous_answer_data.get("duration_seconds") or 0) + (answer_duration_seconds or 0) if is_follow_up else answer_duration_seconds,
                    **evaluation
                }
                state["answers"] = answers
                
                # Determine dialogue acknowledgement cue
                num_questions = state.get("num_questions", 5)
                is_finished = len(answers) >= num_questions
                
                from mockinterviews.ai_interview.conversation_cues import cue_for_answer
                cue, proceed = cue_for_answer(evaluation, answer_duration_seconds, is_finished)
                
                # Force proceed if it's a follow-up attempt (prevents loops) or an intro detail
                # (a short "2 years" must not trigger "would you like to add anything else?")
                if is_follow_up or is_intro_q:
                    proceed = True
                    from mockinterviews.ai_interview.conversation_cues import closing_ack, next_question_ack
                    cue = closing_ack() if is_finished else next_question_ack()
            
            # Save cue to ChatMessage
            ChatMessage.objects.create(
                chat_session=submission.chat_session,
                message_type="assistant",
                content=cue.get("message")
            )
            
            submission.state_data = state
            submission.save()
            
            return Response({
                "evaluation": evaluation,
                "cue": cue,
                "proceed": proceed
            })
        except Exception as e:
            logger.error(f"Error in submit_answer: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def get_hint(self, request, pk=None):
        try:
            submission = self.get_object()
            state = submission.state_data or {}
            
            question_id = int(request.data.get('question_id'))
            partial_answer = request.data.get('partial_answer', '')
            
            # Find the question
            interview = state.get("interview", [])
            target_q = None
            for q in interview:
                if q.get("id") == question_id:
                    target_q = q
                    break
            
            if not target_q:
                return Response({"error": "Question not found in this interview session."}, status=status.HTTP_400_BAD_REQUEST)
            
            from mockinterviews.ai_interview.hint_service import generate_hint
            
            hint_res = async_to_sync(generate_hint)(
                session_id=str(submission.id),
                question_id=question_id,
                question=target_q.get("question"),
                topic=target_q.get("topic", "General"),
                partial_answer=partial_answer
            )
            
            # Save hint as ChatMessage
            ChatMessage.objects.create(
                chat_session=submission.chat_session,
                message_type="assistant",
                content=hint_res.get("hint")
            )
            
            # Reload submission
            submission.refresh_from_db()
            
            return Response(hint_res)
        except Exception as e:
            logger.error(f"Error in get_hint: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def interview_cue(self, request, pk=None):
        try:
            event_type = request.data.get('event_type', '')
            silence_seconds = request.data.get('silence_seconds')
            if silence_seconds is not None: silence_seconds = float(silence_seconds)
            answer_duration_seconds = request.data.get('answer_duration_seconds')
            if answer_duration_seconds is not None: answer_duration_seconds = float(answer_duration_seconds)
            partial_answer = request.data.get('partial_answer', '')
            
            from mockinterviews.ai_interview.conversation_cues import cue_for_event
            cue, proceed = cue_for_event(
                event_type=event_type,
                silence_seconds=silence_seconds,
                answer_duration_seconds=answer_duration_seconds,
                partial_answer=partial_answer
            )
            
            return Response({
                "cue": cue,
                "proceed": proceed
            })
        except Exception as e:
            logger.error(f"Error in interview_cue: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def face_enroll(self, request, pk=None):
        try:
            submission = self.get_object()
            image_b64 = request.data.get('image', '')
            if not image_b64:
                return Response({"error": "No image provided for enrollment."}, status=status.HTTP_400_BAD_REQUEST)
            
            import base64, io
            # Handle base64 image data url format
            if ',' in image_b64:
                image_b64 = image_b64.split(',')[1]
            image_bytes = base64.b64decode(image_b64)
            
            from mockinterviews.ai_interview.face_verification import enroll_face
            
            res = async_to_sync(enroll_face)(image_bytes)
            
            # Upload enrollment photo to S3/MinIO
            enroll_photo_key = None
            try:
                from core.storage import upload_image
                from django.core.files.base import ContentFile
                user_id = submission.user_id
                s3_key = f"mock_interviews/{user_id}/{submission.id}/enroll.jpg"
                enroll_photo_key = upload_image(
                    key=s3_key,
                    file_obj=ContentFile(image_bytes, name="enroll.jpg"),
                    replace_extensions=("png", "jpeg", "jpg"),
                )
            except Exception as upload_err:
                logger.warning(f"face_enroll: S3 upload failed (non-fatal): {upload_err}")
            
            if res.get("enrolled") or res.get("status") == "stub":
                state = submission.state_data or {}
                state["face_enrollment"] = {
                    "enrolled": True,
                    "face_id": res.get("reference_id") or "stub",
                    "photo_key": enroll_photo_key,
                }
                submission.state_data = state
                submission.save()
                
            return Response(res)
        except Exception as e:
            logger.error(f"Error in face_enroll: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def face_verify(self, request, pk=None):
        try:
            submission = self.get_object()
            image_b64 = request.data.get('image', '')
            if not image_b64:
                return Response({"error": "No image provided for verification."}, status=status.HTTP_400_BAD_REQUEST)
            
            state = submission.state_data or {}
            enrollment = state.get("face_enrollment") or {}
            if not enrollment.get("enrolled"):
                return Response({"error": "Face not enrolled. Enroll first."}, status=status.HTTP_400_BAD_REQUEST)
            
            import base64, io
            # Handle base64 image data url format
            if ',' in image_b64:
                image_b64 = image_b64.split(',')[1]
            image_bytes = base64.b64decode(image_b64)
            
            from mockinterviews.ai_interview.face_verification import verify_face
            
            res = async_to_sync(verify_face)(image_bytes)
            
            # Upload verification photo to S3/MinIO
            verify_photo_key = None
            try:
                from core.storage import upload_image
                from django.core.files.base import ContentFile
                user_id = submission.user_id
                ts = timezone.now().strftime("%Y%m%dT%H%M%S")
                s3_key = f"mock_interviews/{user_id}/{submission.id}/verify_{ts}.jpg"
                verify_photo_key = upload_image(
                    key=s3_key,
                    file_obj=ContentFile(image_bytes, name=f"verify_{ts}.jpg"),
                )
            except Exception as upload_err:
                logger.warning(f"face_verify: S3 upload failed (non-fatal): {upload_err}")
            
            # Log verify check in state_data
            face_checks = state.get("face_checks", [])
            face_checks.append({
                "timestamp": timezone.now().isoformat(),
                "photo_key": verify_photo_key,
                **res
            })
            state["face_checks"] = face_checks
            submission.state_data = state
            submission.save()
            
            return Response(res)
        except Exception as e:
            logger.error(f"Error in face_verify: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    def _synthesize_report_from_state(self, submission, interview_session):
        """Synthesize a complete, robust InterviewReport from answers evaluated during the session."""
        state = submission.state_data or (interview_session.state_data if interview_session else {}) or {}
        answers = state.get("answers", {})
        interview = state.get("interview", [])

        q_map = {}
        for q in interview:
            if isinstance(q, dict):
                q_map[str(q.get("id"))] = q

        total_score = 0.0
        valid_count = 0
        question_analysis = []
        skills_covered = set()

        for q_id, a_data in answers.items():
            if not isinstance(a_data, dict):
                continue
            q_info = q_map.get(str(q_id), {})
            q_text = q_info.get("question") or f"Question {q_id}"
            q_type = q_info.get("question_type", "technical")
            topic = q_info.get("topic", "General")
            if topic and str(topic).strip().lower() not in INTRO_QUESTION_TOPICS:
                skills_covered.add(topic)

            ans_text = a_data.get("answer", "")
            raw_score = a_data.get("score", 5)
            # Introduction turns and anything without a numeric score don't count toward the grade.
            if a_data.get("exclude_from_score") or str(topic).strip().lower() in INTRO_QUESTION_TOPICS:
                continue
            try:
                raw_score = float(raw_score)
            except (TypeError, ValueError):
                continue
            score_100 = round(raw_score * 10, 1) if raw_score <= 10 else round(raw_score, 1)

            total_score += score_100
            valid_count += 1

            feedback = a_data.get("feedback") or "Candidate response recorded and evaluated."
            covered = a_data.get("covered_points") or []
            missed = a_data.get("missed_points") or []

            question_analysis.append({
                "question": q_text,
                "type": q_type,
                "user_answer": ans_text[:400] if ans_text else "No response provided.",
                "ai_score": int(score_100),
                "what_went_well": covered if covered else ([feedback] if feedback else ["Attempted question."]),
                "what_could_be_better": missed if missed else (["Provide more in-depth technical explanation."] if score_100 < 70 else ["Clear technical response."]),
                "missing_terminologies": [p for p in missed if len(str(p).split()) <= 4],
                "recommended_response": f"An ideal response should address the key concepts of {topic}, including practical implementation details and architectural trade-offs."
            })

        overall_score = round(total_score / max(1, valid_count), 1) if valid_count > 0 else 60.0

        skill_analysis = {}
        for skill in skills_covered:
            skill_analysis[skill] = {
                "score": min(10, max(1, round(overall_score / 10))),
                "feedback": f"Demonstrated practical understanding of {skill} concepts."
            }
        if not skill_analysis:
            title = submission.mock_interview.title if submission and submission.mock_interview else "Core Technical Skills"
            skill_analysis[title] = {
                "score": min(10, max(1, round(overall_score / 10))),
                "feedback": "Covered core topics during interactive interview."
            }

        comm_score = min(95, max(50, int(overall_score * 0.95 + 5)))
        tech_score = min(95, max(40, int(overall_score)))
        ps_score = min(95, max(45, int(overall_score * 0.92 + 5)))

        return {
            "overall_score": overall_score,
            "feedback_summary": (
                f"Candidate completed {valid_count} interview questions. "
                f"Demonstrated an overall evaluation score of {overall_score}/100. "
                f"Topics assessed included {', '.join(skills_covered) if skills_covered else 'technical fundamentals'}."
            ),
            "performance_metrics": {
                "Communication": comm_score,
                "Technical Proficiency": tech_score,
                "Problem Solving": ps_score,
                "Adaptability": int((comm_score + ps_score) / 2)
            },
            "skill_analysis": skill_analysis,
            "question_analysis": question_analysis,
            "key_takeaways": {
                "strengths": [
                    "Engaged constructively in interactive voice conversation",
                    f"Attempted {valid_count} technical discussion topics"
                ],
                "improvements": [
                    "Elaborate further on core implementation details and edge cases",
                    "Provide concrete code or architectural examples in technical explanations"
                ]
            },
            "meta_stats": {
                "questions_evaluated": valid_count,
                "source": "state_data_synthesis"
            }
        }

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def generate_report(self, request, pk=None):
        try:
            submission = self.get_object()

            source = request.data.get('source') or (submission.state_data and submission.state_data.get('source'))
            is_student = (source == 'student') or (submission.interview_type == 'full_ai' and not (submission.session_state and submission.session_state.get('questions')))

            if not is_student and submission.session_state:
                settings = get_settings()
                dyn_session = DynamicInterviewSession.model_validate(submission.session_state)
                dyn_session.status = DynamicInterviewStatus.COMPLETED
                reporter = InterviewReportService(
                    evaluator=InterviewEvaluator(rubric_version=settings.rubric_version),
                    llm_client=OpenAIInterviewLLM.from_settings(settings),
                )
                report_bundle = reporter.create_report_bundle(dyn_session)
                disc_scaled = (
                    report_bundle.vitarka_report.scaled_score
                    if report_bundle.vitarka_report.scaled_score is not None
                    else round((report_bundle.vitarka_report.overall_score / 10.0) * (report_bundle.vitarka_report.max_score or 25.0), 1)
                )
                response_data = report_bundle.model_dump(mode='json')
                response_data.update({
                    "overall_score": report_bundle.overall_report.overall_score,
                    "recommendation": report_bundle.overall_report.recommendation,
                    "markdown": report_bundle.overall_report.markdown,
                    "scaled_score": disc_scaled,
                    "discussion_max_score": report_bundle.vitarka_report.max_score,
                    "marks": disc_scaled,
                })
                dyn_session_dict = dyn_session.model_dump(mode='json')
                dyn_session_dict['report_bundle'] = response_data
                dyn_session_dict['report'] = report_bundle.vitarka_report.model_dump(mode='json')
                submission.session_state = sanitize_null_bytes(dyn_session_dict)
                submission.marks = disc_scaled
                submission.status = MockInterviewSubmission.STATUS_COMPLETED
                submission.save(update_fields=['session_state', 'marks', 'status'])
                return Response(response_data)

            chat_sess = submission.chat_session
            if not chat_sess and submission.old_chat_session_id:
                chat_sess = ChatSession.objects.filter(id=submission.old_chat_session_id).first()
            if not chat_sess or not hasattr(chat_sess, 'interview_session'):
                return Response({"error": "No active interview session associated with this submission."}, status=status.HTTP_400_BAD_REQUEST)

            interview_session = chat_sess.interview_session
            # Shadow mode: queue the post-interview evaluation (engine v2). Only a pending row is created
            # here; a scheduled command processes it later. The report below is unchanged.
            from mockinterviews.evaluation_v2 import queue as evaluation_queue
            evaluation_queue.enqueue(submission)
            if hasattr(interview_session, 'report') and interview_session.report:
                serializer = InterviewReportSerializer(interview_session.report)
                report_data = dict(serializer.data)
                report_data["overall_score"] = interview_session.report.overall_score
                report_data["marks"] = interview_session.report.overall_score
                report_data["recommendation"] = "Strong Hire" if interview_session.report.overall_score >= 80 else ("Hire" if interview_session.report.overall_score >= 65 else "Needs Practice")
                return Response(report_data)

            # Generate report using InterviewReportGenerator with state_data synthesis fallback
            report_data = None
            try:
                generator = InterviewReportGenerator()
                trigger_text = "The interview is starting now. Please introduce yourself and ask the first question."
                messages = chat_sess.messages.order_by("created_at")
                conversation_text = ""
                for msg in messages:
                    if msg.content.strip() == trigger_text:
                        continue
                    role = "Interviewer" if msg.message_type != "user" else "Candidate"
                    conversation_text += f"{role}: {msg.content}\n\n"

                # Evaluate objectively on demonstrated transcript responses without personalization
                report_data = async_to_sync(generator.generate_report)(conversation_text)
            except Exception as gen_err:
                logger.warning(f"InterviewReportGenerator failed: {gen_err}. Falling back to state_data synthesis.")
                report_data = self._synthesize_report_from_state(submission, interview_session)

            if not report_data or not isinstance(report_data, dict):
                report_data = self._synthesize_report_from_state(submission, interview_session)

            overall_score = float(report_data.get("overall_score", 0.0))

            report_instance, _ = InterviewReport.objects.update_or_create(
                interview_session=interview_session,
                defaults={
                    "overall_score": overall_score,
                    "feedback_summary": report_data.get("feedback_summary", ""),
                    "performance_metrics": report_data.get("performance_metrics", {}),
                    "skill_analysis": report_data.get("skill_analysis", {}),
                    "question_analysis": report_data.get("question_analysis", []),
                    "key_takeaways": report_data.get("key_takeaways", {}),
                    "meta_stats": report_data.get("meta_stats", {})
                }
            )

            submission.marks = overall_score
            submission.status = MockInterviewSubmission.STATUS_COMPLETED
            if submission.state_data and isinstance(submission.state_data, dict):
                submission.state_data["report"] = report_data
                submission.save(update_fields=['marks', 'status', 'state_data'])
            else:
                submission.save(update_fields=['marks', 'status'])

            progress, created = UserInterviewProgress.objects.get_or_create(
                user=submission.user,
                mock_interview=submission.mock_interview
            )
            progress.completed_count += 1
            if progress.completed_count >= 6:
                progress.completed_count = 0
                progress.asked_questions = []
            progress.save()

            serializer = InterviewReportSerializer(report_instance)
            resp = dict(serializer.data)
            resp["overall_score"] = overall_score
            resp["marks"] = overall_score
            resp["recommendation"] = "Strong Hire" if overall_score >= 80 else ("Hire" if overall_score >= 65 else "Needs Practice")
            return Response(resp)

        except Exception as e:
            logger.error(f"Error in generate_report: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def report(self, request, pk=None):
        submission = self.get_object()
        if submission.session_state and isinstance(submission.session_state, dict):
            if "report" in submission.session_state:
                return Response(submission.session_state["report"])
            if "report_bundle" in submission.session_state:
                return Response(submission.session_state["report_bundle"])

        chat_sess = submission.chat_session
        if not chat_sess and submission.old_chat_session_id:
            chat_sess = ChatSession.objects.filter(id=submission.old_chat_session_id).first()
        if not chat_sess or not hasattr(chat_sess, 'interview_session'):
            return Response({"error": "No interview session associated"}, status=status.HTTP_404_NOT_FOUND)

        interview_session = chat_sess.interview_session
        if not hasattr(interview_session, 'report') or not interview_session.report:
            return Response({"error": "Report not yet generated"}, status=status.HTTP_404_NOT_FOUND)

        serializer = InterviewReportSerializer(interview_session.report)
        return Response(serializer.data)

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def dynamic_coverage(self, request, pk=None):
        try:
            submission = self.get_object()
            if not submission.session_state:
                return Response({"error": "Dynamic session not found"}, status=status.HTTP_400_BAD_REQUEST)

            settings = get_settings()
            dyn_session = DynamicInterviewSession.model_validate(submission.session_state)
            coverage = InterviewEvaluator(rubric_version=settings.rubric_version).coverage(dyn_session)
            return Response(coverage.model_dump(mode='json'))
        except Exception as e:
            logger.error(f"Error in dynamic_coverage: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def dynamic_llm_calls(self, request, pk=None):
        try:
            submission = self.get_object()
            if not submission.session_state:
                return Response({"error": "Dynamic session not found"}, status=status.HTTP_400_BAD_REQUEST)

            dyn_session = DynamicInterviewSession.model_validate(submission.session_state)
            return Response([call.model_dump(mode='json') for call in dyn_session.llm_calls])
        except Exception as e:
            logger.error(f"Error in dynamic_llm_calls: {str(e)}")
            logger.error(traceback.format_exc())
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)



    @action(detail=True, methods=['post'])
    def ingest_event(self, request, pk=None):
        mock_interview = self.get_object()
        interview_session_id = request.data.get('interview_session_id')
        if not interview_session_id:
            return Response({"error": "No interview session ID provided"}, status=status.HTTP_400_BAD_REQUEST)
            
        from ai_assistant.models import InterviewSession
        interview_session = InterviewSession.objects.filter(id=interview_session_id).first()
        if not interview_session:
            return Response({"error": "Session not found"}, status=status.HTTP_404_NOT_FOUND)
            
        submission = MockInterviewSubmission.objects.filter(
            user=request.user, 
            mock_interview=mock_interview, 
            chat_session=interview_session.chat_session
        ).first()
        
        if not submission or not submission.session_state:
            return Response({"error": "Dynamic session not found"}, status=status.HTTP_400_BAD_REQUEST)
            
        dyn_session = DynamicInterviewSession.model_validate(submission.session_state)
        settings = get_settings()
        engine = DynamicQuestionEngine(
            llm_client=OpenAIInterviewLLM.from_settings(settings),
            max_followups_per_topic=settings.max_followups_per_topic,
        )
        
        try:
            event = AssessmentEvent.model_validate(request.data.get('event', {}))
            ingest_response = engine.ingest_event(dyn_session, event)
            submission.session_state = sanitize_null_bytes(dyn_session.model_dump(mode='json'))
            submission.state_data = {
                "source": "evaluation",
                "interview_type": "evaluation"
            }
            submission.save(update_fields=['session_state', 'state_data'])
            return Response({
                "status": "success",
                "event": ingest_response.event.model_dump(mode='json'),
                "extracted_signals": [signal.model_dump(mode='json') for signal in ingest_response.extracted_signals],
                "suggested_focus": [competency.value for competency in ingest_response.suggested_focus],
            })
        except Exception as e:
            return Response({"error": str(e)}, status=status.HTTP_400_BAD_REQUEST)
