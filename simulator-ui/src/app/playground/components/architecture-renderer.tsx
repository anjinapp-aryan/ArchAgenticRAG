"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { AlertTriangle, Box, Layers, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useVisualizationStore } from "@/app/stores/playground/visualization-store";
import type { GraphPayload, StrategyMeta, TraceEvent } from "../types";
import type {
  AdvancedPlanConfig,
  AgenticPlanConfig,
  CameraPreset,
  ExecutionSource,
  GraphPlanConfig,
  ModularPlanConfig,
  PlaybackOutcome,
  PlaybackSpeed,
  RendererMode,
  VisualizationArchitectureId,
} from "../visualization/types";
import {
  buildPlaybackTimeline,
  clampStepIndex,
  deriveEffectivePlaybackStatus,
  getNextStepIndex,
  getPlaybackFrameAt,
  getPlaybackStepIntervalMs,
} from "../visualization/playback";
import {
  buildVisualizationPlan,
  resolveSelectedEdgeId,
  resolveSelectedNodeId,
  type GraphDemoPhase,
} from "../visualization/plans";
import { ArchitectureDiagram } from "./architecture-diagram";
import { PlaybackControlBar } from "./playback-control-bar";
import { Scene3DErrorBoundary } from "./three/scene-3d-error-boundary";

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
  strategy: VisualizationArchitectureId;
  strategyMeta?: StrategyMeta;
  trace?: TraceEvent[];
  isRunning?: boolean;
  executionError?: string | null;
  executionOutcome?: PlaybackOutcome | null;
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
  executionOutcome,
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
  const executionId = useVisualizationStore((s) => s.executionId);
  const storeExecutionOutcome = useVisualizationStore((s) => s.executionOutcome);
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
  const setSelected = useVisualizationStore((s) => s.setSelected);
  const setPlayback = useVisualizationStore((s) => s.setPlayback);
  const startPlayback = useVisualizationStore((s) => s.startPlayback);
  const pausePlayback = useVisualizationStore((s) => s.pausePlayback);
  const resumePlayback = useVisualizationStore((s) => s.resumePlayback);
  const restartPlayback = useVisualizationStore((s) => s.restartPlayback);
  const seekPlayback = useVisualizationStore((s) => s.seekPlayback);
  const stepPlayback = useVisualizationStore((s) => s.stepPlayback);
  const setPlaybackSpeed = useVisualizationStore((s) => s.setPlaybackSpeed);
  const completePlayback = useVisualizationStore((s) => s.completePlayback);
  const setHoveredNodeId = useVisualizationStore((s) => s.setHoveredNodeId);
  const clearHoveredNodeId = useVisualizationStore((s) => s.clearHoveredNodeId);
  const setGraphSelection = useVisualizationStore((s) => s.setGraphSelection);
  const setGraphFilters = useVisualizationStore((s) => s.setGraphFilters);
  const resetGraphFilters = useVisualizationStore((s) => s.resetGraphFilters);
  const setCameraState = useVisualizationStore((s) => s.setCameraState);
  const setWebglError = useVisualizationStore((s) => s.setWebglError);
  const resetSelection = useVisualizationStore((s) => s.resetSelection);

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [hoveredGraphEntityId, setHoveredGraphEntityId] = useState<string | null>(
    null
  );

  const resolvedGraphPayload =
    graphPayloadProp !== undefined ? graphPayloadProp : storeGraphPayload;

  const effectiveOutcome: PlaybackOutcome | null =
    executionOutcome !== undefined
      ? executionOutcome
      : storeExecutionOutcome ?? null;

  const hasRealRun =
    trace.length > 0 ||
    metrics !== null ||
    isRunning ||
    Boolean(executionError) ||
    effectiveOutcome !== null;

  // Respect prefers-reduced-motion: never auto-advance playback when reduced motion is requested.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches);
      if (event.matches) {
        pausePlayback();
      }
    };
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, [pausePlayback]);

  const isDemoSupported =
    strategy === "naive" ||
    strategy === "advanced" ||
    strategy === "modular" ||
    strategy === "graph" ||
    strategy === "agentic" ||
    strategy === "multi_agent";

  const playbackTimeline = useMemo(
    () =>
      buildPlaybackTimeline({
        architecture: strategy,
        rendererMode,
        executionSource,
        executionId,
        query,
        trace,
        advancedConfig,
        modularConfig,
        graphConfig,
        agenticConfig,
        executionError,
      }),
    [
      strategy,
      rendererMode,
      executionSource,
      executionId,
      query,
      trace,
      advancedConfig,
      modularConfig,
      graphConfig,
      agenticConfig,
      executionError,
    ]
  );

  const currentStepIndex = useMemo(() => {
    if (executionSource === "static" || playbackTimeline.totalSteps <= 0) {
      return -1;
    }
    if (executionSource === "demo") {
      const candidate =
        demoStepIndex >= 0
          ? demoStepIndex
          : playback.stepIndex >= 0
          ? playback.stepIndex
          : 0;
      return clampStepIndex(candidate, playbackTimeline.totalSteps);
    }
    const candidate =
      playback.stepIndex >= 0
        ? playback.stepIndex
        : playbackTimeline.totalSteps - 1;
    return clampStepIndex(candidate, playbackTimeline.totalSteps);
  }, [
    executionSource,
    playbackTimeline.totalSteps,
    demoStepIndex,
    playback.stepIndex,
  ]);

  const currentPlaybackEvent = useMemo(
    () => getPlaybackFrameAt(playbackTimeline, currentStepIndex),
    [playbackTimeline, currentStepIndex]
  );

  const effectivePlaybackStatus = useMemo(
    () =>
      deriveEffectivePlaybackStatus({
        executionSource,
        playbackStatus: playback.status,
        executionOutcome: effectiveOutcome,
        isRunning,
        totalSteps: playbackTimeline.totalSteps,
        stepIndex: currentStepIndex,
      }),
    [
      executionSource,
      playback.status,
      effectiveOutcome,
      isRunning,
      playbackTimeline.totalSteps,
      currentStepIndex,
    ]
  );

  // Stop playback whenever leaving an active timeline source.
  useEffect(() => {
    if (executionSource === "static" && playback.status === "playing") {
      setPlayback({ status: "idle", stepIndex: -1, totalSteps: 0 });
    }
  }, [executionSource, playback.status, setPlayback]);

  // One single unified playback timer across 2D & 3D and both Demo & Real modes.
  useEffect(() => {
    if (
      playback.status !== "playing" ||
      isRunning ||
      prefersReducedMotion ||
      executionSource === "static" ||
      playbackTimeline.totalSteps <= 0
    ) {
      return;
    }
    const total = playbackTimeline.totalSteps;
    const intervalMs = getPlaybackStepIntervalMs(playback.speed);
    const timer = window.setInterval(() => {
      const state = useVisualizationStore.getState();
      const rawCurr =
        executionSource === "demo"
          ? state.demoStepIndex >= 0
            ? state.demoStepIndex
            : state.playback.stepIndex
          : state.playback.stepIndex;
      const curr = clampStepIndex(rawCurr < 0 ? 0 : rawCurr, total);
      if (executionSource === "demo") {
        const nextIdx = getNextStepIndex(curr, total, true);
        seekPlayback(nextIdx, total);
      } else if (curr >= total - 1) {
        completePlayback(total);
      } else {
        seekPlayback(curr + 1, total);
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [
    playback.status,
    playback.speed,
    isRunning,
    prefersReducedMotion,
    executionSource,
    playbackTimeline.totalSteps,
    seekPlayback,
    completePlayback,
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
    executionSource === "real" && !isRunning && currentStepIndex >= 0
      ? currentStepIndex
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

  const demoGraphPhase: GraphDemoPhase = useMemo(() => {
    if (strategy !== "graph" || executionSource !== "demo") {
      return "all";
    }
    return currentPlaybackEvent?.graphPhase ?? "all";
  }, [strategy, executionSource, currentPlaybackEvent]);

  const activeNodeIds = useMemo(
    () =>
      executionSource !== "static"
        ? currentPlaybackEvent?.activeNodeIds ?? []
        : [],
    [executionSource, currentPlaybackEvent]
  );

  const activeEdgeIds = useMemo(
    () =>
      executionSource !== "static"
        ? currentPlaybackEvent?.activeEdgeIds ?? []
        : [],
    [executionSource, currentPlaybackEvent]
  );

  const completedNodeIds = useMemo(
    () =>
      executionSource !== "static"
        ? currentPlaybackEvent?.completedNodeIds ?? []
        : [],
    [executionSource, currentPlaybackEvent]
  );

  const completedEdgeIds = useMemo(
    () =>
      executionSource !== "static"
        ? currentPlaybackEvent?.completedEdgeIds ?? []
        : [],
    [executionSource, currentPlaybackEvent]
  );

  const failedNodeIds = useMemo(
    () =>
      executionSource !== "static"
        ? currentPlaybackEvent?.failedNodeIds ?? []
        : [],
    [executionSource, currentPlaybackEvent]
  );

  const isPlaybackPlaying =
    effectivePlaybackStatus === "playing" && !isRunning && !prefersReducedMotion;

  const demoActiveNodeIds = executionSource === "demo" ? activeNodeIds : [];
  const demoActiveEdgeIds = executionSource === "demo" ? activeEdgeIds : [];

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
      if (nextSource === "static") {
        setPlayback({ status: "idle", stepIndex: -1, totalSteps: 0 });
        return;
      }
      if (nextSource === "demo") {
        const demoTimeline = buildPlaybackTimeline({
          architecture: strategy,
          rendererMode,
          executionSource: "demo",
          executionId,
          query,
          advancedConfig,
          modularConfig,
          graphConfig,
          agenticConfig,
        });
        restartPlayback(demoTimeline.totalSteps, !prefersReducedMotion);
        return;
      }
      if (trace.length > 0) {
        completePlayback(trace.length);
      } else {
        setPlayback({ status: "idle", stepIndex: -1, totalSteps: 0 });
      }
    },
    [
      hasRealRun,
      isDemoSupported,
      setExecutionSource,
      setPlayback,
      strategy,
      rendererMode,
      executionId,
      query,
      advancedConfig,
      modularConfig,
      graphConfig,
      agenticConfig,
      restartPlayback,
      prefersReducedMotion,
      trace.length,
      completePlayback,
    ]
  );

  const handlePlayOrResume = useCallback(() => {
    const total = playbackTimeline.totalSteps;
    if (total <= 0 || isRunning || executionSource === "static") return;
    if (prefersReducedMotion) {
      stepPlayback(1, total, executionSource === "demo");
      return;
    }
    if (
      executionSource === "real" &&
      (currentStepIndex >= total - 1 || effectivePlaybackStatus === "completed")
    ) {
      restartPlayback(total, true);
      return;
    }
    if (effectivePlaybackStatus === "paused") {
      resumePlayback(total);
      return;
    }
    startPlayback(total);
  }, [
    playbackTimeline.totalSteps,
    isRunning,
    executionSource,
    prefersReducedMotion,
    currentStepIndex,
    effectivePlaybackStatus,
    stepPlayback,
    restartPlayback,
    resumePlayback,
    startPlayback,
  ]);

  const handlePause = useCallback(() => {
    pausePlayback();
  }, [pausePlayback]);

  const handleRestart = useCallback(() => {
    const total = playbackTimeline.totalSteps;
    if (total <= 0 || isRunning || executionSource === "static") return;
    restartPlayback(total, !prefersReducedMotion);
  }, [
    playbackTimeline.totalSteps,
    isRunning,
    executionSource,
    restartPlayback,
    prefersReducedMotion,
  ]);

  const handlePrev = useCallback(() => {
    const total = playbackTimeline.totalSteps;
    if (total <= 0 || isRunning || executionSource === "static") return;
    stepPlayback(-1, total, executionSource === "demo");
  }, [playbackTimeline.totalSteps, isRunning, executionSource, stepPlayback]);

  const handleNext = useCallback(() => {
    const total = playbackTimeline.totalSteps;
    if (total <= 0 || isRunning || executionSource === "static") return;
    stepPlayback(1, total, executionSource === "demo");
  }, [playbackTimeline.totalSteps, isRunning, executionSource, stepPlayback]);

  const handleSeek = useCallback(
    (stepIndex: number) => {
      const total = playbackTimeline.totalSteps;
      if (total <= 0 || isRunning || executionSource === "static") return;
      seekPlayback(stepIndex, total);
    },
    [playbackTimeline.totalSteps, isRunning, executionSource, seekPlayback]
  );

  const handleChangeSpeed = useCallback(
    (speed: PlaybackSpeed) => {
      setPlaybackSpeed(speed);
    },
    [setPlaybackSpeed]
  );

  const handleStepDemo = useCallback(
    (delta: number) => {
      if (
        executionSource !== "demo" ||
        !isDemoSupported ||
        playbackTimeline.totalSteps <= 0 ||
        isRunning
      ) {
        return;
      }
      stepPlayback(delta, playbackTimeline.totalSteps, true);
    },
    [
      executionSource,
      isDemoSupported,
      playbackTimeline.totalSteps,
      isRunning,
      stepPlayback,
    ]
  );

  const handleToggleDemoPlay = useCallback(() => {
    if (executionSource !== "demo" || !isDemoSupported || isRunning) return;
    if (effectivePlaybackStatus === "playing") {
      handlePause();
    } else {
      handlePlayOrResume();
    }
  }, [
    executionSource,
    isDemoSupported,
    isRunning,
    effectivePlaybackStatus,
    handlePause,
    handlePlayOrResume,
  ]);

  const handleSelectNode = useCallback(
    (nodeId: string) => {
      setGraphSelection(null);
      setSelected({ type: "node", id: nodeId });
    },
    [setGraphSelection, setSelected]
  );

  const handleSelectTimelineStep = useCallback(
    (stepIndex: number, nodeId: string) => {
      const total = playbackTimeline.totalSteps;
      if (total > 0 && !isRunning && executionSource !== "static") {
        pausePlayback();
        seekPlayback(stepIndex, total);
      }
      if (nodeId) {
        handleSelectNode(nodeId);
      }
    },
    [
      playbackTimeline.totalSteps,
      isRunning,
      executionSource,
      pausePlayback,
      seekPlayback,
      handleSelectNode,
    ]
  );

  const handleRegionKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target.isContentEditable
      ) {
        return;
      }
      if (e.key === " " || e.code === "Space") {
        if (target.closest("button, a, summary, [role='button']")) return;
        if (executionSource === "static" || playbackTimeline.totalSteps <= 0 || isRunning) {
          return;
        }
        e.preventDefault();
        if (effectivePlaybackStatus === "playing") {
          handlePause();
        } else {
          handlePlayOrResume();
        }
      } else if (e.key === "ArrowLeft") {
        if (executionSource === "static" || playbackTimeline.totalSteps <= 0 || isRunning) {
          return;
        }
        e.preventDefault();
        handlePrev();
      } else if (e.key === "ArrowRight") {
        if (executionSource === "static" || playbackTimeline.totalSteps <= 0 || isRunning) {
          return;
        }
        e.preventDefault();
        handleNext();
      } else if (e.key === "Home") {
        if (executionSource === "static" || playbackTimeline.totalSteps <= 0 || isRunning) {
          return;
        }
        e.preventDefault();
        handleRestart();
      }
    },
    [
      executionSource,
      playbackTimeline.totalSteps,
      isRunning,
      effectivePlaybackStatus,
      handlePause,
      handlePlayOrResume,
      handlePrev,
      handleNext,
      handleRestart,
    ]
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
    <div
      role="region"
      aria-label={`${strategy} architecture visualization and playback`}
      onKeyDown={handleRegionKeyDown}
      className="space-y-3"
    >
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

      {/* Shared Unified Playback Control Bar & Event Inspector across 2D and 3D */}
      <PlaybackControlBar
        timeline={playbackTimeline}
        currentEvent={currentPlaybackEvent}
        currentIndex={currentStepIndex}
        effectiveStatus={effectivePlaybackStatus}
        playbackSpeed={playback.speed}
        executionSource={executionSource}
        hasRealRun={hasRealRun}
        isDemoSupported={isDemoSupported}
        isRunning={isRunning}
        prefersReducedMotion={prefersReducedMotion}
        nodeLabelById={nodeLabelById}
        onSelectSource={handleSetExecutionSource}
        onPlayOrResume={handlePlayOrResume}
        onPause={handlePause}
        onRestart={handleRestart}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
        onChangeSpeed={handleChangeSpeed}
        onSelectNode={handleSelectNode}
      />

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
            activeNodeIds={activeNodeIds}
            activeEdgeIds={activeEdgeIds}
            completedNodeIds={completedNodeIds}
            failedNodeIds={failedNodeIds}
            executionSource={executionSource}
            isPlaybackPlaying={isPlaybackPlaying}
            playbackSpeed={playback.speed}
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
            activeEdgeIds={activeEdgeIds}
            completedNodeIds={completedNodeIds}
            completedEdgeIds={completedEdgeIds}
            failedNodeIds={failedNodeIds}
            isRunning={isRunning}
            executionError={executionError}
            playback={playback}
            playbackTimeline={playbackTimeline}
            currentPlaybackEvent={currentPlaybackEvent}
            effectivePlaybackStatus={effectivePlaybackStatus}
            isPlaybackPlaying={isPlaybackPlaying}
            playbackSpeed={playback.speed}
            metrics={metrics}
            savedCameraPreset={savedCameraPreset}
            executionSource={executionSource}
            hasRealRun={hasRealRun}
            demoStepIndex={currentStepIndex}
            isDemoPlaying={executionSource === "demo" && isPlaybackPlaying}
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
            onSeekPlayback={handleSeek}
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
