"""Local PostgreSQL test-only encrypted dump/restore rehearsal.

Creates a NEW loopback database; refuses existing destinations. Backup key
exists only in this process. This does not qualify managed backups or key escrow.
Set RESTORE_FIXTURE_PASSPHRASE to a known synthetic browser fixture passphrase.
"""

import argparse
import base64
import json
import os
import re
import secrets
import subprocess
import time
from pathlib import Path
from typing import Any, cast

import psycopg
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives.keywrap import InvalidUnwrap, aes_key_unwrap
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from config import get_settings
from db import normalize_database_url
from models import AuthSession, Beneficiary, User, Vault, VaultMessage
from ops import inventory, quarantine_restored_database


def _v2_aad(
    vault_id: int, purpose: str, recipient_id: int = 0, client_id: str = "", version: int = 0
) -> bytes:
    fields = ["legacylock-v2", purpose, str(vault_id)]
    if purpose != "owner key":
        fields.append(str(recipient_id))
    if purpose in ("letter key", "private letter"):
        fields.extend([client_id, str(version)])
    return json.dumps(fields, separators=(",", ":")).encode()


def _v2_open(key: bytes, envelope: str, aad: bytes) -> bytes:
    blob = base64.b64decode(envelope)
    return AESGCM(key).decrypt(blob[:12], blob[12:], aad)


def _restore_private(db: Session, vault: Vault, message: VaultMessage, passphrase: str) -> str:
    v, m = cast(Any, vault), cast(Any, message)
    if not v.wrapped_owner_key:
        raise AssertionError("Private letter without owner key")
    owner_kek = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=base64.b64decode(v.owner_key_kdf_salt),
        iterations=json.loads(v.owner_key_kdf_parameters)["iterations"],
    ).derive(passphrase.encode())
    owner_key = _v2_open(owner_kek, v.wrapped_owner_key, _v2_aad(v.id, "owner key"))
    ben = db.get(Beneficiary, m.recipient_id)
    if not ben or ben.vault_id != vault.id:
        raise AssertionError("Private letter recipient missing")
    b = cast(Any, ben)
    escrow = json.loads(
        _v2_open(owner_key, b.wrapped_private_code, _v2_aad(v.id, "private code", b.id))
    )
    code = base64.b64decode(escrow["code"])
    assert not _v2_open(code, b.private_code_check, _v2_aad(v.id, "code check", b.id))
    mek = _v2_open(
        code,
        m.wrapped_mek,
        _v2_aad(v.id, "letter key", b.id, m.private_message_id, m.content_version),
    )
    plain = AESGCM(mek).decrypt(
        base64.b64decode(json.loads(m.crypto_metadata)["iv"]),
        base64.b64decode(m.ciphertext),
        _v2_aad(v.id, "private letter", b.id, m.private_message_id, m.content_version),
    )
    return str(json.loads(plain)["text"])


