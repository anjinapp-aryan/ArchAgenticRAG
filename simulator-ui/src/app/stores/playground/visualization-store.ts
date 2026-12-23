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

const DEMO_SUPPORTED_STRATEGIES = new Set<StrategyId>([
  "naive",
  "advanced",
  "modular",
]);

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
      const hasPreviousRun =
        state.executionId !== null ||
        state.events.length > 0 ||
        state.metrics !== null;
      // Switching architectures clears selection, exits demo mode, and resets stale error-only "real" state.
      return {
        architectureId,
        selected: null,
        hoveredNodeId: null,
        executionSource:
          state.executionSource === "demo" ||
          (state.executionSource === "real" && !hasPreviousRun)
            ? "static"
            : state.executionSource,
        demoStepIndex: -1,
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
        (state.metrics?.llmCalls ?? null) === (metrics?.llmCalls ?? null) &&
        (state.metrics?.candidatePoolCount ?? null) === (metrics?.candidatePoolCount ?? null) &&
        (state.metrics?.rerankedCount ?? null) === (metrics?.rerankedCount ?? null) &&
        (state.metrics?.generateLatencyMs ?? null) === (metrics?.generateLatencyMs ?? null) &&
        (state.metrics?.citationsCount ?? null) === (metrics?.citationsCount ?? null) &&
        (state.metrics?.advancedRerankerActive ?? null) === (metrics?.advancedRerankerActive ?? null) &&
        (state.metrics?.beforeAfterCandidateMethod ?? null) === (metrics?.beforeAfterCandidateMethod ?? null) &&
        (state.metrics?.beforeAfterFinalMethod ?? null) === (metrics?.beforeAfterFinalMethod ?? null) &&
        (state.metrics?.rankChangesSummary?.promoted ?? null) === (metrics?.rankChangesSummary?.promoted ?? null) &&
        (state.metrics?.rankChangesSummary?.demoted ?? null) === (metrics?.rankChangesSummary?.demoted ?? null) &&
        (state.metrics?.rankChangesSummary?.unchanged ?? null) === (metrics?.rankChangesSummary?.unchanged ?? null) &&
        (state.metrics?.rankChangesSummary?.dropped ?? null) === (metrics?.rankChangesSummary?.dropped ?? null) &&
        (state.metrics?.rankChangesSummary?.added ?? null) === (metrics?.rankChangesSummary?.added ?? null) &&
        (state.metrics?.keywordCandidatesCount ?? null) === (metrics?.keywordCandidatesCount ?? null) &&
        (state.metrics?.semanticCandidatesCount ?? null) === (metrics?.semanticCandidatesCount ?? null) &&
        (state.metrics?.rerankerLatencyMs ?? null) === (metrics?.rerankerLatencyMs ?? null) &&
        (state.metrics?.corpusLatencyMs ?? null) === (metrics?.corpusLatencyMs ?? null) &&
        (state.metrics?.queryTransformLatencyMs ?? null) === (metrics?.queryTransformLatencyMs ?? null) &&
        (state.metrics?.beforeAfterPreview?.length ?? null) === (metrics?.beforeAfterPreview?.length ?? null);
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
          : state.executionSource === "demo" &&
            DEMO_SUPPORTED_STRATEGIES.has(architectureId)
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
