# Phase 3D-03 — Architecture Specification

**Feature:** ArchAgenticRAG — Advanced RAG Immersive 3D  
**Branch / Baseline HEAD:** `feat/rag-simulator` @ `9a478760245187885b6a34cc56478e38562ebc8b`  
**Status:** Implemented & verified (no staging, commit, push, merge, or deploy performed)

---

## 1. Architectural Grounding (Actual Backend vs Conceptual Pipeline)

Before designing the 3D scene, Agent A audited `src/archagenticrag/playground/strategies.py`, `src/archagenticrag/rag/fusion.py`, `src/archagenticrag/rag/rerank.py`, `src/archagenticrag/rag/window.py`, `src/archagenticrag/playground/components.py`, and `src/archagenticrag/playground/schemas.py`.

Key backend realities that shaped the topology:

| Conceptual Stage | Actual Playground `strategy="advanced"` | 3D Representation |
|---|---|---|
| Query Transformation | **Not implemented** (`req.query` passes unmodified; transforms live in `modular` and `agentic`) | Explicit dashed **Pass-Through** node (`matchSteps: []`, `PASS-THRU` badge, never shows `OK`/`RUN`) |
| Keyword Retrieval (BM25) | **Implemented** via FastEmbed `Qdrant/bm25` sparse vector `langchain-sparse` (`modifier="idf"`) inside `OrderedBranch` | Dedicated amber **Lane A** (`z = -3.4`) with ranked bar-chart pillar cluster |
| Semantic Retrieval (Vector) | **Implemented** via `BAAI/bge-small-en-v1.5` (384d) cosine search inside `OrderedBranch` | Dedicated sky **Lane B** (`z = +3.4`) with `Query Embedding` + `Vector Retrieval` |
| Hybrid Retrieval | **Implemented** via `archagenticrag.rag.fusion.client_rrf_retriever` (`TIE_MARGIN = 16`, sorted `(-score, chunk_id)`) | Dual-intake convergence chamber (`amber -z` + `sky +z` → violet) |
| Reciprocal Rank Fusion (RRF) | **Implemented** via LangChain `EnsembleRetriever`: `weight / (rank + c)` with **`RRF_C = 1`** (1-based rank, matches Qdrant's `1/(rank0+2)`), `id_key="chunk_id"`, dense-first ties | 3-tier tapered violet fusion prism with rotating crown (`c=1`, live `w=denseWeight`) |
| Optional Reranking | **Optional & experimental** via `FastEmbedRerank` (`jinaai/jina-reranker-v1-tiny-en`, regressed in Exp 03 vs Exp 02: R@4 `0.648` vs `0.680`, MRR `0.691` vs `0.761`, retrieval p50 `1,197 ms`) | Dashed **Optional Rerank Bay** toggling live between pink `EXP` gate and slate `OFF` + arched emerald bypass curve |
| Context Assembly | **Implemented** (`compressed` extractive 650/2600 chars, `neighbor_window` ±1, or `standard`) | Stacked cyan plates displaying live context mode |
| LLM Generation | **Implemented** single-pass `PROMPT \| llm \| StrOutputParser()` | Violet inference core with rotating crystal |
| Final Answer & Citations | **Implemented** deterministic `build_citations(final_docs)` (220-char excerpt; not inline claim verification) | Emerald output terminal |

### Exact Backend Telemetry Emitted (5 `TraceEvent`s)
1. `corpus` (`corpus_loader`) — measured latency
2. `hybrid_retrieve` (`hybrid_rrf`) — **combined** latency covering store open + dense + BM25 + RRF + rerank (`metadata: {}`)
3. `rerank` (`FastEmbedRerank` or `skip_rerank`) — `status="completed"|"skipped"`, `latency_ms = 0.0`
4. `context` (`compressed|neighbor_window|standard`) — `latency_ms = 0.0`
5. `generate` (`generator`) — measured latency (`t_g`)

No SSE streaming, no separate BM25/dense branch counts, no raw cosine/BM25/RRF candidate scores, and no standalone reranker latency exist in the backend. Note also that `strategies.py` (`advanced` branch) does not emit `status="fallback"` if the reranker throws (unlike `modular`).

---

## 2. Topology (11 Nodes / 12 Edges)

Defined in [advanced-rag-3d.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/advanced-rag-3d.ts):

```text
                                ┌──(raw, dashed)──▶ [BM25 Retrieval] ──────(Sparse Hits)──────┐
[User Query] ──▶ [Query Transform]                                                            ▼
                  (PASS-THRU)   └──(raw, dashed)──▶ [Query Embedding] ─▶ [Vector Retrieval] ─▶ [Hybrid Retrieval] ──▶ [RRF Fusion]
                                                                                                                           │
                                                        ┌───────────────────(Bypass when OFF, dashed emerald)──────────────┤
                                                        ▼                                                                  ▼ (Pool K=12)
                                                [Context Assembly] ◀────────────────(Top-K Ranked)──────────────── [Cross-Encoder Rerank]
                                                        │                                                            (ON·EXP / OFF)
                                                        ▼
                                                 [LLM Generation] ──▶ [Generated Answer]
```

### Nodes (11)
| # | ID | Label | Category | Lane | 3D Position `[x, y, z]` | `matchSteps` |
|---|---|---|---|---|---|---|
| 1 | `user_query` | User Query | `source` | `query` | `[-11.8, 0.3, 0.0]` | `["hybrid_retrieve"]` |
| 2 | `query_transform` | Query Transform | `control` | `optional` | `[-8.6, 0.22, 0.0]` | `[]` (pass-through) |
| 3 | `bm25_retrieval` | BM25 Retrieval | `retrieval` | `keyword` | `[-3.6, 0.32, -3.4]` | `["hybrid_retrieve"]` |
| 4 | `query_embedding` | Query Embedding | `embedding` | `semantic` | `[-5.5, 0.38, 3.4]` | `["hybrid_retrieve"]` |
| 5 | `vector_retrieval` | Vector Retrieval | `retrieval` | `semantic` | `[-2.0, 0.32, 3.4]` | `["hybrid_retrieve"]` |
| 6 | `hybrid_retrieval` | Hybrid Retrieval | `retrieval` | `shared` | `[1.0, 0.34, 0.0]` | `["hybrid_retrieve"]` |
| 7 | `rrf_fusion` | RRF Fusion | `processing` | `shared` | `[4.0, 0.44, 0.0]` | `["hybrid_retrieve"]` |
| 8 | `reranker` | Cross-Encoder Rerank | `processing` | `optional` | `[7.0, 0.36, 0.0]` | `["rerank"]` |
| 9 | `context_assembly` | Context Assembly | `processing` | `query` | `[9.9, 0.3, 0.0]` | `["context"]` |
| 10 | `llm` | LLM Generation | `ai` | `query` | `[12.5, 0.46, 0.0]` | `["generate"]` |
| 11 | `answer` | Generated Answer | `output` | `query` | `[14.9, 0.3, 0.0]` | `["generate"]` |

### Edges (12)
1. `user_query->query_transform` (`query-input`)
2. `query_transform->bm25_retrieval` (`keyword-search`, dashed)
3. `query_transform->query_embedding` (`passthrough`, dashed)
4. `query_embedding->vector_retrieval` (`embed-query`)
5. `bm25_retrieval->hybrid_retrieval` (`keyword-search`)
6. `vector_retrieval->hybrid_retrieval` (`semantic-search`)
7. `hybrid_retrieval->rrf_fusion` (`fuse`)
8. `rrf_fusion->reranker` (`rerank`, dashed when reranker OFF)
9. `reranker->context_assembly` (`augment`, dashed when reranker OFF)
10. `rrf_fusion->context_assembly` (`bypass-rerank`, dashed emerald when reranker OFF, subtle when ON)
11. `context_assembly->llm` (`generate`)
12. `llm->answer` (`output`)

All edges are directional (`directional: true`). The topology is an acyclic DAG with zero orphan nodes.

---

## 3. Bidirectional 2D ↔ 3D Mapping

Zero silent drops between the existing 6-node / 5-edge 2D SVG layout (`ARCHITECTURE_LAYOUTS_2D.advanced`) and the 11-node / 12-edge 3D topology:
- `ADVANCED_2D_TO_3D_NODE_MAP` (6/6): `dense → vector_retrieval`, `bm25 → bm25_retrieval`, `rrf → rrf_fusion`, `rerank → reranker`, `compress → context_assembly`, `generate → llm`.
- `ADVANCED_3D_TO_2D_NODE_MAP` (11/11): `user_query, query_transform, query_embedding, vector_retrieval → dense`; `bm25_retrieval → bm25`; `hybrid_retrieval, rrf_fusion → rrf`; `reranker → rerank`; `context_assembly → compress`; `llm, answer → generate`.
- `ADVANCED_2D_TO_3D_EDGE_MAP` (5/5) & `ADVANCED_3D_TO_2D_EDGE_MAP` (12/12): every edge resolves bidirectionally.

---

## 4. Camera Presets (7)

`ADVANCED_RAG_CAMERA_PRESETS`:
- `full`: `[1.55, 13.8, 17.8] → [1.55, 0.1, 0.0]`
- `queryTransform`: `[-8.9, 5.4, 8.6] → [-8.9, 0.25, 0.0]`
- `keyword`: `[-3.2, 6.2, 6.4] → [-3.2, 0.28, -3.0]`
- `semantic`: `[-3.7, 5.8, 10.6] → [-3.7, 0.3, 3.0]`
- `rrf`: `[2.5, 6.0, 9.6] → [2.5, 0.36, 0.0]`
- `rerank`: `[7.0, 5.4, 8.8] → [7.0, 0.34, 0.0]`
- `contextGen`: `[12.4, 6.2, 10.6] → [12.4, 0.32, 0.0]`

---

## 5. Reuse & Dependency Decisions

- Reused `Three.js 0.170.0`, `@react-three/fiber 8.18.0`, `@react-three/drei 9.122.0`, `Zustand 5.0.1`, Next.js `dynamic(..., { ssr: false })`, `RagScene3D`, `RagNode3D`, `RagEdge3D`, `Scene3DViewport`, `SceneCameraRig`, `Scene3DErrorBoundary`, `ArchitectureDiagram`, and `detectWebGLSupport`.
- Zero changes to `simulator-ui/package.json`, `simulator-ui/package-lock.json`, `src/archagenticrag/`, or `eval/`.
- Only one new 3D guide component created (`advanced-rag-lane-guides.tsx`), mirroring `naive-rag-lane-guides.tsx`.
