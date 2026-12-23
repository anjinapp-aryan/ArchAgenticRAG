import { create } from "zustand";
import type { StrategyId } from "@/app/playground/types";
import type {
  CameraPreset,
  ExecutionEvent,
  ExecutionMetricsSnapshot,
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
  setArchitectureId: (architectureId: StrategyId) => void;
  setSelected: (selected: SelectedComponent | null) => void;
  setHoveredNodeId: (nodeId: string | null) => void;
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

  setArchitectureId: (architectureId) =>
    set((state) =>
      state.architectureId === architectureId
        ? state
        : {
            architectureId,
            selected: null,
            hoveredNodeId: null,
          }
    ),

  setSelected: (selected) => set({ selected }),

  setHoveredNodeId: (hoveredNodeId) => set({ hoveredNodeId }),

  setPlayback: (patch) =>
    set((state) => ({
      playback: { ...state.playback, ...patch },
    })),

  syncExecution: ({ architectureId, executionId, isRunning, events, metrics }) =>
    set((state) => {
      const sameMetrics =
        (state.metrics?.totalLatencyMs ?? null) === (metrics?.totalLatencyMs ?? null) &&
        (state.metrics?.chunksCount ?? null) === (metrics?.chunksCount ?? null) &&
        (state.metrics?.recallAtK ?? null) === (metrics?.recallAtK ?? null) &&
        (state.metrics?.mrr ?? null) === (metrics?.mrr ?? null) &&
        (state.metrics?.ndcgAtK ?? null) === (metrics?.ndcgAtK ?? null) &&
        (state.metrics?.totalTokens ?? null) === (metrics?.totalTokens ?? null) &&
        (state.metrics?.estimatedCostUsd ?? null) === (metrics?.estimatedCostUsd ?? null) &&
        (state.metrics?.llmCalls ?? null) === (metrics?.llmCalls ?? null);
      const sameRun =
        state.executionId === executionId &&
        state.isRunning === isRunning &&
        state.architectureId === architectureId &&
        state.events.length === events.length &&
        sameMetrics;
      if (sameRun) {
        return state;
      }

      const isNewRun = state.executionId !== executionId;
      const nextPlayback: PlaybackState = isRunning
        ? { status: "playing", stepIndex: -1, totalSteps: events.length, speed: state.playback.speed }
        : isNewRun
        ? {
            status: events.length > 0 ? "completed" : "idle",
            stepIndex: events.length > 0 ? events.length - 1 : -1,
            totalSteps: events.length,
            speed: state.playback.speed,
          }
        : { ...state.playback, totalSteps: events.length };

      return {
        architectureId,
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
