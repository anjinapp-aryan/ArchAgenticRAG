# Foundation Closure Integration & Regression Test Report

All test counts below were observed directly after the final Round 1 code and test remediations on `feat/rag-simulator` (with working-tree closure fixes on top of commit `64c7a8b`).

## 1. Execution Matrix

| Category | Exact Command / Environment | Observed Outcome | Status |
|---|---|---|---|
| **Playground Unit, Auth, Streaming & Concurrency** | `.venv/Scripts/python -m pytest tests/playground/ -v --tb=short` (sandbox) | `77 passed, 0 failed` (`12.27s`) | **PASS** |
| **Full Offline Python Suite** | `.venv/Scripts/python -m pytest -q` (sandbox) | `591 passed, 15 skipped, 22 deselected` (`30.47s`) | **PASS** *(git hook tests require Git outside sandbox)* |
| **Git Hook Suite** | `.venv/Scripts/python -m pytest tests/ai_development/test_git_hook.py -q` (`BypassSandbox: true`, Git bin on `PATH`) | `15 passed, 0 failed` (`30.55s`) | **PASS** |
| **Qdrant Local Stack Integration** | `.venv/Scripts/python -m pytest -m integration -v --tb=short` (`BypassSandbox: true`, running `archagenticrag-qdrant-1` `qdrant/qdrant:v1.19.1` on `localhost:6333`) | `18 passed, 610 deselected` (`57.76s`) | **PASS** |
| **Five-Strategy End-to-End Qdrant/Playground Check** | Read-only scratch check calling ASGI `POST /api/playground/run` and `POST /api/playground/stream` across `naive`, `advanced`, `modular`, `graph`, `agentic` with `peps_v1_bge_small_docling_480` / `peps_v1_bge_small_docling_480_hybrid_bm25` + `demo_peps` (`stub` zero-quota LLM) | `5/5` strategies passed sync (`200`) and AG-UI SSE (`RUN_STARTED -> RUN_FINISHED`, `19..92` frames, `0` errors) | **PASS** |
| **Frontend Unit, BFF & 3D Regression** | `node --test simulator-ui/tests/*.test.mjs` | `85 passed, 0 failed` (`0.27s`) | **PASS** |
| **Frontend Typecheck, Lint & Production Build** | `tsc -p simulator-ui/tsconfig.json --noEmit`, `npm --prefix simulator-ui run lint`, `npm --prefix simulator-ui run build` | `0` TS errors, `0` ESLint warnings/errors, `12/12` Next.js routes built (`1` pre-existing non-fatal `onnxruntime-web` webpack warning) | **PASS** |
| **Frozen Artifacts & Fingerprints** | `.venv/Scripts/python .claude/hooks/guard.py verify` | `14 OK, 0 MISMATCH, 0 SKIPPED` | **PASS** |
| **Secret Scanning** | `.venv/Scripts/python .claude/hooks/guard.py scan-staged` + `.venv/Scripts/python -m pytest tests/ai_development/test_secret_scanning.py -v` | `63 passed, 0 findings` (`5.18s`) | **PASS** |
| **Live LLM & Judge Suite (`-m live`)** | `tests/integration/test_live_evaluation.py` (2 tests) & `tests/integration/test_live_provider_fallback.py` (2 tests) | `4 collected` | **NOT RUN** *(zero-quota policy preserved)* |

## 2. Qdrant Integration Resolution (M4)

Contrary to the earlier Foundation Recovery note that marked Docker/Qdrant blocked (observed only because Standard Sandbox Mode blocks named pipes and port `6333`), Docker Engine `29.5.3` and container `archagenticrag-qdrant-1` (`qdrant/qdrant:v1.19.1`) were active on `localhost:6333` with `peps_v1_bge_small_docling_480` and `peps_v1_bge_small_docling_480_hybrid_bm25` ready. Running the isolated `-m integration` suite (`tests/integration/test_local_stack.py`, which creates and cleans up its own `test_integration_peps` collection while leaving baseline/hybrid collections read-only) verified Docling chunking, 384d FastEmbed vectors, Qdrant search, Phase 3.1 decomposition merge, committed qrels parity, hybrid BM25 + client RRF, deterministic fallback transport behavior on real Qdrant, and Experiment 03 cross-encoder reranking (`18/18 PASS`).

## 3. Live LLM Tests Justification (`NOT RUN`)

The 4 `-m live` tests (`test_one_golden_question_through_the_evaluator`, `test_phase31_one_golden_question_through_the_evaluator`, `test_primary_provider_success`, `test_simulated_primary_rate_limit_falls_back_to_a_real_provider`) require live Gemini/Groq/Ragas API quota and were intentionally left `NOT RUN`. Provider fallback, rate-limit `429` handling, non-fallback on `401`, and retrieval instrumentation contracts are already exercised against the real Qdrant stack via deterministic mock transports in `test_local_stack.py` and `tests/test_provider_fallback.py`.
