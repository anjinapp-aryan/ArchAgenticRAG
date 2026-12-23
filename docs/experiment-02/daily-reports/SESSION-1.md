# Experiment 02 — Daily Judging Report: `SESSION-1` (Stage A: `A01` Recovery)

**Date:** 2026-12-23  
**Run ID:** `20261027T180058Z-exp02-hybrid-bm25-690aff0c-85de18`  
**Config Fingerprint:** `690aff0c9e3997bd` (unchanged)  
**Baseline Fingerprint:** `63bf3b5f990cc9e5` (frozen, read-only)  
**Branch / HEAD:** `feat/rag-simulator` / `03544cfb02be8b1f2dfe78b287bec4c52081185c`  
**Authorized Scope:** Stage A — `A01` only (`--max-requests 12`, `--max-embedding-requests 4`, `--min-interval-s 2.0`, `--itpm-soft-limit 5500`)  
**Session Outcome:** **COMPLETE — `A01` recovered with zero errors, zero retries, and zero rate-limit hits.**

---

## 1. Immutable Evaluation Configuration

| Setting | Value Used |
|---|---|
| Judge provider / model | `groq` / `qwen/qwen3.8-27b` |
| Temperature / Top-p / Max tokens | `0.0` / `0.1` / `1024` (Ragas defaults preserved) |
| Embedding provider / model | `gemini` / `gemini-embedding-001` |
| Dataset | `peps-golden 1.0.0` |
| Instructor retries / SDK retries | `0` / `0` (strict single-attempt `MeteredTransport`) |
| Strict stop mode | Enabled (`strict_stop=True`) |

---

## 2. Execution Attempts Recorded (`manifest["resumes"]`)

1. **`resumes[6]` (sandboxed attempt — blocked locally by DNS, zero external traffic):**
   - Window: `2026-12-23T04:52:47.045804+00:00` → `2026-12-23T04:52:51.244838+00:00`
   - Outcome: Stopped immediately on 1st attempt with `stop_reason: PROVIDER_UNAVAILABLE` (`ConnectError: [Errno 11001] getaddrinfo failed`).
   - Retries: `0`. External Groq quota consumed: `0`. Gemini calls: `0`.
   - Verified safeguards live: hard cap, zero retries, immediate stop, atomic persistence, `consistency_errors: []`.
2. **`resumes[7]` (authorized live Stage A execution):**
   - Window: `2026-12-23T04:53:16.880670+00:00` → `2026-12-23T04:56:21.905491+00:00` (3m06s with conservative ITPM pacing)
   - Outcome: `stop_reason: null`, `stopped_on_daily_quota: null`, `still_pending_items: 41`.
   - Rescored metrics: `{"A01": ["answer_relevancy", "context_precision", "context_recall", "answer_correctness"]}`.

---

## 3. `A01` Metric Results

| Metric | Value | Error | Provenance |
|---|---:|---|---|
| `faithfulness` | `1.0` | `None` | Preserved untouched from pre-existing `2026-12-22` probe (`resumes[5]`) |
| `answer_relevancy` | `0.9128739108283289` | `None` | Scored in `SESSION-1` (`resumes[7]`) |
| `context_precision` | `0.9999999999` | `None` | Scored in `SESSION-1` (`resumes[7]`) |
| `context_recall` | `1.0` | `None` | Scored in `SESSION-1` (`resumes[7]`) |
| `answer_correctness` | `1.0` | `None` | Scored in `SESSION-1` (`resumes[7]`) |

- **Triage:** `{'label': 'PASS', 'flags': [], 'reasons': []}` (previously `OTHER: missing metric values; cannot confirm pass`).
- **Pending run-wide:** `41` items (`A02`–`G06`).

---

## 4. Provider Request & Token Accounting

### Summary (`resumes[7]["provider_accounting"]`)

| Bucket (Role / Provider) | Cap | Attempted | Succeeded | Failed HTTP | Transport Err | Blocked (Cap / Stop) | Input Tokens | Output Tokens | Total Tokens | Tokens Reported / Missing | Consistency Errors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `judge` / `groq` | 12 | **11** | **11** | 0 | 0 | 0 / 0 | **13,351** | **600** | **13,951** | 11 / 0 | `[]` |
| `judge_embedding` / `gemini` | 4 | **2** | **2** | 0 | 0 | 0 / 0 | `n/a` | `n/a` | `n/a` | 0 / 2 | `[]` |

> `summary["provider_health"]` shows `groq: requests=12, success=11, server_errors=1` because `judge_provider_calls` includes the 1 local sandbox DNS `ConnectError` from `resumes[6]` alongside the 11 live HTTP `200` requests from `resumes[7]`. External Groq `x-ratelimit-remaining-requests` confirms exactly **11** requests reached Groq (`100 → 89`).

> Gemini's OpenAI-compatible `/embeddings` endpoint returned HTTP `200` with no `usage` object. Token counts are recorded honestly as `n/a` (`tokens_missing_calls: 2`), never fabricated as `0`.

### Per-Request Live Telemetry (`A01.judge_provider_calls`)

