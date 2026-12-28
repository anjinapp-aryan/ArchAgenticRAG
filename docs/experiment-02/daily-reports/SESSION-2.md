# Experiment 02 — Daily Session Report (`SESSION-2`)

**Date:** 2026-12-23  
**Phase / Stage:** Phase 2 — Stage B (Controlled Daily Batch: `A02`–`A07`)  
**Session Entry:** `manifest.json["resumes"][8]`  
**Branch / HEAD:** `feat/rag-simulator` / `f5e2a9cc04714d2b879e5822bd4adc8c586d8fdb` *(ahead 1 vs `origin/feat/rag-simulator`; untouched)*  
**Target Run:** `eval/results/20261027T180058Z-exp02-hybrid-bm25-690aff0c-85de18` (config fingerprint `690aff0c9e3997bd`)  
**Backup Reference:** `backups/exp02-pre-probe-20261222T064102Z`  
**Verdict:** **`PASS`** *(all 6 authorized items complete; 0 errors; 0 retries; 0 stop triggers; 35 items remain pending)*

---

## 1. Authorized Scope & Immutable Configuration

- **Selected items (`--items`):** `A02`, `A03`, `A04`, `A05`, `A06`, `A07` (`6` items, all `A_direct_factual` / `expected_behavior: answer`, 5 applicable metrics each)
- **Approved hard caps:** Groq `--max-requests 80`, Gemini embeddings `--max-embedding-requests 16`
- **Pacing:** `--min-interval-s 2.0`, `--itpm-soft-limit 5500` *(local pacing does not guarantee provider quota compliance)*
- **Judge configuration (unchanged):**
  - Provider / Model: `groq` / `qwen/qwen3.8-27b`
  - `temperature=0.0`, `top_p=0.1`, `max_tokens=1024`
  - Embedding provider / Model: `gemini` / `gemini-embedding-001`
  - Dataset: `peps-golden 1.0.0`
  - `instructor_max_retries=0`, `client_max_retries=0`, `strict_stop=True`

**Command executed:**

```text
.venv/Scripts/python eval/runners/resume_eval.py eval/results/20261027T180058Z-exp02-hybrid-bm25-690aff0c-85de18 --items A02 A03 A04 A05 A06 A07 --max-requests 80 --max-embedding-requests 16 --min-interval-s 2.0 --itpm-soft-limit 5500
```

---

## 2. Execution Timing & Outcome

| Field | Value |
|---|---|
| `started_at` | `2026-12-23T08:02:38.473835+00:00` |
| `finished_at` | `2026-12-23T08:24:54.804130+00:00` |
| Exact duration | `1336.330295s` (`22m16.33s`) |
| `pending_items` | `6` |
| `rerun_items` | `[]` |
| `stopped_on_daily_quota` | `null` |
| `stop_reason` / `stop_detail` | `null` / `null` |
| `still_pending_items` | `35` (`B01`–`G06`) |
| `consistency_errors` | `[]` |

---

## 3. Persisted Metrics (`A02`–`A07`, Verified Directly from `items.jsonl`)

| Item | `faithfulness` | `answer_relevancy` | `context_precision` | `context_recall` | `answer_correctness` | Errors | Triage | Calls (Groq/Gem) | Tokens (In / Out / Total) | Span | Context Chars |
|---|---:|---:|---:|---:|---:|---|---|---|---:|---:|---:|
| `A02` | `1.0` | `0.9942047548466308` | `0.9999999999` | `1.0` | `1.0` | none | `PASS` | `15` (`13`/`2`) | `15,255` / `944` / `16,199` | `186.1s` | `2,528` |
| `A03` | `1.0` | `0.992804790106448` | `0.9166666666361111` | `1.0` | `1.0` | none | `PASS` | `15` (`13`/`2`) | `16,030` / `1,101` / `17,131` | `238.0s` | `3,433` |
| `A04` | `1.0` | `0.9999089300509594` | `0.8333333332916666` | `1.0` | `1.0` | none | `PASS` | `15` (`13`/`2`) | `16,810` / `686` / `17,496` | `242.0s` | `4,881` |
| `A05` | `1.0` | `0.8201837433378344` | `0.9999999999666667` | `1.0` | `0.6753246753246752` | none | `PASS` | `15` (`13`/`2`) | `16,378` / `1,154` / `17,532` | `238.0s` | `4,328` |
| `A06` | `1.0` | `0.9765219840450184` | `0.99999999995` | `1.0` | `1.0` | none | `PASS` | `15` (`13`/`2`) | `16,438` / `1,166` / `17,604` | `238.0s` | `4,368` |
| `A07` | `1.0` | `0.8725564016358737` | `0.9999999999` | `1.0` | `1.0` | none | `PASS` | `15` (`13`/`2`) | `14,551` / `762` / `15,313` | `178.0s` | `1,430` |

