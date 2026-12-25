# Open-Source RAG Simulator & Framework Adoption Audit Report

**Audit Date:** 2026-12-05  
**Auditor Role:** Principal AI Architect & Open-Source Compliance Auditor  
**Workspace Target:** `ArchAgenticRAG` (MIT; Python 3.12, Docling, FastEmbed, Qdrant, LangGraph, Ragas, ir-measures, Langfuse, Docker)

---

## Evaluation Context & Scope

To keep scoring deterministic against the target requirements, candidates are evaluated against the following baseline:

- **Primary Goal:** Internal RAG simulator to test, compare, and visually inspect **Naive**, **Hybrid (BM25 + Dense + Rerank)**, **GraphRAG**, and **Self-RAG / Agentic** pipelines (chunks, embeddings, retrieval scores, and assembled prompts).
- **Target Tech Stack:** Python backend, React/Next.js frontend (or embeddable web UI), containerized via Docker.
- **Deployment Target:** Local CPU/GPU workstation through cloud container deployment.
- **License Policy:** **Strictly permissive OSS only (`MIT`, `Apache-2.0`, `BSD`)** — zero non-commercial clauses, zero AGPL contagion, zero unverified/unlicensed code.

In addition to the five requested repositories, two high-signal permissive projects discovered during the ecosystem scan are included: **`Cinnamon/kotaemon`** (`Apache-2.0`, 25.9k stars) and **`gabrielchua/RAGxplorer`** (`MIT`, 1.2k stars). *(Note: `NirDiamant/RAG_Techniques` at 29.6k+ stars and `ioannis-papadimitriou/rag-playground` under GPL-2.0 were screened out during pre-audit compliance filtering due to custom non-commercial and copyleft licenses respectively.)*

---

## 1. Executive Summary & Final Verdict

### Verdict: **Dual-Layer Adoption — `RUC-NLPIR/FlashRAG` (MIT) Backend Engine + `Kain-90/RAG-Play` (MIT) Visual UI Shell** *(or **`Cinnamon/kotaemon` (Apache-2.0)** as a single-repo Gradio alternative)*

No single open-source repository delivers both **broad algorithmic RAG simulation** (Naive, Hybrid, HyDE, Self-RAG, Reasoning/Agentic, Graph) **and** a **modern React/Next.js visual inspection frontend** out of the box:

1. **Best Backend Simulation Engine — `RUC-NLPIR/FlashRAG` (`MIT`):** By far the strongest permissive Python engine for controlled RAG pipeline experimentation. It ships **23+ pre-implemented RAG pipelines** (Sequential, Branching, Conditional/Active, Reasoning, Self-RAG, IRCoT, FLARE, Trace/Graph, Multimodal), **36 pre-processed benchmark datasets**, decoupled retriever/reranker/refiner/generator modules, `bm25s` + Faiss + Sentence-Transformers + vLLM/OpenAI support, and an active maintainer cadence (`v0.4.1`, pushed `2026-11-27`). Its limitation is that its built-in `webui/` is **Gradio-based** (research parameter runner, not a React/Next.js chunk/UMAP/prompt debugger).
2. **Best Visual Simulator UI — `Kain-90/RAG-Play` (`MIT`):** The cleanest **Next.js 14 + React 18 + TypeScript + shadcn/ui** visual RAG workbench (`Text Splitting`, `Embedding + UMAP` scatter plot + similarity chart, and `Generation` context inspection). However, it only implements **Naive RAG** (splitting + dense search) and has no automated tests, no hybrid/reranking/Self-RAG/GraphRAG backend, and embeds `@vercel/analytics` in production builds.
3. **Best Single-Repo All-in-One Alternative — `Cinnamon/kotaemon` (`Apache-2.0`):** If you want **one repository** to deploy via `docker run` immediately without building a Next.js-to-Python bridge, `kotaemon` provides a clean modular Python core (`libs/kotaemon` + `libs/ktem`), Hybrid retrieval, Reranking, Question Decomposition, ReAct/ReWOO agents, `GraphRAG` indexing, Qdrant/Ollama support, and a best-in-class **in-browser PDF.js citation highlighter** — at the trade-off of a **Gradio** frontend instead of React/Next.js.

### Why the Other Candidates Were Not Selected

