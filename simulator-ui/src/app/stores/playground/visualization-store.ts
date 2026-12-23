import { create } from "zustand";
import type { StrategyId } from "@/app/playground/types";
import type {
  CameraPreset,
  ExecutionEvent,
  ExecutionMetricsSnapshot,
  ExecutionSource,
  PlaybackState,
  RendererMode,
  SelectedComponent,
  VisualizationState,
} from "@/app/playground/visualization/types";

const INITIAL_PLAYBACK: PlaybackState = {
  status: "idle",
  stepIndex: -1,
  totalSteps: 0,
  speed: 1,
};

interface VisualizationActions {
  setRendererMode: (mode: RendererMode) => void;
  setExecutionSource: (source: ExecutionSource) => void;
  setDemoStepIndex: (stepIndex: number) => void;
  setArchitectureId: (architectureId: StrategyId) => void;
  setSelected: (selected: SelectedComponent | null) => void;
  setHoveredNodeId: (nodeId: string | null) => void;
  clearHoveredNodeId: (nodeId: string) => void;
  setPlayback: (patch: Partial<PlaybackState>) => void;
  syncExecution: (payload: {
    architectureId: StrategyId;
    executionId: string | null;
    isRunning: boolean;
    events: ExecutionEvent[];
    metrics: ExecutionMetricsSnapshot | null;
  }) => void;
  setCameraState: (architectureId: StrategyId, preset: CameraPreset) => void;
  clearCameraState: (architectureId: StrategyId) => void;
  setWebglError: (error: string | null) => void;
  resetSelection: () => void;
}

export type VisualizationStore = VisualizationState & VisualizationActions;

