# Phase 3D-02A — Test & Live Integration QA Report

## 1. Automated Quality Gates (Reported Per Category)

| Category | Command | Status | Exact Result |
|---|---|---|---|
| Frontend unit & store tests | `node --test simulator-ui/tests/playground-helpers.test.mjs simulator-ui/tests/visualization-foundation.test.mjs` | **PASS** | **27 passed, 0 failed, 0 skipped** (12 helpers + 15 visualization/store) |
| TypeScript | `simulator-ui\node_modules\.bin\tsc.cmd -p simulator-ui/tsconfig.json --noEmit` | **PASS** | **0 errors** (`TSC_EXIT=0`) |
| ESLint | `npm --prefix simulator-ui run lint` | **PASS** | **0 errors, 0 warnings** (`LINT_EXIT=0`) |
| Next.js production build | `npm --prefix simulator-ui run build` | **PASS** | **16/16 static pages** (`BUILD_EXIT=0`); `/playground` First Load JS = **219 kB** (`38.5 kB` chunk). Pre-existing `onnxruntime-web` / `@huggingface/transformers` webpack warnings unchanged. |
| Frozen artifact guard | `python .claude/hooks/guard.py verify` | **PASS** | **14 OK, 0 MISMATCH, 0 SKIPPED** |
| Python offline pytest | `.venv/Scripts/python -m pytest -q` | **FAIL (1 pre-existing, untouched)** | **519 passed, 15 skipped, 22 deselected, 1 failed:** `tests/evaluation/test_quota_safety.py::test_historical_exp02_and_baseline_compatibility_and_fingerprints` (`exp02_pending` 35 vs 42 — pre-existing baseline failure preserved untouched). |
| Python integration / live pytest | `-m integration`, `-m live` | **NOT RUN** | Deselected in offline pytest run; live playground backend execution verified independently below. |
| Live FastAPI API probe | `verify_backend_api.py` (offline sandbox + live network) | **PASS** | Sandbox confirmed HTTP `200` soft-error trace (`ConnectError: getaddrinfo failed`) & HTTP `400` bad provider; live probe confirmed real Groq `openai/gpt-oss-120b` HTTP `200` (`152` chunks, `4` retrieved, `1157` tokens, `21514.93 ms`). |
| Live Playwright + system Chrome QA | `qa_phase_3d_02a.py` against `uvicorn :8000` + `next start :3097` | **PASS** | **34/34 checks passed** (exit `0`), **WebGL 2.0**, **0 page errors**, **0 unexpected console errors**, **8 screenshots captured**. |

*(Only console error recorded across the entire Playwright session was the intentional HTTP `400 Bad Request` test for `provider="nonexistent_provider"`.)*

---

## 2. Live Backend Response Verified (Direct Browser `POST /api/playground/run`)

- **Question:** `"What file name and file format does PEP 518 specify for storing build system dependencies?"`
- **Provider / Model:** `groq` / `openai/gpt-oss-120b`
- **Corpus:** `Demo PEPs (5 docs: pep-0020, pep-0484, pep-0518, pep-0563, pep-0604)` (`152` chunks, Docling `max_tokens=480`)
- **Embedding / Retriever:** `BAAI/bge-small-en-v1.5` / `dense` (in-memory Qdrant; external server `localhost:6333` offline)
- **Latencies:** `total_latency_ms = 25662.27`, `retrieval_latency_ms = 27.02`
- **Context / Chunks / Citations:** `3552` chars (`888` approx tok), `4` retrieved chunks, `4` citations
- **Usage:** `llm_calls = 1`, `input_tokens = 1028`, `output_tokens = 129`, `total_tokens = 1157`, `estimated_cost_usd = null` (`eval/pricing.yaml` has no price entry)
- **IR Metrics (`ir-measures`):** `available = false`, `reason = "Demo PEP subset (5 docs) cannot be scored fairly against full-corpus qrels; switch to All PEPs."` (displayed honestly in UI as `—` with reason)
- **Real `TraceEvent`s:**
  1. `corpus` (`corpus_loader`) — `completed` · `4970.25 ms`
  2. `retrieve` (`basic_rag.retrieve`) — `completed` · `27.02 ms`
  3. `generate` (`basic_rag.generate`) — `completed` · `0.0 ms`
- **Answer excerpt:** `"PEP 518 specifies that build-system dependencies are stored in a file named pyproject.toml, which uses the TOML format."`

---

## 3. Live Browser QA Checks (`34/34 PASS`)

