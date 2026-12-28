"""Reuse wrapper around ``archagenticrag.providers``, ``provider_fallback``, and ``pricing``.

Never duplicates provider clients or hardcodes API keys.
Enforces request timeouts, max_tokens, bounded call budgets, and token usage tracking.
"""

from __future__ import annotations

from datetime import date
import logging
import os
import re
import threading
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from langchain_core.callbacks import BaseCallbackHandler, UsageMetadataCallbackHandler
from langchain_core.outputs import LLMResult

from archagenticrag.evaluation.pricing import load_price_book, run_cost
from archagenticrag.playground.schemas import FailoverInfo, FailoverRoute, ProviderInfo, UsageSummary
from archagenticrag.provider_fallback import COOLDOWNS, CooldownRegistry, FallbackTransport, RetryPolicy, Route
from archagenticrag.providers import (
    PROVIDERS,
    ProviderError,
    chat_model,
    missing_settings,
    resolve,
)

# Load repo .env without overriding existing environment variables and never printing values.
_REPO_ROOT = Path(__file__).resolve().parents[3]
load_dotenv(_REPO_ROOT / ".env", override=False)

_PRICING_PATH = _REPO_ROOT / "eval" / "pricing.yaml"

# Model id env keys (non-secret) and documented defaults used only when no env override is set.
# Defaults for gemini/groq/openrouter were re-verified against the providers' own documentation on
# 2026-12-28 (sources in docs/ui-ux/PROVIDER_FAILOVER.md). Only the playground reads this table.
_MODEL_ENV: dict[str, tuple[str, list[str], bool]] = {
    "groq": ("GROQ_MODEL", ["openai/gpt-oss-120b", "llama-3.3-70b-versatile"], True),
    "gemini": ("GEMINI_MODEL", ["gemini-3.6-flash", "gemini-3.5-flash-lite"], True),
    "nvidia": ("NVIDIA_MODEL", ["meta/llama-3.1-70b-instruct"], False),
    "openrouter": ("OPENROUTER_MODEL", ["google/gemma-4-31b-it:free", "google/gemma-4-26b-a4b-it:free"], True),
    "openai": ("OPENAI_MODEL", ["gpt-4o-mini"], False),
    "cerebras": ("CEREBRAS_MODEL", ["llama-3.3-70b"], False),
    "sambanova": ("SAMBANOVA_MODEL", ["Meta-Llama-3.3-70B-Instruct"], False),
    "xai": ("XAI_MODEL", ["grok-2-latest"], False),
    "cloudflare": ("CLOUDFLARE_MODEL", ["@cf/meta/llama-3.1-8b-instruct"], False),
    "ollama": ("OLLAMA_MODEL", ["llama3.2"], False),
}

# Automatic failover order (free tiers only). Paid providers and Ollama are never added unless the
# operator names them in LLM_PROVIDER / LLM_PROVIDER_ORDER.
DEFAULT_FAILOVER_ORDER: tuple[str, ...] = ("gemini", "groq", "openrouter")
# Providers whose free tier / free models were confirmed in their documentation.
_FREE_TIER = frozenset({"gemini", "groq", "openrouter"})
_HOSTED_ENV_MARKERS = ("RENDER", "RENDER_SERVICE_ID", "VERCEL", "FLY_APP_NAME", "K_SERVICE", "DYNO", "RAILWAY_ENVIRONMENT")
_FALSY = {"0", "false", "no", "off", ""}

# Retry/failover limits for the playground (the eval defaults in provider_fallback stay untouched).
logger = logging.getLogger(__name__)
_PLAYGROUND_RETRIES_PER_PROVIDER = 1
_PLAYGROUND_BACKOFF_S = 0.5
_PLAYGROUND_MAX_RETRY_AFTER_S = 5.0
_PLAYGROUND_FAILURE_COOLDOWN_S = 45.0  # a provider that timed out or stayed down is not tried first again at once
_DEADLINE_FACTOR = 1.5  # overall budget = timeout_s * 1.5; each attempt is capped at timeout_s


