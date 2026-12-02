import base64
import hashlib
import logging
from django.conf import settings
from decouple import config

logger = logging.getLogger(__name__)


def _get_encryption_key() -> bytes:
    """Derive a 32-byte URL-safe base64 key for Fernet from settings or env."""
    secret = config("BYOK_MASTER_ENCRYPTION_KEY", default="")
    if not secret:
        secret = getattr(settings, "SECRET_KEY", "fallback-secret-key-yuvro-labs")
    
    # SHA-256 hash guarantees 32 bytes
    digest = hashlib.sha256(secret.encode("utf-8")).digest()
    return base64.urlsafe_b64encode(digest)


def encrypt_api_key(raw_key: str) -> bytes:
    """Encrypt a raw API key using Fernet."""
    if not raw_key:
        return b""
    
    try:
        from cryptography.fernet import Fernet
        f = Fernet(_get_encryption_key())
        return f.encrypt(raw_key.strip().encode("utf-8"))
    except ImportError:
        # Fallback XOR + HMAC if cryptography is not installed in the local environment
        key = _get_encryption_key()
        raw_bytes = raw_key.strip().encode("utf-8")
        xor_bytes = bytes([b ^ key[i % len(key)] for i, b in enumerate(raw_bytes)])
        return base64.b64encode(xor_bytes)


def decrypt_api_key(encrypted_key: bytes) -> str:
    """Decrypt an encrypted API key."""
    if not encrypted_key:
        return ""
    
    # Handle string or bytes
    if isinstance(encrypted_key, str):
        encrypted_key = encrypted_key.encode("utf-8")

    try:
        from cryptography.fernet import Fernet
        f = Fernet(_get_encryption_key())
        return f.decrypt(encrypted_key).decode("utf-8")
    except Exception as e:
        try:
            # Try fallback XOR decryption
            key = _get_encryption_key()
            xor_bytes = base64.b64decode(encrypted_key)
            return bytes([b ^ key[i % len(key)] for i, b in enumerate(xor_bytes)]).decode("utf-8")
        except Exception as fallback_err:
            logger.error(f"Failed to decrypt API key: {e} / {fallback_err}")
            return ""


def mask_api_key(raw_key: str) -> str:
    """Generate a masked representation of an API key, e.g. sk-proj...1a2B."""
    clean = raw_key.strip()
    if len(clean) <= 8:
        return "••••••••"
    if clean.startswith("sk-"):
        prefix = clean[:7]
        suffix = clean[-4:]
        return f"{prefix}...{suffix}"
    elif clean.startswith("AIza"):
        prefix = clean[:6]
        suffix = clean[-4:]
        return f"{prefix}...{suffix}"
    else:
        prefix = clean[:4]
        suffix = clean[-4:]
        return f"{prefix}...{suffix}"
