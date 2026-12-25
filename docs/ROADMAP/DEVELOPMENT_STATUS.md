# ArchAgenticRAG — Development Status & Living Roadmap

> **Last updated:** 2026-12-20
> **Branch:** `feat/rag-simulator` (synced with `origin/feat/rag-simulator` at `453fb7d`). PR #1 state was last checked on 2026-12-05 — do not merge without approval
> **Baseline fingerprint:** `63bf3b5f990cc9e5` (`guard.py verify`: `14 OK, 0 MISMATCH, 0 SKIPPED`)

---

## 1. Current Milestone & Executive Summary

- **Active milestone:** **Milestone 1 (P0/P1)** — Repository audit, security/code consistency fixes, living roadmap creation, and Phase 3.1/Control interim retrieval analysis.
- **Next eligible milestone:** **Milestone 2 (P1/P2)** — Completed Experiment 04 (Query Rewrite) prerequisite, reuse, and architecture audit ([EXPERIMENT-04-QUERY-REWRITE-AUDIT.md](../EXPERIMENT-04-QUERY-REWRITE-AUDIT.md): **DEFER now** until `05` retries and `02` judging decisions are resolved). Next safe offline design target when ready: **Phase 3.2 (Clarification for Category D `0/5`)** or **Experiment 06 (CRAG)** design audit.

- **2026-12-07:** Retrieval sweep and optional `retrieval.prefetch_k` implemented ([RETRIEVAL-SWEEP.md](../RETRIEVAL-SWEEP.md)); OSS decisions recorded ([OSS_REUSE_DECISIONS.md](../architecture/OSS_REUSE_DECISIONS.md)). Retrieval screening can now run without Qdrant. Experiment 02's metrics depend on how equal RRF scores are ordered ([REPRODUCIBILITY-EXP02.md](../REPRODUCIBILITY-EXP02.md)).
- **2026-12-07 (later):** `fusion: client_rrf`, `dense_weight` and `neighbor_window` added; Experiment 12 (256-token chunks) [INCONCLUSIVE](../EXPERIMENT-12-CHUNK-256.md); [consolidation analysis](../architecture/RETRIEVAL_CONSOLIDATION.md) written, no refactor.
- **2026-12-19:** **RAG Playground** milestone completed and remediated ([RAG-PLAYGROUND.md](../RAG-PLAYGROUND.md)): fixed `simulator-api` collection mismatch (`peps_v1_bge_small_docling_480`), `adaptive`/`self_rag` UI-vs-LLM evidence parity & strict verdict parsing (with retry re-grading), tie ordering, payload bounds/CORS/500 redaction, `/api/chat` 422 handling & direct-payload allowlist, and `simulator-ui` ESLint/TS/Next.js build errors; fixed independent-review findings (`0 BLOCKER`, `5 HIGH` fixed, `7 MEDIUM` fixed, `2 LOW` fixed): construction-time single-provider `timeout`/`max_retries`, Graph `qdrant` backfill corpus isolation, partial-corpus/mismatched-collection qrels rejection, `_INDEX_CACHE` eviction race, Graph labeled relationship facts & `context_chars` accounting, `redact_secrets()` coverage across error paths & env values, Agentic retry call-budget guard (`calls + 4 > max_calls`) & consistent budget degradation, pre-expansion rank diffing & content-hash fallback chunk IDs, per-card comparison provider mismatch badge, `"fallback"` trace/diagram badges, `QdrantClient` close in `_try_qdrant_chunks`, and non-JSON rebuild guard. **Verdict: COMPLETE (offline + Qdrant integration verified 2026-12-19 for `naive`, `advanced`, `graph` isolated backfill, and `simulator-api` — not all five independently; daemon stopped 2026-12-20; live tests NOT RUN; see §4).**

### Major workstreams