def main() -> None:  # noqa: C901 - restore quarantine and verification are one audited sequence
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", required=True)
    client = parser.add_mutually_exclusive_group(required=True)
    client.add_argument("--pg-bin")
    client.add_argument("--pg-image", help="Matching PostgreSQL Docker client image (Linux CI)")
    parser.add_argument("--report", required=True)
    parser.add_argument("--fixture-output", required=True)
    args = parser.parse_args()
    settings = get_settings()
    source = make_url(normalize_database_url(settings.database_url))
    passphrase = os.environ.get("RESTORE_FIXTURE_PASSPHRASE", "")
    if (
        settings.environment != "test"
        or source.host not in ("localhost", "127.0.0.1")
        or not source.drivername.startswith("postgresql")
        or not passphrase
        or not re.fullmatch(r"legacylock_restore_[a-z0-9_]+", args.target)
        or args.target == source.database
    ):
        parser.error(
            "Requires a loopback PostgreSQL test source, new legacylock_restore_* target, "
            "and synthetic fixture passphrase"
        )
    began = time.monotonic()
    source_engine = create_engine(source)
    with Session(source_engine) as db:
        before = inventory(db)
    target = source.set(database=args.target)
    admin = source.set(drivername="postgresql", database="postgres")
    with psycopg.connect(
        admin.render_as_string(hide_password=False), autocommit=True
    ) as connection:
        if connection.execute(
            "SELECT 1 FROM pg_database WHERE datname=%s", (args.target,)
        ).fetchone():
            parser.error("Destination already exists; no database will be overwritten")
        connection.execute(
            psycopg.sql.SQL("CREATE DATABASE {}").format(psycopg.sql.Identifier(args.target))
        )
    # CLI credentials are supplied in env, never argv or captured output.
    child_env = dict(
        os.environ,
        PGHOST=source.host,
        PGPORT=str(source.port or 5432),
        PGUSER=source.username or "",
        PGPASSWORD=source.password or "",
    )

    def command(name: str) -> list[str]:
        if args.pg_image:
            return [
                "docker",
                "run",
                "--rm",
                "--network",
                "host",
                "-i",
                "-e",
                "PGHOST",
                "-e",
                "PGPORT",
                "-e",
                "PGUSER",
                "-e",
                "PGPASSWORD",
                str(args.pg_image),
                name,
            ]
        return [str(Path(args.pg_bin) / name)]

    dump = subprocess.run(
        command("pg_dump") + ["--format=custom", "--dbname", str(source.database)],
        env=child_env,
        capture_output=True,
        check=True,
    ).stdout
    key, nonce = secrets.token_bytes(32), secrets.token_bytes(12)
    protected = AESGCM(key).encrypt(nonce, dump, b"legacylock-isolated-restore-v1")
    del dump
    restored_bytes = AESGCM(key).decrypt(nonce, protected, b"legacylock-isolated-restore-v1")
    subprocess.run(
        command("pg_restore")
        + [
            "--no-owner",
            "--no-privileges",
            "--exit-on-error",
            "--dbname",
            args.target,
        ],
        input=restored_bytes,
        env=child_env,
        capture_output=True,
        check=True,
    )
    del restored_bytes, key
    target_engine = create_engine(target)
    old_epoch = settings.auth_epoch
    settings.release_hold, settings.delivery_enabled, settings.auth_epoch = (
        True,
        False,
        "restore-" + secrets.token_hex(16),
    )
    recovered, private_recovered, selected_owner = 0, 0, None
    with Session(target_engine) as db:
        assert inventory(db)["crypto_snapshot_sha256"] == before["crypto_snapshot_sha256"]
        quarantine_restored_database(db, old_epoch)
        after = inventory(db)
        assert after["crypto_snapshot_sha256"] == before["crypto_snapshot_sha256"]
        assert not db.query(AuthSession).filter_by(revoked=False).count()
        for vault in db.query(Vault).filter(Vault.wrapped_vmk.isnot(None)):
            try:
                parameters = json.loads(str(vault.vmk_kdf_parameters))
                kek = PBKDF2HMAC(
                    algorithm=hashes.SHA256(),
                    length=32,
                    salt=base64.b64decode(vault.vmk_kdf_salt),
                    iterations=parameters["iterations"],
                ).derive(passphrase.encode())
                vmk = aes_key_unwrap(kek, base64.b64decode(vault.wrapped_vmk))
            except (ValueError, TypeError, KeyError, InvalidUnwrap):
                continue
            for message in db.query(VaultMessage).filter_by(vault_id=vault.id):
                if message.crypto_version == 2:
                    if _restore_private(db, vault, message, passphrase).startswith(
                        "The golden plaintext"
                    ):
                        private_recovered += 1
                        owner = db.get(User, vault.user_id)
                        assert owner is not None
                        selected_owner = str(owner.email)
                    continue
                mek = aes_key_unwrap(vmk, base64.b64decode(message.wrapped_mek))
                plain = (
                    AESGCM(mek)
                    .decrypt(
                        base64.b64decode(json.loads(str(message.crypto_metadata))["iv"]),
                        base64.b64decode(message.ciphertext),
                        None,
                    )
                    .decode()
                )
                if plain.startswith("The golden plaintext"):
                    recovered += 1
                    owner = db.get(User, vault.user_id)
                    assert owner is not None
                    selected_owner = str(owner.email)
                del plain, mek
            del vmk, kek
        assert recovered >= 3, "Known browser fixture was not restored and decrypted"
        if settings.private_authoring_enabled:
            assert private_recovered >= 1, (
                "Known private-letter fixture was not restored and decrypted"
            )
    Path(args.fixture_output).write_text(
        json.dumps(
            {
                "owner_email": selected_owner,
                "database": args.target,
                "auth_epoch": settings.auth_epoch,
            }
        ),
        encoding="utf-8",
    )
    report = {
        "source": "isolated browser PostgreSQL database",
        "target": "new loopback PostgreSQL database",
        "schema": "0011_private_message_foundation",
        "encrypted_backup_bytes": len(protected),
        "crypto_snapshot_sha256": after["crypto_snapshot_sha256"],
        "vaults": after["vaults"],
        "messages": after["messages"],
        "known_messages_decrypted": recovered,
        "known_private_letters_decrypted": private_recovered,
        "all_restored_sessions_revoked": True,
        "release_hold": True,
        "delivery_enabled": False,
        "elapsed_seconds": round(time.monotonic() - began, 2),
        "limits": (
            "Synthetic local encrypted in-memory backup; does not establish production RPO/RTO, "
            "durable key escrow or fresh-beneficiary mailbox delivery"
        ),
    }
    Path(args.report).write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
