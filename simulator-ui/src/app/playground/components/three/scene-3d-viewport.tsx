"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Box,
  ChevronLeft,
  ChevronRight,
  Info,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  CameraPreset,
  ExecutionMetricsSnapshot,
  ExecutionSource,
  LaneId,
  PlaybackState,
  VisualizationPlan,
} from "../../visualization/types";
import {
  computeDefaultCameraPreset,
  detectWebGLSupport,
  getCategoryColor,
  getStatusColor,
  LANE_COLORS,
  LANE_LABELS,
  NAIVE_RAG_CAMERA_PRESETS,
  NAIVE_RAG_DEMO_STEPS,
} from "../../visualization/plans";
import { RagScene3D } from "./rag-scene-3d";
import { Scene3DErrorBoundary } from "./scene-3d-error-boundary";

type NaiveCameraPresetKey = keyof typeof NAIVE_RAG_CAMERA_PRESETS;

const LANE_SHORT_LABELS: Record<LaneId, string> = {
  indexing: "Offline Indexing",
  query: "Online Query",
  shared: "Shared Bi-Encoder",
};

const NAIVE_CAMERA_PRESET_ITEMS: {
  key: NaiveCameraPresetKey;
  label: string;
  ariaLabel: string;
}[] = [
  { key: "full", label: "Full", ariaLabel: "Focus full Naive RAG architecture" },
  { key: "indexing", label: "Indexing", ariaLabel: "Focus offline indexing lane" },
  { key: "query", label: "Query", ariaLabel: "Focus online query lane" },
  { key: "embedding", label: "Embedding", ariaLabel: "Focus shared embedding model" },
];

interface Scene3DViewportProps {
  plan: VisualizationPlan;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  hoveredNodeId: string | null;
  activeNodeIds: string[];
  isRunning: boolean;
  executionError?: string | null;
  playback: PlaybackState;
  metrics: ExecutionMetricsSnapshot | null;
  savedCameraPreset?: CameraPreset;
  executionSource?: ExecutionSource;
  hasRealRun?: boolean;
  demoStepIndex?: number;
  isDemoPlaying?: boolean;
  demoActiveNodeIds?: string[];
  demoActiveEdgeIds?: string[];
  onSetExecutionSource?: (source: ExecutionSource) => void;
  onStepDemo?: (delta: number) => void;
  onToggleDemoPlay?: () => void;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onHoverNode: (nodeId: string | null) => void;
  onHoverEnd?: (nodeId: string) => void;
  onDeselect: () => void;
  onCameraChange: (preset: CameraPreset) => void;
  onFallbackTo2D: (reason?: string) => void;
}