| # | Workstream | State |
|---|---|---|
| W1 | Evaluation backlog (retries for 05, 05-B1, 05-B2; judging) | Root cause verified 2026-12-20: original failures were Groq free-tier 429 limits (not Qdrant). Retries need Qdrant started (stopped on 2026-12-20) + `GROQ_API_KEY` + backup of gitignored `eval/results/*/`; judging needs separate approval |
| W2 | Retrieval optimization (sweep, fusion depth) | Sweep, fusion depth, weighted fusion and neighbour window done; no gain shown beyond adding context |
| W3 | Pre-registered follow-up: 256-token chunks with hybrid retrieval | Experiment 12 run in memory: INCONCLUSIVE |
| W4 | Query transformation (rewrite, multi-query, HyDE) | Not started: needs LLM calls |
| W5 | Corrective and adaptive RAG, clarification | Not started: needs LLM calls |
| W6 | Hierarchical retrieval, GraphRAG, multimodal | Not started; GraphRAG indexing cost needs a decision |
| W7 | Production engineering and observability | Not started; consolidation analysed (GO WITH CONDITIONS), not implemented |

---

## 2. Experiment & Phase Status Matrix

| ID | Name / Scope | Code | Run Status (`eval/results/`) | Retrieval Result (Tier 1) | Answer Result (Tier 2) | Report / Design |
|---|---|---|---|---|---|---|
| **01** | Basic RAG (Frozen Baseline) | Done | `COMPLETE` (42/42, 0 err, 6 missing metric values across 3 finalized items) | Baseline (`R@4 0.589`, `MRR 0.640`, n=31) | `27/42` pass, Faith `0.847`, Corr `0.724` | [PHASE-2-BASELINE-RESULTS.md](../PHASE-2-BASELINE-RESULTS.md) |
| **02** | Hybrid Retrieval (dense + BM25, RRF) | Done | `IN PROGRESS` (42/42 answered, 0 err; 42 judge pending) | **WIN** (`R@4 0.680`, `MRR 0.761`, n=31) | `NOT RUN` (awaiting user judge approval) | [EXPERIMENT-02-HYBRID-RETRIEVAL.md](../EXPERIMENT-02-HYBRID-RETRIEVAL.md) |
| **03** | Hybrid + Cross-Encoder Reranking | Done | `IN PROGRESS` (42/42 answered, 0 err; 42 judge pending) | **REGRESSION** vs 02 (`R@4 0.648`, `MRR 0.691`, n=31) | `NOT RUN` (not prioritized over 02) | [EXPERIMENT-03-RERANKING.md](../EXPERIMENT-03-RERANKING.md) |
| **05** | Multi-Query Decomposition (Phase 3.1) | Done | `IN PROGRESS` (39/42 answered, **3 err: C05, F02, G02**; 13 judged, 29 pending; `decomposition_error` not recorded) | **NO GAIN** (`R@8 +0.018`, `p=0.9997`, n=28; `28/28` in-mem replay exact) | `IN PROGRESS` (n=12; non-comparable) | [EXPERIMENT-05-DECOMPOSITION-INTERIM.md](../EXPERIMENT-05-DECOMPOSITION-INTERIM.md) |
| **05-B1** | Control B1 (`top_k=8`) | Done | `IN PROGRESS` (39/42 answered, **3 err: B02, E05, F06**; 1 judged, 41 pending) | **MIXED** (`R@8 +0.097`, `p=0.0593`, n=31 in-mem exact; 2× context, fails §9 on-target gate) | `IN PROGRESS` (n=1) | [EXPERIMENT-05-DECOMPOSITION-INTERIM.md](../EXPERIMENT-05-DECOMPOSITION-INTERIM.md) |
| **05-B2** | Control B2 (`MMR`, `fetch_k=20`) | Done | `RETRIEVAL ONLY` (41/42 answered, **1 err: F06**; judging `skipped`, partial pre-decision scores ignored) | **REGRESSION** (`nDCG@4 -0.095`, `p_BH=0.0226` `n=31` `m=2` BH; doc diversity up `p=0.0002` `n=30`) | `SKIPPED` (user decision 2026-10-27) | [EXPERIMENT-05-DECOMPOSITION-INTERIM.md](../EXPERIMENT-05-DECOMPOSITION-INTERIM.md) |
| **04** | Query Rewrite | Not started | `NOT RUN` | Deferred (`DEFER / NO-GO now`: resolve `02`/`05` first; narrow `F03`/`F04` target) | — | [EXPERIMENT-04-QUERY-REWRITE-AUDIT.md](../EXPERIMENT-04-QUERY-REWRITE-AUDIT.md) |
| **06** | CRAG (Corrective RAG) | Not started | `NOT RUN` | — | — | Preliminary reuse audit done; queued after 04/05 |
| **07** | Adaptive RAG | Not started | `NOT RUN` | — | — | Queued (P2) |
| **08** | Self-RAG | Not started | `NOT RUN` | — | — | Queued (P2) |
| **09** | Agentic RAG (tool-augmented) | Not started | `NOT RUN` | — | — | Queued (P2/P3) |
| **10** | GraphRAG | Not started | `NOT RUN` | — | — | Queued (P3) |
| **11** | Multi-Agent RAG | Not started | `NOT RUN` | — | — | Queued (P3) |
| **—** | Multi-Provider Fallback (opt-in) | Done | Infrastructure only | — | — | [MULTI-PROVIDER-FALLBACK.md](../MULTI-PROVIDER-FALLBACK.md) |

