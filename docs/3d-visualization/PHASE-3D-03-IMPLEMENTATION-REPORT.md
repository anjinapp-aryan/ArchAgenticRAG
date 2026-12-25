# Phase 3D-03 — Implementation Report

**Branch / Baseline HEAD:** `feat/rag-simulator` @ `9a478760245187885b6a34cc56478e38562ebc8b`  
**Agent Delegation:** Lead Architect + Agent A (backend audit), Agent B (3D scene & geometries), Agent C (inspector, metrics & interaction), Agent D (unit tests), Agent E (independent read-only QA).

---

## 1. Files Created (3)

| File | Purpose |
|---|---|
| [advanced-rag-3d.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/advanced-rag-3d.ts) | 11-node / 12-edge Advanced RAG 3D topology builder (dynamic `candidateK`, `denseWeight`, `useReranker`, `contextMode`, `topK`), bidirectional 2D↔3D node/edge maps, 7 camera presets, and 9-step simulated demo generator (`buildAdvancedDemoSteps`). |
| [advanced-rag-lane-guides.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/advanced-rag-lane-guides.tsx) | Non-blocking (`NOOP_RAYCAST`) floor guides for Lane A (Keyword BM25), Lane B (Semantic Dense), Hybrid/RRF Convergence Zone, and dashed Optional Rerank Bay (`EXP` / `OFF`). |
| [advanced-rag-3d.test.mjs](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/tests/advanced-rag-3d.test.mjs) | 8 deterministic `node:test` suites covering DAG integrity, parallel lanes, reranker reactivity, 2D↔3D mapping, camera/demo IDs, execution-source integrity, honest metrics snapshot, Zustand continuity, and Naive RAG regression. |

## 2. Files Modified (10)

| File | Changes Made |
|---|---|
| [types.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/types.ts) | Extended `LaneId` (`keyword`, `semantic`, `optional`), `EdgeSemanticRole`, added `AdvancedPlanConfig`, `RankComparisonPreviewRow`, extended `ExecutionMetricsSnapshot` with optional Advanced fields (null = unavailable), added `"advanced-3d"` to `VisualizationPlan.source`. |
| [naive-rag-3d.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/naive-rag-3d.ts) | Added `keyword`, `semantic`, `optional` entries to `LANE_COLORS`/`LANE_LABELS` to satisfy `Record<LaneId, string>`. No Naive topology changes. |
| [plans.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/plans.ts) | Re-exported `advanced-rag-3d.ts`, wired `strategy === "advanced" && rendererMode === "3d"` in `buildVisualizationPlan`, added Advanced bidirectional resolution in `resolveSelectedNodeId`/`resolveSelectedEdgeId`, extended `toMetricsSnapshot` with null-safe Advanced & rank-comparison fields (keeping `keywordCandidatesCount`, `semanticCandidatesCount`, `rerankerLatencyMs` explicitly `null`). |
| [visualization-store.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/stores/playground/visualization-store.ts) | Enabled `demo` mode for both `naive` and `advanced`, cleaned up `setArchitectureId` to always exit `demo` cleanly on strategy switch, and extended `sameMetrics` comparison across Advanced & rank-diff fields. |
| [rag-node-3d.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/rag-node-3d.tsx) | Added distinct geometries for `query_transform` (`PASS-THRU` translucent frame, suppresses `RUN`/`OK`), `bm25_retrieval` (amber 8-pillar bar chart), `query_embedding` (single-purpose sky bi-encoder), `vector_retrieval` (sky optical cylinder), `hybrid_retrieval` (amber+sky dual-intake violet chamber), `rrf_fusion` (3-tier tapered violet funnel + crown), and `reranker` (crossed-bar gate toggling pink `EXP` vs muted slate `OFF`). Added alternating `<Html>` `labelY` staggering for Advanced spine nodes only (Naive RAG untouched). |
| [rag-edge-3d.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/rag-edge-3d.tsx) | Extended lane colors, added clean curves and 3D dashed segments for `bypass-rerank`, disabled `rerank`/`augment`, `keyword-search`, `semantic-search`, `passthrough`, `fuse`; added `hideUnfocusedLabel` (for Advanced overview decluttering while keeping active bypass label eligible); hid packets on inactive bypass/disabled edges. |
| [rag-scene-3d.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/rag-scene-3d.tsx) | Conditionally mounts `AdvancedRagLaneGuides` and subtle amber keyword-lane accent light when `plan.source === "advanced-3d"`, passing `hideUnfocusedLabel={plan.source === "advanced-3d"}`. |
| [scene-3d-viewport.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/three/scene-3d-viewport.tsx) | Added 7 Advanced camera presets, clickable toolbar reranker toggle pill (`Rerank: ON (exp.)` / `Rerank: OFF (bypass)`), `Demo` control + dynamic step bar, Advanced legend, `pass-through` Inspector badge, inline `Enable/Disable Reranker` button + Exp 03 warning, `"Hybrid / Rerank Metrics"` grid with `backend`/`unavailable` provenance (`metrics.* ?? "N/A"`), and compact `"Rank Changes (Orig → New)"` preview table. |
| [architecture-renderer.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/architecture-renderer.tsx) | Added optional `advancedConfig` and `onToggleAdvancedReranker` props, generalized demo stepping across `naive` and `advanced` respecting `prefers-reduced-motion`, forwarded props to `Scene3DViewport`. |
| [playground-workspace.tsx](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/components/playground-workspace.tsx) | Minimal additive wiring passing `advancedConfig` and `onToggleAdvancedReranker={setAdvUseReranker}` into `<ArchitectureRenderer />`. |

