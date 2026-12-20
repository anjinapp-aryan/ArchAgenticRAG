# Experiment 05 (Phase 3.1): Query Decomposition & Controls B1/B2 — Interim Retrieval Report

> **Status: INTERIM — Recovery & Statistical Retrieval Audit Completed (2026-12-20); Live Answer Judging Pending Approval.**
> - **05 (Query Decomposition):** 39/42 answered; **3 system errors (`C05`, `F02`, `G02`)** — Groq free-tier 429 (`2× TPM`, `1× TPD`); 13/42 judged (29 pending). **Validity caveat:** `decomposition_error` was omitted from frozen `phase3-1-decomposition.yaml`'s `record_keys`, so the `30/39` unsplit items cannot be separated into genuine single-need vs. silent fallback.
> - **05-B1 (Control `top_k=8`):** 39/42 answered; **3 system errors (`B02`, `E05`, `F06`)** — all Groq free-tier 429 (`TPM`); 1/42 judged (41 pending).
> - **05-B2 (Control `MMR`):** 41/42 answered; **1 system error (`F06`)** — Groq free-tier 429 (`TPM`); answer judging `skipped` by user decision (`eval/experiments.yaml`; partial pre-decision scores in `summary.json` are ignored).
> - **Current Blockers:** Live retries require Docker/Qdrant running (`docker compose up -d qdrant`, daemon stopped 2026-12-20) + `GROQ_API_KEY` generator quota + backing up gitignored `eval/results/*/`. Tier 2 answer judging additionally requires explicit user approval for judge quota.
> - **Retrieval Decision (2026-12-20 deterministic in-memory reproduction + permutation tests):** `05-B2 (MMR)` is a **statistically significant chunk-ranking regression** (`nDCG@4` `p_BH=0.0226` on `n=31`, `m=2` per-metric BH; `p_BH=0.0565` under `m=10` across all chunk tests) despite significantly higher document diversity (`p=0.0002`, `n=30` recorded). `05 (Decomposition)` shows **no meaningful retrieval gain** over `01` (`Recall@8 +0.0179`, `p=0.9997`, `n=28`; `1/27/0` W/T/L) while doubling LLM calls and adding latency/tokens. `05-B1 (top_k=8)` achieves the strongest raw chunk recall (`Recall@8 +0.0968`, `p=0.0593`, `n=31`; discrete sign-flip floor `0.0625` for `d=5`) at 1 LLM call, but doubles context (`+97.8%` chars on `n=31` / `+97.0%` on `n=29` recorded) and fails the §9 on-target share gate on A/B/F.

Design specification: [PHASE-3.1-DESIGN.md](PHASE-3.1-DESIGN.md).

---

## 1. Configuration Summary (Control vs Treatment)

| ID | Run ID | Config (`eval/configs/`) | Fingerprint | Graph / Retrieval Variable |
|---|---|---|---|---|
| **01** (Control) | `20261001T173531Z-baseline-basic-rag-63bf3b5f-6227d9` | `baseline-basic-rag.yaml` | `63bf3b5f990cc9e5` | `basic_rag:build_graph`, dense `similarity`, `top_k: 4` |
| **05** (Phase 3.1) | `20261027T015308Z-phase3-1-decomposition-d53636ae-0aa48c` | `phase3-1-decomposition.yaml` | `d53636ae426cd64f` | `decompose_rag:build_graph`, `max_sub_questions: 3`, `max_context_chunks: 8`, dense `top_k: 4` per sub-question |
| **05-B1** (Control B1) | `20261027T014328Z-control-b1-topk8-edde1732-fc1b0f` | `control-b1-topk8.yaml` | `edde17323d8722cd` | `basic_rag:build_graph`, dense `similarity`, `top_k: 8` |
| **05-B2** (Control B2) | `20261027T011814Z-control-b2-mmr-dc235c8a-ba5af9` | `control-b2-mmr.yaml` | `dc235c8ab5693621` | `basic_rag:build_graph`, dense `mmr`, `top_k: 4`, `fetch_k: 20` |

