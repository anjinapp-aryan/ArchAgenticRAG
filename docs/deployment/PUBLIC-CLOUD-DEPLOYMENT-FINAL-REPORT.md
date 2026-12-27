# ArchAgenticRAG — Stage A Public Cloud Deployment Final Report

**Verdict:** **PASS WITH LIMITATIONS**  
**Branch:** `feat/rag-simulator` (uncommitted implementation ready for review)  
**Deployment Status:** **NOT DEPLOYED** — zero commits, pushes, merges, Vercel deployments, Render deployments, or paid services created.

---

## 1. Executive Summary

All Stage A code, security, container, Vercel, Qdrant Cloud, and CI fixes have been implemented and verified locally:
- Resolved the dual Vercel root causes by deleting the unconditional root `vercel.json` (`"ignoreCommand": "exit 0"`), creating a single canonical `simulator-ui/vercel.json` (`npm ci`, `next build`), removing stale `simulator-ui/pnpm-lock.yaml`, and verifying full **Node.js 24** (`v24.23.0`) lint, typecheck, unit tests (`82/82`), and production Next.js build (`13` static + `9` API routes; `.next/server` = `3.08 MB`).
- Hardened both Next.js BFF proxies and FastAPI (`archagenticrag.playground.server:app`) with server-only `SIMULATOR_API_URL` (`https:` required in Vercel prod), constant-time `PLAYGROUND_API_TOKEN` enforcement (fail-closed in prod), `512 KiB` body limits (`413`), sliding-window rate limits (`429` + `Retry-After`), same-origin `POST` checks (`403`), `nvapi-` & Bearer redaction fixes, Qdrant Cloud `QDRANT_API_KEY` authentication, and `PLAYGROUND_CACHE_DIR` container persistence handling.
- Packaged ONLY `archagenticrag.playground.server:app` in `Dockerfile.playground` (excluding `simulator-api` and `.env`) and added Node 24 frontend + Docker CI jobs in `.github/workflows/ci.yml`.

---

## 2. Verdict Rationale (`PASS WITH LIMITATIONS`)

Technical implementation and offline verification passed cleanly, while four real-world constraints/untested items remain honestly documented:
1. **Docker Daemon Not Running Locally:** `docker build -f Dockerfile.playground` could not run on this workstation (`//./pipe/docker_engine` unavailable), and `-m integration` (`18` tests) remains `BLOCKED` / `NOT RUN` locally until executed against Docker or GitHub Actions CI.
2. **Render Free 512 MB RAM Headroom:** Measured Python RSS reached `173.8 MB` after `/health` + `/api/playground/meta` and `310.2 MB` after Docling `PepChunker` on `demo_peps` (`152` chunks) before loading FastEmbed ONNX weights. In production on Render Free (`512 MB`), pre-ingested Qdrant Cloud (`corpus_mode="qdrant"`) is strongly recommended to bypass Docling peak RAM, and heavy multi-model ONNX combinations remain bounded to 1 cached embedder/reranker slot in constrained mode.
3. **Legacy `/experiment` Backend Boundary:** `simulator-api/app/main.py` (`/api/simulate`, `/api/chat` -> `/api/simulate`) is intentionally excluded from `Dockerfile.playground`; client-side `/experiment` labs work without backend calls, while live `Pipeline Simulator` / `Chat` require hosting `simulator-api` separately.
4. **Public Quota Risk Without End-User Auth:** Shared `PLAYGROUND_API_TOKEN` protects FastAPI from direct external abuse, and per-instance sliding-window rate limits throttle bursts, but open public URLs without Vercel Deployment Protection or per-user login allow distributed anonymous users to consume shared free LLM quotas.

---

## 3. Manual Pre-Deployment & Deployment Checklist (For Owner Approval)

### Step A — Git Delivery (When Ready)
1. Review working tree (`git status --short`, `git diff`) and commit/push `feat/rag-simulator` (all verification gates run; frozen guard `14 OK`).

