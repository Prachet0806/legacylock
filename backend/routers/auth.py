"""Authentication routes — register, verify, login, logout, token refresh, me."""

import asyncio
import secrets
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from config import get_settings
from deps import get_db, require_owner
from middleware.rate_limiter import LOGIN_LIMITS, RateBuckets, limits_enabled
from models import User, Vault
from services.audit import record_audit
from services.auth import (
    hash_password,
    verify_password,
)
from services.proxy import client_ip

# Argon2id hash of a dummy secret. Verified (and discarded) on unknown-email
# logins so existent vs non-existent accounts take the same time.
_DUMMY_HASH = (
    "$argon2id$v=19$m=65536,t=3,p=4$lVyi01Da0+4qcgurGVRIjQ$"
    "aDX//0PsB+UKqM5W/ZRGk1tB5lldLeBGf0OHvtdw2dI"
)

router = APIRouter(prefix="/auth", tags=["auth"])
_login_buckets = RateBuckets()


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=12, max_length=256)


class LoginResponse(BaseModel):
    # Tokens travel via HttpOnly cookies only — never in JSON bodies.
    message: str = "Logged in"
    expires_in: int = 900


class RefreshResponse(BaseModel):
    # Tokens travel via HttpOnly cookies only — never in JSON bodies.
    message: str = "Token refreshed"
    expires_in: int = 900


class UserResponse(BaseModel):
    id: int
    email: str
    created_at: str
    email_verified: bool = False


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=12, max_length=256)
    invite_code: str = Field(..., min_length=8, max_length=256)


class RegisterResponse(BaseModel):
    message: str = "If eligible, a verification email has been sent"


class VerifyEmailRequest(BaseModel):
    token: str = Field(..., min_length=10, max_length=256)
    password: str = Field(..., min_length=1, max_length=256)


class ResendVerificationRequest(BaseModel):
    email: EmailStr


class PasswordResetRequest(BaseModel):
    email: EmailStr


class PasswordResetConfirm(BaseModel):
    token: str = Field(..., min_length=10, max_length=256)
    password: str = Field(..., min_length=12, max_length=256)


def _is_production() -> bool:
    return get_settings().environment == "production"


def set_auth_cookies(
    response: Response, access_token: str, refresh_token: str, secure: bool = False
) -> None:
    """Set HttpOnly cookies for access and refresh tokens (Option A: refresh cookie-only).

    Delegates to services.cookies (single source of truth); the legacy
    `secure` arg is ignored in favor of environment-derived flags.
    """
    from services.cookies import set_owner_session

    set_owner_session(response, access_token, refresh_token)


def clear_auth_cookies(response: Response, secure: bool = False) -> None:
    """Clear auth cookies on logout (flags must match set_cookie)."""
    from services.cookies import clear_owner_session

    clear_owner_session(response)


@router.post("/register", response_model=RegisterResponse, status_code=status.HTTP_201_CREATED)
async def register(
    data: RegisterRequest,
    db: Session = Depends(get_db),
) -> RegisterResponse:
    """Gated self-service registration (B-spec) + Resend verification.

    Fail-closed when REGISTRATION_INVITE_CODE is empty. Invite is checked
    first (constant-time) so outsiders learn nothing about email existence.
    Always returns the same 201 message — enumeration-safe for new, existing
    unverified (re-send), and existing verified (no-op) cases.
    """
    from services.email_verification import VerificationCooldown, issue_verification

    settings = get_settings()
    expected = settings.registration_invite_code or ""
    if not expected.strip() or not secrets.compare_digest(data.invite_code, expected):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid invitation",
        )

    email = str(data.email).strip().lower()
    # Hash before checking out a database connection. On the demo instance a
    # single Argon2 slot can make this wait long enough to exhaust a small pool.
    password_hash = await asyncio.to_thread(hash_password, data.password)
    user = db.query(User).filter(User.email == email).with_for_update().first()
    if user is None:
        user = User(email=email, password_hash=password_hash)
        try:
            with db.begin_nested():
                db.add(user)
                db.flush()
                db.add(
                    Vault(
                        user_id=user.id,
                        name="Primary Vault",
                        is_primary=True,
                        recovery_status="UNINITIALIZED",
                    )
                )
                db.flush()
        except IntegrityError:
            user = db.query(User).filter(User.email == email).with_for_update().one()
        else:
            record_audit(db, None, "owner", user.id, "auth.register", {})
    if user.email_verified_at is None:
        # Nobody has proved this address yet, so the latest registration sets the password.
        user.password_hash = password_hash
        from contextlib import suppress

        with suppress(VerificationCooldown):
            await issue_verification(db, user, enforce_cooldown=True)
    db.commit()
    return RegisterResponse()


