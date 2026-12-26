# ArchAgenticRAG — Public Cloud Deployment Architecture (Stage A, Free Tier First)

**Deployment Target:** Stage A (Zero-Paid-Service Public Cloud Architecture)  
**Production Deployment Status:** **NOT DEPLOYED** (configured and verified locally pending owner approval).

---

## 1. Architecture Diagram

```text
  User Browser (2D SVG / 3D R3F+Three.js / Playback Engine / Web Worker ONNX)
       │
       │  HTTPS (same-origin /api/*, AbortController, no backend secrets in client bundle)
       ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │ Vercel Hobby (Next.js 14 — Root Directory: simulator-ui/)           │
  │  • Node.js 24.x runtime, npm ci, single simulator-ui/vercel.json    │
  │  • Security headers: nosniff, DENY, Referrer-Policy, Permissions    │
  │  • BFF Proxy Layer (/api/playground/*, /api/health, /api/chat, ...) │
  │    - Same-origin POST guard (403), body size limit (512 KiB -> 413) │
  │    - Process-local sliding-window rate limiter (429 + Retry-After)  │
  │    - Server-only SIMULATOR_API_URL (HTTPS enforced in prod)         │
  │    - Server-only X-Playground-Token attachment                      │
  │    - Fluid Compute maxDuration <= 300s (valid on Hobby & Pro)       │
  └───────────────────────────────┬─────────────────────────────────────┘
                                  │
                                  │ HTTPS + X-Playground-Token (constant-time)
                                  ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │ Render Free Web Service (Docker — Dockerfile.playground)            │
  │  • Entrypoint: archagenticrag.playground.server:app (1 worker)      │
  │  • Non-root appuser, writable /tmp/* caches, editable /app install  │
  │  • Startup fail-closed PLAYGROUND_API_TOKEN check (prod >= 16 char) │
  │  • Public /health & /health/ready; authenticated /api/playground/*  │
  │  • Independent rate limiter (429) & BodySizeLimitMiddleware (413)   │
  │  • Bounded LRU caches (PLAYGROUND_MAX_CACHE_ENTRIES=2 in prod)      │
  └──────────┬───────────────────────────────────────────┬──────────────┘
             │ QDRANT_URL + QDRANT_API_KEY               │ HTTPS LLM APIs
             ▼                                           ▼
  ┌──────────────────────────┐             ┌────────────────────────────┐
  │ Qdrant Cloud Free Tier   │             │ External LLM Providers     │
  │ • 1 GB RAM / 4 GB disk   │             │ • Groq / Gemini / Nvidia / │
  │ • Read-only server mode  │             │   OpenRouter / Cerebras /  │
  │   (corpus_mode="qdrant") │             │   SambaNova / xAI / etc.   │
  └──────────────────────────┘             └────────────────────────────┘
```

*(Local developer workflow remains 100% preserved: running `npm run dev` on `:3000` and `uvicorn archagenticrag.playground.server:app --port 8000` without `VERCEL` env falls back to `http://localhost:8000` and allows optional local `PLAYGROUND_API_TOKEN`.)*

---

## 2. Six Applied Technical Corrections

