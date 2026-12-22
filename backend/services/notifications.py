"""Notification service — email dispatch.

Uses Resend for email.
Falls back to logging when credentials are not configured.
"""

import logging
from dataclasses import dataclass

logger = logging.getLogger("legacylock.notifications")


@dataclass(frozen=True)
class DeliveryResult:
    accepted: bool
    retryable: bool = False
    code: str | None = None
    provider_id: str | None = None
    retry_after: int | None = None


async def deliver_email(to: str, subject: str, body: str, idempotency_key: str) -> DeliveryResult:
    import httpx

    from config import get_settings

    api_key, email_from = _email_config()
    if not api_key:
        if get_settings().environment == "production":
            return DeliveryResult(False, False, "email_not_configured")
        logger.info("Development email suppressed (body and credentials omitted)")
        return DeliveryResult(True, provider_id="development-suppressed")
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {api_key}", "Idempotency-Key": idempotency_key},
                json={"from": email_from, "to": [to], "subject": subject, "text": body},
            )
        if response.status_code in (200, 201, 202):
            try:
                provider_id = response.json().get("id")
            except ValueError:
                provider_id = None
            return DeliveryResult(True, provider_id=provider_id)
        retry = response.status_code in (408, 409, 429) or response.status_code >= 500
        retry_after = response.headers.get("Retry-After", "")
        return DeliveryResult(
            False,
            retry,
            f"email_http_{response.status_code}",
            retry_after=int(retry_after) if retry_after.isdigit() else None,
        )
    except (httpx.TimeoutException, httpx.NetworkError):
        return DeliveryResult(False, True, "email_outcome_uncertain")


# ---------------------------------------------------------------------------
# Email — Resend (config read lazily via _email_config for testability)
# ---------------------------------------------------------------------------


def _email_config() -> tuple[str, str]:
    try:
        from config import get_settings

        settings = get_settings()
        return (settings.resend_api_key or "", settings.notification_email_from)
    except Exception:
        import os as _os

        return (
            _os.environ.get("RESEND_API_KEY", ""),
            _os.environ.get("NOTIFICATION_EMAIL_FROM", "noreply@legacylock.app"),
        )
