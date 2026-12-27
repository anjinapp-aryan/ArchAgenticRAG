import { create } from "zustand";
import type { GraphPayload } from "@/app/playground/types";
import type {
  CameraPreset,
  ExecutionEvent,
  ExecutionMetricsSnapshot,
  ExecutionSource,
  GraphFilterState,
  GraphSelection,
  PlaybackOutcome,
  PlaybackSpeed,
  PlaybackState,
  RendererMode,
  SelectedComponent,
  VisualizationArchitectureId,
  VisualizationState,
} from "@/app/playground/visualization/types";
import {
  clampStepIndex,
  getNextStepIndex,
  getPrevStepIndex,
} from "../../playground/visualization/playback";

const INITIAL_PLAYBACK: PlaybackState = {
  status: "idle",
  stepIndex: -1,
  totalSteps: 0,
  speed: 1,
};

const INITIAL_GRAPH_FILTERS: GraphFilterState = {
  search: "",
  entityType: "ALL",
  traversedOnly: false,
};

function isSameGraphPayload(
  prev: GraphPayload | null,
  next: GraphPayload | null
): boolean {
  if (prev === next) return true;
  if (prev === null || next === null) return false;
  return (
    prev.cache_key === next.cache_key &&
    prev.cache_hit === next.cache_hit &&
    prev.extractor === next.extractor &&
    prev.model_used === next.model_used &&
    prev.chunks_indexed === next.chunks_indexed &&
    prev.total_nodes === next.total_nodes &&
    prev.total_edges === next.total_edges &&
    prev.nodes.length === next.nodes.length &&
    prev.edges.length === next.edges.length &&
    prev.matched_node_ids.join(",") === next.matched_node_ids.join(",") &&
    prev.traversed_node_ids.join(",") === next.traversed_node_ids.join(",") &&
    prev.query_entities.join(",") === next.query_entities.join(",")
  );
}

function resolveValidGraphSelection(
  selection: GraphSelection | null,
  payload: GraphPayload | null
): GraphSelection | null {
  if (!selection || !payload) return null;
  if (selection.kind === "entity") {
    return payload.nodes.some((n) => n.id === selection.id)
      ? selection
      : null;
  }
  return payload.edges.some(
    (e) => `${e.source}::${e.relation}::${e.target}` === selection.key
  )
    ? selection
    : null;
}

interface VisualizationActions {
  setRendererMode: (mode: RendererMode) => void;
  setExecutionSource: (source: ExecutionSource) => void;
  setDemoStepIndex: (stepIndex: number) => void;
  setArchitectureId: (architectureId: VisualizationArchitectureId) => void;
  setSelected: (selected: SelectedComponent | null) => void;
  setHoveredNodeId: (nodeId: string | null) => void;
  clearHoveredNodeId: (nodeId: string) => void;
  setPlayback: (patch: Partial<PlaybackState>) => void;
  startPlayback: (totalSteps: number) => void;
  pausePlayback: () => void;
  resumePlayback: (totalSteps: number) => void;
  restartPlayback: (totalSteps: number, autoPlay?: boolean) => void;
  seekPlayback: (stepIndex: number, totalSteps: number) => void;
  stepPlayback: (delta: number, totalSteps: number, wrap?: boolean) => void;
  setPlaybackSpeed: (speed: PlaybackSpeed) => void;
  completePlayback: (totalSteps: number) => void;
  syncExecution: (payload: {
    architectureId: VisualizationArchitectureId;
    executionId: string | null;
    isRunning: boolean;
    events: ExecutionEvent[];
    metrics: ExecutionMetricsSnapshot | null;
    graphPayload?: GraphPayload | null;
    executionOutcome?: PlaybackOutcome | null;
  }) => void;
  setGraphSelection: (selection: GraphSelection | null) => void;
  setGraphFilters: (patch: Partial<GraphFilterState>) => void;
  resetGraphFilters: () => void;
  setCameraState: (architectureId: VisualizationArchitectureId, preset: CameraPreset) => void;
  clearCameraState: (architectureId: VisualizationArchitectureId) => void;
  setWebglError: (error: string | null) => void;
  resetSelection: () => void;
}