### Step B — Qdrant Cloud Free Setup (`$0`)
1. Create a Qdrant Cloud Free cluster (`1 GB RAM / 4 GB disk`), capture `QDRANT_URL` and `QDRANT_API_KEY`.
2. Seed `peps_v1_bge_small_docling_480` (dense) and/or `peps_v1_bge_small_docling_480_hybrid_bm25` (hybrid) once from a local workstation / script (keeping `corpus.py` strictly read-only in production).
3. Remember: clusters suspend after 1 week idle and delete after 4 weeks idle.

### Step C — Render Free Web Service Setup (`$0`)
1. Create a Render **Web Service** (`Free` instance, Docker runtime, Dockerfile path: `Dockerfile.playground`).
2. Set Health Check Path: `/health`.
3. Configure Render Environment Variables (never commit values):
   - `PLAYGROUND_ENV=production`
   - `PLAYGROUND_API_TOKEN=<random >=32-char secret>`
   - `SIMULATOR_CORS_ORIGINS=https://<your-vercel-domain>.vercel.app` (no `*`)
   - `QDRANT_URL=https://<cluster>.cloud.qdrant.io:6333`
   - `QDRANT_API_KEY=<qdrant key>`
   - `QDRANT_COLLECTION=peps_v1_bge_small_docling_480`
   - `PLAYGROUND_TRUST_PROXY=1`
   - Free-tier LLM API keys (`GROQ_API_KEY` / `GEMINI_API_KEY` / etc.) and optional `LLM_PROVIDER_ORDER`.

### Step D — Vercel Hobby Dashboard Settings (`$0`)
1. **Settings -> General -> Root Directory:** `simulator-ui`
2. **Framework Preset:** `Next.js`
3. **Node.js Version:** `24.x` (matches `.nvmrc` & `package.json` `engines`)
4. **Build & Development Settings:** leave defaults or verify `Install Command = npm ci`, `Build Command = npm run build`, **Ignored Build Step = Automatic** (remove any dashboard override).
5. **Settings -> Environment Variables (Server-only, Production & Preview):**
   - `SIMULATOR_API_URL=https://<your-render-service>.onrender.com`
   - `PLAYGROUND_API_TOKEN=<exact same >=32-char secret as Render>`
   - (Do **NOT** set `NEXT_PUBLIC_SIMULATOR_API_URL`.)
6. **Recommended Security Control:** Enable **Vercel Deployment Protection** (Standard / Vercel Authentication or Password Protection) before sharing externally if you want to restrict public LLM quota spend.

---

## 4. Rollback Instructions
1. **Code/Config Rollback:** Revert the commit once committed (`git revert <sha>`), or before committing restore individual files selectively (do not run `git clean`/`reset --hard` to protect existing untracked files).
2. **Vercel Rollback:** Promote the previous deployment in Vercel Dashboard -> Deployments -> Instant Rollback, or revert Root Directory / env vars.
3. **Render / Qdrant Rollback:** Point `SIMULATOR_API_URL` to the prior healthy Render deployment or unset `SIMULATOR_API_URL` so the Vercel UI gracefully serves Static & Demo modes (`503 BACKEND_NOT_CONFIGURED`) instead of erroring unpredictably.

---

## 5. Production Verification Checklist (Post-Approval Deploy)
1. Confirm GitHub Actions CI passes all 5 jobs (`linux-hooks`, `offline-tests`, `integration-qdrant`, `frontend-simulator-ui`, `docker-playground-build`).
2. Verify live `https://<render-app>.onrender.com/health` (`200`) and `/health/ready` (`qdrant_reachable: true`), and confirm direct unauthenticated `/api/playground/meta` returns `401`.
3. Verify live `https://<vercel-app>.vercel.app/api/health` (`backendConfigured: true`) and security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
4. Run Playwright/browser verification on `/` and `/playground` across **Naive, Advanced, Modular, Graph, and Agentic** RAG in Static, Demo, and Real (including `corpus_mode="qdrant"` & custom document) modes.