def _truthy(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() not in _FALSY


def disabled_providers() -> set[str]:
    """Provider ids switched off by PLAYGROUND_DISABLED_PROVIDERS (comma separated)."""
    return {p.strip().lower() for p in os.environ.get("PLAYGROUND_DISABLED_PROVIDERS", "").split(",") if p.strip()}


def failover_enabled() -> bool:
    """Automatic failover switch (PLAYGROUND_FAILOVER=off disables it; default on)."""
    raw = os.environ.get("PLAYGROUND_FAILOVER")
    return True if raw is None else raw.strip().lower() not in {"0", "false", "no", "off"}


def paid_models_allowed() -> bool:
    return _truthy("PLAYGROUND_ALLOW_PAID_MODELS")


def is_hosted_environment() -> bool:
    """True on a hosted deployment (production env name or a platform marker), where localhost is not Ollama."""
    name = (os.environ.get("PLAYGROUND_ENV") or os.environ.get("APP_ENV") or os.environ.get("ENVIRONMENT") or "").strip().lower()
    if name in {"production", "prod"}:
        return True
    return any(_truthy(marker) for marker in _HOSTED_ENV_MARKERS)


def _ollama_local_only() -> bool:
    return is_hosted_environment() and not os.environ.get("OLLAMA_BASE_URL", "").strip()


def failover_order() -> list[str]:
    """Provider order for automatic mode.

    ``LLM_PROVIDER_ORDER`` replaces the default order; ``LLM_PROVIDER`` is moved to the front. Only
    providers named here (or in the default free order) can ever be chosen automatically.
    """
    env_order = [p.strip().lower() for p in os.environ.get("LLM_PROVIDER_ORDER", "").split(",") if p.strip()]
    head = os.environ.get("LLM_PROVIDER", "").strip().lower()
    out: list[str] = []
    for pid in ([head] if head else []) + (env_order or list(DEFAULT_FAILOVER_ORDER)):
        if pid in PROVIDERS and pid not in out:
            out.append(pid)
    return out


_PREFIX_SECRET_PATTERNS = (
    re.compile(r"(Bearer\s+)[A-Za-z0-9._+/=-]+", re.IGNORECASE),
    re.compile(r"([?&](?:api[_-]?key|key|token)=)[^&\s'\"]+", re.IGNORECASE),
    re.compile(r"(://[^/\s:@]+:)[^@\s/]+(?=@)"),  # user:password@host in URLs
)

_FULL_SECRET_PATTERNS = (
    re.compile(r"\b(gsk_[A-Za-z0-9_-]{8,})"),
    re.compile(r"\b(AIza[0-9A-Za-z_-]{12,})"),
    re.compile(r"\b(sk-or-v1-[A-Za-z0-9_-]{12,})"),
    re.compile(r"\b(sk-ant-[A-Za-z0-9_-]{12,})"),
    re.compile(r"\b(sk-[A-Za-z0-9_-]{12,})"),
    re.compile(r"\b(nvapi-[A-Za-z0-9_-]{12,})"),
    re.compile(r"\b(xai-[A-Za-z0-9_-]{12,})"),
    re.compile(r"\b(csk-[A-Za-z0-9_-]{12,})"),
)

# Retained for callers inspecting the combined pattern tuple.
_SECRET_PATTERNS = _FULL_SECRET_PATTERNS + _PREFIX_SECRET_PATTERNS

_SECRET_ENV_RE = re.compile(r"(?:KEY|TOKEN|SECRET|PASSWORD)$", re.IGNORECASE)


def redact_secrets(text: Any, max_len: int = 320) -> str:
    """Scrub likely API tokens/keys and configured secret env values from error strings."""
    s = str(text or "")
    for pat in _FULL_SECRET_PATTERNS:
        s = pat.sub("[REDACTED]", s)
    for pat in _PREFIX_SECRET_PATTERNS:
        s = pat.sub(r"\1[REDACTED]", s)
    for env_name, env_val in os.environ.items():
        if _SECRET_ENV_RE.search(env_name) and env_val and len(env_val) >= 8 and env_val in s:
            s = s.replace(env_val, "[REDACTED]")
    if len(s) > max_len:
        s = s[: max_len - 3] + "..."
    return s


class CallBudgetExceededError(RuntimeError):
    """Raised when a workflow exceeds its configured LLM call budget."""


class BudgetAndUsageCallback(BaseCallbackHandler):
    """Tracks LLM call count, enforces a hard call ceiling, and captures usage if provided."""

    def __init__(self, max_calls: int = 16, model_label: str = "unknown") -> None:
        super().__init__()
        self.max_calls = max_calls
        self.model_label = model_label
        self.calls = 0
        self._lock = threading.Lock()
        self.usage_handler = UsageMetadataCallbackHandler()
        self._fallback_usage: dict[str, dict[str, int]] = {}

    def on_llm_start(self, serialized: dict[str, Any], prompts: list[str], **kwargs: Any) -> None:
        with self._lock:
            if self.calls >= self.max_calls:
                raise CallBudgetExceededError(
                    f"LLM call budget exceeded ({self.max_calls} calls max for this run)."
                )
            self.calls += 1

    def on_chat_model_start(
        self, serialized: dict[str, Any], messages: list[list[Any]], **kwargs: Any
    ) -> None:
        with self._lock:
            if self.calls >= self.max_calls:
                raise CallBudgetExceededError(
                    f"LLM call budget exceeded ({self.max_calls} calls max for this run)."
                )
            self.calls += 1

    def on_llm_end(self, response: LLMResult, **kwargs: Any) -> None:
        self.usage_handler.on_llm_end(response, **kwargs)
        # Some chat models expose usage_metadata without response_metadata.model_name
        for gen_list in response.generations or []:
            for gen in gen_list:
                msg = getattr(gen, "message", None)
                meta = getattr(msg, "usage_metadata", None) if msg is not None else None
                if isinstance(meta, dict):
                    resp_meta = getattr(msg, "response_metadata", None) or {}
                    mname = str(resp_meta.get("model_name") or resp_meta.get("model") or self.model_label)
                    bucket = self._fallback_usage.setdefault(
                        mname, {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0}
                    )
                    inp = int(meta.get("input_tokens", 0) or 0)
                    outp = int(meta.get("output_tokens", 0) or 0)
                    tot = int(meta.get("total_tokens", inp + outp) or (inp + outp))
                    bucket["input_tokens"] += inp
                    bucket["output_tokens"] += outp
                    bucket["total_tokens"] += tot

    def usage_by_model(self) -> dict[str, dict[str, int]]:
        raw = self.usage_handler.usage_metadata or {}
        out: dict[str, dict[str, int]] = {}
        for model_name, meta in raw.items():
            inp = int(meta.get("input_tokens", 0) or 0)
            outp = int(meta.get("output_tokens", 0) or 0)
            tot = int(meta.get("total_tokens", inp + outp) or (inp + outp))
            out[str(model_name)] = {
                "input_tokens": inp,
                "output_tokens": outp,
                "total_tokens": tot,
            }
        return out or dict(self._fallback_usage)


def _models_for(name: str) -> tuple[list[str], bool]:
    env_key, defaults, verified = _MODEL_ENV.get(name, (f"{name.upper()}_MODEL", [], False))
    env_model = os.environ.get(env_key, "").strip()
    supported: list[str] = []
    if env_model:
        supported.append(env_model)
    for m in defaults:
        if m not in supported:
            supported.append(m)
    if name == "openrouter" and not paid_models_allowed():
        # Paid-model protection: only ':free' ids unless PLAYGROUND_ALLOW_PAID_MODELS is truthy.
        if env_model and not env_model.endswith(":free"):
            logger.warning("%s is ignored: not a ':free' model and PLAYGROUND_ALLOW_PAID_MODELS is not set", env_key)
        supported = [m for m in supported if m.endswith(":free")]
    return supported, verified


def list_configured_providers(registry: CooldownRegistry | None = None) -> list[ProviderInfo]:
    """Return every registered provider from ``archagenticrag.providers.PROVIDERS``.

    Reports configuration status using missing env var *names* only (never secret values).
    ``status`` reflects credentials and local switches, not a live health check.
    """
    registry = registry or COOLDOWNS
    disabled = disabled_providers()
    infos: list[ProviderInfo] = []
    for name in PROVIDERS:
        missing = missing_settings(name)
        local_only = name == "ollama" and _ollama_local_only()
        if local_only:
            missing = ["OLLAMA_BASE_URL"]
        configured = len(missing) == 0
        enabled = name not in disabled
        supported, verified = _models_for(name)
        if not enabled:
            status = "disabled"
        elif local_only:
            status = "local_only"
        elif not configured:
            status = "missing_credentials"
        elif registry.remaining(name) > 0:
            status = "cooling_down"
        else:
            status = "ready"
        infos.append(
            ProviderInfo(
                id=name,
                configured=configured,
                missing_env=missing,
                default_model=supported[0] if supported else None,
                supported_models=supported,
                verified_in_repo=verified,
                enabled=enabled,
                status=status,
                free_tier=name in _FREE_TIER,
                last_error_kind=registry.last_error_kind(name),
            )
        )
    # Show configured cloud providers first, then unconfigured / ollama
    priority = {"gemini": 0, "groq": 1, "openrouter": 2, "nvidia": 3, "openai": 4, "ollama": 99}
    infos.sort(key=lambda p: (0 if (p.configured and p.id != "ollama") else 1, priority.get(p.id, 50), p.id))
    return infos


def _usable(info: ProviderInfo | None) -> bool:
    return bool(info and info.configured and info.enabled and info.default_model)


def _no_provider_error() -> ProviderError:
    return ProviderError(
        "No configured LLM provider found. Set GEMINI_API_KEY, GROQ_API_KEY or OPENROUTER_API_KEY in the "
        "backend service environment (for example the Render service's Environment tab, or .env for local "
        "development), not in Vercel. Providers listed in PLAYGROUND_DISABLED_PROVIDERS are ignored."
    )


def resolve_selected_provider(
    provider: str | None = None,
    model: str | None = None,
) -> tuple[str, str]:
    """Validate and return ``(provider_id, model_id)`` from configured supported models.

    Refuses unknown, unconfigured or disabled providers, or unsupported models when explicitly passed.
    With no provider the first usable provider of :func:`failover_order` is used (never Ollama or a
    paid provider unless the operator named it in ``LLM_PROVIDER`` / ``LLM_PROVIDER_ORDER``).
    """
    infos = {p.id: p for p in list_configured_providers()}

    if provider and provider.strip():
        pid = provider.strip().lower()
        info = infos.get(pid)
        if info is None:
            raise ProviderError(f"Unknown provider {provider!r}; known: {sorted(infos)}")
        if not info.enabled:
            raise ProviderError(f"Provider {pid!r} is disabled by PLAYGROUND_DISABLED_PROVIDERS")
        if not info.configured:
            raise ProviderError(
                f"Provider {pid!r} is not configured; missing env var(s): {info.missing_env}"
            )
        if model:
            mid = model.strip()
            if info.supported_models and mid not in info.supported_models:
                raise ProviderError(_unsupported_model_message(mid, pid, info))
            return pid, mid
        if not info.default_model:
            raise ProviderError(f"No default model configured for provider {pid!r}")
        return pid, info.default_model

    candidates = [pid for pid in failover_order() if _usable(infos.get(pid))]
    if not candidates:
        raise _no_provider_error()
    if model:
        mid = model.strip()
        for pid in candidates:
            if mid in infos[pid].supported_models:
                return pid, mid
        first = infos[candidates[0]]
        raise ProviderError(_unsupported_model_message(mid, first.id, first))
    first = infos[candidates[0]]
    return first.id, first.default_model  # type: ignore[return-value]


def _unsupported_model_message(model: str, provider: str, info: ProviderInfo) -> str:
    hint = ""
    if provider == "openrouter" and not model.endswith(":free") and not paid_models_allowed():
        hint = " (OpenRouter models must end with ':free' unless PLAYGROUND_ALLOW_PAID_MODELS is set)"
    return f"Model {model!r} is not in supported configured models for {provider!r}: {info.supported_models}{hint}"


def plan_failover_chain(
    primary: tuple[str, str],
    *,
    failover: bool,
    fallback_providers: list[dict[str, str]] | None = None,
) -> list[tuple[str, str]]:
    """Ordered ``(provider, model)`` chain, ``primary`` first.

    ``failover`` False gives the primary alone. Otherwise explicit ``fallback_providers`` entries are
    used when given, else the default chain (enabled, credentialed providers of
    :func:`failover_order`, primary excluded).
    """
    chain = [primary]
    if not failover:
        return chain
    infos = {p.id: p for p in list_configured_providers()}
    seen = {primary[0]}
    if fallback_providers:
        for item in fallback_providers:
            fp = str(item.get("provider", "")).strip().lower()
            fm = str(item.get("model", "")).strip()
            if not fp or not fm or fp in seen:
                continue
            info = infos.get(fp)
            if not _usable(info):
                continue
            if info.supported_models and fm not in info.supported_models:
                raise ProviderError(
                    f"Fallback model {fm!r} is not in supported configured models for {fp!r}: {info.supported_models}"
                )
            seen.add(fp)
            chain.append((fp, fm))
        return chain
    for pid in failover_order():
        info = infos.get(pid)
        if pid in seen or not _usable(info):
            continue
        seen.add(pid)
        chain.append((pid, info.default_model))  # type: ignore[arg-type]
    return chain


def failover_meta() -> FailoverInfo:
    """What automatic mode would use right now (for ``/api/playground/meta``)."""
    infos = {p.id: p for p in list_configured_providers()}
    order = failover_order()
    chain = [FailoverRoute(provider=pid, model=infos[pid].default_model) for pid in order if _usable(infos.get(pid))]  # type: ignore[arg-type]
    if not failover_enabled():
        chain = chain[:1]
    return FailoverInfo(enabled=failover_enabled(), order=order, active_chain=chain)


def playground_retry_policy(timeout_s: float, *, multi_route: bool) -> RetryPolicy:
    return RetryPolicy(
        max_retries_per_provider=_PLAYGROUND_RETRIES_PER_PROVIDER,
        retry_backoff_s=_PLAYGROUND_BACKOFF_S,
        max_retry_after_s=_PLAYGROUND_MAX_RETRY_AFTER_S,
        backoff_multiplier=2.0,
        max_backoff_s=4.0,
        jitter=0.5,
        deadline_s=timeout_s * _DEADLINE_FACTOR,
        attempt_timeout_s=timeout_s,
        max_total_attempts=None,
        switch_on_rate_limit=True,
        switch_on_timeout=True,
        cooldown_failure_s=_PLAYGROUND_FAILURE_COOLDOWN_S,
        failover_on_misconfig=multi_route,
        stream_passthrough=True,
        rich_records=True,
        sanitize_errors=True,
    )


def build_playground_llm(
    *,
    provider: str,
    model: str,
    temperature: float = 0.0,
    max_tokens: int = 512,
    timeout_s: float = 45.0,
    enable_fallback: bool = False,
    fallback_providers: list[dict[str, str]] | None = None,
    auto_mode: bool = False,
    inner_transport: Any = None,
    sleep: Any = None,
    async_sleep: Any = None,
    clock: Any = None,
    rng: Any = None,
    cooldown: CooldownRegistry | None = None,
):
    """Build a LangChain chat model whose requests go through the fallback transport.

    The chain is the primary alone unless ``auto_mode`` (no provider was requested) or
    ``enable_fallback`` is set; every attempt is recorded in ``usage.provider_calls``. The SDK's own
    retries are off, so the transport is the only retry layer. Returns ``(llm, failover_possible)``.
    """
    wanted = (auto_mode and failover_enabled()) or enable_fallback
    chain = plan_failover_chain((provider, model), failover=wanted, fallback_providers=fallback_providers)
    routes: list[Route] = []
    for pid, mid in chain:
        base_url, api_key = resolve(pid)
        routes.append(Route(pid, mid, base_url or "https://api.openai.com/v1", api_key))
    transport = FallbackTransport(
        routes,
        role="generator",
        policy=playground_retry_policy(timeout_s, multi_route=len(routes) > 1),
        inner=inner_transport,
        sleep=sleep,
        async_sleep=async_sleep,
        clock=clock,
        rng=rng,
        cooldown=cooldown if cooldown is not None else COOLDOWNS,
    )
    llm = chat_model(
        provider,
        model,
        temperature=temperature,
        max_tokens=max_tokens,
        transport=transport,
        transport_timeout=timeout_s,
    )
    return llm, len(routes) > 1


def loaded_pricing_count() -> int:
    if not _PRICING_PATH.exists():
        return 0
    try:
        book = load_price_book(_PRICING_PATH)
        return len(book.prices)
    except Exception:
        return 0


def build_usage_summary(
    callback: BudgetAndUsageCallback,
    *,
    provider: str,
    model: str,
    provider_calls: list[dict[str, Any]] | None = None,
) -> UsageSummary:
    """Aggregate token usage and compute list-price cost only if ``eval/pricing.yaml`` has entries."""
    by_model = callback.usage_by_model()

    # Fallback transport records usage per call even if LangChain omitted usage_metadata
    if not by_model and provider_calls:
        for rec in provider_calls:
            u = rec.get("usage")
            if isinstance(u, dict):
                m = str(rec.get("model") or model)
                bucket = by_model.setdefault(m, {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0})
                inp = int(u.get("input_tokens") or u.get("prompt_tokens") or 0)
                outp = int(u.get("output_tokens") or u.get("completion_tokens") or 0)
                bucket["input_tokens"] += inp
                bucket["output_tokens"] += outp
                bucket["total_tokens"] += inp + outp

    if by_model:
        in_tok = sum(v["input_tokens"] for v in by_model.values())
        out_tok = sum(v["output_tokens"] for v in by_model.values())
        tot_tok = sum(v["total_tokens"] for v in by_model.values())
    else:
        in_tok = out_tok = tot_tok = None

    est_cost: float | None = None
    cost_note = "Provider did not report token usage"
    if by_model:
        cost_note = "No published price entry in eval/pricing.yaml (cost unknown, never estimated)"
        if _PRICING_PATH.exists():
            try:
                book = load_price_book(_PRICING_PATH)
                if book.prices:
                    cost_result = run_cost(
                        {m: {"input_tokens": v["input_tokens"], "output_tokens": v["output_tokens"]} for m, v in by_model.items()},
                        book,
                        on=date.today(),
                    )
                    if cost_result and cost_result.get("total") is not None:
                        est_cost = float(cost_result["total"])
                        currency = cost_result.get("currency") or "USD"
                        cost_note = f"Estimated from eval/pricing.yaml list prices ({currency})"
            except Exception:
                pass

    return UsageSummary(
        llm_calls=callback.calls,
        input_tokens=in_tok,
        output_tokens=out_tok,
        total_tokens=tot_tok,
        estimated_cost_usd=est_cost,
        cost_note=cost_note,
        by_model=by_model,
        provider_calls=list(provider_calls or []),
    )
