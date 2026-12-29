"""Releases need a warning first; blocked vaults, lost email and lost passwords can recover."""

import asyncio
import json
import logging
import re
import sys
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from config import get_settings
from db import SessionLocal
from models import Beneficiary, BusinessEvent, DeliveryJob, HeartbeatConfig, Vault, VaultStatus
from services.heartbeat_checker import check_heartbeat
from services.notifications import DeliveryResult
from services.outbox import claim, deliver_one, enqueue, event, unprotect

Headers = dict[str, str]
NOW = datetime.now(UTC)


def arm(days_since_check_in: float, interval: int = 30, grace: int = 7) -> int:
    with SessionLocal() as db:
        vault_id = db.query(Vault.id).scalar()
        db.add(VaultStatus(vault_id=vault_id, state="active", armed=True))
        db.add(
            HeartbeatConfig(
                vault_id=vault_id,
                interval_days=interval,
                grace_days=grace,
                last_check_in=NOW - timedelta(days=days_since_check_in),
            )
        )
        db.commit()
        return int(vault_id)


def run(**later: float) -> list[str]:
    with SessionLocal() as db:
        return [a.split("_", 2)[2] for a in check_heartbeat(db, now=NOW + timedelta(**later))]


def kinds() -> list[str]:
    with SessionLocal() as db:
        return [str(e.kind) for e in db.query(BusinessEvent).order_by(BusinessEvent.created_at)]


def test_long_overdue_vault_is_warned_a_day_before_release(
    client: TestClient, release_ready: Headers
) -> None:
    arm(400)
    assert run() == ["grace_started", "grace_notify"]
    assert kinds() == ["grace_first"]
    with SessionLocal() as db:
        body = unprotect(db.query(DeliveryJob).first())["body"]
    assert (NOW + timedelta(days=1)).isoformat() in body
    assert run(hours=1) == ["grace_notify"]
    assert kinds() == ["grace_first"]  # no second email in the same hour
    assert run(hours=13) == ["grace_notify"]
    assert run(hours=23) == ["grace_notify"]
    assert kinds() == ["grace_first", "grace_final"]
    assert run(hours=25) == ["triggered"]


def test_family_emails_and_invitation_say_whose_vault_it_is(
    client: TestClient, release_ready: Headers
) -> None:
    arm(400)
    owner = owner_email()

    def newest(kind: str) -> dict[str, str]:
        with SessionLocal() as db:
            job = (
                db.query(DeliveryJob)
                .join(BusinessEvent, DeliveryJob.event_id == BusinessEvent.id)
                .filter(BusinessEvent.kind == kind, DeliveryJob.beneficiary_id.isnot(None))
                .order_by(DeliveryJob.due_at.desc())
                .first()
            )
            return dict(unprotect(job))

    added = client.post(
        "/beneficiaries",
        headers=release_ready,
        json={"name": "Anaya", "email": "anaya@example.com"},
    )
    client.post(f"/beneficiaries/{added.json()['id']}/invite", headers=release_ready)
    invitation = newest("invitation")
    assert owner in invitation["subject"] and f"Ask {owner} directly" in invitation["body"]
    token = re.search(r"/access/invite#token=(\S+)", invitation["body"])
    assert token
    looked_up = client.post("/access/invitation/status", json={"token": token[1]}).json()
    assert looked_up == {"owner_email": owner, "invitation_status": "sent", "is_expired": False}

    run()
    warning = newest("grace_first")
    assert owner in warning["subject"] and "do not need to do anything" in warning["body"]
    assert run(hours=25) == ["triggered"]
    released = newest("released")
    assert owner in released["subject"] and "/access/login" in released["body"]


def test_on_time_checks_keep_the_configured_deadline(
    client: TestClient, release_ready: Headers
) -> None:
    arm(30)
    assert run(minutes=1) == ["grace_started", "grace_notify"]
    assert run(days=3, minutes=2) == ["grace_notify"]
    assert run(days=6, hours=23) == ["grace_notify"]
    assert kinds() == ["grace_first", "grace_second", "grace_final"]
    assert run(days=7, minutes=1) == ["triggered"]