All four configs share the same golden dataset (`peps-v1`, 42 items), corpus (`peps`, 13 PEPs), Docling 480-token chunking, `BAAI/bge-small-en-v1.5` embeddings, collection (`peps_v1_bge_small_docling_480`), generator (`groq / openai/gpt-oss-120b`, temperature 0), generation prompt (`basic_rag.SYSTEM_PROMPT`), and qrels (`peps_v1_bge_small_docling_480.json`).

---

## 2. Interim Retrieval Results (Paired, Retrieval Layer Only)

> Retrieval quality and answer quality are strictly separated (`docs/ai-development/EXPERIMENT_RULES.md`). Partial Ragas numbers in `summary.json` (`n=12` for `05`, `n=1` for `05-B1`) are **not** comparable and are omitted from conclusions here.

### 2.1 Four-Way Comparison (`01` vs `05` vs `05-B1` vs `05-B2`, `n = 26` paired)

Excluded by `benchmark.py --experiments 01 05 05-B1 05-B2 --k 4 8` due to system errors in at least one run: `B02`, `C05`, `E05`, `F02`, `F06`, `G02` (`E05` is out-of-corpus without qrels).

| Experiment | Status | Chunk R@4 | Chunk R@8 | Chunk MRR | Chunk nDCG@8 | Doc R@4 | Doc R@8 | Doc nDCG@8 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| **01 Basic RAG** | COMPLETE | 0.587 | 0.587 | 0.673 | 0.575 | 0.981 | 0.981 | 0.968 |
| **05 Decomposition** | IN PROGRESS | 0.587 | 0.606 | 0.673 | 0.584 | 0.981 | 0.981 | 0.968 |
| **05-B1 (`top_k=8`)** | IN PROGRESS | 0.587 | **0.663** | **0.679** | **0.604** | 0.981 | 0.981 | 0.968 |
| **05-B2 (`MMR`)** | RETRIEVAL ONLY | **0.446** | **0.446** | **0.590** | **0.470** | 0.981 | 0.981 | 0.959 |

### 2.2 Pairwise Comparisons vs `01 Basic RAG`

- **`01 vs 05` (`n = 28` paired; excluded: `C05`, `F02`, `G02`):**
  - Chunk: R@4 `0.616 → 0.616`, R@8 `0.616 → 0.634` (`+0.018`), MRR `0.673 → 0.673`, nDCG@8 `0.587 → 0.596` (`+0.009`).
  - Document: R@4 `0.982 → 0.982`, R@8 `0.982 → 0.982`, MRR `0.982 → 0.982`, nDCG@8 `0.970 → 0.970`.
- **`01 vs 05-B1` (`n = 29` paired; excluded: `B02`, `E05`, `F06`, where `E05` has no qrels):**
  - Chunk: R@4 `0.560 → 0.560`, R@8 `0.560 → 0.664` (`+0.104`), MRR `0.638 → 0.655` (`+0.017`), nDCG@8 `0.550 → 0.591` (`+0.041`).
- **`01 vs 05-B2` (`n = 30` paired; excluded: `F06`):**
  - Chunk: R@4 `0.575 → 0.436` (`-0.139`), MRR `0.628 → 0.553` (`-0.075`), nDCG@8 `0.548 → 0.450` (`-0.098`).
  - Document: R@4 `0.950 → 0.967` (`+0.017`), MRR `0.983 → 0.983`, nDCG@8 `0.946 → 0.947` (`+0.001`). Multi-doc full coverage rose `8/13 → 11/13` (gained `C03`, `D01`, `D03`, `G02`; regressed `C02`; includes 3 Category D items).

### 2.3 Category Breakdown (`n = 26` four-way paired)