- **`infiniflow/ragflow` (`Apache-2.0`):** Enterprise-grade all-in-one Go (`go 1.27.4`) + Python (`>=3.13`) + React platform with stellar DeepDoc parsing and Knowledge Compilation (Graphs/Mind Maps), but **far too heavy and monolithic** to embed as a simulator (16 GB+ RAM floor, Elasticsearch/Infinity + MySQL/Postgres + MinIO + Kvrocks Docker stack).
- **`Marker-Inc-Korea/AutoRAG` (`Apache-2.0`):** Pivoted in **AutoRAG 2.0** (`@autorag/librarian`, `v2.16.3`) to a **TypeScript/Node.js >=24 personal desktop file-librarian agent** (paired with the Dazzi desktop app). The original Python RAG AutoML pipeline optimizer lives in `legacy/` in maintenance mode — useful for offline hyperparameter search, not interactive GraphRAG/Self-RAG simulation.
- **`saurabhsudhir15/rag_simulator` (Unlicensed):** **Hard Compliance FAIL.** Contains no `LICENSE` file (`github_license: null`), meaning default "All Rights Reserved" copyright applies, and is a 2-file static HTML/JS educational mock.
- **`gabrielchua/RAGxplorer` (`MIT`):** Clean Plotly/UMAP query-expansion visualizer (`Multi-Query`, `HyDE`), but **stale** (last commit `2025-01-03`, pinned to `chromadb==0.4.22` and `langchain==0.1.4`) with no Hybrid/Self-RAG/GraphRAG support.

---

## 2. Weighted Comparison Matrix

Scoring scale: **1 (Poor / Missing)** to **5 (Best-in-Class)**.  
Weights reflect strict permissive compliance, architectural coverage, visual simulation UX, and Python/React/Docker extensibility.

| Repository | License | License & Legal (25%) | Health & Maint. (15%) | RAG Coverage (20%) | Sim & Viz UX (20%) | Modularity & Ext. (10%) | Setup & Footprint (10%) | **Weighted Total** | Compliance Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| **`RUC-NLPIR/FlashRAG`** | MIT | 4.5 | 4.5 | **5.0** | 3.0 | **4.5** | 3.5 | **4.20** | **PASS** *(audit HF dataset cards)* |
| **`Cinnamon/kotaemon`** *(Opt.)* | Apache-2.0 | 4.5 | 3.5 | 4.5 | 4.0 | 4.0 | 4.0 | **4.15** | **PASS** *(disable Chroma telemetry)* |
| **`Kain-90/RAG-Play`** | MIT | 4.0 | 2.5 | 1.5 | **4.5** | 3.5 | **5.0** | **3.43** | **PASS** *(strip `@vercel/analytics`)* |
| **`infiniflow/ragflow`** | Apache-2.0 | 4.5 | **5.0** | 4.5 | 4.0 | 2.5 | 1.5 | **3.98** | **PASS** *(OSS core; EE hook unused)* |
| **`Marker-Inc-Korea/AutoRAG`** | Apache-2.0 | 4.5 | 4.5 | 3.0 | 2.5 | 3.0 | 3.0 | **3.50** | **PASS** *(do not bundle `nogon`)* |
| **`gabrielchua/RAGxplorer`** *(Opt.)* | MIT | 5.0 | 1.5 | 2.0 | 3.5 | 2.5 | 4.0 | **3.23** | **PASS** *(stale deps)* |
| **`saurabhsudhir15/rag_simulator`** | **None** | **1.0** | 1.5 | 1.0 | 3.0 | 1.0 | **5.0** | **1.88** | **FAIL (No License)** |

> **Calculation note:** Weighted Total = $0.25(\text{License}) + 0.15(\text{Health}) + 0.20(\text{Coverage}) + 0.20(\text{UX}) + 0.10(\text{Modularity}) + 0.10(\text{Footprint})$.

---

## 3. Deep-Dive Repository Profiles

### 3.1 `RUC-NLPIR/FlashRAG` — *Recommended Backend Simulation Engine*

