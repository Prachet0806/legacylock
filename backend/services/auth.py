"""Authentication service — password hashing, JWT tokens, session management."""

import hashlib
import secrets
import threading
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher

from config import get_settings

# Argon2id password hasher
ph = PasswordHasher(
    time_cost=3,
    memory_cost=65536,
    parallelism=4,
    hash_len=32,
    salt_len=16,
)
_hash_slots = (
    threading.BoundedSemaphore(get_settings().demo_argon2_concurrency)
    if get_settings().task_mode == "single_process_demo"
    else None
)

# JWT settings
JWT_ALGORITHM = "RS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 15
# Beneficiary sessions are short-lived and independent from owner sessions.
BENEFICIARY_TOKEN_EXPIRE_MINUTES = 30


def _get_jwt_private_key() -> str:
    """Return JWT private key for signing, failing closed if misconfigured."""
    try:
        return get_settings().jwt_private_key()
    except Exception as exc:
        raise RuntimeError("JWT private key not configured") from exc


def _get_jwt_public_key() -> str:
    """Return JWT public key for verification, failing closed if misconfigured."""
    try:
        return get_settings().jwt_public_key()
    except Exception as exc:
        raise RuntimeError("JWT public key not configured") from exc


def hash_password(password: str) -> str:
    """Hash a password using Argon2id."""
    if _hash_slots is None:
        return ph.hash(password)
    with _hash_slots:
        return ph.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a password against its Argon2id hash."""
    try:
        if _hash_slots is None:
            ph.verify(password_hash, password)
        else:
            with _hash_slots:
                ph.verify(password_hash, password)
    except Exception:
        return False
    else:
        return True


def hash_token(token: str) -> str:
    """Hash a high-entropy bearer token using SHA-256 for fast indexed lookups."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_access_token(
    user_id: int,
    vault_id: int | None,
    role: str,
    expires_minutes: int = ACCESS_TOKEN_EXPIRE_MINUTES,
    jti: str | None = None,
) -> str:
    """Create a short-lived JWT access token. Role is required (no default).

    vault_id may be None for owners who have not set up a vault yet — routers
    fail closed (404 Vault not found) until setup provisions the primary vault.
    Beneficiary tokens carry a server-side jti bound to Beneficiary.session_jti
    so revoke/delete kills the token within its TTL.
    """
    if role not in ("owner", "beneficiary"):
        raise ValueError("role must be 'owner' or 'beneficiary'")
    now = datetime.now(UTC)
    expire = now + timedelta(minutes=expires_minutes)
    payload = {
        "sub": str(user_id),
        "vault_id": vault_id,
        "role": role,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
        "auth_epoch": get_settings().auth_epoch,
    }
    if jti is not None:
        payload["jti"] = jti
    elif role == "beneficiary":
        payload["jti"] = secrets.token_urlsafe(16)
    return jwt.encode(payload, _get_jwt_private_key(), algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> dict | None:
    """Decode and validate an access token using configured public key."""
    try:
        public_key = _get_jwt_public_key()
        payload = jwt.decode(token, public_key, algorithms=[JWT_ALGORITHM])
        if payload.get("type") != "access":
            return None
        if payload.get("auth_epoch") != get_settings().auth_epoch:
            return None
        if payload.get("role") not in ("owner", "beneficiary"):
            return None
        if "sub" not in payload or "vault_id" not in payload:
            return None
        return payload
    except (jwt.PyJWTError, RuntimeError):
        pass
    return None