**Python backend (`src/`), frozen artifacts (`eval/`, `data/`), `package.json`, and `package-lock.json`:** **0 modifications.**

---

## 3. Remediation Applied After Visual & Independent QA Review

1. **Overview `<Html>` label collision fix:** Elevated `full` camera to `[1.55, 13.8, 17.8]` (3/4 view), widened lanes to `z = ±3.4`, shortened verbose node sublabels, hid unfocused edge labels on `advanced-3d`, and staggered spine `labelY` heights (alternating above/below). All 11 node labels are now cleanly readable in `02-advanced-3d-full.png`.
2. **Legacy test fixture null safety:** Made `toMetricsSnapshot` check `Array.isArray(response.trace)` and `Array.isArray(response.citations)` so older test fixtures omitting `citations` pass cleanly.
3. **Agent E minor findings resolved:**
   - Pushed `LANE A · KEYWORD RETRIEVAL (BM25)` and `HYBRID · RRF CONVERGENCE ZONE` floor labels further outward in `z`.
   - Removed raw Markdown backticks from Inspector descriptions/responsibilities in `advanced-rag-3d.ts`.
   - Aligned demo step numbering (`1..9`) to match the `X/9` progress counter (`6. RRF Fusion` = `6/9`).
   - Cleaned dead `keepDemo` condition in `visualization-store.ts` and expanded `sameMetrics` to cover `unchanged`, `dropped`, `added`, `keywordCandidatesCount`, `semanticCandidatesCount`, and `rerankerLatencyMs`.
   - Qualified Exp 03 `1,197 ms` metric as `retrieval p50 1,197 ms` and updated stale `z = ±2.85` comments to `z = ±3.4`.
   - Bound unavailable metric tiles in `scene-3d-viewport.tsx` to `metrics.* ?? "N/A"` rather than hardcoded `"N/A"`.
   - Allowed `isActiveBypass` edge labels to bypass `hideUnfocusedLabel`.

---

## 4. Performance Observations

- `/playground` production bundle: **`45.2 kB`** page chunk, **`226 kB`** First Load JS (up only `+7.2 kB` from Phase 3D-02A's `219 kB`).
- Zero per-frame allocations in `RagNode3D`, `RagEdge3D` (reuses pre-allocated `tempPointRef`), and `SceneCameraRig`.
- All decorative floor guide meshes use `raycast={NOOP_RAYCAST}` and `depthWrite={false}`.
- Lazy loading via `next/dynamic(..., { ssr: false })` and `prefers-reduced-motion` guards preserved.
