"""Reuse wrapper around ``archagenticrag.providers``, ``provider_fallback``, and ``pricing``.

Never duplicates provider clients or hardcodes API keys.
Enforces request timeouts, max_tokens, bounded call budgets, and token usage tracking.
"""

from __future__ import annotations

from datetime import date
import os
import re
import threading
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from langchain_core.callbacks import BaseCallbackHandler, UsageMetadataCallbackHandler
from langchain_core.outputs import LLMResult

from archagenticrag.evaluation.pricing import load_price_book, run_cost
from archagenticrag.playground.schemas import ProviderInfo, UsageSummary
from archagenticrag.providers import (
    PROVIDERS,
    FallbackTarget,
    ProviderError,
    ProviderStrategy,
    chat_model,
    missing_settings,
)

# Load repo .env without overriding existing environment variables and never printing values.
_REPO_ROOT = Path(__file__).resolve().parents[3]
load_dotenv(_REPO_ROOT / ".env", override=False)

_PRICING_PATH = _REPO_ROOT / "eval" / "pricing.yaml"

# Model id env keys (non-secret) and documented defaults used only when no env override is set.
_MODEL_ENV: dict[str, tuple[str, list[str], bool]] = {
    "groq": ("GROQ_MODEL", ["openai/gpt-oss-120b", "llama-3.3-70b-versatile"], True),
    "gemini": ("GEMINI_MODEL", ["gemini-2.5-flash", "gemini-2.0-flash"], True),
    "nvidia": ("NVIDIA_MODEL", ["meta/llama-3.1-70b-instruct"], False),
    "openrouter": ("OPENROUTER_MODEL", ["meta-llama/llama-3.3-70b-instruct:free"], False),
    "openai": ("OPENAI_MODEL", ["gpt-4o-mini"], False),
    "cerebras": ("CEREBRAS_MODEL", ["llama-3.3-70b"], False),
    "sambanova": ("SAMBANOVA_MODEL", ["Meta-Llama-3.3-70B-Instruct"], False),
    "xai": ("XAI_MODEL", ["grok-2-latest"], False),
    "cloudflare": ("CLOUDFLARE_MODEL", ["@cf/meta/llama-3.1-8b-instruct"], False),
    "ollama": ("OLLAMA_MODEL", ["llama3.2"], False),
}


