# Experiment 02 — Controlled Live Judging Plan & Preflight Report

**Status:** **STOP / NO-GO (Preflight Gate Failed — Zero Live API Calls Made)**  
**Date:** 2026-12-23  
**Branch:** `feat/rag-simulator`  
**HEAD:** `03544cfb02be8b1f2dfe78b287bec4c52081185c`  
**Working tree:** clean tracked files; untracked `backups/` (`backups/exp02-pre-probe-20261222T064102Z/`)  
**Run Directory:** `eval/results/20261027T180058Z-exp02-hybrid-bm25-690aff0c-85de18`  
**Baseline Run (Frozen):** `eval/results/20261001T173531Z-baseline-basic-rag-63bf3b5f-6227d9` (`63bf3b5f990cc9e5`)

---

## 1. Objective

Complete answer-quality evaluation for **Experiment 02 (Hybrid RAG: dense `BAAI/bge-small-en-v1.5` + sparse `Qdrant/bm25` + RRF)** using the original immutable judge configuration, without altering generated answers, retrieved contexts, retrieval results, prompts, dataset, corpus, or baseline results.

---

## 2. Mandatory Preflight Gate Audit (2026-12-23)

Live judging was **not started** because mandatory preconditions failed during independent QA review.

| # | Gate | Status | Evidence |
|---|---|---|---|
| 1 | `docs/EXPERIMENT-02-RESUME-QUOTA-REMEDIATION.md` & remediation QA report | **NOT FOUND** | Neither file exists anywhere under `docs/`. |
| 2 | Implementation diff for resume/quota remediation | **FAIL** | HEAD `03544cf` only made `_write_json` atomic and moved `judge_provider_calls` recording into `finally` in `src/archagenticrag/evaluation/resume.py` (+ test + status doc). `providers.py`, `provider_fallback.py`, `metrics.py`, and `eval/runners/resume_eval.py` have no remediation commits. |
| 3 | A01 partial-metric detection (`pending()` / `failed_metrics()`) | **FAIL** | `A01` has `metrics = {"faithfulness": {"value": 1.0, "error": null}}`. Current `resume.pending(A01)` returns `False` and `failed_metrics(A01)` returns `[]` (`41` pending, not `42`). A01's 4 missing applicable metrics (`answer_relevancy`, `context_precision`, `context_recall`, `answer_correctness`) will **not** be queued. |
| 4 | Hard provider-request cap & single-item/batch selector | **FAIL** | No pre-HTTP request cap (counting failed HTTP requests) and no item/batch selector exist in `resume.py`, `resume_eval.py`, `metrics.py`, `providers.py`, or `provider_fallback.py`. `resume_eval.py` accepts only `run_dir` and `--no-judge`. |
| 5 | Immediate stop on HTTP 429 / TPM / RPM / OTPM (no auto-retry) | **FAIL** | `STOP_MARKERS` checks only `("tokens per day", "requests per day", "(TPD)", "(RPD)", "PerDay", "PROVIDER_EXHAUSTED")`. TPM, RPM, OTPM, and generic HTTP 429 do **not** stop execution. In `FallbackTransport`, HTTP 429 is `FALLBACK_ELIGIBLE` and retried unless marked daily quota. |
| 6 | Hidden retry elimination (SDK + Instructor + app) | **FAIL** | `providers.async_client()` sets `AsyncOpenAI(..., max_retries=6)` in single-provider mode (`providers.py:182`), and `ragas.llms.base.InstructorLLM.agenerate` does not override `instructor.AsyncInstructor.create`'s default `max_retries=3` (4 total attempts; `instructor 1.17.0`). Parse retries wrap the retrying OpenAI client: worst-case **4 × 7 = 28 HTTP requests** per single `agenerate()` call. Gemini embedding client also has `max_retries=6` (up to 7 HTTP requests). |
| 7 | Atomic persistence & `judge_provider_calls` telemetry | **PARTIAL FAIL** | `_write_items` and `_write_json` are atomic (`tmp` + `os.replace`) — **PASS**. However, `A01` has no `judge_provider_calls` key from the 2026-12-22 probe (`manifest.resumes[5]`), and `collect_provider_calls()` is only populated inside `FallbackTransport._plan`, so single-provider live judging records **no** `judge_provider_calls` — **FAIL**. |
| 8 | Offline regression test suite | **PASS (with explicit skips/not-run)** | `.venv/Scripts/python -m pytest -q`: **495 passed, 15 skipped, 22 deselected** (`38.50s`). Skipped: `15` git-hook tests (`tests/ai_development/test_git_hook.py`). Not run (deselected): `18` integration + `4` live. |
| 9 | Frozen artifacts (`guard.py verify`) | **PASS** | `14 OK, 0 MISMATCH, 0 SKIPPED`. |
| 10 | Exp 02 backup integrity & Git state | **PASS** | `backups/exp02-pre-probe-20261222T064102Z/` vs current Exp 02 run: `config.yaml` identical; across all 42 items, only `A01.metrics` (`{}` → `faithfulness=1.0`) changed; all 42 `answer`, `contexts`, `context_doc_ids`, and `retrieval_results` are identical. `manifest.json` appended `resumes[5]`; `summary.json` updated `metrics_overall` / `metrics_by_category` for `faithfulness` (n=1). Tracked tree clean; only untracked `backups/`. |

