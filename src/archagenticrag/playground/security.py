"""Security controls for the ArchAgenticRAG Playground FastAPI server.

Includes fail-closed production startup validation, constant-time bearer/header token
authentication, CORS origin hardening, request body-size enforcement, error detail
sanitization, and a **process-local** sliding-window rate limiter.

Note on rate limiting:
    ``SlidingWindowRateLimiter`` stores timestamps in process memory with zero extra
    dependencies. It protects a single worker/container process and is **not**
    distributed across multiple Gunicorn/Uvicorn workers or horizontal replicas.
"""

from __future__ import annotations

from collections import deque
import hmac
import json
import logging
import math
import os
import re
import threading
import time
from typing import Any, Callable

from fastapi import HTTPException, Request

from archagenticrag.playground.providers import redact_secrets

_LOGGER = logging.getLogger(__name__)

DEFAULT_CORS_ORIGINS = "http://localhost:3000,http://127.0.0.1:3000"
DEFAULT_MAX_BODY_BYTES = 524_288
MIN_PRODUCTION_TOKEN_LENGTH = 16

_PROD_VALUES = {"production", "prod"}
_TRUTHY_VALUES = {"1", "true", "yes"}

_WIN_PATH_RE = re.compile(r"[A-Za-z]:\\(?:[^\\/:*?\"<>|\r\n\s]+\\)*[^\\/:*?\"<>|\r\n\s]*")
_POSIX_PATH_RE = re.compile(
    r"(?:^|(?<=[\s'\"(]))/(?:app|home|Users|var|etc|tmp|opt|srv|root|usr|mnt|Volumes)(?:/[^\s'\"),:;]+)+"
)
_URL_CREDENTIALS_RE = re.compile(r"(https?://)[^@\s/]+@")


def _raw_env_name() -> str:
    return (
        os.environ.get("PLAYGROUND_ENV")
        or os.environ.get("APP_ENV")
        or os.environ.get("ENVIRONMENT")
        or ""
    ).strip().lower()


def is_production_env() -> bool:
    """Return True when PLAYGROUND_ENV, APP_ENV, or ENVIRONMENT selects production."""
    return _raw_env_name() in _PROD_VALUES


def get_environment_name() -> str:
    """Return normalized environment label without exposing unrelated env vars."""
    if is_production_env():
        return "production"
    raw = _raw_env_name()
    return raw or "development"


def get_configured_api_token() -> str | None:
    """Return the configured PLAYGROUND_API_TOKEN or None when unset/empty."""
    token = os.environ.get("PLAYGROUND_API_TOKEN", "").strip()
    return token or None


def is_auth_required() -> bool:
    """Return True when token authentication must be enforced."""
    return is_production_env() or get_configured_api_token() is not None


def _parse_raw_cors_origins() -> list[str]:
    raw = os.environ.get("SIMULATOR_CORS_ORIGINS", DEFAULT_CORS_ORIGINS)
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def get_cors_origins() -> list[str]:
    """Return configured CORS origins, disallowing wildcard '*' in prod or when auth is on."""
    origins = _parse_raw_cors_origins()
    if "*" in origins and (is_production_env() or is_auth_required()):
        _LOGGER.warning(
            "Wildcard '*' in SIMULATOR_CORS_ORIGINS is disallowed when auth is enabled or in production; removing '*'."
        )
        origins = [o for o in origins if o != "*"]
    return origins


def validate_security_startup() -> None:
    """Fail closed if production security requirements are not satisfied."""
    if is_production_env():
        token = get_configured_api_token()
        if not token or len(token) < MIN_PRODUCTION_TOKEN_LENGTH:
            raise RuntimeError(
                f"PLAYGROUND_API_TOKEN must be set to at least {MIN_PRODUCTION_TOKEN_LENGTH} characters in production."
            )
    if "*" in _parse_raw_cors_origins() and (is_production_env() or is_auth_required()):
        _LOGGER.warning(
            "SIMULATOR_CORS_ORIGINS contains wildcard '*' while authentication or production mode is active."
        )


def extract_request_token(request: Request) -> tuple[str | None, bool]:
    """Extract token from X-Playground-Token or Authorization: Bearer <token>.

    Returns ``(token, header_present)``.
    """
    x_token = request.headers.get("x-playground-token")
    if x_token is not None and x_token.strip():
        return x_token.strip(), True

    auth_header = request.headers.get("authorization")
    if auth_header is not None and auth_header.strip():
        parts = auth_header.strip().split(None, 1)
        if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
            return parts[1].strip(), True
        return None, True

    return None, False


def require_playground_auth(request: Request) -> None:
    """FastAPI dependency enforcing fail-closed startup checks and constant-time token auth."""
    try:
        validate_security_startup()
    except RuntimeError as exc:
        _LOGGER.error("Fail-closed security validation failed: %s", redact_secrets(exc))
        raise HTTPException(
            status_code=503,
            detail="Service misconfigured: authentication required in production.",
        ) from exc

    expected = get_configured_api_token()
    if expected is None:
        return

    provided, header_present = extract_request_token(request)
    if not header_present:
        raise HTTPException(status_code=401, detail="Missing authentication token.")
    if provided is None or not hmac.compare_digest(
        provided.encode("utf-8"), expected.encode("utf-8")
    ):
        raise HTTPException(status_code=403, detail="Invalid authentication token.")