1. **Vercel Fluid Compute Function Duration (`maxDuration`):**
   - Verified official Vercel Fluid Compute limits: Hobby supports `300s` default and maximum; Pro/Enterprise support `300s` default and up to `800s` (`1800s` beta).
   - Configured `export const maxDuration = 90` on fast/meta/chat routes (`65_000 ms` upstream fetch timeout to absorb ~50–60s Render Free cold starts) and `maxDuration = 300` on `/api/playground/run` (`190_000 ms`), `/api/playground/graph/index` (`190_000 ms`), and `/api/playground/compare` (`285_000 ms`, giving a 15s margin before Vercel's `300s` wall-clock cap so sanitized JSON `504` responses return cleanly).
   - **Future improvement:** For very large multi-strategy comparisons or document indexing jobs exceeding 300s, adopt async job submission (`POST -> 202 job_id`) + status polling or SSE streaming.
2. **Actual Next.js Server Bundle Measurement (vs Local `.venv`):**
   - Measured actual built Next.js server output on Node 24: `.next/server` is **`3.08 MB` (`86` files)** and `.next/static` is **`4.04 MB` (`37` files)** (`.next/cache` is `547.80 MB` build-only cache excluded from serverless deployment). Both are far below Vercel's 250 MB serverless bundle limit.
   - Python Playground remains on a separate Docker container because of long-running LangGraph/Docling/FastEmbed execution, ONNX runtime caching, writable graph cache storage, and cold-start behavior — not an unverified guess about local `.venv` sizes.
3. **Layered Quota Abuse Protection (Beyond Shared Token Alone):**
   - Shared `PLAYGROUND_API_TOKEN` authenticates the Vercel BFF server to Render FastAPI, **not** individual end users.
   - To protect free-tier LLM quotas, layered controls were added: Vercel BFF same-origin `POST` check (`403`), `512 KiB` body limits (`413`), per-IP process-local BFF rate limits (`20/min` run/chat/simulate, `6/min` compare/graph-index -> `429`), backend-independent sliding-window rate limits (`30/min` run, `10/min` compare/graph-index -> `429`), Pydantic chunk/iteration/compare caps (`<= 5` compare strategies, `<= 16` Agentic LLM calls), and `BudgetAndUsageCallback`.
   - **Residual public access risk:** Because Vercel serverless BFF instances keep process-local counters and share egress IPs when calling Render, anonymous internet callers hitting different Vercel instances or using distributed IPs could still exhaust free LLM quotas unless **Vercel Deployment Protection / Firewall / per-user auth** is enabled in front of Vercel Preview/Production.
4. **CORS Is Not Authentication:**
   - Primary traffic flows `Browser -> Vercel BFF (same-origin) -> FastAPI` with `X-Playground-Token` + rate limits + body caps.
   - `SIMULATOR_CORS_ORIGINS` strictly controls browser direct access only; wildcard `*` is stripped automatically in production or when `PLAYGROUND_API_TOKEN` is configured.
5. **Node.js 24 Compatibility & Runtime Pinning:**
   - Node.js 20 reached EOL in March 2026. Verified full `simulator-ui` clean check (`npm ls`, `next lint`, `tsc --noEmit`, `82/82` `node --test`, `next build`) under **Node `v24.23.0`** (`npm 11.21.3`).
   - Pinned consistently in `simulator-ui/package.json` (`"engines": { "node": "24.x" }`), `simulator-ui/.nvmrc` (`24`), and `.github/workflows/ci.yml` (`node-version: "24"`).
6. **Single Canonical Vercel Configuration:**
   - Deleted root `vercel.json` (which contained `"ignoreCommand": "exit 0"`).
   - Created one canonical `simulator-ui/vercel.json` (`framework: "nextjs"`, `installCommand: "npm ci"`, `buildCommand: "npm run build"`) aligned with Vercel Dashboard `Root Directory = simulator-ui`, and removed stale `simulator-ui/pnpm-lock.yaml`.

---

## 3. Environment Variable Matrix (Names Only — Zero Secret Values)

| Variable | Owner / Service | Required | Scope | Purpose |
|---|---|---|---|---|
| `SIMULATOR_API_URL` | Frontend (Next.js Server BFF only) | **Req (Vercel Preview/Prod)**; Opt Local (`http://localhost:8000`) | Server-only | Base URL of hosted Render Playground service (`https:` required in Vercel Prod). |
| `PLAYGROUND_API_TOKEN` | Frontend BFF + Render Backend | **Req (Prod >= 16 chars)**; Opt Local | Server-to-server | Shared constant-time secret attached by Next.js BFF as `X-Playground-Token`. Never exposed to browser. |
| `BFF_RATE_LIMIT_RPM` | Frontend BFF | Opt (default `20` / `6`) | Server-only | Overrides BFF sliding-window requests/minute ceiling per client IP & bucket. |
| `PLAYGROUND_ENV` | Render Backend | Opt (`development` local; `production` in Docker) | Backend | Enables fail-closed `PLAYGROUND_API_TOKEN` validation, strict CORS, and `PLAYGROUND_MAX_CACHE_ENTRIES=2`. |
| `PLAYGROUND_RATE_LIMIT_RPM` | Render Backend | Opt (default `30` run; `10` compare/index) | Backend | Process-local backend rate limit ceiling. |
| `PLAYGROUND_MAX_BODY_BYTES` | Render Backend | Opt (default `524288` = 512 KiB) | Backend | Hard HTTP request body limit before JSON/Pydantic parsing (`413`). |
| `PLAYGROUND_TRUST_PROXY` | Render Backend | Opt (`1` behind Render/Cloud LB) | Backend | Trusts first `X-Forwarded-For` hop when set to `1`/`true`. |
| `PLAYGROUND_CACHE_DIR` | Render Backend | Opt (Docker `/tmp/playground-cache`) | Backend | Graph RAG JSON cache root directory (falls back safely to OS temp / no-disk mode if read-only). |
| `PLAYGROUND_MAX_CACHE_ENTRIES` | Render Backend | Opt (`2` prod/Render; `8` local) | Backend | Caps cached chunk/Qdrant `:memory:` entries and bounds ONNX embedder/reranker cache slots (`1` in constrained mode). |
| `SIMULATOR_CORS_ORIGINS` | Render Backend | Opt local (`localhost:3000`); **Set in Prod** | Backend | Allowed CORS origins if browser calls backend directly (wildcard `*` blocked when auth enabled or in prod). |
| `QDRANT_URL` | Render Backend | **Req for `corpus_mode="qdrant"`** (Opt local `http://localhost:6333`) | Backend only | Qdrant Cloud cluster URL (or local Docker Qdrant URL). |
| `QDRANT_API_KEY` | Render Backend | **Req for Qdrant Cloud Free** | Backend only | Passed dynamically to `QdrantClient` in `probe_qdrant_server` and `open_qdrant_readonly`; never logged/returned. |
| `QDRANT_COLLECTION` | Render Backend | Opt (default `peps_v1_bge_small_docling_480`) | Backend only | Default Qdrant collection name for read-only Qdrant queries. |
| `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `NVIDIA_API_KEY`, `XAI_API_KEY`, `OPENAI_API_KEY`, `CEREBRAS_API_KEY`, `SAMBANOVA_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Render Backend | Conditional (≥1 cloud key required for live LLM calls) | Backend only | External LLM provider credentials used strictly server-side. |
| `LLM_PROVIDER`, `LLM_PROVIDER_ORDER`, `*_MODEL` | Render Backend | Opt | Backend | Provider selection priority and model overrides (never auto-selects Ollama in cloud unless requested). |
| `FASTEMBED_CACHE_PATH`, `HF_HOME` | Render Backend | Opt (Docker `/tmp/fastembed-cache`, `/tmp/hf-cache`) | Backend | Writable model/tokenizer cache directories for container runtime. |

---

## 4. Qdrant Cloud & Collection Compatibility Notes

- **Supported Collections:** Dense baseline `peps_v1_bge_small_docling_480` (`BAAI/bge-small-en-v1.5`, 384d) and Hybrid `peps_v1_bge_small_docling_480_hybrid_bm25` (`BAAI/bge-small-en-v1.5` + `Qdrant/bm25` IDF).
- **Read-Only Contract:** `playground/corpus.py` (`probe_qdrant_server`, `open_qdrant_readonly`) performs strictly read-only queries against external Qdrant Cloud (`corpus_mode="qdrant"`), never calling `index_documents` on remote URLs.
- **Render 512 MB RAM Note:** Using pre-ingested Qdrant Cloud (`corpus_mode="qdrant"`) avoids running Docling `PepChunker` in the Render Free container (measured `310.2 MB` RSS after Docling chunking of `demo_peps` alone, before loading FastEmbed ONNX). Seeding Qdrant Cloud from an admin workstation / CI one-off keeps runtime memory substantially safer on Render Free.
