"""One transactional authority for release and its complete delivery intent."""

from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from config import get_settings
from models import (
    AuditEvent,
    Beneficiary,
    BusinessEvent,
    HeartbeatConfig,
    ReleaseRecipient,
    User,
    Vault,
    VaultStatus,
)
from services.audit import record_audit
from services.outbox import cancel_warnings, enqueue, event, utc
from services.recovery_readiness import release_ready, require_release_ready

# shortcut: counts from when the warning is queued, not delivered; use provider delivery
# events if an email outage longer than this must also postpone a release.
WARNING_NOTICE = timedelta(days=1)

# Someone who controls the owner's mailbox can reset the login password. This gives the owner
# time to notice before that password can release the vault or delete messages for good.
RESET_RELEASE_WAIT = timedelta(hours=72)


def lock_status(db, vault_id):
    row = (
        db.query(VaultStatus)
        .filter_by(vault_id=vault_id)
        .populate_existing()
        .with_for_update()
        .first()
    )
    if row is None:
        try:
            with db.begin_nested():
                row = VaultStatus(
                    vault_id=vault_id, state="active", version=1, armed=False, episode=0
                )
                db.add(row)
                db.flush()
        except IntegrityError:
            row = (
                db.query(VaultStatus)
                .filter_by(vault_id=vault_id)
                .populate_existing()
                .with_for_update()
                .one()
            )
    changed = (
        db.query(VaultStatus)
        .filter_by(id=row.id)
        .update({"version": VaultStatus.version + 1}, synchronize_session=False)
    )
    if not changed:
        raise HTTPException(409, "Vault changed; retry the operation")
    db.refresh(row)
    return row


def refuse_after_password_reset(db: Session, owner_id: int, now: datetime, action: str) -> None:
    reset = (
        db.query(AuditEvent.timestamp)
        .filter_by(actor_type="owner", actor_id=owner_id, event_type="auth.password_reset")
        .order_by(AuditEvent.id.desc())
        .limit(1)
        .scalar()
    )
    if reset and now < utc(reset) + RESET_RELEASE_WAIT:
        until = utc(reset) + RESET_RELEASE_WAIT
        raise HTTPException(
            409,
            f"Your login password was reset recently. For your safety, you can {action} "
            f"from {until:%d %B %Y, %H:%M} UTC.",
        )


def release_locked(db, vs, reason, now, actor_type="system", actor_id=0):
    if vs.state == "triggered":
        return vs, True
    if get_settings().release_hold:
        raise HTTPException(409, "Release is held for reconciliation")
    if reason == "manual":
        refuse_after_password_reset(db, actor_id, now, "release the vault yourself")
    require_release_ready(db, vs.vault_id)
    vs.state, vs.triggered_at, vs.trigger_reason, vs.updated_at = "triggered", now, reason, now
    cancel_warnings(db, vs.vault_id)
    business = event(db, vs.vault_id, "released", vs.version)
    vault = db.get(Vault, vs.vault_id)
    owner_email = vault.owner.email
    # Snapshot all listed people, including those who have not accepted. The
    # roster and every notice are committed with the irreversible transition.
    for ben in db.query(Beneficiary).filter_by(vault_id=vs.vault_id).order_by(Beneficiary.id):
        db.add(
            ReleaseRecipient(
                vault_id=vs.vault_id,
                beneficiary_id=ben.id,
                recipient_instance_id=ben.recipient_instance_id,
                email=ben.email,
                contact_revision=ben.contact_revision,
            )
        )
        enqueue(
            db,
            business,
            f"beneficiary:{ben.id}",
            ben.email,
            f"LegacyLock — The vault of {owner_email} is open to you",
            f"{owner_email} chose you to receive the messages in their LegacyLock vault, and it "
            "has now been released. Either they released it themselves or they stopped checking "
            "in. LegacyLock does not know why.\n\n"
            f"1. Go to {get_settings().frontend_origin()}/access/login and ask for a sign-in "
            "link with this email address.\n"
            f"2. To read shared messages, gather {vault.recovery_threshold} recovery shares. "
            "To read a letter addressed only to you, use the private code the owner gave you.\n\n"
            "LegacyLock does not store shares and never asks for a share or code by email.",
            beneficiary=ben,
        )
    record_audit(
        db,
        vs.vault_id,
        actor_type,
        actor_id,
        "vault.trigger",
        {"reason": reason, "revision": vs.version},
    )
    return vs, False