---

## 3. Prioritized Backlog (P0 → P3)

### P0 — Safety, Foundations & Critical Blockers
- **[DONE in Milestone 1]** Non-fallback HTTP error body redaction in `src/archagenticrag/provider_fallback.py` (401/403/400/404/422 echoed keys redacted before returning to OpenAI SDK).
- **[DONE in Milestone 1]** `decompose_rag.build_graph` parity (`sparse_embeddings`, `encoder`, `eval_metadata["reranker"]`, non-`SubQuestions` error recording).
- **[INFRA — Verified 2026-12-19; stopped 2026-12-20]** Docker client `29.5.3` / Qdrant (`qdrant/qdrant:v1.19.1` on `localhost:6333`) verified healthy 2026-12-19 (`peps_v1_bge_small_docling_480` and `peps_v1_bge_small_docling_480_hybrid_bm25`, `455` points each); `-m integration` tests passed (`18/18`). On 2026-12-20, Docker Desktop daemon was stopped (`localhost:6333` unreachable); run `docker compose up -d qdrant` before Qdrant-dependent runs.
- **[APPROVAL GATE]** PR #1 (`feat/experiment-lab-hybrid-fallback` → `main`) is `OPEN`; do not merge or push without explicit user approval.

### P1 — Existing Incomplete Work & Prerequisite Decisions
- **[OPEN]** PR #1 needs the Phase 4.1 fixes pushed, then green CI including `integration-qdrant`.
- **[OPEN, known gap]** `benchmark.py` reads a run manifest's dataset path as written; a run recorded on Windows would report no qrels on Linux.
- **[OPEN, known gap]** `guard.py verify` reports fingerprints as `SKIPPED`, not `MISMATCH`, if computing them fails.
- **[DONE in Milestone 1]** Interim retrieval report for Phase 3.1 (`05`) + Controls (`05-B1`, `05-B2`) and stale doc/registry sync.
- **[RETRY AFTER FIX — Approval + Qdrant]** Retry failed system calls via `resume_eval.py --no-judge` for `05` (`C05`, `F02`, `G02`; 6 logical Groq calls) and `05-B1` (`B02`, `E05`, `F06`; 3 logical Groq calls); `05-B2` (`F06`; 1 logical Groq call) is `DEFER` (optional, judging skipped). Original errors were Groq 429 TPM/TPD (not Qdrant). Back up gitignored `eval/results/*/` outside `eval/results/` first (in-place mutation), start Qdrant, and pause ≥60s between `05` and `05-B1` (TPM budget).
- **[APPROVAL GATE — Judge Quota]** Decide whether to spend free-tier judge quota (`resume_eval.py`) on `02` Hybrid (42 pending — strongest retrieval arm), `05` (29 pending), and/or `05-B1` (41 pending).
- **[DONE in Milestone 2]** Formal Reuse Audit, Architecture Review & Experiment Design for **Experiment 04 (Query Rewrite)** ([EXPERIMENT-04-QUERY-REWRITE-AUDIT.md](../EXPERIMENT-04-QUERY-REWRITE-AUDIT.md)): verdict **DEFER now** (narrow 2-item `F03`/`F04` target; resolve `05` retries and `02` judging decision first).

