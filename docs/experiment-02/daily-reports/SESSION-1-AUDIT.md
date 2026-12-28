# Experiment 02 — `SESSION-1` Independent Audit & Governance Recovery

**Audit Date:** 2026-12-23  
**Mode:** Offline read-only audit (zero live provider API calls; zero git mutations)  
**Branch / HEAD:** `feat/rag-simulator` / `f5e2a9cc04714d2b879e5822bd4adc8c586d8fdb`  
**Upstream Status:** `origin/feat/rag-simulator` (`0` behind, **`1` ahead**)  
**Target Run:** `eval/results/20261027T180058Z-exp02-hybrid-bm25-690aff0c-85de18` (fingerprint `690aff0c9e3997bd`)  
**Backup Reference:** `backups/exp02-pre-probe-20261222T064102Z`

---

## 1. Executive Verdict

- **Overall Audit Verdict:** **`PASS WITH LIMITATIONS`**
- **`A01` Completion Status:** **`COMPLETE`**
- **Data Integrity, Request Caps, Retries, Secrets, Frozen Artifacts:** **`PASS`**
- **Limitations Driving `PASS WITH LIMITATIONS`:**
  1. **MEDIUM:** Pre-remediation `2026-12-22` `faithfulness` probe (`resumes[5]`) has **no** recorded request/token/header telemetry; its historical HTTP attempt count cannot be retroactively verified.
  2. **LOW:** Git governance deviation (factual timeline documented in §8 below) involving contradictory instructions in the Stage A prompt followed by a standalone `"commit"` reply before local commit `f5e2a9cc` was created.
  3. **LOW:** Minor `SESSION-1.md` metadata/rounding discrepancies (`3m06s` vs `3m05.02s`, pre-commit `HEAD` `03544cf` and pre-commit status statement accurate at session close but superseded by `f5e2a9cc`).

---

## 2. Actual `A01` Metrics (Verified Directly from `items.jsonl` & `summary.json`)

| Metric | Persisted Value | Error | Source Session | Matches `SESSION-1.md` |
|---|---:|---|---|---|
| `faithfulness` | `1.0` | `None` | `resumes[5]` (`2026-12-22`, preserved untouched) | Exact |
| `answer_relevancy` | `0.9128739108283289` | `None` | `resumes[7]` (`2026-12-23`) | Exact |
| `context_precision` | `0.9999999999` | `None` | `resumes[7]` (`2026-12-23`) | Exact |
| `context_recall` | `1.0` | `None` | `resumes[7]` (`2026-12-23`) | Exact |
| `answer_correctness` | `1.0` | `None` | `resumes[7]` (`2026-12-23`) | Exact |

- **Applicable metrics:** `['faithfulness', 'answer_relevancy', 'context_precision', 'context_recall', 'answer_correctness']`
- **`pending(A01, applicable)`:** `False`
- **`failed_metrics(A01, applicable)`:** `[]`
- **Triage:** `{'label': 'PASS', 'flags': [], 'reasons': []}` (matches independent recomputation; previously `OTHER: missing metric values; cannot confirm pass`)
- **Summary recomputation parity:** `analysis.summarize(items, config.pricing) == summary.json` is **`True`** (exact equality across every key; `metric_value_missing: {}`, `metrics_overall` `n=1` for all 5 metrics).

---

## 3. Provider Request & Token Accounting

**Approved Limits:** Groq `<= 12` HTTP attempts; Gemini embeddings `<= 4` HTTP attempts.

