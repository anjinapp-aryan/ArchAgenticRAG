"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import {
  AlertTriangle,
  Box,
  Info,
  Maximize2,
  RotateCcw,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  CameraPreset,
  ExecutionMetricsSnapshot,
  PlaybackState,
  VisualizationPlan,
} from "../../visualization/types";
import {
  computeDefaultCameraPreset,
  detectWebGLSupport,
  getCategoryColor,
  getStatusColor,
} from "../../visualization/plans";
import { RagScene3D } from "./rag-scene-3d";
import { Scene3DErrorBoundary } from "./scene-3d-error-boundary";

interface Scene3DViewportProps {
  plan: VisualizationPlan;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  hoveredNodeId: string | null;
  activeNodeIds: string[];
  isRunning: boolean;
  playback: PlaybackState;
  metrics: ExecutionMetricsSnapshot | null;
  savedCameraPreset?: CameraPreset;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onHoverNode: (nodeId: string | null) => void;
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
  playback,
  metrics,
  savedCameraPreset,
  onSelectNode,
  onSelectEdge,
  onHoverNode,
  onDeselect,
  onCameraChange,
  onFallbackTo2D,
}: Scene3DViewportProps) {
  const [webglStatus, setWebglStatus] = useState<{
    checked: boolean;
    supported: boolean;
    reason?: string;
  }>({ checked: false, supported: true });
  const [contextError, setContextError] = useState<string | null>(null);
  const [transitionCounter, setTransitionCounter] = useState<number>(0);
  const [targetCameraPreset, setTargetCameraPreset] = useState<CameraPreset>(() =>
    computeDefaultCameraPreset(plan.nodes)
  );

  useEffect(() => {
    const result = detectWebGLSupport();
    setWebglStatus({
      checked: true,
      supported: result.supported,
      reason: result.reason,
    });
  }, []);

  const defaultCameraPreset = useMemo(
    () => computeDefaultCameraPreset(plan.nodes),
    [plan.nodes]
  );

  // Capture initial preset cleanly per architecture without re-reading on drag-end.
  const initialCameraPreset = useMemo(
    () => savedCameraPreset ?? defaultCameraPreset,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan.architectureId]
  );

  const selectedNode = useMemo(
    () => (selectedNodeId ? plan.nodes.find((n) => n.id === selectedNodeId) ?? null : null),
    [plan.nodes, selectedNodeId]
  );

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? plan.edges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [plan.edges, selectedEdgeId]
  );

  const relatedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return plan.edges.filter(
      (e) => e.source === selectedNode.id || e.target === selectedNode.id
    );
  }, [plan.edges, selectedNode]);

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

  const handleResetCamera = () => {
    setTargetCameraPreset(defaultCameraPreset);
    setTransitionCounter((prev) => prev + 1);
  };

  const handleFitScene = () => {
    const focusNodes = selectedNode ? [selectedNode] : plan.nodes;
    setTargetCameraPreset(computeDefaultCameraPreset(focusNodes));
    setTransitionCounter((prev) => prev + 1);
  };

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
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/90 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-0.5 font-semibold text-cyan-300">
              <Box className="h-3.5 w-3.5" />
              3D Studio · {plan.metadata.name}
            </span>
            {plan.source === "sample-3d-naive" && (
              <span className="rounded-full border border-purple-500/40 bg-purple-500/10 px-2 py-0.5 text-[10px] font-medium text-purple-300">
                Sample 7-stage topology
              </span>
            )}
            <span className="hidden sm:inline text-[11px] text-slate-400">
              {plan.nodes.length} nodes · {plan.edges.length} connections
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleFitScene}
              className="h-7 border-slate-700 bg-slate-900/80 px-2.5 text-[11px] text-slate-200 hover:bg-slate-800 hover:text-white"
              aria-label={selectedNode ? `Focus camera on ${selectedNode.label}` : "Fit scene to viewport"}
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
                  initialCameraPreset={initialCameraPreset}
                  targetCameraPreset={targetCameraPreset}
                  transitionCounter={transitionCounter}
                  onSelectNode={onSelectNode}
                  onSelectEdge={onSelectEdge}
                  onHoverNode={onHoverNode}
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
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-slate-800/80 bg-slate-950/80 px-2.5 py-1 text-slate-300 backdrop-blur-sm">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-cyan-400" />
                  Flow / Retrieval
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-purple-400" />
                  Embedding / AI
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  Completed / Output
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-amber-400" />
                  Control / Warning
                </span>
              </div>
              <span className="rounded-md border border-slate-800/80 bg-slate-950/80 px-2 py-1 text-slate-400 backdrop-blur-sm">
                Drag: orbit · Scroll: zoom · Right-drag: pan
              </span>
            </div>
          </div>

          {/* Synchronized Component Inspector */}
          <aside className="flex flex-col justify-between gap-3 border-t border-slate-800/80 bg-slate-950/95 p-3.5 text-xs lg:border-l lg:border-t-0">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Component Inspector
                </span>
                {(selectedNode || selectedEdge) && (
                  <button
                    type="button"
                    onClick={onDeselect}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                    aria-label="Clear selection"
                  >
                    <X className="h-3 w-3" />
                    Clear
                  </button>
                )}
              </div>

              {selectedNode ? (
                <div className="space-y-2.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: isRunning
                            ? "#22d3ee"
                            : getStatusColor(selectedNode.status) ??
                              getCategoryColor(selectedNode.category),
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
                      <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                        {isRunning ? "running" : selectedNode.status ?? "idle"}
                      </span>
                    </div>
                  </div>
                  {selectedNode.description && (
                    <p className="leading-relaxed text-slate-300">
                      {selectedNode.description}
                    </p>
                  )}
                  <div>
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      Connected Edges ({relatedEdges.length})
                    </p>
                    <div className="space-y-1 max-h-[120px] overflow-y-auto pr-1">
                      {relatedEdges.map((edge) => (
                        <button
                          key={edge.id}
                          type="button"
                          onClick={() => onSelectEdge(edge.id)}
                          className="w-full rounded border border-slate-800 bg-slate-900/70 px-2 py-1 text-left text-[10px] text-slate-300 hover:border-cyan-500/60 hover:text-cyan-200"
                        >
                          {nodeLabelById[edge.source] ?? edge.source} →{" "}
                          {nodeLabelById[edge.target] ?? edge.target}
                          {edge.label ? ` (${edge.label})` : ""}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : selectedEdge ? (
                <div className="space-y-2">
                  <div className="text-sm font-semibold text-cyan-200">
                    Connection Selected
                  </div>
                  <div className="rounded border border-slate-800 bg-slate-900/70 p-2 font-mono text-[10px] text-slate-200">
                    {nodeLabelById[selectedEdge.source] ?? selectedEdge.source} →{" "}
                    {nodeLabelById[selectedEdge.target] ?? selectedEdge.target}
                  </div>
                  {selectedEdge.label && (
                    <p className="text-slate-300">Label: {selectedEdge.label}</p>
                  )}
                  <p className="text-[10px] uppercase text-slate-400">
                    Kind: {selectedEdge.kind ?? "primary"}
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
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wide text-slate-400">
                <span>Execution State</span>
                <span className="font-mono text-cyan-300">{playback.status}</span>
              </div>
              {metrics ? (
                <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                  <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                    <div className="text-slate-400">Total</div>
                    <div className="font-mono font-semibold text-white">
                      {metrics.totalLatencyMs.toFixed(0)} ms
                    </div>
                  </div>
                  <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                    <div className="text-slate-400">Chunks</div>
                    <div className="font-mono font-semibold text-white">
                      {metrics.chunksCount}
                    </div>
                  </div>
                  <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                    <div className="text-slate-400">LLM Calls</div>
                    <div className="font-mono font-semibold text-white">
                      {metrics.llmCalls}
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
                </div>
              ) : (
                <p className="text-[11px] text-slate-400 leading-snug">
                  No run yet for this session. Execute {plan.metadata.name} above to display real trace status and metrics.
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
