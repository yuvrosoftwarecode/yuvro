import json
import time
import logging
from typing import Dict, Any, Optional, Tuple
from asgiref.sync import sync_to_async
from django.utils import timezone
from django.http import StreamingHttpResponse
from rest_framework.response import Response
from rest_framework import status

from ai_credits.metering import CreditMeteringManager
from ai_credits.exceptions import InsufficientCreditsError
from .models import AIAgent, AIAgentConfiguration, ChatSession, ChatMessage, AIAgentUsage, UserAIKey
from .services import AIServiceFactory, AIServiceError, normalize_stream_chunk
from .serializers import ChatResponseSerializer
from .encryption import decrypt_api_key

logger = logging.getLogger(__name__)


def sync_stream_adapter(async_generator_func, *args, **kwargs):
    """
    Consumes an async generator on a dedicated background thread with its own event loop
    and yields chunks synchronously for Django WSGI StreamingHttpResponse.
    """
    import queue
    import threading
    import asyncio
    from django.db import close_old_connections

    q = queue.Queue(maxsize=100)
    SENTINEL = object()
    stop_event = threading.Event()

    def runner():
        close_old_connections()
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        try:
            async def run():
                gen = async_generator_func(*args, **kwargs)
                try:
                    async for chunk in gen:
                        if stop_event.is_set():
                            break
                        q.put(chunk)
                except Exception as exc:
                    logger.exception(f"Error in async stream runner: {exc}")
                    q.put(exc)
                finally:
                    try:
                        await gen.aclose()
                    except Exception:
                        pass
                    close_old_connections()

            loop.run_until_complete(run())
        finally:
            loop.close()
            q.put(SENTINEL)

    t = threading.Thread(target=runner, daemon=True)
    t.start()

    try:
        while True:
            item = q.get()
            if item is SENTINEL:
                break
            if isinstance(item, Exception):
                raise item
            yield item
    finally:
        stop_event.set()


def _create_ai_service(provider: str, model_name: str, api_key: Optional[str] = None):
    """Call AIServiceFactory.create_service without extra kwargs when api_key is None."""
    if api_key:
        return AIServiceFactory.create_service(provider, model_name, api_key=api_key)
    return AIServiceFactory.create_service(provider, model_name)


DEFAULT_BYOK_MODELS = {
    "gemini": "gemini-2.5-flash",
    "openai": "gpt-4o-mini",
    "anthropic": "claude-3-5-sonnet-20241022",
    "deepseek": "deepseek-chat",
}