| Metric | Verified Value (as of 2026-12-05) |
|---|---|
| **GitHub** | `RUC-NLPIR/FlashRAG` (3,625 stars, 335 forks, Python) |
| **Latest Release / Push** | `v0.4.1` (`2026-10-27`) / last push `2026-11-27` |
| **Issues** | 33 open / 156 closed (**82.5% closed**) |
| **Tests** | 25+ pytest files under `tests/` (`test_dense_retriever.py`, `test_llm_judge.py`, `test_sequential_pipeline.py`, `test_reasoning_retrieval_budget.py`, etc.) |

- **Exact License & Compliance Status:** **PASS — `MIT License`** (`LICENSE`, Copyright (c) 2024 Jiajie Jin).
  - Core Python dependencies in `requirements.txt` (`datasets`, `bm25s`, `rank_bm25`, `chonkie`, `fschat`, `gradio`, `streamlit`, `transformers`, `openai`, `peft`, `torch`) and extras (`sentence-transformers`, `vllm`, `pyserini`) are permissive (`MIT`/`Apache-2.0`/`BSD`).
  - **Compliance caveat:** The companion Hugging Face dataset collection (`RUC-NLPIR/FlashRAG_datasets`) aggregates third-party academic benchmarks whose upstream datasets can carry `CC-BY-NC-SA` or research-only terms. Do not redistribute benchmark data commercially without checking individual dataset cards.
- **Architectural Strengths:**
  - Clean separation in `flashrag/`: `config/`, `dataset/`, `retriever/` (`encoder.py`, `index_builder.py`, `reranker.py`, `retriever.py`), `refiner/`, `judger/`, `generator/`, `pipeline/` (`pipeline.py`, `branching_pipeline.py`, `active_pipeline.py`, `reasoning_pipeline.py`, `mm_pipeline.py`), `evaluator/`.
  - Broadest algorithmic coverage of any permissive toolkit: **23+ RAG algorithms** including Naive, Hybrid/Multi-retriever (`bm25s` + dense + Seismic SPLADE), Reranking, HyDE/Query reformulation, REPLUG, Adaptive-RAG, Self-RAG, FLARE, IRCoT, Trace (KG-refined), R1-Searcher/Search-R1 reasoning pipelines, and Multimodal RAG.
  - Built-in `webui/` (Gradio >=5.0) exposing config, retriever, reranker, generator, method selector, preview, chat, and evaluation tabs.
- **Bottlenecks & "Gotchas":**
  - **Faiss on Windows/Pip:** `README.md` explicitly warns that `faiss` cannot be reliably installed via `pip` on all platforms and recommends `conda install -c pytorch faiss-cpu=1.8.0` (or `faiss-gpu=1.8.0` on Linux x86_64).
  - **GPU / Inference Assumptions:** Local dense indexing, `vllm` (`Linux`-centric), and local Self-RAG/reasoning checkpoints expect **8–24+ GB GPU VRAM**, though OpenAI-compatible APIs (Gemini via OpenAI endpoint, Ollama, remote vLLM) + `bm25s` work on CPU.
  - **UI Tech Stack Mismatch:** Built-in UI is Gradio (`webui/interface.py`), not React/Next.js, and lacks UMAP vector-space visualization or side-by-side chunk boundary diffing.

---

### 3.2 `infiniflow/ragflow` — *Enterprise Production Platform (Reference Only)*

| Metric | Verified Value (as of 2026-12-05) |
|---|---|
| **GitHub** | `infiniflow/ragflow` (95,185 stars, 11,509 forks, Go + Python + TS) |
| **Latest Release / Push** | `v1.0.0` (`2026-11-06`) / last push `2026-12-05` |
| **Issues** | 833 open / 7,395 closed (**89.9% closed**) |
| **Tests** | Extensive `test/` suite (`api`, `benchmark`, `e2e`, `integration`, `playwright`) |

- **Exact License & Compliance Status:** **PASS — `Apache License 2.0`** (`LICENSE`).
  - `build_ee.sh` in the repo root is an intentionally empty placeholder hook for a separate closed-source `ragflow_enterprise` build and introduces no proprietary code into upstream OSS.
  - Telemetry uses OpenTelemetry (`go.opentelemetry.io`) / optional `sentry-sdk` in external MinerU parser toolchains; self-hosted Docker Compose runs air-gapped once models are cached.