### Additional Immutable-Config Observation (OTPM Conflict)

- `eval/configs/exp02-hybrid-bm25.yaml` and `manifest.json` match the baseline except for `run_name`, `system.retrieval.mode`, `system.retrieval.sparse`, `system.retrieval.fusion`, and `system.retrieval.qdrant.collection`.
- `config.py`'s `ModelRef` records only `provider`, `model`, and `temperature` (`0.0`).
- Installed `ragas 0.4.3` `InstructorModelArgs` defaults provide `top_p=0.1`, `max_tokens=1024`, `temperature=0.01` (overridden to `0.0` by `metrics.py`).
- **Known blocker on immutable `max_tokens=1024`:** In the frozen Experiment 01 baseline, `G02` (`context_precision`, `answer_correctness`) and `G03` (`faithfulness`, `answer_relevancy`, `context_precision`) failed with Groq HTTP 429 **OTPM**: `Limit 1000, Requested 1024. The request's expected output tokens exceed the enforced limit; reduce max_tokens`. `C04` (`faithfulness`) failed with `IncompleteOutputException: max_tokens length limit`. Expect the same OTPM/truncation hazard on Experiment 02 when `max_tokens=1024` is kept unchanged.

---

## 3. Immutable Evaluation Configuration

| Setting | Value | Source |
|---|---|---|
| Judge provider | `groq` | `exp02-hybrid-bm25.yaml` / `manifest.json` |
| Judge model | `qwen/qwen3.8-27b` | `exp02-hybrid-bm25.yaml` / `manifest.json` |
| Temperature | `0.0` | `exp02-hybrid-bm25.yaml` / `manifest.json` |
| Top-p | `0.1` | `ragas 0.4.3` `InstructorModelArgs` default |
| Max tokens | `1024` | `ragas 0.4.3` `InstructorModelArgs` default |
| Embedding provider | `gemini` | `exp02-hybrid-bm25.yaml` / `manifest.json` |
| Embedding model | `gemini-embedding-001` | `exp02-hybrid-bm25.yaml` / `manifest.json` |
| Dataset | `peps-golden 1.0.0` (42 items, sha256 `18a359e9...a520`) | `manifest.json` |
| Corpus | `peps-v1` (manifest sha256 `b3f7f85b...da03`) | `manifest.json` |
| Config fingerprint | `690aff0c9e3997bd` | `manifest.json` |

---

## 4. Required Remediation Before Stage A Can Begin

Implement and independently QA the following (offline tests only, zero live API calls), and document in `docs/EXPERIMENT-02-RESUME-QUOTA-REMEDIATION.md`:

