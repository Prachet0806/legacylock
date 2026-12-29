"""Expand storage for recipient-bound private messages and release snapshots.

Revision ID: 0011_private_message_foundation
Revises: 0010_email_only_delivery

This is an additive migration. Existing format-1 messages and released vaults
keep their data and state; historical releases get no invented roster.
"""

import secrets

import sqlalchemy as sa

from alembic import op

revision = "0011_private_message_foundation"
down_revision = "0010_email_only_delivery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("vault") as batch:
        batch.add_column(sa.Column("wrapped_owner_key", sa.Text(), nullable=True))
        batch.add_column(sa.Column("owner_key_crypto_version", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("owner_key_kdf_algorithm", sa.String(50), nullable=True))
        batch.add_column(sa.Column("owner_key_kdf_salt", sa.Text(), nullable=True))
        batch.add_column(sa.Column("owner_key_kdf_parameters", sa.Text(), nullable=True))
        batch.create_check_constraint(
            "ck_vault_owner_key_bundle",
            "(wrapped_owner_key IS NULL AND owner_key_crypto_version IS NULL "
            "AND owner_key_kdf_algorithm IS NULL AND owner_key_kdf_salt IS NULL "
            "AND owner_key_kdf_parameters IS NULL) OR "
            "(wrapped_owner_key IS NOT NULL AND owner_key_crypto_version IS NOT NULL "
            "AND owner_key_crypto_version = 2 AND owner_key_kdf_algorithm IS NOT NULL "
            "AND owner_key_kdf_algorithm = 'PBKDF2-SHA256' "
            "AND owner_key_kdf_salt IS NOT NULL AND owner_key_kdf_parameters IS NOT NULL)",
        )

    op.add_column("beneficiary", sa.Column("recipient_instance_id", sa.String(32)))
    op.add_column("beneficiary", sa.Column("wrapped_private_code", sa.Text()))
    op.add_column("beneficiary", sa.Column("private_code_check", sa.Text()))
    op.add_column(
        "beneficiary",
        sa.Column("private_code_revision", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "beneficiary",
        sa.Column("private_code_tested_revision", sa.Integer(), nullable=False, server_default="0"),
    )
    migration_context = op.get_context()
    if migration_context.as_sql:
        # CI emits a PostgreSQL upgrade script without a live connection.
        # Two independent UUIDs supply randomness before reducing to 128 bits.
        if migration_context.dialect.name == "postgresql":
            op.execute(
                "UPDATE beneficiary SET recipient_instance_id = "
                "md5(gen_random_uuid()::text || gen_random_uuid()::text)"
            )
        elif migration_context.dialect.name == "sqlite":
            op.execute("UPDATE beneficiary SET recipient_instance_id = lower(hex(randomblob(16)))")
        else:
            raise RuntimeError("Private-message backfill needs a supported SQL dialect")
    else:
        connection = op.get_bind()
        seen: set[str] = set()
        for (beneficiary_id,) in connection.execute(sa.text("SELECT id FROM beneficiary")):
            identity = secrets.token_hex(16)
            while identity in seen:
                identity = secrets.token_hex(16)
            seen.add(identity)
            connection.execute(
                sa.text("UPDATE beneficiary SET recipient_instance_id = :identity WHERE id = :id"),
                {"identity": identity, "id": beneficiary_id},
            )
    with op.batch_alter_table("beneficiary") as batch:
        batch.alter_column("recipient_instance_id", existing_type=sa.String(32), nullable=False)
        batch.create_unique_constraint("uq_beneficiary_instance", ["recipient_instance_id"])
        batch.drop_constraint("ck_beneficiary_invite_status", type_="check")
        batch.create_check_constraint(
            "ck_beneficiary_invite_status",
            "invitation_status IN ('pending','sent','accepted','expired','late_claimed')",
        )
        batch.create_check_constraint(
            "ck_beneficiary_private_code",
            "(wrapped_private_code IS NULL AND private_code_check IS NULL "
            "AND private_code_revision = 0) OR "
            "(wrapped_private_code IS NOT NULL AND private_code_check IS NOT NULL "
            "AND private_code_revision >= 1)",
        )
        batch.create_check_constraint(
            "ck_beneficiary_private_code_tested",
            "private_code_tested_revision >= 0 AND "
            "private_code_tested_revision <= private_code_revision",
        )

    with op.batch_alter_table("vault_message") as batch:
        batch.add_column(sa.Column("recipient_id", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("private_message_id", sa.String(32), nullable=True))
        batch.add_column(sa.Column("content_version", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("code_revision", sa.Integer(), nullable=True))
        batch.create_foreign_key(
            "fk_vault_message_recipient",
            "beneficiary",
            ["recipient_id"],
            ["id"],
            ondelete="RESTRICT",
        )
        batch.create_unique_constraint(
            "uq_vault_private_message_id", ["vault_id", "private_message_id"]
        )
        batch.create_check_constraint(
            "ck_vault_message_private_shape",
            "(crypto_version = 1 AND recipient_id IS NULL AND private_message_id IS NULL "
            "AND content_version IS NULL AND code_revision IS NULL) OR "
            "(crypto_version = 2 AND recipient_id IS NOT NULL "
            "AND private_message_id IS NOT NULL AND length(private_message_id) = 32 "
            "AND content_version IS NOT NULL AND content_version >= 1 "
            "AND code_revision IS NOT NULL AND code_revision >= 1 "
            "AND label = 'Private letter' AND category IS NULL AND coverage_tags IS NULL)",
        )
    op.create_index(
        "ix_vault_message_recipient_page", "vault_message", ["vault_id", "recipient_id", "id"]
    )

    op.create_table(
        "release_recipient",
        sa.Column("vault_id", sa.Integer(), sa.ForeignKey("vault.id"), primary_key=True),
        # No beneficiary FK: the immutable snapshot survives a recipient deletion.
        sa.Column("beneficiary_id", sa.Integer(), primary_key=True),
        sa.Column("recipient_instance_id", sa.String(32), nullable=False),
        sa.Column("email", sa.String(320), nullable=False),
        sa.Column("contact_revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "vault_id", "recipient_instance_id", name="uq_release_recipient_identity"
        ),
    )
    op.add_column("delivery_job", sa.Column("recipient_instance_id", sa.String(32)))
    op.add_column("auth_challenge", sa.Column("recipient_instance_id", sa.String(32)))


def downgrade() -> None:
    raise RuntimeError("Private-message identity and release history require a forward repair")