export type VisualizationStore = VisualizationState & VisualizationActions;

const DEMO_SUPPORTED_STRATEGIES = new Set<VisualizationArchitectureId>([
  "naive",
  "advanced",
  "modular",
  "graph",
  "agentic",
  "multi_agent",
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
  executionOutcome: null,
  metrics: null,
  graphPayload: null,
  graphSelection: null,
  graphFilters: INITIAL_GRAPH_FILTERS,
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
        graphSelection: null,
        executionOutcome: null,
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

  startPlayback: (totalSteps) =>
    set((state) => {
      const safeTotal =
        Number.isFinite(totalSteps) && totalSteps > 0
          ? Math.trunc(totalSteps)
          : 0;
      if (safeTotal <= 0) {
        return {
          playback: {
            ...state.playback,
            status: "idle",
            stepIndex: -1,
            totalSteps: 0,
          },
          demoStepIndex:
            state.executionSource === "demo" ? -1 : state.demoStepIndex,
        };
      }
      const nextStepIndex =
        state.playback.stepIndex >= 0 &&
        state.playback.stepIndex < safeTotal - 1
          ? state.playback.stepIndex
          : 0;
      return {
        playback: {
          ...state.playback,
          status: "playing",
          stepIndex: nextStepIndex,
          totalSteps: safeTotal,
        },
        demoStepIndex:
          state.executionSource === "demo"
            ? nextStepIndex
            : state.demoStepIndex,
      };
    }),

  pausePlayback: () =>
    set((state) => ({
      playback: {
        ...state.playback,
        status:
          state.playback.stepIndex >= 0 || state.playback.totalSteps > 0
            ? "paused"
            : "idle",
      },
    })),

  resumePlayback: (totalSteps) =>
    set((state) => {
      const safeTotal =
        Number.isFinite(totalSteps) && totalSteps > 0
          ? Math.trunc(totalSteps)
          : 0;
      if (safeTotal <= 0) {
        return {
          playback: {
            ...state.playback,
            status: "idle",
            stepIndex: -1,
            totalSteps: 0,
          },
          demoStepIndex:
            state.executionSource === "demo" ? -1 : state.demoStepIndex,
        };
      }
      const nextStepIndex =
        state.playback.stepIndex >= 0 &&
        state.playback.stepIndex < safeTotal - 1
          ? state.playback.stepIndex
          : 0;
      return {
        playback: {
          ...state.playback,
          status: "playing",
          stepIndex: nextStepIndex,
          totalSteps: safeTotal,
        },
        demoStepIndex:
          state.executionSource === "demo"
            ? nextStepIndex
            : state.demoStepIndex,
      };
    }),

  restartPlayback: (totalSteps, autoPlay = true) =>
    set((state) => {
      const safeTotal =
        Number.isFinite(totalSteps) && totalSteps > 0
          ? Math.trunc(totalSteps)
          : 0;
      const nextStepIndex = safeTotal > 0 ? 0 : -1;
      return {
        playback: {
          ...state.playback,
          status:
            safeTotal > 0 ? (autoPlay !== false ? "playing" : "paused") : "idle",
          stepIndex: nextStepIndex,
          totalSteps: safeTotal,
        },
        demoStepIndex:
          state.executionSource === "demo"
            ? nextStepIndex
            : state.demoStepIndex,
      };
    }),

  seekPlayback: (stepIndex, totalSteps) =>
    set((state) => {
      const safeTotal =
        Number.isFinite(totalSteps) && totalSteps > 0
          ? Math.trunc(totalSteps)
          : 0;
      if (safeTotal <= 0) {
        return {
          playback: {
            ...state.playback,
            status: "idle",
            stepIndex: -1,
            totalSteps: 0,
          },
          demoStepIndex:
            state.executionSource === "demo" ? -1 : state.demoStepIndex,
        };
      }
      const nextStepIndex = clampStepIndex(stepIndex, safeTotal);
      return {
        playback: {
          ...state.playback,
          status: state.playback.status === "playing" ? "playing" : "paused",
          stepIndex: nextStepIndex,
          totalSteps: safeTotal,
        },
        demoStepIndex:
          state.executionSource === "demo"
            ? nextStepIndex
            : state.demoStepIndex,
      };
    }),

  stepPlayback: (delta, totalSteps, wrap = false) =>
    set((state) => {
      const safeTotal =
        Number.isFinite(totalSteps) && totalSteps > 0
          ? Math.trunc(totalSteps)
          : 0;
      if (safeTotal <= 0) {
        return {
          playback: {
            ...state.playback,
            status: "idle",
            stepIndex: -1,
            totalSteps: 0,
          },
          demoStepIndex:
            state.executionSource === "demo" ? -1 : state.demoStepIndex,
        };
      }
      const steps = Number.isFinite(delta) ? Math.trunc(delta) : 0;
      let nextStepIndex =
        state.playback.stepIndex >= safeTotal
          ? safeTotal - 1
          : state.playback.stepIndex;
      const loop = Boolean(wrap);
      if (steps > 0) {
        const count = Math.min(steps, safeTotal + 1);
        for (let k = 0; k < count; k += 1) {
          nextStepIndex = getNextStepIndex(nextStepIndex, safeTotal, loop);
        }
      } else if (steps < 0) {
        const count = Math.min(-steps, safeTotal + 1);
        for (let k = 0; k < count; k += 1) {
          nextStepIndex = getPrevStepIndex(nextStepIndex, safeTotal, loop);
        }
      } else {
        nextStepIndex = clampStepIndex(
          nextStepIndex < 0 ? 0 : nextStepIndex,
          safeTotal
        );
      }
      return {
        playback: {
          ...state.playback,
          status: "paused",
          stepIndex: nextStepIndex,
          totalSteps: safeTotal,
        },
        demoStepIndex:
          state.executionSource === "demo"
            ? nextStepIndex
            : state.demoStepIndex,
      };
    }),

  setPlaybackSpeed: (speed) =>
    set((state) => ({
      playback: {
        ...state.playback,
        speed:
          typeof speed === "number" && Number.isFinite(speed) && speed > 0
            ? speed
            : 1,
      },
    })),

  completePlayback: (totalSteps) =>
    set((state) => {
      const safeTotal =
        Number.isFinite(totalSteps) && totalSteps > 0
          ? Math.trunc(totalSteps)
          : 0;
      const nextStepIndex = safeTotal > 0 ? safeTotal - 1 : -1;
      return {
        playback: {
          ...state.playback,
          status: safeTotal > 0 ? "completed" : "idle",
          stepIndex: nextStepIndex,
          totalSteps: safeTotal,
        },
        demoStepIndex:
          state.executionSource === "demo"
            ? nextStepIndex
            : state.demoStepIndex,
      };
    }),

  syncExecution: ({
    architectureId,
    executionId,
    isRunning,
    events,
    metrics,
    graphPayload = null,
    executionOutcome,
  }) =>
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
        (state.metrics?.beforeAfterPreview?.length ?? null) === (metrics?.beforeAfterPreview?.length ?? null) &&
        (state.metrics?.graphNodesCount ?? null) === (metrics?.graphNodesCount ?? null) &&
        (state.metrics?.graphEdgesCount ?? null) === (metrics?.graphEdgesCount ?? null) &&
        (state.metrics?.graphChunksIndexed ?? null) === (metrics?.graphChunksIndexed ?? null) &&
        (state.metrics?.graphCacheHit ?? null) === (metrics?.graphCacheHit ?? null) &&
        (state.metrics?.graphExtractor ?? null) === (metrics?.graphExtractor ?? null) &&
        (state.metrics?.graphQueryEntitiesCount ?? null) === (metrics?.graphQueryEntitiesCount ?? null) &&
        (state.metrics?.graphMatchedSeedsCount ?? null) === (metrics?.graphMatchedSeedsCount ?? null) &&
        (state.metrics?.graphTraversedNodesCount ?? null) === (metrics?.graphTraversedNodesCount ?? null) &&
        (state.metrics?.graphTraversedEdgesCount ?? null) === (metrics?.graphTraversedEdgesCount ?? null) &&
        (state.metrics?.graphIndexLatencyMs ?? null) === (metrics?.graphIndexLatencyMs ?? null) &&
        (state.metrics?.graphCommunityCount ?? null) === (metrics?.graphCommunityCount ?? null) &&
        (state.metrics?.agenticIterations ?? null) === (metrics?.agenticIterations ?? null) &&
        (state.metrics?.agenticRetrievalAttempts ?? null) === (metrics?.agenticRetrievalAttempts ?? null) &&
        (state.metrics?.agenticRewriteCount ?? null) === (metrics?.agenticRewriteCount ?? null) &&
        (state.metrics?.agenticGuardrailStops ?? null) === (metrics?.agenticGuardrailStops ?? null) &&
        (state.metrics?.agenticErrorCount ?? null) === (metrics?.agenticErrorCount ?? null) &&
        (state.metrics?.agenticExecutedNodesCount ?? null) === (metrics?.agenticExecutedNodesCount ?? null) &&
        (state.metrics?.agenticDecisionLatencyMs ?? null) === (metrics?.agenticDecisionLatencyMs ?? null) &&
        (state.metrics?.agenticSelectedStrategy ?? null) === (metrics?.agenticSelectedStrategy ?? null) &&
        (state.metrics?.agenticLatestGradeScore ?? null) === (metrics?.agenticLatestGradeScore ?? null) &&
        (state.metrics?.agenticTerminationReason ?? null) === (metrics?.agenticTerminationReason ?? null) &&
        (state.metrics?.agenticDirectAnswer ?? null) === (metrics?.agenticDirectAnswer ?? null) &&
        (state.metrics?.agenticToolCallCount ?? null) === (metrics?.agenticToolCallCount ?? null);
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
      const sameGraph = isSameGraphPayload(state.graphPayload, graphPayload);
      const isNewRun = state.executionId !== executionId;
      const nextExecutionOutcome: PlaybackOutcome | null = isRunning
        ? null
        : executionOutcome !== undefined
        ? executionOutcome
        : null;
      const nextExecutionSource: ExecutionSource = isRunning
        ? "real"
        : isNewRun
        ? events.length > 0 ||
          metrics !== null ||
          nextExecutionOutcome !== null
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
        (state.executionOutcome ?? null) === nextExecutionOutcome &&
        sameEvents &&
        sameMetrics &&
        sameGraph;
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

      const nextGraphSelection = sameGraph
        ? state.graphSelection
        : isRunning && isNewRun
        ? resolveValidGraphSelection(state.graphSelection, graphPayload)
        : resolveValidGraphSelection(state.graphSelection, graphPayload);

      return {
        architectureId,
        executionSource: nextExecutionSource,
        demoStepIndex: nextExecutionSource === "real" ? -1 : state.demoStepIndex,
        executionId,
        isRunning,
        events,
        executionOutcome: nextExecutionOutcome,
        metrics,
        graphPayload,
        graphSelection: nextGraphSelection,
        playback: nextPlayback,
      };
    }),

  setGraphSelection: (graphSelection) => set({ graphSelection }),

  setGraphFilters: (patch) =>
    set((state) => ({
      graphFilters: { ...state.graphFilters, ...patch },
    })),

  resetGraphFilters: () => set({ graphFilters: INITIAL_GRAPH_FILTERS }),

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

  resetSelection: () =>
    set({ selected: null, hoveredNodeId: null, graphSelection: null }),
}));
