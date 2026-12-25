# Phase 3D-04 — Implementation Report

**Branch / Baseline HEAD:** `feat/rag-simulator` @ `9a478760245187885b6a34cc56478e38562ebc8b`  
**Agent Delegation:** Lead Architect + Agent A (backend & frontend audit), Agent B (3D topology & node primitives), Agent C (Inspector, telemetry & interactions), Agent D (unit tests & Playwright Chrome QA), Agent E (independent read-only QA).

---

## 1. Files Created for Phase 3D-04 (3 Code/Test Files + Docs/Screenshots)

| File | Purpose |
|---|---|
| [modular-rag-3d.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/modular-rag-3d.ts) | 13-node / 15-edge config-reactive Modular RAG 3D topology across 6 module bays (`ingestion`, `embedding`, `query`, `retrieval`, `reranking`, `context_generation`), bidirectional 2D↔3D node/edge maps (`getModular2dTo3dNodeMap`, `MODULAR_3D_TO_2D_NODE_MAP`, `getModular2dTo3dEdgeMap`, `MODULAR_3D_TO_2D_EDGE_MAP`), 7 camera presets (`MODULAR_RAG_CAMERA_PRESETS`), and 8-step config-reactive simulated demo generator (`buildModularDemoSteps`). |
| [modular-rag-lane-guides.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/modular-rag-lane-guides.tsx) | Non-blocking (`NOOP_RAYCAST`) floor guides for Bays A–F, a recessed 3-slot Swappable Retrieval Bay highlighting the active slot pad and dimming the 2 inactive slots, dashed/solid Bay E optional Reranker indicator, and inter-bay floor connector buses. |
| [modular-rag-3d.test.mjs](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/tests/modular-rag-3d.test.mjs) | 8 deterministic `node:test` suites covering DAG integrity, config-reactive modules, zero-drop 2D↔3D mappings, camera/demo IDs, execution-source integrity (inactive slots never receive execution status), honest metrics snapshot, Zustand continuity (including error/cancel architecture-switch reset), and Naive/Advanced RAG regression checks. |

## 2. Files Modified for Phase 3D-04 (Shared Engine Integration)

*(Note: The working tree also contains uncommitted Phase 3D-03 Advanced RAG 3D edits across several shared files; Phase 3D-04 changes build cleanly on top of them.)*

| File | Phase 3D-04 Changes Made |
|---|---|
| [types.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/types.ts) | Added `"modular-3d"` to `VisualizationPlan.source`; extended `ModularPlanConfig` (`provider`, `embeddingModel`, `candidateK`, `denseWeight`, `topK`, `corpusMode`, `chunkMaxTokens`, `compatibilityWarnings`); added `corpusLatencyMs` and `queryTransformLatencyMs` to `ExecutionMetricsSnapshot`. |
| [plans.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/plans.ts) | Re-exported `modular-rag-3d.ts`; added `strategy === "modular" && rendererMode === "3d"` branch in `buildVisualizationPlan` (filtering status derivation strictly to `node.matchSteps.length > 0` and `executionSource === "real"`); added Modular 2D↔3D resolution in `resolveSelectedNodeId`/`resolveSelectedEdgeId`; extended `toMetricsSnapshot` with `corpusLatencyMs` (when `> 0`) and `queryTransformLatencyMs` (when non-skipped and `> 0`). |
| [visualization-store.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/stores/playground/visualization-store.ts) | Added `"modular"` to `DEMO_SUPPORTED_STRATEGIES`; extended `sameMetrics` comparison with `corpusLatencyMs` and `queryTransformLatencyMs`; updated `setArchitectureId` to reset error-only `"real"` state (where `executionId === null && events.length === 0 && metrics === null`) back to `"static"` on strategy switch. |
| [rag-node-3d.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/rag-node-3d.tsx) | Added Modular group coloring (`MODULAR_MODULE_COLORS`), disabled/inactive dimming (`isModularDisabled`), pluggable input/output port nubs (`showInputPort`/`showOutputPort`), `document_chunker` & `context_builder` geometry reuse, staggered `MODULAR_LABEL_Y`, and a strict 2-pill badge cap (`modularBadges`). |
| [rag-edge-3d.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/rag-edge-3d.tsx) | Added `isModularEdge`, `isIndexLink` routing from `vector_store` to the active retriever slot, `isRetrieverRoute` port offsets, higher Modular `bypass-rerank` arch, and suppressed packets/labels on inactive slots (`active === false`). |
| [rag-scene-3d.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/rag-scene-3d.tsx) | Conditionally mounts `ModularRagLaneGuides`, sky accent light, and `hideUnfocusedLabel` when `plan.source === "modular-3d"`. |
| [scene-3d-viewport.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/scene-3d-viewport.tsx) | Added 7 Modular camera presets, Modular toolbar summary pills (`Composable · 13 Nodes · 6 Bays`, `Retriever`, `Transform`, `Rerank`), 6-bay legend, Bay/Optionality/Enabled/Configurability/Experimental badges, `Default`/`Configured`/`Fixed`/`Disabled`/`Experimental` configuration status tag, `Backend Notes` & `Compatibility Warning` callouts, `Modular Stage Telemetry` grid (with `Candidate Pool` and explicit `N/A` for bundled/unavailable stages), stale-config notice (`modularStaleMetricsNotice`), and Modular demo lane label (`Embedding / Hybrid`). |
| [architecture-renderer.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/architecture-renderer.tsx) | Generalized `isDemoSupported` and `activeDemoSteps` to include `modular` via `buildModularDemoSteps(modularConfig)`. |
| [playground-workspace.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/playground-workspace.tsx) | Passed full `modularConfig` (`provider`, `embeddingModel`, `candidateK`, `denseWeight`, `topK`, `corpusMode`, `chunkMaxTokens`, `compatibilityWarnings`) into `<ArchitectureRenderer />` and added `formatApiErrorDetail` so FastAPI HTTP 422 `detail` arrays render readable messages instead of `[object Object]`. |
| [visualization-foundation.test.mjs](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/tests/visualization-foundation.test.mjs) | Updated `"modular config overrides flow into shared VisualizationPlan sublabels"` to test `rendererMode: "2d"` for the 5-node `tx`/`ret`/`rr`/`ctx`/`gen` layout and verify `rendererMode: "3d"` returns `source: "modular-3d"` with 13 config-reactive nodes. |