def test_heartbeat_reports_when_an_overdue_vault_releases(
    client: TestClient, release_ready: Headers, monkeypatch: pytest.MonkeyPatch
) -> None:
    arm(32)

    def release_at() -> datetime | None:
        value = client.get("/heartbeat", headers=release_ready).json()["release_at"]
        return datetime.fromisoformat(value) if value else None

    assert release_at() is None
    assert run()[0] == "grace_started"
    assert release_at() == NOW + timedelta(days=5)
    monkeypatch.setattr(get_settings(), "release_hold", True)
    assert release_at() is None
    monkeypatch.undo()
    assert client.post("/heartbeat/checkin", headers=release_ready).status_code == 200
    assert release_at() is None


def test_shorter_schedule_that_already_ran_out_is_refused(
    client: TestClient, release_ready: Headers
) -> None:
    arm(10)
    short = {"interval_days": 5, "grace_days": 2}
    refused = client.put("/heartbeat", headers=release_ready, json=short)
    assert refused.status_code == 409 and "Check in first" in refused.json()["detail"]
    assert client.get("/heartbeat", headers=release_ready).json()["interval_days"] == 30
    # Turning automatic release off is always possible, and so is the same change after a check-in.
    off = client.put("/heartbeat", headers=release_ready, json={**short, "armed": False})
    assert off.status_code == 200
    assert client.post("/heartbeat/checkin", headers=release_ready).status_code == 200
    assert client.put("/heartbeat", headers=release_ready, json=short).status_code == 200


def test_blocked_vault_tells_the_owner_once_and_restarts_with_a_warning(
    client: TestClient, release_ready: Headers
) -> None:
    arm(400)
    assert run()[0] == "grace_started"
    with SessionLocal() as db:
        share_holder(db).invitation_status = "pending"
        db.commit()
    assert run(days=2) == run(days=3) == []
    assert kinds().count("release_blocked") == 1 and "released" not in kinds()
    with SessionLocal() as db:
        assert db.query(VaultStatus).one().state == "active"
        # The missing acceptance arrives after the drill, and must not cancel the drill.
        share_holder(db).invitation_status = "accepted"
        db.commit()
    assert run(days=4) == ["grace_started", "grace_notify"]
    assert run(days=6) == ["triggered"]


def test_blocked_vaults_do_not_keep_others_waiting(
    client: TestClient, release_ready: Headers
) -> None:
    from models import User

    ready = arm(400)
    with SessionLocal() as db:
        db.query(VaultStatus).update({"updated_at": NOW - timedelta(days=1)})
        for index in range(2):
            user = User(email=f"blocked-{index}@example.com", password_hash="x")
            db.add(user)
            db.flush()
            vault = Vault(user_id=user.id, name="Blocked")
            db.add(vault)
            db.flush()
            old = NOW - timedelta(days=500)
            db.add(VaultStatus(vault_id=vault.id, armed=True, updated_at=old))
            db.add(HeartbeatConfig(vault_id=vault.id, last_check_in=old))
        db.commit()
        assert check_heartbeat(db, now=NOW, limit=2) == []
        assert f"vault_{ready}_grace_started" in check_heartbeat(
            db, now=NOW + timedelta(minutes=1), limit=2
        )


def test_passphrase_change_keeps_the_vault_ready(
    client: TestClient, release_ready: Headers
) -> None:
    from tests.test_remediation import material

    changed = client.put("/vault/crypto-material", headers=release_ready, json=material(1))
    assert changed.status_code == 200
    readiness = client.get("/vault/readiness", headers=release_ready).json()
    assert readiness["material_revision"] == 2 and readiness["owner_reported_drill"]
    assert client.post("/heartbeat/checkin", headers=release_ready).status_code == 200


def share_holder(db: Session) -> Any:  # noqa: ANN401 - untyped legacy columns
    return db.query(Beneficiary).filter_by(share_index=1).one()


def stored(db: Session, ident: str) -> Any:  # noqa: ANN401 - untyped legacy columns
    return db.query(DeliveryJob).filter_by(id=ident).one()


def queue(kind: str) -> str:
    with SessionLocal() as db:
        business = event(db, db.query(Vault.id).scalar(), kind, 1)
        job = enqueue(db, business, "owner:1", "o@example.com", "S", "B")
        db.commit()
        return str(job.id)