| Category | n | Chunk R@8 `01` | Chunk R@8 `05` | Chunk R@8 `05-B1` | Chunk R@4 `05-B2` |
|---|---:|---:|---:|---:|---:|
| A Direct factual | 7 | 0.857 | 0.857 | 0.857 | 0.714 |
| B Multi-sentence | 5 | 0.933 | 0.933 | 0.933 | 0.700 |
| C Multi-document | 5 | 0.167 | 0.167 | 0.167 | 0.067 |
| F Retrieval challenge | 4 | 0.250 | 0.250 | **0.500** | 0.250 |
| G Multi-hop | 5 | 0.550 | 0.650 | **0.750** | 0.350 |

---

## 3. Decomposition Behavior (`05` `recorded.sub_questions`, 39 Non-Errored Items)

Across the 39 non-errored items in `20261027T015308Z-phase3-1-decomposition-d53636ae-0aa48c/items.jsonl`, **9 items were split** (always 3 total queries: original + 2 sub-questions) and **30 items stayed unsplit** (1 query):

| Category | Non-errored / Total | Unsplit (1) | Split (>1) | Key Observations |
|---|---:|---:|---:|---|
| A Direct factual | 7 / 7 | 6 | 1 (`A02`) | `A02` split redundantly; all chunks remained `pep-0020`. |
| B Multi-sentence | 6 / 6 | 4 | 2 (`B01`, `B06`) | `B01` & `B06` pulled distractor PEPs alongside the target; `B03` stayed unsplit. |
| C Multi-document | 5 / 6 (`C05` err) | 2 (`C02`, `C04`) | 3 (`C01`, `C03`, `C06`) | **`C03` split cleanly into PEP 518 and PEP 621, yet dense `bge-small` still returned 5 chunks from `pep-0621` only** (`source_doc_recall = 0.5`). |
| D Ambiguous | 5 / 5 | 5 | 0 | Appropriate non-splitting; ambiguity remains unhandled (`clarification` is separate scope). |
| E Out-of-corpus | 6 / 6 | 5 | 1 (`E02`) | Compound out-of-corpus question split; all 6 still had no corpus evidence. |
| F Retrieval challenge | 5 / 6 (`F02` err) | 5 | 0 | Single-need questions stayed unsplit as intended. |
| G Multi-hop | 5 / 6 (`G02` err) | 3 (`G01`, `G04`, `G06`) | 2 (`G03`, `G05`) | `G03` split leaked an example hint (`typing.List vs built-in list`) but stayed on `pep-0585`; `G01`/`G04` require sequential hop chaining not expressible in one-shot decomposition. |

---

## 4. Key Interim Findings & Why Prerequisite Resolution Matters

1. **Control B2 (`MMR`) failed its retrieval hypothesis:** Global diversity (`MMR`, `fetch_k=20`) dropped chunk Recall@4 across A, B, C, and G (`0.575 → 0.436` at `n=30`), matching the pre-implementation probe's precision warning.
2. **Dense-embedding bottleneck explains `05`'s flat Category C result:** Splitting `C03` into `"What does PEP 518 store in pyproject.toml?"` and `"What does PEP 621 store in pyproject.toml?"` did **not** prevent single-document collapse onto `pep-0621` under dense `bge-small` retrieval — the exact identifier-blindness later fixed by Experiment 02 (`Hybrid BM25 + RRF`).
3. **Why `05` cannot be finalized yet:** Two of the 5 primary collapse/multi-hop targets (`C05` and `G02`) failed with Groq 429 errors in `05` and are currently excluded from paired metrics. Until `C05`, `F02`, `G02` (for `05`) and `B02`, `E05`, `F06` (for `05-B1`) are retried via `resume_eval.py --no-judge`, the 8-chunk comparison between `05` and `05-B1` is incomplete.

---

## 5. Required Actions to Finalize

1. **Start Docker / Qdrant (`docker compose up -d qdrant`)** on the host.
2. **Complete Tier 1 system calls (no judge quota):**
   - `python eval/runners/resume_eval.py eval/results/20261027T015308Z-phase3-1-decomposition-d53636ae-0aa48c --no-judge`
   - `python eval/runners/resume_eval.py eval/results/20261027T014328Z-control-b1-topk8-edde1732-fc1b0f --no-judge`
   - `python eval/runners/resume_eval.py eval/results/20261027T011814Z-control-b2-mmr-dc235c8a-ba5af9 --no-judge` (optional if finalizing `05-B2` 42/42)
