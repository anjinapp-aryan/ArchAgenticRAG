# Phase 3D-05 — Graph RAG Immersive 3D Architecture

**Branch:** `feat/rag-simulator`  
**Base HEAD:** `3c2d5bf854531d1dde6055ae22a8f52ae8fada9b`  
**Status:** Backend and frontend graph data-model audit completed prior to implementation.

---

## 1. Mandatory Backend & Graph Data Model Audit

Inspected files:
- `src/archagenticrag/playground/graph_rag.py` (`ExtractedEntity`, `ExtractedRelation`, `ChunkExtraction`, `QueryEntities`, `_heuristic_extract`, `_llm_extract`, `compute_graph_cache_key`, `build_or_load_graph`, `_match_query_nodes`, `query_graph`, `list_cached_graphs`)
- `src/archagenticrag/playground/schemas.py` (`GraphConfig`, `GraphIndexRequest`, `GraphIndexResponse`, `GraphNode`, `GraphEdge`, `GraphPayload`, `TraceEvent`)
- `src/archagenticrag/playground/strategies.py` (`STRATEGY_CATALOG` entry `"graph"`, `strategy="graph"` execution path)
- `src/archagenticrag/playground/server.py` (`GET /api/playground/graph/status`, `POST /api/playground/graph/index`, `POST /api/playground/run`)
- `simulator-ui/src/app/playground/components/graph-visualizer.tsx` (existing concentric 3-ring SVG layout & `TYPE_COLORS`)

### Actual Backend Capabilities vs. Conceptual GraphRAG

| Capability | Actual Backend Status | Exact Implementation Details |
|---|---|---|
| **Graph Model** | Implemented (`networkx.DiGraph`) | Directed graph persisted atomically as JSON in `.cache/rag_playground/graphs/{cache_key}.json`. Self-loops dropped; `(src, tgt)` edge collisions increment `weight` (+1.0) and merge `chunk_ids`. |
| **Entity Schema** | Implemented (`GraphNode`) | `id` (`_node_id`), `label`, `type` (arbitrary uppercased string, default `"CONCEPT"`), `description`, `chunk_ids`, `matched`, `traversed`, `degree`. Heuristic extractor emits 5 types: `DOCUMENT`, `SPEC`, `FILE`, `CONCEPT`, `SYMBOL`. |
| **Relationship Schema** | Implemented (`GraphEdge`) | `source`, `target`, `relation` (`.upper().replace(" ", "_")`), `weight`, `evidence`, `chunk_ids`, `traversed`. Heuristic emits `REFERENCES`, `SPECIFIES_FILE`, `MENTIONS`. |
| **Graph Construction** | Implemented (Offline Pre-Index & Query Cache-or-Build) | `POST /api/playground/graph/index` pre-indexes `documents[:max_chunks]` (`llm` structured with per-chunk heuristic fallback, or `heuristic`). `run_strategy` reuses disk cache on hit (`graph_index` `status="skipped"`) or builds on miss (`status="completed"`). Partial LLM fallback graphs are never persisted. |
| **Community Detection** | **NOT implemented** | Zero Louvain, Leiden, connected-component summarization, or global map-reduce querying. Explicitly omitted from 3D presets and marked `N/A (not implemented)` in metrics/inspector. |
| **Query Entity Matching** | Implemented (`_match_query_nodes`) | Regex (PEP IDs, filenames) + optional LLM `QueryEntities` (only when `llm` available and `extractor="llm"`), followed by lexical token/substring overlap across all nodes, sliced to `top_seeds = 5`. |
| **Graph Traversal** | Implemented (`query_graph`) | Converts `DiGraph` to **undirected** (`g.to_undirected()`) and runs BFS up to `hops` (`1..3`) and `max_nodes` (`18` hardcoded in UI, `3..60` in schema). Explicit path chains, per-node hop depths, and seed match scores are **not** returned. |
| **Subgraph Display Cap** | Implemented | `GraphPayload.nodes` includes all `traversed_nodes` plus top-degree non-traversed nodes up to `min(40, g.number_of_nodes())`. `edge.traversed` marks induced subgraph edges among `traversed_set`. |
| **Hybrid Backfill** | Implemented (Optional) | When `hybrid_backfill=True` and graph-scored chunks `< top_k`, backfills unseen chunks via `hybrid_rrf`. `corpus_mode="qdrant"` falls back to `demo_peps` with a warning. |
| **Prompt & Generation** | Implemented | Prepends up to `15` traversed relationships (`A --[REL]--> B`) before supporting passages, then runs single-pass LLM generation + 220-char citations + conditional `ir-measures`. |
| **TraceEvents** | Implemented | `corpus` -> `graph_index` (`skipped` on cache hit, `completed` on build) -> optional `hybrid_backfill` (`0.0 ms`) -> `graph_traverse` (combined `retrieval_latency_ms`) -> `generate`. |

