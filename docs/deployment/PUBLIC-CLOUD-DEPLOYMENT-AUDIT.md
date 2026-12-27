# ArchAgenticRAG — Public Cloud Deployment Audit (Stage A)

**Branch:** `feat/rag-simulator`  
**Audit Base Commit:** `af3f359` (`Merge remote-tracking branch 'origin/main' into feat/rag-simulator`)  
**Status:** Read-only audit completed; zero `.env` secrets read or printed.

---

## 1. Executive Summary

Prior to Stage A remediation, deploying ArchAgenticRAG on Vercel failed for two separate reasons across recent commits, while the Python backend and Next.js frontend carried local-runtime assumptions and unauthenticated quota exposure. This audit documents every root cause, local dependency, stateful component, and security gap with file-level evidence.

---

## 2. Vercel Failure & Skip Root Cause Analysis

1. **`PYTHON_ENTRYPOINT_NOT_FOUND` on PR #1 (`848e325`) & PR #3 (`d5b8b80`, deployment `dpl_ETH682WWXUGm9g6vQabmC1i4AvjQ`):**
   - Vercel project `archagenticrag` had **`rootDirectory: null`** (repository root), confirmed by the Vercel PR #3 bot payload (`Canceled by Ignored Build Step` comment metadata).
   - At commit `d5b8b80` (prior to merging `origin/main`), no root `vercel.json` existed on `feat/rag-simulator`, so Vercel inspected repo root, found `pyproject.toml`, selected the Python runtime, and failed because FastAPI apps reside in `src/archagenticrag/playground/server.py` and `simulator-api/app/main.py`.
2. **Silent Skipped Deployment (`Canceled by Ignored Build Step`) on `af3f359` (status target `93pYgDjB1tMtGgrVQR5yK1TjK8tM`) and `main` (`9510232`):**
   - Commit `87ea198` introduced `vercel.json` with `ignoreCommand: "test -d simulator-ui && exit 1 || exit 0"`.
   - Merge commit `ab3873f` changed root `vercel.json` to unconditional `"ignoreCommand": "exit 0"`, which propagated into `9510232` and `af3f359`, causing Vercel to report GitHub commit status `success` while building nothing.
3. **Conflicting & Stale Lockfile in `simulator-ui/`:**
   - `simulator-ui/package-lock.json` (`lockfileVersion: 3`) was updated in commit `39faf0d` with `three`, `@react-three/fiber`, `@react-three/drei`, and `@types/three`.
   - `simulator-ui/pnpm-lock.yaml` had not been updated since `5038c31` and still listed removed packages (`@ai-sdk/groq`, `@ai-sdk/mistral`, `@vercel/analytics`). Pointing Vercel Root Directory to `simulator-ui` without fixing this causes `pnpm install --frozen-lockfile` failures because Vercel auto-selects `pnpm` when `pnpm-lock.yaml` is present.
4. **Missing Frontend & Docker CI Coverage:**
   - `.github/workflows/ci.yml` tested Python offline, Git hooks, and Qdrant integration, with zero checks for `simulator-ui` (`npm ci`, `lint`, `tsc`, `node --test`, `next build`) or `Dockerfile.playground`.

---

## 3. Local Runtime Dependency Scan (`localhost` / Local Paths / Caches)

Scanned `src/`, `simulator-ui/src/`, and `simulator-api/app/`:

| Location | Finding Before Remediation | Production Cloud Impact |
|---|---|---|
| `simulator-ui/src/app/config.ts` | Supported `NEXT_PUBLIC_SIMULATOR_API_URL` and silently fell back to `"http://localhost:8000"` everywhere. | Risked public URL exposure and silent `localhost` calls from Vercel if `SIMULATOR_API_URL` was omitted. |
| `simulator-ui/src/app/playground/components/playground-workspace.tsx` | Error banner instructed users to run `.venv/Scripts/uvicorn ...` with raw `String(err)`. | Leaked developer OS paths/commands in production UI. |
| `simulator-ui/src/app/playground/visualization/naive-rag-3d.ts` | Static label cited `localhost:6333`. | Misleading in cloud mode. |
| `src/archagenticrag/playground/corpus.py` | Imported `QDRANT_URL` once at import time, hardcoded `_DEFAULT_COLLECTION`, and instantiated `QdrantClient(url=...)` without `api_key`. | Could not authenticate against Qdrant Cloud Free or honor dynamic collection config. |
| `src/archagenticrag/playground/graph_rag.py` | Hardcoded `_REPO_ROOT / ".cache" / "rag_playground" / "graphs"`. | Assumed writable repository directory; lacked `PLAYGROUND_CACHE_DIR` container override and read-only fallback. |
| `src/archagenticrag/providers.py` & `simulator-api/app/providers.py` | `OLLAMA_BASE_URL` defaults to `http://localhost:11434/v1` (cloud auto-selection order excludes `ollama`). | Safe local-dev default only; cloud providers use configured HTTPS keys. |
| `src/archagenticrag/evaluation/langfuse_sync.py` | Uses `http://127.0.0.1:9` dummy sink when `tracing_enabled=False`. | Harmless offline stub (Eval CLI only, unused by Playground runtime). |
| `src/archagenticrag/rag/settings.py` | `QdrantSettings.url = "http://localhost:6333"` for frozen `eval/configs/*.yaml` experiments. | Preserved intact as frozen experiment baseline; Playground `corpus.py` remains isolated from frozen YAML fingerprints. |