3. **Re-run `benchmark.py --experiments 01 05 05-B1 05-B2 --k 4 8`** over all 31 answerable items and record the final Tier 1 retrieval decision.
4. **Tier 2 (only with explicit user approval for judge quota):** Resume Ragas judging for Experiment `02` (42 pending, best retrieval candidate so far) and/or `05` (29 pending) and `05-B1` (41 pending).

---

## 6. 2026-12-20 Recovery, Reproducibility & Statistical Audit Addendum

### 6.1 Exact Match In-Memory Qdrant Reproduction (Zero Server, Zero LLM)

Re-chunked `data/corpus/peps` (`455` chunks, Docling `HybridChunker`, `max_tokens=480`) and embedded locally with cached `BAAI/bge-small-en-v1.5` ONNX into `QdrantClient(location=":memory:")`:

| Run | Exact Chunk Order Match vs Recorded | Exact Chunk Set Match vs Recorded | Compared (Non-Error Answerable) |
|---|---:|---:|---:|
| **01** (`baseline-basic-rag`) | **31/31** | **31/31** | 31 |
| **05-B1** (`control-b1-topk8`) | **29/29** | **29/29** | 29 |
| **05-B2** (`control-b2-mmr`) | **30/30** | **30/30** | 30 |
| **05-replay** (recorded `sub_questions` + `merge_hits`) | **28/28** | **28/28** | 28 |

Retrieval reproduction is **100% deterministic**. Note: `05-replay` replays recorded `sub_questions` for the 28 non-errored answerable items and does **not** substitute for fresh LLM decomposition on `C05`, `F02`, `G02`.

### 6.2 Config Diff & Provenance Corrections
- `phase3-1-decomposition.yaml` also adds `+ target.record_keys: [sub_questions]` (omitted from §1 table; **`decomposition_error` is NOT recorded**, leaving `30/39` unsplit items ambiguous between genuine single-need vs. silent fallback). Frozen config was NOT modified (`guard.py verify: 14 OK`); any future fresh Exp 05 run should use a new config with `record_keys: [sub_questions, decomposition_error]`.
- All four original runs started with `git.dirty: true` (`01` at `94f161b0...`; `05`/`05-B1`/`05-B2` at `f5931c31...`); resumes ran across `94f161b0`/`41f6ef80`/`f96c37c4` (`01`, 6 resumes), `f5931c31` dirty / `5396d332` clean (`05`, 2 resumes), and `5396d332` dirty (`05-B1`, 1 resume).
- Root cause of **all 7 system errors** was **Groq free-tier HTTP 429** on `openai/gpt-oss-120b` (`05`: `C05` TPM, `F02` TPM, `G02` TPD; `05-B1`: `B02`/`E05`/`F06` TPM; `05-B2`: `F06` TPM).
- **MMR `lambda_mult` latent trap:** `langchain-qdrant==1.1.0` forwards `lambda_mult` straight to Qdrant `models.Mmr(diversity=lambda_mult)`, where `qdrant-client==1.19.1` computes `lambda_ = 1.0 - diversity` (inverted vs. LangChain docs). Because `05-B2` uses the default `0.5` (`1.0 - 0.5 == 0.5`), `05-B2` is **unaffected**; warning documented in `src/archagenticrag/rag/settings.py`.

### 6.3 Statistical Significance (Paired Sign-Flip Permutation Test, 20,000 Resamples, Seed `0`, BH-Adjusted)

Reuses `archagenticrag.evaluation.sweep.paired_p` and `scipy.stats.false_discovery_control`:

**Recorded 4-way paired (`n = 26`; excl. `B02`, `C05`, `F02`, `F06`, `G02`):**

