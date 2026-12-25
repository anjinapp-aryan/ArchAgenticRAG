# Phase 3D-02 — Architecture Specification

**Feature:** ArchAgenticRAG — Naive RAG Immersive 3D  
**Branch / Baseline HEAD:** `feat/rag-simulator` @ `39faf0d46ec99f21626fc36a001b7ca70ab5a5d9`  
**Status:** Implemented & verified (no staging, commit, push, merge, or deploy performed)

---

## 1. Architectural Principle

Naive RAG is **not** a single linear chain starting with `User Query → Document Loader`. It is a **converging two-lane architecture** sharing **one Bi-Encoder Embedding Model** and a **Vector Database** storage dependency:

```text
OFFLINE INDEXING LANE (z = -2.6, indigo #6366f1)
  [Document Loader] ──Source Docs──▶ [Document Chunking] ──Doc Chunks──┐
                                                                        ▼
SHARED BI-ENCODER JUNCTION (z = 0.0, violet #a855f7)            [Embedding Model]  ◀──Query Text── [User Query]
                                                                 (ONE shared node)                    (z = +2.6)
                                                                  │            │
                                                    Doc Vectors   │            │ Query Vector
                                                                  ▼            ▼
  [Vector Database] ────────────────── Top-K Search (shared) ───▶ [Similarity Search] ──Top-K Chunks──▶ [Context Assembly] ──Prompt──▶ [LLM] ──Response──▶ [Generated Answer]
  (z = -2.6, storage)                                             (z = +2.6, online query lane, cyan #06b6d4)
```

---

## 2. Exact 9-Node / 9-Edge Model

Defined in dedicated module [naive-rag-3d.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/naive-rag-3d.ts) and re-exported through [plans.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/plans.ts):

### Nodes (9)
| # | ID | Label | Category | Lane | 3D Position `[x, y, z]` | Real Repo Grounding |
|---|---|---|---|---|---|---|
| 1 | `documents` | Document Loader | `source` | `indexing` | `[-10.0, 0.3, -2.6]` | `corpus_loader` (`demo_peps`, `all_peps`, `custom`, `qdrant`) |
| 2 | `chunking` | Document Chunking | `processing` | `indexing` | `[-5.8, 0.3, -2.6]` | Docling `HybridChunker` (`PepChunker`, `max_tokens=480`, `merge_peers=true`) |
| 3 | `vector_db` | Vector Database | `storage` | `indexing` | `[1.9, 0.25, -2.6]` | Qdrant cosine index (`peps_v1_bge_small_docling_480` or `:memory:`) |
| 4 | `embedding_model` | Embedding Model | `embedding` | `shared` | `[-2.0, 0.52, 0.0]` | **ONE shared** `BAAI/bge-small-en-v1.5` (384d FastEmbed ONNX) for both doc & query encoding |
| 5 | `user_query` | User Query | `source` | `query` | `[-6.2, 0.3, 2.6]` | Online user question entering query lane |
| 6 | `retriever` | Similarity Search | `retrieval` | `query` | `[1.9, 0.3, 2.6]` | `dense(similarity)`, default `top_k=4`, `reranker=None` |
| 7 | `prompt_context` | Context Assembly | `processing` | `query` | `[5.2, 0.3, 2.6]` | `format_documents` + `archagenticrag.graphs.basic_rag.PROMPT` |
| 8 | `llm` | LLM | `ai` | `query` | `[8.4, 0.48, 2.6]` | Single-pass `basic_rag.generate` (`temperature=0.0`, `max_tokens=512`) |
| 9 | `answer` | Generated Answer | `output` | `query` | `[11.5, 0.3, 2.6]` | Grounded answer + `CitationItem[]` |

### Edges (9)
| ID | Source → Target | Lane | Label | Packet Label | Semantic Role |
|---|---|---|---|---|---|
| `documents->chunking` | `documents` → `chunking` | `indexing` | `Source Docs` | `raw docs` | `ingest` |
| `chunking->embedding_model` | `chunking` → `embedding_model` | `indexing` | `Doc Chunks` | `chunks` | `embed-index` |
| `embedding_model->vector_db` | `embedding_model` → `vector_db` | `indexing` | `Doc Vectors` | `384d vecs` | `store` |
| `user_query->embedding_model` | `user_query` → `embedding_model` | `query` | `Query Text` | `query` | `query-input` |
| `embedding_model->retriever` | `embedding_model` → `retriever` | `query` | `Query Vector` | `query vec` | `embed-query` |
| `vector_db->retriever` | `vector_db` → `retriever` | `shared` | `Top-K Search` | `cosine hits` | `search` |
| `retriever->prompt_context` | `retriever` → `prompt_context` | `query` | `Top-K Chunks` | `passages` | `augment` |
| `prompt_context->llm` | `prompt_context` → `llm` | `query` | `Prompt` | `context` | `generate` |
| `llm->answer` | `llm` → `answer` | `query` | `Response` | `answer` | `output` |