export function Scene3DViewport({
  plan,
  selectedNodeId,
  selectedEdgeId,
  hoveredNodeId,
  activeNodeIds,
  isRunning,
  executionError = null,
  playback,
  metrics,
  savedCameraPreset,
  executionSource = "static",
  hasRealRun = false,
  demoStepIndex = -1,
  isDemoPlaying = false,
  demoActiveNodeIds = [],
  demoActiveEdgeIds = [],
  onSetExecutionSource,
  onStepDemo,
  onToggleDemoPlay,
  onSelectNode,
  onSelectEdge,
  onHoverNode,
  onHoverEnd,
  onDeselect,
  onCameraChange,
  onFallbackTo2D,
}: Scene3DViewportProps) {
  const isNaive3d = plan.source === "naive-3d";

  const defaultCameraPreset = useMemo(
    () =>
      isNaive3d
        ? NAIVE_RAG_CAMERA_PRESETS.full
        : computeDefaultCameraPreset(plan.nodes),
    [isNaive3d, plan.nodes]
  );

  const [webglStatus, setWebglStatus] = useState<{
    checked: boolean;
    supported: boolean;
    reason?: string;
  }>({ checked: false, supported: true });
  const [contextError, setContextError] = useState<string | null>(null);
  const [transitionCounter, setTransitionCounter] = useState<number>(0);
  const [activePresetKey, setActivePresetKey] =
    useState<NaiveCameraPresetKey | null>(isNaive3d ? "full" : null);
  const [targetCameraPreset, setTargetCameraPreset] = useState<CameraPreset>(
    () =>
      isNaive3d
        ? NAIVE_RAG_CAMERA_PRESETS.full
        : computeDefaultCameraPreset(plan.nodes)
  );

  useEffect(() => {
    const result = detectWebGLSupport();
    setWebglStatus({
      checked: true,
      supported: result.supported,
      reason: result.reason,
    });
  }, []);

  useEffect(() => {
    setActivePresetKey(isNaive3d ? (savedCameraPreset ? null : "full") : null);
    // Only reset preset pill highlight when switching architecture topology.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.architectureId, isNaive3d]);

  // Capture initial preset cleanly per architecture without re-reading on drag-end.
  const initialCameraPreset = useMemo(
    () =>
      savedCameraPreset ??
      (isNaive3d ? NAIVE_RAG_CAMERA_PRESETS.full : defaultCameraPreset),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan.architectureId]
  );

  const selectedNode = useMemo(
    () =>
      selectedNodeId
        ? plan.nodes.find((n) => n.id === selectedNodeId) ?? null
        : null,
    [plan.nodes, selectedNodeId]
  );

  const selectedEdge = useMemo(
    () =>
      selectedEdgeId
        ? plan.edges.find((e) => e.id === selectedEdgeId) ?? null
        : null,
    [plan.edges, selectedEdgeId]
  );

  const incomingEdges = useMemo(() => {
    if (!selectedNode) return [];
    return plan.edges.filter((e) => e.target === selectedNode.id);
  }, [plan.edges, selectedNode]);

  const outgoingEdges = useMemo(() => {
    if (!selectedNode) return [];
    return plan.edges.filter((e) => e.source === selectedNode.id);
  }, [plan.edges, selectedNode]);

  const demoActiveNodeSet = useMemo(
    () => new Set(demoActiveNodeIds),
    [demoActiveNodeIds]
  );

  const activeDemoStep = useMemo(() => {
    if (executionSource !== "demo" || !isNaive3d) return null;
    const total = NAIVE_RAG_DEMO_STEPS.length;
    const idx = demoStepIndex >= 0 && demoStepIndex < total ? demoStepIndex : 0;
    return { idx, total, step: NAIVE_RAG_DEMO_STEPS[idx] };
  }, [executionSource, isNaive3d, demoStepIndex]);

  const nodeLabelById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const n of plan.nodes) map[n.id] = n.label;
    return map;
  }, [plan.nodes]);

  const handleContextLost = useCallback((reason: string) => {
    setContextError(reason);
  }, []);

  const handleContextRestored = useCallback(() => {
    setContextError(null);
  }, []);

  const handleApplyCameraPreset = (key: NaiveCameraPresetKey) => {
    setActivePresetKey(key);
    setTargetCameraPreset(NAIVE_RAG_CAMERA_PRESETS[key]);
    setTransitionCounter((prev) => prev + 1);
  };

  const handleResetCamera = () => {
    setActivePresetKey(isNaive3d ? "full" : null);
    setTargetCameraPreset(
      isNaive3d ? NAIVE_RAG_CAMERA_PRESETS.full : defaultCameraPreset
    );
    setTransitionCounter((prev) => prev + 1);
  };

  const handleFitScene = () => {
    if (selectedNode) {
      setActivePresetKey(null);
      setTargetCameraPreset(computeDefaultCameraPreset([selectedNode]));
    } else {
      setActivePresetKey(isNaive3d ? "full" : null);
      setTargetCameraPreset(
        isNaive3d ? NAIVE_RAG_CAMERA_PRESETS.full : defaultCameraPreset
      );
    }
    setTransitionCounter((prev) => prev + 1);
  };

  const selectedNodeStatusDisplay = useMemo(() => {
    if (!selectedNode) return null;
    if (isRunning) {
      return {
        label: "running",
        color: "#22d3ee",
        className: "border-cyan-500/40 bg-cyan-500/10 text-cyan-300",
      };
    }
    if (executionSource === "demo") {
      const activeInDemo = demoActiveNodeSet.has(selectedNode.id);
      return {
        label: activeInDemo ? "demo · active" : "demo",
        color: "#f59e0b",
        className: activeInDemo
          ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
          : "border-purple-500/40 bg-purple-500/10 text-purple-300",
      };
    }
    if (executionSource === "real" && selectedNode.status) {
      const statusColor = getStatusColor(selectedNode.status) ?? "#10b981";
      const statusClassName =
        selectedNode.status === "error"
          ? "border-red-500/40 bg-red-500/10 text-red-300"
          : selectedNode.status === "skipped" || selectedNode.status === "fallback"
          ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
          : selectedNode.status === "retried"
          ? "border-blue-500/40 bg-blue-500/10 text-blue-300"
          : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
      return {
        label: selectedNode.status,
        color: statusColor,
        className: statusClassName,
      };
    }
    if (executionSource === "real" && executionError) {
      return {
        label: "not run",
        color: "#94a3b8",
        className: "border-slate-700 bg-slate-900/80 text-slate-400",
      };
    }
    return {
      label: "static",
      color: null,
      className: "border-slate-700 bg-slate-900 text-slate-400",
    };
  }, [selectedNode, isRunning, executionSource, executionError, demoActiveNodeSet]);

  if (webglStatus.checked && !webglStatus.supported) {
    return (
      <div
        role="alert"
        className="flex min-h-[420px] flex-col items-center justify-center gap-3 rounded-lg border border-amber-500/40 bg-slate-950 p-6 text-center text-slate-200"
      >
        <AlertTriangle className="h-8 w-8 text-amber-400" />
        <div className="space-y-1 max-w-md">
          <h3 className="text-sm font-semibold">WebGL Unavailable — 2D Fallback Ready</h3>
          <p className="text-xs text-slate-400">
            {webglStatus.reason ||
              "Your browser or GPU driver does not support WebGL rendering."}
          </p>
        </div>
        <Button size="sm" onClick={() => onFallbackTo2D(webglStatus.reason)}>
          Switch to 2D View
        </Button>
      </div>
    );
  }

  return (
    <Scene3DErrorBoundary
      onFallbackTo2D={(message) =>
        onFallbackTo2D(message || "3D renderer encountered an error.")
      }
    >
      <div className="overflow-hidden rounded-lg border border-slate-800 bg-[#070b14] text-slate-100">
        {/* Top Toolbar */}
        <div className="space-y-2 border-b border-slate-800/80 bg-slate-950/90 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-0.5 font-semibold text-cyan-300">
                <Box className="h-3.5 w-3.5" />
                3D Studio · {plan.metadata.name}
              </span>
              {isNaive3d && (
                <span className="rounded-full border border-purple-500/40 bg-purple-500/10 px-2 py-0.5 text-[10px] font-medium text-purple-300">
                  Two-Lane · 9 Nodes · Shared Embedding
                </span>
              )}
              {executionSource === "static" && (
                <span
                  data-testid="execution-source-badge"
                  className="rounded-full border border-slate-600/70 bg-slate-800/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300"
                >
                  STATIC ARCHITECTURE
                </span>
              )}
              {executionSource === "demo" && isNaive3d && (
                <span
                  data-testid="execution-source-badge"
                  className="rounded-full border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300"
                >
                  DEMO / SIMULATED
                </span>
              )}
              {executionSource === "real" && hasRealRun && (
                isRunning ? (
                  <span
                    data-testid="execution-source-badge"
                    className="rounded-full border border-cyan-500/50 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-cyan-300"
                  >
                    REAL EXECUTION · RUNNING
                  </span>
                ) : executionError ? (
                  <span
                    data-testid="execution-source-badge"
                    className="rounded-full border border-red-500/50 bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-300"
                  >
                    REAL EXECUTION · ERROR
                  </span>
                ) : (
                  <span
                    data-testid="execution-source-badge"
                    className="rounded-full border border-emerald-500/50 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300"
                  >
                    REAL EXECUTION
                  </span>
                )
              )}
              <span className="hidden sm:inline text-[11px] text-slate-400">
                {plan.nodes.length} nodes · {plan.edges.length} connections
              </span>
            </div>

            {/* Execution Source Segmented Control */}
            <div
              role="group"
              aria-label="Execution visualization source"
              className="inline-flex items-center rounded-md border border-slate-700/80 bg-slate-900/90 p-0.5 text-[11px]"
            >
              <button
                type="button"
                disabled={isRunning}
                aria-pressed={executionSource === "static"}
                aria-label="Show static architecture view"
                onClick={() => onSetExecutionSource?.("static")}
                className={`rounded px-2 py-0.5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  executionSource === "static"
                    ? "bg-slate-700 text-white"
                    : isRunning
                    ? "cursor-not-allowed text-slate-600"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Static
              </button>
              {isNaive3d && (
                <button
                  type="button"
                  disabled={isRunning}
                  aria-pressed={executionSource === "demo"}
                  aria-label="Show simulated demo data flow"
                  onClick={() => onSetExecutionSource?.("demo")}
                  className={`rounded px-2 py-0.5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                    executionSource === "demo"
                      ? "bg-gradient-to-r from-violet-600/80 to-amber-500/80 text-white"
                      : isRunning
                      ? "cursor-not-allowed text-slate-600"
                      : "text-slate-400 hover:text-purple-200"
                  }`}
                >
                  Demo
                </button>
              )}
              <button
                type="button"
                disabled={!hasRealRun}
                aria-pressed={executionSource === "real"}
                aria-label="Show real execution trace and metrics"
                title={
                  hasRealRun
                    ? "Display real execution status and metrics"
                    : `Run ${plan.metadata.name} above to enable Real mode`
                }
                onClick={() => onSetExecutionSource?.("real")}
                className={`rounded px-2 py-0.5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  executionSource === "real"
                    ? "bg-emerald-600/85 text-white"
                    : hasRealRun
                    ? "text-slate-300 hover:text-emerald-200"
                    : "cursor-not-allowed text-slate-600"
                }`}
              >
                Real
              </button>
            </div>
          </div>

          {/* Camera Focus Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {isNaive3d && (
                <div
                  role="group"
                  aria-label="Naive RAG camera focus presets"
                  className="inline-flex flex-wrap items-center gap-1 rounded-md border border-slate-800 bg-slate-900/70 p-0.5"
                >
                  {NAIVE_CAMERA_PRESET_ITEMS.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={activePresetKey === item.key}
                      aria-label={item.ariaLabel}
                      onClick={() => handleApplyCameraPreset(item.key)}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                        activePresetKey === item.key
                          ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-inset ring-cyan-500/40"
                          : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleFitScene}
                className="h-7 border-slate-700 bg-slate-900/80 px-2.5 text-[11px] text-slate-200 hover:bg-slate-800 hover:text-white"
                aria-label={
                  selectedNode
                    ? `Focus camera on ${selectedNode.label}`
                    : "Fit scene to viewport"
                }
              >
                <Maximize2 className="mr-1 h-3 w-3" />
                {selectedNode ? "Focus Node" : "Fit Scene"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleResetCamera}
                className="h-7 border-slate-700 bg-slate-900/80 px-2.5 text-[11px] text-slate-200 hover:bg-slate-800 hover:text-white"
                aria-label="Reset 3D camera"
              >
                <RotateCcw className="mr-1 h-3 w-3" />
                Reset Camera
              </Button>
            </div>
          </div>

          {/* Inline Demo Step Strip (only visible when Demo mode is active) */}
          {activeDemoStep && (
            <div
              role="region"
              aria-label="Simulated demo playback controls"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/35 bg-gradient-to-r from-violet-950/60 via-slate-950/90 to-amber-950/40 px-2.5 py-1.5 text-[11px]"
            >
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <div className="inline-flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label="Previous demo step"
                    onClick={() => onStepDemo?.(-1)}
                    className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-200 hover:border-amber-400/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={
                      isDemoPlaying ? "Pause demo playback" : "Play demo playback"
                    }
                    aria-pressed={isDemoPlaying}
                    onClick={() => onToggleDemoPlay?.()}
                    className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-medium text-amber-200 hover:bg-amber-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  >
                    {isDemoPlaying ? (
                      <>
                        <Pause className="h-3 w-3" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" />
                        Play
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label="Next demo step"
                    onClick={() => onStepDemo?.(1)}
                    className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-200 hover:border-amber-400/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <span
                  className="rounded-full border px-1.5 py-0.5 text-[10px] font-medium shrink-0"
                  title={LANE_LABELS[activeDemoStep.step.phase]}
                  style={{
                    borderColor: `${LANE_COLORS[activeDemoStep.step.phase]}66`,
                    backgroundColor: `${LANE_COLORS[activeDemoStep.step.phase]}1f`,
                    color: LANE_COLORS[activeDemoStep.step.phase],
                  }}
                >
                  {LANE_SHORT_LABELS[activeDemoStep.step.phase]}
                </span>
                <span className="font-semibold text-white shrink-0">
                  {activeDemoStep.step.label}
                </span>
                <span className="text-slate-300 truncate">
                  {activeDemoStep.step.summary}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0 text-[10px]">
                <span className="font-mono text-slate-400">
                  {activeDemoStep.idx + 1}/{activeDemoStep.total}
                </span>
                <span className="text-amber-300/90">
                  Simulated animation — no backend call, no real metrics
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Main Interactive Canvas + Inspector */}
        <div className="grid grid-cols-1 lg:grid-cols-4">
          <div
            role="region"
            aria-label={`${plan.metadata.name} 3D architecture visualization`}
            className="relative h-[420px] sm:h-[460px] lg:col-span-3"
          >
            {webglStatus.checked && (
              <Canvas
                shadows
                dpr={[1, 2]}
                camera={{
                  fov: 45,
                  near: 0.1,
                  far: 120,
                  position: initialCameraPreset.position,
                }}
                gl={{ antialias: true, powerPreference: "default" }}
                onPointerMissed={onDeselect}
              >
                <RagScene3D
                  plan={plan}
                  selectedNodeId={selectedNodeId}
                  selectedEdgeId={selectedEdgeId}
                  hoveredNodeId={hoveredNodeId}
                  activeNodeIds={activeNodeIds}
                  isRunning={isRunning}
                  executionSource={executionSource}
                  demoActiveNodeIds={demoActiveNodeIds}
                  demoActiveEdgeIds={demoActiveEdgeIds}
                  initialCameraPreset={initialCameraPreset}
                  targetCameraPreset={targetCameraPreset}
                  transitionCounter={transitionCounter}
                  onSelectNode={onSelectNode}
                  onSelectEdge={onSelectEdge}
                  onHoverNode={onHoverNode}
                  onHoverEnd={onHoverEnd}
                  onDeselect={onDeselect}
                  onCameraChange={onCameraChange}
                  onContextLost={handleContextLost}
                  onContextRestored={handleContextRestored}
                />
              </Canvas>
            )}

            {/* Keep Canvas mounted during transient context loss so webglcontextrestored can recover */}
            {contextError && (
              <div
                role="alert"
                className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-slate-950/92 p-6 text-center text-slate-200 backdrop-blur-sm"
              >
                <AlertTriangle className="h-8 w-8 text-amber-400" />
                <div className="space-y-1 max-w-md">
                  <h3 className="text-sm font-semibold">WebGL Context Lost</h3>
                  <p className="text-xs text-slate-400">{contextError}</p>
                </div>
                <Button size="sm" onClick={() => onFallbackTo2D(contextError)}>
                  Switch to 2D View
                </Button>
              </div>
            )}

            {/* Subtle legend & camera hint */}
            <div className="pointer-events-none absolute bottom-2 left-2 right-2 flex flex-wrap items-center justify-between gap-2 text-[10px]">
              <div className="flex flex-wrap items-center gap-2.5 rounded-md border border-slate-800/80 bg-slate-950/80 px-2.5 py-1 text-slate-300 backdrop-blur-sm">
                <span className="inline-flex items-center gap-1">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: "#6366f1" }}
                  />
                  Indexing Lane
                </span>
                <span className="inline-flex items-center gap-1">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: "#06b6d4" }}
                  />
                  Query Lane
                </span>
                <span className="inline-flex items-center gap-1">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: "#a855f7" }}
                  />
                  Shared Embedding / Bridge
                </span>
                <span className="inline-flex items-center gap-1">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: "#10b981" }}
                  />
                  Output / Real OK
                </span>
              </div>
              <span className="rounded-md border border-slate-800/80 bg-slate-950/80 px-2 py-1 text-slate-400 backdrop-blur-sm">
                Drag: orbit · Scroll: zoom · Right-drag: pan
              </span>
            </div>
          </div>

          {/* Synchronized Component Inspector */}
          <aside
            aria-label="Component Inspector"
            className="flex flex-col justify-between gap-3 border-t border-slate-800/80 bg-slate-950/95 p-3.5 text-xs lg:border-l lg:border-t-0 lg:max-h-[460px] lg:overflow-y-auto"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Component Inspector
                </span>
                {(selectedNode || selectedEdge) && (
                  <button
                    type="button"
                    onClick={onDeselect}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                    aria-label="Clear selection"
                  >
                    <X className="h-3 w-3" />
                    Clear
                  </button>
                )}
              </div>

              {selectedNode ? (
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            selectedNodeStatusDisplay?.color ??
                            (selectedNode.lane
                              ? LANE_COLORS[selectedNode.lane]
                              : getCategoryColor(selectedNode.category)),
                        }}
                      />
                      <h4 className="text-sm font-semibold text-white">
                        {selectedNode.label}
                      </h4>
                    </div>
                    {selectedNode.sublabel && (
                      <p className="mt-0.5 font-mono text-[10px] text-cyan-300">
                        {selectedNode.sublabel}
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                        {selectedNode.category}
                      </span>
                      {selectedNode.lane && (
                        <span
                          title={LANE_LABELS[selectedNode.lane]}
                          className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            borderColor: `${LANE_COLORS[selectedNode.lane]}66`,
                            backgroundColor: `${LANE_COLORS[selectedNode.lane]}1f`,
                            color: LANE_COLORS[selectedNode.lane],
                          }}
                        >
                          {LANE_SHORT_LABELS[selectedNode.lane]}
                        </span>
                      )}
                      {selectedNodeStatusDisplay && (
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${selectedNodeStatusDisplay.className}`}
                        >
                          {selectedNodeStatusDisplay.label}
                        </span>
                      )}
                    </div>
                  </div>

                  {selectedNode.role && (
                    <div className="text-[11px] font-medium text-slate-200">
                      <span className="text-slate-400">Role: </span>
                      {selectedNode.role}
                    </div>
                  )}

                  {selectedNode.description && (
                    <p className="leading-relaxed text-slate-300">
                      {selectedNode.description}
                    </p>
                  )}

                  {selectedNode.responsibilities &&
                    selectedNode.responsibilities.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Responsibilities
                        </p>
                        <ul className="space-y-1 pl-3.5 text-[11px] leading-snug text-slate-300 list-disc">
                          {selectedNode.responsibilities.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                  {selectedNode.configSummary &&
                    Object.keys(selectedNode.configSummary).length > 0 && (
                      <div className="space-y-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Configuration
                        </p>
                        <div className="overflow-hidden rounded border border-slate-800 bg-slate-900/60">
                          <table className="w-full text-[10px]">
                            <tbody className="divide-y divide-slate-800/80">
                              {Object.entries(selectedNode.configSummary).map(
                                ([key, value]) => (
                                  <tr key={key}>
                                    <td className="px-2 py-1 text-slate-400 align-top">
                                      {key}
                                    </td>
                                    <td className="px-2 py-1 font-mono text-slate-200 text-right break-words">
                                      {value}
                                    </td>
                                  </tr>
                                )
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                  <div className="space-y-2">
                    <div className="space-y-1">
                      <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        <ArrowDownLeft className="h-3 w-3 text-indigo-400" />
                        Incoming Connections ({incomingEdges.length})
                      </p>
                      {incomingEdges.length > 0 ? (
                        <div className="space-y-1">
                          {incomingEdges.map((edge) => (
                            <button
                              key={edge.id}
                              type="button"
                              onClick={() => onSelectEdge(edge.id)}
                              className="w-full rounded border border-slate-800 bg-slate-900/70 px-2 py-1 text-left text-[10px] text-slate-300 hover:border-cyan-500/60 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                            >
                              <div className="font-medium">
                                {nodeLabelById[edge.source] ?? edge.source} →{" "}
                                {nodeLabelById[edge.target] ?? edge.target}
                              </div>
                              {(edge.label || edge.packetLabel) && (
                                <div className="font-mono text-[9px] text-slate-400">
                                  {edge.label ?? ""}
                                  {edge.label && edge.packetLabel ? " · " : ""}
                                  {edge.packetLabel ? `packet: ${edge.packetLabel}` : ""}
                                </div>
                              )}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[10px] text-slate-400">None (entry node)</p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        <ArrowUpRight className="h-3 w-3 text-cyan-400" />
                        Outgoing Connections ({outgoingEdges.length})
                      </p>
                      {outgoingEdges.length > 0 ? (
                        <div className="space-y-1">
                          {outgoingEdges.map((edge) => (
                            <button
                              key={edge.id}
                              type="button"
                              onClick={() => onSelectEdge(edge.id)}
                              className="w-full rounded border border-slate-800 bg-slate-900/70 px-2 py-1 text-left text-[10px] text-slate-300 hover:border-cyan-500/60 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                            >
                              <div className="font-medium">
                                {nodeLabelById[edge.source] ?? edge.source} →{" "}
                                {nodeLabelById[edge.target] ?? edge.target}
                              </div>
                              {(edge.label || edge.packetLabel) && (
                                <div className="font-mono text-[9px] text-slate-400">
                                  {edge.label ?? ""}
                                  {edge.label && edge.packetLabel ? " · " : ""}
                                  {edge.packetLabel ? `packet: ${edge.packetLabel}` : ""}
                                </div>
                              )}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[10px] text-slate-400">None (output node)</p>
                      )}
                    </div>
                  </div>
                </div>
              ) : selectedEdge ? (
                <div className="space-y-2.5">
                  <div className="text-sm font-semibold text-cyan-200">
                    Connection Selected
                  </div>
                  <div className="rounded border border-slate-800 bg-slate-900/70 p-2 font-mono text-[10px] text-slate-200">
                    {nodeLabelById[selectedEdge.source] ?? selectedEdge.source} →{" "}
                    {nodeLabelById[selectedEdge.target] ?? selectedEdge.target}
                  </div>
                  {selectedEdge.lane && (
                    <span
                      title={LANE_LABELS[selectedEdge.lane]}
                      className="inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium"
                      style={{
                        borderColor: `${LANE_COLORS[selectedEdge.lane]}66`,
                        backgroundColor: `${LANE_COLORS[selectedEdge.lane]}1f`,
                        color: LANE_COLORS[selectedEdge.lane],
                      }}
                    >
                      {LANE_SHORT_LABELS[selectedEdge.lane]}
                    </span>
                  )}
                  <div className="overflow-hidden rounded border border-slate-800 bg-slate-900/60">
                    <table className="w-full text-[10px]">
                      <tbody className="divide-y divide-slate-800/80">
                        {selectedEdge.semanticRole && (
                          <tr>
                            <td className="px-2 py-1 text-slate-400">Role</td>
                            <td className="px-2 py-1 font-mono text-slate-200 text-right">
                              {selectedEdge.semanticRole}
                            </td>
                          </tr>
                        )}
                        {selectedEdge.label && (
                          <tr>
                            <td className="px-2 py-1 text-slate-400">Label</td>
                            <td className="px-2 py-1 text-slate-200 text-right">
                              {selectedEdge.label}
                            </td>
                          </tr>
                        )}
                        {selectedEdge.packetLabel && (
                          <tr>
                            <td className="px-2 py-1 text-slate-400">Packet</td>
                            <td className="px-2 py-1 font-mono text-cyan-300 text-right">
                              {selectedEdge.packetLabel}
                            </td>
                          </tr>
                        )}
                        <tr>
                          <td className="px-2 py-1 text-slate-400">Kind</td>
                          <td className="px-2 py-1 font-mono uppercase text-slate-300 text-right">
                            {selectedEdge.kind ?? "primary"}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : isNaive3d ? (
                <div className="rounded-md border border-slate-800 bg-slate-900/50 p-3 text-slate-300 space-y-2">
                  <div className="flex items-center gap-1.5 font-medium text-white">
                    <Info className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                    Two-Lane Naive RAG
                  </div>
                  <p className="leading-relaxed text-[11px] text-slate-400">
                    The <span style={{ color: LANE_COLORS.indexing }}>Offline Indexing</span> lane chunks and stores documents while the{" "}
                    <span style={{ color: LANE_COLORS.query }}>Online Query</span> lane handles user questions. Both converge on{" "}
                    <span style={{ color: LANE_COLORS.shared }}>one shared Embedding Model</span>{" "}
                    so vectors live in the same 384-d space.
                  </p>
                  <p className="leading-relaxed text-[11px] text-slate-400">
                    Click any node or edge to inspect responsibilities and config, use the camera presets above to focus a lane, or switch to <span className="text-amber-300">Demo</span> to step through the flow.
                  </p>
                </div>
              ) : (
                <div className="rounded-md border border-slate-800 bg-slate-900/50 p-3 text-slate-400 space-y-1.5">
                  <div className="flex items-center gap-1.5 font-medium text-slate-300">
                    <Info className="h-3.5 w-3.5 text-cyan-400" />
                    Inspect a component
                  </div>
                  <p className="leading-relaxed">
                    Click any 3D node or edge to inspect details and highlight connected data flow. Selection stays synchronized when toggling between 2D and 3D.
                  </p>
                </div>
              )}
            </div>

            {/* Real Execution Metrics Snapshot (never mocked) */}
            <div className="space-y-2 border-t border-slate-800/80 pt-3">
              <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wide text-slate-400">
                <span>
                  {executionSource === "demo" && metrics !== null
                    ? "Previous Real Run Metrics (not from Demo)"
                    : "Execution State"}
                </span>
                <span
                  data-testid="inspector-execution-state"
                  className={`font-mono shrink-0 ${
                    executionError && !isRunning && executionSource === "real"
                      ? "text-red-300"
                      : "text-cyan-300"
                  }`}
                >
                  {executionSource === "demo"
                    ? "demo"
                    : isRunning
                    ? "running"
                    : executionError && executionSource === "real"
                    ? "error"
                    : playback.status}
                </span>
              </div>
              {executionError && executionSource === "real" && !isRunning && (
                <div
                  role="alert"
                  className="rounded border border-red-500/40 bg-red-500/10 px-2 py-1.5 text-[10px] leading-snug text-red-200 break-words"
                >
                  {executionError}
                </div>
              )}
              {metrics ? (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                    <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                      <div className="text-slate-400">Total</div>
                      <div className="font-mono font-semibold text-white">
                        {metrics.totalLatencyMs.toFixed(1)} ms
                      </div>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                      <div className="text-slate-400">Retrieval</div>
                      <div className="font-mono font-semibold text-white">
                        {metrics.retrievalLatencyMs.toFixed(1)} ms
                      </div>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                      <div className="text-slate-400">Chunks</div>
                      <div className="font-mono font-semibold text-white">
                        {metrics.chunksCount}
                      </div>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                      <div className="text-slate-400">Context</div>
                      <div
                        className="font-mono font-semibold text-white"
                        title={`${metrics.contextChars} chars`}
                      >
                        {metrics.contextTokensApprox} tok
                      </div>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                      <div className="text-slate-400">LLM Calls</div>
                      <div className="font-mono font-semibold text-white">
                        {metrics.llmCalls}
                      </div>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                      <div className="text-slate-400">Tokens</div>
                      <div
                        className="font-mono font-semibold text-white"
                        title={
                          metrics.inputTokens != null || metrics.outputTokens != null
                            ? `in: ${metrics.inputTokens ?? "?"} / out: ${metrics.outputTokens ?? "?"}`
                            : "Token usage not reported by provider"
                        }
                      >
                        {metrics.totalTokens ?? "—"}
                      </div>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                      <div className="text-slate-400">R@{metrics.k}</div>
                      <div className="font-mono font-semibold text-white">
                        {metrics.metricsAvailable && metrics.recallAtK !== null
                          ? metrics.recallAtK.toFixed(3)
                          : "—"}
                      </div>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                      <div className="text-slate-400">MRR / nDCG</div>
                      <div className="font-mono font-semibold text-white">
                        {metrics.metricsAvailable
                          ? `${metrics.mrr?.toFixed(2) ?? "—"} / ${metrics.ndcgAtK?.toFixed(2) ?? "—"}`
                          : "—"}
                      </div>
                    </div>
                  </div>
                  {(metrics.providerUsed || metrics.modelUsed) && (
                    <div className="truncate font-mono text-[9.5px] text-slate-400" title={`${metrics.providerUsed ?? ""}/${metrics.modelUsed ?? ""}`}>
                      {metrics.providerUsed}/{metrics.modelUsed}
                      {metrics.retrieverMode ? ` · ${metrics.retrieverMode}` : ""}
                    </div>
                  )}
                  {!metrics.metricsAvailable && metrics.metricsReason && (
                    <p className="text-[9.5px] leading-snug text-amber-300/80">
                      IR metrics unavailable: {metrics.metricsReason}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400 leading-snug">
                  {isRunning
                    ? `Executing ${plan.metadata.name} via POST /api/playground/run...`
                    : `No real run yet — metrics appear only after executing ${plan.metadata.name} above.`}
                </p>
              )}
              {plan.metadata.sampleNote && (
                <p className="text-[10px] leading-snug text-slate-400">
                  {plan.metadata.sampleNote}
                </p>
              )}
            </div>
          </aside>
        </div>
      </div>
    </Scene3DErrorBoundary>
  );
}