| Exp | Chunk R@4 (Δ, W/T/L, `p`) | Chunk R@8 (Δ, W/T/L, `p`, `p_BH`) | Chunk MRR (Δ, W/T/L, `p`) | Chunk nDCG@8 (Δ, W/T/L, `p`, `p_BH`) | Doc R@8 (Δ) |
|---|---|---|---|---|---|
| **01** | `0.5865` | `0.5865` | `0.6731` | `0.5747` | `0.9808` |
| **05** | `0.5865` (`+0.0000`, 0/26/0, `1.0000`) | `0.6058` (`+0.0192`, 1/25/0, `0.9965`, `0.9965`) | `0.6731` (`+0.0000`, 0/26/0, `1.0000`) | `0.5838` (`+0.0091`, 1/25/0, `0.9965`, `0.9965`) | `0.9808` (`+0.0000`) |
| **05-B1** | `0.5865` (`+0.0000`, 0/26/0, `1.0000`) | `0.6635` (`+0.0769`, 3/23/0, `0.2416`, `0.3624`) | `0.6786` (`+0.0055`, 1/25/0, `1.0000`) | `0.6040` (`+0.0294`, 3/23/0, `0.2416`, `0.3624`) | `0.9808` (`+0.0000`) |
| **05-B2** | `0.4455` (`-0.1410`, 0/20/6, `0.0328`) | `0.4455` (`-0.1410`, 0/20/6, `0.0328`, `0.0984`) | `0.5897` (`-0.0833`, 0/21/5, `0.0606`) | `0.4705` (`-0.1042`, 0/19/7, `0.0173`, `0.0519`) | `0.9808` (`+0.0000`) |

**Full in-memory paired reproduction (`n = 31`, zero LLM, zero excluded items):**

| Exp | Chunk R@4 | Chunk R@8 (Δ, W/T/L, `p`, `p_BH`) | Chunk MRR (Δ, W/T/L, `p`, `p_BH`) | Chunk nDCG@4/8 (Δ, W/T/L, `p`, `p_BH`) | Doc R@4/8 (Δ) | Unique Docs | Chars Mean | In-Mem p50 ms |
|---|---|---|---|---|---|---:|---:|---:|
| **01** | `0.5887` | `0.5887` | `0.6398` | `0.5626` | `0.9516` | `1.77` | `3,966` | `5.89` |
| **05-B1** | `0.5887` (`+0.0000`) | `0.6855` (`+0.0968`, 5/26/0, `0.0593`, `0.0593`) | `0.6555` (`+0.0157`, 3/28/0, `0.2504`, `0.2504`) | `@8: 0.6015` (`+0.0389`, 5/26/0, `0.0593`, `0.0593`) | `0.9516` (`+0.0000`) | `2.35` | `7,843` | `5.18` |
| **05-B2** | `0.4543` (`-0.1344`, `p=0.0450`) | `0.4543` (`-0.1344`, 1/23/7, `0.0450`, `0.0593`) | `0.5672` (`-0.0726`, 1/24/6, `0.0490`, `0.0980`) | `0.4676` (`-0.0950`, 1/22/8, `0.0113`, **`0.0226`**) | `0.9677` (`+0.0161`) | `2.65` | `3,907` | `10.01` |

*Pairwise recorded context/diversity p-values:* `01 vs 05` (`n=28`): unique docs `1.75 → 1.82` (`p=0.4952`), chars `4,016 → 4,615`; `01 vs 05-B1` (`n=29`): unique docs `1.79 → 2.38` (`p=0.0004`), chars `3,867 → 7,619`; `01 vs 05-B2` (`n=30`): unique docs `1.77 → 2.67` (`p=0.0002`), chars `3,929 → 3,884`.

*Multi-doc subset (`n=10`, in-memory repro):* `05-B1` chunk `R@8`: `0.2583 → 0.4083` (`+0.1500`, 3/7/0, `p=0.2500`), doc `R@8`: `0.8500 → 0.8500`; `05-B2` chunk `R@8`: `0.2583 → 0.2083` (`-0.0500`, 1/7/2, `p=1.0000`), doc `R@8`: `0.8500 → 0.9000` (`+0.0500`, 2/7/1, `p=1.0000`).

