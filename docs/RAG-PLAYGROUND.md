# Five-Architecture RAG Learning Playground

An interactive, educational demonstration feature built directly on top of `ArchAgenticRAG`'s existing ingestion, retrieval, LangGraph, provider registry, and `ir-measures` evaluation infrastructure.

## Architecture & Reuse Decisions

| Capability | Reused Component | Decision |
|---|---|---|
| Provider registry & fallback | `archagenticrag.providers`, `archagenticrag.provider_fallback` | **REUSE** — no duplicate HTTP/OpenAI clients, no hardcoded keys, opt-in fallback only |
| Cost lookup | `archagenticrag.evaluation.pricing` (`eval/pricing.yaml`) | **REUSE** — reports `null` when no published price entry exists; never invents prices |
| Corpus loading & chunking | `archagenticrag.rag.ingestion` (`load_corpus_manifest`, `parse_pep`, `PepChunker`) | **REUSE** — reads `data/corpus/peps` read-only with Docling `HybridChunker` |
| Vector store & embeddings | `archagenticrag.rag.vector_store`, `rag.fusion`, `rag.rerank`, `rag.window` | **REUSE** — server Qdrant opened read-only via `open_store`; demo/custom runs use `QdrantClient(location=":memory:")` |
| Naive RAG graph | `archagenticrag.graphs.basic_rag.build_graph` | **REUSE** — delegated directly |
| Query decomposition | `archagenticrag.graphs.decompose_rag` (`SubQuestions`, `normalize_sub_questions`, `merge_hits`) | **REUSE** — used in Modular RAG |
| Retrieval ranking metrics | `archagenticrag.evaluation.relevance`, `evaluation.ranking` (`ir-measures`) | **REUSE** — computes Recall@K, MRR, nDCG strictly against repo qrels |
| Graph RAG | `networkx.DiGraph` + disk JSON cache (`.cache/rag_playground/graphs/`) | **BUILD (lightweight)** — avoids paid/heavy graph DB and full GraphRAG indexing |
| Agentic RAG | `langgraph.graph.StateGraph` | **COMPOSE** — bounded analyze/select/retrieve/grade/rewrite/generate loop |
| HTTP API bridge | `src/archagenticrag/playground/server.py` (FastAPI, optional `playground` extra) | **ADAPT** — runs in root `.venv` to import `src/archagenticrag` directly (avoids `simulator-api/` duplication & FastEmbed/Qdrant pin conflicts noted in `docs/architecture/RETRIEVAL_CONSOLIDATION.md`) |
| Playground UI | `simulator-ui/src/app/playground/` | **EXTEND** — reuses existing Next.js 14, Tailwind, shadcn/ui, `lucide-react`, and thin `/api/*` Route Handler proxy pattern |

## The Five RAG Architectures

### 1. Naive RAG
- **Flow:** `Docling Chunks → FastEmbed Dense Search (Qdrant cosine) → Top-K Context → LLM Generate`
- **When to use:** Simple factual lookups over clean, well-chunked documents with low latency and 1 LLM call.
- **Trade-offs:** Fastest and lowest token cost, but weak on exact lexical identifiers (no BM25), no reranking, and no evidence grading.

### 2. Advanced RAG
- **Flow:** `Dense + BM25 (client_rrf) → Candidate Pool (K) → FastEmbedRerank Cross-Encoder → Context Selection (Compression / Neighbor Window / Standard) → LLM Generate`
- **UI Highlight:** Interactive **Before vs. After Reranking** table showing rank deltas (`+N`, `-N`, `dropped`, `new`), reranker scores, and compression ratios.
- **Trade-offs:** Better precision and exact-term recall on technical corpora while keeping LLM calls at 1; adds CPU retrieval latency for BM25 + cross-encoder.

### 3. Modular RAG
- **Configurable stages:**
  - Retriever: `dense`, `mmr`, `hybrid_rrf`
  - Embedding model: `BAAI/bge-small-en-v1.5` (default), `sentence-transformers/all-MiniLM-L6-v2`
  - Query transform: `none`, `rewrite` (LLM), `decompose` (reuses `decompose_rag.SubQuestions`), `hyde` (LLM)
  - Reranker: `none`, `jinaai/jina-reranker-v1-tiny-en`, `BAAI/bge-reranker-base`
  - Context builder: `standard`, `compressed` (deterministic extractive, 0 LLM cost), `neighbor_window` (±1 chunk)
- **Trade-offs:** Best for controlled single-stage learning; LLM query transforms increase latency and token usage.

### 4. Graph RAG
- **Flow:** `Build/Load Cached NetworkX Graph → Entity Matching → K-Hop BFS Traversal → Supporting Source Chunks (+ optional hybrid RRF backfill) → Grounded LLM Generate`
- **Caching:** Persisted under `.cache/rag_playground/graphs/<cache_key>.json` (gitignored), keyed by `(corpus_key, content_hash, max_chunks, extractor, model)`. Subsequent questions reuse the cached graph immediately without re-extraction.
- **Extractor modes:** `llm` (structured Pydantic extraction using configured provider, bounded by `max_chunks`) or `heuristic` (zero-cost deterministic PEP/file/symbol/concept extractor for offline exploration).
- **UI Highlight:** Interactive SVG knowledge graph colored by entity type, highlighting matched query seeds, traversed edges with relation labels, and clickable node inspection with linked chunk IDs.
- **Trade-offs:** Surfaces explicit relationships and provenance across documents; lightweight NetworkX graph (does not perform Microsoft GraphRAG community summarization).