- `pending(item, applicable)` is `False` and `failed_metrics(item, applicable)` is `[]` for all 6 items.
- **Interim partial means (`n=7/42`, `A01`–`A07` only — NOT final benchmark conclusions):**
  - `faithfulness`: `1.0` (`n=7`)
  - `answer_relevancy`: `0.9384363592644419` (`n=7`)
  - `context_precision`: `0.9642857142206349` (`n=7`)
  - `context_recall`: `1.0` (`n=7`)
  - `answer_correctness`: `0.9536178107606679` (`n=7`)
- `A01` remains unchanged from Session 1 (`faithfulness=1.0`, all 5 applicable metrics complete, `triage=PASS`, `14` calls).

---

## 4. Provider Request, Token & Rate-Limit Accounting

| Bucket | Provider | Cap | Attempted | Succeeded | Failed HTTP | Transport Err | Blocked (Cap / Stop) | HTTP 429 | Tokens (In / Out / Total) | Reported / Missing |
|---|---|---:|---:|---:|---:|---:|---|---:|---|---|
| `judge` | `groq` | `80` | **`78`** | **`78`** | `0` | `0` | `0` / `0` | `0` | **`95,462` / `5,813` / `101,275`** | `78` / `0` |
| `judge_embedding` | `gemini` | `16` | **`12`** | **`12`** | `0` | `0` | `0` / `0` | `0` | `n/a` *(omitted by endpoint)* | `0` / `12` |

- **Retry audit:** `total_calls=90`, `total_attempts=90`, `max_attempts_per_call=1` (**0 retries**).
- **Fallback / errors / stop triggers:** `any_429=False`, `any_daily_quota=False`, `any_fallback=False`, `any_err=False`, `any_stop_trigger=False`.
- **Timestamp & ID checks:** strictly monotonic (`True`); `78/78` unique Groq `x-request-id` values; bucket counts and token sums match persisted `judge_provider_calls` (`True`).
- **Groq latency & token distribution (`78` calls):**
  - Input tokens: mean `1,223.9`, min `549`, max `2,995`
  - Output tokens: mean `74.5`, min `28`, max `233`
  - Latency: mean `0.672s`, min `0.200s`, max `2.609s`
- **Gemini latency (`12` calls):** mean `0.600s`, min `0.425s`, max `1.618s` (no `usage` or `x-ratelimit-*` headers returned; no fabricated zeros).
- **Observed Groq rate-limit headers:**
  - First call (`A02[0]`, `req_01magyrajwe2sv1ajk97aft78r`): `limit-requests=100`, `remaining-requests=99`, `reset-requests=14m24s`, `limit-tokens=8000`, `remaining-tokens=7247`, `reset-tokens=5.647s`
  - Last call (`A07[-1]`, `req_01mah00xhcejmv93j28159sawa`): `limit-requests=100`, `remaining-requests=22`, `reset-requests=18h43m12s`, `limit-tokens=8000`, `remaining-tokens=6044`, `reset-tokens=14.67s`
  - Session minimums observed: `min_remaining_requests=22`, `min_remaining_tokens=2897`
  - Implied full daily-request reset: ~`2026-12-24T03:08:06Z` (`2026-12-24T08:38:06+05:30`)
