from datetime import UTC, datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from db import Base


class Vault(Base):
    __tablename__ = "vault"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("user.id"), nullable=False, index=True)
    name = Column(String(200), nullable=False)
    # Exactly one primary vault per user; every MVP lookup means "the primary
    # vault", never "whichever .first() happens to return".
    is_primary = Column(Boolean, nullable=False, default=True)
    wrapped_vmk = Column(Text, nullable=True)
    wrapped_owner_key = Column(Text, nullable=True)
    owner_key_crypto_version = Column(Integer, nullable=True)
    owner_key_kdf_algorithm = Column(String(50), nullable=True)
    owner_key_kdf_salt = Column(Text, nullable=True)
    owner_key_kdf_parameters = Column(Text, nullable=True)
    material_revision = Column(Integer, nullable=False, default=0, server_default="0")
    # Per-vault Shamir recovery policy (k-of-n). Legacy rows default to 2-of-3.
    recovery_threshold = Column(Integer, nullable=False, default=2, server_default="2")
    recovery_total = Column(Integer, nullable=False, default=3, server_default="3")
    # Recovery ceremony binding: 128-bit hex generation id + lifecycle status.
    # Policy metadata without a matching share generation is not authoritative.
    recovery_generation = Column(String(32), nullable=True)
    recovery_status = Column(String(20), nullable=False, default="READY", server_default="READY")
    vmk_crypto_version = Column(Integer, nullable=True)
    vmk_kdf_algorithm = Column(String(50), nullable=True)
    vmk_kdf_salt = Column(Text, nullable=True)
    vmk_kdf_parameters = Column(Text, nullable=True)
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

    owner = relationship("User", back_populates="vaults")
    messages = relationship("VaultMessage", back_populates="vault", cascade="all, delete-orphan")
    beneficiaries = relationship(
        "Beneficiary", back_populates="vault", cascade="all, delete-orphan"
    )
    status = relationship(
        "VaultStatus", back_populates="vault", cascade="all, delete-orphan", uselist=False
    )
    heartbeat_config = relationship(
        "HeartbeatConfig", back_populates="vault", cascade="all, delete-orphan", uselist=False
    )

    __table_args__ = (
        Index(
            "uq_vault_primary_per_user",
            "user_id",
            unique=True,
            sqlite_where=(is_primary == True),  # noqa: E712
            postgresql_where=(is_primary == True),  # noqa: E712
        ),
        CheckConstraint(
            "recovery_threshold >= 1 AND recovery_threshold <= recovery_total "
            "AND recovery_total >= 1 AND recovery_total <= 10",
            name="ck_vault_recovery_range",
        ),
        CheckConstraint(
            "recovery_status IN ('READY','DRAFT','LEGACY','UNINITIALIZED')",
            name="ck_vault_recovery_status",
        ),
        CheckConstraint(
            "(wrapped_owner_key IS NULL AND owner_key_crypto_version IS NULL "
            "AND owner_key_kdf_algorithm IS NULL AND owner_key_kdf_salt IS NULL "
            "AND owner_key_kdf_parameters IS NULL) OR "
            "(wrapped_owner_key IS NOT NULL AND owner_key_crypto_version IS NOT NULL "
            "AND owner_key_crypto_version = 2 AND owner_key_kdf_algorithm IS NOT NULL "
            "AND owner_key_kdf_algorithm = 'PBKDF2-SHA256' "
            "AND owner_key_kdf_salt IS NOT NULL AND owner_key_kdf_parameters IS NOT NULL)",
            name="ck_vault_owner_key_bundle",
        ),
    )