def attempt(ident: str, age: timedelta) -> str:
    """Deliver a job that was created `age` ago and has already been tried 50 times."""
    with SessionLocal() as db:
        job = stored(db, ident)
        job.created_at, job.due_at, job.attempts = NOW - age, NOW - timedelta(minutes=1), 50
        db.commit()
        claimed = claim(db)
    ((job_id, token),) = claimed
    assert job_id == ident
    asyncio.run(deliver_one(job_id, token, SessionLocal))
    with SessionLocal() as db:
        return str(stored(db, ident).state)


def test_release_notices_survive_a_long_outage_and_can_be_requeued(
    client: TestClient, auth: Headers, monkeypatch: pytest.MonkeyPatch
) -> None:
    from ops import dismiss_dead, requeue_dead

    async def outage(*_: str) -> DeliveryResult:
        return DeliveryResult(False, True, "email_http_503")

    monkeypatch.setattr("services.notifications.deliver_email", outage)
    notice = queue("released")
    assert attempt(notice, timedelta(days=6)) == "RETRY_WAIT"
    assert attempt(notice, timedelta(days=8)) == "DEAD"
    other = queue("beneficiary_invitation")
    assert attempt(other, timedelta(hours=22)) == "RETRY_WAIT"
    assert attempt(other, timedelta(hours=24)) == "DEAD"
    restored = queue("restored")
    with SessionLocal() as db:
        row = stored(db, restored)
        row.state, row.last_error = "DEAD", "restore_reconcile"
        db.commit()
        assert requeue_dead(db) == 2
        db.expire_all()
        assert stored(db, restored).state == "DEAD"  # needs a person to decide
        assert stored(db, notice).state == "READY"
        assert stored(db, notice).attempts == 0
        assert dismiss_dead(db) == 1
        db.expire_all()
        assert stored(db, restored).state == "CANCELLED"


