# Experiment 02 — Resume, Retry & Quota Safety Remediation (Offline)

**Status:** COMPLETE — OFFLINE ONLY (zero live provider API calls made)  
**Branch:** `feat/rag-simulator`  
**Base HEAD:** `03544cfb02be8b1f2dfe78b287bec4c52081185c`  
**Independent QA Verdict:** `PASS` (0 `HIGH`, 0 `MEDIUM` remaining after Round 2 re-verification)  
**Overall Phase 1 Verdict:** `PASS WITH LIMITATIONS` (offline remediation passes; known live OTPM `Limit 1000` vs immutable `max_tokens=1024` conflict remains unverified live and may stop affected items)

> **No live provider verification is claimed.** All verification in this phase used `httpx.MockTransport` and offline fixtures only. No Groq, Gemini, OpenRouter, or NVIDIA API calls were made.

---

## 1. Root Cause

The Experiment 02 controlled-judging preflight (`docs/EXPERIMENT-02-CONTROLLED-JUDGING-PLAN.md`) identified five concrete gaps in the evaluation runner:

1. **Partial-metric resume blindness:** `failed_metrics()` / `pending()` in `src/archagenticrag/evaluation/resume.py` only checked keys present in `record["metrics"]` with `value is None and error`. On Experiment 02 item `A01` (which already had `faithfulness = 1.0` and was missing the other 4 applicable metrics), `pending(A01)` returned `False` (`41` pending instead of `42`), silently skipping `A01`.
2. **Hidden retry multiplication (up to `4 × 7 = 28` HTTP attempts per `agenerate()`):**
   - `src/archagenticrag/providers.py` constructed single-provider `AsyncOpenAI(..., max_retries=6)` (up to 7 HTTP attempts per SDK call) for both the Groq judge and Gemini embeddings.
   - `ragas 0.4.3` `llm_factory()` delegated to `instructor 1.17.0` `AsyncInstructor.create(..., max_retries=3)` (up to 4 parse-retry attempts).
3. **Missing single-provider telemetry and hard pre-HTTP request cap:** `collect_provider_calls()` was populated only inside `FallbackTransport._plan()`. Single-provider runs (including Experiment 02) recorded zero `judge_provider_calls`, zero Gemini embedding call counts, no rate-limit headers, and no pre-HTTP cap.
4. **Incomplete stop conditions & truncation:** Only daily-quota markers (`TPD`, `RPD`, `PerDay`) and `PROVIDER_EXHAUSTED` triggered session stop. Generic HTTP `429`, `OTPM`, `ITPM`, `TPM`, `RPM`, and `rate_limit_exceeded` did not stop judging. `FallbackTransport` truncated error messages to `[:300]`, clipping Groq's trailing `error.type` and `error.code`.
5. **No item selector:** `eval/runners/resume_eval.py` accepted only `run_dir` and `--no-judge`, with no `--items` selector and no guarantee that unselected JSONL lines stayed byte-identical.

---

## 2. Changes Implemented

No config schema fields, YAML configs, or frozen artifacts were modified. Config fingerprints remain unchanged (`baseline`: `63bf3b5f990cc9e5`, `exp02`: `690aff0c9e3997bd`).