export const useVisualizationStore = create<VisualizationStore>((set) => ({
  rendererMode: "2d",
  executionSource: "static",
  demoStepIndex: -1,
  architectureId: "naive",
  executionId: null,
  isRunning: false,
  events: [],
  selected: null,
  hoveredNodeId: null,
  playback: INITIAL_PLAYBACK,
  metrics: null,
  webglError: null,
  cameraStates: {},

  setRendererMode: (rendererMode) =>
    set((state) => ({
      rendererMode,
      webglError: rendererMode === "3d" ? null : state.webglError,
    })),

  setExecutionSource: (executionSource) =>
    set((state) => ({
      executionSource,
      demoStepIndex:
        executionSource === "demo"
          ? state.demoStepIndex >= 0
            ? state.demoStepIndex
            : 0
          : -1,
    })),

  setDemoStepIndex: (demoStepIndex) => set({ demoStepIndex }),

  setArchitectureId: (architectureId) =>
    set((state) => {
      if (state.architectureId === architectureId) return state;
      const keepDemo = state.executionSource === "demo" && architectureId === "naive";
      return {
        architectureId,
        selected: null,
        hoveredNodeId: null,
        executionSource: keepDemo
          ? "demo"
          : state.executionSource === "demo"
          ? "static"
          : state.executionSource,
        demoStepIndex: keepDemo ? 0 : -1,
      };
    }),

  setSelected: (selected) => set({ selected }),

  setHoveredNodeId: (hoveredNodeId) => set({ hoveredNodeId }),

  clearHoveredNodeId: (nodeId) =>
    set((state) =>
      state.hoveredNodeId === nodeId ? { hoveredNodeId: null } : state
    ),

  setPlayback: (patch) =>
    set((state) => ({
      playback: { ...state.playback, ...patch },
    })),

  syncExecution: ({ architectureId, executionId, isRunning, events, metrics }) =>
    set((state) => {
      const sameMetrics =
        (state.metrics?.retrievalLatencyMs ?? null) === (metrics?.retrievalLatencyMs ?? null) &&
        (state.metrics?.totalLatencyMs ?? null) === (metrics?.totalLatencyMs ?? null) &&
        (state.metrics?.contextChars ?? null) === (metrics?.contextChars ?? null) &&
        (state.metrics?.contextTokensApprox ?? null) === (metrics?.contextTokensApprox ?? null) &&
        (state.metrics?.chunksCount ?? null) === (metrics?.chunksCount ?? null) &&
        (state.metrics?.recallAtK ?? null) === (metrics?.recallAtK ?? null) &&
        (state.metrics?.mrr ?? null) === (metrics?.mrr ?? null) &&
        (state.metrics?.ndcgAtK ?? null) === (metrics?.ndcgAtK ?? null) &&
        (state.metrics?.k ?? null) === (metrics?.k ?? null) &&
        (state.metrics?.metricsAvailable ?? null) === (metrics?.metricsAvailable ?? null) &&
        (state.metrics?.totalTokens ?? null) === (metrics?.totalTokens ?? null) &&
        (state.metrics?.inputTokens ?? null) === (metrics?.inputTokens ?? null) &&
        (state.metrics?.outputTokens ?? null) === (metrics?.outputTokens ?? null) &&
        (state.metrics?.estimatedCostUsd ?? null) === (metrics?.estimatedCostUsd ?? null) &&
        (state.metrics?.metricsReason ?? null) === (metrics?.metricsReason ?? null) &&
        (state.metrics?.providerUsed ?? null) === (metrics?.providerUsed ?? null) &&
        (state.metrics?.modelUsed ?? null) === (metrics?.modelUsed ?? null) &&
        (state.metrics?.retrieverMode ?? null) === (metrics?.retrieverMode ?? null) &&
        (state.metrics?.llmCalls ?? null) === (metrics?.llmCalls ?? null);
      const sameEvents =
        state.events.length === events.length &&
        state.events.every((prev, i) => {
          const next = events[i];
          return (
            prev.step === next.step &&
            prev.node === next.node &&
            prev.iteration === next.iteration &&
            prev.status === next.status &&
            prev.decision === next.decision &&
            prev.detail === next.detail &&
            prev.latency_ms === next.latency_ms
          );
        });
      const isNewRun = state.executionId !== executionId;
      const nextExecutionSource: ExecutionSource = isRunning
        ? "real"
        : isNewRun
        ? events.length > 0 || metrics !== null
          ? "real"
          : state.executionSource === "demo" && architectureId === "naive"
          ? "demo"
          : "static"
        : state.executionSource;
      const sameRun =
        state.executionId === executionId &&
        state.isRunning === isRunning &&
        state.architectureId === architectureId &&
        state.executionSource === nextExecutionSource &&
        sameEvents &&
        sameMetrics;
      if (sameRun) {
        return state;
      }

      const stoppedFromRunning = state.isRunning && !isRunning;
      const nextPlayback: PlaybackState = isRunning
        ? { status: "playing", stepIndex: -1, totalSteps: events.length, speed: state.playback.speed }
        : isNewRun || stoppedFromRunning
        ? {
            status: events.length > 0 ? "completed" : "idle",
            stepIndex: events.length > 0 ? events.length - 1 : -1,
            totalSteps: events.length,
            speed: state.playback.speed,
          }
        : { ...state.playback, totalSteps: events.length };

      return {
        architectureId,
        executionSource: nextExecutionSource,
        demoStepIndex: nextExecutionSource === "real" ? -1 : state.demoStepIndex,
        executionId,
        isRunning,
        events,
        metrics,
        playback: nextPlayback,
      };
    }),

  setCameraState: (architectureId, preset) =>
    set((state) => ({
      cameraStates: {
        ...state.cameraStates,
        [architectureId]: preset,
      },
    })),

  clearCameraState: (architectureId) =>
    set((state) => {
      if (!state.cameraStates[architectureId]) return state;
      const next = { ...state.cameraStates };
      delete next[architectureId];
      return { cameraStates: next };
    }),

  setWebglError: (webglError) => set({ webglError }),

  resetSelection: () => set({ selected: null, hoveredNodeId: null }),
}));
