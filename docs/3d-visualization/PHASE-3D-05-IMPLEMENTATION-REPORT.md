# Phase 3D-05 — Implementation Report

**Branch / Baseline HEAD:** `feat/rag-simulator` @ `3c2d5bf854531d1dde6055ae22a8f52ae8fada9b`  
**Agent Delegation:** Lead Architect + Agent A (Graph RAG backend & data-model audit), Agent B (3D KG topology, deterministic layout, lane guides & KG renderer), Agent C (store integration, Entity/Relationship Inspectors, filters & Playground wiring), Agent D (unit/layout/perf tests & Playwright Chrome QA), Agent E (independent read-only QA).

---

## 1. Files Created for Phase 3D-05 (4 Code/Test Files + Reports/Screenshots)

| File | Purpose |
|---|---|
| [graph-rag-3d.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/graph-rag-3d.ts) | 10-stage / 10-edge acyclic DAG topology surrounding the central Knowledge Graph arena, config normalization (`DEFAULT_GRAPH_PLAN_CONFIG`), lossless bidirectional 2D↔3D stage/edge maps (`GRAPH_2D_TO_3D_*`, `GRAPH_3D_TO_2D_*`), deterministic 3-tier concentric 3D KG layout (`computeDeterministicGraphLayout3d`), non-destructive `filterGraphElements`, `DEMO_GRAPH_PAYLOAD` (14 nodes / 18 edges), `STATIC_GRAPH_PREVIEW_PAYLOAD`, 6 backed camera presets (`GRAPH_RAG_CAMERA_PRESETS`), and 8-step `buildGraphDemoSteps`. |
| [graph-rag-lane-guides.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/graph-rag-lane-guides.tsx) | Non-blocking (`NOOP_RAYCAST`, `depthWrite={false}`) floor guides for Offline Graph Construction (`z = -6.8`), Central Knowledge Graph circular arena (`[1.5, -0.59, 0.0]`, radius `5.3`, inner seed & traversal rings), Online Query Retrieval (`z = +6.8`), Hybrid Backfill pad, and right Context & Generation zone. |
| [graph-rag-knowledge-graph-3d.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/graph-rag-knowledge-graph-3d.tsx) | Interactive central 3D Knowledge Graph renderer with category-distinct geometries (`DOCUMENT`, `FILE`, `SPEC`, `SYMBOL`, `CONCEPT`, `ORGANIZATION`, fallback), clickable/accessible `<Html>` LOD entity labels, directed relationship shafts + cone arrowheads, demo-only animated packet spheres, honest awaiting/empty states in `real` mode, and zero per-frame allocations. |
| [graph-rag-3d.test.mjs](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/tests/graph-rag-3d.test.mjs) | 10 deterministic `node:test` suites covering stage DAG integrity, config reactivity, lossless 2D↔3D stage/edge mapping, deterministic 3D KG layout up to 40 nodes / 70 edges, non-destructive filters, camera/demo IDs, execution-source integrity, `toMetricsSnapshot` (`graphCommunityCount: null`), Zustand continuity, and Naive/Advanced/Modular regressions. |

---

## 2. Files Modified for Phase 3D-05 (Shared Engine Integration)

