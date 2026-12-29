"""Owner email verification and password reset — hash-only single-use tokens sent via Resend.

The raw token travels once inside the email link and is never persisted,
logged, or returned by any other endpoint (same pattern as beneficiary
invitation hashes).
"""

import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from config import get_settings
from models import AuthSession, BusinessEvent, DeliveryJob, EmailVerificationToken, User
from services.audit import record_audit
from services.auth import hash_token
from services.trigger_service import RESET_RELEASE_WAIT


def _ttl() -> timedelta:
    try:
        hours = get_settings().email_verification_ttl_hours
    except Exception:
        hours = 24
    return timedelta(hours=max(1, hours))


def verification_link(raw: str) -> str:
    try:
        origin = get_settings().frontend_origin()
    except Exception:
        origin = "http://localhost:3000"
    return f"{origin}/verify-email#token={raw}"


_RESEND_COOLDOWN = timedelta(minutes=5)


class VerificationCooldown(Exception):
    """Raised when a resend arrives inside the per-email cooldown window."""


def _replace_token(
    db: Session, user: User, kind: str, token_hash: str, ttl: timedelta, enforce_cooldown: bool
) -> None:
    """Store a fresh token hash and cancel the user's older links and unsent emails."""
    db.query(User).filter_by(id=user.id).with_for_update().one()

    if enforce_cooldown:
        latest = (
            db.query(EmailVerificationToken)
            .filter(EmailVerificationToken.user_id == user.id)
            .order_by(EmailVerificationToken.created_at.desc())
            .first()
        )
        if latest is not None and latest.consumed_at is None:
            created = latest.created_at
            if created.tzinfo is None:
                created = created.replace(tzinfo=UTC)
            if datetime.now(UTC) - created < _RESEND_COOLDOWN:
                raise VerificationCooldown("Verification email cooldown active")

    obsolete = db.query(BusinessEvent.id).filter_by(kind=kind)
    db.query(DeliveryJob).filter(
        DeliveryJob.event_id.in_(obsolete),
        DeliveryJob.recipient_key == f"owner:{user.id}",
        DeliveryJob.state.in_(["READY", "RETRY_WAIT", "CLAIMED"]),
    ).update(
        {"state": "CANCELLED", "payload": None, "claim_token": None}, synchronize_session=False
    )

    # Single-active: drop stale unconsumed tokens.
    db.query(EmailVerificationToken).filter(
        EmailVerificationToken.user_id == user.id,
        EmailVerificationToken.consumed_at.is_(None),
    ).delete(synchronize_session=False)
    db.add(
        EmailVerificationToken(
            user_id=user.id, token_hash=token_hash, expires_at=datetime.now(UTC) + ttl
        )
    )


def _queue_link(
    db: Session, user: User, kind: str, subject: str, text: str, ttl: timedelta
) -> None:
    from services.outbox import enqueue, event

    db.flush()
    enqueue(
        db,
        event(db, None, kind, int.from_bytes(secrets.token_bytes(3), "big")),
        f"owner:{user.id}",
        user.email,
        subject,
        text,
        expires=datetime.now(UTC) + ttl,
    )


async def issue_verification(db: Session, user: User, enforce_cooldown: bool = False) -> str:
    """Create a fresh single-use token for user, email the link, return raw.

    Prior unconsumed tokens are revoked so only the newest link works.
    With enforce_cooldown=True (public registration and resend endpoints), a re-issue
    inside the 5-minute per-email window raises VerificationCooldown instead
    of sending mail — supplementing IP rate limits against email spam.
    Internal test issuance can bypass the cooldown explicitly.
    This method queues delivery transactionally; a queue failure propagates so
    registration cannot commit a user with no verification path.
    """
    raw = secrets.token_urlsafe(32)
    _replace_token(db, user, "verification", hash_token(raw), _ttl(), enforce_cooldown)
    record_audit(db, None, "owner", user.id, "auth.verification_sent", {})
    _queue_link(
        db,
        user,
        "verification",
        "LegacyLock - Verify your email",
        "Welcome to LegacyLock.\n\n"
        "Verify your email to activate your owner account. You will need the password you "
        "registered with:\n"
        f"{verification_link(raw)}\n\n"
        f"This link expires in {_ttl().total_seconds() / 3600:.0f} hours and is single-use. "
        "If you did not register, ignore this email.",
        _ttl(),
    )
    return raw


