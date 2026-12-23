# Phase 3D-04 — Modular RAG Immersive 3D Architecture

**Branch:** `feat/rag-simulator`
**Base HEAD:** `9a478760245187885b6a34cc56478e38562ebc8b`
**Status:** Architecture mapping verified against actual backend implementation before coding.

---

## 1. Mandatory Backend Audit Summary

Inspected files:
- `src/archagenticrag/playground/schemas.py` (`ModularConfig`, `PlaygroundRequest`, `TraceEvent`, `PlaygroundResponse`)
- `src/archagenticrag/playground/strategies.py` (`strategy="modular"`, lines 617–925, `get_modular_options`, lines 1604–1625)
- `src/archagenticrag/playground/corpus.py` (`SUPPORTED_EMBEDDING_MODELS`, `SUPPORTED_RERANKER_MODELS`, `PepChunker`, `RecursiveCharacterTextSplitter`, Qdrant store setup)
- `src/archagenticrag/playground/components.py` (`rewrite_query_with_llm`, `decompose_query_with_llm`, `hyde_passage_with_llm`, `extractive_compress`, `build_citations`)
- `src/archagenticrag/rag/window.py` (`NeighborWindow`, hardcoded `window=1`)
- `src/archagenticrag/rag/fusion.py` (`client_rrf_retriever`, `RRF_C=1`, `TIE_MARGIN=16`)

### Key Backend Realities
- **Strategy ID:** `"modular"` (`"Modular RAG — Plug-and-Play Pipeline Stages"`).
- **Execution Model:** Strictly **imperative, sequential, synchronous HTTP JSON** (`POST /api/playground/run`). No LangGraph graph, no SSE/WebSocket streaming, no backend cancellation token.
- **Outside Playground:** Zero `"modular"` configs under `eval/configs/`.

### Supported Modules vs Not Implemented

| Module | Backend Status | Actual Options / Notes |
|---|---|---|
| Document Loader | Mandatory · Mode selector (fixed loader) | `demo_peps`, `all_peps`, `custom`, `qdrant` (read-only). No PDF/HTML/MD selector. |
| Chunking | Mandatory · Partially configurable | `chunk_max_tokens` (64–1024, default 480). PEPs use Docling `PepChunker`; `custom` uses `RecursiveCharacterTextSplitter` (char-based). |
| Embedding Model | Mandatory · **Configurable (2 ONNX models)** | `BAAI/bge-small-en-v1.5` (default, 384d, only model with qrels) or `sentence-transformers/all-MiniLM-L6-v2` (384d). |
| Vector Store | Mandatory · Fixed | Qdrant only (`:memory:` or read-only server). Sparse `Qdrant/bm25` (IDF) used only when `hybrid_rrf`. |
| Query Transform | **Optional · Configurable (4 options)** | `none` (default, `status="skipped"`), `rewrite`, `decompose` (≤3 sub-questions, **sequential loop**), `hyde` (retrieval only). |
| Retriever | Mandatory · **Configurable (3 options)** | `dense` (cosine), `mmr` (`fetch_k = top_k * 4`, `lambda_mult=0.5` fixed), `hybrid_rrf` (default; dense + `Qdrant/bm25` client RRF, `RRF_C=1`, `TIE_MARGIN=16`). **No standalone BM25-only retriever.** |
| Reranker | **Optional · Configurable (none + 2 ONNX)** | `none` (default, `node="skip_rerank"`, `status="skipped"`), `jinaai/jina-reranker-v1-tiny-en` (**experimental**, Exp 03 regression: R@4 0.648 vs 0.680, MRR 0.691 vs 0.761), `BAAI/bge-reranker-base`. Emits `status="fallback"` on failure. |
| Context Builder | Mandatory · **Configurable (3 options)** | `standard` (default), `compressed` (extractive, 0 LLM cost, 650/doc, 2600 total chars), `neighbor_window` (`window=±1` hardcoded). |
| LLM Generator | Mandatory · Configurable (registry) | Reuses `archagenticrag.providers.PROVIDERS`, fixed `basic_rag.PROMPT`, opt-in fallback pool. |
| Generated Answer | Output · Fixed | Deterministic 220-char citation excerpts + conditional `ir-measures`. |
| Memory / History | **Not implemented** | Single-turn query only. |
| Router / Loops / Grading | **Not implemented** | Only exists in `strategy="agentic"`. |
| Graph Retrieval | **Not implemented** | Only exists in `strategy="graph"`. |
| Prompt Template Selector | **Not implemented** | Fixed `basic_rag.PROMPT`. |
| Output Guardrails / Ragas | **Not implemented** | Playground only exposes conditional `ir-measures`. |

