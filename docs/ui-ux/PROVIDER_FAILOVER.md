# Playground provider failover

Automatic, recorded failover between free-tier LLM providers for the playground backend
(`src/archagenticrag/playground/providers.py`). It **extends** the opt-in fallback transport in
`src/archagenticrag/provider_fallback.py` (see `docs/MULTI-PROVIDER-FALLBACK.md`); there is no second engine.
Eval runs are unaffected: every new `RetryPolicy` field defaults to "off", the eval record shape is
byte-identical (pinned by tests), and `COOLDOWNS` is only used when a transport is given one.

## Behaviour

| Request | Chain |
|---|---|
| `provider` null/empty (auto) | enabled + credentialed providers of the order below, failover on |
| `provider` set | that provider only |
| `provider` set + `enable_fallback: true` | that provider, then `fallback_providers` if given, else the default chain |

Default order: **gemini → groq → openrouter**. `LLM_PROVIDER_ORDER` replaces the order; `LLM_PROVIDER` is
moved to the front. Paid providers (openai, xai, nvidia, cerebras, ...) and Ollama are never added
automatically; they take part only if named in `LLM_PROVIDER` / `LLM_PROVIDER_ORDER` (or in an explicit
`fallback_providers`). OpenRouter accepts only model ids ending `:free` unless `PLAYGROUND_ALLOW_PAID_MODELS`
is truthy (a paid `OPENROUTER_MODEL` is ignored otherwise).

What fails over (per attempt, no generation has happened yet):

| Condition | Action |
|---|---|
| 429, rate/quota text, 413 "tokens per minute" | next provider immediately (Retry-After feeds the cooldown); last provider: one bounded retry |
| 500/502/503, 408/504, connection error | retry same provider once (exponential backoff + jitter), then next |
| timeout | next provider at once |
| 400/413/422 invalid request, context length | **no failover**; surfaced |
| 401/403 (bad key), 404 (bad model) | recorded as `authentication_error`/`model_not_found`; in a multi-provider chain moves to the next provider (nothing was generated, so it is safe) and cools the provider for 5 min so the bad key is not hammered; a single-provider chain surfaces the error |

Limits: `max_retries_per_provider=1`; backoff `0.5s * 2^n`, jitter in [0.5x, 1x], capped 4s; a
`Retry-After` above 5s is not waited for; overall deadline `1.5 x timeout_s` per request, each attempt capped
at `timeout_s` and at the remaining deadline (via the httpx timeout extension). Attempts stop at once when
the caller cancels (`cancel_scope(event)` in `run_strategy`, or asyncio cancellation). The OpenAI/LangChain
SDK retries are set to 0 for these clients so they cannot multiply ours. The LLM call budget
(`BudgetAndUsageCallback`) counts one call per LangChain invocation, however many HTTP attempts it took.

Cooldown: a process-local, thread-safe registry (`COOLDOWNS`). A 429 cools the provider for `Retry-After`
(capped 15 min), 60 s without it, 15 min for daily quota. Cooling providers are skipped (recorded as
`cooling_down`); if all are cooling, the one recovering first is probed once. It is per process (per
Render instance) and lost on restart.

Streaming: the transport commits to a provider when the first body bytes arrive and then passes the stream
through. Failover is possible only before that; a stream that breaks after tokens were emitted is **never**
re-generated elsewhere. Because LangChain's retry is off, the client sees the error.

Nothing is silent: every request appends a record to `usage.provider_calls`, and a swap adds a
`warnings` entry per route ("Provider failover: gemini could not answer, so groq (...) answered 4 calls.").
`provider_used`/`model_used` stay the *primary* chosen; the answering provider is `actual_provider`.

A timeout moves to the next provider without a retry, because a retry would use up the request budget.
A provider that timed out or stayed unavailable is skipped for 45 seconds.

The budget for one LLM call is 1.5 times the request timeout. If two providers hang in the same call,
it can run out before the third is tried; the next call then skips both.

## API (additive only)

`GET /api/playground/meta`:

```jsonc
"providers": [{ /* existing fields, plus: */
  "enabled": true,
  "status": "ready" | "missing_credentials" | "disabled" | "cooling_down" | "local_only",
  "free_tier": true,
  "last_error_kind": null | "rate_limit" | "authentication_error" | ...   // category only
}],
"failover": { "enabled": true, "order": ["gemini","groq","openrouter"],
              "active_chain": [{ "provider": "gemini", "model": "gemini-3.6-flash" }, ...] }
```

`status: "ready"` means credentials are present in the backend environment. It is **not** a live check:
a ready provider can still be rate limited, out of quota or down. Ollama on a hosted environment
(`PLAYGROUND_ENV=production`, `RENDER`, `VERCEL`, ...) without `OLLAMA_BASE_URL` reports
`configured=false`, `status="local_only"`; local development behaves as before.

`usage.provider_calls[]` (one per LLM request; keys marked * are new):