class AIResponseService:
    """
    Factorized service that orchestrates AI chat interactions, credential resolution (BYOK vs Platform),
    credit metering bypass, model fallbacks, streaming SSE buffering, and persistence.
    """

    def __init__(self, user, chat_session: Optional[ChatSession] = None):
        self.user = user
        self.chat_session = chat_session

    @staticmethod
    def _update_usage_stats(user, ai_agent, tokens_used):
        """Update usage statistics for the user and AI agent."""
        if not user or not ai_agent:
            return
        today = timezone.now().date()
        usage, _ = AIAgentUsage.objects.get_or_create(
            user=user,
            ai_agent=ai_agent,
            date=today,
            defaults={"total_messages": 0, "total_tokens": 0, "total_cost": 0.0000},
        )
        usage.total_messages += 1
        usage.total_tokens += (tokens_used or 0)
        usage.save()

    async def resolve_byok_key(
        self,
        provider: str,
        explicit_preference: Optional[bool] = None,
        byok_provider: Optional[str] = None,
    ) -> Tuple[Optional[str], bool, Optional[str]]:
        """
        Check if user has an active BYOK key.
        Returns (decrypted_api_key, is_byok, resolved_provider).
        """
        if explicit_preference is False:
            return None, False, None

        target_provider = byok_provider or provider
        user_key = await sync_to_async(
            lambda: UserAIKey.objects.filter(
                user=self.user, provider=target_provider, is_active=True
            ).first()
        )()

        if user_key and user_key.encrypted_key:
            decrypted = decrypt_api_key(bytes(user_key.encrypted_key))
            if decrypted:
                return decrypted, True, target_provider

        return None, False, None

    async def _find_any_active_byok_key(self) -> Tuple[Optional[str], Optional[str]]:
        """Find any active BYOK key configured by the user (preferring valid ones)."""
        user_key = await sync_to_async(
            lambda: UserAIKey.objects.filter(
                user=self.user, is_active=True, is_valid=True
            ).order_by("-updated_at").first()
        )()
        if not user_key:
            user_key = await sync_to_async(
                lambda: UserAIKey.objects.filter(
                    user=self.user, is_active=True
                ).order_by("-updated_at").first()
            )()
        if user_key and user_key.encrypted_key:
            decrypted = decrypt_api_key(bytes(user_key.encrypted_key))
            if decrypted:
                return decrypted, user_key.provider
        return None, None

    async def _resolve_agent(self, validated_data: Dict[str, Any]) -> AIAgent:
        """Resolve target agent from payload or session default."""
        ai_agent_id = validated_data.get("ai_agent_id")
        if ai_agent_id:
            requested = await sync_to_async(
                lambda: AIAgent.objects.filter(id=ai_agent_id, is_active=True).first()
            )()
            if requested:
                if self.chat_session and self.chat_session.ai_agent_id != requested.id:
                    self.chat_session.ai_agent = requested
                    await sync_to_async(self.chat_session.save)(update_fields=["ai_agent"])
                return requested

        if self.chat_session:
            return await sync_to_async(lambda: self.chat_session.ai_agent)()

        # Sessionless quick_chat default: prefer DeepSeek, then Anthropic, then first available
        message = validated_data.get("message", "")
        is_deep = any(kw in message.lower() for kw in ["explain", "why", "deep", "how does"]) or len(message) > 500

        agent = await sync_to_async(
            lambda: AIAgent.objects.filter(provider="deepseek", model_name="deepseek-chat", is_active=True).first()
        )()
        if not agent:
            agent = await sync_to_async(
                lambda: AIAgent.objects.filter(provider="deepseek", is_active=True).first()
            )()
        if not agent and is_deep:
            agent = await sync_to_async(
                lambda: AIAgent.objects.filter(provider="anthropic", is_active=True).first()
            )()
        if not agent:
            agent = await sync_to_async(AIAgent.objects.first)()

        if not agent:
            raise AIServiceError("No active AI agent available.")
        return agent

    async def _prepare_messages(
        self, user_config: Optional[AIAgentConfiguration], message_content: str
    ) -> list:
        """Construct history and prompt context for LLM execution."""
        messages = []

        if self.chat_session:
            if self.chat_session.page == "mock_interview":
                is_start = not await sync_to_async(
                    lambda: self.chat_session.messages.filter(message_type="assistant").exists()
                )()
                context = self.chat_session.context or {}
                role = context.get("role", "Software Engineer")
                level = context.get("level", "Intermediate")
                interviewer_name = context.get("interviewer_name", "AI Interviewer")
                candidate_info = context.get("candidate_info", "No specific background provided.")
                required_skills = ", ".join(context.get("required_skills", []))

                time_left_msg = ""
                try:
                    interview_session = await sync_to_async(lambda: self.chat_session.interview_session)()
                    total_duration_mins = interview_session.duration_minutes
                    elapsed_time = timezone.now() - interview_session.created_at
                    remaining_mins = total_duration_mins - (elapsed_time.total_seconds() / 60)

                    if 0 < remaining_mins <= 2:
                        time_left_msg = f"NOTE: There are only {int(remaining_mins)} minutes left. You MUST start wrapping up the interview now."
                    elif remaining_mins <= 0:
                        time_left_msg = "NOTE: Time is UP. You MUST politely conclude the interview immediately."
                except Exception:
                    pass

                prompt = f"""Expert Technical Interviewer for "{role}" ({level}).
Rules:
1. RESPONSE LENGTH: Exactly 1 line.
2. ACKNOWLEDGE & PIVOT: Briefly validate the candidate's last answer, then ask the next technical/scenario question.
3. CONTEXT: Skills: {required_skills}. Coding trigger: "Please write code to..." or "Write a function that...".
4. ADAPTIVE: Base depth on candidate background: {candidate_info[:200]}
{time_left_msg}"""

                if is_start:
                    prompt = f"""You are {interviewer_name}, starting a mock interview for {role}.

                TASK: Greet the candidate warmly and ask them to introduce themselves and highlight relevant experience.
                STRICT RULE: Your response MUST be exactly 1 line long.

                Example: "Hi, I'm {interviewer_name}, your interviewer for the {role} role today; could you please introduce yourself and tell me about your background?"
                """

                messages.append({"role": "system", "content": prompt})

            elif user_config and user_config.system_prompt:
                messages.append({"role": "system", "content": user_config.system_prompt})

            chat_messages_qs = self.chat_session.messages.order_by("-created_at")[:5]
            chat_messages_list = await sync_to_async(list)(chat_messages_qs)
            chat_messages_list = sorted(chat_messages_list, key=lambda x: x.created_at)

            for msg in chat_messages_list:
                role = "system" if msg.message_type == "system" else "user" if msg.message_type == "user" else "assistant"
                messages.append({"role": role, "content": msg.content})

        else:
            if user_config and user_config.system_prompt:
                messages.append({"role": "system", "content": user_config.system_prompt})

        return messages

    async def execute(self, validated_data: Dict[str, Any]):
        """Main dispatcher for chat execution (supports both streaming SSE and JSON)."""
        reservation = None
        try:
            message_content = validated_data["message"]
            temperature = validated_data.get("temperature")
            max_tokens = validated_data.get("max_tokens")
            page_content = validated_data.get("page_content")
            is_streaming = validated_data.get("stream", False)
            explicit_byok = validated_data.get("use_byok")
            byok_provider = validated_data.get("byok_provider") or None

            ai_agent = await self._resolve_agent(validated_data)

            # Resolve BYOK credentials for the selected backend AIAgent
            byok_key, is_byok, resolved_provider = await self.resolve_byok_key(
                ai_agent.provider, explicit_byok, byok_provider=byok_provider
            )

            # If BYOK is explicitly ON (use_byok=True), never fall back to platform credits
            if explicit_byok is True and not is_byok:
                err_msg = (
                    f"BYOK is ON, but you don't have an active API key for {ai_agent.provider.upper()}. "
                    f"Add a {ai_agent.provider.upper()} key or switch BYOK off to use platform credits."
                )
                if is_streaming:
                    async def sse_byok_missing():
                        err_data = json.dumps({
                            "error": err_msg,
                            "error_code": "byok_key_missing",
                            "provider": ai_agent.provider,
                        })
                        yield f"data: {err_data}\n\n"

                    return StreamingHttpResponse(
                        sync_stream_adapter(sse_byok_missing),
                        content_type="text/event-stream",
                    )
                return Response(
                    {
                        "error": "byok_key_missing",
                        "message": err_msg,
                        "provider": ai_agent.provider,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # If use_byok was unspecified (None), fall back to any active BYOK key so credits are not cut
            if not is_byok and explicit_byok is None:
                alt_key, alt_provider = await self._find_any_active_byok_key()
                if alt_key and alt_provider:
                    byok_key = alt_key
                    is_byok = True
                    resolved_provider = alt_provider

            target_provider = ai_agent.provider
            target_model = ai_agent.model_name

            if is_byok and resolved_provider and ai_agent.provider != resolved_provider:
                matched_agent = await sync_to_async(
                    lambda: AIAgent.objects.filter(provider=resolved_provider, is_active=True).first()
                    or AIAgent.objects.filter(provider=resolved_provider).first()
                )()
                if matched_agent:
                    ai_agent = matched_agent
                    target_provider = matched_agent.provider
                    target_model = matched_agent.model_name
                else:
                    target_provider = resolved_provider
                    target_model = DEFAULT_BYOK_MODELS.get(resolved_provider, ai_agent.model_name)

            user_config = await sync_to_async(
                lambda: AIAgentConfiguration.objects.filter(
                    user=self.user, ai_agent=ai_agent
                ).first()
            )()

            if temperature is None:
                temperature = (
                    user_config.custom_temperature
                    if user_config and user_config.custom_temperature
                    else ai_agent.temperature
                )
            if max_tokens is None:
                max_tokens = (
                    user_config.custom_max_tokens
                    if user_config and user_config.custom_max_tokens
                    else ai_agent.max_tokens
                )

            # Credit reservation: NEVER reserve/charge when BYOK is active
            if not is_byok and CreditMeteringManager.is_enabled():
                try:
                    reservation = await sync_to_async(CreditMeteringManager.reserve_for_chat)(
                        user=self.user,
                        session_id=str(self.chat_session.id) if self.chat_session else None,
                        message_id=None,
                        max_tokens=max_tokens,
                        call_type="chat" if self.chat_session else "quick_chat",
                    )
                except InsufficientCreditsError as e:
                    err_msg = str(e)
                    err_avail = e.available
                    err_req = e.required
                    if is_streaming:
                        async def sse_insufficient():
                            err_data = json.dumps({
                                "error": err_msg,
                                "error_code": "insufficient_credits",
                                "available": err_avail,
                                "required": err_req,
                            })
                            yield f"data: {err_data}\n\n"

                        return StreamingHttpResponse(
                            sync_stream_adapter(sse_insufficient),
                            content_type="text/event-stream",
                        )
                    return Response(
                        {
                            "error": "insufficient_credits",
                            "message": err_msg,
                            "available": err_avail,
                            "required": err_req,
                        },
                        status=status.HTTP_402_PAYMENT_REQUIRED,
                    )

            is_trigger = (
                message_content == "The interview is starting now. Please introduce yourself and ask the first question."
            )

            # Record user message in DB BEFORE _prepare_messages so history includes it
            if self.chat_session and not is_trigger:
                user_message = await sync_to_async(ChatMessage.objects.create)(
                    chat_session=self.chat_session,
                    message_type="user",
                    content=message_content,
                )
                if reservation:
                    reservation.message_id = str(user_message.id)
                    await sync_to_async(reservation.save)(update_fields=["message_id"])

            messages = await self._prepare_messages(user_config, message_content)
            if not self.chat_session or is_trigger:
                messages.append({"role": "user", "content": message_content})

            if is_streaming:
                return self._stream_response(
                    ai_agent=ai_agent,
                    target_provider=target_provider,
                    target_model=target_model,
                    user_config=user_config,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    page_content=page_content,
                    reservation=reservation,
                    byok_key=byok_key,
                    is_byok=is_byok,
                )
            else:
                return await self._generate_response(
                    ai_agent=ai_agent,
                    target_provider=target_provider,
                    target_model=target_model,
                    user_config=user_config,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    page_content=page_content,
                    reservation=reservation,
                    byok_key=byok_key,
                    is_byok=is_byok,
                )

        except AIServiceError as e:
            if reservation:
                try:
                    await sync_to_async(CreditMeteringManager.release_for_chat)(
                        reservation=reservation,
                        reason="ai_service_error",
                    )
                except Exception:
                    pass
            return Response(
                {"error": f"AI service error: {str(e)}"},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except Exception as e:
            if reservation:
                try:
                    await sync_to_async(CreditMeteringManager.release_for_chat)(
                        reservation=reservation,
                        reason="unexpected_error",
                    )
                except Exception:
                    pass
            return Response(
                {"error": f"Unexpected error: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

    def _stream_response(
        self,
        ai_agent: AIAgent,
        target_provider: str,
        target_model: str,
        user_config: Optional[AIAgentConfiguration],
        messages: list,
        temperature: float,
        max_tokens: int,
        page_content: Optional[str],
        reservation: Any,
        byok_key: Optional[str],
        is_byok: bool,
    ):
        start_time = time.time()
        chat_session = self.chat_session
        user = self.user

        async def stream_generator():
            full_response_text = ""
            tokens_used = 0
            response_data = {}
            active_agent = ai_agent
            active_provider = target_provider
            active_model = target_model
            is_settled = False
            fallback_metadata = {}

            ai_service = _create_ai_service(
                active_provider, active_model, api_key=byok_key
            )

            try:
                # UX Buffer breaker for Nginx / Cloudflare
                yield " " * 1024 + "\n"

                user_name = await sync_to_async(
                    lambda: f"{user.first_name} {user.last_name}".strip() if user else "Student"
                )()

                # Execute with primary service or fallback (only for platform mode)
                try:
                    response_data = await ai_service.generate_response(
                        messages=messages,
                        temperature=temperature,
                        max_tokens=max_tokens,
                        page_content=page_content,
                        user_name=user_name,
                        stream=True,
                    )
                except Exception as primary_err:
                    if not is_byok:
                        fallback_agent = None
                        if active_agent.provider != "deepseek":
                            fallback_agent = await sync_to_async(
                                lambda: AIAgent.objects.filter(provider="deepseek", is_active=True).first()
                            )()
                        if not fallback_agent and active_agent.provider != "gemini":
                            fallback_agent = await sync_to_async(
                                lambda: AIAgent.objects.filter(provider="gemini", is_active=True).first()
                            )()

                        if fallback_agent:
                            logger.warning(
                                f"Primary AI agent ({active_agent.provider}/{active_agent.model_name}) failed: {primary_err}. Attempting fallback to {fallback_agent.provider}."
                            )
                            fallback_metadata = {
                                "fallback_from": f"{active_agent.provider}/{active_agent.model_name}"
                            }
                            active_agent = fallback_agent
                            active_provider = fallback_agent.provider
                            active_model = fallback_agent.model_name
                            ai_service = _create_ai_service(
                                active_provider, active_model
                            )
                            response_data = await ai_service.generate_response(
                                messages=messages,
                                temperature=temperature,
                                max_tokens=max_tokens,
                                page_content=page_content,
                                user_name=user_name,
                                stream=True,
                            )
                        else:
                            raise primary_err
                    else:
                        raise primary_err

                if "stream" in response_data:
                    stream = response_data["stream"]
                    buffer_chunk = ""
                    is_first_chunk = True

                    async for raw_chunk in stream:
                        norm = normalize_stream_chunk(raw_chunk, provider=active_provider)
                        text = norm.text
                        if norm.tokens_used:
                            tokens_used = norm.tokens_used

                        if text:
                            full_response_text += text
                            buffer_chunk += text

                            should_flush = (
                                is_first_chunk
                                or "\n" in buffer_chunk
                                or (len(buffer_chunk) >= 50 and (buffer_chunk.endswith(" ") or buffer_chunk.endswith(",") or buffer_chunk.endswith(".")))
                                or len(buffer_chunk) >= 90
                            )
                            if should_flush:
                                is_first_chunk = False
                                data = json.dumps({"chunk": buffer_chunk})
                                yield f"data: {data}\n\n"
                                buffer_chunk = ""

                    if buffer_chunk:
                        data = json.dumps({"chunk": buffer_chunk})
                        yield f"data: {data}\n\n"
                        buffer_chunk = ""

                    if hasattr(stream, "get_final_metadata"):
                        meta = stream.get_final_metadata()
                        if hasattr(meta, 'usage'):
                            tokens_used = meta.usage.input_tokens + meta.usage.output_tokens
                    elif hasattr(stream, "usage_metadata") and stream.usage_metadata:
                        tokens_used = stream.usage_metadata.total_token_count
                    response_data["tokens_used"] = tokens_used
                else:
                    full_response_text = response_data.get("response", "")
                    data = json.dumps({"chunk": full_response_text})
                    yield f"data: {data}\n\n"
                    tokens_used = response_data.get("tokens_used", 0)

            except Exception as e:
                logger.error(f"Error in stream_generator: {e}", exc_info=True)
                err_str = str(e)
                payload = {"error": err_str, "done": True}
                if is_byok and ("429" in err_str or "quota" in err_str.lower() or "401" in err_str or "invalid" in err_str.lower()):
                    payload["error_code"] = "byok_provider_error"
                    payload["error"] = f"Your personal {active_provider.upper()} key returned an error: {err_str}"
                yield f"data: {json.dumps(payload)}\n\n"
            finally:
                credits_used = None

                # Settle credit reservation if output was produced and platform reservation exists
                if full_response_text and reservation and not is_settled:
                    try:
                        usage_dict = CreditMeteringManager.extract_token_usage(
                            provider=active_provider or "unknown",
                            model_name=active_model or "unknown",
                            response_data=response_data,
                            full_response_text=full_response_text,
                            messages=messages,
                        )
                        usage_rec = await sync_to_async(CreditMeteringManager.settle_for_chat)(
                            reservation=reservation,
                            provider=active_provider or "unknown",
                            model_name=active_model or "unknown",
                            usage_dict=usage_dict,
                            call_type="chat" if chat_session else "quick_chat",
                            status="completed",
                            metadata=fallback_metadata,
                        )
                        is_settled = True
                        if usage_rec:
                            credits_used = usage_rec.credits_charged
                    except Exception as settle_err:
                        logger.error(f"Failed to settle credit reservation {reservation.id}: {settle_err}", exc_info=True)

                # Release held reservation if error occurred
                if reservation and not is_settled:
                    try:
                        await sync_to_async(CreditMeteringManager.release_for_chat)(
                            reservation=reservation,
                            reason="stream_incomplete_or_error",
                        )
                    except Exception:
                        pass

                # Persist assistant message and usage metrics
                if full_response_text and chat_session:
                    end_time = time.time()
                    response_time_ms = int((end_time - start_time) * 1000)
                    usage_dict = CreditMeteringManager.extract_token_usage(
                        provider=active_provider or "unknown",
                        model_name=active_model or "unknown",
                        response_data=response_data,
                        full_response_text=full_response_text,
                        messages=messages,
                    )
                    effective_tokens = tokens_used or usage_dict.get("total_tokens", 0)
                    prompt_tokens = usage_dict.get("input_tokens", 0)
                    completion_tokens = usage_dict.get("output_tokens", 0)

                    assistant_message = await sync_to_async(ChatMessage.objects.create)(
                        chat_session=chat_session,
                        message_type="assistant",
                        content=full_response_text,
                        tokens_used=effective_tokens,
                        response_time_ms=response_time_ms,
                        metadata={
                            **(response_data.get("metadata", {}) or {}),
                            "provider": active_provider,
                            "model_name": active_model,
                            "is_byok": is_byok,
                            "prompt_tokens": prompt_tokens,
                            "completion_tokens": completion_tokens,
                        },
                    )

                    await sync_to_async(self._update_usage_stats)(
                        user, active_agent, effective_tokens
                    )

                    chat_session.updated_at = timezone.now()
                    await sync_to_async(chat_session.save)()

                    done_payload = {
                        "done": True,
                        "message_id": str(assistant_message.id),
                        "chat_session_id": str(chat_session.id),
                        "is_byok": is_byok,
                        "provider": active_provider,
                        "model_name": active_model,
                        "tokens_used": effective_tokens,
                        "prompt_tokens": prompt_tokens,
                        "completion_tokens": completion_tokens,
                        "response_time_ms": response_time_ms,
                    }
                    if credits_used is not None:
                        done_payload["credits_used"] = credits_used
                    yield f"data: {json.dumps(done_payload)}\n\n"

                elif full_response_text and user:
                    end_time = time.time()
                    response_time_ms = int((end_time - start_time) * 1000)
                    usage_dict = CreditMeteringManager.extract_token_usage(
                        provider=active_provider or "unknown",
                        model_name=active_model or "unknown",
                        response_data=response_data,
                        full_response_text=full_response_text,
                        messages=messages,
                    )
                    effective_tokens = tokens_used or usage_dict.get("total_tokens", 0)
                    await sync_to_async(self._update_usage_stats)(
                        user, active_agent, effective_tokens
                    )
                    done_payload = {
                        "done": True,
                        "is_byok": is_byok,
                        "provider": active_provider,
                        "model_name": active_model,
                        "tokens_used": effective_tokens,
                        "prompt_tokens": usage_dict.get("input_tokens", 0),
                        "completion_tokens": usage_dict.get("output_tokens", 0),
                        "response_time_ms": response_time_ms,
                    }
                    if credits_used is not None:
                        done_payload["credits_used"] = credits_used
                    yield f"data: {json.dumps(done_payload)}\n\n"

        response = StreamingHttpResponse(
            sync_stream_adapter(stream_generator), content_type="text/event-stream"
        )
        response["Cache-Control"] = "no-cache"
        response["X-Accel-Buffering"] = "no"
        response["X-Content-Type-Options"] = "nosniff"
        return response

    async def _generate_response(
        self,
        ai_agent: AIAgent,
        target_provider: str,
        target_model: str,
        user_config: Optional[AIAgentConfiguration],
        messages: list,
        temperature: float,
        max_tokens: int,
        page_content: Optional[str],
        reservation: Any,
        byok_key: Optional[str],
        is_byok: bool,
    ) -> Response:
        """Non-streaming request processor."""
        ai_service = _create_ai_service(
            target_provider, target_model, api_key=byok_key
        )
        full_user_name = await sync_to_async(
            lambda: f"{self.user.first_name} {self.user.last_name}".strip() or self.user.username
        )()

        response_data = await ai_service.generate_response(
            messages=messages,
            temperature=temperature,
            max_tokens=max_tokens,
            page_content=page_content,
            user_name=full_user_name,
        )

        credits_used = None
        if reservation:
            usage_dict = CreditMeteringManager.extract_token_usage(
                provider=target_provider,
                model_name=target_model,
                response_data=response_data,
                full_response_text=response_data.get("response", ""),
                messages=messages,
            )
            usage_rec = await sync_to_async(CreditMeteringManager.settle_for_chat)(
                reservation=reservation,
                provider=target_provider,
                model_name=target_model,
                usage_dict=usage_dict,
                call_type="chat" if self.chat_session else "quick_chat",
                status="completed",
            )
            if usage_rec:
                credits_used = usage_rec.credits_charged

        assistant_message_id = None
        if self.chat_session:
            assistant_message = await sync_to_async(ChatMessage.objects.create)(
                chat_session=self.chat_session,
                message_type="assistant",
                content=response_data["response"],
                tokens_used=response_data.get("tokens_used"),
                response_time_ms=response_data.get("response_time_ms"),
                metadata=response_data.get("metadata", {}),
            )
            assistant_message_id = assistant_message.id
            self.chat_session.updated_at = timezone.now()
            await sync_to_async(self.chat_session.save)()

        await sync_to_async(self._update_usage_stats)(
            self.user, ai_agent, response_data.get("tokens_used", 0)
        )

        resp_payload = {
            "chat_session_id": self.chat_session.id if self.chat_session else None,
            "message_id": assistant_message_id,
            "response": response_data["response"],
            "tokens_used": response_data.get("tokens_used"),
            "response_time_ms": response_data.get("response_time_ms"),
            "metadata": response_data.get("metadata", {}),
            "is_byok": is_byok,
            "provider": target_provider,
            "model_name": target_model,
        }
        if credits_used is not None:
            resp_payload["credits_used"] = credits_used

        return Response(ChatResponseSerializer(resp_payload).data, status=status.HTTP_200_OK)