| File | Summary of Change |
|---|---|
| `src/archagenticrag/evaluation/quota.py` (new) | `RequestBudget`, `ProviderBucket`, `PacingConfig`, `MeteredTransport(httpx.AsyncBaseTransport)`, quota-bucket classification (`OTPM`/`ITPM`/`TPM`/`RPM`/`TPD`/`RPD`/`PER_DAY`), strict stop triggers, rate-limit header capture (allowlisted, no `Authorization`), structured `error.code`/`error.type` extraction, non-fabricating `extract_usage` (rejects `bool`), and consistency verification. |
| `src/archagenticrag/evaluation/metrics.py` | Extracted module-level `applicable_metrics(item, metric_names)` (reused by `RagasScorer.applicable` and `resume.py`). Added `instructor_max_retries: int = 0` (default `0`), `client_max_retries`, `budget`, `pacing`, `judge_inner_transport`, `embedding_inner_transport` to `RagasScorer.from_judge_config`. Rejects combining `budget` with `judge.provider_strategy` fallback mode (`ValueError`). |
| `src/archagenticrag/evaluation/resume.py` | Made `failed_metrics(record, expected=None)` and `pending(record, expected=None)` applicability-aware (treating absent, `None`, and `NaN` values as pending; ignoring stale inapplicable keys; preserving valid scores; clearing stale `_scorer` without wasted judge calls when all applicable metrics are valid). Added `items`, `max_requests`, `max_embedding_requests`, `pacing`, `budget`, `strict_stop` (mutually exclusive `budget` vs `max_*`). Validates item IDs before writing `manifest.json` or building scorer/target. Preserves raw JSONL lines byte-identically for untouched items. Refreshes `triage` per touched item immediately before atomic save. Always flushes `provider_accounting` and `judge_provider_calls` (including on `KeyboardInterrupt`/`CancelledError`), leaving `finished_at=None` on abnormal abort. |
| `src/archagenticrag/providers.py` | Added optional `max_retries: int | None = None` and `transport: Any = None` to `async_client()`. Preserves default `max_retries=6` when unset so existing single-mode behavior and tests stay unchanged. |
| `src/archagenticrag/provider_fallback.py` | Added `rate_limit_exceeded`, `input tokens per minute`, `output tokens per minute`, `itpm`, `otpm`, `(ITPM)`, `(OTPM)` to `_RATE_LIMIT_TEXT`. Made `is_daily_quota()` case-insensitive. Guarded `retry_after_seconds()` with `math.isfinite(val) and val >= 0`. |
| `eval/runners/resume_eval.py` | Added `--items` (space or comma separated), `--max-requests`, `--max-embedding-requests`, `--min-interval-s`, `--itpm-soft-limit`. Checks `args.min_interval_s != 0.0` so negative and `NaN` values fail loudly in `PacingConfig`. Prints `stop_reason`, `selected_items`, and `provider_accounting`. |
| `tests/evaluation/test_runner.py` | Fixed `FakeScorer` for `clarify` items to return all 3 applicable metrics (`faithfulness`, `context_recall`, `clarification`), uncovered by the new applicability-aware `pending()`. |
| `tests/evaluation/test_quota_safety.py` (new) | Deterministic offline regression tests covering all partial-metric, retry, cap, accounting, header, pacing, interruption, item selection, historical compatibility, and QA regression scenarios. |

---

## 3. Resume Semantics

The authoritative metric list is `applicable_metrics(item, config.metrics)` (`APPLICABLE[item.expected_behavior]`, removing `context_precision` and `context_recall` when `not item.evidence`, intersected with `config.metrics`).

When `expected` is passed:
- **Pending if:** `record.get("error")` is truthy, `"_scorer"` is present in `metrics`, or any metric in `expected` is absent, has `value is None`, or is `NaN`.
- **Completed if:** no system error, no `"_scorer"`, and every applicable metric has a non-null finite numeric `value`. Stale errors on inapplicable metrics (e.g., `faithfulness` error on `ABSTAIN` item `E01`) do **not** block completion.
- **No A01 special-casing:** Read-only check against Experiment 02 confirms `pending(r, applicable)` returns `42` items (`A01`–`G06`); for `A01`, `failed_metrics` returns `["answer_relevancy", "context_precision", "context_recall", "answer_correctness"]`, leaving `faithfulness = 1.0` untouched.
- **Baseline read-only check:** `pending(r, applicable)` returns exactly `["C04", "G02", "G03"]` (unchanged).
- **Backward compatibility:** Omitting `expected` keeps legacy behavior for existing callers (`benchmark.py`, `test_runner.py`).

---

## 4. Retry Architecture (Installed Versions Verified)

Inspected installed packages in `.venv`: `openai 3.3.0`, `instructor 1.17.0`, `ragas 0.4.3`, `httpx 0.28.1`, `tenacity 9.1.4`.

| Layer | Before (Single-Provider) | After (Controlled `resume_eval.py`) |
|---|---|---|
| Ragas metric objects | Sequential `await`, 0 retries | Sequential `await`, 0 retries |
| `InstructorLLM` / `AsyncInstructor` | Default `max_retries=3` (up to 4 parse attempts) | `llm_factory(..., max_retries=0)` (**1 attempt, 0 retries**) |
| `openai.AsyncOpenAI` (Groq judge) | Hardcoded `max_retries=6` (up to 7 attempts) | `async_client(..., max_retries=0, transport=MeteredTransport)` (**1 attempt, 0 retries**) |
| `openai.AsyncOpenAI` (Gemini embeddings) | Hardcoded `max_retries=6` (up to 7 attempts) | `async_client(..., max_retries=0, transport=MeteredTransport)` (**1 attempt, 0 retries**) |
| `httpx.AsyncHTTPTransport` | `retries=0` | `retries=0` |
| **Worst-case HTTP per `agenerate()`** | **4 × 7 = 28** | **1** |

Verified via `MockTransport` that `max_retries=0` is not leaked into the OpenAI JSON request body and that `model="qwen/qwen3.8-27b"`, `temperature=0.0`, `top_p=0.1`, and `max_tokens=1024` are sent unchanged.