### Discrepancies Discovered & Documented
1. `modular` emits `step="context_builder"`, whereas `advanced` emits `step="context"`.
2. `corpus_loader` logs `(Docling max_tokens=...)` even in `custom` mode (which uses `RecursiveCharacterTextSplitter`).
3. `decompose` inside `modular` loops **sequentially**, unlike standalone `decompose_rag.py` (parallel LangGraph `Send`).
4. Silent fallback status gaps: `rerank` failure emits `status="fallback"`, but `decompose` failure and `NeighborWindow` failure leave `status="completed"`.
5. Conflated `retrieval_latency_ms`: bundles store open + embedding + all sub-question searches + reranking + context builder; `rerank` and `context_builder` events report `0.0 ms`.
6. `config_snapshot` in `PlaygroundResponse` omits `modular` config fields.
7. Compare mode overwrites `modular.embedding_model` with top-level `req.embedding_model`.
8. Existing UI forwards `advCandidateK` and `advDenseWeight` into `modular` requests without dedicated Modular sliders.
9. `ModularConfig.embedding_model` and `reranker` accept arbitrary strings at schema level (no Pydantic `Literal` validator).
10. `modular` allows `mmr` + reranker (bypasses `RAGSettings` eval validation).
11. `PepChunker` tokenizer stays hardcoded to `BAAI/bge-small-en-v1.5` even when `all-MiniLM-L6-v2` is selected.

---

## 2. Implemented 3D Modular Architecture (6 Bays, 13 Nodes, 15 Edges)

Designed to communicate **composability and pluggable slots** rather than a fixed linear pipeline.

### Spatial Module Bays

| Bay | Color | Nodes | 3D Coordinates `[x, y, z]` | Purpose |
|---|---|---|---|---|
| **A. Input & Ingestion** | Indigo `#6366f1` | `corpus_loader`, `document_chunker` | `[-10.2, 0.25, -3.8]`, `[-6.8, 0.25, -3.8]` | Mandatory corpus loading & chunking |
| **B. Embedding & Indexing** | Purple `#a855f7` | `embedding_model`, `vector_store` | `[-3.2, 0.34, -3.8]`, `[0.4, 0.28, -3.8]` | Configurable ONNX embedder + fixed Qdrant index |
| **C. Query Processing** | Cyan `#06b6d4` | `user_query`, `query_transform` | `[-10.2, 0.25, 1.8]`, `[-6.4, 0.28, 1.8]` | Single-turn query + optional transform slot |
| **D. Swappable Retrieval Bay** | Sky `#38bdf8` | `dense_retriever`, `mmr_retriever`, `hybrid_retriever` | `[0.0, 0.28, -0.4]`, `[0.0, 0.28, 1.8]`, `[0.0, 0.28, 4.0]` | 1 active plugged-in retriever, 2 swappable inactive slots |
| **E. Optional Reranking** | Pink `#ec4899` | `reranker` | `[4.2, 0.3, 1.8]` | Optional cross-encoder with emerald bypass arc when `none` |
| **F. Context & Generation** | Emerald `#10b981` | `context_builder`, `llm`, `answer` | `[7.6, 0.28, 1.8]`, `[11.0, 0.38, 1.8]`, `[14.0, 0.25, 1.8]` | Context builder, grounded LLM & answer |

### Bidirectional 2D ↔ 3D Mapping

| 2D Node ID (`ARCHITECTURE_LAYOUTS_2D.modular`) | 3D Default Target | All 3D → 2D Sources |
|---|---|---|
| `tx` | `query_transform` | `corpus_loader`, `document_chunker`, `user_query`, `query_transform` |
| `ret` | Active retriever (`hybrid_retriever` default) | `embedding_model`, `vector_store`, `dense_retriever`, `mmr_retriever`, `hybrid_retriever` |
| `rr` | `reranker` | `reranker` |
| `ctx` | `context_builder` | `context_builder` |
| `gen` | `llm` | `llm`, `answer` |

| 2D Edge ID | 3D Dynamic Target | All 3D → 2D Sources |
|---|---|---|
| `tx->ret:0` | `query_transform-><activeRet>` | `corpus_loader->document_chunker`, `document_chunker->embedding_model`, `embedding_model->vector_store`, `user_query->query_transform`, `query_transform->dense_retriever`, `query_transform->mmr_retriever`, `query_transform->hybrid_retriever`, `vector_store->retriever` |
| `ret->rr:1` | `<activeRet>->reranker` | `dense_retriever->reranker`, `mmr_retriever->reranker`, `hybrid_retriever->reranker` |
| `rr->ctx:2` | `retriever_bypass->context_builder` (off) / `reranker->context_builder` (on) | `retriever_bypass->context_builder`, `reranker->context_builder` |
| `ctx->gen:3` | `context_builder->llm` | `context_builder->llm`, `llm->answer` |

### Execution-Source & Metrics Integrity
- **Static:** Architecture and module states only; no execution badges.
- **Demo:** Config-reactive 8-step simulated playback (`DEMO / SIMULATED`); never fabricates `TraceEvent`s or metrics.
- **Real:** Maps actual `TraceEvent.step` values (`corpus`, `query_transform`, `retrieve`, `rerank`, `context_builder`, `generate`). Inactive retriever slots have `matchSteps: []` so real execution never claims an unselected retriever ran.
- **Unavailable metrics** (`rerankerLatencyMs`, `keywordCandidatesCount`, `semanticCandidatesCount`, per-chunk embed/chunk/context latencies) remain `null` and display as `N/A`, never `0`.
- `corpusLatencyMs` and `queryTransformLatencyMs` are populated strictly from measured non-skipped trace events (`> 0 ms`).