1. **Partial-metric completion semantics** (`resume.py`): Derive missing applicable metrics from `APPLICABLE[item.expected_behavior]` (minus `context_precision`/`context_recall` when `not item.evidence`), intersecting with `config.metrics`, rather than only checking already-recorded errored entries. Preserve existing non-null scores (including `A01.faithfulness = 1.0`).
2. **Item/batch selector** (`resume.py` & `resume_eval.py`): Add explicit `--items` (e.g. `--items A01`) and/or `--max-items` controls so Stage A touches strictly `A01` and Stage B runs in controlled batches.
3. **Zero hidden retries** (`providers.py`, `metrics.py`): Support explicit `max_retries=0` on both `AsyncOpenAI` (Groq judge and Gemini embeddings) and Instructor (`max_retries=0` passed to `agenerate` or patched client wrapper) without changing `config.yaml` fingerprint.
4. **Hard pre-HTTP provider-request cap & telemetry** (`providers.py` / `provider_fallback.py` / custom httpx transport): Wrap the single-provider judge client (and separately track Gemini embedding requests) with an httpx transport that:
   - enforces a hard request cap **before** sending every HTTP request (counting failed HTTP attempts),
   - records `judge_provider_calls` (status code, latency, token usage, rate-limit headers such as `x-ratelimit-*` and `retry-after`, redacted error bodies),
   - applies conservative ITPM-aware pacing between requests.
5. **Immediate stop on HTTP 429 / OTPM / TPM / RPM / ambiguous errors** (`resume.py` / `metrics.py`): Treat any HTTP 429, OTPM, TPM, RPM, model-unavailable, or request-cap-reached error as a session stop signal without automatic retry.
6. **Offline regression tests**: Verify A01 partial recovery (preserving `faithfulness=1.0`, queueing the 4 missing metrics), hard cap pre-send blocking (including failed HTTP requests), 0 retries on 429/OTPM/parse errors, atomic persistence, `judge_provider_calls` recording, and unchanged `exp02` config fingerprint.
7. **Re-run independent QA review** and record findings before requesting Stage A approval.

---

## 5. Staged Live Execution Plan (Blocked Until §4 Passes)

### Stage A — A01 Recovery (Single Item)
- Target: `A01` only (`expected_behavior: answer`).
- Preserve: `faithfulness = 1.0` (do not re-score).
- Missing applicable metrics: `answer_relevancy`, `context_precision`, `context_recall`, `answer_correctness`.
- Recommended Stage A request cap: `<= 12` Groq judge HTTP requests (hard cap before send; zero retries) and separate Gemini embedding request tracking (expected `~3` calls for `answer_relevancy` question generation embeddings).
- Acceptance: all 5 applicable metrics present or explicitly recorded failed; `answer`, `contexts`, `context_doc_ids`, `retrieval_results` byte-identical to backup; `judge_provider_calls` recorded; no other items modified.

### Stage B — Controlled Daily Batches
- Remaining items after A01: `41` items (`30` answer, `5` clarify, `6` abstain).
- **Hard daily session cap:** `<= 80` Groq judge HTTP requests (reserving `>= 20` requests against the historically observed `100` RPD limit).
- Observed historical limits (not permanent guarantees): `100` RPD, `8,000` TPM, `7,000` ITPM, `1,000` OTPM.
- Note on OTPM: Keep `max_tokens=1024` unchanged per §3 immutability rule; if Groq returns HTTP 429 OTPM (`Limit 1000, Requested 1024`), STOP immediately and report. Do not silently reduce `max_tokens` or swap providers.
- Stop immediately on HTTP 429, OTPM, request cap, ambiguous outcomes, persistence error, request accounting mismatch, or frozen artifact mismatch.

### Stage C — Daily Session Closure
- Verify result files, persistence, missing/error records, resume metadata, backup diff for non-target items, frozen artifacts (`guard.py verify`), actual Groq & Gemini request counts, and token telemetry.
- Write `docs/experiment-02/daily-reports/SESSION-<N>.md`.
- STOP and await fresh approval before starting the next session.

---

## 6. Deferred Deliverables (Not Yet Created)

- `docs/experiment-02/daily-reports/SESSION-1.md` — pending Stage A execution.
- `docs/EXPERIMENT-02-ANSWER-QUALITY-RESULTS.md` — pending completion of Experiment 02 judging.
- `docs/EXPERIMENT-02-FINAL-ANALYSIS.md` — pending completion of Experiment 02 judging (must include paired `paired_p` sign-flip permutation tests, Benjamini-Hochberg correction, exact McNemar test for binary PASS excluding indeterminate baseline items, descriptive D/E reporting, RRF tie-order non-reproducibility, MNAR baseline slots `C04`/`G02`/`G03`, cross-date drift, quota failures, and small-N limitations).