### 5. Agentic RAG
- **Flow (LangGraph `StateGraph`):**
  `analyze → (direct_answer | select_strategy → retrieve → grade_evidence → (rewrite_query → loop | generate))`
- **Safety guardrails:**
  - `max_iterations` (default `2`, range `1–4`)
  - `max_llm_calls` callback budget guard (default `8`, range `2–16`)
  - Execution `timeout_s` deadline check
  - Duplicate rewrite loop detection (`LOOP_DETECTED`)
  - Graceful fallback when structured output or provider calls fail
- **UI Highlight:** Interactive decision trace timeline with iteration badges, decision pills, rationales, latency bars, and budget meters.
- **Trade-offs:** Self-corrects poor initial retrievals with full transparency, but incurs the highest LLM call count and latency.

## Running Locally

### 1. Start the Playground API (from repo root, root `.venv`)

```powershell
# Optional extra already installed in this repo's .venv (offline):
# uv pip install --python .venv/Scripts/python.exe -e ".[playground]"

.venv/Scripts/uvicorn archagenticrag.playground.server:app --reload --port 8000
```

Verify health: `http://localhost:8000/health`

### 2. Start the UI

```powershell
cd simulator-ui
npm run dev
```

Open:
- Five RAG Playground: `http://localhost:3000/playground`
- Existing Step-by-Step Lab: `http://localhost:3000/experiment`

## Provider Configuration

The playground reads the repository root `.env` (never committed, never exposed via API). Supported providers mirror `archagenticrag.providers.PROVIDERS`:

- `GROQ_API_KEY` (optional `GROQ_MODEL`) — verified live in repo
- `GEMINI_API_KEY` (optional `GEMINI_MODEL`) — verified live in repo
- `NVIDIA_API_KEY` (optional `NVIDIA_MODEL`)
- `OPENROUTER_API_KEY` (optional `OPENROUTER_MODEL`)
- `OPENAI_API_KEY`, `CEREBRAS_API_KEY`, `SAMBANOVA_API_KEY`, `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`, `XAI_API_KEY`
- `OLLAMA_BASE_URL` (local, optional)

Provider fallback is **disabled by default** so comparisons stay controlled. It can be toggled on explicitly in the UI's Advanced Guardrails panel.

## Example Demo Questions

Use the **Example Golden Questions** dropdown in the UI to select questions from `eval/datasets/peps-v1/golden.json` and automatically compute **retrieval-only** `ir-measures` metrics (`Recall@K`, `MRR`, `nDCG@K`) against repository qrels:

- *"What file does PEP 518 specify for declaring build-system requirements?"*
- Compare **Naive** vs **Advanced** on exact PEP / syntax questions to inspect reranker promotion/demotion.
- Run **Graph RAG** (first run builds & caches the graph; second run shows `Cache HIT`).
- Run **Agentic RAG** with a greeting (e.g., `"Hello there!"`) to observe the `DIRECT` skip-retrieval branch, and with a multi-aspect PEP question to inspect strategy selection and evidence grading.

## Evaluation Separation

- **Retrieval ranking metrics** (`Recall@K`, `MRR`, `nDCG@K`, chunk and doc level) are computed via `ir-measures` only when the question matches `golden.json` and qrels exist for the active index.
- **Operational metrics** (context size, retrieval latency, total latency, LLM calls, token usage, optional `eval/pricing.yaml` cost) are reported separately.
- **Answer quality (Ragas)** is **NOT** scored in the interactive playground to protect scarce judge quota. Never infer answer quality improvements from retrieval metrics alone.

## Known Limitations

- **Pre-existing UI build issue:** `simulator-ui` contains an untouched `@huggingface/transformers` web worker (`src/app/experiment/workers/embedding.ts`) with a pre-existing `tsc` union-type error and Terser/webpack error during `next build` (`ort.node.min.mjs`). The new `/playground` files pass ESLint with 0 errors and introduce 0 TypeScript errors.
- **FastEmbed sandbox/offline behavior:** In completely air-gapped environments, `fastembed 0.8.1` may fail to resolve Hugging Face Hub snapshots unless running with normal local network/cache resolution.
- **Interactive SVG instead of `@xyflow/react`:** Built with zero extra npm dependencies for clean offline compatibility; supports node selection, highlights, edge labels, and execution state badges.
- **Cost estimates:** `eval/pricing.yaml` currently has `prices: []` (no published prices recorded), so cost reports `n/a` until entries are added with official source URLs and effective dates.
- **Legacy `simulator-api/`:** Left untouched to preserve prior commits; run `archagenticrag.playground.server:app` on port `8000` for the Five-Architecture Playground.