---

## 2. Implemented 3D Architecture Mapping

Graph RAG 3D places an **interactive 3D Knowledge Graph** at the center of the studio (`[1.5, 0.4, 0.0]`), flanked by two clearly separated architectural lanes that converge into Context Assembly and LLM Generation:

### A. Central 3D Knowledge Graph (`GraphRagKnowledgeGraph3D`)
- **Deterministic 3D Concentric Layout** (reusing and extending the 3-ring concentric geometry from `graph-visualizer.tsx`):
  - **Inner Core (`y = 0.78`, `r = 0..1.55`):** `matched` seed entities (`DOCUMENT`, `SPEC`, `FILE`, `SYMBOL`, `CONCEPT`, `ORGANIZATION`, or fallback `#64748b`).
  - **Middle Ring (`y = 0.46`, `r = 2.75..3.35`):** `traversed && !matched` K-hop neighbor entities.
  - **Outer Ring (`y = 0.14`, `r = 4.35..5.10`):** Remaining unvisited context nodes (bounded by backend cap `<= 40`).
- **Execution-Source Integrity:**
  - **Static:** Renders structural KG overview with neutral/category styling and zero fake query-path highlights.
  - **Demo:** Renders an explicitly labelled illustrative PEP-518 / PEP-484 sample graph (`DEMO / SIMULATED`) with simulated query entities, seed matches, K-hop edges, and animated packets.
  - **Real:** Renders ONLY the actual `PlaygroundResponse.graph` (`GraphPayload`) from `POST /api/playground/run`. Never mixes demo entities into real mode.
- **Display Filters (non-destructive):** Search query, Entity Type filter, and `Traversed Only` toggle.

### B. Architectural Stage Nodes (10 Stage Nodes, 10 Stage Edges)
- **Offline Construction Lane (`z = -6.8`):** `corpus_loader` -> `kg_extractor` -> `kg_store` -> feeds Central KG.
- **Online Query Retrieval Lane (`z = +6.8`):** `user_query` -> `entity_matcher` -> `bfs_traversal` -> queries Central KG.
- **Convergence & Generation (`x = 6.8..15.0`):** Central KG + conditional `hybrid_backfill` (`[6.8, 0.26, 4.4]`) -> `context_assembly` (`[8.8, 0.34, 0.0]`) -> `llm` (`[12.0, 0.42, 0.0]`) -> `answer` (`[15.0, 0.28, 0.0]`).

### C. Bidirectional 2D ↔ 3D Mapping
- **2D Nodes (`ARCHITECTURE_LAYOUTS_2D.graph`):** `index`, `match`, `bfs`, `chunks`, `gen`
- **3D → 2D Stage Mapping (zero silent drops):**
  - `corpus_loader`, `kg_extractor`, `kg_store` -> `index`
  - `user_query`, `entity_matcher` -> `match`
  - `bfs_traversal` -> `bfs`
  - `hybrid_backfill`, `context_assembly` -> `chunks`
  - `llm`, `answer` -> `gen`
- **2D → 3D Stage Mapping:** `index -> kg_store`, `match -> entity_matcher`, `bfs -> bfs_traversal`, `chunks -> context_assembly`, `gen -> llm`.
- **2D → 3D & 3D → 2D Edge Mapping:** All 4 2D edges (`index->match:0`, `match->bfs:1`, `bfs->chunks:2`, `chunks->gen:3`) and all 10 3D stage edges resolve cleanly.
- **Knowledge Graph Selection Preservation:** `graphSelection` (`entity` or `edge`) and `graphFilters` persist in `useVisualizationStore` across 2D ↔ 3D toggles.

### D. Camera Presets (Strictly Backed Capabilities — No Fake Community Preset)
- `full` — Full Graph RAG architecture + central KG
- `graph` — Central 3D Knowledge Graph arena
- `construction` — Offline Document Processing & Graph Cache lane
- `extraction` — Entity & Relation Extraction into NetworkX DiGraph
- `retrieval` — Online Query Entity Matching & K-Hop BFS lane
- `contextGen` — Hybrid Backfill, Context Assembly, LLM & Answer
