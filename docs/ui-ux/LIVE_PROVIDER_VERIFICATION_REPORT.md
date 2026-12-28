# Live provider verification report

Date: 2026-12-28. Branch `feature/archRagUIUXImprove`, HEAD `05b2dc7`, working tree clean at start.
Scope: verify provider adapters and failover. No commit, push, merge, redeploy, secret or Render/Vercel
setting change, and no paid model enabled.

**Verdict: BLOCKED for the deployed service. PARTIAL for live providers. One defect found (Gemini invalid
key is not failed over).**

Test status (per category, as required by AGENTS.md):

| Category | Status | Evidence |
|---|---|---|
| Render deployment and health | BLOCKED | No Render URL, no Render CLI or API access in this environment. |
| Deployed commit / env var names | BLOCKED | Same. |
| Live provider calls (local `.env`, default models) | PASS for Groq and Gemini (after retry), PASS-with-caveat for OpenRouter (upstream 429) | Section 2. |
| Failover, mocked | PASS (109 tests) | `tests/playground/test_provider_failover.py` + `tests/test_provider_fallback.py`. |
| Failover, live | NOT RUN | Real 429/5xx would need quota-burning load; not induced. |
| Application-level RAG (5 architectures) | BLOCKED | Docker down, Qdrant unavailable, no deployed backend reachable. |
| Frontend-to-backend, streaming, browser key exposure | BLOCKED on deployed; earlier local evidence only (see FINAL report) | |

## 1. Deployment verification

- Render service: **not inspected**. This environment has no Render access and no backend URL is recorded in
  the repo (only `<your-render-service>` placeholders in `docs/deployment/`).
- Required env names (not values): `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`. Optional:
  `GEMINI_MODEL`, `GROQ_MODEL`, `OPENROUTER_MODEL`, `LLM_PROVIDER`, `LLM_PROVIDER_ORDER`,
  `PLAYGROUND_DISABLED_PROVIDERS`, `PLAYGROUND_ALLOW_PAID_MODELS` (default off).
- Note: the local `.env` sets `OPENROUTER_MODEL=nvidia/nemotron-3-super-120b-a12b:free` and `LLM_PROVIDER_ORDER=gemini,groq,nvidia`.
  Local config is not Render config. Render's values are unknown here.

## 2. Provider connectivity (live, real calls)

Method: the app's own adapter `archagenticrag.providers.chat_model` (the function playground uses), with
`max_retries=0`, prompt "Reply with exactly: OK", and a small timeout. No keys printed. Errors passed through
`redact_secrets`. Each call is one generation, so quota use is small.

| Provider | Model | Attempt | HTTP | Latency | Outcome |
|---|---|---|---|---|---|
| gemini | gemini-3.6-flash | 1 (timeout 20 s) | none | 21.5 s | client timeout |
| gemini | gemini-3.6-flash | 2 (timeout 45 s, max_tokens 64) | 200 | 23.8 s | success, content "OK" |
| groq | openai/gpt-oss-120b | 1 (max_tokens 16) | 200 | 0.5 s | success, but empty content (reasoning used the 16-token budget) |
| groq | openai/gpt-oss-120b | 2 (max_tokens 256) | 200 | 1.9 s | success, content "OK" |
| openrouter | google/gemma-4-31b-it:free | 1 (max_tokens 16) | 429 | 0.5 s | upstream "temporarily rate-limited" on the free model |
| gemini | invalid key (test value, not a real key) | 1 | **400** | 1.5 s | `INVALID_ARGUMENT: Please pass a valid API key` |

Findings:
- The model IDs resolve. Groq returned answers. OpenRouter's response was an upstream rate limit, not a
  "model not found", so the ID is accepted. Gemini answered once the timeout allowed.
- Gemini latency is high: 20 s timed out, 23.8 s succeeded. The playground's default per-attempt
  timeout is 45 s (`timeout_s` in `playground/schemas.py`), so both observed latencies fit inside it. Two calls
  are too few to predict how often Gemini would time out.
