# Experiment 05 (Phase 3.1): Query Decomposition & Controls B1/B2 — Interim Retrieval Report

> **Status: INTERIM — Incomplete Run (`IN PROGRESS`).**
> - **05 (Query Decomposition):** 39/42 answered; **3 system errors (`C05`, `F02`, `G02`)** pending `resume_eval.py --no-judge`; 13/42 judged (29 pending).
> - **05-B1 (Control `top_k=8`):** 39/42 answered; **3 system errors (`B02`, `E05`, `F06`)** pending `--no-judge`; 1/42 judged (41 pending).
> - **05-B2 (Control `MMR`):** 41/42 answered; **1 system error (`F06`)**; answer judging `skipped` by user decision (`eval/experiments.yaml`; partial pre-decision scores in `summary.json` are ignored).
> - **Current Blocker:** Docker/Qdrant (`localhost:6333`) is offline on this host, blocking `--no-judge` retries of the 7 failed system calls; Tier 2 answer judging additionally requires explicit user approval for judge quota.
> - **No formal WIN/MIXED/REGRESSION decision is declared for Experiment 05 yet** until `C05`, `F02`, `G02` (which include two primary multi-document/multi-hop targets) are retried and compared on the full 31-item answerable set. **Control B2 (`MMR`) shows a clear interim retrieval regression** on all available paired subsets (`n=26` and `n=30`).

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