**Python backend (`src/`), frozen artifacts (`eval/`, `data/`), `simulator-ui/package.json`, and `simulator-ui/package-lock.json`:** **0 modifications.**

---

## 3. Reuse Decisions & Remediation Applied During Delivery

1. **Shared Engine Reuse:** Reused `RagNode3D`, `RagEdge3D`, `RagScene3D`, `SceneCameraRig`, `Scene3DViewport`, `Scene3DErrorBoundary`, `ArchitectureRenderer`, and `useVisualizationStore` with zero new npm dependencies.
2. **Existing Configuration Reuse:** Integrated directly with the existing Playground Modular dropdowns (`Retriever`, `Query Transform`, `Reranker`, `Context Builder`, plus shared `Corpus`, `Embedding Model`, `Top-K`, `Chunk Max Tokens`, `Provider`, `Model`) instead of building a duplicate workflow editor.
3. **Audit & QA Fixes Applied:**
   - Removed unused `activeRetId` in `modular-rag-3d.ts` (fixed `@typescript-eslint/no-unused-vars`).
   - Updated `user_query.matchSteps` (`["retrieve"]`) and `answer.matchSteps` (`["generate"]`) for consistent real-run status highlighting.
   - Normalized `"default"` / `"auto"` model/provider values in `normalizeModularConfig` so `DEFAULT_MODULAR_PLAN_CONFIG` keeps `llm.metadata.configStatus === "default"` (Agent E Minor #1).
   - Staggered `MODULAR_LABEL_Y` and raised `MODULAR_RAG_CAMERA_PRESETS.full` (`[1.9, 17.5, 22.0]`) after visual inspection of `02-modular-3d-full.png` to clear back-row label overlap.
   - Fixed `getLaneShortLabel` so Modular demo mode displays `Embedding / Hybrid` instead of `Shared Bi-Encoder`.
   - Fixed `formatApiErrorDetail` for FastAPI 422 arrays and `setArchitectureId` reset after error/cancel runs.

---

## 4. Performance Observations

- `/playground` production bundle size: **`52.9 kB`** page chunk, **`234 kB`** First Load JS (shared First Load JS **`87.4 kB`**).
- Zero per-frame allocations in `RagNode3D`, `RagEdge3D` (reuses `tempPointRef`), and `SceneCameraRig`.
- All decorative floor guide planes/borders in `ModularRagLaneGuides` use `raycast={NOOP_RAYCAST}` and `depthWrite={false}`.
- Lazy loading via `next/dynamic(..., { ssr: false })`, `prefers-reduced-motion` guards, and WebGL-to-2D fallback remain active.
