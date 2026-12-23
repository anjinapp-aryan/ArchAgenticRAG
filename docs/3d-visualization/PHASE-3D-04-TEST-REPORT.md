# Phase 3D-04 — Test & Browser QA Report

## 1. Automated Quality Gates (Per Category)

| Category | Command | Status | Exact Result |
|---|---|---|---|
| Frontend unit & store tests | `cd simulator-ui; node --test tests/playground-helpers.test.mjs tests/visualization-foundation.test.mjs tests/advanced-rag-3d.test.mjs tests/modular-rag-3d.test.mjs` | **PASS** | **43 passed, 0 failed, 0 skipped** (`163.05 ms` — 12 helpers + 15 foundation/store + 8 Advanced 3D + 8 Modular 3D) |
| TypeScript | `cd simulator-ui; npx tsc --noEmit` | **PASS** | **0 errors** (exit code 0) |
| ESLint | `cd simulator-ui; npm run lint` | **PASS** | **0 errors, 0 warnings** (`✔ No ESLint warnings or errors`) |
| Next.js production build | `cd simulator-ui; npm run build` | **PASS** | **16/16 routes built**; `/playground` = `52.9 kB` (`234 kB` First Load JS; shared `87.4 kB`). Pre-existing `onnxruntime-web` / `@huggingface/transformers` webpack warnings unchanged. |
| Frozen artifact guard | `python .claude/hooks/guard.py verify` | **PASS** | **14 OK, 0 MISMATCH, 0 SKIPPED** |
| Targeted Python regression tests | `.venv/Scripts/python -m pytest tests/playground/test_playground.py tests/rag/test_hybrid_rag.py tests/rag/test_rerank.py tests/rag/test_fusion_window.py -q` | **PASS** | **75 passed, 0 failed, 0 skipped** (`11.22 s`) |
| Full Python offline pytest | `.venv/Scripts/python -m pytest -q` (run read-only by Agent E) | **FAIL (pre-existing)** | **519 passed, 1 failed (pre-existing `test_quota_safety.py` `EXP02_RUN` pending `35 == 42`), 15 skipped, 22 deselected (NOT RUN)** |
| Python integration / live pytest | `-m integration`, `-m live` | **NOT RUN** | Sandbox has no outbound LLM network; Qdrant server offline; judge/LLM quota preserved |
| Browser QA (Playwright + Chrome) | System Python Playwright + Chrome (`qa_phase_3d_04.py` against `uvicorn :8014` + `next start :3099`) | **PASS** | **17/17 checks passed**, WebGL canvas `873×460`, **0 page errors**, **0 unexpected console errors** |

---

## 2. Browser QA Checks (`17/17 PASS`)

Recorded in [qa-results.json](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/qa-results.json):

- `01_modular_2d_default`: **PASS** — 2D SVG rendered all 5 modular stages (`svg groups=9`).
- `02_modular_3d_full`: **PASS** — WebGL canvas `873×460`, 13 3D node buttons, `STATIC ARCHITECTURE` badge.
- `03_modular_3d_ingestion`: **PASS** — `Ingestion` bay preset focused cleanly.
- `04_modular_3d_embedding`: **PASS** — `Embedding` bay preset focused cleanly.
- `05_modular_3d_query_transform`: **PASS** — Query Transform switched to `rewrite`; `Query` bay focused.
- `06_modular_3d_retrieval_bay`: **PASS** — Swappable Retrieval Bay activated `dense_retriever` with 2 inactive slots (`MMR Retriever`, `Hybrid RRF`).
- `07_modular_3d_reranking_disabled`: **PASS** — Reranking bay rendered dashed bypass arc when disabled (`reranker='none'`).
- `08_modular_3d_reranking_enabled`: **PASS** — Reranking bay activated `jina-reranker-v1-tiny-en` (`EXP`).
- `09_modular_3d_context_gen`: **PASS** — `Context & Gen` bay focused with `Neighbor Window (±1)`.
- `10_modular_inspector_selected`: **PASS** — Inspector rendered responsibilities, configuration table, `Experimental` badge, Optional/Enabled badges, and clickable Incoming/Outgoing connections.
- `11_2d_3d_selection_config_sync`: **PASS** — 2D ↔ 3D preserved `Reranker` selection and live modular config.
- `12_modular_3d_demo_execution`: **PASS** — `DEMO / SIMULATED` badge, `Embedding / Hybrid` phase pill, step controls (`2/8`), and `"Simulated animation — no backend call, no real metrics"`.
- `13_modular_3d_real_error`: **PASS** — Real FastAPI HTTP `422` surfaced cleanly (`"Value error, corpus_mode='custom' requires non-empty document_text"`, `REAL EXECUTION · ERROR`).
- `14_modular_3d_cancel`: **PASS** — Mid-run 2D/3D toggle (1 request) + clean `Cancel` (`"Execution cancelled by user."`).
- `15_naive_3d_regression`: **PASS** — Naive RAG 3D intact (9 nodes, auto-reset to `STATIC ARCHITECTURE`).
- `16_advanced_3d_regression`: **PASS** — Advanced RAG 3D intact (11 nodes, reranker toggle works).
- `17_zero_page_and_console_errors`: **PASS** — `0` page errors, `0` unexpected console errors (1 expected HTTP `422` network log during check `13`).