def _redeem(db: Session, token_hash: str) -> User | None:
    """Use up a stored token. Returns its user, or None if invalid, expired or already used.

    Atomic single-use: the conditional UPDATE only flips unconsumed rows, so
    concurrent redemptions cannot both succeed. Expiry is checked in Python
    (SQLite stores naive datetimes; comparing against aware `now()` in SQL
    would misbehave) — an expired token is still burned, which preserves the
    single-use promise.
    """
    # Use the same User -> verification-token lock order as reissuance.
    # Looking up the token first is read-only; recheck it after acquiring User.
    candidate = db.query(EmailVerificationToken).filter_by(token_hash=token_hash).first()
    if candidate is None:
        return None
    user = db.query(User).filter_by(id=candidate.user_id).with_for_update().one_or_none()
    if user is None:
        return None
    now = datetime.now(UTC)
    flipped = (
        db.query(EmailVerificationToken)
        .filter(
            EmailVerificationToken.token_hash == token_hash,
            EmailVerificationToken.consumed_at.is_(None),
        )
        .update({EmailVerificationToken.consumed_at: now}, synchronize_session=False)
    )
    db.flush()
    expires = candidate.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    if not flipped or expires <= now:
        return None
    return user


def verification_password_hash(db: Session, raw: str) -> str | None:
    """The current password hash of the account an unused verification link belongs to."""
    found = (
        db.query(User.password_hash)
        .join(EmailVerificationToken, EmailVerificationToken.user_id == User.id)
        .filter(
            EmailVerificationToken.token_hash == hash_token(raw),
            EmailVerificationToken.consumed_at.is_(None),
        )
        .scalar()
    )
    return str(found) if found else None


def consume_verification(db: Session, raw: str, password_hash: str) -> User | None:
    """Redeem a raw verification token. Returns the user on success.

    password_hash is the one the caller just checked. If a registration replaced it since then,
    nothing is activated and the link stays usable.
    """
    user = _redeem(db, hash_token(raw))
    if user is None:
        return None
    if user.password_hash != password_hash:
        db.rollback()
        return None
    now = datetime.now(UTC)
    user.email_verified_at = now
    user.updated_at = now
    record_audit(db, None, "owner", user.id, "auth.verified", {})
    db.commit()
    db.refresh(user)
    return user


RESET_TTL = timedelta(hours=1)


def _reset_hash(raw: str) -> str:
    # Reset links share the verification table. The prefix keeps one from working as the other.
    return hash_token(f"password-reset:{raw}")


def issue_password_reset(db: Session, user: User) -> None:
    """Email a single-use login-password reset link, at most one every five minutes."""
    raw = secrets.token_urlsafe(32)
    _replace_token(db, user, "password_reset", _reset_hash(raw), RESET_TTL, True)
    record_audit(db, None, "owner", int(user.id), "auth.password_reset_sent", {})
    _queue_link(
        db,
        user,
        "password_reset",
        "LegacyLock - Reset your login password",
        "Set a new LegacyLock login password:\n"
        f"{get_settings().frontend_origin()}/reset-password#token={raw}\n\n"
        "This link expires in 1 hour and is single-use. It does not change or recover your "
        "vault passphrase. If you did not ask for this, ignore this email.",
        RESET_TTL,
    )


def password_reset_pending(db: Session, raw: str) -> bool:
    """Cheap read-only check, so that an unknown link never costs a password hash."""
    return (
        db.query(EmailVerificationToken.id)
        .filter_by(token_hash=_reset_hash(raw), consumed_at=None)
        .first()
        is not None
    )


def reset_password(db: Session, raw: str, password_hash: str) -> bool:
    """Set the new login password and sign the owner out everywhere."""
    user = _redeem(db, _reset_hash(raw))
    if user is None:
        db.commit()  # an expired link stays used up
        return False
    db.query(User).filter_by(id=user.id).update({"password_hash": password_hash})
    db.query(AuthSession).filter_by(role="owner", principal_id=user.id).update(
        {"revoked": True}, synchronize_session=False
    )
    # refuse_after_password_reset() reads this audit row, so it must stay in this transaction.
    record_audit(db, None, "owner", int(user.id), "auth.password_reset", {})
    hours = int(RESET_RELEASE_WAIT.total_seconds() // 3600)
    _queue_link(
        db,
        user,
        "password_reset_done",
        "LegacyLock - Your login password was changed",
        "Your LegacyLock login password was reset, and every device was signed out.\n\n"
        f"To protect you, for {hours} hours nobody can release your vault by hand, delete or "
        "replace messages, change your vault keys, private codes or recovery shares, remove your "
        "trusted people or change their email addresses, or shorten your check-in schedule. "
        "The schedule itself still runs as usual.\n\n"
        "If this was not you, secure your email account first, then set a new password at "
        f"{get_settings().frontend_origin()}/reset-password",
        RESET_RELEASE_WAIT,
    )
    db.commit()
    return True
