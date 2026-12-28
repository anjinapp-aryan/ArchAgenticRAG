"""Playground provider failover (docs/ui-ux/PROVIDER_FAILOVER.md).

Offline: every provider is an ``httpx.MockTransport`` handler, sleeps and the clock are injected, and
no request leaves the machine, so no quota is spent.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import threading

import httpx
import openai
import pytest

from archagenticrag.playground import providers as pg
from archagenticrag.playground.providers import (
    BudgetAndUsageCallback,
    build_playground_llm,
    failover_meta,
    list_configured_providers,
    redact_secrets,
    resolve_selected_provider,
)
from archagenticrag.provider_fallback import (
    COOLDOWNS,
    CooldownRegistry,
    FallbackTransport,
    RetryPolicy,
    Route,
    cancel_scope,
    collect_provider_calls,
)
from archagenticrag.providers import ProviderError, chat_model

KEYS = {
    "GEMINI_API_KEY": "gm-secret-key-0001",
    "GROQ_API_KEY": "gq-secret-key-0003",
    "OPENROUTER_API_KEY": "or-secret-key-0005",
}
HOSTS = {"generativelanguage.googleapis.com": "gemini", "api.groq.com": "groq", "openrouter.ai": "openrouter"}
ALL_ENV = (
    *KEYS,
    "OPENAI_API_KEY", "XAI_API_KEY", "NVIDIA_API_KEY", "CEREBRAS_API_KEY", "SAMBANOVA_API_KEY",
    "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "LLM_PROVIDER", "LLM_PROVIDER_ORDER",
    "PLAYGROUND_DISABLED_PROVIDERS", "PLAYGROUND_ALLOW_PAID_MODELS", "PLAYGROUND_FAILOVER", "OLLAMA_BASE_URL",
    "OLLAMA_MODEL", "GEMINI_MODEL", "GROQ_MODEL", "OPENROUTER_MODEL", "PLAYGROUND_ENV", "APP_ENV", "ENVIRONMENT",
    "RENDER", "RENDER_SERVICE_ID", "VERCEL", "FLY_APP_NAME", "K_SERVICE", "DYNO", "RAILWAY_ENVIRONMENT",
)


@pytest.fixture(autouse=True)
def env(monkeypatch):
    for name in ALL_ENV:
        monkeypatch.delenv(name, raising=False)
    for name, value in KEYS.items():
        monkeypatch.setenv(name, value)
    COOLDOWNS.clear()
    yield
    COOLDOWNS.clear()


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0
        self.sleeps: list[float] = []

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds


def completion(model: str, text: str = "ok") -> dict:
    return {
        "id": "c1", "object": "chat.completion", "created": 0, "model": model,
        "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 11, "completion_tokens": 3, "total_tokens": 14},
    }  # fmt: skip


def err(message: str) -> dict:
    return {"error": {"message": message}}


class Upstream:
    """host -> queue of (status, body | Exception | callable, headers); the last entry repeats."""

    def __init__(self, script: dict[str, list] | None = None):
        self.script = {k: list(v) for k, v in (script or {}).items()}
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        provider = HOSTS[request.url.host]
        queue = self.script.get(provider) or [(200, None, {})]
        status, body, headers = queue.pop(0) if len(queue) > 1 else queue[0]
        if isinstance(body, Exception):
            raise body
        if callable(body):
            return body(request)
        if status == 200 and body is None:
            body = completion(json.loads(request.content)["model"], f"from {provider}")
        content = body if isinstance(body, bytes) else json.dumps(body if body is not None else err("err")).encode()
        return httpx.Response(status, headers={"content-type": "application/json", **headers}, content=content)

    @property
    def called(self) -> list[str]:
        return [HOSTS[r.url.host] for r in self.requests]


def make(script=None, *, provider=None, model=None, auto=True, registry=None, clock=None, timeout_s=45.0, **kw):
    """Build the playground LLM exactly as a request would, with mocked HTTP and injected sleep/clock."""
    upstream = Upstream(script)
    clock = clock or Clock()
    registry = registry if registry is not None else CooldownRegistry(clock)
    import random

    primary = resolve_selected_provider(provider, model)
    llm, active = build_playground_llm(
        provider=primary[0], model=primary[1], timeout_s=timeout_s, auto_mode=auto and not provider,
        inner_transport=httpx.MockTransport(upstream), sleep=clock.sleep, clock=clock, rng=random.Random(7),
        cooldown=registry, **kw,
    )  # fmt: skip
    return llm, upstream, clock, registry, active


# ---- adapters: URL, auth and model per provider ----


@pytest.mark.parametrize(
    ("provider", "url", "model"),
    [
        ("gemini", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-3.6-flash"),
        ("groq", "https://api.groq.com/openai/v1/chat/completions", "openai/gpt-oss-120b"),
        ("openrouter", "https://openrouter.ai/api/v1/chat/completions", "google/gemma-4-31b-it:free"),
    ],
)
def test_adapter_builds_url_auth_and_model(provider, url, model):
    llm, upstream, *_ = make(provider=provider)
    assert llm.invoke("hi").content == f"from {provider}"
    (req,) = upstream.requests
    assert str(req.url) == url
    assert req.headers["authorization"] == f"Bearer {KEYS[provider.upper() + '_API_KEY']}"
    assert json.loads(req.content)["model"] == model


def test_model_env_override(monkeypatch):
    monkeypatch.setenv("GROQ_MODEL", "llama-3.3-70b-versatile")
    assert resolve_selected_provider("groq", None) == ("groq", "llama-3.3-70b-versatile")


def test_sdk_retries_are_off_so_they_never_multiply_ours():
    llm, *_ = make(provider="groq")
    assert llm.root_client.max_retries == 0 and llm.root_client.timeout == 45.0


# ---- default order, auto mode, explicit provider ----


def test_auto_order_is_gemini_groq_openrouter():
    assert resolve_selected_provider(None, None) == ("gemini", "gemini-3.6-flash")
    meta = failover_meta()
    assert meta.enabled and meta.order == ["gemini", "groq", "openrouter"]
    assert [(r.provider, r.model) for r in meta.active_chain] == [
        ("gemini", "gemini-3.6-flash"), ("groq", "openai/gpt-oss-120b"), ("openrouter", "google/gemma-4-31b-it:free"),
    ]  # fmt: skip


def test_auto_skips_providers_without_credentials(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY")
    assert resolve_selected_provider(None, None)[0] == "groq"
    assert [r.provider for r in failover_meta().active_chain] == ["groq", "openrouter"]


def test_env_order_overrides_default(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER_ORDER", "openrouter, groq")
    assert failover_meta().order == ["openrouter", "groq"]
    assert resolve_selected_provider(None, None)[0] == "openrouter"
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    assert failover_meta().order == ["groq", "openrouter"]


def test_explicit_provider_has_no_failover_by_default():
    llm, upstream, _, _, active = make({"groq": [(429, err("slow down"), {})]}, provider="groq")
    assert active is False
    with pytest.raises(openai.RateLimitError):
        llm.invoke("hi")
    assert set(upstream.called) == {"groq"}


def test_explicit_provider_with_enable_fallback_uses_default_chain_then_given_list():
    _, _, _, _, active = make(provider="groq", enable_fallback=True)
    assert active is True
    llm, upstream, *_ = make(
        {"groq": [(503, err("x"), {})]}, provider="groq", enable_fallback=True,
        fallback_providers=[{"provider": "openrouter", "model": "google/gemma-4-26b-a4b-it:free"}],
    )  # fmt: skip
    assert llm.invoke("hi").content == "from openrouter"
    assert "gemini" not in upstream.called


# ---- failover conditions ----


def _timeout():
    return httpx.ReadTimeout("slow")


@pytest.mark.parametrize(
    ("first", "kind"),
    [
        ((429, err("Resource exhausted"), {}), "rate_limit"),
        ((429, err("Quota exceeded: requests per day (RPD)"), {}), "rate_limit"),
        ((500, err("boom"), {}), "transient_server_error"),
        ((502, err("bad gateway"), {}), "transient_server_error"),
        ((503, err("unavailable"), {}), "provider_unavailable"),
        ((504, err("gateway timeout"), {}), "timeout"),
        ((408, err("request timeout"), {}), "timeout"),
        ((200, httpx.ConnectError("refused"), {}), "provider_unavailable"),
        ((200, _timeout(), {}), "timeout"),
    ],
)
def test_fails_over_to_next_provider(first, kind):
    llm, upstream, *_ = make({"gemini": [first]})
    with collect_provider_calls() as calls:
        assert llm.invoke("hi").content == "from groq"
    (call,) = calls
    assert (call["primary_provider"], call["actual_provider"], call["status"], call["failed_over"]) == (
        "gemini", "groq", "success", True,
    )  # fmt: skip
    assert call["fallback_reason"].lower() == kind
    first_attempt = call["attempts"][0]
    assert (first_attempt["provider"], first_attempt["outcome"], first_attempt["error_kind"]) == ("gemini", "error", kind)
    assert upstream.called.count("groq") == 1  # exactly one generation


def test_record_shape_is_ui_ready():
    llm, *_ = make({"gemini": [(429, err("x"), {})]})
    with collect_provider_calls() as calls:
        llm.invoke("hi")
    call = calls[0]
    for key in ("provider", "model", "status", "error_kind", "latency_ms", "attempt", "failed_over", "attempts", "outcome"):
        assert key in call
    assert (call["provider"], call["model"], call["attempt"], call["error_kind"]) == ("groq", "openai/gpt-oss-120b", 2, None)
    for a in call["attempts"]:
        assert {"provider", "model", "attempt", "outcome", "error_kind", "latency_ms", "status_code"} <= set(a)


@pytest.mark.parametrize("status", [400, 422])
def test_no_failover_on_invalid_request(status):
    llm, upstream, *_ = make({"gemini": [(status, err("bad param; prompt echo: SECRET-PROMPT"), {})]})
    with collect_provider_calls() as calls, pytest.raises(openai.APIStatusError) as caught:
        llm.invoke("hi")
    assert upstream.called == ["gemini"]
    assert calls[0]["status"] == "failed" and calls[0]["error_kind"] == "invalid_request"
    assert "SECRET-PROMPT" not in str(caught.value) and "bad param" not in str(caught.value)  # no raw provider body


def test_context_length_is_not_failed_over():
    llm, upstream, *_ = make({"gemini": [(400, err("maximum context length exceeded"), {})]})
    with pytest.raises(openai.BadRequestError):
        llm.invoke("hi")
    assert upstream.called == ["gemini"]


@pytest.mark.parametrize(("status", "kind"), [(401, "authentication_error"), (403, "authentication_error"), (404, "model_not_found")])
def test_misconfigured_provider_is_recorded_skipped_and_cooled_in_auto_mode(status, kind):
    llm, upstream, clock, registry, _ = make({"gemini": [(status, err("nope"), {})]})
    with collect_provider_calls() as calls:
        assert llm.invoke("hi").content == "from groq"
    assert upstream.called == ["gemini", "groq"]  # misconfig is never retried on the same provider
    assert calls[0]["attempts"][0]["error_kind"] == kind and calls[0]["fallback_reason"].lower() == kind
    assert registry.remaining("gemini") > 0 and registry.last_error_kind("gemini") == kind
    llm.invoke("again")  # the bad key is not hammered on every request
    assert upstream.called == ["gemini", "groq", "groq"]


def test_misconfigured_explicit_provider_surfaces_the_error():
    llm, upstream, *_ = make({"gemini": [(401, err("bad key gm-secret-key-0001"), {})]}, provider="gemini")
    with pytest.raises(openai.AuthenticationError) as caught:
        llm.invoke("hi")
    assert upstream.called == ["gemini"]
    assert "gm-secret-key-0001" not in str(caught.value)


def test_exhaustion_error_is_clear_and_sanitised():
    llm, upstream, *_ = make({p: [(429, err("limit gm-secret-key-0001"), {})] for p in ("gemini", "groq", "openrouter")})
    with collect_provider_calls() as calls, pytest.raises(openai.RateLimitError) as caught:
        llm.invoke("hi")
    text = str(caught.value)
    assert "PROVIDER_EXHAUSTED" in text and "gemini:RATE_LIMIT" in text and "openrouter:RATE_LIMIT" in text
    assert "gm-secret-key-0001" not in text and "limit" not in text.replace("RATE_LIMIT", "")
    assert calls[0]["status"] == "exhausted" and calls[0]["error_kind"] == "rate_limit"
    # a 429 moves on immediately; only the last provider gets its single bounded retry (4 calls, no storm)
    assert upstream.called == ["gemini", "groq", "openrouter", "openrouter"]


def test_five_xx_retries_same_provider_once_with_backoff_before_moving_on():
    llm, upstream, clock, *_ = make({"gemini": [(503, err("x"), {})]})
    llm.invoke("hi")
    assert upstream.called == ["gemini", "gemini", "groq"]
    assert len(clock.sleeps) == 1 and 0.25 <= clock.sleeps[0] <= 0.5  # 0.5s base, jitter in [0.5, 1]


def test_no_second_generation_after_success():
    llm, upstream, *_ = make()
    llm.invoke("hi")
    assert upstream.called == ["gemini"]
    llm, upstream, *_ = make({"gemini": [(500, err("x"), {})]})
    llm.invoke("hi")
    assert upstream.called.count("groq") == 1 and "openrouter" not in upstream.called


def test_call_budget_counts_one_llm_call_even_when_failover_made_several_requests():
    llm, upstream, *_ = make({"gemini": [(503, err("x"), {})]})
    callback = BudgetAndUsageCallback(max_calls=1)
    llm.invoke("hi", config={"callbacks": [callback]})
    assert callback.calls == 1 and len(upstream.requests) == 3  # 3 HTTP attempts, 1 budgeted LLM call


# ---- backoff, Retry-After, caps, deadline ----


def _transport(policy, script, clock, *, first=(), **kw):
    upstream = Upstream(script)
    routes = [*first, Route("groq", "openai/gpt-oss-120b", "https://api.groq.com/openai/v1", KEYS["GROQ_API_KEY"])]
    transport = FallbackTransport(
        routes, role="generator", policy=policy, inner=httpx.MockTransport(upstream), sleep=clock.sleep, clock=clock, **kw
    )  # fmt: skip
    return httpx.Client(transport=transport, base_url="http://provider-fallback.invalid/v1"), upstream


def _post(client):
    return client.post("/chat/completions", json={"model": "x", "messages": []})


def test_exponential_backoff_without_jitter():
    clock = Clock()
    client, upstream = _transport(
        RetryPolicy(max_retries_per_provider=3, retry_backoff_s=1.0, backoff_multiplier=2.0, jitter=0.0, max_retry_after_s=60),
        {"groq": [(503, err("x"), {})]}, clock,
    )  # fmt: skip
    assert _post(client).status_code == 429
    assert clock.sleeps == [1.0, 2.0, 4.0] and len(upstream.requests) == 4


def test_jitter_stays_within_bounds_and_backoff_is_capped():
    import random

    clock = Clock()
    client, _ = _transport(
        RetryPolicy(max_retries_per_provider=4, retry_backoff_s=1.0, backoff_multiplier=10.0, jitter=0.5, max_backoff_s=3.0, max_retry_after_s=60),
        {"groq": [(503, err("x"), {})]}, clock, rng=random.Random(1),
    )  # fmt: skip
    _post(client)
    assert all(0.5 <= s <= 3.0 for s in clock.sleeps) and 0.5 <= clock.sleeps[0] <= 1.0 and len(clock.sleeps) == 4


def test_retry_after_is_honoured_on_the_same_provider():
    llm, upstream, clock, *_ = make({"groq": [(429, err("x"), {"retry-after": "2"}), (200, None, {})]}, provider="groq")
    assert llm.invoke("hi").content == "from groq"
    assert clock.sleeps == [2.0] and upstream.called == ["groq", "groq"]


def test_retry_after_above_cap_is_not_waited_for_and_cools_the_provider():
    llm, upstream, clock, registry, _ = make({"groq": [(429, err("x"), {"retry-after": "99"})]}, provider="groq")
    with pytest.raises(openai.RateLimitError):
        llm.invoke("hi")
    assert clock.sleeps == [] and upstream.called == ["groq"]
    assert 98 <= registry.remaining("groq") <= 99


def test_retry_after_moves_to_next_provider_and_sets_cooldown():
    llm, upstream, clock, registry, _ = make({"gemini": [(429, err("x"), {"retry-after": "30"})]})
    assert llm.invoke("hi").content == "from groq"
    assert clock.sleeps == [] and 29 <= registry.remaining("gemini") <= 30


def test_deadline_bounds_total_time_and_stops_retries():
    clock = Clock()

    def slow(request):
        clock.now += 14.0  # each attempt burns 14s of a 15s budget (timeout_s=10 -> deadline 15s)
        return httpx.Response(503, json=err("x"))

    llm, upstream, _, _, _ = make({"gemini": [(503, slow, {})], "groq": [(503, slow, {})]}, clock=clock, timeout_s=10.0)
    with collect_provider_calls() as calls, pytest.raises(openai.RateLimitError):
        llm.invoke("hi")
    assert upstream.called == ["gemini", "gemini"] or upstream.called == ["gemini"]  # never reaches the third provider
    assert "openrouter" not in upstream.called
    assert calls[0].get("deadline_exceeded") is True and calls[0]["status"] == "exhausted"
    assert clock.now - 1000.0 <= 10.0 * 1.5 + 14.0


def test_per_attempt_timeout_is_capped_by_remaining_deadline():
    seen: list[dict] = []

    def handler(request):
        seen.append(dict(request.extensions["timeout"]))
        return httpx.Response(200, json=completion("m"))

    llm, *_ = make({"gemini": [(200, handler, {})]}, timeout_s=10.0)
    llm.invoke("hi")
    assert max(seen[0].values()) <= 10.0


def test_max_total_attempts_is_a_hard_ceiling():
    clock = Clock()
    client, upstream = _transport(
        RetryPolicy(max_retries_per_provider=9, retry_backoff_s=0, max_total_attempts=3), {"groq": [(503, err("x"), {})]}, clock
    )  # fmt: skip
    assert _post(client).status_code == 429 and len(upstream.requests) == 3


# ---- cooldown ----


def test_cooldown_skips_provider_then_recovers_after_expiry():
    llm, upstream, clock, registry, _ = make({"gemini": [(429, err("x"), {})]})
    llm.invoke("hi")
    assert upstream.called == ["gemini", "groq"]
    with collect_provider_calls() as calls:
        llm.invoke("hi")
    assert upstream.called == ["gemini", "groq", "groq"]  # gemini skipped while cooling
    assert calls[0]["attempts"][0]["outcome"] == "skipped" and calls[0]["attempts"][0]["error_kind"] == "cooling_down"
    clock.now += 61
    llm.invoke("hi")
    assert upstream.called[-2:] == ["gemini", "groq"]  # cooldown over: gemini tried again


def test_when_every_provider_is_cooling_one_probe_is_made_not_a_storm():
    llm, upstream, clock, registry, _ = make()
    for p in ("gemini", "groq", "openrouter"):
        registry.mark(p, 100.0 if p != "groq" else 10.0, "rate_limit")
    llm.invoke("hi")
    assert upstream.called == ["groq"]  # the one that recovers first


def test_cooldown_registry_is_thread_safe_and_process_local():
    clock = Clock()
    registry = CooldownRegistry(clock)

    def hammer(n):
        for i in range(200):
            registry.mark(f"p{n}", 5.0, "rate_limit")
            registry.remaining(f"p{n}")
            registry.record_success(f"q{n}")

    threads = [threading.Thread(target=hammer, args=(n,)) for n in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert all(registry.remaining(f"p{n}") == 5.0 for n in range(8))


def test_provider_status_reports_cooling_down_and_last_error_kind():
    COOLDOWNS.mark("gemini", 30.0, "rate_limit")
    info = {p.id: p for p in list_configured_providers()}["gemini"]
    assert (info.status, info.last_error_kind, info.configured, info.enabled) == ("cooling_down", "rate_limit", True, True)
    assert info.free_tier is True


# ---- cancellation ----


def test_cancelled_request_makes_no_upstream_call():
    llm, upstream, *_ = make()
    event = threading.Event()
    event.set()
    with cancel_scope(event), pytest.raises(Exception):
        llm.invoke("hi")
    assert upstream.requests == []


def test_cancel_during_backoff_stops_before_the_next_attempt():
    clock = Clock()
    event = threading.Event()
    real_sleep = clock.sleep

    def sleep_then_cancel(seconds):
        real_sleep(seconds)
        event.set()

    clock.sleep = sleep_then_cancel  # type: ignore[method-assign]
    llm, upstream, *_ = make({"gemini": [(503, err("x"), {})]}, clock=clock)
    with cancel_scope(event), pytest.raises(Exception):
        llm.invoke("hi")
    assert upstream.called == ["gemini"]  # cancelled while waiting: no retry, no failover


def test_async_cancellation_propagates_and_does_not_fail_over():
    upstream = Upstream({"gemini": [(503, err("x"), {})]})

    async def never_wakes(seconds):
        await asyncio.sleep(3600)

    registry = CooldownRegistry()
    llm, _ = build_playground_llm(
        provider="gemini", model="gemini-3.6-flash", auto_mode=True, inner_transport=httpx.MockTransport(upstream),
        async_sleep=never_wakes, cooldown=registry,
    )  # fmt: skip

    async def run():
        await asyncio.wait_for(llm.ainvoke("hi"), timeout=0.5)

    with pytest.raises((asyncio.TimeoutError, TimeoutError, asyncio.CancelledError)):
        asyncio.run(run())
    assert upstream.called == ["gemini"]


# ---- streaming: never fail over once tokens were emitted ----


def _sse(text: str) -> bytes:
    chunk = {"id": "c", "object": "chat.completion.chunk", "created": 0, "model": "m",
             "choices": [{"index": 0, "delta": {"content": text}, "finish_reason": None}]}  # fmt: skip
    return f"data: {json.dumps(chunk)}\n\n".encode()


class _BrokenStream(httpx.SyncByteStream, httpx.AsyncByteStream):
    def __iter__(self):
        yield _sse("Hello ")
        raise httpx.ReadError("connection reset")

    async def __aiter__(self):
        yield _sse("Hello ")
        raise httpx.ReadError("connection reset")


def _stream_ok(request):
    body = _sse("from ") + _sse("groq") + b"data: [DONE]\n\n"
    return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=body)


def test_stream_fails_over_before_first_byte():
    llm, upstream, *_ = make({"gemini": [(429, err("x"), {})], "groq": [(200, _stream_ok, {})]})
    with collect_provider_calls() as calls:
        text = "".join(c.content for c in llm.stream("hi"))
    assert text == "from groq" and upstream.called == ["gemini", "groq"]
    assert calls[0]["streamed"] is True and calls[0]["actual_provider"] == "groq"


def test_no_failover_after_tokens_were_emitted():
    llm, upstream, *_ = make({"gemini": [(200, lambda r: httpx.Response(200, headers={"content-type": "text/event-stream"}, stream=_BrokenStream()), {})]})
    got: list[str] = []
    with pytest.raises(Exception):
        for chunk in llm.stream("hi"):
            got.append(chunk.content)
    assert "".join(got) == "Hello "  # the user saw tokens, so nothing may be regenerated elsewhere
    assert upstream.called == ["gemini"]


def test_stream_is_passed_through_incrementally():
    llm, upstream, *_ = make({"gemini": [(200, _stream_ok, {})]})
    assert [c.content for c in llm.stream("hi") if c.content] == ["from ", "groq"]


# ---- disable switch, paid protection, ollama ----


def test_disable_switch_removes_provider_from_chain_and_blocks_explicit_use(monkeypatch):
    monkeypatch.setenv("PLAYGROUND_DISABLED_PROVIDERS", "Gemini, groq")
    assert resolve_selected_provider(None, None)[0] == "openrouter"
    assert [r.provider for r in failover_meta().active_chain] == ["openrouter"]
    info = {p.id: p for p in list_configured_providers()}["gemini"]
    assert (info.enabled, info.status, info.configured) == (False, "disabled", True)
    with pytest.raises(ProviderError, match="disabled"):
        resolve_selected_provider("gemini", None)
    llm, upstream, *_ = make()
    llm.invoke("hi")
    assert upstream.called == ["openrouter"]


def test_paid_providers_and_ollama_are_never_added_automatically(monkeypatch):
    for name in ("OPENAI_API_KEY", "XAI_API_KEY", "NVIDIA_API_KEY", "CEREBRAS_API_KEY"):
        monkeypatch.setenv(name, "paid-secret-key-1234")
    assert failover_meta().order == ["gemini", "groq", "openrouter"]
    assert [r.provider for r in failover_meta().active_chain] == ["gemini", "groq", "openrouter"]
    for name in KEYS:
        monkeypatch.delenv(name)
    with pytest.raises(ProviderError, match="No configured LLM provider"):
        resolve_selected_provider(None, None)  # only paid keys are present: still refuses to auto-pick them


def test_paid_provider_is_used_only_when_the_operator_names_it(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "paid-secret-key-1234")
    monkeypatch.setenv("LLM_PROVIDER_ORDER", "gemini,openai")
    assert [r.provider for r in failover_meta().active_chain] == ["gemini", "openai"]


def test_openrouter_only_free_models_unless_allowed(monkeypatch):
    with pytest.raises(ProviderError, match="PLAYGROUND_ALLOW_PAID_MODELS"):
        resolve_selected_provider("openrouter", "meta-llama/llama-3.3-70b-instruct")
    monkeypatch.setenv("OPENROUTER_MODEL", "meta-llama/llama-3.3-70b-instruct")
    info = {p.id: p for p in list_configured_providers()}["openrouter"]
    assert info.default_model == "google/gemma-4-31b-it:free"  # paid env override ignored
    assert all(m.endswith(":free") for m in info.supported_models)
    monkeypatch.setenv("PLAYGROUND_ALLOW_PAID_MODELS", "1")
    assert resolve_selected_provider("openrouter", None) == ("openrouter", "meta-llama/llama-3.3-70b-instruct")


def test_ollama_is_local_only_on_hosted_environments(monkeypatch):
    local = {p.id: p for p in list_configured_providers()}["ollama"]
    assert local.configured is True and local.status == "ready"  # local development keeps working
    monkeypatch.setenv("PLAYGROUND_ENV", "production")
    hosted = {p.id: p for p in list_configured_providers()}["ollama"]
    assert (hosted.configured, hosted.status, hosted.missing_env) == (False, "local_only", ["OLLAMA_BASE_URL"])
    with pytest.raises(ProviderError, match="not configured"):
        resolve_selected_provider("ollama", None)
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://ollama.internal:11434/v1")
    assert {p.id: p for p in list_configured_providers()}["ollama"].configured is True
    monkeypatch.delenv("OLLAMA_BASE_URL")
    monkeypatch.delenv("PLAYGROUND_ENV")
    monkeypatch.setenv("RENDER", "true")
    assert {p.id: p for p in list_configured_providers()}["ollama"].status == "local_only"


def test_failover_switch_off_keeps_auto_mode_single_provider(monkeypatch):
    monkeypatch.setenv("PLAYGROUND_FAILOVER", "off")
    llm, upstream, _, _, active = make({"gemini": [(429, err("x"), {})]})
    assert active is False and failover_meta().enabled is False and len(failover_meta().active_chain) == 1
    with pytest.raises(openai.RateLimitError):
        llm.invoke("hi")
    assert set(upstream.called) == {"gemini"}


def test_no_provider_message_names_keys_and_backend_environment(monkeypatch):
    for name in KEYS:
        monkeypatch.delenv(name)
    with pytest.raises(ProviderError) as caught:
        resolve_selected_provider(None, None)
    msg = str(caught.value)
    for needle in ("GEMINI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "Render", "not in Vercel"):
        assert needle in msg


# ---- secrets, schemas, eval defaults ----


def test_no_secret_leaks_into_errors_records_logs_or_meta(caplog):
    caplog.set_level(logging.DEBUG)
    body = err("bad key gm-secret-key-0001 at https://user:hunter2@example.com/v1?key=gm-secret-key-0001 Bearer abc.def.ghi")
    llm, upstream, *_ = make({"gemini": [(429, body, {})], "groq": [(400, body, {})]})
    with collect_provider_calls() as calls, pytest.raises(openai.BadRequestError) as caught:
        llm.invoke("hi")
    blob = " ".join([str(caught.value), json.dumps(calls, default=str), caplog.text, json.dumps(failover_meta().model_dump()),
                     json.dumps([p.model_dump() for p in list_configured_providers()])])  # fmt: skip
    for secret in (*KEYS.values(), "hunter2", "abc.def.ghi", "authorization", "Authorization: Bearer"):
        assert secret not in blob
    assert "user:hunter2@" not in redact_secrets("see https://user:hunter2@example.com/x")


def test_connection_error_message_is_sanitised():
    llm, *_ = make({"gemini": [(200, httpx.ConnectError("failed https://u:pw@gemini.example/x?key=gm-secret-key-0001"), {})],
                    "groq": [(200, httpx.ConnectError("no route"), {})], "openrouter": [(200, httpx.ConnectError("no route"), {})]})  # fmt: skip
    with collect_provider_calls() as calls, pytest.raises(openai.RateLimitError):
        llm.invoke("hi")
    assert "gm-secret-key-0001" not in json.dumps(calls) and "pw@" not in json.dumps(calls)


def test_provider_info_and_meta_shapes_are_additive():
    info = list_configured_providers()[0]
    dumped = info.model_dump()
    assert {"id", "configured", "missing_env", "default_model", "supported_models", "verified_in_repo"} <= set(dumped)
    assert {"enabled", "status", "free_tier", "last_error_kind"} <= set(dumped)
    assert "not a live check" in type(info).model_fields["status"].description.lower()
    assert set(failover_meta().model_dump()) == {"enabled", "order", "active_chain"}


def test_meta_endpoint_includes_failover(monkeypatch):
    from archagenticrag.playground import server

    monkeypatch.setattr(server, "probe_qdrant_server", lambda: (False, []))
    meta = server.playground_meta().model_dump()
    assert meta["failover"]["order"] == ["gemini", "groq", "openrouter"]
    assert meta["failover"]["active_chain"][0] == {"provider": "gemini", "model": "gemini-3.6-flash"}


def test_eval_defaults_are_unchanged():
    policy = RetryPolicy()
    assert (policy.max_retries_per_provider, policy.retry_backoff_s, policy.max_retry_after_s) == (1, 2.0, 10.0)
    assert (policy.backoff_multiplier, policy.jitter, policy.deadline_s, policy.max_total_attempts) == (1.0, 0.0, None, None)
    assert not (policy.rich_records or policy.sanitize_errors or policy.stream_passthrough or policy.failover_on_misconfig)
    llm = chat_model("groq", "openai/gpt-oss-120b", 0)  # eval/graph single mode: SDK default retries, as before
    assert llm.root_client.max_retries == 6


def test_eval_transport_keeps_record_shape_and_touches_no_cooldown_state():
    clock = Clock()
    client, _ = _transport(RetryPolicy(max_retries_per_provider=0), {"groq": [(429, err("x"), {})]}, clock)
    with collect_provider_calls() as calls:
        _post(client)
    assert set(calls[0]) == {
        "role", "primary_provider", "primary_model", "actual_provider", "actual_model", "fallback_used",
        "fallback_reason", "outcome", "attempts", "usage", "timestamp",
    }  # fmt: skip
    assert set(calls[0]["attempts"][0]) == {
        "provider", "model", "attempt", "timestamp", "latency_s", "status_code", "error_type", "retry_after_s",
        "daily_quota", "message",
    }  # fmt: skip
    assert COOLDOWNS.remaining("groq") == 0 and COOLDOWNS.last_error_kind("groq") is None


def test_default_registry_values_are_hosted_free_models():
    assert pg._MODEL_ENV["openrouter"][1][0].endswith(":free")
    assert pg.DEFAULT_FAILOVER_ORDER == ("gemini", "groq", "openrouter")


def test_timeout_moves_on_without_retry_and_cools_the_provider():
    timeout = [(200, httpx.ReadTimeout("slow"), {})]
    llm, upstream, clock, registry, _ = make({"gemini": timeout})
    with collect_provider_calls() as calls:
        llm.invoke("hi")
        llm.invoke("hi")
    assert upstream.called == ["gemini", "groq", "groq"]  # one try, then skipped while cooling down
    assert calls[0]["attempts"][0]["error_type"] == "TIMEOUT" and registry.remaining("gemini") > 0


def test_eval_policy_still_surfaces_a_bad_key_on_a_later_route():
    client, _ = _transport(
        RetryPolicy(max_retries_per_provider=0),
        {"gemini": [(429, err("x"), {})], "groq": [(401, err("bad key"), {})]},
        Clock(),
        first=[Route("gemini", "g", "https://generativelanguage.googleapis.com/v1beta/openai", KEYS["GEMINI_API_KEY"])],
    )
    assert _post(client).status_code == 401


def test_compare_respects_the_failover_switch(monkeypatch):
    from archagenticrag.playground import strategies
    from archagenticrag.playground.schemas import CompareRequest

    seen = []

    def fake_run(req, **_):
        seen.append(req.enable_fallback)
        raise RuntimeError("stop here")

    monkeypatch.setattr(strategies, "run_strategy", fake_run)
    for switch, expected in (("off", False), ("", True)):
        monkeypatch.setenv("PLAYGROUND_FAILOVER", switch) if switch else monkeypatch.delenv("PLAYGROUND_FAILOVER")
        with contextlib.suppress(Exception):
            strategies.compare_strategies(CompareRequest(query="q", strategies=["naive"]))
        assert seen[-1] is expected


def test_ignored_paid_model_is_logged(monkeypatch, caplog):
    monkeypatch.setenv("OPENROUTER_MODEL", "vendor/paid")
    monkeypatch.delenv("PLAYGROUND_ALLOW_PAID_MODELS", raising=False)
    models, _ = pg._models_for("openrouter")
    assert "vendor/paid" not in models and "OPENROUTER_MODEL is ignored" in caplog.text