- Empty Groq content at a tiny `max_tokens` came from the probe's 16-token limit. The playground defaults
  to 512 tokens (768 for multi-agent) but accepts values down to 32, so a low setting, or long reasoning, could
  also give an empty answer in the app. This was not tested in the app.
- OpenRouter's free model was upstream-limited at probe time. This is a free-tier condition, not a failure of
  the adapter. The 429 classification is correct.

## 3. Failover verification

| Scenario | Method | Result |
|---|---|---|
| Gemini success → no fallback | mocked (existing tests) | PASS |
| Gemini 429 → Groq | mocked (`test_fails_over_to_next_provider`) | PASS |
| Gemini timeout / 5xx → Groq | mocked (timeout, 500, 502, 503, 504, 408, connect error) | PASS |
| Groq failure → OpenRouter | mocked (chain order and exhaustion tests) | PASS |
| All providers fail → safe, meaningful error | mocked (`test_exhaustion_error_is_clear_and_sanitised`) | PASS (`PROVIDER_EXHAUSTED`, no key text) |
| Invalid credentials not treated as rate limit | mocked 401/403 → `authentication_error`; **live Gemini invalid key → 400 → `invalid_request`** | **DEFECT (see 3.1)** |
| Paid OpenRouter models disabled unless allowed | mocked (`test_openrouter_only_free_models_unless_allowed`, `test_ignored_paid_model_is_logged`) | PASS |
| Live failover (real provider failure) | not induced | NOT RUN |

Mock-suite result: `pytest tests/playground/test_provider_failover.py tests/test_provider_fallback.py -q`
→ **109 passed**, 0 failed.

### 3.1 Defect: Gemini invalid key is not failed over

Google answers a bad key with HTTP **400** and message "Please pass a valid API key". `classify_status`
maps 400 to `INVALID_REQUEST`, which is never failed over and never cooled down. Effect in auto mode
(`GEMINI_API_KEY` set but wrong): every playground request fails on Gemini instead of moving to Groq or
OpenRouter. Error text is sanitised and it is not misread as a rate limit, so this is not a secret leak.

Proposed fix (not applied; the brief was verify and report): in `classify_status`, treat a 400 whose body
contains "API key not valid" / "valid API key" / "API_KEY_INVALID" as `AUTHENTICATION_ERROR`, plus a
regression test with the recorded body. Needs owner approval to change code.

## 4. Application-level verification

- Deployed backend: not reached (no URL). BLOCKED.
- Local backend: needs Qdrant (`docker compose up -d qdrant`). Docker daemon not running here. BLOCKED.
- Five architectures, citations, streaming, provider attribution: NOT RUN in this session.
- Key exposure to browser: not re-checked in this session. The earlier secret scan (FINAL report) found 0 keys
  in the browser bundle. That scan covered the local build, not the deployed one.

## 5. Quota and cost

- Live calls made: 6 generations (Gemini 2, Groq 2, OpenRouter 1, Gemini invalid key 1 with no quota use).
  Prompts were under 10 tokens. All models were free-tier (`:free` OpenRouter model, Groq and Gemini free tiers).
- No paid model was called. No stress or retry loops were run.

## 6. Remaining blockers and owner actions

1. Give the Render backend URL (or check it yourself) and run `GET /health` and `GET /health/ready`. Confirm the
   deployed commit is `05b2dc7` or later and that the three `*_API_KEY` names are set. Do not paste values.
2. Read Render startup logs for "No configured LLM provider found" or missing-key warnings.
3. Confirm `GEMINI_MODEL` / `OPENROUTER_MODEL` on Render are unset, or set to the models you want (defaults:
   `gemini-3.6-flash`, `google/gemma-4-31b-it:free`).
4. Decide on fix 3.1 (Gemini invalid-key classification). Recommended before production use.
5. Start Docker, run the five architectures against the local backend, then (with authorisation) the
   deployed one.
6. Commit, push and deploy remain unauthorised. Wait for your go-ahead.
