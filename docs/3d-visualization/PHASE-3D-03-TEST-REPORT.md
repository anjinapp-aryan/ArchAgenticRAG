# Phase 3D-03 — Test & Browser QA Report

## 1. Automated Quality Gates (Per Category)

| Category | Command | Status | Exact Result |
|---|---|---|---|
| Frontend unit & store tests | `node --test simulator-ui/tests/playground-helpers.test.mjs simulator-ui/tests/visualization-foundation.test.mjs simulator-ui/tests/advanced-rag-3d.test.mjs` | **PASS** | **35 passed, 0 failed, 0 skipped** (12 helpers + 15 foundation/store + 8 Advanced RAG 3D) |
| TypeScript | `simulator-ui\node_modules\.bin\tsc.cmd -p simulator-ui/tsconfig.json --noEmit` | **PASS** | **0 errors** (`TSC_EXIT=0`) |
| ESLint | `npm --prefix simulator-ui run lint` | **PASS** | **0 errors, 0 warnings** |
| Next.js production build | `npm --prefix simulator-ui run build` | **PASS** | **16/16 static pages**; `/playground` = `45.2 kB` (`226 kB` First Load JS). Pre-existing `onnxruntime-web` / `@huggingface/transformers` webpack warnings unchanged. |
| Frozen artifact guard | `python .claude/hooks/guard.py verify` | **PASS** | **14 OK, 0 MISMATCH, 0 SKIPPED** |
| Targeted Python regression tests | `.venv\Scripts\python.exe -m pytest tests/rag/test_hybrid_rag.py tests/rag/test_rerank.py tests/rag/test_fusion_window.py tests/playground/test_playground.py -q` | **PASS** | **75 passed, 0 failed, 0 skipped** (`8.36 s`) |
| Full Python offline pytest | `pytest -q` | **NOT RUN** | Targeted Advanced RAG/playground suite ran (`75 passed`); full suite previously had 1 unrelated pre-existing failure (`exp02_pending` 35 vs 42, untouched) |
| Python integration / live pytest | `-m integration`, `-m live` | **NOT RUN** | No live LLM generator call spent for Advanced RAG in this phase; Qdrant server offline |
| Browser QA (main suite) | System Python Playwright + Chrome (`qa_phase_3d_03.py` against `uvicorn :8000` + `next start :3098`) | **PASS** | **19/19 checks passed**, WebGL 2.0 (`873×460`), **0 page errors**, **0 unexpected console errors** |
| Browser QA (error & cancel suite) | System Python Playwright + Chrome (`qa_real_state_3d_03.py` against `uvicorn :8000` + `next start :3098`) | **PASS** | **7/7 checks passed**, real FastAPI HTTP `400` + abortable cancellation mid-run + 2D↔3D switch check, **0 page errors**, **0 unexpected console errors** |

---

## 2. Browser QA Checks — Main Suite (`19/19 PASS`)

- `playground_loaded`: PASS
- `default_2d_pressed`: PASS
- `advanced_2d_nodes_present`: PASS (`Dense Vector`, `BM25 Sparse`, `Client RRF`, `Cross-Encoder`, `Context Select`, `LLM Answer`)
- `webgl_canvas_mounted`: PASS (`873x460`, `WebGL 2.0 (OpenGL ES 3.0 Chromium)`)
- `initial_static_badge`: PASS (`STATIC ARCHITECTURE`)
- `all_11_advanced_nodes_mounted`: PASS (11/11 accessible HTML node buttons)
- `query_transform_passthrough_honest`: PASS (`pass-through`, `not implemented`)
- `bm25_selected_inspector`: PASS (`BM25 Retrieval`, `Qdrant/bm25`, `Keyword (BM25)`)
- `vector_selected_inspector`: PASS (`Vector Retrieval`, `cosine`, `Semantic (Vector)`)
- `rrf_selected_inspector`: PASS (`RRF Fusion`, `weight / (rank + 1)`)
- `reranker_enabled_inspector`: PASS (`ENABLED (experimental)`, `Exp 03`)
- `reranker_disabled_bypass`: PASS (`DISABLED (bypassed)`, `bypass`)
- `all_7_camera_presets_exist`: PASS (`Full`, `Query Transform`, `Keyword (BM25)`, `Semantic (Vector)`, `Hybrid / RRF`, `Reranking`, `Context & Gen`)
- `switch_3d_to_2d_preserves_rrf_selection`: PASS (`Selected: Client RRF`, `runs=0`, `had_rrf_before=True`)
- `switch_2d_to_3d_preserves_rrf_selection`: PASS (`rrf fusion`, `runs=0`)
- `demo_mode_labeled_simulated`: PASS (`DEMO / SIMULATED`, `"no backend call"`)
- `naive_rag_3d_regression_ok`: PASS (9-node Naive 3D mounts cleanly after Advanced 3D)
- `zero_page_errors`: PASS (`[]`)
- `no_unexpected_console_errors`: PASS (`[]`)

