"""Opt-in multi-provider fallback for OpenAI-compatible chat calls (docs/MULTI-PROVIDER-FALLBACK.md).

Both model clients the project uses are the OpenAI SDK on top of httpx: LangChain's
``ChatOpenAI`` (RAG graphs) and ``openai.AsyncOpenAI`` (the Ragas judge). Fallback is
therefore done once, as an httpx transport, and works for both without either knowing:

  * the SDK sends ``POST <placeholder>/chat/completions`` with the primary model;
  * the transport sends it to route 1 (base URL, key, model substituted in the body), and on a
    fallback-eligible failure retries that route a bounded number of times, then moves to the
    next configured route;
  * any other failure (auth, bad request, context length, unknown model) is returned to the SDK
    untouched, so it raises its usual exception and nothing is hidden;
  * if every route fails, a synthetic 429 whose message starts with ``PROVIDER_EXHAUSTED`` is
    returned, so the SDK raises ``RateLimitError`` and the evaluator records a resumable error.

Every request is recorded (attempts, actual provider/model, fallback reason, tokens) in the
list opened by ``collect_provider_calls()``; keys are never recorded and are redacted from any
stored provider message. Request bodies other than the ``model`` field are sent unchanged, so
temperature and token limits are identical on every route.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import math
import random
import threading
import time
from collections import defaultdict
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any, Callable, Iterator

import httpx

logger = logging.getLogger("archagenticrag.provider_fallback")

PLACEHOLDER_BASE_URL = "http://provider-fallback.invalid/v1"  # never contacted; the transport reroutes
EXHAUSTED = "PROVIDER_EXHAUSTED"
# Provider messages for daily (not per-minute) quotas: retrying the same provider cannot help.
DAILY_QUOTA_MARKERS = ("tokens per day", "requests per day", "(TPD)", "(RPD)", "PerDay")
_RATE_LIMIT_TEXT = (
    "rate limit",
    "rate_limit_exceeded",
    "tokens per minute",
    "input tokens per minute",
    "output tokens per minute",
    "requests per minute",
    "itpm",
    "otpm",
    "(TPM)",
    "(ITPM)",
    "(OTPM)",
    "(RPM)",
    "quota",
)
_CONTEXT_TEXT = ("context length", "context_length", "maximum context", "context window", "too many tokens", "prompt is too long")


class FailureType(StrEnum):
    RATE_LIMIT = "RATE_LIMIT"
    TRANSIENT_SERVER_ERROR = "TRANSIENT_SERVER_ERROR"
    TIMEOUT = "TIMEOUT"
    PROVIDER_UNAVAILABLE = "PROVIDER_UNAVAILABLE"
    AUTHENTICATION_ERROR = "AUTHENTICATION_ERROR"
    INVALID_REQUEST = "INVALID_REQUEST"
    CONTEXT_LENGTH = "CONTEXT_LENGTH"
    MODEL_NOT_FOUND = "MODEL_NOT_FOUND"
    UNKNOWN = "UNKNOWN"


FALLBACK_ELIGIBLE = frozenset(
    {FailureType.RATE_LIMIT, FailureType.TRANSIENT_SERVER_ERROR, FailureType.TIMEOUT, FailureType.PROVIDER_UNAVAILABLE}
)


def classify_status(status: int, text: str = "") -> FailureType:
    """Map an HTTP error response to a failure type. ``text`` is the response body."""
    lower = text.lower()
    if status == 429:
        return FailureType.RATE_LIMIT
    if status in (401, 403):
        return FailureType.AUTHENTICATION_ERROR
    if status == 404:
        return FailureType.MODEL_NOT_FOUND
    if status in (400, 413, 422):
        if any(m.lower() in lower for m in _CONTEXT_TEXT):
            return FailureType.CONTEXT_LENGTH
        # Groq answers 413 "Request too large ... tokens per minute (TPM)" when one request exceeds
        # the per-minute budget: a capacity limit, not a malformed request.
        if status == 413 and any(m.lower() in lower for m in _RATE_LIMIT_TEXT):
            return FailureType.RATE_LIMIT
        return FailureType.INVALID_REQUEST
    if status in (408, 504):
        return FailureType.TIMEOUT
    if status == 503:
        return FailureType.PROVIDER_UNAVAILABLE
    if status >= 500:
        return FailureType.TRANSIENT_SERVER_ERROR
    return FailureType.UNKNOWN


def classify_exception(exc: BaseException) -> FailureType:
    if isinstance(exc, httpx.TimeoutException):
        return FailureType.TIMEOUT
    if isinstance(exc, httpx.TransportError):  # connection refused, DNS, reset
        return FailureType.PROVIDER_UNAVAILABLE
    return FailureType.UNKNOWN


def is_daily_quota(text: str) -> bool:
    lower = text.lower()
    return any(marker.lower() in lower for marker in DAILY_QUOTA_MARKERS)


def retry_after_seconds(headers: httpx.Headers) -> float | None:
    """Seconds from ``Retry-After`` (delta form) or ``retry-after-ms``; None when absent, non-finite, negative, or a date."""
    if headers.get("retry-after-ms"):
        with contextlib.suppress(ValueError):
            val = float(headers["retry-after-ms"]) / 1000
            return val if math.isfinite(val) and val >= 0 else None
    with contextlib.suppress(ValueError, TypeError):
        val = float(headers.get("retry-after"))
        return val if math.isfinite(val) and val >= 0 else None
    return None


@dataclass(frozen=True)
class Route:
    provider: str
    model: str
    base_url: str
    api_key: str  # never recorded

    def __repr__(self) -> str:  # keep the key out of reprs and tracebacks
        return f"Route(provider={self.provider!r}, model={self.model!r})"


@dataclass(frozen=True)
class RetryPolicy:
    """Retry and failover limits. The first three fields are the original (eval) behaviour; every
    later field defaults to "off" so existing runs behave exactly as before."""

    max_retries_per_provider: int = 1
    retry_backoff_s: float = 2.0  # wait between retries on the same provider
    max_retry_after_s: float = 10.0  # a longer Retry-After moves on to the next provider instead of waiting
    # --- opt-in hardening (used by the playground; see docs/ui-ux/PROVIDER_FAILOVER.md) ---
    backoff_multiplier: float = 1.0  # >1 gives exponential backoff: backoff * multiplier**retry
    max_backoff_s: float = 30.0
    jitter: float = 0.0  # 0..1: computed backoff is scaled by a random factor in [1-jitter, 1]
    deadline_s: float | None = None  # overall wall-clock budget for one request across all routes
    attempt_timeout_s: float | None = None  # per-attempt cap (also bounded by the remaining deadline)
    max_total_attempts: int | None = None  # hard ceiling on upstream calls for one request
    switch_on_rate_limit: bool = False  # 429 with another route available: move on instead of waiting
    switch_on_timeout: bool = False  # a timeout with another route available: a retry would eat the budget
    failover_on_misconfig: bool = False  # 401/403/404: record, cool down and try the next route
    stream_passthrough: bool = False  # stream=true: commit at the first body bytes, never fail over after
    rich_records: bool = False  # add provider/model/status/error_kind/latency_ms/attempt to records (UI)
    sanitize_errors: bool = False  # replace provider error bodies/messages with a category only
    cooldown_default_s: float = 60.0  # 429 without Retry-After
    cooldown_daily_s: float = 900.0  # daily quota exhausted
    cooldown_misconfig_s: float = 300.0
    cooldown_max_s: float = 900.0
    cooldown_failure_s: float = 0.0  # provider timed out or stayed unavailable; 0 = no cooldown


class ProviderCancelled(Exception):
    """The caller cancelled the request; raised instead of starting another attempt."""


class CooldownRegistry:
    """Process-local, thread-safe record of providers that recently returned 429/quota (or were
    misconfigured), plus the last failure category per provider. Holds no secrets: provider ids,
    category names and monotonic deadlines only."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._until: dict[str, float] = {}
        self._last_kind: dict[str, str] = {}

    def mark(self, provider: str, seconds: float, kind: str) -> None:
        with self._lock:
            self._last_kind[provider] = kind
            if seconds > 0:
                self._until[provider] = max(self._until.get(provider, 0.0), self._clock() + seconds)

    def record_error(self, provider: str, kind: str) -> None:
        with self._lock:
            self._last_kind[provider] = kind

    def record_success(self, provider: str) -> None:
        with self._lock:
            self._last_kind.pop(provider, None)
            self._until.pop(provider, None)

    def remaining(self, provider: str) -> float:
        with self._lock:
            until = self._until.get(provider)
            if until is None:
                return 0.0
            left = until - self._clock()
            if left <= 0:
                del self._until[provider]
                return 0.0
            return left

    def last_error_kind(self, provider: str) -> str | None:
        with self._lock:
            return self._last_kind.get(provider)

    def clear(self) -> None:
        with self._lock:
            self._until.clear()
            self._last_kind.clear()


