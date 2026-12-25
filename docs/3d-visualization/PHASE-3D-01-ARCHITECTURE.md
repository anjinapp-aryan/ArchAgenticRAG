# Phase 3D-01 — Architecture Specification

## Overview

Phase 3D-01 introduces a reusable interactive **3D visualization foundation** and the **mandatory 2D ↔ 3D toggle** inside the existing Five RAG Architectures Playground (`/playground`) without replacing the existing 2D renderer, duplicating the execution engine, or altering any RAG/evaluation code.

> **Product Principle:** One architecture model. One execution engine. Two synchronized visualization experiences — 2D and 3D.

---

## 1. Repository Audit Findings (Verified Against Actual Codebase)

Several prompt assumptions differed from the actual repository state:

| Prompt Reference | Actual Repository Reality | Decision |
|---|---|---|
| React Flow (`@xyflow/react`) as existing 2D renderer | **Not installed.** Existing 2D renderer is zero-dependency interactive SVG in [architecture-diagram.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/architecture-diagram.tsx) and [graph-visualizer.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/graph-visualizer.tsx) (documented in `docs/RAG-PLAYGROUND.md:164`). | **Preserve** existing SVG renderer as 2D View; do not install React Flow unnecessarily. |
| Existing `VisualizationPlan` type | **Did not exist** in TypeScript or Python. | **Introduce** minimal shared contract in `simulator-ui/src/app/playground/visualization/`. |
| State management (Zustand if needed) | **`zustand@^5.0.1` (`5.1.0`) is already installed** and used in `simulator-ui/src/app/stores/experiment/`. | **Reuse** existing Zustand via `simulator-ui/src/app/stores/playground/visualization-store.ts`. |
| Streaming / playback execution engine | **Synchronous JSON API only** (`POST /api/playground/run` returns `PlaygroundResponse` with `trace: TraceEvent[]` and optional `graph: GraphPayload`). No SSE/WebSocket endpoints exist. | **Do not** invent a second simulation engine or add backend endpoints. Reuse `TraceEvent` directly as `ExecutionEvent` and sync from `PlaygroundWorkspace`. |
| Frontend test runner | Node 24 built-in `node:test` (`simulator-ui/tests/playground-helpers.test.mjs`). No Jest/Vitest/Playwright/RTL installed. | **Extend** existing `node:test` suite with `visualization-foundation.test.mjs`; record missing browser/DOM harness as a known limitation. |
| Frontend stack | Next.js `14.2.16`, React `18.3.1`, TypeScript `5.9.3`, Tailwind CSS `3.4.19`, shadcn/ui (New York), `lucide-react`, `sonner`. | Pin R3F v8 / Drei v9 / Three.js `0.170.0` (MIT, React 18 compatible). |

---

## 2. Shared Visualization Architecture

```text
                    PlaygroundWorkspace (single execution owner)
                                       │
                        POST /api/playground/run (existing)
                                       │
                        useVisualizationStore (Zustand)
                 ┌─────────────────────┴─────────────────────┐
                 │  rendererMode ("2d" default | "3d")       │
                 │  architectureId, executionId, isRunning   │
                 │  events (TraceEvent[]), playback          │
                 │  selected (node | edge), hoveredNodeId    │
                 │  metrics (real ExecutionMetricsSnapshot)  │
                 │  webglError, cameraStates (decoupled)     │
                 └─────────────────────┬─────────────────────┘
                                       │
                      buildVisualizationPlan() (pure TS)
                 ┌─────────────────────┴─────────────────────┐
                 │         ArchitectureRenderer              │
                 │  [ 2D View ]   [ 3D View ]  (toggle)      │
                 └──────────┬────────────────────┬───────────┘
                            │                    │
                   (default, eager)    (lazy dynamic, ssr: false)
                            │                    │
                   ArchitectureDiagram   Scene3DErrorBoundary
                     (existing SVG)          └─ Scene3DViewport
                                                 └─ RagScene3D
                                                     ├─ RagNode3D (reusable)
                                                     ├─ RagEdge3D (reusable)
                                                     └─ SceneCameraRig
```

### Key Contracts

Defined in [types.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/types.ts):

- `RendererMode`: `"2d" | "3d"` (defaults to `"2d"`).
- `ArchitectureNode`: `id`, `label`, `sublabel?`, `category`, `description?`, `position2d`, `position3d`, `matchSteps`, `status?`, `mappedNodeId?`, `metadata?`.
- `ArchitectureEdge`: `id`, `source`, `target`, `label?`, `dashed?`, `curveY?`, `directional`, `kind?`, `active?`, `highlighted?`.
- `ArchitectureMetadata`: strategy identity, steps, existing repo modules, and optional `isSample3dTopology`/`sampleNote`.
- `ExecutionEvent`: direct type alias for existing `TraceEvent` (no duplication).
- `SelectedComponent`: `{ type: "node" | "edge"; id: string }`.
- `PlaybackState`: `status` (`idle | playing | paused | completed`), `stepIndex`, `totalSteps`, `speed`.
- `ExecutionMetricsSnapshot`: strictly derived from real `PlaygroundResponse` (never fabricated).
- `CameraPreset`: `{ position: Vec3; target: Vec3 }`, stored per architecture under decoupled `cameraStates`.
- `VisualizationPlan`: single topology consumed by both renderers.

### Single Source of Truth