## 3. Browser QA Checks — Error & Cancellation Suite (`7/7 PASS`)

- `adv_real_backend_400_error_state`: PASS (real FastAPI HTTP `400` → `REAL EXECUTION · ERROR`, `"No real run yet"`, exact provider error message)
- `adv_qt_stays_passthrough_in_real_error`: PASS (`Query Transform` stays `pass-through`)
- `adv_cancel_button_visible_while_running`: PASS
- `adv_2d_switch_preserves_cancel_mid_run`: PASS
- `adv_cancel_clean_exit`: PASS (`"Execution cancelled by user."`, `REAL EXECUTION · ERROR`)
- `zero_page_errors`: PASS (`[]`)
- `no_unexpected_console_errors`: PASS (`[]`)

*(Combined Browser QA: **26/26 checks passed**.)*

---

## 4. Screenshots Captured (`docs/3d-visualization/screenshots/phase-3d-03/`)

- [01-advanced-2d-default.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/01-advanced-2d-default.png) — Advanced RAG default 2D SVG layout.
- [02-advanced-3d-full.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/02-advanced-3d-full.png) — Complete 11-node / 12-edge Advanced RAG 3D architecture with staggered labels and distinct parallel lanes.
- [03-advanced-3d-keyword-lane.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/03-advanced-3d-keyword-lane.png) — Lane A BM25 amber bar-chart geometry + Inspector.
- [04-advanced-3d-semantic-lane.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/04-advanced-3d-semantic-lane.png) — Lane B Query Embedding + Vector Retrieval sky optical geometry + Inspector.
- [05-hybrid-rrf-selected-inspector.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/05-hybrid-rrf-selected-inspector.png) — Hybrid Retrieval convergence + tapered violet RRF Fusion funnel + `weight / (rank + c)` formula in Inspector.
- [06-reranker-enabled.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/06-reranker-enabled.png) — Optional Cross-Encoder Rerank ON (`EXP`), dashed pink bay, `Disable Reranker` toggle, and Exp 03 regression warning.
- [07-reranker-disabled-bypass.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/07-reranker-disabled-bypass.png) — Optional Cross-Encoder Rerank OFF (`OFF`), muted slate bay, and arched emerald dashed bypass curve.
- [08-advanced-demo-mode.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/08-advanced-demo-mode.png) — Simulated Demo mode (`DEMO / SIMULATED`), step `6. RRF Fusion` (`6/9`), clean Inspector prose with zero backticks.
- [09-advanced-real-error-state.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/09-advanced-real-error-state.png) — Real FastAPI HTTP `400` error state confirming `Query Transform` stays `PASS-THRU` / `pass-through`.
- [10-advanced-cancel-state.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/10-advanced-cancel-state.png) — User cancellation state with `"Execution cancelled by user."` banner and toast.
- [11-naive-3d-regression.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/11-naive-3d-regression.png) — Naive RAG 3D regression check after switching from Advanced RAG 3D.

Machine-readable results: [qa-results.json](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/qa-results.json), [qa-real-state-results.json](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-03/qa-real-state-results.json).
