# mypy: ignore-errors
"""Private-letter ownership, code CAS, and late release claims."""

import asyncio
import base64
import json
import re
import secrets
from types import SimpleNamespace

import pytest
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from fastapi.testclient import TestClient

from config import get_settings
from db import SessionLocal
from models import (
    AuthChallenge,
    Beneficiary,
    BusinessEvent,
    DeliveryAttempt,
    DeliveryJob,
    ReleaseRecipient,
    User,
    Vault,
    VaultMessage,
)
from restore_rehearsal import _restore_private
from services.notifications import DeliveryResult
from services.outbox import claim, deliver_one, unprotect
from tests.conftest import prepare_release_ready_vault


def encoded(length: int) -> str:
    return base64.b64encode(b"x" * length).decode()


def setup_owner_key(client: TestClient, auth: dict[str, str]) -> int:
    material = client.get("/vault/crypto-material", headers=auth).json()
    response = client.put(
        "/vault/owner-key",
        headers=auth,
        json={
            "expected_revision": material["material_revision"],
            "wrapped_owner_key": encoded(60),
            "owner_key_crypto_version": 2,
            "owner_key_kdf_algorithm": "PBKDF2-SHA256",
            "owner_key_kdf_salt": encoded(16),
            "owner_key_kdf_parameters": {"iterations": 600000},
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["material_revision"]


def setup_recipient(
    client: TestClient, auth: dict[str, str], name: str = "Anaya", email: str = "anaya@example.com"
) -> int:
    response = client.post("/beneficiaries", headers=auth, json={"name": name, "email": email})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def setup_code(client: TestClient, auth: dict[str, str], recipient_id: int, revision: int) -> int:
    response = client.put(
        f"/vault/private-codes/{recipient_id}",
        headers=auth,
        json={
            "material_revision": revision,
            "expected_code_revision": 0,
            "wrapped_private_code": encoded(64),
            "private_code_check": encoded(28),
            "rewrapped_meks": {},
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["code_revision"]


def setup_letter(
    client: TestClient,
    auth: dict[str, str],
    recipient_id: int,
    revision: int,
    code_revision: int = 1,
) -> int:
    response = client.post(
        "/vault/private-messages",
        headers=auth,
        json={
            "material_revision": revision,
            "recipient_id": recipient_id,
            "private_message_id": "a" * 32,
            "content_version": 1,
            "code_revision": code_revision,
            "ciphertext": encoded(100),
            "wrapped_mek": encoded(60),
            "crypto_version": 2,
            "crypto_metadata": {"iv": encoded(12)},
        },
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def login_recipient(client: TestClient, email: str, recipient_id: int) -> None:
    client.cookies.clear()
    response = client.post(
        "/access/login/request", json={"email": email, "beneficiary_id": recipient_id}
    )
    assert response.status_code == 200
    with SessionLocal() as db:
        job = (
            db.query(DeliveryJob)
            .filter_by(beneficiary_id=recipient_id)
            .order_by(DeliveryJob.created_at.desc())
            .first()
        )
        body = unprotect(job)["body"]
        match = re.search(r"/access/login#token=(\S+)", body)
        assert match is not None
        token = match.group(1)
    claimed = client.post("/access/login/redeem", json={"token": token})
    assert claimed.status_code == 200, claimed.text


def test_private_letter_shape_cas_and_delete_guard(
    client: TestClient, auth: dict[str, str]
) -> None:
    revision = setup_owner_key(client, auth)
    recipient_id = setup_recipient(client, auth)
    setup_code(client, auth, recipient_id, revision)
    invited = client.post(f"/beneficiaries/{recipient_id}/invite", headers=auth)
    token = invited.json()["invitation_link"].split("token=", 1)[1]
    assert client.post("/access/invitation/accept", json={"token": token}).status_code == 200
    assert client.get("/access/private-code-check").json()["code_revision"] == 1
    assert client.post("/access/private-code-tested", json={"code_revision": 1}).status_code == 200
    assert client.get("/beneficiaries", headers=auth).json()[0]["private_code_tested_revision"] == 1
    assert client.get("/access/messages?kind=private").status_code == 403
    client.cookies.clear()
    message_id = setup_letter(client, auth, recipient_id, revision)
    detail = client.get(f"/vault/messages/{message_id}", headers=auth).json()
    assert detail["label"] == "Private letter" and detail["category"] is None
    assert detail["crypto_metadata"] == {"iv": encoded(12)}
    assert detail["recipient_id"] == recipient_id and detail["content_version"] == 1
    assert client.get("/vault/messages?kind=shared", headers=auth).json() == []
    owner_list = client.get("/vault/messages?kind=private", headers=auth).json()
    assert len(owner_list) == 1 and owner_list[0]["private_message_id"] == "a" * 32
    assert client.delete(f"/beneficiaries/{recipient_id}", headers=auth).status_code == 409
    assert (
        client.put(
            f"/vault/messages/{message_id}", headers=auth, json={"label": "leak"}
        ).status_code
        == 409
    )
    edit = {
        "material_revision": revision,
        "recipient_id": recipient_id,
        "private_message_id": "a" * 32,
        "content_version": 2,
        "code_revision": 1,
        "ciphertext": encoded(90),
        "wrapped_mek": encoded(60),
        "crypto_version": 2,
        "crypto_metadata": {"iv": encoded(12)},
    }
    assert (
        client.put(f"/vault/private-messages/{message_id}", headers=auth, json=edit).status_code
        == 200
    )
    assert (
        client.put(f"/vault/private-messages/{message_id}", headers=auth, json=edit).status_code
        == 409
    )
    rotation = {
        "material_revision": revision,
        "expected_code_revision": 1,
        "wrapped_private_code": encoded(65),
        "private_code_check": encoded(28),
        "rewrapped_meks": {str(message_id): {"content_version": 2, "wrapped_mek": encoded(60)}},
    }
    assert (
        client.put(f"/vault/private-codes/{recipient_id}", headers=auth, json=rotation).status_code
        == 200
    )
    assert (
        client.put(f"/vault/private-codes/{recipient_id}", headers=auth, json=rotation).status_code
        == 409
    )
    assert client.get(f"/vault/messages/{message_id}", headers=auth).json()["code_revision"] == 2
    assert client.get("/beneficiaries", headers=auth).json()[0]["private_code_tested_revision"] == 1
    assert client.delete(f"/vault/messages/{message_id}", headers=auth).status_code == 204
    assert client.delete(f"/beneficiaries/{recipient_id}", headers=auth).status_code == 204


def test_pending_release_recipient_late_claim_and_isolation(
    client: TestClient, auth: dict[str, str]
) -> None:
    revision = setup_owner_key(client, auth)
    recipient_id = setup_recipient(client, auth)
    setup_code(client, auth, recipient_id, revision)
    private_id = setup_letter(client, auth, recipient_id, revision)
    shared = client.post(
        "/vault/messages",
        headers=auth,
        json={
            "material_revision": revision,
            "label": "Confidential shared title",
            "ciphertext": encoded(20),
            "wrapped_mek": encoded(40),
            "crypto_metadata": {"iv": encoded(12)},
        },
    )
    assert shared.status_code == 201
    shared_id = shared.json()["id"]
    prepare_release_ready_vault()
    released = client.post(
        "/vault/trigger", headers=auth, json={"password": "TestPass123!Long", "confirm": True}
    )
    assert released.status_code == 200, released.text
    assert client.delete(f"/vault/messages/{private_id}", headers=auth).status_code == 409
    login_recipient(client, "anaya@example.com", recipient_id)
    assert client.get("/access/private-code-check").json()["recipient_id"] == recipient_id
    assert client.post("/access/session").status_code == 200
    assert client.get("/access/messages?kind=private").json()[0]["id"] == private_id
    shared_rows = client.get("/access/messages?kind=shared").json()
    assert shared_rows[0]["id"] == shared_id and shared_rows[0]["label"] == "Shared message"
    assert client.get(f"/access/messages/{shared_id}").json()["label"] == "Shared message"
    with SessionLocal() as db:
        other = db.query(Beneficiary).filter_by(email="ready-recipient-1@example.com").one().id
    login_recipient(client, "ready-recipient-1@example.com", other)
    assert client.get(f"/access/messages/{private_id}").status_code == 404
    assert client.get("/access/messages?kind=private").json() == []
    with SessionLocal() as db:
        assert db.get(Beneficiary, recipient_id).invitation_status == "late_claimed"
        assert db.get(ReleaseRecipient, (db.get(Beneficiary, recipient_id).vault_id, recipient_id))
        assert db.query(VaultMessage).filter_by(id=private_id).one().recipient_id == recipient_id


def test_post_release_invitation_stays_on_roster_identity(
    client: TestClient, auth: dict[str, str]
) -> None:
    recipient_id = setup_recipient(client, auth)
    invited = client.post(f"/beneficiaries/{recipient_id}/invite", headers=auth)
    old_token = invited.json()["invitation_link"].split("token=", 1)[1]
    prepare_release_ready_vault()
    assert (
        client.post(
            "/vault/trigger", headers=auth, json={"password": "TestPass123!Long", "confirm": True}
        ).status_code
        == 200
    )
    assert client.post("/access/invitation/accept", json={"token": old_token}).status_code == 200
    with SessionLocal() as db:
        assert db.get(Beneficiary, recipient_id).invitation_status == "late_claimed"
    # A separate roster recipient may update their address and receive one new
    # owner-authorized invitation, but a newly added identity cannot join.
    with SessionLocal() as db:
        ready = db.query(Beneficiary).filter_by(email="ready-recipient-1@example.com").one()
        ready.invitation_status = "pending"
        ready_id = ready.id
        db.commit()
    assert (
        client.put(
            f"/beneficiaries/{ready_id}", headers=auth, json={"email": "new-ready@example.com"}
        ).status_code
        == 200
    )
    fresh = client.post(f"/beneficiaries/{ready_id}/invite", headers=auth)
    assert fresh.status_code == 200, fresh.text
    token = fresh.json()["invitation_link"].split("token=", 1)[1]
    assert client.post("/access/invitation/accept", json={"token": token}).status_code == 200
    with SessionLocal() as db:
        assert db.get(Beneficiary, ready_id).invitation_status == "late_claimed"


def test_release_notice_cancels_on_contact_change_and_identity_reuse(
    client: TestClient, auth: dict[str, str]
) -> None:
    recipient_id = setup_recipient(client, auth)
    prepare_release_ready_vault()
    assert (
        client.post(
            "/vault/trigger", headers=auth, json={"password": "TestPass123!Long", "confirm": True}
        ).status_code
        == 200
    )
    with SessionLocal() as db:
        ben = db.get(Beneficiary, recipient_id)
        old_identity, vault_id = ben.recipient_instance_id, ben.vault_id
        notice = (
            db.query(DeliveryJob)
            .join(BusinessEvent)
            .filter(DeliveryJob.beneficiary_id == recipient_id, BusinessEvent.kind == "released")
            .one()
        )
        notice_id = notice.id
        roster = db.get(ReleaseRecipient, (vault_id, recipient_id))
        assert roster.recipient_instance_id == old_identity
    assert (
        client.put(
            f"/beneficiaries/{recipient_id}", headers=auth, json={"email": "new-anaya@example.com"}
        ).status_code
        == 200
    )
    with SessionLocal() as db:
        notice = db.get(DeliveryJob, notice_id)
        assert notice.state == "CANCELLED" and notice.payload is None
        assert db.get(ReleaseRecipient, (vault_id, recipient_id)).email == "anaya@example.com"
    assert client.delete(f"/beneficiaries/{recipient_id}", headers=auth).status_code == 204
    with SessionLocal() as db:
        db.add(
            Beneficiary(
                id=recipient_id,
                vault_id=vault_id,
                name="Impostor",
                email="anaya@example.com",
                invitation_status="pending",
            )
        )
        db.commit()
        replacement = db.get(Beneficiary, recipient_id)
        assert replacement.recipient_instance_id != old_identity
    assert (
        client.post(
            "/access/login/request",
            json={"email": "anaya@example.com", "beneficiary_id": recipient_id},
        ).status_code
        == 200
    )
    with SessionLocal() as db:
        assert (
            db.query(DeliveryJob)
            .join(BusinessEvent)
            .filter(
                DeliveryJob.beneficiary_id == recipient_id,
                BusinessEvent.kind == "beneficiary_login",
            )
            .count()
            == 0
        )


def test_release_notice_attempt_is_not_retracted_mid_send(
    client: TestClient, auth: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    recipient_id = setup_recipient(client, auth)
    prepare_release_ready_vault()
    assert (
        client.post(
            "/vault/trigger", headers=auth, json={"password": "TestPass123!Long", "confirm": True}
        ).status_code
        == 200
    )
    with SessionLocal() as db:
        notice = (
            db.query(DeliveryJob)
            .join(BusinessEvent)
            .filter(DeliveryJob.beneficiary_id == recipient_id, BusinessEvent.kind == "released")
            .one()
        )
        notice_id = notice.id
    sent_to = []

    async def send(to: str, _subject: str, _body: str, _key: str) -> DeliveryResult:
        sent_to.append(to)
        edited = client.put(
            f"/beneficiaries/{recipient_id}",
            headers=auth,
            json={"email": "later-anaya@example.com"},
        )
        assert edited.status_code == 200, edited.text
        return DeliveryResult(True, provider_id="test-provider")

    monkeypatch.setattr("services.notifications.deliver_email", send)
    with SessionLocal() as db:
        claimed = claim(db, limit=20)
    pair = next((job_id, token) for job_id, token in claimed if job_id == notice_id)
    asyncio.run(deliver_one(*pair, SessionLocal))
    assert sent_to == ["anaya@example.com"]
    with SessionLocal() as db:
        assert db.get(DeliveryJob, notice_id).state == "ACCEPTED"
        assert db.query(DeliveryAttempt).filter_by(job_id=notice_id).count() == 1


def test_restore_rehearsal_opens_format_two_synthetic_fixture() -> None:
    """Independent envelope construction exercises restore's private-letter path."""
    vault_id, recipient_id, client_id = 12, 34, "a" * 32
    phrase = "synthetic private restore passphrase"
    salt = secrets.token_bytes(16)
    owner_key, private_code, mek = (secrets.token_bytes(32) for _ in range(3))

    def aad(purpose: str, *parts: str) -> bytes:
        return json.dumps(
            ["legacylock-v2", purpose, str(vault_id), *parts], separators=(",", ":")
        ).encode()

    def seal(key: bytes, content: bytes, associated: bytes) -> str:
        nonce = secrets.token_bytes(12)
        return base64.b64encode(nonce + AESGCM(key).encrypt(nonce, content, associated)).decode()

    owner_kek = PBKDF2HMAC(
        algorithm=hashes.SHA256(), length=32, salt=salt, iterations=600_000
    ).derive(phrase.encode())
    vault = SimpleNamespace(
        id=vault_id,
        wrapped_owner_key=seal(owner_kek, owner_key, aad("owner key")),
        owner_key_kdf_salt=base64.b64encode(salt).decode(),
        owner_key_kdf_parameters=json.dumps({"iterations": 600_000}),
    )
    recipient = SimpleNamespace(
        id=recipient_id,
        vault_id=vault_id,
        wrapped_private_code=seal(
            owner_key,
            json.dumps(
                {"code": base64.b64encode(private_code).decode(), "recipient_name": "Anaya"}
            ).encode(),
            aad("private code", str(recipient_id)),
        ),
        private_code_check=seal(private_code, b"", aad("code check", str(recipient_id))),
    )
    nonce = secrets.token_bytes(12)
    message = SimpleNamespace(
        recipient_id=recipient_id,
        private_message_id=client_id,
        content_version=1,
        wrapped_mek=seal(private_code, mek, aad("letter key", str(recipient_id), client_id, "1")),
        crypto_metadata=json.dumps({"iv": base64.b64encode(nonce).decode()}),
        ciphertext=base64.b64encode(
            AESGCM(mek).encrypt(
                nonce,
                json.dumps({"text": "The golden plaintext for Anaya"}).encode(),
                aad("private letter", str(recipient_id), client_id, "1"),
            )
        ).decode(),
    )
    db = SimpleNamespace(get=lambda _model, _id: recipient)
    assert _restore_private(db, vault, message, phrase) == "The golden plaintext for Anaya"
    message.private_message_id = "b" * 32
    with pytest.raises(InvalidTag):
        _restore_private(db, vault, message, phrase)


def test_authoring_flag_keeps_existing_private_material_readable(
    client: TestClient, auth: dict[str, str]
) -> None:
    revision = setup_owner_key(client, auth)
    recipient_id = setup_recipient(client, auth)
    setup_code(client, auth, recipient_id, revision)
    message_id = setup_letter(client, auth, recipient_id, revision)
    settings = get_settings()
    old = settings.private_authoring_enabled
    settings.private_authoring_enabled = False
    try:
        assert client.get(f"/vault/private-codes/{recipient_id}", headers=auth).status_code == 200
        assert client.get(f"/vault/messages/{message_id}", headers=auth).status_code == 200
        assert (
            client.post(
                "/vault/private-messages",
                headers=auth,
                json={
                    "material_revision": revision,
                    "recipient_id": recipient_id,
                    "private_message_id": "b" * 32,
                    "content_version": 1,
                    "code_revision": 1,
                    "ciphertext": encoded(100),
                    "wrapped_mek": encoded(60),
                    "crypto_version": 2,
                    "crypto_metadata": {"iv": encoded(12)},
                },
            ).status_code
            == 403
        )
        rotation = client.put(
            f"/vault/private-codes/{recipient_id}",
            headers=auth,
            json={
                "material_revision": revision,
                "expected_code_revision": 1,
                "wrapped_private_code": encoded(70),
                "private_code_check": encoded(28),
                "rewrapped_meks": {
                    str(message_id): {"content_version": 1, "wrapped_mek": encoded(60)}
                },
            },
        )
        assert rotation.status_code == 200, rotation.text
    finally:
        settings.private_authoring_enabled = old


OWNER_CONFIRM = {"password": "TestPass123!Long", "confirm": True}


def release(client: TestClient, auth: dict[str, str]) -> None:
    prepare_release_ready_vault()
    response = client.post("/vault/trigger", headers=auth, json=OWNER_CONFIRM)
    assert response.status_code == 200, response.text


def forget_roster() -> None:
    """Make the released vault look like one released before rosters existed."""
    with SessionLocal() as db:
        db.query(ReleaseRecipient).delete()
        db.query(DeliveryJob).update({"recipient_instance_id": None})
        db.commit()


def test_vault_released_before_rosters_keeps_invitations(
    client: TestClient, auth: dict[str, str]
) -> None:
    recipient_id = setup_recipient(client, auth)
    invited = client.post(f"/beneficiaries/{recipient_id}/invite", headers=auth)
    open_token = invited.json()["invitation_link"].split("token=", 1)[1]
    release(client, auth)
    forget_roster()
    # Without a roster, an email address alone is never enough.
    client.post(
        "/access/login/request", json={"email": "anaya@example.com", "beneficiary_id": recipient_id}
    )
    with SessionLocal() as db:
        assert db.query(AuthChallenge).count() == 0
        ready = db.query(Beneficiary).filter_by(email="ready-recipient-1@example.com").one()
        ready_id = ready.id
    accepted = client.post("/access/invitation/accept", json={"token": open_token})
    assert accepted.status_code == 200, accepted.text
    edited = client.put(
        f"/beneficiaries/{ready_id}", headers=auth, json={"email": "corrected@example.com"}
    )
    assert edited.status_code == 200
    fresh = client.post(f"/beneficiaries/{ready_id}/invite", headers=auth)
    assert fresh.status_code == 200, fresh.text
    token = fresh.json()["invitation_link"].split("token=", 1)[1]
    assert client.post("/access/invitation/accept", json={"token": token}).status_code == 200


def test_release_notice_queued_before_rosters_is_still_sent(
    client: TestClient, auth: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    release(client, auth)
    forget_roster()
    sent_to = []

    async def send(to: str, _subject: str, _body: str, _key: str) -> DeliveryResult:
        sent_to.append(to)
        return DeliveryResult(True, provider_id="test-provider")

    monkeypatch.setattr("services.notifications.deliver_email", send)
    with SessionLocal() as db:
        claimed = claim(db, limit=20)
    for pair in claimed:
        asyncio.run(deliver_one(*pair, SessionLocal))
    assert {"ready-recipient-1@example.com", "ready-recipient-2@example.com"} <= set(sent_to)


def test_released_private_letters_survive_a_vault_wipe(
    client: TestClient, auth: dict[str, str]
) -> None:
    revision = setup_owner_key(client, auth)
    recipient_id = setup_recipient(client, auth)
    setup_code(client, auth, recipient_id, revision)
    first = setup_letter(client, auth, recipient_id, revision)
    assert client.get("/beneficiaries", headers=auth).json()[0]["private_message_count"] == 1
    assert (
        client.request("DELETE", "/vault/messages", headers=auth, json=OWNER_CONFIRM).status_code
        == 204
    )
    assert client.get(f"/vault/messages/{first}", headers=auth).status_code == 404
    second = setup_letter(client, auth, recipient_id, revision)
    release(client, auth)
    assert (
        client.request("DELETE", "/vault/messages", headers=auth, json=OWNER_CONFIRM).status_code
        == 409
    )
    assert client.get(f"/vault/messages/{second}", headers=auth).status_code == 200


def test_development_reset_allows_another_release(client: TestClient, auth: dict[str, str]) -> None:
    release(client, auth)
    assert client.post("/vault/reset-status", headers=auth, json=OWNER_CONFIRM).status_code == 200
    again = client.post("/vault/trigger", headers=auth, json=OWNER_CONFIRM)
    assert again.status_code == 200, again.text


def test_unaccepted_entries_do_not_block_an_accepted_sign_in(
    client: TestClient, auth: dict[str, str]
) -> None:
    prepare_release_ready_vault()
    email = "ready-recipient-1@example.com"
    with SessionLocal() as db:
        for index in range(11):
            owner = User(email=f"other-owner-{index}@example.com", password_hash="unused")
            db.add(owner)
            db.flush()
            vault = Vault(user_id=owner.id, name="Other vault")
            db.add(vault)
            db.flush()
            db.add(Beneficiary(vault_id=vault.id, name="Unaccepted", email=email))
        db.commit()
    assert client.post("/access/login/request", json={"email": email}).status_code == 200
    with SessionLocal() as db:
        assert db.query(AuthChallenge).filter_by(purpose="login").count() == 1


@pytest.mark.parametrize(
    "change",
    [
        {"label": "A private title"},
        {"label": None},
        {"category": "personal"},
        {"coverage_tags": []},
        {"wrapped_mek": encoded(40)},
        {"crypto_metadata": {"iv": encoded(12), "title": "leak"}},
        {"crypto_metadata": {"iv": encoded(16)}},
        {"private_message_id": "C" * 32},
        {"crypto_version": 1},
    ],
)
def test_private_letter_rejects_plaintext_and_wrong_shapes(
    client: TestClient, auth: dict[str, str], change: dict[str, object]
) -> None:
    revision = setup_owner_key(client, auth)
    recipient_id = setup_recipient(client, auth)
    setup_code(client, auth, recipient_id, revision)
    message_id = setup_letter(client, auth, recipient_id, revision)
    body = {
        "material_revision": revision,
        "recipient_id": recipient_id,
        "private_message_id": "a" * 32,
        "content_version": 2,
        "code_revision": 1,
        "ciphertext": encoded(100),
        "wrapped_mek": encoded(60),
        "crypto_version": 2,
        "crypto_metadata": {"iv": encoded(12)},
        **change,
    }
    created = client.post("/vault/private-messages", headers=auth, json=body)
    edited = client.put(f"/vault/private-messages/{message_id}", headers=auth, json=body)
    assert (created.status_code, edited.status_code) == (422, 422)


def test_late_sign_in_refuses_an_address_changed_and_changed_back(
    client: TestClient, auth: dict[str, str]
) -> None:
    recipient_id = setup_recipient(client, auth)
    release(client, auth)
    for email in ("other@example.com", "anaya@example.com"):
        assert (
            client.put(
                f"/beneficiaries/{recipient_id}", headers=auth, json={"email": email}
            ).status_code
            == 200
        )
    reply = client.post(
        "/access/login/request", json={"email": "anaya@example.com", "beneficiary_id": recipient_id}
    )
    assert reply.status_code == 200
    with SessionLocal() as db:
        assert db.query(AuthChallenge).count() == 0