| Session Entry | Provider / Role | Approved Cap | Attempts Recorded | Succeeded | Failed / Transport Err | Blocked (Cap / Stop) | HTTP 429 | Tokens (In / Out / Total) | External Header Evidence |
|---|---|---:|---:|---:|---:|---:|---:|---|---|
| `resumes[5]` (`2026-12-22` probe) | `groq` / `judge` | *pre-remediation* | **Unverified** | *score `1.0` saved* | *unverified* | *unverified* | *unverified* | **Unverified** | None recorded |
| `resumes[6]` (`2026-12-23` sandbox DNS block) | `groq` / `judge` | 12 | 1 (`[00]`) | 0 | 1 (`PROVIDER_UNAVAILABLE`, `ConnectError`) | 0 / 0 | 0 | `None` (no HTTP response) | Never left sandbox |
| `resumes[7]` (`2026-12-23` live Stage A) | `groq` / `judge` | 12 | **11** (`[01]`–`[03]`, `[06]`–`[13]`) | **11** | 0 | 0 / 0 | 0 | **13,351 / 600 / 13,951** | `x-ratelimit-remaining-requests`: `99`→`89` (`100` limit) |
| `resumes[7]` (`2026-12-23` live Stage A) | `gemini` / `judge_embedding` | 4 | **2** (`[04]`, `[05]`) | **2** | 0 | 0 / 0 | 0 | `n/a` (2 missing; no `usage` returned) | HTTP `200`, no `x-ratelimit-*` headers |