- `meta_api_200`: PASS (`GET /api/playground/meta` → HTTP `200`)
- `no_meta_error_banner`: PASS
- `default_2d_pressed`: PASS
- `webgl_canvas_mounted`: PASS (`873x460`, `WebGL 2.0 (OpenGL ES 3.0 Chromium)`)
- `initial_static_badge`: PASS (`STATIC ARCHITECTURE`)
- `demo_mode_entered_before_real`: PASS (`DEMO / SIMULATED`)
- `real_run_exits_demo_immediately`: PASS (`REAL EXECUTION · RUNNING`)
- `demo_button_disabled_while_running`: PASS
- `static_button_disabled_while_running`: PASS
- `cancel_button_visible_while_running`: PASS
- `inspector_state_running`: PASS (`RUNNING`)
- `2d_switch_during_run_preserves_state`: PASS (`Running...` + `Cancel` preserved)
- `no_duplicate_run_on_2d_switch`: PASS (`run_requests=1`)
- `no_duplicate_run_on_3d_switch_back`: PASS (`run_requests=1`)
- `real_run_response_received`: PASS (HTTP `200`)
- `real_run_no_backend_error`: PASS
- `completed_real_execution_badge`: PASS (`REAL EXECUTION`)
- `completed_inspector_state`: PASS (`COMPLETED`)
- `inspector_metrics_match_backend`: PASS (`25662.3 ms`, `27.0 ms`, `4`, `888 tok`, `1`, `1157`)
- `inspector_shows_provider_and_model`: PASS (`groq/openai/gpt-oss-120b`)
- `inspector_honest_qrels_unavailable`: PASS
- `all_9_3d_nodes_show_real_ok`: PASS (all 9 nodes show `OK`, zero `DEMO`)
- `retrieval_node_selected_completed`: PASS (`Similarity Search` → `completed`)
- `llm_node_selected_completed`: PASS (`LLM` → `completed`)
- `demo_after_real_labels_previous_metrics`: PASS (`Previous Real Run Metrics (not from Demo)`)
- `switch_demo_back_to_real_ok`: PASS (`REAL EXECUTION` / `COMPLETED`)
- `post_run_2d_preserves_llm_selection`: PASS (`Selected: LLM Generate`)
- `post_run_3d_preserves_real_state`: PASS (`run_requests=1`)
- `cancel_exits_running_state`: PASS (`Run Naive RAG` re-enabled)
- `cancel_shows_error_badge_not_playing`: PASS (`REAL EXECUTION · ERROR` / `ERROR`)
- `backend_400_failure_displayed`: PASS (`Unknown provider 'nonexistent_provider'...`)
- `backend_400_no_stale_metrics`: PASS (`No real run yet`)
- `zero_page_errors`: PASS (`[]`)
- `no_unexpected_console_errors`: PASS (`[]`)

*(Initial Playwright run had `28/34` because 6 string assertions compared lowercase against CSS `uppercase` `inner_text()`; no app defect was found. Re-running with `.lower()` achieved `34/34`.)*

---

## 4. Network Summary

1. `GET /api/playground/meta` → HTTP `200`
2. `POST /api/playground/run` (real Naive RAG, PEP 518, `groq/openai/gpt-oss-120b`) → HTTP `200` *(only 1 request across 3D→2D→3D mid-run and post-run toggles)*
3. `POST /api/playground/run` (cancelled by user via `Cancel` button) → aborted client-side cleanly
4. `POST /api/playground/run` (injected `provider="nonexistent_provider"`) → real FastAPI HTTP `400`

---

## 5. Screenshot Evidence

All screenshots saved under `docs/3d-visualization/screenshots/phase-3d-02a/` and visually inspected:

- [01-real-execution-starting.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-02a/01-real-execution-starting.png) — `REAL EXECUTION · RUNNING`, `Static`/`Demo` disabled, all 9 nodes `RUN`, Inspector `RUNNING`.
- [02-switch-2d-during-execution.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-02a/02-switch-2d-during-execution.png) — Mid-execution switch to `2D View`: `Cancel` and `Running...` preserved, all 4 SVG nodes `RUN`, zero duplicate POSTs.
- [03-completed-real-execution-3d.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-02a/03-completed-real-execution-3d.png) — Completed real 3D execution: `REAL EXECUTION`, all 9 nodes `OK`, `COMPLETED`, unobstructed real metrics (`25662.3 ms`, `27.0 ms`, `4`, `888 tok`, `1`, `1157`).
- [04-retrieval-activity-focus.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-02a/04-retrieval-activity-focus.png) — `Similarity Search` selected with `completed` emerald badge and retrieval configuration in Inspector.
- [05-llm-activity-focus.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-02a/05-llm-activity-focus.png) — `LLM` selected with `completed` emerald badge and single-pass configuration in Inspector.
- [06-real-metrics-inspector-and-trace.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-02a/06-real-metrics-inspector-and-trace.png) — KPI strip (`25662 ms`, `1157` tokens), real grounded `pyproject.toml`/`TOML` answer, 4 real PEP 518 citations, and real `Execution Trace` tab (`CORPUS`, `RETRIEVE`, `GENERATE`).
- [07-execution-cancelled-state.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-02a/07-execution-cancelled-state.png) — User cancellation: `REAL EXECUTION · ERROR`, `ERROR` state, `"Execution cancelled by user."` in banner + Inspector, zero stale `OK` badges/metrics.
- [08-execution-failure-state.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-02a/08-execution-failure-state.png) — Real FastAPI HTTP `400` failure: `REAL EXECUTION · ERROR`, `ERROR` state, exact `Unknown provider` message in Inspector, zero stale `OK` badges/metrics.
