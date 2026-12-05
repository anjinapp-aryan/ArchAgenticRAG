# ArchAgenticRAG — Development Status & Living Roadmap

> **Last updated:** 2026-12-05
> **Branch:** `feat/experiment-lab-hybrid-fallback` (PR #1 `OPEN` against `main` — do not merge without approval)
> **Baseline fingerprint:** `63bf3b5f990cc9e5` (`guard.py verify`: `14 OK, 0 MISMATCH, 0 SKIPPED`)

---

## 1. Current Milestone & Executive Summary

- **Active milestone:** **Milestone 1 (P0/P1)** — Repository audit, security/code consistency fixes, living roadmap creation, and Phase 3.1/Control interim retrieval analysis.
- **Next eligible milestone:** **Milestone 2 (P1/P2)** — Completed Experiment 04 (Query Rewrite) prerequisite, reuse, and architecture audit ([EXPERIMENT-04-QUERY-REWRITE-AUDIT.md](../EXPERIMENT-04-QUERY-REWRITE-AUDIT.md): **DEFER now** until `05` retries and `02` judging decisions are resolved). Next safe offline design target when ready: **Phase 3.2 (Clarification for Category D `0/5`)** or **Experiment 06 (CRAG)** design audit.

---

## 2. Experiment & Phase Status Matrix

| ID | Name / Scope | Code | Run Status (`eval/results/`) | Retrieval Result (Tier 1) | Answer Result (Tier 2) | Report / Design |
|---|---|---|---|---|---|---|
| **01** | Basic RAG (Frozen Baseline) | Done | `COMPLETE` (42/42, 0 err, 3 finalized gaps) | Baseline (`R@4 0.589`, `MRR 0.640`, n=31) | `27/42` pass, Faith `0.847`, Corr `0.724` | [PHASE-2-BASELINE-RESULTS.md](../PHASE-2-BASELINE-RESULTS.md) |
| **02** | Hybrid Retrieval (dense + BM25, RRF) | Done | `IN PROGRESS` (42/42 answered, 0 err; 42 judge pending) | **WIN** (`R@4 0.680`, `MRR 0.761`, n=31) | `NOT RUN` (awaiting user judge approval) | [EXPERIMENT-02-HYBRID-RETRIEVAL.md](../EXPERIMENT-02-HYBRID-RETRIEVAL.md) |
| **03** | Hybrid + Cross-Encoder Reranking | Done | `IN PROGRESS` (42/42 answered, 0 err; 42 judge pending) | **REGRESSION** vs 02 (`R@4 0.648`, `MRR 0.691`, n=31) | `NOT RUN` (not prioritized over 02) | [EXPERIMENT-03-RERANKING.md](../EXPERIMENT-03-RERANKING.md) |
| **05** | Multi-Query Decomposition (Phase 3.1) | Done | `IN PROGRESS` (39/42 answered, **3 err: C05, F02, G02**; 13 judged, 29 pending) | **INTERIM** (`R@8 0.634` vs `0.616` at n=28; incomplete until errors retried) | `IN PROGRESS` (n=12; non-comparable) | [EXPERIMENT-05-DECOMPOSITION-INTERIM.md](../EXPERIMENT-05-DECOMPOSITION-INTERIM.md) |
| **05-B1** | Control B1 (`top_k=8`) | Done | `IN PROGRESS` (39/42 answered, **3 err: B02, E05, F06**; 1 judged, 41 pending) | **INTERIM** (`R@8 0.664` vs `0.560` at n=29; beats 05 on n=26) | `IN PROGRESS` (n=1) | [EXPERIMENT-05-DECOMPOSITION-INTERIM.md](../EXPERIMENT-05-DECOMPOSITION-INTERIM.md) |
| **05-B2** | Control B2 (`MMR`, `fetch_k=20`) | Done | `RETRIEVAL ONLY` (41/42 answered, **1 err: F06**; judging `skipped`, partial pre-decision scores ignored) | **INTERIM REGRESSION** (`R@4 0.436` vs `0.575` at n=30) | `SKIPPED` (user decision 2026-10-27) | [EXPERIMENT-05-DECOMPOSITION-INTERIM.md](../EXPERIMENT-05-DECOMPOSITION-INTERIM.md) |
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
- **[BLOCKER — Infrastructure]** Docker Desktop / Qdrant (`localhost:6333`) is down on this host, blocking integration tests (`-m integration`) and `resume_eval.py --no-judge`.
- **[APPROVAL GATE]** PR #1 (`feat/experiment-lab-hybrid-fallback` → `main`) is `OPEN`; do not merge or push without explicit user approval.

### P1 — Existing Incomplete Work & Prerequisite Decisions
- **[OPEN]** PR #1 needs the Phase 4.1 fixes pushed, then green CI including `integration-qdrant`.
- **[OPEN, known gap]** `benchmark.py` reads a run manifest's dataset path as written; a run recorded on Windows would report no qrels on Linux.
- **[OPEN, known gap]** `guard.py verify` reports fingerprints as `SKIPPED`, not `MISMATCH`, if computing them fails.
- **[DONE in Milestone 1]** Interim retrieval report for Phase 3.1 (`05`) + Controls (`05-B1`, `05-B2`) and stale doc/registry sync.
- **[BLOCKED on Qdrant]** Retry failed system calls via `resume_eval.py --no-judge` for `05` (`C05`, `F02`, `G02`), `05-B1` (`B02`, `E05`, `F06`), and `05-B2` (`F06`).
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

## 4. Test & Verification Status (Latest Observed, 2026-12-05)

**CI on the pushed PR head `689d7f1` is red** (run 47504818782): `linux-hooks` PASS; `offline-tests` FAIL (416 passed, 7 failed, 2 skipped, 22 deselected); `integration-qdrant` SKIPPED.

The fixes below are local and **not pushed**, so Linux CI has not seen them. Windows, in a checkout without `eval/results/` or `.env`:

- **Offline tests:** `PASS` (461 passed, 1 skipped: run-results secret check, 22 deselected = NOT RUN).
- **Linux offline tests and Linux hook job on the fix:** `NOT RUN`.
- **Integration (`-m integration`):** `BLOCKED` locally (Docker daemon not running); never executed in CI.
- **Live (`-m live`):** `NOT RUN`.
- **Frozen artifacts (`guard.py verify`, machine that holds the baseline run):** `PASS` (14 OK, 0 MISMATCH, 0 SKIPPED).

---

## 5. Decisions & Log

| Date | Milestone | Decision / Finding |
|---|---|---|
| 2026-12-05 | Audit | Verified PR #1 `OPEN`, clean tree on `feat/experiment-lab-hybrid-fallback`, baseline fingerprint `63bf3b5f990cc9e5` intact (`14 OK`), Qdrant unreachable. |
| 2026-12-05 | Milestone 1 | Diagnosed `05` dense collapse on `C03` despite accurate sub-question split; confirmed `05-B2` (`MMR`) interim retrieval regression (`R@4 0.436` vs `0.575`). |
| 2026-12-05 | Milestone 1 | Fixed non-fallback HTTP error body redaction in `provider_fallback.py`, added `sparse_embeddings`/`encoder` & error recording parity in `decompose_rag.py`, synced studio/docs/registry. |
| 2026-12-05 | Phase 4.1 | Config fingerprints now hash dataset paths in their Windows form on every OS, so recorded values are unchanged and Linux can reproduce them. Docs may name the gitignored run files listed in the frozen register. A secret that only starts like a placeholder is no longer skipped by the scanner. `docling-core` is pinned to 2.99.0: a fresh install resolved a newer release that chunks the corpus differently from the frozen qrels. |
| 2026-12-05 | Milestone 2 | Completed Experiment 04 audit (`DEFER now`; architectural blueprint ready if later authorized) and prerequisite decision matrix in `EXPERIMENT-04-QUERY-REWRITE-AUDIT.md`. |
