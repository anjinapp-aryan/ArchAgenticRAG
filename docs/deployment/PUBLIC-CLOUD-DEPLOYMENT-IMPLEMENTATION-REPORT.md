# ArchAgenticRAG — Stage A Implementation Report

**Branch:** `feat/rag-simulator` (`HEAD` base `af3f359`, uncommitted working tree changes only)  
**Git Status Policy:** No `git add`, `git commit`, `git push`, `git merge`, or deployments were executed. All pre-existing untracked files (`backups/`, `debug.log`, `docs/experiment-02/daily-reports/SESSION-1-AUDIT.md`, `docs/experiment-02/daily-reports/SESSION-2.md`) were preserved.

---

## 1. Files Modified & Created

### Frontend, Vercel & Repository Hygiene
- **Deleted:** `vercel.json` (removed unconditional root `"ignoreCommand": "exit 0"`).
- **Deleted:** `simulator-ui/pnpm-lock.yaml` (removed stale pnpm lockfile contradicting `simulator-ui/package-lock.json`).
- **Created:** `simulator-ui/vercel.json` — Single canonical Vercel configuration (`framework: "nextjs"`, `installCommand: "npm ci"`, `buildCommand: "npm run build"`).
- **Created:** `simulator-ui/.nvmrc` — Pinned to `24`.
- **Modified:** `simulator-ui/package.json` — Added `"engines": { "node": "24.x" }`.
- **Modified:** `simulator-ui/next.config.mjs` — Added `async headers()` setting `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()` (kept compatible with Three.js / WebGL / Web Workers / ONNX WASM).
- **Modified:** `simulator-ui/.env.example` — Removed `NEXT_PUBLIC_SIMULATOR_API_URL`, kept `SIMULATOR_API_URL`, documented `PLAYGROUND_API_TOKEN` and `BFF_RATE_LIMIT_RPM`.
- **Modified:** `.gitignore` & `simulator-ui/.gitignore` — Added `.env.*` (with `!.env.example` exceptions), `.vercel`, `*.pem`, `*.key`, and `debug.log`.

### Next.js BFF Configuration, Proxy Hardening & UI Error Sanitization
- **Modified:** `simulator-ui/src/app/config.ts` & `simulator-ui/src/lib/llm.ts` — Removed `NEXT_PUBLIC_SIMULATOR_API_URL`; made `SIMULATOR_API_URL` strictly server-only with HTTPS + non-loopback enforcement on `VERCEL_ENV === "production"`, `BACKEND_NOT_CONFIGURED` (`503`) when unset on Vercel, preserved `http://localhost:8000` fallback locally, and added server-only `getPlaygroundApiToken()`.
- **Created:** `simulator-ui/src/lib/bff-security.ts` — Added `validateOriginIfPresent()` (`403` on cross-origin hosted `POST`), `readBoundedJsonBody()` (`512 KiB` default cap -> `413`, invalid JSON -> `400`), `checkBffRateLimit()` (process-local sliding window -> `429` + `Retry-After`), `fetchBackend()` (attaches `X-Playground-Token`, propagates `AbortSignal.any([reqSignal, AbortSignal.timeout(...)])`, sanitized `503`/`504`/`502` responses without leaking URLs or raw errors), and `proxyBackendResponse()` (preserves upstream `Content-Type` and `Retry-After`).
- **Created:** `simulator-ui/src/app/api/health/route.ts` — Lightweight frontend health endpoint (`{ status: "ok", service: "archagenticrag-simulator-ui", backendConfigured }`).
- **Modified:** All 8 existing API routes under `simulator-ui/src/app/api/**`:
  - `chat/route.ts`, `pipelines/route.ts`, `simulate/route.ts`, `playground/meta/route.ts`, `playground/graph/status/route.ts`: set `maxDuration = 90`, `65_000 ms` upstream timeouts (cold-start tolerant), token forwarding, rate limiting (`20/min` on LLM `POST`s), and error sanitization.
  - `playground/run/route.ts` (`maxDuration = 300`, `190_000 ms`, `20/min`), `playground/graph/index/route.ts` (`maxDuration = 300`, `190_000 ms`, `6/min`), `playground/compare/route.ts` (`maxDuration = 300`, `285_000 ms`, `6/min`, enforces `1..5` strategies in BFF).
