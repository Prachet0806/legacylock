"""Bounded heartbeat evaluation; network delivery belongs to the outbox worker."""

import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import Interval, String, cast, func
from sqlalchemy.orm import Session

from config import get_settings
from models import HeartbeatConfig, Vault, VaultStatus
from services.audit import record_audit
from services.outbox import utc
from services.recovery_readiness import release_ready
from services.trigger_service import (
    lock_status,
    release_deadline,
    release_locked,
    stage_blocked_notice,
    stage_warning,
)

logger = logging.getLogger("legacylock.checker")


def _check_vault(db: Session, ident: int, now: datetime) -> list[str]:
    vs = lock_status(db, ident)
    cfg = db.query(HeartbeatConfig).filter_by(vault_id=ident).populate_existing().one()
    deadline = utc(cfg.last_check_in) + timedelta(days=int(cfg.interval_days))
    if not vs.armed or vs.state == "triggered" or now < deadline:
        db.rollback()  # changed since the caller's query
        return []
    vs.updated_at = now
    vault = db.query(Vault).filter_by(id=ident).one()
    if not release_ready(db, vault):
        # Leave grace so that a repaired vault starts again with a fresh warning, and commit
        # updated_at so that blocked vaults do not hold the front of the queue.
        vs.state, vs.grace_started_at = "active", None
        stage_blocked_notice(db, vs, cfg)
        db.commit()
        return []
    actions = []
    if vs.state == "active":
        vs.state, vs.grace_started_at = "grace", deadline
        vs.episode += 1
        record_audit(db, ident, "system", 0, "heartbeat.grace", {"episode": vs.episode})
        actions.append(f"vault_{ident}_grace_started")
    if now >= release_deadline(db, vs, cfg, now):
        release_locked(db, vs, "inactivity", now)
        actions.append(f"vault_{ident}_triggered")
    else:
        stage_warning(db, vs, cfg, now)
        actions.append(f"vault_{ident}_grace_notify")
    db.commit()
    return actions


def check_heartbeat(db, now=None, limit=100, vault_id=None):
    now = utc(now) if now else datetime.now(UTC)
    if get_settings().release_hold:
        return []
    query = (
        db.query(VaultStatus.vault_id)
        .join(HeartbeatConfig, HeartbeatConfig.vault_id == VaultStatus.vault_id)
        .filter(
            VaultStatus.armed.is_(True),
            VaultStatus.state.in_(["active", "grace"]),
            HeartbeatConfig.last_check_in.isnot(None),
        )
    )
    if db.bind.dialect.name == "postgresql":
        due = HeartbeatConfig.last_check_in + cast(
            cast(HeartbeatConfig.interval_days, String) + " days", Interval
        )
    else:
        due = func.datetime(
            HeartbeatConfig.last_check_in, func.printf("+%d days", HeartbeatConfig.interval_days)
        )
    query = query.filter(due <= now)
    if vault_id is not None:
        query = query.filter(VaultStatus.vault_id == vault_id)
    ids = query.order_by(VaultStatus.updated_at, VaultStatus.vault_id).limit(min(limit, 1000)).all()
    actions = []
    failed = 0
    for (ident,) in ids:
        try:
            actions += _check_vault(db, ident, now)
        except Exception:
            db.rollback()
            logger.exception("Heartbeat evaluation failed for vault %s", ident)
            failed += 1
            db.query(VaultStatus).filter_by(vault_id=ident).update({"updated_at": now})
            db.commit()
    if failed:
        raise RuntimeError(f"Heartbeat evaluation failed for {failed} vault(s)")
    return actions
