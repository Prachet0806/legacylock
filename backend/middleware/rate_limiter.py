"""Rate limiting middleware (in-process, per-route buckets).

Single-process scope: each uvicorn worker keeps its own buckets, so limits
multiply by worker count. Sufficient for the MVP single-worker deployment;
a shared store (Redis) is required before scaling horizontally.
"""

import logging
import os
import threading
import time
from collections import defaultdict
from collections.abc import Awaitable, Callable

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from config import get_settings

logger = logging.getLogger("legacylock.rate_limiter")

# Stricter buckets for sensitive routes: (per-minute, per-hour) for each client address.
# Behind a proxy that is not in TRUSTED_PROXIES every visitor has the same address, so routes
# that also limit each account (see LOGIN_LIMITS and the email cooldowns) are wider here.
# NOTE: matching is prefix-based but each entry below names a FULL route
# prefix deliberately — do not collapse these to "/auth" or "/access",
# which would merge unrelated buckets.
_ROUTE_LIMITS: dict[str, tuple[int, int]] = {
    "/auth/login": (30, 300),
    "/auth/register": (3, 20),
    "/auth/verify-email": (10, 100),
    "/auth/resend-verification": (30, 300),
    "/auth/password-reset/request": (30, 300),
    "/auth/password-reset/confirm": (10, 100),
    "/auth/refresh": (30, 600),
    "/access/invite": (10, 100),
    "/access/invitation/accept": (10, 100),
    "/access/login/request": (30, 300),
    "/access/login/redeem": (10, 100),
    "/access/session": (10, 100),
    "/access/status": (30, 300),
    "/access/messages": (30, 300),
    "/beneficiaries": (20, 200),
    "/vault/trigger": (5, 30),
    "/vault/reset-status": (5, 30),
}
_DYNAMIC_ROUTE_PREFIXES = {"/access/invite", "/access/messages", "/beneficiaries"}
# Sign-in attempts for one email address from one client address.
LOGIN_LIMITS = (5, 60)


def limits_enabled() -> bool:
    """Limits are off in the test environment unless RATE_LIMIT_TESTING=1."""
    try:
        return (
            get_settings().environment != "test" or os.environ.get("RATE_LIMIT_TESTING") == "1"
        )
    except Exception as exc:
        logger.warning(
            "Could not read environment for rate-limit test bypass; enforcing limits: %s",
            type(exc).__name__,
        )
        return True


class RateBuckets:
    """In-memory request times per key, with bounded memory."""

    def __init__(self, max_keys: int = 10000) -> None:
        self.max_keys = max_keys
        self._minute: dict[str, list[float]] = defaultdict(list)
        self._hour: dict[str, list[float]] = defaultdict(list)
        self._lock = threading.Lock()  # sync routes run in a thread pool

    def hit(self, key: str, limits: tuple[int, int]) -> int | None:
        """Record a request, or return the seconds to wait when the key is over its limit."""
        now = time.time()
        with self._lock:
            for buckets, window, limit in (
                (self._minute, 60, limits[0]),
                (self._hour, 3600, limits[1]),
            ):
                bucket = buckets[key]
                while bucket and bucket[0] < now - window:
                    bucket.pop(0)
                if len(bucket) >= limit:
                    return window
            for old in list(self._minute)[: max(0, len(self._minute) - self.max_keys)]:
                del self._minute[old]
                self._hour.pop(old, None)
            self._minute[key].append(now)
            self._hour[key].append(now)
        return None


class RateLimiterMiddleware(BaseHTTPMiddleware):
    """Simple in-memory rate limiter with per-route buckets and bounded memory."""

    def __init__(
        self,
        app,
        requests_per_minute: int = 60,
        requests_per_hour: int = 1000,
        max_keys: int = 10000,
    ):
        super().__init__(app)
        self.requests_per_minute = requests_per_minute
        self.requests_per_hour = requests_per_hour
        self.buckets = RateBuckets(max_keys)

    def _get_client_ip(self, request: Request) -> str:
        from services.proxy import client_ip

        return client_ip(request)

    def _limits_for(self, path: str) -> tuple[tuple[int, int], str]:
        """Return (limits, bucket_key_prefix) for a path.

        The bucket key uses the matched route prefix (not just the first path
        segment), so e.g. /access/session and /access/status — which share the
        "access" segment but have different limits — get independent buckets.
        """
        parts = path.strip("/").split("/")
        if (
            len(parts) == 3
            and parts[0] == "beneficiaries"
            and parts[1].isdecimal()
            and parts[2] == "invite"
        ):
            return (10, 100), "/beneficiaries/{id}/invite"
        for prefix, limits in _ROUTE_LIMITS.items():
            if path == prefix or (
                prefix in _DYNAMIC_ROUTE_PREFIXES and path.startswith(prefix + "/")
            ):
                return limits, prefix
        segment = path.split("/")[1] if len(path.split("/")) > 1 else ""
        return (self.requests_per_minute, self.requests_per_hour), f"/{segment}"

    async def dispatch(
        self, request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        if (
            request.url.path in ("/health", "/health/", "/healthz", "/ready", "/readyz")
            or not limits_enabled()
        ):
            return await call_next(request)

        limits, bucket_prefix = self._limits_for(request.url.path)
        wait = self.buckets.hit(f"{self._get_client_ip(request)}:{bucket_prefix}", limits)
        if wait:
            return JSONResponse(
                status_code=429,
                content={"detail": "Rate limit exceeded. Try again later."},
                headers={"Retry-After": str(wait)},
            )
        return await call_next(request)