- **Architectural Strengths:**
  - Industry-leading **DeepDoc** layout/OCR/table extraction (`internal/deepdoc`), template-based chunking with human inspection in the UI, **Knowledge Compilation** (Wikis, Graphs, Trees, PageIndex, Mind Maps), and **Agentic RAG** (Low/Medium/High/Ultra multi-step retrieval and verification).
  - High-concurrency Go server (`go 1.27.4`, `cmd/` + `internal/`) with React web UI (`web/`) and MCP endpoint (`POST /api/v1/mcp`).
- **Bottlenecks & "Gotchas":**
  - **Heavy Infrastructure Footprint:** `docker/docker-compose.yml` + `docker/.env` orchestrates Elasticsearch (or Infinity/OceanBase/OpenSearch), MySQL/Postgres, MinIO, Kvrocks/Valkey, and `ragflow-cpu`/`gpu`. Requires **>= 16 GB RAM** (`MEM_LIMIT=8073741824` ~8 GB container cap), 4+ CPU cores, 50 GB disk, and host `sysctl -w vm.max_map_count=262144` for Elasticsearch.
  - **Low Embeddability:** It is a monolithic polyglot product (Go + Python `>=3.13,<3.14` + React), not a lightweight library you can cleanly drop into a Python LangGraph/Qdrant simulator.

---

### 3.3 `Marker-Inc-Korea/AutoRAG` — *Pivoted to Desktop File Agent (`legacy/` for Python AutoML)*

| Metric | Verified Value (as of 2026-12-05) |
|---|---|
| **GitHub** | `Marker-Inc-Korea/AutoRAG` (6,494 stars, 564 forks, TypeScript + Python `legacy/`) |
| **Latest Release / Push** | `v2.16.3` (`2026-12-04`) / last push `2026-12-05` |
| **Issues** | 80 open / 852 closed (**91.4% closed**) |
| **Tests** | Vitest/test runner (`test/`) for v2; pytest (`legacy/tests/`) for legacy Python |

- **Exact License & Compliance Status:** **PASS — `Apache License 2.0`** (`LICENSE`, `NOTICE`, `licenses/`).
  - Strong supply-chain hygiene (`osv-scanner.toml`, SBOM gate).
  - **Compliance forensics:** `licenses/nogon-AGPL-3.0-notice.txt` explicitly notes that the optional `nogon` web-search datasource is **AGPL-3.0-or-later** and is *not* bundled (communicated with only over HTTP if the user installs Nogon separately). `NOTICE` also flags `jszip@3.10.2` as dual `(MIT OR GPL-3.0-or-later)` — select MIT.
- **Architectural Strengths:**
  - `legacy/` (`pip install AutoRAG`, Python `3.10–3.12`) remains the gold standard for **automated RAG pipeline grid optimization** over YAML search spaces (chunkers, BM25/dense/hybrid retrievers, Cohere/Voyage/Mixedbread rerankers, OpenAI/Ollama/LlamaIndex generators, Streamlit/Gradio viewers).
  - v2.0 (`@autorag/librarian`) offers strong local-first privacy patterns, hybrid + LTR (`@bubblyworld/xgboost-ts`) retrieval, and MCP server (`autorag-mcp`) integration.
- **Bottlenecks & "Gotchas":**
  - **Identity Pivot:** Active development in root (`src/`) is **TypeScript/Node.js `>=24` / Bun `>=1.2`** focused on personal desktop file search (Slack, KakaoTalk, Discord, HWP/HWPX, Dazzi app) — *not* a GraphRAG/Self-RAG pipeline simulator.
  - **Dependency Bloat in `legacy/`:** `legacy/pyproject.toml` pulls LlamaIndex, LangChain, Milvus, Chroma, Weaviate, Pinecone, Qdrant, Couchbase, Streamlit, and Gradio all at once, increasing conflict risk in an existing Python 3.12 environment.

---

### 3.4 `Kain-90/RAG-Play` — *Recommended Visual Frontend Shell*

| Metric | Verified Value (as of 2026-12-05) |
|---|---|
| **GitHub** | `Kain-90/RAG-Play` (125 stars, 22 forks, TypeScript / Next.js 14) |
| **Latest Release / Push** | No releases / last push `2026-10-26` |
| **Issues** | 0 open / 4 closed |
| **Tests** | **None** (no `tests/` or test script in `package.json`) |