- **Modified:** `simulator-ui/src/app/playground/components/playground-workspace.tsx` & `simulator-ui/src/app/playground/visualization/naive-rag-3d.ts` — Replaced developer-machine `.venv` command error text and `localhost:6333` copy with environment-neutral messaging.
- **Created:** `simulator-ui/tests/api-bff.test.mjs` — Added 12 unit/contract tests covering BFF config, token forwarding, origin checks, body bounds, rate limits, `Retry-After`, error sanitization, `/api/chat` stream format, `/api/health`, and `maxDuration`.

### Python Backend Security, Qdrant Cloud & Cache Hardening
- **Modified:** `src/archagenticrag/playground/providers.py` — Fixed the `nvapi-` regex redaction defect in `redact_secrets()` by separating `_FULL_SECRET_PATTERNS` from `_PREFIX_SECRET_PATTERNS`, and expanded `Bearer` token character matching (`[A-Za-z0-9._+/=-]+`).
- **Modified:** `src/archagenticrag/playground/corpus.py` & `strategies.py` — Wired dynamic `get_qdrant_url()`, `get_qdrant_collection()`, and conditional `api_key=get_qdrant_api_key()` in `probe_qdrant_server()` and `open_qdrant_readonly()`; added `_sanitize_qdrant_error()` scrubbing `QDRANT_API_KEY`, URL credentials, and non-local `QDRANT_URL` hosts; bounded `_CHUNK_CACHE`, `_INDEX_CACHE` (`PLAYGROUND_MAX_CACHE_ENTRIES`: `2` in prod/Render, `8` in dev) and bounded `_EMBEDDER_CACHE` / `_ENCODER_CACHE` (`1` ONNX model per slot in constrained mode).
- **Modified:** `src/archagenticrag/playground/graph_rag.py` — Added `PLAYGROUND_CACHE_DIR` override via `get_graph_cache_dir()`, atomic writes, OS temp fallback, and non-crashing read-only fallback.
- **Created:** `src/archagenticrag/playground/security.py` & updated `src/archagenticrag/playground/server.py` — Added FastAPI `lifespan` production gate (`PLAYGROUND_API_TOKEN >= 16` chars required in production), constant-time `hmac.compare_digest` token auth (`X-Playground-Token` / `Bearer`), public `GET /health` & `GET /health/ready`, protected `/api/playground/*` & `/api/pipelines`, `BodySizeLimitMiddleware` (`413`), process-local `SlidingWindowRateLimiter` (`429` + `Retry-After`, `PLAYGROUND_TRUST_PROXY=1` aware), strict `SIMULATOR_CORS_ORIGINS` (disallowing `*` in prod or with auth), and sanitized exception logging.
- **Modified:** `simulator-api/app/main.py` — Added self-contained `_redact_error()` scrubbing provider keys and multi-line tracebacks without coupling to `archagenticrag.playground`.
- **Modified:** `.env.example` — Added documented non-secret entries for `PLAYGROUND_ENV`, `PLAYGROUND_API_TOKEN`, `PLAYGROUND_RATE_LIMIT_RPM`, `PLAYGROUND_MAX_BODY_BYTES`, `PLAYGROUND_TRUST_PROXY`, `PLAYGROUND_CACHE_DIR`, `PLAYGROUND_MAX_CACHE_ENTRIES`, `QDRANT_URL`, `QDRANT_API_KEY`, `QDRANT_COLLECTION`, and `SIMULATOR_CORS_ORIGINS`.
- **Created:** `tests/playground/test_playground_security.py` — Added 13 offline Python security and Qdrant regression tests.

### Container & CI
- **Created:** `.dockerignore` & `Dockerfile.playground` — Non-root `python:3.12-slim` container packaging ONLY `archagenticrag.playground.server:app` (excludes `simulator-api`, `.env`, `simulator-ui`, tests, and docs), editable `-e ".[playground]"` + `langchain-community` + `ir-measures` + `pytrec-eval-terrier` install so `_REPO_ROOT` resolves `/app`, writable `/tmp/*` caches, `PORT`-aware single-worker `uvicorn`, and `/health` `HEALTHCHECK`.
- **Modified:** `.github/workflows/ci.yml` — Preserved existing jobs and added `frontend-simulator-ui` (Node 24 `npm ci`, `lint`, `tsc --noEmit`, `node --test`, `next build`) and `docker-playground-build` (Docker build + authenticated `TestClient` smoke test with `PLAYGROUND_API_TOKEN`).