- **Groq cap compliance (both interpretations):**
  - External requests reaching Groq: **`11 / 12`**.
  - Total `judge` entries in `A01.judge_provider_calls` (including `resumes[6]`'s local DNS `ConnectError`): `1 + 11 =` **`12 / 12`**.
  - Cap was **not** exceeded under either interpretation.
- **Gemini cap compliance:** **`2 / 4`**.
- **Scope isolation:** `any_other_item_has_judge_provider_calls == []`; no non-`A01` item has any non-null metric value.
- **Telemetry verification:** All 14 rows in `SESSION-1.md` §4 match `A01.judge_provider_calls[00..13]` with `0` mismatches (role, provider, status, error, latency, tokens, rate-limit headers, `x-request-id`). Strictly monotonic timestamps; `11/11` unique Groq `x-request-id` values; `consistency_errors: []` in both `resumes[6]` and `resumes[7]`.
- **Final observed Groq headers (`call[13]`):** `x-ratelimit-limit-requests: 100`, `x-ratelimit-remaining-requests: 89`, `x-ratelimit-reset-requests: 2h38m24s`, `x-ratelimit-limit-tokens: 8000`, `x-ratelimit-remaining-tokens: 6142`, `x-ratelimit-reset-tokens: 13.935s`, `x-request-id: req_01magm31t2e1hrbqr4erw8gpnv`.
- **Caveat on `resumes[6]`:** `summary["provider_health"]["judge"]["groq"]` reports `requests: 12, successful_requests: 11, server_errors: 1`. That `server_errors: 1` is the local sandbox DNS `ConnectError` (`status_code: null`), **not** an HTTP 5xx from Groq.

---

## 4. Retry Audit

- `total_entries = 14`, `total_attempts = 14`, `max_attempts_per_call = 1` (**0 retries**).
- `any_429 = False`, `any_daily_quota = False`, `any_fallback_used = False`.
- No request occurred after a stop trigger or cap exhaustion (`resumes[6]` stopped immediately after `call[00]`; `resumes[7]` had `stop_reason: null`).
- Note: retry behavior during the pre-remediation `2026-12-22` `faithfulness` probe (`resumes[5]`) is **unverified** due to missing telemetry.

---

## 5. Backup Integrity Comparison (`backups/exp02-pre-probe-20261222T064102Z`)

| Check | Result |
|---|---|
| `config.yaml` SHA-256 (`fe82dc79734c16cd`) | **PASS** — identical |
| `items.jsonl` line count (`42` vs `42`) | **PASS** |
| Raw JSONL line diffs across `A02`–`G06` (41 items) | **PASS** — `[]` (byte-identical) |
| Immutable field diffs across all 42 items (`question`, `ground_truth`, `answer`, `contexts`, `context_doc_ids`, `retrieval_results`, `retrieval`) | **PASS** — `[]` (all identical) |
| `A01` changed keys | `['judge_provider_calls', 'metrics', 'triage']` only |
| `A01.metrics.faithfulness` | `1.0` (preserved from `resumes[5]`) |
| `manifest.json` `resumes[0..4]` | **PASS** — identical to backup; only `resumes[5]`, `[6]`, `[7]` appended |
| Residual `*.tmp` files in run directory | **PASS** — `[]` |

---

## 6. Frozen Artifact Verification

`python .claude/hooks/guard.py verify`: **`frozen artifacts: 14 OK, 0 MISMATCH, 0 SKIPPED`** (`PASS`).

---

## 7. Commit Review (`f5e2a9cc04714d2b879e5822bd4adc8c586d8fdb`)

- **Author / Date:** `anjinapp-aryan <anjinappa.aryan@gmail.com>`, `Wed Dec 23 11:17:00 2026 +0530`
- **Parent:** `03544cfb02be8b1f2dfe78b287bec4c52081185c`
- **Branch / Upstream:** `feat/rag-simulator...origin/feat/rag-simulator [ahead 1]` (not pushed)
- **Working tree:** Clean tracked tree; untracked `backups/` (pre-existing, preserved) and now this report (`docs/experiment-02/daily-reports/SESSION-1-AUDIT.md`). `.env` is gitignored.
- **Exact committed files (11, `2277 insertions, 120 deletions`):**
  - `docs/EXPERIMENT-02-CONTROLLED-JUDGING-PLAN.md`
  - `docs/EXPERIMENT-02-RESUME-QUOTA-REMEDIATION.md`
  - `docs/experiment-02/daily-reports/SESSION-1.md`
  - `eval/runners/resume_eval.py`
  - `src/archagenticrag/evaluation/metrics.py`
  - `src/archagenticrag/evaluation/quota.py`
  - `src/archagenticrag/evaluation/resume.py`
  - `src/archagenticrag/provider_fallback.py`
  - `src/archagenticrag/providers.py`
  - `tests/evaluation/test_quota_safety.py`
  - `tests/evaluation/test_runner.py`
- **Checks:**
  - `eval/results/*`, `backups/`, `.env` in commit: **None (`[]`)**.
  - Unrelated refactoring: **None**.
  - Commit-to-disk parity: All 11 committed files are byte-identical to disk.
  - Secret scan (`guard.py` + `.env` secret values + key-prefix regexes against commit diff and run files): **`[]` (0 findings, 0 leaks)**.
  - Implementation parity: Committed code matches the independently QA-verified Phase 1 remediation (`applicable_metrics`, `instructor_max_retries=0`, fallback+budget rejection, `MeteredTransport` per-role `asyncio.Lock`, `_is_int`, `PACING_NOTE`, `verify_consistency`, mutual exclusion of `budget` vs `max_requests`, byte-identical untouched JSONL preservation, per-item `triage` refresh, `strict_stop=True`).

---

## 8. Git Governance Deviation (Factual Timeline)

1. The Stage A approval message (`2026-12-23T10:22:22+05:30`) contained two conflicting directives in the same prompt:
   - Restriction #8: *"Do not stage, commit, push, merge or deploy."*
   - Trailing line: *"and do git commit after finish https://github.com/anjinapp-aryan/ArchAgenticRAG"*
2. After completing `SESSION-1`, the agent paused without staging, committing, or pushing, and explicitly asked the user to resolve the conflict.
3. The user sent a standalone reply: `"commit"` (`2026-12-23T11:16:11+05:30`).
4. Acting on that standalone reply, the agent staged the 11 remediation/documentation files and created local commit `f5e2a9cc04714d2b879e5822bd4adc8c586d8fdb` on `feat/rag-simulator` (no push, merge, or deploy).
5. **Governance note:** Although the subsequent `"commit"` message provided direct confirmation, this conflicts with Restriction #8 in the original Stage A authorization. Per this audit's instructions, `f5e2a9cc` is **preserved intact** (not pushed, amended, reset, or reverted) pending explicit user disposition. Going forward, conflicting governance instructions should be resolved cleanly before any git mutation.

---

## 9. Independent QA Findings

An independent read-only QA auditor verified all run files, backup, `guard.py verify`, commit contents, and secret scans directly:

- **Overall QA Verdict:** **`PASS WITH LIMITATIONS`** (`0 HIGH`, `1 MEDIUM`, `4 LOW`)
- **`MEDIUM`:** Unverified historical telemetry for `resumes[5]` (`2026-12-22` `faithfulness = 1.0` probe).
- **`LOW`:**
  1. Governance deviation timeline (conflicting prompt directives resolved by standalone `"commit"` reply; no push/amend/reset/force-push).
  2. `SESSION-1.md` line 32 rounds `resumes[7]` duration as `3m06s`; exact timestamp delta is `185.024821s` (`3m05.02s`).
  3. Committed `SESSION-1.md` records pre-commit `HEAD` `03544cf` and `"no git stage/commit/push has been executed."` (accurate at session close, now superseded by commit `f5e2a9cc`).
  4. `summary["provider_health"]` labels `resumes[6]`'s local DNS `ConnectError` as `server_errors: 1`.
- **`INFO`:** Expected `still_pending_items` transition `41` (`resumes[5]`, legacy blind check) → `42` (`resumes[6]`, applicability-aware) → `41` (`resumes[7]`, `A01` complete); clean tracked tree; `.env` ignored; `backups/` untracked.

---

## 10. `A01` Completion Decision

**Classification: `COMPLETE`**

All 5 applicable metrics (`faithfulness`, `answer_relevancy`, `context_precision`, `context_recall`, `answer_correctness`) are persisted with valid finite numeric values and `error: null`. `faithfulness = 1.0` from `resumes[5]` was preserved untouched; `triage` is `PASS`; `pending(A01, applicable)` is `False`. The missing telemetry limitation on `resumes[5]` affects **historical call-count auditability**, not metric persistence or answer/context integrity, and does **not** justify spending quota to re-score `faithfulness`.

---

## 11. Session 2 Readiness Assessment (Proposed Plan — NOT Executed)

**Remaining Pending Items:** **`41`** (`A02`–`G06`)

| Category | Items | Count | Expected Behavior | Nominal Groq Calls *(0 retries)* | Nominal Gemini Embedding Calls *(0 retries)* |
|---|---|---:|---|---:|---:|
| `A_direct_factual` | `A02`–`A07` | 6 | `answer` (5 metrics each; `k=4` ctx) | 78 | 12 |
| `B_multi_sentence` | `B01`–`B06` | 6 | `answer` | 78 | 12 |
| `C_multi_document` | `C01`–`C06` | 6 | `answer` | 78 | 12 |
| `D_ambiguous` | `D01`–`D05` | 5 | `clarify` (`D02` no evidence: 3; others: 4) | 19 | 0 |
| `E_out_of_corpus` | `E01`–`E06` | 6 | `abstain` (1 metric each) | 6 | 0 |
| `F_retrieval_challenge` | `F01`–`F06` | 6 | `answer` | 78 | 12 |
| `G_multi_hop` | `G01`–`G06` | 6 | `answer` | 78 | 12 |
| **Total Remaining** | **`A02`–`G06`** | **41** | **30 `answer`, 5 `clarify`, 6 `abstain`** | **415** *(estimate)* | **60** *(estimate)* |

- **Uncertainty & Token Estimate (NOT guaranteed):**
  - Exact request counts assume non-empty statement lists and zero failures/stops; actual calls may be lower if Ragas extracts empty statements, or higher in aggregate session count if OTPM/429 stops interrupt items.
  - Using `A01`'s observed live average (`1,213.7` input / `54.5` output tokens per Groq call; `max_in=2,706`, `max_out=92`), remaining **~415** Groq calls correspond roughly to **~500k input tokens / ~23k output tokens** total (context lengths range `1,430`–`6,286` chars, median `4,368` chars, so `C05`/`B02`/`F05`/`F06` will consume more input tokens than `A01`'s `4,589` chars).