COOLDOWNS = CooldownRegistry()

_cancel: ContextVar[threading.Event | None] = ContextVar("provider_cancel", default=None)


@contextlib.contextmanager
def cancel_scope(event: threading.Event | None) -> Iterator[None]:
    """Make transports created anywhere inside the block stop starting attempts once ``event`` is set."""
    token = _cancel.set(event)
    try:
        yield
    finally:
        _cancel.reset(token)


class _PassthroughStream(httpx.SyncByteStream, httpx.AsyncByteStream):
    """Response body that has already yielded its first bytes (so the route is committed)."""

    def __init__(self, first: bytes, rest: Any, response: httpx.Response) -> None:
        self._first = first
        self._rest = rest
        self._response = response

    def __iter__(self):
        try:
            if self._first:
                yield self._first
            yield from self._rest
        finally:
            self._response.close()

    async def __aiter__(self):
        try:
            if self._first:
                yield self._first
            async for chunk in self._rest:
                yield chunk
        finally:
            await self._response.aclose()


_calls: ContextVar[list[dict[str, Any]] | None] = ContextVar("provider_calls", default=None)


@contextlib.contextmanager
def collect_provider_calls() -> Iterator[list[dict[str, Any]]]:
    """Collect the provider call records made inside the block (per item; works across asyncio tasks
    and LangChain's executor threads, which copy the context)."""
    calls: list[dict[str, Any]] = []
    token = _calls.set(calls)
    try:
        yield calls
    finally:
        _calls.reset(token)