```jsonc
{ "role":"generator", "primary_provider":"gemini", "primary_model":"...", "actual_provider":"groq",
  "actual_model":"...", "fallback_used":true, "fallback_reason":"RATE_LIMIT", "outcome":"success|error|PROVIDER_EXHAUSTED",
  "usage":{...}|null, "timestamp":"...",
  "provider"*, "model"*,            // answering provider, or the last one tried on failure
  "status"*:"success|failed|exhausted", "error_kind"*: null|"rate_limit"|..., "latency_ms"*, "attempt"*: <attempts made>,
  "failed_over"*, "streamed"*, "deadline_exceeded"*?,
  "attempts":[{ "provider","model","attempt","timestamp","latency_s","status_code","error_type","retry_after_s","daily_quota",
                "message"(category only), "outcome"*:"success|error|skipped", "error_kind"*, "latency_ms"* }] }
```

Errors are sanitised: error bodies and messages are replaced by a category ("groq rejected the request:
invalid_request (HTTP 400)"); keys, `Authorization` headers and URLs with credentials never reach responses,
records or logs (logs carry provider, model, category and status code only). Exhaustion surfaces as
`RateLimitError: PROVIDER_EXHAUSTED: every generator provider failed (gemini:RATE_LIMIT, ...)`.
With no credentials the message names `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY` and says to set
them in the backend service environment (Render), not Vercel.

## Environment variables

**Render (Python backend)**

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY` | credentials (secret); at least one |
| `GEMINI_MODEL`, `GROQ_MODEL`, `OPENROUTER_MODEL` | model override (OpenRouter: `:free` unless paid allowed) |
| `PLAYGROUND_DISABLED_PROVIDERS` | comma list of provider ids to switch off |
| `PLAYGROUND_FAILOVER` | `off`/`0`/`false` disables automatic failover (default on) |
| `PLAYGROUND_ALLOW_PAID_MODELS` | truthy allows non-`:free` OpenRouter ids |
| `LLM_PROVIDER`, `LLM_PROVIDER_ORDER` | preferred first provider / replacement order |
| `OLLAMA_BASE_URL` | enables Ollama on a hosted environment |
| `PLAYGROUND_ENV`, `PLAYGROUND_API_TOKEN`, ... | existing playground settings |

**Vercel (simulator-ui)**: only `SIMULATOR_API_URL`, `PLAYGROUND_API_TOKEN`, and optionally `BFF_RATE_LIMIT_RPM`.
Never set provider keys there.

## Default models (verified 2026-12-28)

| Provider | Defaults | Source |
|---|---|---|
| Gemini | `gemini-3.6-flash`, `gemini-3.5-flash-lite` (stable, free tier) | https://aistudio.google.com/docs/models, /docs/deprecations, /docs/pricing |
| Groq | `openai/gpt-oss-120b`, `llama-3.3-70b-versatile` (both listed as production, unchanged) | https://console.groq.com/docs/models |
| OpenRouter | `google/gemma-4-31b-it:free`, `google/gemma-4-26b-a4b-it:free` | https://openrouter.ai/api/v1/models (public list, fetched with no key) |

Stale defaults replaced (playground registry only; eval configs untouched): Gemini `gemini-2.5-flash` and
`gemini-2.0-flash` (deprecated; 2.0 shut down 2026-06-01, 2.5 routed to a replacement from 2026-12-01) and
OpenRouter `meta-llama/llama-3.3-70b-instruct:free` (no longer listed). OpenRouter `:free` models change often:
re-check the list and use `OPENROUTER_MODEL` if a default disappears. Gemini's OpenAI-compatible endpoint
(`.../v1beta/openai/`) accepting the new ids was not live-tested.

## Test status

Mocked-tested (`tests/playground/test_provider_failover.py`, `httpx.MockTransport`, injected clock/sleep,
no network): adapter URL/auth/model per provider; order, auto/explicit/enable_fallback chains; failover on
429, daily quota, 500/502/503/504/408, connect error, timeout; no failover on 400/422/context length;
401/403/404 handling; Retry-After (honoured, above cap, cooldown); exponential backoff, jitter bounds, cap;
deadline and attempt ceiling; cooldown, probe-when-all-cooling, thread safety; cancellation (sync, backoff,
asyncio); streaming before/after first token; exhaustion error; no duplicate generation; call budget;
disable switch; paid/ollama protection; no secret leakage; unchanged eval defaults and record shape.

**Not live-tested** (no quota spent): real Gemini/Groq/OpenRouter responses, real 429/Retry-After formats,
real SSE framing of failures inside an HTTP-200 stream (those are not detected), and real timeout behaviour
of httpx against a slow provider. `status: ready` is credentials-only.

## Live verification (2026-12-28)

Real calls, one generation each, free models only (details and evidence:
[LIVE_PROVIDER_VERIFICATION_REPORT.md](LIVE_PROVIDER_VERIFICATION_REPORT.md)).

- Groq `openai/gpt-oss-120b`: HTTP 200, answer returned (1.9 s with `max_tokens` 256).
- Gemini `gemini-3.6-flash`: 20 s timeout once, then HTTP 200 at 23.8 s. The playground default timeout is 45 s.
- OpenRouter `google/gemma-4-31b-it:free`: HTTP 429 "temporarily rate-limited" upstream. The model ID is accepted.
- Gemini with an invalid key: **HTTP 400** `INVALID_ARGUMENT`. The adapter classifies it as `invalid_request`,
  so it is NOT failed over. Known gap. Proposed fix: classify this 400 body as `authentication_error`
  (needs approval).

Live failover (real 429/5xx from a provider) was NOT RUN; scenarios are mocked and pass (109 tests).
Deployed Render service: NOT verified (no access; owner action).
