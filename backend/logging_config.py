import json
import logging
import re
import sys
import traceback
from datetime import UTC, datetime
from typing import Any


class SensitiveDataFilter(logging.Filter):
    """Redact sensitive fields from log records. Defense-in-depth only."""

    SENSITIVE_KEYS = {
        "password",
        "passphrase",
        "vmk",
        "mek",
        "kek",
        "session_secret",
        "jwt",
        "token",
        "cookie",
        "authorization",
        "invitation",
        "database_url",
        "secret",
    }

    def _redact_value(self, value: object) -> object:
        if isinstance(value, str):
            lowered = value.lower()
            for key in self.SENSITIVE_KEYS:
                if key in lowered:
                    return "[REDACTED]"
            # Redact email-like and long base64 blobs, but preserve URLs
            if "@" in value and "." in value and len(value) < 320:
                if not (lowered.startswith("http://") or lowered.startswith("https://")):
                    return "[REDACTED-EMAIL]"
            value = re.sub(r"(/access/invite/)[^/\s?]+", r"\1[REDACTED]", value)
            value = re.sub(r"([?&#](?:token|code|invitation_hash)=)[^&\s]+", r"\1[REDACTED]", value)
            return value
        if isinstance(value, dict):
            return {
                k: ("[REDACTED]" if k.lower() in self.SENSITIVE_KEYS else self._redact_value(v))
                for k, v in value.items()
            }
        if isinstance(value, (list, tuple)):
            return type(value)(self._redact_value(v) for v in value)
        return value

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = re.sub(r"(/access/invite/)[^/\s?]+", r"\1[REDACTED]", record.msg)
            record.msg = re.sub(
                r"([?&#](?:token|code|invitation_hash)=)[^&\s]+", r"\1[REDACTED]", record.msg
            )
            lowered = record.msg.lower()
            for key in self.SENSITIVE_KEYS:
                if key in lowered:
                    record.msg = "[REDACTED]"
                    record.args = ()
                    break
        if record.args:
            try:
                record.args = (
                    tuple(self._redact_value(a) for a in record.args)
                    if isinstance(record.args, tuple)
                    else self._redact_value(record.args)
                )
            except Exception:
                record.args = ()
        return True


class JSONFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        log_data: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        if record.exc_info and record.exc_info[0]:
            # The exception text is left out because it can hold personal data or SQL values.
            log_data["error_type"] = record.exc_info[0].__name__
            log_data["error_at"] = [
                f"{frame.f_code.co_filename}:{line}"
                for frame, line in traceback.walk_tb(record.exc_info[2])
            ][-20:]
        # request correlation id if present
        request_id = getattr(record, "request_id", None)
        if request_id:
            log_data["request_id"] = request_id
        return json.dumps(log_data)


def setup_logging() -> None:
    root = logging.getLogger()
    root.setLevel(logging.INFO)

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JSONFormatter())
    handler.addFilter(SensitiveDataFilter())
    root.addHandler(handler)

    for name in ("uvicorn", "uvicorn.access", "uvicorn.error"):
        for existing in logging.getLogger(name).handlers:
            existing.addFilter(SensitiveDataFilter())
