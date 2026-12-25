# Phase 3D-07 — Unified Animation & Playback Engine Architecture

**Date:** 2026-12-24  
**Baseline:** Commit `9d0f3cc` on branch `feat/rag-simulator`  
**Audit Source:** Read-only audit by Agent A of `visualization/types.ts`, `visualization-store.ts`, `plans.ts`, all 5 `*-rag-3d.ts` strategy modules, `architecture-renderer.tsx`, `architecture-diagram.tsx`, `rag-scene-3d.tsx`, `rag-edge-3d.tsx`, `rag-node-3d.tsx`, `scene-3d-viewport.tsx`, and `tests/*.mjs`.

---

## 1. Reuse & Gap Analysis

### Reused Directly
- `useVisualizationStore` (`visualization-store.ts`): `playback`, `executionSource`, `demoStepIndex`, `events`, `metrics`, `executionId`, `selected`, `setPlayback`, `setExecutionSource`, `setDemoStepIndex`, `syncExecution`.
- Shared 2D↔3D bidirectional lookup maps across all 5 architectures (`NAIVE_*`, `ADVANCED_*`, `getModular2dTo3d*`, `MODULAR_3D_TO_2D_*`, `GRAPH_*`, `AGENTIC_*`) and `resolveSelectedNodeId` / `resolveSelectedEdgeId`.
- Existing 5 demo sequence builders (`NAIVE_RAG_DEMO_STEPS`, `buildAdvancedDemoSteps`, `buildModularDemoSteps`, `buildGraphDemoSteps`, `buildAgenticDemoSteps`).
- Existing `deriveNodeStatuses`, `getActiveNodeIdsForStep`, `prefers-reduced-motion` handling, `<SceneCameraRig />`, `<RagNode3D />`, and `<RagEdge3D />`.

### Gaps Closed by Phase 3D-07
1. **Fragmented Demo vs Real State Machines:** Previously, `demo` mode drove `demoStepIndex` + local `isDemoPlaying` at fixed `2200ms`, while `real` mode had `playback` in Zustand with no timer loop, no speed control, no scrubber, no restart, and no play/pause bar.
2. **No 2D Playback Parity:** `ArchitectureRenderer` previously gated the demo timer on `rendererMode === "3d"` and passed neither active step nodes/edges nor playback controls to `ArchitectureDiagram` (2D SVG).
3. **No Active-Edge Highlighting in `real` Mode:** `RagScene3D` and `ArchitectureDiagram` only highlighted active-step edges in `demo` mode, leaving `real` execution scrubbing with no edge transitions or packet animation.
4. **No Shared Timeline or Event Inspector:** Only Agentic 3D had an interactive trace timeline (`agentic-timeline-panel`). Naive, Advanced, Modular, and Graph had no timeline scrubber or event inspector.

---

## 2. Layered Playback Architecture

| Layer | Module | Responsibility |
|---|---|---|
| **A. Execution Data** | `PlaygroundResponse` / `events: TraceEvent[]` in `useVisualizationStore` | Immutable source record; playback never triggers API calls or mutates results |
| **B. Event Normalization & Adapters** | `simulator-ui/src/app/playground/visualization/playback.ts` (`buildPlaybackTimeline`) | Converts both `demo` steps and `real` `TraceEvent[]` across all 5 strategies into deterministic `NormalizedPlaybackEvent[]` for both `2d` and `3d` |
| **C. Playback Controller** | `visualization-store.ts` + unified interval loop in `architecture-renderer.tsx` | Manages `play`, `pause`, `resume`, `restart`, `prev`, `next`, `seek`, `speed` (`0.5x`, `1x`, `2x`, `4x`), keyboard shortcuts, and `reduced-motion` compliance across 2D & 3D |
| **D. Visualization Adapters** | Per-strategy node/edge resolvers inside `playback.ts` | Maps `demo` 3D IDs → 2D via `*_3D_TO_2D_*` maps, and derives active edges & status snapshots from `TraceEvent` transitions while respecting disabled/inactive branches (`useReranker=false`, inactive Modular bays, untaken Agentic branches) |
| **E. Renderers** | `architecture-diagram.tsx` (2D SVG) & `rag-scene-3d.tsx` (3D R3F) | Consume `activeNodeIds`, `activeEdgeIds`, `completedNodeIds`, `failedNodeIds`, `isPlaying`, `playbackSpeed` identically from `PlaybackTimeline` |
| **F. Shared Controls & Inspector** | `playback-control-bar.tsx` + synchronized `Scene3DViewport` | Single unified transport bar, status badge (`Idle`/`Ready`/`Playing`/`Paused`/`Completed`/`Failed`/`Cancelled`), scrubber, clickable timeline steps, and safe Event Inspector |

---

## 3. Normalized Event Model (`NormalizedPlaybackEvent`)

- **Core Fields:** `eventId`, `executionId`, `sequenceNumber`, `timestamp` (`null` — backend emits no per-step timestamps), `eventType`, `architecture`, `sourceMode`, `status` (`TraceStatus`), `durationMs` (`latency_ms > 0 ? latency_ms : null` in Real mode; `null` in Demo mode).
- **Deterministic Precomputed Visualization State per Index `k`:** `activeNodeIds`, `activeEdgeIds`, `completedNodeIds`, `completedEdgeIds`, `failedNodeIds`, `nodeStatusById`. Seeking forward/backward to any index `k` is $O(1)$ and produces identical state regardless of navigation history.
- **Event Inspector Fields:** `label`, `phase`, `decision`, `iteration`, `inputSummary`, `outputSummary`, `errorSummary`, `metadata`, `rawTraceEvent`. Unavailable fields display as `N/A`, never `0`.