---

## 4. Stateful Component & Persistence Classification

| Component | Location / Mechanism | Classification | Stage A Behavior & Notes |
|---|---|---|---|
| Pre-indexed PEP vectors (optional Qdrant Cloud mode) | `QdrantClient` (`corpus_mode="qdrant"`) | **Persistent** | Hosted on Qdrant Cloud Free (`1 GB RAM / 4 GB disk`). Auto-suspends after 1 week idle; deleted after 4 weeks idle. |
| Uploaded / custom documents (`corpus_mode="custom"`) & demo/all PEP in-memory vectors | `_CHUNK_CACHE`, `_INDEX_CACHE` (`QdrantClient(location=":memory:")`) | **In-memory only / Reconstructable** | Rebuilt on demand inside hosted Render container memory; lost on Render spin-down/restart. Do not claim cross-restart user document persistence. |
| Graph RAG entity/relationship graphs | `.cache/rag_playground/graphs/<key>.json` (`PLAYGROUND_CACHE_DIR`) | **Ephemeral / Reconstructable** | Stored in writable container `/tmp/playground-cache/graphs`; wiped on Render spin-down, reconstructed deterministically on next request. |
| FastEmbed ONNX & HuggingFace tokenizers | `FASTEMBED_CACHE_PATH`, `HF_HOME`, `_EMBEDDER_CACHE`, `_SPARSE_CACHE`, `_ENCODER_CACHE` | **Ephemeral / Reconstructable** | Downloaded on cold start to `/tmp/fastembed-cache` and `/tmp/hf-cache`; bounded in memory via LRU cache in production/Render. |
| Execution traces, metrics, playback history | Returned in `PlaygroundResponse` JSON; browser Zustand store | **In-memory only** | Client session scoped; Static & Demo playback modes run offline in browser without backend calls. |
| User sessions / authentication | `PLAYGROUND_API_TOKEN` BFF -> FastAPI header (`X-Playground-Token`) | **Stateless shared secret** | No end-user accounts or DB sessions in Stage A (see Security Audit for public abuse implications). |
| Legacy `/experiment` client embeddings | Browser `@huggingface/transformers` + `onnxruntime-web` (`Snowflake/snowflake-arctic-embed-xs`) | **Client-side ephemeral** | Executed inside user's browser Web Worker (`simulator-ui`). |

---

## 5. Pre-Remediation Security & Contract Gaps Identified

1. **CRITICAL/HIGH — Unauthenticated BFF & FastAPI LLM Quota Exposure:** All 8 Next.js API routes and both FastAPI apps had no auth and no rate limiting.
2. **HIGH — Incomplete `nvapi-` Redaction (`src/archagenticrag/playground/providers.py`):** `"api" in pat.pattern` matched `nvapi-`, keeping the full secret via `\1[REDACTED]`.
3. **MEDIUM — Unconfigured `QDRANT_API_KEY` (`src/archagenticrag/playground/corpus.py`):** `probe_qdrant_server` and `open_qdrant_readonly` ignored `QDRANT_API_KEY`.
4. **MEDIUM — Raw Error & Internal Detail Leaks:** `/api/pipelines` and `/api/simulate` lacked timeouts and returned `${String(error)}`; `simulator-api/app/main.py` returned raw `str(exc)`; `playground-workspace.tsx` displayed local `.venv` commands.
5. **MEDIUM — `.gitignore` & Security Headers:** Root `.gitignore` missed `.env.*`, `.vercel`, `*.pem`, `*.key`, `debug.log`; Next.js lacked `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`.
6. **ARCHITECTURAL BOUNDARY — Legacy `/experiment` Generation/Simulate Routes:** `simulator-api/app/main.py` (`naive|hybrid|adaptive|self_rag`, `torch`/`faiss-cpu`) is separate from `archagenticrag.playground.server:app` (`naive|advanced|modular|graph|agentic`) and is excluded from `Dockerfile.playground`. Client-only `/experiment` tabs (splitting, browser embeddings, UMAP) remain functional without backend calls, whereas `/api/chat` and `/api/simulate` require a separate `simulator-api` host if used outside localhost.