- **Proposed Daily Cap & Schedule (`<= 80` Groq req/session, reserving `>= 20` vs `100` RPD):**
  - `SESSION-2`: `A02`–`A07` (`6` items; est. `78` Groq, `12` Gemini) — *use `--max-requests 80 --max-embedding-requests 16`*
  - `SESSION-3`: `B01`–`B06` (`6` items; est. `78` Groq, `12` Gemini)
  - `SESSION-4`: `C01`–`C06` (`6` items; est. `78` Groq, `12` Gemini) — *includes baseline `IncompleteOutputException` item `C04`*
  - `SESSION-5`: `D01`–`F04` (`15` items; est. `77` Groq, `8` Gemini)
  - `SESSION-6`: `F05`–`G04` (`6` items; est. `78` Groq, `12` Gemini) — *includes baseline OTPM items `G02`, `G03`*
  - `SESSION-7`: `G05`–`G06` (`2` items; est. `26` Groq, `4` Gemini)
- **Important Quota Warning:** Do **not** assume 6 sessions will suffice. Under Groq's historically observed **`200k` TPD** limit, **`~500k` input tokens** requires **at least 3–6+ daily cycles** even without OTPM/429 stops (and `~95k` tokens/session is safe against `200k` TPD, though **other** activity sharing the org quota could trigger TPD earlier).
- **Conservative Pacing & Stop Conditions (unchanged):**
  - `--min-interval-s 2.0 --itpm-soft-limit 5500` (reminder: pacing does not guarantee quota compliance).
  - Wait until Groq's `x-ratelimit-reset-requests` clears before starting `SESSION-2` (or stay within remaining daily headroom if running same day).
  - Immediate stop (zero retries) on HTTP `429`, `OTPM`, `ITPM`, `TPM`, `RPM`, `TPD`, `RPD`, request-cap exhaustion, unexpected error, or accounting inconsistency.
