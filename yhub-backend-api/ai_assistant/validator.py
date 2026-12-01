import requests
import logging
from typing import Tuple

logger = logging.getLogger(__name__)


def validate_provider_api_key(provider: str, api_key: str) -> Tuple[bool, str]:
    """
    Test an API key directly against the provider's endpoint.
    Returns: (is_valid: bool, error_message: str)
    """
    key = api_key.strip()
    if not key:
        return False, "API key cannot be empty"

    try:
        if provider == "openai":
            resp = requests.get(
                "https://api.openai.com/v1/models",
                headers={"Authorization": f"Bearer {key}"},
                timeout=10,
            )
            if resp.status_code == 200:
                return True, ""
            if resp.status_code == 401:
                return False, "Invalid OpenAI API key"
            if resp.status_code == 429:
                return False, "OpenAI quota exceeded or rate limit reached. Please check your OpenAI billing."
            return False, f"OpenAI error (status {resp.status_code}): {resp.text[:120]}"

        elif provider == "gemini":
            resp = requests.get(
                f"https://generativelanguage.googleapis.com/v1beta/models?key={key}",
                timeout=10,
            )
            if resp.status_code == 200:
                return True, ""
            if resp.status_code in (400, 403):
                return False, "Invalid Google Gemini API key or permissions denied"
            if resp.status_code == 429:
                return False, "Gemini rate limit or quota exceeded"
            return False, f"Gemini error (status {resp.status_code}): {resp.text[:120]}"

        elif provider == "anthropic":
            resp = requests.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "x-api-key": key,
                    "anthropic-version": "2023-06-01",
                    "content-type": "application/json",
                },
                json={
                    "model": "claude-3-haiku-20240307",
                    "max_tokens": 1,
                    "messages": [{"role": "user", "content": "hi"}],
                },
                timeout=10,
            )
            if resp.status_code == 200:
                return True, ""
            if resp.status_code == 401:
                return False, "Invalid Anthropic API key"
            if resp.status_code in (402, 429):
                return False, "Anthropic credit balance is too low or rate limited"
            return False, f"Anthropic error (status {resp.status_code}): {resp.text[:120]}"

        elif provider == "deepseek":
            resp = requests.get(
                "https://api.deepseek.com/models",
                headers={"Authorization": f"Bearer {key}"},
                timeout=10,
            )
            if resp.status_code == 200:
                return True, ""
            if resp.status_code == 401:
                return False, "Invalid DeepSeek API key"
            if resp.status_code in (402, 429):
                return False, "DeepSeek insufficient balance or quota exceeded"
            return False, f"DeepSeek error (status {resp.status_code}): {resp.text[:120]}"

        else:
            return False, f"Unsupported provider: {provider}"

    except requests.exceptions.Timeout:
        return False, "Verification timed out while contacting provider. Check your network or try again."
    except Exception as e:
        logger.warning(f"Error testing {provider} API key: {e}")
        return False, f"Connection failed: {str(e)[:100]}"