*(Note: After Browser QA ran on the built bundle, one additional 2-line normalization fix for `DEFAULT_MODULAR_PLAN_CONFIG` in `modular-rag-3d.ts` and one unit assertion in `modular-rag-3d.test.mjs` were added; `node --test`, `tsc --noEmit`, `npm run lint`, `npm run build`, `guard.py verify`, and the 75 targeted Python tests all ran and passed after that final edit.)*

---

## 3. Screenshots Captured (`docs/3d-visualization/screenshots/phase-3d-04/`)

1. [01-modular-2d-default.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/01-modular-2d-default.png) — Modular RAG 2D SVG default comparison view.
2. [02-modular-3d-full.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/02-modular-3d-full.png) — Full 13-node / 15-edge Modular RAG 3D architecture across 6 bays.
3. [03-modular-3d-ingestion.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/03-modular-3d-ingestion.png) — Bay A: Input & Ingestion (`Document Loader`, `Chunking`).
4. [04-modular-3d-embedding.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/04-modular-3d-embedding.png) — Bay B: Embedding & Indexing (`Embedding Model`, `Vector Store`).
5. [05-modular-3d-query-transform.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/05-modular-3d-query-transform.png) — Bay C: Query Processing with `Query Rewrite (LLM)` enabled.
6. [06-modular-3d-retrieval-bay.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/06-modular-3d-retrieval-bay.png) — Bay D: Swappable Retrieval Bay (`Dense Retriever` active, `MMR` & `Hybrid RRF` inactive).
7. [07-modular-3d-reranking-disabled.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/07-modular-3d-reranking-disabled.png) — Bay E: Optional Reranking disabled (`OFF`) with emerald bypass arc.
8. [08-modular-3d-reranking-enabled.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/08-modular-3d-reranking-enabled.png) — Bay E: Optional Reranking enabled (`jina-tiny (exp.)`) + Exp 03 warning.
9. [09-modular-3d-context-gen.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/09-modular-3d-context-gen.png) — Bay F: Context Construction (`Neighbor Window ±1`) & Generation.
10. [10-modular-inspector-selected.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/10-modular-inspector-selected.png) — Selected `Reranker` module Inspector panel.
11. [11-modular-3d-demo-execution.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/11-modular-3d-demo-execution.png) — Demo execution state (`DEMO / SIMULATED`, `Embedding / Hybrid`, step `2/8`).
12. [12-modular-3d-real-error.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/12-modular-3d-real-error.png) — Real FastAPI HTTP 422 error state (`REAL EXECUTION · ERROR`).
13. [13-modular-3d-cancel.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/13-modular-3d-cancel.png) — User cancellation state (`"Execution cancelled by user."`).
14. [14-naive-3d-regression.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/14-naive-3d-regression.png) — Naive RAG 3D regression verification.
15. [15-advanced-3d-regression.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-04/15-advanced-3d-regression.png) — Advanced RAG 3D regression verification.