- **Exact License & Compliance Status:** **PASS — `MIT License`** (`LICENSE`, Copyright (c) 2024 Kain Shu).
  - **Telemetry & Lock-in Gotcha:** `src/app/layout.tsx` mounts `<Analytics />` from `@vercel/analytics/react` whenever `NODE_ENV === "production"`. Remove this import/package before internal deployment. Also `.env.example` hardwires `@ai-sdk/groq` (`openai/gpt-oss-20b`) and `@ai-sdk/mistral` (`ministral-14b-latest`) fallback; swap or proxy to your Python backend for Ollama/Gemini/vLLM.
- **Architectural Strengths:**
  - Modern **Next.js 14.2.16 + React 18 + Tailwind + shadcn/ui + Zustand + Chart.js + `umap-js`** frontend.
  - Purpose-built simulator UX: **Text Splitting Tab** (character, recursive, parent-child chunking with live boundary inspection), **Embedding Tab** (Web Worker `@huggingface/transformers` embeddings + UMAP 2D/3D projection + similarity score chart), and **Generation Tab** (exact retrieved context + prompt assembly + streaming answer).
- **Bottlenecks & "Gotchas":**
  - **Naive RAG Only:** Hybrid search, reranking, GraphRAG, and Self-RAG are unimplemented (several sit unchecked in the `README.md` roadmap).
  - **Low Bus Factor & Zero Tests:** Single-author repo (125 stars), no release tags, no test suite. Adopt as a **UI starter/reference**, not as an unreviewed production dependency.

---

### 3.5 `saurabhsudhir15/rag_simulator` — *REJECT (Unlicensed & Non-Production)*

| Metric | Verified Value (as of 2026-12-05) |
|---|---|
| **GitHub** | `saurabhsudhir15/rag_simulator` (0 stars, 0 forks, HTML) |
| **Latest Release / Push** | No releases / last push `2026-06-04` |
| **Issues** | 0 open / 0 closed |
| **Tests** | None (2 files total: `README.md`, `index.html`) |

- **Exact License & Compliance Status:** **FAIL — No License.** Neither a `LICENSE` file nor any license declaration exists in the repository (`github_license: null`). Under copyright law, default "All Rights Reserved" applies, barring reproduction, modification, or internal distribution.
- **Architectural Strengths:** Neat single-page pedagogical UI concepts (5-step pipeline bar, RBAC permission tags simulation, 6-layer RAG failure-mode hierarchy).
- **Bottlenecks & "Gotchas":** Pure client-side HTML/JS demo with zero real embeddings, zero vector database, zero LLM API integration, and zero legal reuse rights. **Do not copy or fork.**

---

### 3.6 `Cinnamon/kotaemon` *(Discovered Permissive Candidate #1)*

| Metric | Verified Value (as of 2026-12-05) |
|---|---|
| **GitHub** | `Cinnamon/kotaemon` (25,943 stars, 2,175 forks, Python) |
| **Latest Release / Push** | `v0.12.0` (`2026-05-31`) / last push `2026-07-14` |
| **Issues** | 229 open / 258 closed (**53.0% closed**) |
| **Tests** | 27+ unit test files in `libs/kotaemon/tests/` (`test_agent.py`, `test_mcp_tools.py`, `test_reranking.py`, `test_telemetry.py`, `test_vectorstore.py`, etc.) |

- **Exact License & Compliance Status:** **PASS — `Apache License 2.0`** (`LICENSE.txt`).
  - **Telemetry caveat:** `flowsettings.py` defaults `KH_VECTORSTORE` to `ChromaVectorStore` (`chromadb` ships anonymized PostHog telemetry unless `ANONYMIZED_TELEMETRY=False` is set or `QdrantVectorStore` is selected). `KH_WEB_SEARCH_BACKEND` defaults to Tavily if configured.
- **Architectural Strengths:**
  - Clean `uv` monorepo split: `libs/kotaemon` (core retrievers, loaders, agents, LLMs, vector stores incl. Qdrant/Milvus/LanceDB/Chroma) and `libs/ktem` (Gradio app, settings UI, SQLite/files, reasoning pipelines).
  - Covers Naive, Hybrid (full-text + vector), Reranking, Question Decomposition, `ReAct` & `ReWOO` agents, **`GraphRAG`** (`graphrag<=0.3.6` in `Dockerfile`), MCP tools, Ollama/OpenAI/Azure/Groq, and an **interactive PDF.js citation viewer** with chunk highlighting and relevance scores.
