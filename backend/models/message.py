from datetime import UTC, datetime
from enum import Enum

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


class MessageCategory(str, Enum):
    """Controlled vocabulary for message classification.

    Single source of truth on the backend; the frontend mirrors it in
    lib/client.ts MESSAGE_CATEGORIES (kept in sync by convention — see
    test_message_category_contract).
    """

    FINANCIAL = "financial"
    INSURANCE = "insurance"
    DIGITAL_ASSETS = "digital_assets"
    DIGITAL_IDENTITY = "digital_identity"
    DIGITAL_STORAGE = "digital_storage"
    DEVICES = "devices"
    ONLINE_ACCOUNTS = "online_accounts"
    PROPERTY = "property"
    DEPENDENTS = "dependents"
    BUSINESS = "business"
    PERSONAL = "personal"


class VaultMessage(Base):
    __tablename__ = "vault_message"

    id = Column(Integer, primary_key=True, index=True)
    vault_id = Column(Integer, ForeignKey("vault.id"), nullable=False, index=True)
    label = Column(String(200), nullable=False)
    ciphertext = Column(Text, nullable=False)
    wrapped_mek = Column(Text, nullable=False)
    crypto_version = Column(Integer, nullable=False, default=1)
    crypto_metadata = Column(Text, nullable=False)
    recipient_id = Column(Integer, ForeignKey("beneficiary.id", ondelete="RESTRICT"), nullable=True)
    private_message_id = Column(String(32), nullable=True)
    content_version = Column(Integer, nullable=True)
    code_revision = Column(Integer, nullable=True)
    # Coverage plumbing only (advisor UI deferred): nullable until set.
    category = Column(String(50), nullable=True)
    coverage_tags = Column(Text, nullable=True)  # JSON-encoded list[str]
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

    vault = relationship("Vault", back_populates="messages")

    __table_args__ = (
        UniqueConstraint("vault_id", "private_message_id", name="uq_vault_private_message_id"),
        Index("ix_vault_message_recipient_page", "vault_id", "recipient_id", "id"),
        CheckConstraint(
            "(crypto_version = 1 AND recipient_id IS NULL AND private_message_id IS NULL "
            "AND content_version IS NULL AND code_revision IS NULL) OR "
            "(crypto_version = 2 AND recipient_id IS NOT NULL "
            "AND private_message_id IS NOT NULL AND length(private_message_id) = 32 "
            "AND content_version IS NOT NULL AND content_version >= 1 "
            "AND code_revision IS NOT NULL AND code_revision >= 1 "
            "AND label = 'Private letter' AND category IS NULL AND coverage_tags IS NULL)",
            name="ck_vault_message_private_shape",
        ),
    )