| File | Changes Made |
|---|---|
| [types.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/types.ts) | Added `"graph-3d"` to `VisualizationPlan.source`, `EdgeSemanticRole` (`graph-index`, `graph-traverse`, `graph-backfill`), `GraphPlanConfig`, `GraphSelection`, `GraphFilterState`, Graph metrics fields on `ExecutionMetricsSnapshot`, and `graphPayload`/`graphSelection`/`graphFilters` on `VisualizationState`. |
| [visualization-store.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/stores/playground/visualization-store.ts) | Added `"graph"` to `DEMO_SUPPORTED_STRATEGIES`; initialized `graphPayload`, `graphSelection`, and `graphFilters`; added `setGraphSelection`, `setGraphFilters`, `resetGraphFilters`; preserved `graphSelection` and `graphFilters` across 2D↔3D switches; cleared `graphSelection` on strategy switch; extended `syncExecution` with `isSameGraphPayload` and `graph*` metrics checks. |
| [plans.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/plans.ts) | Re-exported `graph-rag-3d.ts`; wired `strategy === "graph" && rendererMode === "3d"` in `buildVisualizationPlan`; added `graph` bidirectional resolution in `resolveSelectedNodeId` and `resolveSelectedEdgeId`; extended `toMetricsSnapshot` with real backend Graph metrics and `graphCommunityCount: null`. |
| [rag-node-3d.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/rag-node-3d.tsx) | Added `isGraphStage` (`isGraphDisabled` for optional `hybrid_backfill`, `OFF`/`OPT` badges, and `GRAPH_LABEL_Y` staggering). Naive, Advanced, and Modular RAG unchanged. |
| [rag-edge-3d.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/rag-edge-3d.tsx) | Added `graph-index`, `graph-traverse`, and `graph-backfill` curve routing and dimmed dashed styling for disabled `hybrid_backfill`, routing `kg_store->bfs_traversal` cleanly around the right side of the KG arena (`mid.x += 5.4; mid.y += 1.4`). |
| [rag-scene-3d.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/rag-scene-3d.tsx) | Conditionally mounts `GraphRagLaneGuides` and `GraphRagKnowledgeGraph3d` when `plan.source === "graph-3d"` and passes `hideUnfocusedLabel`. |
| [scene-3d-viewport.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/scene-3d-viewport.tsx) | Added 6 Graph camera presets, Graph toolbar pills, Graph Legend, non-destructive Graph Filter Bar (`search`, `entityType`, `Traversed Only`, `Reset`), Entity Inspector (`Match Score: N/A`, `Hop Distance: N/A`, degree, source docs, chunks, clickable edges, `Focus Entity`), Relationship Inspector (clickable source/target, direction note, weight, evidence, chunks, traversal status), Graph Overview (`Community detection: Not implemented in backend`), and `Graph RAG Telemetry` (`Real backend` vs `Demo / Illustrative` vs `N/A`). |
| [architecture-renderer.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/architecture-renderer.tsx) | Added `"graph"` to `isDemoSupported` (`buildGraphDemoSteps(graphConfig)`), computed `demoGraphPhase`, enforced mutual deselection between pipeline `selected` and `graphSelection`, and forwarded Graph props/callbacks to `Scene3DViewport`. |
| [playground-workspace.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/playground-workspace.tsx) | Passed `graphConfig` and `graphPayload` into `<ArchitectureRenderer />` and synced `activeResult?.graph ?? null` into `syncVizExecution`. |

**Python backend (`src/`), frozen artifacts (`eval/`, `data/`), `simulator-ui/package.json`, and `simulator-ui/package-lock.json`:** **0 modifications.**

---

## 3. Reuse Decisions & Remediation Applied

1. **Reuse:** Reused the shared Three.js / R3F / Drei / Zustand engine, `RagNode3D`, `RagEdge3D`, `SceneCameraRig`, `Scene3DErrorBoundary`, `useVisualizationStore`, and Playground `graph` controls (`Extractor`, `Max Chunks Indexed`, `Traversal Hops`, `Hybrid Backfill`, `Pre-Index Graph`) alongside existing `<GraphVisualizer />`. Adapted `graph-visualizer.tsx`'s 3-tier concentric ring concept and `TYPE_COLORS` palette into deterministic 3D coordinates (`computeDeterministicGraphLayout3d`). Zero new npm dependencies added.
2. **Remediation from Visual & Independent QA (Agent E):**
   - Corrected `entity_matcher` metadata in `graph-rag-3d.ts` to accurately describe `_match_query_nodes` (`score > 0` only; zero-match produces empty seeds/traversed sets and relies on `hybrid_backfill` for passages).
   - Fixed the `11` vs `10` stage edge typo in `PHASE-3D-05-ARCHITECTURE.md`.
   - Routed `kg_store->bfs_traversal` around the right edge of the KG arena (`rag-edge-3d.tsx`) and elevated `GRAPH_RAG_CAMERA_PRESETS.full` (`[3.2, 20.2, 24.4]`).
   - Made 3D KG entity `<Html>` labels clickable and keyboard-accessible (`<button aria-label="Select graph entity ...">`), capped dense hub edge labels (`focusedEdgeKeys.size <= 4`), and fixed narrow empty-state wrapping (`w-[260px]` / `w-[240px]`).