- **Bottlenecks & "Gotchas":**
  - Gradio-bound UI (harder to restyle as a custom Next.js simulator than `RAG-Play`), older `graphrag<=0.3.6` pin in the `amd64` Dockerfile, and slower issue-closure velocity (53% closed) in recent months.

---

### 3.7 `gabrielchua/RAGxplorer` *(Discovered Permissive Candidate #2)*

| Metric | Verified Value (as of 2026-12-05) |
|---|---|
| **GitHub** | `gabrielchua/RAGxplorer` (1,220 stars, 111 forks, Python/Streamlit) |
| **Latest Release / Push** | `v0.1.2` (`2024-01-27`) / last push `2025-01-03` |
| **Issues** | 8 open / 12 closed (60.0% closed) |
| **Tests** | None |

- **Exact License & Compliance Status:** **PASS — `MIT License`** (`LICENSE`, Copyright (c) 2024 gabrielchua).
- **Architectural Strengths:** Interactive UMAP + Plotly visualization of document chunk embeddings alongside **Query Expansion** (`Multi-Query`, `HyDE`) and retrieved neighbors via `pip install ragxplorer`.
- **Bottlenecks & "Gotchas":** Effectively unmaintained (nearly 2 years since last commit on `2025-01-03`), pinned to legacy `chromadb==0.4.22`, `langchain==0.1.4`, `openai==1.10.0`, and `PyPDF2`. Use only as visual inspiration for UMAP query-projection plots.

---

## 4. Build vs. Adopt Analysis (Grounded in `ArchAgenticRAG`)

Because `ArchAgenticRAG` already runs a clean, MIT-licensed Python 3.12 stack (**Docling → FastEmbed → Qdrant → LangGraph → Ragas + ir-measures + Langfuse**), adopting **`RUC-NLPIR/FlashRAG` (MIT)** + **`Kain-90/RAG-Play` (MIT)** lets us reuse the hardest parts without rewriting frameworks:

### What We Do **NOT** Have to Build

1. **23+ Algorithmic RAG Reference Implementations & Datasets (`FlashRAG`):** Self-RAG, FLARE, IRCoT, Adaptive-RAG, REPLUG, Trace (KG), Reasoning pipelines, and `bm25s` sparse baselines are already implemented and tested in `flashrag/pipeline/` and `flashrag/retriever/`.
2. **Interactive Next.js Visual Simulator Chrome (`RAG-Play`):** Text chunking boundary viewer, UMAP 2D/3D vector scatter plot (`umap-js`), cosine similarity bar/line charts (`chart.js`), and prompt-injection context inspector (`shadcn/ui` + `zustand`).
3. **Ingestion, Hybrid Vector Store, & Eval Harness (Already in `ArchAgenticRAG`):** Docling parsing/chunking, Qdrant dense+sparse hybrid retrieval, Ragas answer metrics, `ir-measures` ranking metrics (`Recall@K`, `MRR`, `nDCG`), and Langfuse tracing.

### Minimal Custom Glue Code We **Will** Write

1. **FastAPI Simulation Bridge (`src/archagenticrag/api/`):** A thin HTTP/SSE service (~150–250 LOC) exposing:
   - `POST /simulate/chunk` (runs Docling `HybridChunker` / LangChain splitters and returns chunk spans + token counts),
   - `POST /simulate/run` (executes a selected `ArchAgenticRAG` LangGraph or `FlashRAG` pipeline — Naive, Hybrid, Self-RAG, GraphRAG — and streams node-by-node state transitions, retrieved scores, grading/reflection decisions, and exact rendered prompts),
   - `POST /simulate/umap` (computes or returns 2D/3D UMAP coordinates for corpus chunks + query vector so the frontend renders real Qdrant/FastEmbed embeddings instead of browser-only Transformers.js).
2. **`RAG-Play` Frontend Wiring & Hygiene (~150 LOC):**
   - Strip `@vercel/analytics` from `src/app/layout.tsx` and remove hardwired Groq/Mistral routes in `src/app/api/`.
   - Point the UI's split/embed/retrieve/generate tabs at the FastAPI `/simulate/*` endpoints and add a pipeline-selector dropdown (`Naive`, `Hybrid + Rerank`, `Self-RAG`, `GraphRAG`) plus a trace-step timeline panel.