def _now() -> str:
    return datetime.now(UTC).isoformat()


class FallbackTransport(httpx.BaseTransport, httpx.AsyncBaseTransport):
    """httpx transport that sends each chat request along an ordered list of routes."""

    def __init__(
        self,
        routes: list[Route],
        *,
        role: str,
        policy: RetryPolicy = RetryPolicy(),
        inner: Any = None,
        sleep: Callable[[float], Any] | None = None,
        async_sleep: Callable[[float], Any] | None = None,
        clock: Callable[[], float] | None = None,
        rng: random.Random | None = None,
        cooldown: CooldownRegistry | None = None,
    ) -> None:
        if not routes:
            raise ValueError("FallbackTransport needs at least one route")
        self.routes = routes
        self.role = role
        self.policy = policy
        self._sync_inner = inner if inner is not None else httpx.HTTPTransport()
        self._async_inner = inner if inner is not None else httpx.AsyncHTTPTransport()
        self._sleep = sleep or time.sleep
        self._async_sleep = async_sleep or asyncio.sleep
        self._clock = clock or time.monotonic
        self._rng = rng or random.Random()
        self.cooldown = cooldown
        self._secrets = [r.api_key for r in routes if r.api_key and len(r.api_key) >= 6]

    # request plumbing

    def _redact(self, text: str) -> str:
        for secret in self._secrets:
            text = text.replace(secret, "[REDACTED]")
        return text

    @staticmethod
    def _suffix(request: httpx.Request) -> str:
        base = httpx.URL(PLACEHOLDER_BASE_URL).path.rstrip("/")
        path = request.url.path
        return path[len(base) :] if path.startswith(base) else path

    def _build(self, request: httpx.Request, body: bytes, route: Route, timeout_s: float | None = None) -> httpx.Request:
        suffix = self._suffix(request)
        content = body
        if suffix.endswith("/chat/completions") and body:
            payload = json.loads(body)
            payload["model"] = route.model
            content = json.dumps(payload).encode()
        headers = {k: v for k, v in request.headers.items() if k.lower() not in ("host", "authorization", "content-length")}
        headers["Authorization"] = f"Bearer {route.api_key}"
        url = httpx.URL(route.base_url.rstrip("/") + suffix, params=request.url.params)
        extensions = dict(request.extensions)
        if timeout_s is not None:
            current = dict(extensions.get("timeout") or {})
            for key in ("connect", "read", "write", "pool"):
                have = current.get(key)
                current[key] = timeout_s if have is None else min(have, timeout_s)
            extensions["timeout"] = current
        return httpx.Request(request.method, url, headers=headers, content=content, extensions=extensions)

    @staticmethod
    def _rebuild(original: httpx.Request, response: httpx.Response, body: bytes, rest: Any = None) -> httpx.Response:
        if rest is not None:  # streaming passthrough: raw bytes, so keep every header as sent
            stream = _PassthroughStream(body, rest, response)
            return httpx.Response(response.status_code, headers=response.headers, stream=stream, request=original)
        headers = [(k, v) for k, v in response.headers.items() if k.lower() not in ("content-encoding", "content-length", "transfer-encoding")]
        return httpx.Response(response.status_code, headers=headers, content=body, request=original)

    @staticmethod
    def _usage(body: bytes) -> dict[str, int] | None:
        with contextlib.suppress(ValueError, AttributeError, TypeError):
            usage = json.loads(body).get("usage")
            if usage:
                return {"input_tokens": usage.get("prompt_tokens"), "output_tokens": usage.get("completion_tokens")}
        return None

    def _exhausted(self, original: httpx.Request, record: dict[str, Any]) -> httpx.Response:
        tried = ", ".join(f"{a['provider']}:{a['error_type']}" for a in record["attempts"] if a.get("outcome") != "skipped")
        if not tried:
            tried = ", ".join(f"{a['provider']}:{a['error_type']}" for a in record["attempts"])
        message = f"{EXHAUSTED}: every {self.role} provider failed ({tried})"
        body = json.dumps({"error": {"message": message, "type": "provider_exhausted", "code": EXHAUSTED}}).encode()
        return httpx.Response(429, headers={"content-type": "application/json"}, content=body, request=original)

    def _surface(self, original: httpx.Request, response: httpx.Response, text: str, route: Route, failure: FailureType) -> httpx.Response:
        """The error response handed back to the SDK (so it raises its usual exception)."""
        if self.policy.sanitize_errors:
            message = f"{route.provider} rejected the request: {failure.value.lower()} (HTTP {response.status_code})"
            body = json.dumps({"error": {"message": message, "type": failure.value.lower(), "code": response.status_code}})
            return httpx.Response(response.status_code, headers={"content-type": "application/json"}, content=body.encode(), request=original)
        return self._rebuild(original, response, self._redact(text).encode("utf-8"))

    def _finalize(self, record: dict[str, Any], elapsed_s: float) -> None:
        tried = [a for a in record["attempts"] if a.get("outcome") != "skipped"]
        last = tried[-1] if tried else None
        outcome = record["outcome"]
        record["attempt"] = len(tried)
        record["provider"] = record["actual_provider"] or (last["provider"] if last else record["primary_provider"])
        record["model"] = record["actual_model"] or (last["model"] if last else record["primary_model"])
        record["status"] = "success" if outcome == "success" else ("exhausted" if outcome == EXHAUSTED else "failed")
        record["error_kind"] = None if outcome == "success" else (last["error_kind"] if last else None)
        record["latency_ms"] = round(elapsed_s * 1000, 1)
        record["failed_over"] = bool(record["fallback_used"])
        if not self.policy.rich_records:  # eval records keep their original shape byte for byte
            for key in ("streamed", "attempt", "provider", "model", "status", "error_kind", "latency_ms", "failed_over"):
                record.pop(key, None)
            for a in record["attempts"]:
                for key in ("latency_ms", "outcome", "error_kind"):
                    a.pop(key, None)

    def _check_cancel(self) -> None:
        event = _cancel.get()
        if event is not None and event.is_set():
            raise ProviderCancelled("request cancelled by the caller")

    # the fallback loop, written once as a generator of "send" / "sleep" steps

    def _plan(self, request: httpx.Request, body: bytes):
        """Yields ("send", request) or ("sleep", seconds); receives (response, body, rest) or an exception."""
        started_at = self._clock()
        record: dict[str, Any] = {
            "role": self.role,
            "primary_provider": self.routes[0].provider,
            "primary_model": self.routes[0].model,
            "actual_provider": None,
            "actual_model": None,
            "fallback_used": False,
            "fallback_reason": None,
            "outcome": None,
            "attempts": [],
            "usage": None,
            "streamed": False,
            "timestamp": _now(),
        }
        calls = _calls.get()
        if calls is not None:
            calls.append(record)
        try:
            return (yield from self._run(request, body, record, started_at))
        finally:
            self._finalize(record, self._clock() - started_at)

    def _entry(self, route: Route, attempt: int) -> dict[str, Any]:
        return {
            "provider": route.provider,
            "model": route.model,
            "attempt": attempt,
            "timestamp": _now(),
            "latency_s": 0.0,
            "latency_ms": 0.0,
            "status_code": None,
            "outcome": None,
            "error_type": None,
            "error_kind": None,
            "retry_after_s": None,
            "daily_quota": False,
            "message": None,
        }

    def _run(self, request: httpx.Request, body: bytes, record: dict[str, Any], started_at: float):
        policy = self.policy
        deadline = started_at + policy.deadline_s if policy.deadline_s else None
        streaming = False
        if policy.stream_passthrough and body:
            with contextlib.suppress(ValueError, AttributeError):
                streaming = bool(json.loads(body).get("stream"))
        record["streamed"] = streaming

        # Providers that recently rate-limited are skipped; if every route is cooling down, probe the
        # one that recovers first (once) so a stale cooldown can never block all traffic.
        skipped: set[int] = set()
        if self.cooldown is not None:
            left = [self.cooldown.remaining(r.provider) for r in self.routes]
            skipped = {i for i, v in enumerate(left) if v > 0}
            if len(skipped) == len(self.routes):
                skipped.discard(min(range(len(left)), key=left.__getitem__))
        total_attempts = 0
        gave_up = False
        for route_index, route in enumerate(self.routes):
            if route_index in skipped:
                entry = self._entry(route, 0)
                entry.update(outcome="skipped", error_type="COOLING_DOWN", error_kind="cooling_down")
                record["attempts"].append(entry)
                if record["fallback_reason"] is None and route_index == 0:
                    record["fallback_reason"] = "COOLING_DOWN"
                continue
            has_next = any(i not in skipped for i in range(route_index + 1, len(self.routes)))
            for attempt in range(policy.max_retries_per_provider + 1):
                self._check_cancel()
                timeout_s = policy.attempt_timeout_s
                if deadline is not None:
                    remaining = deadline - self._clock()
                    if remaining <= 0.05:
                        gave_up = True
                        break
                    timeout_s = remaining if timeout_s is None else min(timeout_s, remaining)
                if policy.max_total_attempts is not None and total_attempts >= policy.max_total_attempts:
                    gave_up = True
                    break
                total_attempts += 1
                started = time.perf_counter()
                result = yield ("send", self._build(request, body, route, timeout_s))
                entry = self._entry(route, attempt + 1)
                entry["latency_s"] = time.perf_counter() - started
                entry["latency_ms"] = round(entry["latency_s"] * 1000, 1)
                record["attempts"].append(entry)
                if isinstance(result, BaseException):
                    failure = classify_exception(result)
                    entry["error_type"] = failure.value
                    entry["message"] = (
                        failure.value if policy.sanitize_errors else self._redact(f"{type(result).__name__}: {result}")[:300]
                    )
                    if failure not in FALLBACK_ELIGIBLE:
                        entry.update(outcome="error", error_kind=failure.value.lower())
                        record["outcome"] = "error"
                        logger.warning("provider_attempt provider=%s model=%s kind=%s", route.provider, route.model, failure.value)
                        raise result
                    retry_after = None
                else:
                    response, resp_body, rest = result
                    entry["status_code"] = response.status_code
                    if response.status_code < 400:
                        entry["outcome"] = "success"
                        record.update(
                            actual_provider=route.provider,
                            actual_model=route.model,
                            fallback_used=route_index > 0 or any(a.get("outcome") == "skipped" for a in record["attempts"]),
                            outcome="success",
                            usage=None if rest is not None else self._usage(resp_body),
                        )
                        if self.cooldown is not None:
                            self.cooldown.record_success(route.provider)
                        return self._rebuild(request, response, resp_body, rest)
                    text = resp_body.decode("utf-8", "replace")
                    failure = classify_status(response.status_code, text)
                    retry_after = retry_after_seconds(response.headers)
                    entry.update(
                        error_type=failure.value,
                        retry_after_s=retry_after,
                        daily_quota=is_daily_quota(text),
                        message=failure.value if policy.sanitize_errors else self._redact(text)[:300],
                    )
                    if failure not in FALLBACK_ELIGIBLE:
                        entry.update(outcome="error", error_kind=failure.value.lower())
                        logger.warning(
                            "provider_attempt provider=%s model=%s kind=%s status=%s",
                            route.provider, route.model, failure.value, response.status_code,
                        )  # fmt: skip
                        misconfigured = failure in (FailureType.AUTHENTICATION_ERROR, FailureType.MODEL_NOT_FOUND)
                        if misconfigured and policy.failover_on_misconfig and has_next:
                            # Our key/model is wrong, not the request: nothing was generated, so the
                            # next provider is safe. Recorded, and the route is cooled so the bad key
                            # is not retried on every request.
                            if self.cooldown is not None:
                                self.cooldown.mark(route.provider, policy.cooldown_misconfig_s, failure.value.lower())
                            if record["fallback_reason"] is None and route_index == 0:
                                record["fallback_reason"] = failure.value
                            break
                        if self.cooldown is not None:
                            self.cooldown.record_error(route.provider, failure.value.lower())
                        if policy.failover_on_misconfig and misconfigured and any(a.get("outcome") == "error" and a is not entry for a in record["attempts"]):
                            break  # earlier routes failed too: report exhaustion, not this one error
                        record.update(actual_provider=route.provider, actual_model=route.model, outcome="error")
                        return self._surface(request, response, text, route, failure)
                entry.update(outcome="error", error_kind=failure.value.lower())
                logger.warning(
                    "provider_attempt provider=%s model=%s kind=%s status=%s attempt=%d",
                    route.provider, route.model, failure.value, entry["status_code"], attempt + 1,
                )  # fmt: skip
                if record["fallback_reason"] is None and route_index == 0:
                    record["fallback_reason"] = failure.value
                if self.cooldown is not None:
                    if failure == FailureType.RATE_LIMIT:
                        seconds = (
                            policy.cooldown_daily_s
                            if entry["daily_quota"]
                            else (retry_after if retry_after is not None else policy.cooldown_default_s)
                        )
                        self.cooldown.mark(route.provider, min(seconds, policy.cooldown_max_s), failure.value.lower())
                    else:
                        self.cooldown.record_error(route.provider, failure.value.lower())
                last_try = attempt == policy.max_retries_per_provider
                if failure == FailureType.TIMEOUT and has_next and policy.switch_on_timeout:
                    last_try = True
                if last_try and self.cooldown is not None and failure != FailureType.RATE_LIMIT and policy.cooldown_failure_s:
                    self.cooldown.mark(route.provider, policy.cooldown_failure_s, failure.value.lower())
                if last_try or entry["daily_quota"]:
                    break  # a daily quota will not reset within a retry
                if failure == FailureType.RATE_LIMIT and has_next and policy.switch_on_rate_limit:
                    break  # another provider can answer now; honour Retry-After via the cooldown instead
                if retry_after is not None:
                    wait = retry_after
                else:
                    wait = min(policy.max_backoff_s, policy.retry_backoff_s * policy.backoff_multiplier**attempt)
                    if policy.jitter > 0 and wait > 0:
                        wait *= 1 - policy.jitter + policy.jitter * self._rng.random()
                if wait > policy.max_retry_after_s:
                    break  # waiting this long would stall the run; the next provider is faster
                if deadline is not None and self._clock() + wait >= deadline:
                    break  # the wait would eat the whole remaining budget
                if wait > 0:
                    yield ("sleep", wait)
            if gave_up:
                break
        record["outcome"] = EXHAUSTED
        if record["fallback_reason"] is None and record["attempts"]:
            record["fallback_reason"] = record["attempts"][0]["error_type"]
        if gave_up:
            record["deadline_exceeded"] = True
            tail = self._entry(self.routes[-1], 0)
            tail.update(outcome="skipped", error_type="DEADLINE", error_kind="deadline_exceeded")
            record["attempts"].append(tail)
        return self._exhausted(request, record)

    def _sleep_step(self, seconds: float) -> None:
        event = _cancel.get()
        if event is None:
            self._sleep(seconds)
            return
        left = seconds
        while left > 0:
            step = min(0.25, left)
            self._sleep(step)
            left -= step
            self._check_cancel()

    async def _async_sleep_step(self, seconds: float) -> None:
        event = _cancel.get()
        if event is None:
            await self._async_sleep(seconds)
            return
        left = seconds
        while left > 0:
            step = min(0.25, left)
            await self._async_sleep(step)
            left -= step
            self._check_cancel()

    def _wants_stream(self, request: httpx.Request) -> bool:
        return self.policy.stream_passthrough and b'"stream"' in (request.content or b"") and self._is_stream_body(request)

    @staticmethod
    def _is_stream_body(request: httpx.Request) -> bool:
        with contextlib.suppress(ValueError, AttributeError, TypeError):
            return bool(json.loads(request.content).get("stream"))
        return False

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        plan = self._plan(request, request.read())
        step = next(plan)
        while True:
            kind, value = step
            try:
                if kind == "sleep":
                    self._sleep_step(value)
                    step = plan.send(None)
                    continue
                response = None
                try:
                    response = self._sync_inner.handle_request(value)
                    if response.status_code < 400 and self._wants_stream(value) and _is_sse(response):
                        iterator = iter(response.stream)
                        first = b""
                        while not first:
                            chunk = next(iterator, None)
                            if chunk is None:
                                break
                            first = chunk
                        result: Any = (response, first, iterator)
                    else:
                        result = (response, response.read(), None)
                except httpx.HTTPError as exc:
                    if response is not None:
                        response.close()
                    result = exc
                step = plan.send(result)
            except StopIteration as done:
                return done.value

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        plan = self._plan(request, await request.aread())
        step = next(plan)
        while True:
            kind, value = step
            try:
                if kind == "sleep":
                    await self._async_sleep_step(value)
                    step = plan.send(None)
                    continue
                response = None
                try:
                    response = await self._async_inner.handle_async_request(value)
                    if response.status_code < 400 and self._wants_stream(value) and _is_sse(response):
                        iterator = response.stream.__aiter__()
                        first = b""
                        while not first:
                            try:
                                first = await iterator.__anext__()
                            except StopAsyncIteration:
                                break
                        result = (response, first, iterator)
                    else:
                        result = (response, await response.aread(), None)
                except httpx.HTTPError as exc:
                    if response is not None:
                        await response.aclose()
                    result = exc
                step = plan.send(result)
            except StopIteration as done:
                return done.value

    def close(self) -> None:
        self._sync_inner.close()

    async def aclose(self) -> None:
        await self._async_inner.aclose()