- **Cumulative `summary["provider_health"]` (across all sessions with telemetry):**
  - `groq` (`judge`): `90` requests, `89` success, `0` rate limits, `0` timeouts, `1` server error *(local sandbox DNS `ConnectError` from `resumes[6]`, not an HTTP 5xx)*, `108,813` in / `6,413` out tokens.
  - `gemini` (`judge_embedding`): `14` requests, `14` success, `0` rate limits, `0` timeouts, `0` server errors, tokens `n/a`.
  - *(Pre-remediation `resumes[5]` `A01.faithfulness=1.0` probe remains unverified as documented in `SESSION-1-AUDIT.md`.)*

---

## 5. Integrity, Guard & Secret Verification

| Check | Result |
|---|---|
| `config.yaml` SHA-256 vs backup (`fe82dc79734c16cd`) | **PASS** — identical; fingerprint `690aff0c9e3997bd` matches manifest |
| `items.jsonl` line count (`42` vs `42`) | **PASS** |
| Residual `*.tmp` files | **PASS** — `[]` |
| `manifest.json` `resumes[0..4]` vs backup | **PASS** — identical (`9` entries total; `resumes[8]` appended) |
| Changed keys on `A02`–`A07` | **PASS** — `['judge_provider_calls', 'metrics', 'triage']` only |
| `A01` preservation (`faithfulness=1.0`, 5/5 complete, `triage=PASS`, 14 calls) | **PASS** |
| `B01`–`G06` (35 items) raw JSONL lines vs backup | **PASS** — `[]` (byte-identical); `0` `judge_provider_calls` |
| Immutable fields across all 42 items (`question`, `ground_truth`, `answer`, `contexts`, `context_doc_ids`, `retrieval_results`, `retrieval`) | **PASS** — `[]` diffs |
| `summary.json` exact recomputation parity (`analysis.summarize`) | **PASS** — `True`; `metric_value_missing: {}` |
| Secret scan (`.env` values + key-prefix regexes across run directory) | **PASS** — `[]` (0 leaks) |
| Frozen artifacts (`python .claude/hooks/guard.py verify`) | **PASS** — `14 OK, 0 MISMATCH, 0 SKIPPED` |
| Git state unchanged | **PASS** — `feat/rag-simulator` at `f5e2a9cc04714d2b879e5822bd4adc8c586d8fdb` (no stage/commit/push/amend/reset/revert) |

---

## 6. Next Session Proposal (`SESSION-3` — NOT Authorized / NOT Started)

- **Wait window:** Do **not** start `SESSION-3` before Groq's daily request reset (~`2026-12-24T03:08Z` / `2026-12-24T08:38+05:30`); only `22/100` daily requests remained at the end of `SESSION-2`.
- **Proposed items:** `B01`–`B06` (`6` `B_multi_sentence` / `answer` items)
- **Estimated calls (0 retries):** `78` Groq LLM requests (`--max-requests 80`), `12` Gemini embedding requests (`--max-embedding-requests 16`)
- **Context / token risk note:** `B01`–`B06` total `28,063` context chars (`B01`: `4,541`, `B02`: `6,254`, `B03`: `3,220`, `B04`: `4,831`, `B05`: `4,039`, `B06`: `5,178`) — **~34% larger** than `A02`–`A07` (`20,968` chars, `101,275` total tokens). Still expected below Groq's historically observed `200k` TPD (roughly `~125k`–`145k` total tokens, estimate only), but keep `--min-interval-s 2.0 --itpm-soft-limit 5500` and all strict stop conditions active.
- **Remaining benchmark backlog after `SESSION-2`:** `35` items (`B01`–`G06`).
- **Known carry-forward risks:** OTPM (`Limit 1000` vs immutable `max_tokens=1024`) and `IncompleteOutputException` remain possible on later items (notably baseline-affected `C04`, `G02`, `G03`); `resumes[5]` historical telemetry remains unverified; Gemini embedding token usage remains unavailable.

---

## Approval Boundary

**STOPPED.** No `B01`–`G06` items were evaluated, and no git actions were performed. Awaiting explicit user approval for:
1. **`SESSION-3`** (`B01`–`B06`, `--max-requests 80 --max-embedding-requests 16 --min-interval-s 2.0 --itpm-soft-limit 5500`) after Groq's daily reset (~`2026-12-24T08:38+05:30`).
2. Disposition of local commit `f5e2a9cc04714d2b879e5822bd4adc8c586d8fdb` (keep local / push / other), if desired.