[plans.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/plans.ts) owns:
- `ARCHITECTURE_LAYOUTS_2D`: canonical coordinates for all 5 architectures (`naive`, `advanced`, `modular`, `graph`, `agentic`), matching the pre-existing SVG diagrams pixel-for-pixel.
- `NAIVE_SAMPLE_3D_NODES` / `NAIVE_SAMPLE_3D_EDGES`: the Phase G 7-stage sample topology (`Documents → Chunking → Embedding → Vector Database → Retriever → LLM → Answer`).
- Bidirectional selection bridges: `NAIVE_2D_TO_3D_NODE_MAP` / `NAIVE_3D_TO_2D_NODE_MAP` and `NAIVE_2D_TO_3D_EDGE_MAP` / `NAIVE_3D_TO_2D_EDGE_MAP`, resolved by `resolveSelectedNodeId()` and `resolveSelectedEdgeId()`.
- Shared helpers: `deriveNodeStatuses()`, `getActiveNodeIdsForStep()`, `getConnectedEdgeIds()`, `getNeighborNodeIds()`, `computeBounds3d()`, `computeDefaultCameraPreset()`, `toMetricsSnapshot()`, `buildExecutionId()`, `detectWebGLSupport()`, `disposeObject3DResources()`.

---

## 3. Mandatory 2D ↔ 3D Toggle Design

Implemented in [architecture-renderer.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/architecture-renderer.tsx) directly inside the Single Mode architecture card in `PlaygroundWorkspace`:

- **Default:** `2D View` (`rendererMode: "2d"`).
- **Zero reload / zero rerun:** switching only changes `rendererMode` in Zustand; `PlaygroundWorkspace` never re-fetches or resets execution state.
- **Single mounted canvas:** renders either `<ArchitectureDiagram />` OR `<Scene3DViewport />`, never both.
- **Lazy 3D loading:** `next/dynamic(..., { ssr: false })` keeps Three.js, R3F, and Drei completely out of the initial `/playground` bundle.
- **Safe fallback:** outer `<Scene3DErrorBoundary>` catches lazy chunk load failures and runtime errors; WebGL probe failures or context loss offer one-click fallback to 2D with a dismissible notice banner (`webglError` persists when falling back to 2D and clears on retry or dismiss).
- **Synchronized selection:** selecting a node or edge in 2D highlights and selects the corresponding component in 3D, and vice versa.

---

## 4. 3D Rendering Foundation & Lifecycle

Located in `simulator-ui/src/app/playground/components/three/`:

- **Scene (`rag-scene-3d.tsx`):** Dark studio background (`#070b14`), subtle fog, studio lighting (ambient, hemisphere, directional with expanded `[-14..14, -8..8]` shadow frustum, cyan & purple accent point lights), reference `gridHelper`, click-to-deselect floor, `webglcontextlost`/`webglcontextrestored` listeners with cleanup on unmount.
- **Camera (`scene-camera-rig.tsx`):** Perspective camera + Drei `<OrbitControls>` (rotate, zoom, pan, damping, min/max distance, polar clamp), keyed by `architectureId`. Persists pose on interaction `onEnd` and transition completion into decoupled `cameraStates[architectureId]`. Distinct **Focus Node / Fit Scene** and **Reset Camera** transitions cancel immediately on user drag.
- **Reusable Node (`rag-node-3d.tsx`):** Single component handling all categories (`storage` stacked discs, `ai` core + rotating octahedron, `control` rotated hub, default beveled block), hover/selection floor ring, status-driven emissive accent (`isRunning` overrides stale status badges), reduced-motion check, clamped `delta`, offline-safe `<Html>` buttons (no CDN fonts).
- **Reusable Edge (`rag-edge-3d.tsx`):** Smooth `QuadraticBezierCurve3` with declarative StrictMode-safe `<tubeGeometry>`, directional cone arrowhead, animated pulse sphere using a pre-allocated `Vector3` (zero per-frame heap allocations), reduced-motion support, clamped `delta`, clickable/keyboard-accessible `<Html>` label button with `aria-pressed` and focus ring.
- **Viewport (`scene-3d-viewport.tsx`):** Cached non-leaking WebGL probe (`WEBGL_lose_context` released in `finally`), accessible `role="region"` wrapper around `<Canvas>`, transient context-loss overlay keeping `<Canvas>` mounted for automatic recovery, synchronized Component Inspector sidebar displaying real execution metrics (never mocked).
- **Error Boundary (`scene-3d-error-boundary.tsx`):** Preserves `"Retry 3D"` recovery button and forwards real error messages when falling back to 2D.

---

## 5. Extension Points for Future Phases

- **Phases 3D-02 to 3D-06:** Add dedicated 3D layout builders per strategy in `visualization/plans.ts` (or sibling layout modules) while keeping the same `VisualizationPlan`, `RagNode3D`, `RagEdge3D`, `SceneCameraRig`, and `ArchitectureRenderer` toggle.
- **Phase 3D-07 (Playback):** Wire `useVisualizationStore.playback` (`playing | paused | completed`, `stepIndex`, `speed`) to step controls; both 2D (`providedPlan` status fidelity already fixed) and 3D renderers already respect `activeStepIndex`.
- **Phase 3D-08 (Inspector & Comparison):** Expand the Component Inspector drawer and reuse `VisualizationPlan` for side-by-side 3D comparison if approved.
- **Phase 3D-09 (Live Streaming):** Feed streaming backend events (e.g., SSE) into `useVisualizationStore.syncExecution` / `events` without changing either renderer.
- **Phase 3D-10 (QA & Perf):** Add Playwright/RTL browser tests, fine-tune 3D spatial layouts for `advanced` and `agentic` previews to eliminate label proximity, and evaluate instancing / `frameloop="demand"` if large graphs are introduced.