def _is_sse(response: httpx.Response) -> bool:
    return "text/event-stream" in response.headers.get("content-type", "").lower()


def provider_health(records: list[dict[str, Any]], keys: tuple[str, ...] = ("provider_calls", "judge_provider_calls")) -> dict[str, Any]:
    """Per role and provider: requests, successes, rate limits, timeouts, server errors,
    fallbacks (requests this provider handed on), served_as_fallback, tokens (None if never reported)."""
    health: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    for record in records:
        for key in keys:
            for call in record.get(key) or []:
                role = call.get("role", key)
                seen: set[str] = set()
                for attempt in call["attempts"]:
                    stats = health[role].setdefault(
                        attempt["provider"],
                        {"requests": 0, "successful_requests": 0, "rate_limits": 0, "timeouts": 0, "server_errors": 0,
                         "other_errors": 0, "fallbacks": 0, "served_as_fallback": 0, "input_tokens": None, "output_tokens": None},
                    )  # fmt: skip
                    stats["requests"] += 1
                    kind = attempt["error_type"]
                    if kind is None:
                        stats["successful_requests"] += 1
                    elif kind == FailureType.RATE_LIMIT:
                        stats["rate_limits"] += 1
                    elif kind == FailureType.TIMEOUT:
                        stats["timeouts"] += 1
                    elif kind in (FailureType.TRANSIENT_SERVER_ERROR, FailureType.PROVIDER_UNAVAILABLE):
                        stats["server_errors"] += 1
                    else:
                        stats["other_errors"] += 1
                    seen.add(attempt["provider"])
                for provider in seen:  # handed the request on: failed, and a later provider was tried
                    if provider != call["attempts"][-1]["provider"]:
                        health[role][provider]["fallbacks"] += 1
                if call.get("outcome") == "success" and call.get("fallback_used"):
                    health[role][call["actual_provider"]]["served_as_fallback"] += 1
                usage = call.get("usage")
                if usage and call.get("actual_provider"):
                    stats = health[role][call["actual_provider"]]
                    for k in ("input_tokens", "output_tokens"):
                        if usage.get(k) is not None:
                            stats[k] = (stats[k] or 0) + usage[k]
    return {role: dict(sorted(p.items())) for role, p in sorted(health.items())}


def render_health(health: dict[str, Any]) -> str:
    lines = ["Provider Health", "─" * 40]
    for role, providers in health.items():
        lines.append(f"[{role}]")
        for provider, s in providers.items():
            tokens = "n/a" if s["input_tokens"] is None else f"{s['input_tokens']} in / {s['output_tokens']} out"
            lines.append(
                f"  {provider:<12} requests {s['requests']:>4}  success {s['successful_requests']:>4}  rate limits {s['rate_limits']:>3}  "
                f"timeouts {s['timeouts']:>3}  server errors {s['server_errors']:>3}  fallbacks {s['fallbacks']:>3}  "
                f"served as fallback {s['served_as_fallback']:>3}  tokens {tokens}"
            )
    return "\n".join(lines)