| # | Role / Provider | Status | Latency | Input / Output / Total Tokens | `x-ratelimit-remaining-requests` | `x-ratelimit-remaining-tokens` | `x-request-id` |
|---:|---|---:|---:|---|---:|---:|---|
| 00 | `judge` / `groq` *(sandbox DNS block)* | `None` (`PROVIDER_UNAVAILABLE`) | 0.035s | `n/a` | `n/a` | `n/a` | `n/a` |
| 01 | `judge` / `groq` | 200 | 0.296s | 699 / 35 / 734 | 99 | 7105 | `req_01magkxg2aepya24ffbpjyz83z` |
| 02 | `judge` / `groq` | 200 | 0.232s | 699 / 35 / 734 | 98 | 6686 | `req_01magkxhzhet89r1r6vbegkqn8` |
| 03 | `judge` / `groq` | 200 | 0.222s | 699 / 35 / 734 | 97 | 6216 | `req_01magkxky7exc8qmwqycc4fn7x` |
| 04 | `judge_embedding` / `gemini` | 200 | 1.427s | `n/a` | `n/a` | `n/a` | `n/a` |
| 05 | `judge_embedding` / `gemini` | 200 | 0.442s | `n/a` | `n/a` | `n/a` | `n/a` |
| 06 | `judge` / `groq` | 200 | 0.315s | 1624 / 51 / 1675 | 96 | 4940 | `req_01magkxnzpenyv0wwsc9hfx1zp` |
| 07 | `judge` / `groq` | 200 | 0.358s | 1334 / 72 / 1406 | 95 | 3823 | `req_01magkxqytebx85za9y5hc87tq` |
| 08 | `judge` / `groq` | 200 | 0.398s | 1415 / 67 / 1482 | 94 | 6452 | `req_01magkzcmker2bdryferka8d11` |
| 09 | `judge` / `groq` | 200 | 0.346s | 1261 / 67 / 1328 | 93 | 5727 | `req_01magkzgkde1natthn8vvc245z` |
| 10 | `judge` / `groq` | 200 | 1.395s | 2706 / 71 / 2777 | 92 | 5227 | `req_01magm1848ehxtvwnjj9k4qajk` |
| 11 | `judge` / `groq` | 200 | 0.208s | 572 / 39 / 611 | 91 | 4719 | `req_01magm194hekrrn9ergcnw1day` |
| 12 | `judge` / `groq` | 200 | 0.202s | 551 / 36 / 587 | 90 | 4397 | `req_01magm1b3qe1vrh3bztrqar06j` |
| 13 | `judge` / `groq` | 200 | 0.416s | 1791 / 92 / 1883 | 89 | 6142 | `req_01magm31t2e1hrbqr4erw8gpnv` |

Final observed Groq headers:
- `x-ratelimit-limit-requests`: `100`
- `x-ratelimit-remaining-requests`: `89`
- `x-ratelimit-reset-requests`: `2h38m24s`
- `x-ratelimit-limit-tokens`: `8000`
- `x-ratelimit-remaining-tokens`: `6142`
- `x-ratelimit-reset-tokens`: `13.935s`

### Observed Failures

- Live HTTP failures: **None** (`0` HTTP 429, `0` OTPM, `0` ITPM, `0` TPM, `0` RPM, `0` timeouts, `0` parse errors).
- Local pre-network attempt (`resumes[6]`): `ConnectError: [Errno 11001] getaddrinfo failed` (sandbox DNS block; stopped immediately with 0 retries).

---

## 5. Integrity & Artifact Checks

| Check | Result |
|---|---|
| `config.yaml` SHA-256 vs backup (`fe82dc79734c16cd`) | **PASS** (identical) |
| `A01` `answer`, `contexts`, `context_doc_ids`, `retrieval_results` vs backup | **PASS** (all identical) |
| `A01` changed keys | `['judge_provider_calls', 'metrics', 'triage']` only |
| Non-target items (`A02`–`G06`, 41 items) raw JSONL lines vs backup | **PASS** (`0` diffs — byte-identical) |
| Residual `*.tmp` files in run directory | **PASS** (`[]`) |
| Secrets scan (`GROQ_API_KEY`, `GEMINI_API_KEY`) on `items.jsonl` & `manifest.json` | **PASS** (`0` leaked) |
| Frozen artifacts (`python .claude/hooks/guard.py verify`) | **PASS** (`14 OK, 0 MISMATCH, 0 SKIPPED`) |
| `summary.json` `metric_value_missing` | `{}` (`metrics_overall` reflects `n=1` for all 5 metrics; 41 items remain `OTHER` / unjudged) |

---

## 6. Capacity Observations & Notes for Stage B Planning

- **`A01` consumed `11` Groq requests (`13,351` in / `600` out tokens) and `2` Gemini embedding requests.**
- Remaining daily Groq request headroom reported at session end: **`89` of `100` requests** (reset reported as `2h38m24s`).
- With a conservative `<= 80` Groq request cap per daily session (reserving `>= 20` against `100` RPD), roughly **~6–7 answerable items** fit per session (exact request count depends on `len(contexts)` and item category; `clarify`/`abstain` items use fewer requests).
- Note on OTPM: `A01` outputs were small (`35`–`92` tokens) and succeeded with `max_tokens=1024`. Historical baseline failures on `G02` and `G03` (`OTPM: Limit 1000, Requested 1024`) remain a possible blocker when those items are reached in later approved sessions.
- **No statistical comparisons with Experiment 01 are computed yet** (`n=1` judged item).

---

## 7. Next Approval Gate

**STOPPED after `SESSION-1`.** No items in `A02`–`G06` have been judged, and no git stage/commit/push has been executed. Fresh explicit approval is required before starting `SESSION-2` (or resolving git commit actions).