### P2 — Core Agentic RAG Capabilities
- Experiment 04: Query Rewrite (pending Milestone 2 GO decision + Qdrant for Tier 1).
- Phase 3.2 / Clarification branch (addresses Category D `0/5` ambiguity gap).
- Experiment 06: CRAG (`retrieve → grade → transform_query → retry → generate`, closed-corpus abstention preserved, no Tavily/web search).
- Experiment 07: Adaptive RAG (query complexity / ambiguity / out-of-corpus routing).
- Experiment 08: Self-RAG (relevance + support/faithfulness reflection loop).
- Experiment 09: Tool-augmented Agentic RAG (scoped corpus/PEP metadata tools).

### P3 — Advanced Research & Production Architecture
- Experiment 10: GraphRAG (entity/PEP cross-reference graph over PEP metadata/citations).
- Experiment 11: Multi-Agent RAG (planner / retriever / verifier / synthesizer).
- Production hardening: local/Ollama or self-hosted Langfuse end-to-end validation, caching, async streaming, structured telemetry.

---

## 4. Test & Verification Status (Latest Observed)

**2026-12-20 (Current-Turn Verification — Exp 05 Recovery & Statistical Audit):**
- **Frozen artifacts (`guard.py verify`):** `PASS` (`14 OK, 0 MISMATCH, 0 SKIPPED`).
- **Offline tests (`root .venv`):** `PASS` — `493 passed, 15 skipped, 22 deselected` (`23.45s`; the 15 skipped are `tests/ai_development/test_git_hook.py`, which require `git` and `sh` in the shell environment; the 22 deselected are `18` integration + `4` live — `NOT RUN`).
- **In-memory Qdrant retrieval-only reproduction (zero server, zero LLM):** `PASS` — `455` chunks; exact chunk order & set match vs recorded runs: `01` `31/31`, `05-B1` `29/29`, `05-B2` `30/30`, `05-replay` `28/28`.
- **Docker / Qdrant check:** daemon stopped (`localhost:6333` unreachable) — `-m integration` (`18`) `BLOCKED` / `NOT RUN`.
- **Live tests (`-m live`, `4`):** `NOT RUN` (no live LLM or judge quota spent).

**2026-12-19 (Previously Verified — `2bb0d19` Offline QA Gate + Live Qdrant Integration recorded in `2ddbd99`):**
- **Offline tests (`root .venv`, `526` collected, on `2bb0d19`):** `PASS` — `504` passed (`489` non-hook incl. `43` in `tests/playground/` + `15` in `tests/ai_development/test_git_hook.py` run with Git bin on PATH outside sandbox), `0` failed, `22` deselected (`18` integration + `4` live).
- **`simulator-api` tests:** `PASS` — `13 passed, 40 warnings` (`16.49s`; pre-existing library warnings from FastAPI/FlashRAG/UMAP).
- **`simulator-ui` checks:** unit tests `PASS` (`12/12` via `node --test`), ESLint `PASS` (`No ESLint warnings or errors`), `tsc --noEmit` `PASS`, `next build` `PASS` (`16/16` static pages; 1 non-fatal `onnxruntime-web` webpack warning).
- **Integration tests (`-m integration`, `18` collected):** `PASS` — `18 passed, 508 deselected` (`54.18s`) against `qdrant/qdrant:v1.19.1` (`localhost:6333`; `peps_v1_bge_small_docling_480` and `peps_v1_bge_small_docling_480_hybrid_bm25`, `455` points each).
- **Live-Qdrant Playground & `simulator-api` validation (stub LLM, zero quota):** `PASS` — verified `naive`, `advanced`, `graph` (isolated backfill), strict qrels collection mismatch rejection, `simulator-api` Qdrant retrieval (`32` chunks, top `3` from `pep-0518`), prompt-vs-evidence parity (FlashRAG `Title: <line1>) <body>` format), non-retrieved exclusion, `umap.chunks` alignment, and `POST /api/simulate` HTTP `200` contract (not all five Playground architectures independently validated against live Qdrant).
- **Live tests (`-m live`, `4` collected):** `NOT RUN` (avoids free-tier / judge quota spend).
- **Frozen artifacts (`guard.py verify`):** `PASS` (`14 OK, 0 MISMATCH, 0 SKIPPED`).
- **Secret scan:** `PASS` (`0` value matches in repo & `eval/results`, `0` key-pattern hits in changed/untracked files, `test_secret_scanning.py` passed).

