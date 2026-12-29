import secrets
from datetime import UTC, datetime

from sqlalchemy import (
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from db import Base


class Beneficiary(Base):
    __tablename__ = "beneficiary"

    id = Column(Integer, primary_key=True, index=True)
    vault_id = Column(Integer, ForeignKey("vault.id"), nullable=False, index=True)
    # Unlike SQLite's integer primary key, this identity is never reused by a
    # replacement recipient after deletion. Release snapshots bind to it.
    recipient_instance_id = Column(
        String(32), nullable=False, default=lambda: secrets.token_hex(16)
    )
    name = Column(String(200), nullable=False)
    email = Column(String(320), nullable=False)
    share_index = Column(Integer, nullable=True)
    contact_revision = Column(Integer, nullable=False, default=1, server_default="1")
    wrapped_private_code = Column(Text, nullable=True)
    private_code_check = Column(Text, nullable=True)
    private_code_revision = Column(Integer, nullable=False, default=0, server_default="0")
    # Recipient assertion after a browser-only code check; never proof that
    # the server learned the code. A rotation makes this stale automatically.
    private_code_tested_revision = Column(Integer, nullable=False, default=0, server_default="0")
    ceremony_generation = Column(String(32), nullable=True)
    invitation_hash = Column(Text, nullable=True, unique=True, index=True)
    invitation_status = Column(String(20), nullable=False, default="pending")
    invitation_sent_at = Column(DateTime(timezone=True), nullable=True)
    invitation_accepted_at = Column(DateTime(timezone=True), nullable=True)
    # Beneficiary refresh credential: SHA-256 hash only (raw value lives in
    # an HttpOnly cookie + is rotated on every use). Renews the short-lived
    # access session without depending on a still-valid access JWT.
    refresh_hash = Column(Text, nullable=True, unique=True, index=True)
    refresh_expires_at = Column(DateTime(timezone=True), nullable=True)
    # Server-side session binding: current beneficiary access JWT jti.
    # Rotated on accept/refresh, cleared on revoke/delete — a stolen or
    # pre-revoke token fails closed even within its 30-minute TTL.
    session_jti = Column(String(64), nullable=True, index=True)
    created_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        nullable=False,
    )
    updated_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
        nullable=False,
    )

    vault = relationship("Vault", back_populates="beneficiaries")

    __table_args__ = (
        # The DB is the authority on uniqueness; app-level checks give
        # friendlier 409s but cannot close the check-then-insert race.
        UniqueConstraint("vault_id", "email", name="uq_beneficiary_vault_email"),
        UniqueConstraint("recipient_instance_id", name="uq_beneficiary_instance"),
        Index(
            "uq_beneficiary_vault_share",
            "vault_id",
            "share_index",
            unique=True,
            sqlite_where=(share_index.isnot(None)),
            postgresql_where=(share_index.isnot(None)),
        ),
        CheckConstraint(
            "invitation_status IN ('pending','sent','accepted','expired','late_claimed')",
            name="ck_beneficiary_invite_status",
        ),
        CheckConstraint(
            "(wrapped_private_code IS NULL AND private_code_check IS NULL "
            "AND private_code_revision = 0) OR "
            "(wrapped_private_code IS NOT NULL AND private_code_check IS NOT NULL "
            "AND private_code_revision >= 1)",
            name="ck_beneficiary_private_code",
        ),
        CheckConstraint(
            "private_code_tested_revision >= 0 AND "
            "private_code_tested_revision <= private_code_revision",
            name="ck_beneficiary_private_code_tested",
        ),
        CheckConstraint(
            "share_index IS NULL OR (share_index >= 1 AND share_index <= 255)",
            name="ck_beneficiary_share_range",
        ),
    )
