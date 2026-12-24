"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Box, Layers, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useVisualizationStore } from "@/app/stores/playground/visualization-store";
import type { GraphPayload, StrategyId, StrategyMeta, TraceEvent } from "../types";
import type {
  AdvancedPlanConfig,
  AgenticPlanConfig,
  CameraPreset,
  ExecutionSource,
  GraphPlanConfig,
  ModularPlanConfig,
  RendererMode,
} from "../visualization/types";
import {
  buildAdvancedDemoSteps,
  buildAgenticDemoSteps,
  buildGraphDemoSteps,
  buildModularDemoSteps,
  buildVisualizationPlan,
  getActiveNodeIdsForStep,
  NAIVE_RAG_DEMO_STEPS,
  resolveSelectedEdgeId,
  resolveSelectedNodeId,
  type GraphDemoPhase,
  type GraphDemoStep,
} from "../visualization/plans";
import { ArchitectureDiagram } from "./architecture-diagram";
import { Scene3DErrorBoundary } from "./three/scene-3d-error-boundary";

const DEMO_STEP_INTERVAL_MS = 2200;

const Scene3DViewport = dynamic(
  () => import("./three/scene-3d-viewport").then((mod) => mod.Scene3DViewport),
  {
    ssr: false,
    loading: () => (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-[420px] items-center justify-center rounded-lg border border-slate-800 bg-[#070b14] p-6 text-xs text-slate-300"
      >
        Loading interactive 3D architecture studio...
      </div>
    ),
  }
);

interface ArchitectureRendererProps {
  strategy: StrategyId;
  strategyMeta?: StrategyMeta;
  trace?: TraceEvent[];
  isRunning?: boolean;
  executionError?: string | null;
  modularConfig?: ModularPlanConfig;
  advancedConfig?: AdvancedPlanConfig;
  graphConfig?: GraphPlanConfig;
  agenticConfig?: AgenticPlanConfig;
  query?: string;
  effectiveQueries?: string[];
  graphPayload?: GraphPayload | null;
  onToggleAdvancedReranker?: (enabled: boolean) => void;
}

export function ArchitectureRenderer({
  strategy,
  strategyMeta,
  trace = [],
  isRunning = false,
  executionError = null,
  modularConfig,
  advancedConfig,
  graphConfig,
  agenticConfig,
  query = "",
  effectiveQueries = [],
  graphPayload: graphPayloadProp,
  onToggleAdvancedReranker,
}: ArchitectureRendererProps) {
  const rendererMode = useVisualizationStore((s) => s.rendererMode);
  const executionSource = useVisualizationStore((s) => s.executionSource);
  const demoStepIndex = useVisualizationStore((s) => s.demoStepIndex);
  const selected = useVisualizationStore((s) => s.selected);
  const hoveredNodeId = useVisualizationStore((s) => s.hoveredNodeId);
  const playback = useVisualizationStore((s) => s.playback);
  const metrics = useVisualizationStore((s) => s.metrics);
  const storeGraphPayload = useVisualizationStore((s) => s.graphPayload);
  const graphSelection = useVisualizationStore((s) => s.graphSelection);
  const graphFilters = useVisualizationStore((s) => s.graphFilters);
  const webglError = useVisualizationStore((s) => s.webglError);
  const savedCameraPreset = useVisualizationStore(
    (s) => s.cameraStates[strategy]
  );

  const setRendererMode = useVisualizationStore((s) => s.setRendererMode);
  const setExecutionSource = useVisualizationStore((s) => s.setExecutionSource);
  const setDemoStepIndex = useVisualizationStore((s) => s.setDemoStepIndex);
  const setSelected = useVisualizationStore((s) => s.setSelected);
  const setPlayback = useVisualizationStore((s) => s.setPlayback);
  const setHoveredNodeId = useVisualizationStore((s) => s.setHoveredNodeId);
  const clearHoveredNodeId = useVisualizationStore((s) => s.clearHoveredNodeId);
  const setGraphSelection = useVisualizationStore((s) => s.setGraphSelection);
  const setGraphFilters = useVisualizationStore((s) => s.setGraphFilters);
  const resetGraphFilters = useVisualizationStore((s) => s.resetGraphFilters);
  const setCameraState = useVisualizationStore((s) => s.setCameraState);
  const setWebglError = useVisualizationStore((s) => s.setWebglError);
  const resetSelection = useVisualizationStore((s) => s.resetSelection);

  const [isDemoPlaying, setIsDemoPlaying] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [hoveredGraphEntityId, setHoveredGraphEntityId] = useState<string | null>(
    null
  );

  const resolvedGraphPayload =
    graphPayloadProp !== undefined ? graphPayloadProp : storeGraphPayload;

  const hasRealRun =
    trace.length > 0 || metrics !== null || isRunning || Boolean(executionError);

  // Respect prefers-reduced-motion: never auto-advance demo playback when reduced motion is requested.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches);
      if (event.matches) {
        setIsDemoPlaying(false);
      }
    };
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, []);

  const isDemoSupported =
    strategy === "naive" ||
    strategy === "advanced" ||
    strategy === "modular" ||
    strategy === "graph" ||
    strategy === "agentic";

  const activeDemoSteps = useMemo(() => {
    if (strategy === "agentic") {
      return buildAgenticDemoSteps(agenticConfig);
    }
    if (strategy === "graph") {
      return buildGraphDemoSteps(graphConfig);
    }
    if (strategy === "modular") {
      return buildModularDemoSteps(modularConfig);
    }
    if (strategy === "advanced") {
      return buildAdvancedDemoSteps(advancedConfig);
    }
    if (strategy === "naive") {
      return NAIVE_RAG_DEMO_STEPS;
    }
    return [];
  }, [strategy, agenticConfig, graphConfig, modularConfig, advancedConfig]);

  // Stop local demo playback whenever leaving demo mode or switching off supported strategies.
  useEffect(() => {
    if (executionSource !== "demo" || !isDemoSupported) {
      setIsDemoPlaying(false);
    }
  }, [executionSource, isDemoSupported]);

  // Deterministic demo stepping strictly in demo mode for Naive/Advanced RAG (no fake traces or metrics).
  useEffect(() => {
    if (
      executionSource !== "demo" ||
      !isDemoSupported ||
      rendererMode !== "3d" ||
      !isDemoPlaying ||
      prefersReducedMotion ||
      activeDemoSteps.length === 0
    ) {
      return;
    }
    const total = activeDemoSteps.length;
    const timer = window.setInterval(() => {
      const prev = useVisualizationStore.getState().demoStepIndex;
      const base = prev >= 0 && prev < total ? prev : 0;
      setDemoStepIndex((base + 1) % total);
    }, DEMO_STEP_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [
    executionSource,
    isDemoSupported,
    rendererMode,
    isDemoPlaying,
    prefersReducedMotion,
    activeDemoSteps.length,
    setDemoStepIndex,
  ]);

  // Clear transient hover state when leaving the single-mode architecture view.
  useEffect(() => {
    setHoveredGraphEntityId(null);
    return () => {
      setHoveredNodeId(null);
      setHoveredGraphEntityId(null);
    };
  }, [setHoveredNodeId, strategy, rendererMode]);

  const activeStepIndex =
    (playback.status === "playing" || playback.status === "paused") && !isRunning
      ? playback.stepIndex
      : null;

  const plan = useMemo(
    () =>
      buildVisualizationPlan(strategy, {
        rendererMode,
        executionSource,
        meta: strategyMeta,
        trace,
        modularConfig,
        advancedConfig,
        graphConfig,
        agenticConfig,
        activeStepIndex,
      }),
    [
      strategy,
      rendererMode,
      executionSource,
      strategyMeta,
      trace,
      modularConfig,
      advancedConfig,
      graphConfig,
      agenticConfig,
      activeStepIndex,
    ]
  );

  const effectiveDemoStepIndex = useMemo(() => {
    if (executionSource !== "demo" || !isDemoSupported || activeDemoSteps.length === 0) {
      return -1;
    }
    const total = activeDemoSteps.length;
    if (demoStepIndex >= 0 && demoStepIndex < total) return demoStepIndex;
    return 0;
  }, [executionSource, isDemoSupported, activeDemoSteps.length, demoStepIndex]);

  const demoGraphPhase: GraphDemoPhase = useMemo(() => {
    if (strategy !== "graph" || executionSource !== "demo" || effectiveDemoStepIndex < 0) {
      return "all";
    }
    const step = activeDemoSteps[effectiveDemoStepIndex] as
      | GraphDemoStep
      | undefined;
    return step?.graphPhase ?? "all";
  }, [strategy, executionSource, effectiveDemoStepIndex, activeDemoSteps]);

  const demoActiveNodeIds = useMemo(() => {
    if (effectiveDemoStepIndex < 0) return [];
    return activeDemoSteps[effectiveDemoStepIndex]?.activeNodeIds ?? [];
  }, [activeDemoSteps, effectiveDemoStepIndex]);

  const demoActiveEdgeIds = useMemo(() => {
    if (effectiveDemoStepIndex < 0) return [];
    return activeDemoSteps[effectiveDemoStepIndex]?.activeEdgeIds ?? [];
  }, [activeDemoSteps, effectiveDemoStepIndex]);

  const resolvedSelectedNodeId = useMemo(
    () =>
      selected?.type === "node"
        ? resolveSelectedNodeId(plan, selected.id)
        : null,
    [plan, selected]
  );

  const selectedEdgeId = useMemo(
    () =>
      selected?.type === "edge"
        ? resolveSelectedEdgeId(plan, selected.id)
        : null,
    [plan, selected]
  );

  const activeNodeIds = useMemo(
    () => getActiveNodeIdsForStep(plan.nodes, trace, activeStepIndex),
    [plan.nodes, trace, activeStepIndex]
  );

  const selectedNodeObj = useMemo(
    () =>
      resolvedSelectedNodeId
        ? plan.nodes.find((n) => n.id === resolvedSelectedNodeId) ?? null
        : null,
    [plan.nodes, resolvedSelectedNodeId]
  );

  const selectedEdgeObj = useMemo(
    () =>
      selectedEdgeId
        ? plan.edges.find((e) => e.id === selectedEdgeId) ?? null
        : null,
    [plan.edges, selectedEdgeId]
  );

  const nodeLabelById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const n of plan.nodes) map[n.id] = n.label;
    return map;
  }, [plan.nodes]);

  const handleModeChange = (nextMode: RendererMode) => {
    if (nextMode === rendererMode) return;
    setHoveredNodeId(null);
    setRendererMode(nextMode);
  };

  const handleSetExecutionSource = useCallback(
    (nextSource: ExecutionSource) => {
      if (nextSource === "real" && !hasRealRun) return;
      if (nextSource === "demo" && !isDemoSupported) return;
      setExecutionSource(nextSource);
      if (nextSource === "demo") {
        setIsDemoPlaying(!prefersReducedMotion);
      } else {
        setIsDemoPlaying(false);
      }
    },
    [hasRealRun, isDemoSupported, setExecutionSource, prefersReducedMotion]
  );

  const handleStepDemo = useCallback(
    (delta: number) => {
      if (executionSource !== "demo" || !isDemoSupported || activeDemoSteps.length === 0) {
        return;
      }
      const total = activeDemoSteps.length;
      const current =
        demoStepIndex >= 0 && demoStepIndex < total ? demoStepIndex : 0;
      const next = (((current + delta) % total) + total) % total;
      setDemoStepIndex(next);
    },
    [executionSource, isDemoSupported, activeDemoSteps.length, demoStepIndex, setDemoStepIndex]
  );

  const handleToggleDemoPlay = useCallback(() => {
    if (executionSource !== "demo" || !isDemoSupported) return;
    if (prefersReducedMotion) {
      setIsDemoPlaying(false);
      return;
    }
    setIsDemoPlaying((prev) => !prev);
  }, [executionSource, isDemoSupported, prefersReducedMotion]);

  const handleSelectNode = useCallback(
    (nodeId: string) => {
      setGraphSelection(null);
      setSelected({ type: "node", id: nodeId });
    },
    [setGraphSelection, setSelected]
  );

  const handleSelectTimelineStep = useCallback(
    (stepIndex: number, nodeId: string) => {
      if (executionSource === "demo") {
        setIsDemoPlaying(false);
        setDemoStepIndex(stepIndex);
      } else if (executionSource === "real") {
        setPlayback({ status: "paused", stepIndex });
      }
      handleSelectNode(nodeId);
    },
    [executionSource, setDemoStepIndex, setPlayback, handleSelectNode]
  );

  const handleSelectEdge = useCallback(
    (edgeId: string) => {
      setGraphSelection(null);
      setSelected({ type: "edge", id: edgeId });
    },
    [setGraphSelection, setSelected]
  );

  const handleSelectGraphEntity = useCallback(
    (id: string) => {
      setSelected(null);
      setGraphSelection({ kind: "entity", id });
    },
    [setSelected, setGraphSelection]
  );

  const handleSelectGraphEdge = useCallback(
    (key: string) => {
      setSelected(null);
      setGraphSelection({ kind: "edge", key });
    },
    [setSelected, setGraphSelection]
  );

  const handleHoverNode = useCallback(
    (nodeId: string | null) => {
      setHoveredNodeId(nodeId);
    },
    [setHoveredNodeId]
  );

  const handleHoverEnd = useCallback(
    (nodeId: string) => {
      clearHoveredNodeId(nodeId);
    },
    [clearHoveredNodeId]
  );

  const handleCameraChange = useCallback(
    (preset: CameraPreset) => {
      setCameraState(strategy, preset);
    },
    [setCameraState, strategy]
  );

  const handleFallbackTo2D = useCallback(
    (reason?: string) => {
      setWebglError(
        reason || "WebGL is unavailable. Switched back to the 2D View."
      );
      setHoveredNodeId(null);
      setRendererMode("2d");
    },
    [setWebglError, setHoveredNodeId, setRendererMode]
  );

  return (
    <div className="space-y-3">
      {/* Mandatory 2D <-> 3D View Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Architecture Visualization
        </span>
        <div
          role="group"
          aria-label="Architecture visualization renderer mode"
          className="inline-flex items-center rounded-md border bg-muted p-0.5"
        >
          <Button
            type="button"
            size="sm"
            variant={rendererMode === "2d" ? "default" : "ghost"}
            aria-pressed={rendererMode === "2d"}
            onClick={() => handleModeChange("2d")}
            className="h-7 px-3 text-xs"
          >
            <Layers className="mr-1.5 h-3.5 w-3.5" />
            2D View
          </Button>
          <Button
            type="button"
            size="sm"
            variant={rendererMode === "3d" ? "default" : "ghost"}
            aria-pressed={rendererMode === "3d"}
            onClick={() => handleModeChange("3d")}
            className="h-7 px-3 text-xs"
          >
            <Box className="mr-1.5 h-3.5 w-3.5" />
            3D View
          </Button>
        </div>
      </div>

      {webglError && rendererMode === "2d" && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="flex-1">{webglError}</span>
          <button
            type="button"
            onClick={() => setWebglError(null)}
            className="rounded p-0.5 hover:bg-amber-500/20"
            aria-label="Dismiss 3D fallback notice"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Render ONLY the active visualization engine */}
      {rendererMode === "2d" ? (
        <div className="space-y-2">
          <ArchitectureDiagram
            strategy={strategy}
            trace={trace}
            isRunning={isRunning}
            modularConfig={modularConfig}
            plan={plan}
            selectedNodeId={resolvedSelectedNodeId}
            selectedEdgeId={selectedEdgeId}
            hoveredNodeId={hoveredNodeId}
            onSelectNode={handleSelectNode}
            onSelectEdge={handleSelectEdge}
            onHoverNode={handleHoverNode}
          />
          {selectedNodeObj && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-cyan-500/30 bg-cyan-500/5 px-3 py-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-foreground">
                  Selected: {selectedNodeObj.label}
                </span>
                {selectedNodeObj.sublabel && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    ({selectedNodeObj.sublabel})
                  </span>
                )}
                {selectedNodeObj.status && !isRunning && (
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] uppercase">
                    {selectedNodeObj.status}
                  </span>
                )}
                {selectedNodeObj.description && (
                  <span className="hidden md:inline text-muted-foreground">
                    — {selectedNodeObj.description}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={resetSelection}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="Clear selected component"
              >
                <X className="h-3 w-3" />
                Clear
              </button>
            </div>
          )}
          {!selectedNodeObj && selectedEdgeObj && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-cyan-500/30 bg-cyan-500/5 px-3 py-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-foreground">
                  Selected connection:{" "}
                  {nodeLabelById[selectedEdgeObj.source] ?? selectedEdgeObj.source}{" "}
                  →{" "}
                  {nodeLabelById[selectedEdgeObj.target] ?? selectedEdgeObj.target}
                </span>
                {selectedEdgeObj.label && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    ({selectedEdgeObj.label})
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={resetSelection}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="Clear selected connection"
              >
                <X className="h-3 w-3" />
                Clear
              </button>
            </div>
          )}
        </div>
      ) : (
        <Scene3DErrorBoundary
          onFallbackTo2D={(message) =>
            handleFallbackTo2D(message || "Failed to load the 3D renderer chunk.")
          }
        >
          <Scene3DViewport
            plan={plan}
            selectedNodeId={resolvedSelectedNodeId}
            selectedEdgeId={selectedEdgeId}
            hoveredNodeId={hoveredNodeId}
            activeNodeIds={activeNodeIds}
            isRunning={isRunning}
            executionError={executionError}
            playback={playback}
            metrics={metrics}
            savedCameraPreset={savedCameraPreset}
            executionSource={executionSource}
            hasRealRun={hasRealRun}
            demoStepIndex={effectiveDemoStepIndex}
            isDemoPlaying={isDemoPlaying}
            demoActiveNodeIds={demoActiveNodeIds}
            demoActiveEdgeIds={demoActiveEdgeIds}
            graphPayload={resolvedGraphPayload}
            demoGraphPhase={demoGraphPhase}
            graphSelection={graphSelection}
            hoveredGraphEntityId={hoveredGraphEntityId}
            graphFilters={graphFilters}
            trace={trace}
            query={query}
            effectiveQueries={effectiveQueries}
            onSelectTimelineStep={handleSelectTimelineStep}
            onSetExecutionSource={handleSetExecutionSource}
            onStepDemo={handleStepDemo}
            onToggleDemoPlay={handleToggleDemoPlay}
            onSelectNode={handleSelectNode}
            onSelectEdge={handleSelectEdge}
            onHoverNode={handleHoverNode}
            onHoverEnd={handleHoverEnd}
            onSelectGraphEntity={handleSelectGraphEntity}
            onSelectGraphEdge={handleSelectGraphEdge}
            onHoverGraphEntity={setHoveredGraphEntityId}
            onSetGraphFilters={setGraphFilters}
            onResetGraphFilters={resetGraphFilters}
            onDeselect={resetSelection}
            onCameraChange={handleCameraChange}
            onFallbackTo2D={handleFallbackTo2D}
            onToggleAdvancedReranker={onToggleAdvancedReranker}
          />
        </Scene3DErrorBoundary>
      )}
    </div>
  );
}