**2026-12-05 (Historical — Milestone 1, superseded by 2026-12-19 above):**
- **Offline tests:** `PASS` (`418 passed, 0 failed, 0 skipped; 22 deselected = NOT RUN` via `$env:PATH = "C:\Program Files\Git\bin;" + $env:PATH; .venv/Scripts/python -m pytest -q` with `BypassSandbox: true`; note on Windows, `asyncio` loopback sockets hang/fail inside network-isolated sandbox mode).
- **Integration tests (`-m integration`):** `BLOCKED` (Qdrant unreachable at `http://localhost:6333`; `4 passed, 14 skipped, 422 deselected` — all 14 Qdrant-dependent tests skipped).
- **Live tests (`-m live`):** `NOT RUN` (`4/440` tests collected; requires Qdrant + free-tier API quota).
- **Frozen artifacts (`guard.py verify`):** `PASS` (`14 OK, 0 MISMATCH, 0 SKIPPED`).

**2026-12-05 (Phase 4.1 Cross-Platform Fix `848e325`):**
- **Offline tests (Windows checkout without `eval/results/` or `.env`):** `PASS` (`461 passed, 1 skipped`, `22 deselected = NOT RUN`).
- **Frozen artifacts (`guard.py verify`):** `PASS` (`14 OK, 0 MISMATCH, 0 SKIPPED`).

---

## 5. Decisions & Log

| Date | Milestone | Decision / Finding |
|---|---|---|
| 2026-12-05 | Audit | Verified PR #1 `OPEN`, clean tree on `feat/experiment-lab-hybrid-fallback`, baseline fingerprint `63bf3b5f990cc9e5` intact (`14 OK`), Qdrant unreachable. |
| 2026-12-05 | Milestone 1 | Diagnosed `05` dense collapse on `C03` despite accurate sub-question split; confirmed `05-B2` (`MMR`) interim retrieval regression (`R@4 0.436` vs `0.575`). |
| 2026-12-05 | Milestone 1 | Fixed non-fallback HTTP error body redaction in `provider_fallback.py`, added `sparse_embeddings`/`encoder` & error recording parity in `decompose_rag.py`, synced studio/docs/registry. |
| 2026-12-05 | Phase 4.1 | Config fingerprints now hash dataset paths in their Windows form on every OS, so recorded values are unchanged and Linux can reproduce them. Docs may name the gitignored run files listed in the frozen register. A secret that only starts like a placeholder is no longer skipped by the scanner. `docling-core` is pinned to 2.99.0: a fresh install resolved a newer release that chunks the corpus differently from the frozen qrels. |
| 2026-12-05 | Milestone 2 | Completed Experiment 04 audit (`DEFER now`; architectural blueprint ready if later authorized) and prerequisite decision matrix in `EXPERIMENT-04-QUERY-REWRITE-AUDIT.md`. |
| 2026-12-20 | Audit | Reconciled doc checkpoint after `2ddbd99` (labelled 2026-12-05 historical test block, noted Docker daemon stopped on 2026-12-20, separated current-turn vs previously verified results). Audited `05`, `05-B1`, `05-B2` directly from `items.jsonl`/`manifest.json`: all 7 system errors were Groq 429 TPM/TPD (not Qdrant); `05` & `05-B1` recommended `RETRY AFTER FIX` (backup gitignored `eval/results/*/`, start Qdrant, `--no-judge` with Groq generator approval), `05-B2` `DEFER`. |
| 2026-12-20 | Exp 05 Recovery | Reproduced `01` (31/31), `05-B1` (29/29), `05-B2` (30/30), and `05-replay` (28/28) 100% identically in-memory (zero server, zero LLM). Ran paired permutation tests + BH correction: `05-B2 (MMR)` is a statistically significant chunk regression (`nDCG@4 p_BH=0.0226`) despite higher doc diversity (`p=0.0002`); `05` shows no gain (`R@8 p=0.9997`) + missing `decomposition_error` recording; `05-B1` borderline (`R@8 p=0.0593`, 2× context). Fixed `resume.py` metric wipe on scorer error, `benchmark.py` pending `PASS` skew, and `settings.py` `max_context_chunks >= top_k` validation. |
