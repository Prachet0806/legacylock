"""Recipient lifecycle predicates shared by sign-in, sessions and recovery."""

from sqlalchemy.orm import Session

from models import Beneficiary, ReleaseRecipient

SIGN_IN_STATUSES = ("accepted", "late_claimed")


def can_sign_in(beneficiary: Beneficiary) -> bool:
    return beneficiary.invitation_status in SIGN_IN_STATUSES


def has_roster(db: Session, vault_id: int) -> bool:
    """False for vaults released before rosters existed. A newer release always writes rows."""
    return db.query(ReleaseRecipient.vault_id).filter_by(vault_id=vault_id).first() is not None


def release_entry(db: Session, beneficiary: Beneficiary) -> ReleaseRecipient | None:
    row: ReleaseRecipient | None = db.get(ReleaseRecipient, (beneficiary.vault_id, beneficiary.id))
    return row


def may_use_invitation_after_release(db: Session, beneficiary: Beneficiary) -> bool:
    row = release_entry(db, beneficiary)
    if row is None:
        return not has_roster(db, int(beneficiary.vault_id))
    return bool(row.recipient_instance_id == beneficiary.recipient_instance_id)


def roster_matches(db: Session, beneficiary: Beneficiary) -> bool:
    row = release_entry(db, beneficiary)
    return bool(
        row
        and row.recipient_instance_id == beneficiary.recipient_instance_id
        and row.email == beneficiary.email
        and row.contact_revision == beneficiary.contact_revision
    )