All edges are directional (`directional: true`). The topology is an acyclic DAG with zero orphan nodes.

---

## 3. Shared Embedding Model Design

The single `embedding_model` node carries explicit dual-role metadata:
- **`role`:** `"Shared Bi-Encoder (FastEmbed ONNX)"`
- **`responsibilities`:** Document Embedding (offline lane), Query Embedding (online lane), and Vector-Space Alignment Guarantee.
- **3D visual identity:** Metallic central core with **two distinct parallel glowing rings and directional tabs** — indigo (`#6366f1`) upper-back ring for document indexing ports and cyan (`#06b6d4`) lower-front ring for query encoding ports — topped by a rotating violet octahedron lattice (stopped under `prefers-reduced-motion: reduce`), plus a compact `SHARED` badge on its `<Html>` label.
- **Edge port separation:** Indexing edges (`embed-index`, `store`) attach at the upper-back port (`y + 0.18, z - 0.56`); query edges (`query-input`, `embed-query`) attach at the lower-front port (`y - 0.18, z + 0.56`) so tubes never intersect.

---

## 4. Execution-Source Semantics (`static | demo | real`)

Added `ExecutionSource = "static" | "demo" | "real"` to [types.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/types.ts) and [visualization-store.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/stores/playground/visualization-store.ts):

- **`static` (default):** Calm architecture visualization (`STATIC ARCHITECTURE` badge). Resting packets at `t = 0.5`, zero fake running indicators, and `status` strictly suppressed on all nodes across all strategies.
- **`demo` (Naive RAG 3D only):** Explicit simulated 9-step sequence (`NAIVE_RAG_DEMO_STEPS`: indexing lane → shared embed → Qdrant store → query lane → shared embed → cosine search → context assembly → LLM & answer). Clearly labeled `DEMO / SIMULATED` with inline Play/Pause/Prev/Next controls and disclaimer `"Simulated animation — no backend call, no real metrics"`. Never writes fake `TraceEvent`s or fake metrics into Zustand. Respects `prefers-reduced-motion: reduce` (manual stepping only). Resets cleanly to `static` when switching to a non-naive strategy.
- **`real`:** Activated by real `POST /api/playground/run` execution via `PlaygroundWorkspace`. Displays `REAL EXECUTION` badge, real `TraceStatus` badges, and real `ExecutionMetricsSnapshot` values only.

---

## 5. Bidirectional 2D ↔ 3D Mapping

Every node and edge ID maps cleanly with zero silent drops between the existing 4-node / 3-edge 2D SVG diagram and the 9-node / 9-edge 3D topology:
- `NAIVE_2D_TO_3D_NODE_MAP` (4/4): `corpus → documents`, `embed → embedding_model`, `context → retriever`, `generate → llm`.
- `NAIVE_3D_TO_2D_NODE_MAP` (9/9): `documents, chunking → corpus`; `embedding_model, vector_db → embed`; `user_query, retriever, prompt_context → context`; `llm, answer → generate`.
- `NAIVE_2D_TO_3D_EDGE_MAP` (3/3): `corpus->embed:0 → chunking->embedding_model`; `embed->context:1 → vector_db->retriever`; `context->generate:2 → prompt_context->llm`.
- `NAIVE_3D_TO_2D_EDGE_MAP` (9/9): all 9 3D edge IDs map explicitly to their corresponding 2D edge ID.

---

## 6. Reuse Decisions

- **Reused existing:** Three.js `0.170.0`, `@react-three/fiber@8.18.0`, `@react-three/drei@9.122.0`, Zustand `5.1.0`, Next.js `14.2.16` `dynamic(..., { ssr: false })`, existing 2D SVG `ArchitectureDiagram`, `Scene3DErrorBoundary`, `SceneCameraRig`, `detectWebGLSupport()`, `disposeObject3DResources()`, and installed Python Playwright + system Google Chrome for browser QA.
- **No new dependencies added:** Zero changes to `simulator-ui/package.json` or `simulator-ui/package-lock.json`.
- **No Python RAG engine changes:** Zero modifications to `src/` or `eval/`.