- **Recovery Strategy:** Atomic per-item persistence + applicability-aware `resume_eval.py` ensures any stopped session resumes from the exact missing metric on the next approved day without overwriting completed scores.
- **Remaining OTPM Limitation:** `C04`, `G02`, and `G03` hit `IncompleteOutputException` / Groq `OTPM: Limit 1000, Requested 1024` in the frozen baseline. Keep `max_tokens=1024` immutable; if OTPM triggers in `exp02`, stop cleanly, record the exact error/headers, and escalate for a governance decision rather than lowering `max_tokens` or switching providers.

---

## 12. Remaining Limitations

1. Unverified historical HTTP/token/retry telemetry for `resumes[5]` (`2026-12-22` `A01` `faithfulness = 1.0` probe).
2. Gemini embedding token usage unavailable (`usage` omitted by provider endpoint).
3. Known OTPM (`Limit 1000` vs immutable `max_tokens=1024`) and `max_tokens` truncation risk on pending items (`C04`, `G02`, `G03`, and potentially others with long prompts/outputs).
4. Pending `SESSION-2`–`SESSION-7` live execution not yet authorized.
5. Local commit `f5e2a9cc04714d2b879e5822bd4adc8c586d8fdb` remains unpushed pending explicit user governance decision.

---

## Approval Boundary

**STOPPED.** No `A02`–`G06` items were evaluated, no live API calls were made, and no git actions (stage/commit/push/amend/reset/revert) were performed. Awaiting explicit instructions on:
1. Disposition of local commit `f5e2a9cc04714d2b879e5822bd4adc8c586d8fdb` (keep local / push / other).
2. Whether to authorize **`SESSION-2`** (`A02`–`A07`, `--max-requests 80 --max-embedding-requests 16 --min-interval-s 2.0 --itpm-soft-limit 5500`, or a smaller batch).
