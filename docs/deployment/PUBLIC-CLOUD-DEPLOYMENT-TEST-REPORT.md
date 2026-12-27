# ArchAgenticRAG — Stage A Test & Verification Report

**Test Scope:** Offline verification, local production build, Node 24 compatibility, Python security & 5-architecture regression tests, local Next.js-to-FastAPI live HTTP verification, secret scans, and frozen artifact verification.  
**External Cloud Scope:** Production Vercel deployment, Render live deployment, Qdrant Cloud live cluster, and live LLM quota calls were **NOT RUN** (prohibited prior to owner deployment approval; Docker daemon is also not running locally).

---

## 1. Test Status Summary (Per Category)

| Category | Command / Target | Result | Counts / Observations |
|---|---|---|---|
| **Frozen Artifact Guard** | `python .claude/hooks/guard.py verify` | **PASS** | `14 OK, 0 MISMATCH, 0 SKIPPED` |
| **Python Offline Suite (Sandbox)** | `.venv/Scripts/python -m pytest -q` | **PASS / SKIPPED / NOT RUN** | `570 passed, 15 skipped, 22 deselected in 29.63s` (`15 skipped` = `tests/ai_development/test_git_hook.py` needing Git/`sh` on `PATH`; `22 deselected` = `18` integration + `4` live = **NOT RUN**) |
| **Git Hook & Secret Scanning Tests (Git on PATH)** | `tests/ai_development/test_git_hook.py tests/ai_development/test_secret_scanning.py -q` | **PASS** | `78 passed in 16.19s` (`15` git hook tests + `63` secret scanning tests) |
| **Playground & Security Suite (5 Architectures + Hardening)** | `.venv/Scripts/python -m pytest tests/playground/ -v --tb=short` | **PASS** | `56 passed in 11.14s` (`43` core 5-architecture & playground contract tests + `13` security/Qdrant/auth/rate-limit/cache/redaction tests) |
| **Integration Tests (`-m integration`)** | Qdrant container integration suite (`18` tests) | **BLOCKED / NOT RUN** | Docker daemon not running (`docker info` failed on named pipe `docker_engine`) |
| **Live Provider Tests (`-m live`)** | Real LLM / Langfuse suite (`4` tests) | **NOT RUN** | Intentionally not executed to preserve zero-paid / free-tier quota |
| **Frontend Dependency Tree Check** | `npm --prefix simulator-ui ls --depth=0` | **PASS** | Exit code 0; matches `package-lock.json` cleanly after removing stale `pnpm-lock.yaml` |
| **Frontend ESLint (Node 24)** | `npm --prefix simulator-ui run lint` | **PASS** | `✔ No ESLint warnings or errors` |
| **Frontend TypeScript (`tsc`)** | `.\simulator-ui\node_modules\.bin\tsc.cmd -p simulator-ui/tsconfig.json --noEmit` | **PASS** | Exit code 0 (`0` errors) |
| **Frontend Unit & BFF Tests (Node v24.23.0)** | `node --test simulator-ui/tests/*.test.mjs` | **PASS** | `82 passed, 0 failed, 0 skipped` across 8 `.test.mjs` files (`70` 3D/visualization/playback/helper tests + `12` new BFF security/config tests using mocked `globalThis.fetch`) |
| **Frontend Next.js 14 Production Build (Node v24.23.0)** | `npm --prefix simulator-ui run build` | **PASS** | Built `13` static/prerendered paths + `9` dynamic API routes; `.next/server` = `3.08 MB` (`86` files), `.next/static` = `4.04 MB` (`37` files), `.next/cache` = `547.80 MB` |
| **Live Local HTTP Integration (`next start` -> `uvicorn`)** | Python `urllib` probe against `next start :3124` + `uvicorn :8123` (`PLAYGROUND_ENV=production`) | **PASS** | Verified `/api/health` (`200`), security headers (`nosniff`, `DENY`, `strict-origin-when-cross-origin`), authenticated `/api/playground/meta` (`5` strategies, `13` docs), and direct unauthenticated FastAPI rejection (`401`) |
| **Docker Image Build (`Dockerfile.playground`)** | `docker build -f Dockerfile.playground` | **BLOCKED** | Docker CLI `29.5.3` present, Docker Desktop daemon not running (`//./pipe/docker_engine` unavailable) |
| **`.gitignore` Verification** | `git check-ignore -v` | **PASS** | Verified `.env.production`, `simulator-ui/.env.production`, `.vercel`, `debug.log`, `*.pem`, `*.key` ignored; `.env.example` and `simulator-ui/.env.example` unignored |
| **Diff / Whitespace Hygiene** | `git diff --check` | **PASS** | Exit code 0 |

---

## 2. Backend Memory RSS Measurement (Local Python 3.12 on Windows)

Measured `archagenticrag.playground.server:app` working set (`WorkingSetSize`) via Windows `GetProcessMemoryInfo` in production mode (`PLAYGROUND_API_TOKEN` active):

| Stage | RSS Working Set (MB) | Notes |
|---|---|---|
| FastAPI `app` import | `97.9 MB` | FastAPI + Pydantic + LangGraph modules loaded |
| After `GET /health` + `GET /api/playground/meta` | `173.8 MB` | Loaded `qdrant_client` probe, PEP manifest metadata, golden demo questions, pricing YAML |
| After Docling chunking `demo_peps` (`152` chunks) | `310.2 MB` | **Leaves `~201.8 MB` before Render Free's 512 MB cap**, before FastEmbed ONNX (`BAAI/bge-small-en-v1.5`) or reranker (`jina`/`bge`) weights load |

*(FastEmbed model download during the local sandboxed run was blocked by sandbox network policy `huggingface.co 403`, confirming why pre-warming or Qdrant Cloud `corpus_mode="qdrant"` avoids cold runtime Docling + ONNX spikes on Render Free 512 MB.)*

---

## 3. Five RAG Architecture Regression Verification

Verified offline in `.venv/Scripts/python -m pytest tests/playground/ -v` (`56 passed`) and `node --test simulator-ui/tests/*.test.mjs` (`82 passed`, including `advanced-rag-3d.test.mjs`, `modular-rag-3d.test.mjs`, `graph-rag-3d.test.mjs`, `agentic-rag-3d.test.mjs`, `unified-playback-engine.test.mjs`, `visualization-foundation.test.mjs`):
1. **Naive RAG:** `test_naive_rag_delegates_to_basic_rag` PASS; 2D/3D topology & playback tests PASS.
2. **Advanced RAG:** `test_advanced_rag_produces_before_after_rerank_and_compression` PASS; 2D/3D topology & playback tests PASS.
3. **Modular RAG:** 12 combinations (`[dense|mmr|hybrid_rrf]` x `[none|rewrite|decompose|hyde]`) + rerank fallback/warnings PASS; 2D/3D topology & playback tests PASS.
4. **Graph RAG:** Heuristic & LLM graph build, cache, traversal, `PLAYGROUND_CACHE_DIR` & read-only fallback PASS; 2D/3D topology & playback tests PASS.
5. **Agentic RAG:** Direct answer, retry loops, loop guard, `max_iterations` / `max_llm_calls` guardrails PASS; 2D/3D topology & playback tests PASS.