@router.post("/verify-email")
def verify_email(
    data: VerifyEmailRequest,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Activate an account with its emailed link and the password it was registered with.

    Anyone with the invite code can register an unverified address again and replace its password.
    The mailbox owner cannot tell those emails apart, so the link alone must not be enough.
    """
    from services.email_verification import consume_verification, verification_password_hash

    password_hash = verification_password_hash(db, data.token)
    db.rollback()  # do not occupy a pool connection while waiting for Argon2
    if password_hash is None:
        raise HTTPException(status_code=400, detail="Invalid or expired link")
    if not verify_password(data.password, password_hash):
        raise HTTPException(
            status_code=403,
            detail="This is not the password the account was last registered with. Try again, or "
            "register again with your own password and then open the newest link we sent you.",
        )
    if consume_verification(db, data.token, password_hash) is None:
        raise HTTPException(status_code=400, detail="Invalid or expired link")
    return {"message": "Email verified"}


class TestIssueVerificationRequest(BaseModel):
    email: EmailStr


@router.post("/test-issue-verification")
async def test_issue_verification(
    data: TestIssueVerificationRequest,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """E2E-only: issue a verification link and return it (no mailbox in tests).

    Test environment only (404 in development and production). Mirrors the
    backend test helper that captures the emailed link — the raw token is
    otherwise unrecoverable (hash-only).
    """
    from services.email_verification import issue_verification, verification_link

    if get_settings().environment != "test":
        raise HTTPException(status_code=404, detail="Not found")
    email = str(data.email).strip().lower()
    user = db.query(User).filter(User.email == email).first()
    if user is None or user.email_verified_at is not None:
        raise HTTPException(status_code=404, detail="No unverified account for this email")
    # No cooldown here: this IS the test mailbox, not the public resend path.
    raw = await issue_verification(db, user)
    db.commit()
    return {"link": verification_link(raw)}


@router.post("/resend-verification")
async def resend_verification(
    data: ResendVerificationRequest,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Re-send verification link. Always 200 — response-level enumeration resistant.

    Per-email 5-minute cooldown supplements IP rate limits (VerificationCooldown
    maps to the same generic success so the cooldown itself is not an oracle).
    """
    import logging

    from services.email_verification import VerificationCooldown, issue_verification

    email = str(data.email).strip().lower()
    user = db.query(User).filter(User.email == email).first()
    if user is not None and user.email_verified_at is None:
        try:
            await issue_verification(db, user, enforce_cooldown=True)
            db.commit()
        except VerificationCooldown:
            # Keep the generic response while releasing the row lock acquired
            # before the cooldown check; do not reveal account activity.
            db.rollback()
        except Exception as exc:
            db.rollback()
            logging.getLogger("legacylock.auth").error(  # noqa: TRY400 - omit sensitive DB URL
                "Verification resend could not be queued: %s", type(exc).__name__
            )
    return {"message": "If the account needs verification, an email has been sent"}


@router.post("/password-reset/request")
def request_password_reset(
    data: PasswordResetRequest,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    """Email a login-password reset link. The response never shows if the account exists.

    An unverified account gets no link; registering again sets its password.
    """
    import logging

    from services.email_verification import VerificationCooldown, issue_password_reset

    email = str(data.email).strip().lower()
    user = db.query(User).filter(User.email == email).first()
    if user is not None and user.email_verified_at is not None:
        try:
            issue_password_reset(db, user)
            db.commit()
        except VerificationCooldown:
            db.rollback()
        except Exception as exc:
            db.rollback()
            logging.getLogger("legacylock.auth").error(  # noqa: TRY400 - omit sensitive DB URL
                "Reset email could not be queued: %s", type(exc).__name__
            )
    return {"message": "If the account exists, a reset link has been sent"}


@router.post("/password-reset/confirm")
def confirm_password_reset(
    data: PasswordResetConfirm,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    """Set a new login password and end every session. The vault passphrase is not affected."""
    from services.email_verification import password_reset_pending, reset_password

    pending = password_reset_pending(db, data.token)
    db.rollback()  # do not occupy a pool connection while waiting for Argon2
    if not pending or not reset_password(db, data.token, hash_password(data.password)):
        raise HTTPException(status_code=400, detail="Invalid or expired link")
    clear_auth_cookies(response)
    return {"message": "Password changed. Sign in with the new password."}


@router.post("/login", response_model=LoginResponse)
def login(
    request: Request,
    data: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> LoginResponse:
    """Authenticate user. Refresh token is cookie-only (never in JSON)."""
    email = str(data.email).strip().lower()
    if limits_enabled():
        wait = _login_buckets.hit(f"{client_ip(request)}:{email}", LOGIN_LIMITS)
        if wait:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many sign-in attempts for this account. Try again later.",
                headers={"Retry-After": str(wait)},
            )
    user = db.query(User).filter(User.email == email).first()
    if user is None:
        db.rollback()  # release the read transaction before the expensive hash
        # Constant-time: burn the same Argon2id cost as a real check.
        verify_password(data.password, _DUMMY_HASH)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    user_id, password_hash = user.id, user.password_hash
    db.rollback()  # do not occupy a pool connection while waiting for Argon2
    if not verify_password(data.password, password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    user = db.get(User, user_id)
    if user is None or user.password_hash != password_hash:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if user.email_verified_at is None:
        record_audit(db, None, "owner", user.id, "auth.login_blocked_unverified", {})
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email not verified",
        )

    # Authentication has no domain side effects: vault provisioning happens
    # explicitly at setup (PUT /vault/crypto-material), not here.
    vault = (
        db.query(Vault)
        .filter(Vault.user_id == user.id, Vault.is_primary.is_(True))
        .first()
    )

    from services.sessions import issue

    access_token, refresh_token = issue(db, "owner", user.id, vault.id if vault else None)

    secure = _is_production()
    set_auth_cookies(response, access_token, refresh_token, secure)
    record_audit(db, vault.id if vault else None, "owner", user.id, "auth.login", {})
    db.commit()

    return LoginResponse()


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Logout: revoke the refresh family in the HttpOnly cookie, clear cookies.

    Mass-revoke requires possession of the refresh cookie itself: a stolen
    short-lived access token alone must not be able to nuke all sessions.
    """
    from services.sessions import revoke_cookie

    family = revoke_cookie(
        db, request.cookies.get(get_settings().session_cookie_name_owner_refresh), "owner"
    )
    if family:
        record_audit(db, family.vault_id, "owner", family.principal_id, "auth.logout", {})
    db.commit()
    clear_auth_cookies(response)
    return {"message": "Logged out successfully"}


@router.post("/refresh", response_model=RefreshResponse)
def refresh(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> RefreshResponse:
    """Rotate refresh token from HttpOnly cookie and issue new access token."""
    raw = request.cookies.get(get_settings().session_cookie_name_owner_refresh)
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired refresh token",
        )
    from services.sessions import rotate

    family, (access, new_raw) = rotate(db, raw, "owner")
    record_audit(db, family.vault_id, "owner", family.principal_id, "auth.refresh", {})
    db.commit()
    set_auth_cookies(response, access, new_raw)
    return RefreshResponse()


@router.get("/me", response_model=UserResponse)
def me(user: User = Depends(require_owner)) -> UserResponse:
    """Get current authenticated user info."""
    return UserResponse(
        id=user.id,
        email=user.email,
        created_at=user.created_at.isoformat() if user.created_at else "",
        email_verified=user.email_verified_at is not None,
    )