3. **GraphRAG Path (If Needed Beyond `FlashRAG` `Trace`):** Wrap `HKUDS/LightRAG` (`MIT`) behind a LangGraph router/subgraph node or `FlashRAG` pipeline adapter rather than adopting `infiniflow/ragflow` or `microsoft/graphrag`'s heavy indexing pipeline wholesale.
4. **Compliance Attribution:** Add `RUC-NLPIR/FlashRAG` (MIT) and `Kain-90/RAG-Play` (MIT) entries (origin URL, pinned commit SHA, license text) to `THIRD_PARTY_NOTICES.md`.

---

## 5. 3-Step Adoption Plan

> **Workspace Guardrail:** Keep all frozen `ArchAgenticRAG` evaluation artifacts (Experiment 01 baseline, `eval/results/*`, `golden.json`, `data/corpus/**`, qrels, and baseline Qdrant collection) untouched. Branch before making edits.

### Step 1: Fork/Submodule & Compliance Sanitization (Day 1)
Adopt **`FlashRAG` as a pinned Python dependency / git submodule** (benchmark & algorithm engine) and **vendor/fork `RAG-Play` into `ui/`** (after stripping telemetry):

```powershell
# 1. Create a feature branch in ArchAgenticRAG
git checkout -b feat/rag-simulator-adoption

# 2. Add FlashRAG as a pinned submodule (or pip/uv optional extra) without altering core eval pins
git submodule add https://github.com/RUC-NLPIR/FlashRAG.git vendor/FlashRAG
git -C vendor/FlashRAG checkout v0.4.1

# 3. Clone RAG-Play into ui/ (strip .git, remove @vercel/analytics, keep MIT LICENSE)
git clone --depth 1 https://github.com/Kain-90/RAG-Play.git ui/rag-play
# Copy ui/rag-play/LICENSE -> ui/rag-play/LICENSE and record both SHAs in THIRD_PARTY_NOTICES.md
```

- **Immediate hygiene in `ui/rag-play`:** Remove `@vercel/analytics` from `package.json` and `src/app/layout.tsx`; configure `.env` to point to `NEXT_PUBLIC_API_URL=http://localhost:8000`.
- **Docker integration:** Add `api` (FastAPI + Python 3.12 + `ArchAgenticRAG` + `FlashRAG` CPU/Ollama profile) and `ui` (Next.js `ui/rag-play`) services alongside the existing `qdrant` service in `docker-compose.yml`.

### Step 2: Thin FastAPI Simulation API + UMAP Endpoint (Days 2–3)
- Expose your existing `ArchAgenticRAG` LangGraph pipelines (`basic`, `hybrid`, `decomposition`, plus a `Self-RAG` reflection loop and `FlashRAG` adapter for `Trace`/reasoning comparisons) behind a clean FastAPI router (`POST /simulate/chunk`, `POST /simulate/retrieve`, `POST /simulate/run`).
- Emit structured per-step events (chunks, dense/sparse/rerank scores, CRAG/Self-RAG grader verdicts, final prompt string, and token/latency metadata) so the frontend renders **real pipeline state** rather than mock values.
- Add `umap-learn` (BSD-3-Clause) or server-side PCA/UMAP projection for Qdrant vectors so the UI scatter plot displays actual `FastEmbed` embeddings from the local collection.

### Step 3: PoC Milestone — Side-by-Side Pipeline Visualizer (Day 4–5)
- **PoC Acceptance Criteria:**
  1. `docker compose up -d qdrant api ui` launches cleanly on a CPU workstation (with Ollama or configured OpenAI-compatible provider).
  2. In the Next.js UI at `http://localhost:3000`, a user pastes/selects a sample PEP document, adjusts `chunk_size` and `top_k`, and toggles between **Naive**, **Hybrid (BM25 + Dense)**, and **Self-RAG / FlashRAG** pipelines.
  3. The UI displays: (a) chunk boundaries, (b) UMAP vector neighborhood + top-k retrieval scores, (c) Self-RAG/grader step trace, and (d) the exact injected prompt and grounded response.
  4. Offline unit tests (`pytest -q`) and a basic FastAPI endpoint smoke test pass without touching frozen experiment baselines.
