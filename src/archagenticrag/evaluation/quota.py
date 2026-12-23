"""Pre-HTTP request accounting, zero-retry metering, and conservative pacing for evaluation judging.

Reuses failure classification, daily-quota markers, Retry-After parsing, and ``_calls``
collection from :mod:`archagenticrag.provider_fallback`.

Important: local pacing (minimum send interval or rolling-window input-token budget) does
NOT guarantee provider quota compliance because tokenizers differ, organization quotas are
shared, and limits can change server-side. Enforcement relies on the hard pre-HTTP request
cap and immediate stop on HTTP 429 or quota errors.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import math
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Callable

import httpx

from archagenticrag.provider_fallback import (
    EXHAUSTED,
    _calls,
    classify_exception,
    classify_status,
    is_daily_quota,
    retry_after_seconds,
)

REQUEST_CAP_REACHED = "REQUEST_CAP_REACHED"
SESSION_STOPPED = "SESSION_STOPPED"
ACCOUNTING_INCONSISTENCY = "ACCOUNTING_INCONSISTENCY"
PROVIDER_ERROR = "PROVIDER_ERROR"

PACING_NOTE = (
    "Local pacing does not guarantee provider quota compliance; enforcement relies on the "
    "hard pre-HTTP request cap and immediate stop on HTTP 429/quota errors."
)

# Checked in order: specific buckets (OTPM/ITPM, TPD/RPD) before generic ones (TPM/PER_DAY).
_QUOTA_BUCKETS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("OTPM", ("(otpm)", "output tokens per minute")),
    ("ITPM", ("(itpm)", "input tokens per minute")),
    ("TPD", ("(tpd)", "tokens per day")),
    ("RPD", ("(rpd)", "requests per day")),
    ("TPM", ("(tpm)", "tokens per minute")),
    ("RPM", ("(rpm)", "requests per minute")),
    ("PER_DAY", ("perday", "per day")),
)

_RATE_LIMIT_HEADER_EXACT = frozenset({"retry-after", "retry-after-ms", "x-request-id"})


def _now() -> str:
    return datetime.now(UTC).isoformat()


def classify_quota_bucket(text: str | None) -> str | None:
    """Return the specific provider quota bucket named in ``text``, or None."""
    if not text:
        return None
    lower = text.lower()
    for bucket, markers in _QUOTA_BUCKETS:
        if any(m in lower for m in markers):
            return bucket
    return None


def stop_reason_for_error(
    message: str | None,
    *,
    status_code: int | None = None,
    strict: bool = True,
) -> str | None:
    """Return a stop-reason code if execution must halt immediately, else None."""
    text = message or ""
    lower = text.lower()
    if REQUEST_CAP_REACHED in text:
        return REQUEST_CAP_REACHED
    if EXHAUSTED in text:
        return EXHAUSTED
    if status_code == 429:
        return classify_quota_bucket(text) or "HTTP_429"
    quota_bucket = classify_quota_bucket(text)
    if quota_bucket is not None:
        return quota_bucket
    if strict:
        if "rate_limit_exceeded" in lower or "error code: 429" in lower:
            return "HTTP_429"
        if "session_stopped" in lower:
            return SESSION_STOPPED
        if status_code is not None and status_code >= 400:
            return classify_status(status_code, text).value
    return None


def extract_rate_limit_headers(headers: httpx.Headers) -> dict[str, str]:
    """Capture rate-limit and request-id headers only (never Authorization or cookies)."""
    out: dict[str, str] = {}
    for k, v in headers.items():
        lk = k.lower()
        if lk.startswith("x-ratelimit-") or lk in _RATE_LIMIT_HEADER_EXACT:
            out[lk] = v
    return out


def extract_error_fields(text: str, *, redact: Callable[[str], str] | None = None) -> dict[str, Any]:
    """Extract structured ``error.type``, ``error.code``, and ``error.message`` without losing code/type to truncation."""
    with contextlib.suppress(ValueError, TypeError, AttributeError):
        parsed = json.loads(text)
        err = parsed.get("error") if isinstance(parsed, dict) else None
        if isinstance(err, dict):
            msg = err.get("message")
            if isinstance(msg, str) and redact is not None:
                msg = redact(msg)
            return {
                "error_type_raw": err.get("type"),
                "error_code": err.get("code"),
                "error_message": msg,
            }
    return {}


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def extract_usage(body: bytes) -> dict[str, int | None] | None:
    """Return observed token counts from JSON ``usage``, or None when absent. Never fabricates zeros."""
    with contextlib.suppress(ValueError, TypeError, AttributeError):
        parsed = json.loads(body)
        usage = parsed.get("usage") if isinstance(parsed, dict) else None
        if isinstance(usage, dict):
            inp = usage.get("prompt_tokens")
            out = usage.get("completion_tokens")
            tot = usage.get("total_tokens")
            if any(_is_int(v) for v in (inp, out, tot)):
                return {
                    "input_tokens": inp if _is_int(inp) else None,
                    "output_tokens": out if _is_int(out) else None,
                    "total_tokens": tot if _is_int(tot) else None,
                }
    return None


@dataclass(frozen=True)
class PacingConfig:
    """Optional conservative pacing parameters (NOT a quota compliance guarantee)."""

    min_interval_s: float = 0.0
    itpm_soft_limit: int | None = None
    window_s: float = 60.0
    chars_per_token_estimate: float = 4.0

    def __post_init__(self) -> None:
        if self.min_interval_s < 0 or not math.isfinite(self.min_interval_s):
            raise ValueError("min_interval_s must be a finite non-negative number")
        if self.itpm_soft_limit is not None and self.itpm_soft_limit <= 0:
            raise ValueError("itpm_soft_limit must be positive")
        if self.window_s <= 0 or not math.isfinite(self.window_s):
            raise ValueError("window_s must be a finite positive number")
        if self.chars_per_token_estimate <= 0 or not math.isfinite(self.chars_per_token_estimate):
            raise ValueError("chars_per_token_estimate must be a finite positive number")

    def to_dict(self) -> dict[str, Any]:
        return {
            "min_interval_s": self.min_interval_s,
            "itpm_soft_limit": self.itpm_soft_limit,
            "window_s": self.window_s,
            "chars_per_token_estimate": self.chars_per_token_estimate,
            "note": PACING_NOTE,
        }


@dataclass
class _WindowEntry:
    timestamp: float
    tokens: int
    estimated: bool


@dataclass
class ProviderBucket:
    """Independent HTTP request and token accounting for one (role, provider) pair."""

    role: str
    provider: str
    max_requests: int | None = None
    attempted_http_requests: int = 0
    completed_http_requests: int = 0
    in_flight: int = 0
    succeeded: int = 0
    failed_http: int = 0
    transport_errors: int = 0
    blocked_by_cap: int = 0
    blocked_by_stop: int = 0
    input_tokens: int | None = None
    output_tokens: int | None = None
    total_tokens: int | None = None
    tokens_reported_calls: int = 0
    tokens_missing_calls: int = 0
    last_status_code: int | None = None
    last_rate_limit_headers: dict[str, str] | None = None
    last_error: str | None = None
    last_send_ts: float | None = None
    _pacing_window: deque[_WindowEntry] = field(default_factory=deque, repr=False)

    def __post_init__(self) -> None:
        if self.max_requests is not None and self.max_requests < 0:
            raise ValueError(f"max_requests for {self.role}:{self.provider} must be >= 0, got {self.max_requests}")

    def _prune_window(self, now: float, window_s: float) -> None:
        cutoff = now - window_s
        while self._pacing_window and self._pacing_window[0].timestamp <= cutoff:
            self._pacing_window.popleft()

    def _record_usage(self, usage: dict[str, int | None] | None) -> None:
        if usage is None:
            self.tokens_missing_calls += 1
            return
        self.tokens_reported_calls += 1
        for key in ("input_tokens", "output_tokens", "total_tokens"):
            val = usage.get(key)
            if _is_int(val):
                prev = getattr(self, key)
                setattr(self, key, val if prev is None else prev + val)

    def check_consistency(self) -> list[str]:
        issues: list[str] = []
        counts = (
            self.attempted_http_requests,
            self.completed_http_requests,
            self.in_flight,
            self.succeeded,
            self.failed_http,
            self.transport_errors,
            self.blocked_by_cap,
            self.blocked_by_stop,
        )
        if any(c < 0 for c in counts):
            issues.append(f"{self.role}:{self.provider} has negative counter")
        if self.max_requests is not None and self.attempted_http_requests > self.max_requests:
            issues.append(
                f"{self.role}:{self.provider} attempted {self.attempted_http_requests} > max_requests {self.max_requests}"
            )
        accounted = self.succeeded + self.failed_http + self.transport_errors
        if self.in_flight == 0 and self.completed_http_requests != self.attempted_http_requests:
            issues.append(
                f"{self.role}:{self.provider} completed {self.completed_http_requests} != attempted {self.attempted_http_requests}"
            )
        if self.completed_http_requests != accounted:
            issues.append(
                f"{self.role}:{self.provider} completed {self.completed_http_requests} != outcomes {accounted}"
            )
        return issues

    def snapshot(self) -> dict[str, Any]:
        return {
            "role": self.role,
            "provider": self.provider,
            "max_requests": self.max_requests,
            "attempted_http_requests": self.attempted_http_requests,
            "completed_http_requests": self.completed_http_requests,
            "in_flight": self.in_flight,
            "succeeded": self.succeeded,
            "failed_http": self.failed_http,
            "transport_errors": self.transport_errors,
            "blocked_by_cap": self.blocked_by_cap,
            "blocked_by_stop": self.blocked_by_stop,
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "total_tokens": self.total_tokens,
            "tokens_reported_calls": self.tokens_reported_calls,
            "tokens_missing_calls": self.tokens_missing_calls,
            "last_status_code": self.last_status_code,
            "last_rate_limit_headers": self.last_rate_limit_headers,
            "last_error": self.last_error,
        }


class RequestBudget:
    """Session-wide hard pre-HTTP request cap and stop state across independent provider buckets."""

    def __init__(
        self,
        *,
        strict_stop: bool = True,
        pacing: PacingConfig | None = None,
    ) -> None:
        self.strict_stop = strict_stop
        self.pacing = pacing
        self.buckets: dict[str, ProviderBucket] = {}
        self.stop_reason: str | None = None
        self.stop_detail: str | None = None
        self._locks: dict[str, asyncio.Lock] = {}

    def bucket(self, role: str, provider: str, *, max_requests: int | None = None) -> ProviderBucket:
        existing = self.buckets.get(role)
        if existing is not None:
            if existing.provider != provider:
                raise ValueError(f"bucket role {role!r} already bound to provider {existing.provider!r}, not {provider!r}")
            if max_requests is not None:
                if existing.max_requests is not None and existing.max_requests != max_requests:
                    raise ValueError(
                        f"bucket role {role!r} already has max_requests={existing.max_requests}, not {max_requests}"
                    )
                existing.max_requests = max_requests
            return existing
        b = ProviderBucket(role=role, provider=provider, max_requests=max_requests)
        self.buckets[role] = b
        return b

    def lock_for(self, role: str) -> asyncio.Lock:
        lock = self._locks.get(role)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[role] = lock
        return lock

    def record_stop(self, reason: str, detail: str | None = None) -> None:
        if self.stop_reason is None:
            self.stop_reason = reason
            self.stop_detail = detail[:500] if detail else None

    def verify_consistency(self) -> list[str]:
        issues: list[str] = []
        for b in self.buckets.values():
            issues.extend(b.check_consistency())
        if issues:
            self.record_stop(ACCOUNTING_INCONSISTENCY, "; ".join(issues))
        return issues

    def snapshot(self) -> dict[str, Any]:
        issues = self.verify_consistency()
        return {
            "strict_stop": self.strict_stop,
            "stop_reason": self.stop_reason,
            "stop_detail": self.stop_detail,
            "buckets": {role: b.snapshot() for role, b in sorted(self.buckets.items())},
            "consistency_errors": issues,
            "pacing": self.pacing.to_dict() if self.pacing is not None else None,
            "pacing_note": PACING_NOTE,
        }


class MeteredTransport(httpx.AsyncBaseTransport):
    """Single-attempt async httpx transport enforcing pre-HTTP cap, pacing, header capture, and stop state."""

    def __init__(
        self,
        *,
        bucket: ProviderBucket,
        budget: RequestBudget,
        role: str,
        provider: str,
        model: str,
        api_key: str = "",
        inner: httpx.AsyncBaseTransport | None = None,
        pacing: PacingConfig | None = None,
        clock: Callable[[], float] = time.monotonic,
        async_sleep: Callable[[float], Any] = asyncio.sleep,
    ) -> None:
        self.bucket = bucket
        self.budget = budget
        self.role = role
        self.provider = provider
        self.model = model
        self._inner = inner if inner is not None else httpx.AsyncHTTPTransport()
        self.pacing = pacing
        self._clock = clock
        self._async_sleep = async_sleep
        self._secrets = [api_key] if api_key and len(api_key) >= 6 else []

    def _redact(self, text: str) -> str:
        for secret in self._secrets:
            text = text.replace(secret, "[REDACTED]")
        return text

    @staticmethod
    def _rebuild(original: httpx.Request, response: httpx.Response, body: bytes) -> httpx.Response:
        headers = [
            (k, v)
            for k, v in response.headers.items()
            if k.lower() not in ("content-encoding", "content-length", "transfer-encoding")
        ]
        return httpx.Response(response.status_code, headers=headers, content=body, request=original)

    def _synthetic_block(self, request: httpx.Request, code: str, message: str) -> httpx.Response:
        safe = self._redact(message)
        body = json.dumps({"error": {"message": safe, "type": code.lower(), "code": code}}).encode("utf-8")
        return httpx.Response(429, headers={"content-type": "application/json"}, content=body, request=request)

    def _pacing_wait(self, now: float, est_tokens: int) -> float:
        if self.pacing is None:
            return 0.0
        wait = 0.0
        if self.pacing.min_interval_s > 0 and self.bucket.last_send_ts is not None:
            elapsed = now - self.bucket.last_send_ts
            if elapsed < self.pacing.min_interval_s:
                wait = max(wait, self.pacing.min_interval_s - elapsed)
        if self.pacing.itpm_soft_limit is not None:
            self.bucket._prune_window(now, self.pacing.window_s)
            used = sum(e.tokens for e in self.bucket._pacing_window)
            if used + est_tokens > self.pacing.itpm_soft_limit and self.bucket._pacing_window:
                # Wait until enough oldest entries roll out of the window (local heuristic only).
                excess = used + est_tokens - self.pacing.itpm_soft_limit
                freed = 0
                for entry in self.bucket._pacing_window:
                    freed += entry.tokens
                    if freed >= excess:
                        wait = max(wait, max(0.0, entry.timestamp + self.pacing.window_s - now))
                        break
                else:
                    wait = max(wait, max(0.0, self.bucket._pacing_window[-1].timestamp + self.pacing.window_s - now))
        return wait

    def _append_call_record(self, record: dict[str, Any]) -> None:
        calls = _calls.get()
        if calls is not None:
            calls.append(record)

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        body = await request.aread()
        est_tokens = 1
        if self.pacing is not None and self.pacing.itpm_soft_limit is not None:
            est_tokens = max(1, math.ceil(len(body) / self.pacing.chars_per_token_estimate))

        lock = self.budget.lock_for(self.role)
        # Pre-HTTP gate: check stop state and hard cap before any network send (re-check after pacing wait).
        while True:
            async with lock:
                if self.budget.stop_reason is not None:
                    self.bucket.blocked_by_stop += 1
                    return self._synthetic_block(
                        request,
                        SESSION_STOPPED,
                        f"{SESSION_STOPPED}: {self.budget.stop_reason} ({self.budget.stop_detail or 'stopped'})",
                    )
                if self.bucket.max_requests is not None and self.bucket.attempted_http_requests >= self.bucket.max_requests:
                    self.bucket.blocked_by_cap += 1
                    msg = f"{REQUEST_CAP_REACHED}: {self.role}:{self.provider} reached hard cap {self.bucket.max_requests}"
                    self.budget.record_stop(REQUEST_CAP_REACHED, msg)
                    return self._synthetic_block(request, REQUEST_CAP_REACHED, msg)
                now = self._clock()
                wait = self._pacing_wait(now, est_tokens)
                if wait <= 0:
                    # Atomically reserve slot immediately before sending so failures/interrupts count.
                    self.bucket.attempted_http_requests += 1
                    self.bucket.in_flight += 1
                    self.bucket.last_send_ts = now
                    window_entry: _WindowEntry | None = None
                    if self.pacing is not None and self.pacing.itpm_soft_limit is not None:
                        window_entry = _WindowEntry(timestamp=now, tokens=est_tokens, estimated=True)
                        self.bucket._pacing_window.append(window_entry)
                    break
            await self._async_sleep(wait)

        started = time.perf_counter()
        record: dict[str, Any] = {
            "role": self.role,
            "primary_provider": self.provider,
            "primary_model": self.model,
            "actual_provider": self.provider,
            "actual_model": self.model,
            "fallback_used": False,
            "fallback_reason": None,
            "outcome": None,
            "attempts": [],
            "usage": None,
            "timestamp": _now(),
        }
        attempt: dict[str, Any] = {
            "provider": self.provider,
            "model": self.model,
            "attempt": 1,
            "timestamp": record["timestamp"],
            "latency_s": None,
            "status_code": None,
            "error_type": None,
            "retry_after_s": None,
            "daily_quota": False,
            "sent": True,
            "rate_limit_headers": {},
            "error_type_raw": None,
            "error_code": None,
            "quota_bucket": None,
            "stop_trigger": False,
            "message": None,
        }
        record["attempts"].append(attempt)

        try:
            response = await self._inner.handle_async_request(request)
            resp_body = await response.aread()
        except httpx.HTTPError as exc:
            attempt["latency_s"] = time.perf_counter() - started
            failure = classify_exception(exc)
            redacted = self._redact(f"{type(exc).__name__}: {exc}")[:600]
            attempt["error_type"] = failure.value
            attempt["message"] = redacted
            record["outcome"] = "error"
            record["fallback_reason"] = failure.value
            async with lock:
                self.bucket.in_flight -= 1
                self.bucket.completed_http_requests += 1
                self.bucket.transport_errors += 1
                self.bucket.tokens_missing_calls += 1
                self.bucket.last_error = redacted
                if self.budget.strict_stop:
                    attempt["stop_trigger"] = True
                    self.budget.record_stop(failure.value, redacted)
            self._append_call_record(record)
            raise
        except BaseException as exc:
            attempt["latency_s"] = time.perf_counter() - started
            redacted = self._redact(f"{type(exc).__name__}: {exc}")[:600]
            attempt["error_type"] = "INTERRUPTED" if isinstance(exc, (KeyboardInterrupt, asyncio.CancelledError)) else "UNKNOWN"
            attempt["message"] = redacted
            record["outcome"] = "error"
            async with lock:
                self.bucket.in_flight -= 1
                self.bucket.completed_http_requests += 1
                self.bucket.transport_errors += 1
                self.bucket.tokens_missing_calls += 1
                self.bucket.last_error = redacted
                if self.budget.strict_stop and not isinstance(exc, (KeyboardInterrupt, asyncio.CancelledError)):
                    attempt["stop_trigger"] = True
                    self.budget.record_stop(PROVIDER_ERROR, redacted)
            self._append_call_record(record)
            raise

        attempt["latency_s"] = time.perf_counter() - started
        attempt["status_code"] = response.status_code
        rl_headers = extract_rate_limit_headers(response.headers)
        attempt["rate_limit_headers"] = rl_headers

        if response.status_code < 400:
            usage = extract_usage(resp_body)
            record["outcome"] = "success"
            record["usage"] = usage
            async with lock:
                self.bucket.in_flight -= 1
                self.bucket.completed_http_requests += 1
                self.bucket.succeeded += 1
                self.bucket.last_status_code = response.status_code
                if rl_headers:
                    self.bucket.last_rate_limit_headers = rl_headers
                self.bucket._record_usage(usage)
                if window_entry is not None and usage is not None and _is_int(usage.get("input_tokens")):
                    window_entry.tokens = usage["input_tokens"]  # type: ignore[assignment]
                    window_entry.estimated = False
            self._append_call_record(record)
            return self._rebuild(request, response, resp_body)

        text = self._redact(resp_body.decode("utf-8", "replace"))
        failure = classify_status(response.status_code, text)
        retry_after = retry_after_seconds(response.headers)
        error_fields = extract_error_fields(text, redact=self._redact)
        quota_bucket = classify_quota_bucket(text)
        daily = is_daily_quota(text)
        stop_trigger = stop_reason_for_error(text, status_code=response.status_code, strict=self.budget.strict_stop)
        attempt.update(
            error_type=failure.value,
            retry_after_s=retry_after,
            daily_quota=daily,
            error_type_raw=error_fields.get("error_type_raw"),
            error_code=error_fields.get("error_code"),
            quota_bucket=quota_bucket,
            stop_trigger=stop_trigger is not None,
            message=text[:600],
        )
        record["outcome"] = "error"
        record["fallback_reason"] = failure.value
        async with lock:
            self.bucket.in_flight -= 1
            self.bucket.completed_http_requests += 1
            self.bucket.failed_http += 1
            self.bucket.tokens_missing_calls += 1
            self.bucket.last_status_code = response.status_code
            if rl_headers:
                self.bucket.last_rate_limit_headers = rl_headers
            self.bucket.last_error = (error_fields.get("error_message") or text)[:500]
            if stop_trigger is not None:
                self.budget.record_stop(stop_trigger, error_fields.get("error_message") or text[:500])
        self._append_call_record(record)
        return self._rebuild(request, response, text.encode("utf-8"))

    async def aclose(self) -> None:
        await self._inner.aclose()