def get_client_ip(request: Request) -> str:
    """Return client IP, honoring X-Forwarded-For only when PLAYGROUND_TRUST_PROXY=1."""
    trust_proxy = os.environ.get("PLAYGROUND_TRUST_PROXY", "").strip().lower() in _TRUTHY_VALUES
    if trust_proxy:
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            first_ip = xff.split(",")[0].strip()
            if first_ip:
                return first_ip
        x_real = request.headers.get("x-real-ip", "").strip()
        if x_real:
            return x_real
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def get_rate_limit_rpm(bucket: str, default_rpm: int) -> int:
    """Return requests-per-minute limit for ``bucket`` respecting PLAYGROUND_RATE_LIMIT_RPM."""
    raw = os.environ.get("PLAYGROUND_RATE_LIMIT_RPM", "").strip()
    if not raw:
        return default_rpm
    try:
        parsed = int(raw)
    except ValueError:
        return default_rpm
    if parsed < 1:
        return default_rpm
    if default_rpm < 30:
        return min(parsed, default_rpm)
    return parsed


class SlidingWindowRateLimiter:
    """Thread-safe, process-local sliding-window rate limiter with zero external dependencies."""

    def __init__(self, window_seconds: float = 60.0, max_keys: int = 1024) -> None:
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self._lock = threading.Lock()
        self._hits: dict[tuple[str, str], deque[float]] = {}

    def allow(self, key: tuple[str, str], limit: int) -> tuple[bool, int]:
        """Check and record one request for ``key``; returns ``(allowed, retry_after_s)``."""
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            dq = self._hits.get(key)
            if dq is None:
                if len(self._hits) >= self.max_keys:
                    self._prune_expired_locked(cutoff)
                dq = deque()
                self._hits[key] = dq
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                retry_after = max(1, math.ceil(self.window_seconds - (now - dq[0])))
                return False, retry_after
            dq.append(now)
            return True, 0

    def _prune_expired_locked(self, cutoff: float) -> None:
        stale = [k for k, dq in self._hits.items() if not dq or dq[-1] <= cutoff]
        for k in stale:
            del self._hits[k]
        if len(self._hits) >= self.max_keys:
            # Evict oldest bucket if still at capacity under high key churn.
            oldest_key = next(iter(self._hits))
            del self._hits[oldest_key]

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


_RATE_LIMITER = SlidingWindowRateLimiter(window_seconds=60.0)


def reset_rate_limiter() -> None:
    """Clear in-memory rate-limit counters (intended for unit tests)."""
    _RATE_LIMITER.reset()


def rate_limit_dependency(bucket: str, default_rpm: int) -> Callable[[Request], None]:
    """Create a FastAPI dependency enforcing per-IP sliding-window rate limits."""

    def _check_rate_limit(request: Request) -> None:
        client_ip = get_client_ip(request)
        limit = get_rate_limit_rpm(bucket, default_rpm)
        allowed, retry_after = _RATE_LIMITER.allow((bucket, client_ip), limit)
        if not allowed:
            raise HTTPException(
                status_code=429,
                detail="Rate limit exceeded. Please retry later.",
                headers={"Retry-After": str(retry_after)},
            )

    return _check_rate_limit


def get_max_body_bytes() -> int:
    """Return configured maximum HTTP request body size in bytes (default 512 KiB)."""
    raw = os.environ.get("PLAYGROUND_MAX_BODY_BYTES", "").strip()
    if not raw:
        return DEFAULT_MAX_BODY_BYTES
    try:
        parsed = int(raw)
        return parsed if parsed >= 1 else DEFAULT_MAX_BODY_BYTES
    except ValueError:
        return DEFAULT_MAX_BODY_BYTES


async def _send_413(send: Any, max_bytes: int) -> None:
    payload = json.dumps(
        {"detail": f"Request body exceeds maximum allowed size ({max_bytes} bytes)."}
    ).encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": 413,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(payload)).encode("ascii")),
            ],
        }
    )
    await send({"type": "http.response.body", "body": payload, "more_body": False})


class BodySizeLimitMiddleware:
    """Pure ASGI middleware capping request body size before JSON parsing."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        method = str(scope.get("method", "GET")).upper()
        headers = {k.lower(): v for k, v in scope.get("headers", [])}
        max_bytes = get_max_body_bytes()

        raw_cl = headers.get(b"content-length")
        if raw_cl is not None:
            try:
                if int(raw_cl.decode("ascii")) > max_bytes:
                    await _send_413(send, max_bytes)
                    return
            except (ValueError, UnicodeDecodeError):
                pass

        if method not in {"POST", "PUT", "PATCH"} and raw_cl is None:
            await self.app(scope, receive, send)
            return

        chunks: list[bytes] = []
        total = 0
        more_body = True
        while more_body:
            message = await receive()
            msg_type = message.get("type")
            if msg_type == "http.disconnect":
                return
            if msg_type != "http.request":
                continue
            chunk = message.get("body", b"")
            total += len(chunk)
            if total > max_bytes:
                await _send_413(send, max_bytes)
                return
            if chunk:
                chunks.append(chunk)
            more_body = bool(message.get("more_body", False))

        full_body = b"".join(chunks)
        replayed = False

        async def _replay_receive() -> dict[str, Any]:
            nonlocal replayed
            if not replayed:
                replayed = True
                return {"type": "http.request", "body": full_body, "more_body": False}
            return await receive()

        await self.app(scope, _replay_receive, send)


def sanitize_error_detail(exc: BaseException | str, max_len: int = 320) -> str:
    """Scrub secrets, URL credentials, tracebacks, and local filesystem paths from error text."""
    s = str(exc or "")
    if "Traceback (most recent call last):" in s:
        lines = [line.strip() for line in s.splitlines() if line.strip()]
        s = lines[-1] if lines else "Request failed."
    s = _URL_CREDENTIALS_RE.sub(r"\1[REDACTED]@", s)
    s = _WIN_PATH_RE.sub("[PATH]", s)
    s = _POSIX_PATH_RE.sub("[PATH]", s)
    return redact_secrets(s, max_len=max_len) or "Request failed."