def trigger_vault(db, vault_id, reason, now=None, actor_type="system", actor_id=0):
    now = now or datetime.now(UTC)
    vs = lock_status(db, vault_id)
    if reason == "inactivity":
        cfg = db.query(HeartbeatConfig).filter_by(vault_id=vault_id).populate_existing().first()
        if not cfg or not cfg.last_check_in or not vs.armed or vs.state != "grace":
            return vs, True
        if now < release_deadline(db, vs, cfg, now):
            return vs, True
    return release_locked(db, vs, reason, now, actor_type, actor_id)


def move_to_grace(db, vault_id, now=None):
    now = now or datetime.now(UTC)
    vs = lock_status(db, vault_id)
    cfg = db.query(HeartbeatConfig).filter_by(vault_id=vault_id).populate_existing().first()
    if vs.state != "active" or not vs.armed or not cfg or not cfg.last_check_in:
        return vs, True
    vault = db.get(Vault, vault_id)
    if vault is None or not release_ready(db, vault):
        return vs, True
    deadline = utc(cfg.last_check_in) + timedelta(days=cfg.interval_days)
    if now < deadline:
        return vs, True
    vs.state, vs.grace_started_at, vs.updated_at = "grace", deadline, now
    vs.episode += 1
    record_audit(db, vault_id, "system", 0, "heartbeat.grace", {"episode": vs.episode})
    return vs, False


def first_warning_at(db: Session, vs: VaultStatus) -> datetime | None:
    sent = (
        db.query(BusinessEvent.created_at)
        .filter_by(vault_id=vs.vault_id, kind="grace_first", revision=vs.episode)
        .scalar()
    )
    return utc(sent) if sent else None


def release_deadline(db: Session, vs: VaultStatus, cfg: HeartbeatConfig, now: datetime) -> datetime:
    """End of grace, but never less than WARNING_NOTICE after this episode's first warning."""
    end: datetime = utc(cfg.last_check_in) + timedelta(days=int(cfg.interval_days + cfg.grace_days))
    return max(end, (first_warning_at(db, vs) or now) + WARNING_NOTICE)


def stage_blocked_notice(db: Session, vs: VaultStatus, cfg: HeartbeatConfig) -> None:
    """Tell the owner once per missed check-in that an armed vault cannot release."""
    revision = utc(cfg.last_check_in).toordinal()
    if (
        db.query(BusinessEvent.id)
        .filter_by(vault_id=vs.vault_id, kind="release_blocked", revision=revision)
        .first()
    ):
        return
    owner = (
        db.query(User).join(Vault, Vault.user_id == User.id).filter(Vault.id == vs.vault_id).one()
    )
    enqueue(
        db,
        event(db, vs.vault_id, "release_blocked", revision),
        f"owner:{owner.id}",
        owner.email,
        "LegacyLock — Your vault cannot be released",
        "Your check-in is overdue, but automatic release is blocked because the recovery setup "
        "is incomplete. The people you trust will not get access until you fix it. Complete the "
        f"steps at {get_settings().frontend_origin()}/settings/security and then check in.",
    )


def stage_warning(db, vs, cfg, now):
    end = release_deadline(db, vs, cfg, now)
    first = first_warning_at(db, vs)
    if first is None:
        kind = "grace_first"
    elif end - now <= timedelta(days=1) and now - first >= timedelta(hours=12):
        kind = "grace_final"
    elif now - first >= timedelta(days=3):
        kind = "grace_second"
    else:
        return
    if (
        db.query(BusinessEvent.id)
        .filter_by(vault_id=vs.vault_id, kind=kind, revision=vs.episode)
        .first()
    ):
        return
    vault = db.get(Vault, vs.vault_id)
    owner = db.get(User, vault.user_id)
    business = event(db, vs.vault_id, kind, vs.episode)
    business.created_at = now  # release_deadline() compares it with the caller's clock
    text = (
        f"Check-in is overdue. The release deadline is {end.isoformat()}. "
        "The owner can cancel release by checking in before that deadline. "
        "Shares remain where you stored them."
    )
    enqueue(db, business, f"owner:{owner.id}", owner.email, "LegacyLock — Check-in overdue", text)
    for ben in (
        db.query(Beneficiary).filter_by(vault_id=vs.vault_id, invitation_status="accepted").all()
    ):
        enqueue(
            db,
            business,
            f"beneficiary:{ben.id}",
            ben.email,
            f"LegacyLock — {owner.email} missed a check-in",
            f"{owner.email} has not checked in to LegacyLock. You do not need to do anything "
            "here, but you may want to contact them and ask them to check in.\n\n"
            f"If they do not check in before {end:%d %B %Y, %H:%M} UTC, their vault will be "
            "released to their trusted people, and we will email you again. Keep your recovery "
            "share safe until then.",
            beneficiary=ben,
        )