---

## 5. Request Accounting & Telemetry

- **Hard pre-HTTP cap:** `MeteredTransport` checks `budget.stop_reason` and `bucket.attempted_http_requests >= bucket.max_requests` inside an `asyncio.Lock` **before** calling `inner.handle_async_request`, re-checking after any pacing sleep. It increments `attempted_http_requests` and `in_flight` atomically immediately before sending, so HTTP 4xx/5xx, timeouts, transport errors, and mid-flight interruptions all count against the cap.
- **Zero-cap and one-cap behavior:** `max_requests=0` sends `0` HTTP requests (`blocked_by_cap=1`, `stop_reason=REQUEST_CAP_REACHED`). `max_requests=1` sends at most `1` HTTP request even on HTTP 500/429.
- **Separate provider buckets:** `judge` (Groq) and `judge_embedding` (Gemini) have independent caps, counters, token totals, and `role` labels in `judge_provider_calls`, `manifest["resumes"][i]["provider_accounting"]`, and `summary["provider_health"]`.
- **No fabricated telemetry:** `extract_usage()` returns `None` when JSON `usage` is missing or contains only non-integer/bool values; bucket totals stay `None` until actually reported, tracked alongside `tokens_reported_calls` and `tokens_missing_calls`.
- **Headers & error fields:** Captures `x-ratelimit-*`, `retry-after`, `retry-after-ms`, and `x-request-id` (lowercased; never `Authorization` or cookies). Parses `error.type` and `error.code` from full JSON before truncating `message` to 600 chars, redacting API keys everywhere.
- **Consistency check:** `RequestBudget.verify_consistency()` checks non-negative counters, `attempted <= max_requests`, `completed == succeeded + failed_http + transport_errors`, and `completed == attempted` when `in_flight == 0`. Violations trigger `ACCOUNTING_INCONSISTENCY`.
- **Single-provider scope:** `RagasScorer.from_judge_config` explicitly rejects combining `budget` with `judge.provider_strategy` fallback mode (eliminating key-leak/double-counting/masked-error layer inversion caught by Independent QA).

---

## 6. Rate-Limit Controls

- **Immediate stop conditions (zero auto-retry):** HTTP `429`, `OTPM`, `ITPM`, `TPM`, `RPM`, `TPD`, `RPD`, `PER_DAY`, `rate_limit_exceeded`, `REQUEST_CAP_REACHED`, `SESSION_STOPPED`, `PROVIDER_EXHAUSTED`, `ACCOUNTING_INCONSISTENCY`, and unexpected HTTP 4xx/5xx or transport errors when `strict_stop=True` (default in `resume_evaluation`).
- **Conservative pacing (optional):** `PacingConfig(min_interval_s, itpm_soft_limit, window_s=60.0)` uses a local rolling window initialized with a byte-ratio estimate purely for sleep calculation, replaced with actual `usage.prompt_tokens` when returned (never recorded as actual usage telemetry).
- **Explicit non-guarantee:** `PACING_NOTE` is embedded in code and `provider_accounting` snapshots: local pacing does **not** guarantee provider quota compliance because tokenizers differ, org quotas are shared, and server-side limits can change. Enforcement relies on the hard pre-HTTP cap and immediate stop on HTTP 429/quota errors.

---

## 7. Item Selection (`--items`)

- Accepts space- or comma-separated IDs (e.g., `--items A01`, `--items A01,A02`).
- Rejects empty strings, empty selections, and unknown IDs with `ResumeError` **before** appending to `manifest["resumes"]`, writing `manifest.json`, or constructing target/scorer clients.
- Tracks `touched_ids` and writes untouched `items.jsonl` lines verbatim (byte-identical).
- Records `selected_items` on the session entry; `still_pending_items` always reports the **run-wide** remaining pending count.

---

## 8. Offline Test & Integrity Evidence