*Statistical power & multiple-testing caveats:* With small nonzero paired difference counts, the exact two-sided sign-flip test has a discrete floor of `2 / 2^d` — for `05-B1` `R@8` on `n=31` (`d=5`, `5/26/0`), the floor is `0.0625` (20k Monte Carlo `0.0593`), so even a unanimous `5–0` win cannot reach `α=0.05`; on `n=26` (`d=3`), the floor is `0.2500`. BH adjustment mirrors `sweep.py` (`m=2` arms per metric on `n=31`, `m=3` on `n=26`, `m=1` on pairwise). Under a stricter BH correction across all 10 chunk tests (`5 metrics × 2 arms` on `n=31`), `05-B2` `nDCG@4/8` adjusts to `p_BH=0.0565`; note also that `nDCG@4` and `nDCG@8` are identical duplicate tests for `top_k=4` arms (`05-B2`).

*End-to-end latency & token cost (all 42 items for run totals; non-error items for per-item means/latency):* `01` `p50=6.92s`, `42` LLM calls, `54,192` tok (`1,290.3` tok/answered item); `05` `p50=11.16s`, `84` total calls (`78` non-error + `6` partial decomp), `77,387` total tok (`75,728` non-error = `1,941.7` tok/answered item, **`+50.5%`**); `05-B1` `p50=16.37s`, `42` total calls (`39` non-error), `85,308` tok (`2,187.4` tok/answered item, **`+69.5%`**); `05-B2` `p50=1.11s`, `42` total calls (`41` non-error), `52,523` tok (`1,281.1` tok/answered item, **`-0.7%`**; mean `5.25s`, `p95=24.42s`). Cost USD is `null` (`eval/pricing.yaml` has `prices: []`).

### 6.4 Remaining Answer Evaluation & Quota Estimate (Approval Required — Zero Live Calls Made)

| Experiment | Errored Items (Gen Retry) | Est. Gen Tokens (Retry) | Pending Non-Error Items | Missing Metric Slots | Est. Total Metric Slots (incl. Errored) | Judge Model |
|---|---|---:|---:|---:|---:|---|
| **01** | 0 | 0 | 3 (finalized) | 6 | 6 | `groq / qwen/qwen3.8-27b` |
| **05** | 3 (`C05, F02, G02`) | ~5,825 | 26 | 99 | **114** | `groq / qwen/qwen3.8-27b` |
| **05-B1** | 3 (`B02, E05, F06`) | ~6,562 | 38 | 163 | **174** | `groq / qwen/qwen3.8-27b` |
| **05-B2** | 1 (`F06`) | ~1,281 | 41 (`SKIPPED`) | 134 | 139 (`SKIPPED`) | skipped by decision |

**Recommendation:** Do **not** spend scarce judge quota completing `05` or `05-B2` first — prioritize **Experiment 02 (Hybrid BM25+RRF)** judging (42 pending, best retrieval arm so far). Only retry `05` (`C05, F02, G02`) and `05-B1` (`B02, E05, F06`) with `--no-judge` if full 31-item archival completeness is desired (and for any fresh `05` rerun, use a new config recording `decomposition_error`).

### 6.5 Offline Remediation Applied (2026-12-20)
- `src/archagenticrag/evaluation/resume.py`: preserve existing valid metrics on scorer-level exceptions during partial resume.
- `src/archagenticrag/evaluation/benchmark.py`: align `pass` count with `finished` (`not pending`) items so `IN PROGRESS` pass rates cannot exceed `1.0`.
- `src/archagenticrag/rag/settings.py`: enforce `decomposition.max_context_chunks >= retrieval.top_k` and document the `langchain-qdrant==1.1.0` MMR `lambda_mult` inversion trap.
- Added regression tests in `tests/evaluation/test_resume.py`, `tests/evaluation/test_benchmark.py`, and `tests/rag/test_decompose_rag.py`.