@pytest.fixture
def limits_on(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    import routers.auth as auth_router
    from middleware.rate_limiter import RateBuckets

    monkeypatch.setenv("RATE_LIMIT_TESTING", "1")
    monkeypatch.setattr(auth_router, "_login_buckets", RateBuckets())
    yield


def test_sign_in_limit_is_per_account(client: TestClient, limits_on: None) -> None:
    def sign_in(email: str) -> int:
        body = {"email": email, "password": "WrongPassword123!"}
        return int(client.post("/auth/login", json=body).status_code)

    assert [sign_in("busy@example.com") for _ in range(6)] == [401] * 5 + [429]
    assert sign_in("BUSY@example.com") == 429
    assert sign_in("other@example.com") == 401  # same address, different account


def test_buckets_stay_bounded() -> None:
    from middleware.rate_limiter import RateBuckets

    buckets = RateBuckets(max_keys=3)
    for index in range(10):
        assert buckets.hit(f"key-{index}", (1, 1)) is None
    assert len(buckets._minute) == len(buckets._hour) == 3
    assert buckets.hit("key-9", (1, 1)) == 60


def owner_email() -> str:
    with SessionLocal() as db:
        return str(db.query(Vault).one().owner.email)


def reset_token() -> str:
    with SessionLocal() as db:
        job = (
            db.query(DeliveryJob)
            .join(BusinessEvent, DeliveryJob.event_id == BusinessEvent.id)
            .filter(BusinessEvent.kind == "password_reset", DeliveryJob.payload.isnot(None))
            .one()
        )
        match = re.search(r"/reset-password#token=(\S+)", unprotect(job)["body"])
    assert match
    return match[1]


def test_password_reset_replaces_password_and_ends_sessions(
    client: TestClient, auth: Headers
) -> None:
    client.cookies.clear()
    email, new = owner_email(), "BrandNewPass123!"
    unknown = client.post("/auth/password-reset/request", json={"email": "no@example.com"})
    known = client.post("/auth/password-reset/request", json={"email": email.upper()})
    assert unknown.status_code == known.status_code == 200 and unknown.json() == known.json()
    raw = reset_token()
    client.post("/auth/password-reset/request", json={"email": email})
    assert reset_token() == raw  # one email every five minutes
    as_verification = {"token": raw, "password": "TestPass123!Long"}
    assert client.post("/auth/verify-email", json=as_verification).status_code == 400

    def confirm(token: str, password: str) -> int:
        body = {"token": token, "password": password}
        return int(client.post("/auth/password-reset/confirm", json=body).status_code)

    assert confirm("not-a-real-token", new) == 400
    assert confirm(raw, "short") == 422
    assert client.get("/auth/me", headers=auth).status_code == 200
    assert confirm(raw, new) == 200
    assert confirm(raw, "AnotherPass123!") == 400
    assert client.get("/auth/me", headers=auth).status_code == 401

    def sign_in(password: str) -> int:
        body = {"email": email, "password": password}
        return int(client.post("/auth/login", json=body).status_code)

    assert sign_in("TestPass123!Long") == 401
    assert sign_in(new) == 200
    client.cookies.clear()


def test_password_reset_pauses_permanent_actions_for_72_hours(
    client: TestClient, release_ready: Headers
) -> None:
    from models import AuditEvent, VaultMessage

    vault_id = arm(1)
    with SessionLocal() as db:
        for _ in range(2):
            fields = {"ciphertext": "x", "wrapped_mek": "x", "crypto_metadata": "{}"}
            db.add(VaultMessage(vault_id=vault_id, label="Keep me", **fields))
        db.commit()
    email, new = owner_email(), "BrandNewPass123!"
    client.post("/auth/password-reset/request", json={"email": email})
    body = {"token": reset_token(), "password": new}
    assert client.post("/auth/password-reset/confirm", json=body).status_code == 200
    assert kinds().count("password_reset_done") == 1
    signed_in = client.post("/auth/login", json={"email": email, "password": new})
    assert signed_in.status_code == 200

    def release() -> tuple[int, dict[str, Any]]:
        response = client.post("/vault/trigger", json={"password": new, "confirm": True})
        return int(response.status_code), dict(response.json())

    def others() -> list[int]:
        """Lengthen and shorten the schedule, then delete one message and all of them."""
        message = client.get("/vault/messages").json()[0]["id"]
        confirmed = {"password": new, "confirm": True}
        responses = [
            client.put("/heartbeat", json={"interval_days": 40, "grace_days": 7}),
            client.put("/heartbeat", json={"interval_days": 1, "grace_days": 1}),
            client.delete(f"/vault/messages/{message}"),
            client.request("DELETE", "/vault/messages", json=confirmed),
        ]
        return [int(response.status_code) for response in responses]

    def reset_was(ago: timedelta) -> None:
        with SessionLocal() as db:
            db.query(AuditEvent).filter_by(event_type="auth.password_reset").update(
                {"timestamp": datetime.now(UTC) - ago}
            )
            db.commit()

    status, body = release()
    assert status == 409 and "reset recently" in body["detail"]
    reset_was(timedelta(hours=71, minutes=59))
    assert release()[0] == 409
    assert others() == [200, 409, 409, 409]
    reset_was(timedelta(hours=72, seconds=1))
    assert others() == [200, 200, 204, 204]
    assert release()[0] == 200
    reset_was(timedelta(0))
    assert release()[1]["already"] is True  # repeating a finished release stays safe
    client.cookies.clear()


def test_password_reset_pauses_replacing_keys_messages_shares_and_people(
    client: TestClient, release_ready: Headers
) -> None:
    from models import AuditEvent, Beneficiary, RecoveryCeremony, Vault, VaultMessage
    from tests.test_private_messages import (
        encoded,
        setup_code,
        setup_letter,
        setup_owner_key,
        setup_recipient,
    )

    revision = setup_owner_key(client, release_ready)
    recipient_id = setup_recipient(client, release_ready)
    setup_code(client, release_ready, recipient_id, revision)
    letter_id = setup_letter(client, release_ready, recipient_id, revision)
    envelope = {
        "ciphertext": encoded(30),
        "wrapped_mek": encoded(40),
        "crypto_metadata": {"iv": encoded(12)},
    }
    shared = {"material_revision": revision, "label": "Keep me", **envelope}
    created = client.post("/vault/messages", headers=release_ready, json=shared)
    assert created.status_code == 201, created.text
    shared_url = f"/vault/messages/{created.json()['id']}"

    def new_set(generation: str) -> dict[str, Any]:
        return {
            "recovery_threshold": 1,
            "recovery_total": 1,
            "recovery_generation": generation * 32,
            "expected_revision": revision,
        }

    # A draft made before the reset must not be a way around it.
    draft = client.post("/vault/recovery-ceremony", headers=release_ready, json=new_set("a"))
    assert draft.status_code == 200, draft.text
    finalize_url = f"/vault/recovery-ceremony/{draft.json()['ceremony_id']}/finalize"

    email, new = owner_email(), "BrandNewPass123!"
    client.post("/auth/password-reset/request", json={"email": email})
    body = {"token": reset_token(), "password": new}
    assert client.post("/auth/password-reset/confirm", json=body).status_code == 200
    assert client.post("/auth/login", json={"email": email, "password": new}).status_code == 200

    owner_material = {
        "wrapped_owner_key": encoded(60),
        "owner_key_crypto_version": 2,
        "owner_key_kdf_algorithm": "PBKDF2-SHA256",
        "owner_key_kdf_salt": encoded(16),
        "owner_key_kdf_parameters": {"iterations": 600000},
    }
    vault_material = {
        "wrapped_vmk": encoded(40),
        "vmk_kdf_salt": encoded(16),
        "vmk_kdf_parameters": {"iterations": 600000},
    }
    private_letter = {
        "material_revision": revision,
        "recipient_id": recipient_id,
        "private_message_id": "a" * 32,
        "content_version": 2,
        "code_revision": 1,
        "crypto_version": 2,
        **envelope,
        "wrapped_mek": encoded(60),
    }
    private_code = {
        "material_revision": revision,
        "expected_code_revision": 1,
        "wrapped_private_code": encoded(64),
        "private_code_check": encoded(28),
        "rewrapped_meks": {str(letter_id): {"content_version": 1, "wrapped_mek": encoded(60)}},
    }
    with SessionLocal() as db:
        person = db.query(Beneficiary).filter(Beneficiary.share_index.isnot(None)).first()
        assert person and person.share_index != 3
        person_url, person_email = f"/beneficiaries/{person.id}", person.email
    replacements: list[tuple[str, str, dict[str, Any]]] = [
        ("PUT", shared_url, {"material_revision": revision, **envelope}),
        (
            "PUT",
            "/vault/crypto-material",
            {"expected_revision": revision, **vault_material, **owner_material},
        ),
        ("PUT", "/vault/owner-key", {"expected_revision": revision, **owner_material}),
        ("PUT", f"/vault/private-messages/{letter_id}", private_letter),
        ("PUT", f"/vault/private-codes/{recipient_id}", private_code),
        ("POST", "/vault/recovery-ceremony", new_set("b")),
        ("POST", finalize_url, {"stored_indexes": [1]}),
        ("PUT", person_url, {"email": "attacker@example.com"}),
        ("PUT", person_url, {"share_index": None}),
        ("POST", f"{person_url}/assign-share", {"share_index": 3}),
        ("DELETE", person_url, {}),
    ]

    def stored() -> list[tuple[Any, ...]]:
        with SessionLocal() as db:
            return [
                tuple(row)
                for model in (Vault, VaultMessage, Beneficiary, RecoveryCeremony)
                for row in db.query(*model.__table__.columns).order_by(model.id)
            ]

    before = stored()
    for method, url, payload in replacements:
        response = client.request(method, url, json=payload)
        assert response.status_code == 409, (url, response.text)
        assert "reset recently" in response.json()["detail"], url
    # This route refuses every change at any time, so it needs no waiting period.
    policy = {"recovery_threshold": 1, "recovery_total": 1}
    assert client.put("/vault/recovery-policy", json=policy).status_code == 409
    assert stored() == before
    assert client.put(shared_url, json={"label": "Renamed"}).status_code == 200
    # The People form always sends the email, so an unchanged one must not count as a change.
    renamed = {"name": "Renamed", "email": person_email.upper()}
    assert client.put(person_url, json=renamed).status_code == 200

    with SessionLocal() as db:
        db.query(AuditEvent).filter_by(event_type="auth.password_reset").update(
            {"timestamp": datetime.now(UTC) - timedelta(hours=72, seconds=1)}
        )
        db.commit()
    for method, url, payload in replacements:
        assert "reset recently" not in client.request(method, url, json=payload).text, url
    client.cookies.clear()


def test_expired_reset_link_is_refused(client: TestClient, auth: Headers) -> None:
    from models import EmailVerificationToken

    client.post("/auth/password-reset/request", json={"email": owner_email()})
    raw = reset_token()
    with SessionLocal() as db:
        db.query(EmailVerificationToken).update({"expires_at": NOW - timedelta(seconds=1)})
        db.commit()
    body = {"token": raw, "password": "BrandNewPass123!"}
    assert client.post("/auth/password-reset/confirm", json=body).status_code == 400


def test_unverified_account_uses_the_latest_password_and_gets_no_reset(client: TestClient) -> None:
    from models import EmailVerificationToken, User
    from services.email_verification import issue_verification

    email = "twice@example.com"
    for password in ("FirstPassword123!", "SecondPassword123!"):
        body = {"email": email, "password": password, "invite_code": "test-invite-code-123"}
        assert client.post("/auth/register", json=body).status_code == 201
    client.post("/auth/password-reset/request", json={"email": email})
    assert "password_reset" not in kinds()
    with SessionLocal() as db:
        raw = asyncio.run(issue_verification(db, db.query(User).one()))
        db.commit()
        assert db.query(EmailVerificationToken).count() == 1
    newest = {"token": raw, "password": "SecondPassword123!"}
    assert client.post("/auth/verify-email", json=newest).status_code == 200
    first = {"email": email, "password": "FirstPassword123!"}
    second = {"email": email, "password": "SecondPassword123!"}
    assert client.post("/auth/login", json=first).status_code == 401
    assert client.post("/auth/login", json=second).status_code == 200
    client.cookies.clear()


def test_owner_cannot_activate_an_account_with_a_strangers_password(client: TestClient) -> None:
    from models import EmailVerificationToken, User
    from services.email_verification import consume_verification

    email, mine, theirs = "owner@example.com", "OwnerPassword123!", "StrangerPassword1!"

    def register(password: str) -> None:
        body = {"email": email, "password": password, "invite_code": "test-invite-code-123"}
        assert client.post("/auth/register", json=body).status_code == 201

    def newest_link() -> str:
        with SessionLocal() as db:
            job = (
                db.query(DeliveryJob)
                .join(BusinessEvent, DeliveryJob.event_id == BusinessEvent.id)
                .filter(BusinessEvent.kind == "verification", DeliveryJob.payload.isnot(None))
                .one()
            )
            match = re.search(r"/verify-email#token=(\S+)", unprotect(job)["body"])
        assert match
        return match[1]

    def verify(raw: str, password: str) -> int:
        body = {"token": raw, "password": password}
        return int(client.post("/auth/verify-email", json=body).status_code)

    def cooldown_over() -> None:
        with SessionLocal() as db:
            old = datetime.now(UTC) - timedelta(minutes=6)
            db.query(EmailVerificationToken).update({"created_at": old})
            db.commit()

    register(mine)
    original = newest_link()
    register(theirs)  # within five minutes, so no new email is sent
    assert client.post("/auth/verify-email", json={"token": original}).status_code == 422
    assert verify(original, mine) == 403
    cooldown_over()
    client.post("/auth/resend-verification", json={"email": email})
    resent = newest_link()
    assert resent != original and verify(original, theirs) == 400
    assert verify(resent, mine) == 403

    # A registration that lands between the password check and the activation wins nothing.
    with SessionLocal() as db:
        assert consume_verification(db, resent, "the hash that was checked") is None
        assert db.query(User).one().email_verified_at is None

    register(mine)
    assert verify(newest_link(), mine) == 200
    stranger = {"email": email, "password": theirs}
    assert client.post("/auth/login", json=stranger).status_code == 401
    assert client.post("/auth/login", json={**stranger, "password": mine}).status_code == 200
    client.cookies.clear()


def test_json_log_names_the_error_without_its_text() -> None:
    from logging_config import JSONFormatter

    try:
        int("private value")
    except ValueError:
        record = logging.LogRecord("x", 40, "", 0, "It failed", (), sys.exc_info())
    line = JSONFormatter().format(record)
    assert json.loads(line)["error_type"] == "ValueError"
    assert "test_release_safety.py:" in json.loads(line)["error_at"][0]
    assert "private value" not in line