| Category | Command / Scope | Status | Details |
|---|---|---|---|
| Full offline unit/eval suite | `.venv/Scripts/python -m pytest -q` | **PASS** (with skipped/deselected below) | `520 passed, 15 skipped, 22 deselected in 24.67s` |
| Targeted QA suite (Round 2) | `test_quota_safety.py`, `test_resume.py`, `test_runner.py`, `test_metrics.py`, `test_provider_fallback.py` | **PASS** | `102 passed in 9.89s` |
| Secret scanning | `tests/ai_development/test_secret_scanning.py` | **PASS** | Included in full offline suite (fake test keys fixed to `gq-test-fake-0001` / `gm-test-fake-0002`) |
| CLI negative / NaN pacing | `resume_eval.py ... --min-interval-s -1` / `nan` | **PASS** | Exit code `1`, `ValueError: min_interval_s must be a finite non-negative number` |
| Git hook tests | `tests/ai_development/test_git_hook.py` | **SKIPPED** | `15 skipped`: `needs git and sh` (POSIX `sh` unavailable in Windows PowerShell sandbox) |
| Integration tests | `-m integration` | **NOT RUN** | Deselected by default; Qdrant / live stack outside offline scope |
| Live provider tests | `-m live` | **NOT RUN** | Deselected; no live API calls authorized |
| Frozen artifact guard | `python .claude/hooks/guard.py verify` | **PASS** | `14 OK, 0 MISMATCH, 0 SKIPPED` |
| Backup vs `exp02` integrity | `backups/exp02-pre-probe-20261222T064102Z` vs current `exp02` | **PASS** | `config.yaml` identical; 42/42 `answer`, `contexts`, `context_doc_ids`, `retrieval_results` byte-identical; only `A01.metrics` has `faithfulness = 1.0` |

---

## 9. Independent QA

An independent QA reviewer inspected the actual diff, ran probes in memory and temp directories, and executed the test suites:

- **Round 1 verdict:** `PASS WITH LIMITATIONS` — identified 1 `HIGH` finding (`FallbackTransport` wrapping `MeteredTransport` could leak fallback keys, double-count/misattribute telemetry, and mask `OTPM` behind `PROVIDER_EXHAUSTED`), 3 `LOW` findings (CLI `--min-interval-s` ignoring negative/`NaN`, `extract_usage` accepting `bool`, `resume.py` ignoring `max_requests` when `budget` supplied), plus non-blocking notes.
- **Remediation applied:** Explicitly rejected `fallback + budget` (`ValueError`), changed CLI check to `!= 0.0`, added `_is_int` guard rejecting `bool`, rejected conflicting `budget` + `max_requests`/`max_embedding_requests`, and added regression tests for all four fixes.
- **Round 2 re-verification verdict:** **`PASS`** — zero remaining `HIGH` or `MEDIUM` findings; `102 passed` in targeted suite; `14 OK, 0 MISMATCH, 0 SKIPPED` on frozen artifacts.

---

## 10. Known OTPM Limitation (Immutable Benchmark Parity)

Historical baseline (`20261001T173531Z-baseline-basic-rag-63bf3b5f-6227d9`) errors show Groq returns HTTP `429` **OTPM** on `qwen/qwen3.8-27b` (`Limit 1000, Requested 1024`) for longer judge calls (`G02`, `G03`), and `C04` hit `IncompleteOutputException` at `max_tokens=1024`.

Because `model="qwen/qwen3.8-27b"`, `temperature=0.0`, `top_p=0.1`, and `max_tokens=1024` are immutable for controlled parity:
- On an OTPM `429`, the remediated runner will count the `1` HTTP attempt, capture rate-limit headers and structured `error.code`/`error.type`/`quota_bucket="OTPM"`, preserve all previously saved scores (including `A01.faithfulness = 1.0`), record the failed metric accurately, and stop immediately **without** reducing `max_tokens` or switching providers.
- Completing any metric blocked by Groq OTPM under immutable `max_tokens=1024` requires a separate explicit governance decision (not made here).

---

## 11. Remaining Risks & Non-Blocking Notes

1. **No live verification:** Behavior against live Groq/Gemini rate-limit headers, exact response shapes, and current free-tier quotas is unverified until an approved live session runs.
2. **Direct callers outside `resume_eval.py`:** `RagasScorer.from_judge_config` keeps SDK `max_retries=6` when `budget is None` (e.g., `run_eval.py`, outside Phase 1 scope). `instructor_max_retries=0` applies to all callers.
3. **Minor resume edge cases (LOW):** `manifest.json` appends the session entry before `resolve(...)` (a missing API key leaves an empty `finished_at=None` entry); `KeyboardInterrupt`/`CancelledError` mid-item before HTTP still updates `triage`/rewrites that item's JSONL line (unselected items remain byte-identical); `summary.json` is not refreshed on `aborted=True`.
4. **Minor telemetry/analysis notes (INFO):** Non-`x-` `ratelimit-*` headers are not captured; `resolve(judge.embedding.provider)` is eager even when no embedding metric is scheduled; `benchmark.py` and `analysis.triage()` still have pre-existing partial-metric gaps noted during audit (outside Phase 1 scope).
5. **Pre-existing `exp02` `A01` probe telemetry:** `A01` still has no `judge_provider_calls` from the pre-remediation `2026-12-22` probe (cannot be retroactively invented).