_PREFIX_SECRET_PATTERNS = (
    re.compile(r"(Bearer\s+)[A-Za-z0-9._+/=-]+", re.IGNORECASE),
    re.compile(r"([?&](?:api[_-]?key|key|token)=)[^&\s'\"]+", re.IGNORECASE),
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


def list_configured_providers() -> list[ProviderInfo]:
    """Return every registered provider from ``archagenticrag.providers.PROVIDERS``.

    Reports configuration status using missing env var *names* only (never secret values).
    """
    infos: list[ProviderInfo] = []
    for name in PROVIDERS:
        missing = missing_settings(name)
        configured = len(missing) == 0
        env_key, defaults, verified = _MODEL_ENV.get(name, (f"{name.upper()}_MODEL", [], False))
        env_model = os.environ.get(env_key, "").strip()
        supported: list[str] = []
        if env_model:
            supported.append(env_model)
        for m in defaults:
            if m not in supported:
                supported.append(m)
        infos.append(
            ProviderInfo(
                id=name,
                configured=configured,
                missing_env=missing,
                default_model=supported[0] if supported else None,
                supported_models=supported,
                verified_in_repo=verified,
            )
        )
    # Show configured cloud providers first, then unconfigured / ollama
    priority = {"groq": 0, "gemini": 1, "nvidia": 2, "openrouter": 3, "openai": 4, "ollama": 99}
    infos.sort(key=lambda p: (0 if (p.configured and p.id != "ollama") else 1, priority.get(p.id, 50), p.id))
    return infos


def resolve_selected_provider(
    provider: str | None = None,
    model: str | None = None,
) -> tuple[str, str]:
    """Validate and return ``(provider_id, model_id)`` from configured supported models.

    Refuses unknown providers, unconfigured providers, or unsupported models when explicitly passed.
    """
    infos = {p.id: p for p in list_configured_providers()}

    if provider:
        pid = provider.strip().lower()
        info = infos.get(pid)
        if info is None:
            raise ProviderError(f"Unknown provider {provider!r}; known: {sorted(infos)}")
        if not info.configured:
            raise ProviderError(
                f"Provider {pid!r} is not configured; missing env var(s): {info.missing_env}"
            )
        if model:
            mid = model.strip()
            if info.supported_models and mid not in info.supported_models:
                raise ProviderError(
                    f"Model {mid!r} is not in supported configured models for {pid!r}: {info.supported_models}"
                )
            return pid, mid
        if not info.default_model:
            raise ProviderError(f"No default model configured for provider {pid!r}")
        return pid, info.default_model

    # Auto-pick based on LLM_PROVIDER / LLM_PROVIDER_ORDER, never falling back to Ollama unless requested
    order_env = os.environ.get("LLM_PROVIDER_ORDER", "").strip()
    candidates: list[str] = []
    explicit_env = os.environ.get("LLM_PROVIDER", "").strip().lower()
    if explicit_env and explicit_env in infos:
        candidates.append(explicit_env)
    if order_env:
        candidates.extend(p.strip().lower() for p in order_env.split(",") if p.strip())
    candidates.extend(["groq", "gemini", "nvidia", "openrouter", "openai", "cerebras", "sambanova"])

    seen: set[str] = set()
    for pid in candidates:
        if pid in seen:
            continue
        seen.add(pid)
        info = infos.get(pid)
        if info and info.configured and info.default_model:
            if model:
                mid = model.strip()
                if info.supported_models and mid not in info.supported_models:
                    raise ProviderError(
                        f"Model {mid!r} is not in supported configured models for {pid!r}: {info.supported_models}"
                    )
                return pid, mid
            return pid, info.default_model

    raise ProviderError(
        "No configured LLM provider found. Set GROQ_API_KEY, GEMINI_API_KEY, NVIDIA_API_KEY, "
        "or OPENROUTER_API_KEY in .env (or explicitly select Ollama if running locally)."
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
):
    """Build a LangChain chat model via ``archagenticrag.providers.chat_model``.

    Single mode by default (no silent swaps). Opt-in fallback uses ``ProviderStrategy``.
    """
    strategy: ProviderStrategy | None = None
    if enable_fallback and fallback_providers:
        targets: list[FallbackTarget] = []
        seen = {(provider, model)}
        infos = {p.id: p for p in list_configured_providers()}
        for item in fallback_providers:
            fp = str(item.get("provider", "")).strip().lower()
            fm = str(item.get("model", "")).strip()
            if not fp or not fm:
                continue
            if (fp, fm) in seen:
                continue
            if fp not in infos or not infos[fp].configured:
                continue
            if infos[fp].supported_models and fm not in infos[fp].supported_models:
                raise ProviderError(
                    f"Fallback model {fm!r} is not in supported configured models for {fp!r}: {infos[fp].supported_models}"
                )
            seen.add((fp, fm))
            targets.append(FallbackTarget(provider=fp, model=fm))
        if targets:
            strategy = ProviderStrategy(
                mode="fallback",
                fallbacks=targets,
                max_retries_per_provider=1,
                retry_backoff_s=1.0,
                max_retry_after_s=5.0,
                timeout_s=timeout_s,
            )

    llm = chat_model(
        provider,
        model,
        temperature=temperature,
        max_tokens=max_tokens,
        strategy=strategy,
        timeout=timeout_s if strategy is None else None,
        max_retries=2 if strategy is None else None,
    )
    return llm, strategy is not None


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
