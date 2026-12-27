"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Bot,
  Box,
  Clock,
  Crosshair,
  GitBranch,
  Info,
  Maximize2,
  Network,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { GraphPayload, TraceEvent } from "../../types";
import type {
  NormalizedPlaybackEvent,
  PlaybackTimeline,
} from "../../visualization/playback";
import type {
  CameraPreset,
  ExecutionMetricsSnapshot,
  ExecutionSource,
  GraphFilterState,
  GraphSelection,
  LaneId,
  PlaybackState,
  PlaybackStatus,
  VisualizationPlan,
} from "../../visualization/types";
import {
  ADVANCED_RAG_CAMERA_PRESETS,
  AGENTIC_FIXED_ACTIONS,
  AGENTIC_RAG_CAMERA_PRESETS,
  buildAdvancedDemoSteps,
  buildAgenticDemoSteps,
  buildGraphDemoSteps,
  buildModularDemoSteps,
  buildMultiAgentDemoSteps,
  colorForGraphEntityType,
  computeDefaultCameraPreset,
  computeDeterministicGraphLayout3d,
  DEMO_GRAPH_PAYLOAD,
  detectWebGLSupport,
  filterGraphElements,
  getAgenticRecursionLimit,
  getCategoryColor,
  getGraphEdgeKey,
  getStatusColor,
  GRAPH_KG_ARENA_CENTER,
  GRAPH_RAG_CAMERA_PRESETS,
  JINA_RERANKER_MODEL_ID,
  LANE_COLORS,
  LANE_LABELS,
  MODULAR_BAY_LABELS,
  MODULAR_MODULE_COLORS,
  MODULAR_RAG_CAMERA_PRESETS,
  MULTI_AGENT_CAMERA_PRESETS,
  NAIVE_RAG_CAMERA_PRESETS,
  NAIVE_RAG_DEMO_STEPS,
  normalizeAgenticConfig,
  normalizeGraphConfig,
  normalizeModularConfig,
  parseDocIdsFromChunkIds,
  reconstructAgenticStateFromTrace,
  STATIC_GRAPH_PREVIEW_PAYLOAD,
  type AgenticDemoStep,
  type GraphDemoPhase,
  type GraphDemoStep,
} from "../../visualization/plans";
import { RagScene3D } from "./rag-scene-3d";
import { Scene3DErrorBoundary } from "./scene-3d-error-boundary";

type NaiveCameraPresetKey = keyof typeof NAIVE_RAG_CAMERA_PRESETS;
type AdvancedCameraPresetKey = keyof typeof ADVANCED_RAG_CAMERA_PRESETS;
type ModularCameraPresetKey = keyof typeof MODULAR_RAG_CAMERA_PRESETS;
type GraphCameraPresetKey = keyof typeof GRAPH_RAG_CAMERA_PRESETS;
type AgenticCameraPresetKey = keyof typeof AGENTIC_RAG_CAMERA_PRESETS;
type MultiAgentCameraPresetKey = keyof typeof MULTI_AGENT_CAMERA_PRESETS;
type ModularModuleGroupKey = keyof typeof MODULAR_BAY_LABELS;
type CameraPresetKey =
  | NaiveCameraPresetKey
  | AdvancedCameraPresetKey
  | ModularCameraPresetKey
  | GraphCameraPresetKey
  | AgenticCameraPresetKey
  | MultiAgentCameraPresetKey;

const MODULAR_COMPAT_WARNING_NODE_IDS = new Set([
  "query_transform",
  "reranker",
  "context_builder",
  "hybrid_retriever",
]);

const LANE_SHORT_LABELS: Record<LaneId, string> = {
  indexing: "Offline Indexing",
  query: "Online Query",
  shared: "Hybrid / RRF",
  keyword: "Keyword (BM25)",
  semantic: "Semantic (Vector)",
  optional: "Optional / Exp.",
};

function getLaneShortLabel(
  lane: LaneId,
  isAdvanced3d: boolean,
  isModular3d = false
): string {
  if (lane === "shared") {
    if (isModular3d) return "Embedding / Hybrid";
    if (!isAdvanced3d) return "Shared Bi-Encoder";
  }
  return LANE_SHORT_LABELS[lane];
}

const MODULAR_CONFIG_STATUS_STYLES: Record<
  string,
  { label: string; className: string }
> = {
  default: {
    label: "Default",
    className: "border-slate-600/70 bg-slate-800/80 text-slate-300",
  },
  configured: {
    label: "Configured",
    className: "border-cyan-500/40 bg-cyan-500/10 text-cyan-300",
  },
  fixed: {
    label: "Fixed",
    className: "border-slate-700 bg-slate-900 text-slate-400",
  },
  disabled: {
    label: "Disabled",
    className: "border-slate-600/70 bg-slate-800/80 text-slate-400",
  },
  experimental: {
    label: "Experimental",
    className: "border-amber-500/50 bg-amber-500/15 text-amber-300",
  },
};

function getModularConfigStatusDisplay(status: string): {
  label: string;
  className: string;
} {
  const normalized = status.trim().toLowerCase();
  if (normalized in MODULAR_CONFIG_STATUS_STYLES) {
    return MODULAR_CONFIG_STATUS_STYLES[normalized];
  }
  return {
    label: status.charAt(0).toUpperCase() + status.slice(1),
    className: "border-slate-700 bg-slate-900 text-slate-300",
  };
}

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

const ADVANCED_CAMERA_PRESET_ITEMS: {
  key: AdvancedCameraPresetKey;
  label: string;
  ariaLabel: string;
}[] = [
  { key: "full", label: "Full", ariaLabel: "Focus full Advanced RAG architecture" },
  { key: "queryTransform", label: "Query Transform", ariaLabel: "Focus query transform pass-through" },
  { key: "keyword", label: "Keyword (BM25)", ariaLabel: "Focus BM25 keyword retrieval lane" },
  { key: "semantic", label: "Semantic (Vector)", ariaLabel: "Focus dense vector semantic lane" },
  { key: "rrf", label: "Hybrid / RRF", ariaLabel: "Focus hybrid convergence and RRF fusion" },
  { key: "rerank", label: "Reranking", ariaLabel: "Focus optional cross-encoder reranker" },
  { key: "contextGen", label: "Context & Gen", ariaLabel: "Focus context assembly and generation" },
];

const MODULAR_CAMERA_PRESET_ITEMS: {
  key: ModularCameraPresetKey;
  label: string;
  ariaLabel: string;
}[] = [
  { key: "full", label: "Full", ariaLabel: "Focus full Modular RAG architecture" },
  { key: "ingestion", label: "Ingestion", ariaLabel: "Focus input and ingestion bay" },
  { key: "embedding", label: "Embedding", ariaLabel: "Focus embedding and indexing bay" },
  { key: "query", label: "Query", ariaLabel: "Focus query processing bay" },
  { key: "retrieval", label: "Retrieval Bay", ariaLabel: "Focus swappable retrieval bay" },
  { key: "reranking", label: "Reranking", ariaLabel: "Focus optional reranking bay" },
  { key: "contextGen", label: "Context & Gen", ariaLabel: "Focus context builder and generation bay" },
];

const MODULAR_LEGEND_ITEMS: { group: ModularModuleGroupKey; label: string }[] = [
  { group: "ingestion", label: "Ingestion" },
  { group: "embedding", label: "Embedding" },
  { group: "query", label: "Query" },
  { group: "retrieval", label: "Retrieval" },
  { group: "reranking", label: "Reranking" },
  { group: "context_generation", label: "Context/Gen" },
];

const GRAPH_CAMERA_PRESET_ITEMS: {
  key: GraphCameraPresetKey;
  label: string;
  ariaLabel: string;
}[] = [
  { key: "full", label: "Full Graph", ariaLabel: "Focus full Graph RAG architecture" },
  { key: "graph", label: "Knowledge Graph", ariaLabel: "Focus central Knowledge Graph arena" },
  { key: "construction", label: "Graph Construction", ariaLabel: "Focus offline graph construction lane" },
  { key: "extraction", label: "Entity & Relation", ariaLabel: "Focus entity and relation extraction stage" },
  { key: "retrieval", label: "Query Retrieval", ariaLabel: "Focus online query retrieval lane" },
  { key: "contextGen", label: "Context & Gen", ariaLabel: "Focus context assembly and generation" },
];

const AGENTIC_CAMERA_PRESET_ITEMS: {
  key: AgenticCameraPresetKey;
  label: string;
  ariaLabel: string;
}[] = [
  { key: "full", label: "Full StateGraph", ariaLabel: "Focus full Agentic RAG StateGraph" },
  { key: "orchestrator", label: "Orchestrator", ariaLabel: "Focus entry and QueryAnalysis orchestrator" },
  { key: "loop", label: "Retry Loop", ariaLabel: "Focus bounded retrieval retry loop" },
  { key: "strategy", label: "Strategy Hub", ariaLabel: "Focus fixed strategy action hub" },
  { key: "guardrails", label: "Guardrails", ariaLabel: "Focus loop guard and final generation" },
  { key: "direct", label: "Direct Path", ariaLabel: "Focus direct answer shortcut" },
];

const MULTI_AGENT_CAMERA_PRESET_ITEMS: {
  key: MultiAgentCameraPresetKey;
  label: string;
  ariaLabel: string;
}[] = [
  { key: "full", label: "Full Coordinator", ariaLabel: "Focus full Multi-Agent Coordinator topology" },
  { key: "coordinator", label: "Coordinator", ariaLabel: "Focus root Coordinator and Planner" },
  { key: "workers", label: "Specialists", ariaLabel: "Focus delegated child specialists" },
  { key: "approval", label: "Approval Gate", ariaLabel: "Focus runtime approval and tool boundary" },
  { key: "aggregation", label: "Aggregator", ariaLabel: "Focus verifier and versioned result aggregation" },
];

const AGENTIC_ROUTER_NODE_IDS = new Set([
  "analyze",
  "grade_evidence",
  "rewrite_query",
  "loop_guard",
]);

function deriveObservedAgenticEdgeIds(events: TraceEvent[]): Set<string> {
  const observed = new Set<string>();
  if (events.length === 0) return observed;

  const hasAnalyze = events.some((e) => e.step === "analyze");
  const hasDirect = events.some(
    (e) => e.step === "direct_answer" || (e.step === "analyze" && e.decision === "DIRECT")
  );
  const hasSelect = events.some(
    (e) => e.step === "select_strategy" || (e.step === "analyze" && e.decision === "RETRIEVE")
  );
  const hasRetrieve = events.some((e) => e.step === "retrieve");
  const hasGrade = events.some((e) => e.step === "grade_evidence");
  const hasSufficient = events.some(
    (e) => e.step === "grade_evidence" && e.decision === "SUFFICIENT"
  );
  const hasRewrite = events.some((e) => e.step === "rewrite_query");
  const hasRewriteRetry = events.some(
    (e) => e.step === "rewrite_query" && e.status === "retried"
  );
  const hasRewriteAbort = events.some(
    (e) =>
      e.step === "rewrite_query" &&
      (e.decision === "CALL_BUDGET" ||
        e.decision === "LOOP_DETECTED" ||
        e.decision === "STOP" ||
        e.status === "error")
  );
  const hasLoopGuard = events.some(
    (e) => e.step === "loop_guard" || e.step === "budget_guard"
  );
  const hasGenerate = events.some((e) => e.step === "generate");
  const hasDirectTimeout = events.some(
    (e) => e.step === "grade_evidence" && e.decision === "TIMEOUT_STOP"
  );

  if (hasAnalyze) observed.add("corpus_loader->analyze");
  if (hasDirect) observed.add("analyze->direct_answer");
  if (hasSelect) observed.add("analyze->select_strategy");
  if (hasRetrieve) observed.add("select_strategy->retrieve");
  if (hasGrade) observed.add("retrieve->grade_evidence");
  if ((hasSufficient || hasDirectTimeout) && hasGenerate)
    observed.add("grade_evidence->generate");
  if (hasRewrite) observed.add("grade_evidence->rewrite_query");
  if (hasLoopGuard) observed.add("grade_evidence->loop_guard");
  if (hasLoopGuard && hasGenerate) observed.add("loop_guard->generate");
  if (hasRewriteRetry) observed.add("rewrite_query->select_strategy");
  if (hasRewriteAbort && hasGenerate) observed.add("rewrite_query->generate");

  return observed;
}

interface Scene3DViewportProps {
  plan: VisualizationPlan;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  hoveredNodeId: string | null;
  activeNodeIds: string[];
  activeEdgeIds?: string[];
  completedNodeIds?: string[];
  completedEdgeIds?: string[];
  failedNodeIds?: string[];
  isRunning: boolean;
  executionError?: string | null;
  playback: PlaybackState;
  playbackTimeline?: PlaybackTimeline | null;
  currentPlaybackEvent?: NormalizedPlaybackEvent | null;
  effectivePlaybackStatus?: PlaybackStatus;
  isPlaybackPlaying?: boolean;
  playbackSpeed?: number;
  metrics: ExecutionMetricsSnapshot | null;
  savedCameraPreset?: CameraPreset;
  executionSource?: ExecutionSource;
  hasRealRun?: boolean;
  demoStepIndex?: number;
  isDemoPlaying?: boolean;
  demoActiveNodeIds?: string[];
  demoActiveEdgeIds?: string[];
  graphPayload?: GraphPayload | null;
  demoGraphPhase?: GraphDemoPhase;
  graphSelection?: GraphSelection | null;
  hoveredGraphEntityId?: string | null;
  graphFilters?: GraphFilterState;
  trace?: TraceEvent[];
  query?: string;
  effectiveQueries?: string[];
  onSeekPlayback?: (stepIndex: number) => void;
  onSelectTimelineStep?: (stepIndex: number, nodeId: string) => void;
  onSetExecutionSource?: (source: ExecutionSource) => void;
  onStepDemo?: (delta: number) => void;
  onToggleDemoPlay?: () => void;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onHoverNode: (nodeId: string | null) => void;
  onHoverEnd?: (nodeId: string) => void;
  onSelectGraphEntity?: (id: string) => void;
  onSelectGraphEdge?: (key: string) => void;
  onHoverGraphEntity?: (id: string | null) => void;
  onSetGraphFilters?: (patch: Partial<GraphFilterState>) => void;
  onResetGraphFilters?: () => void;
  onDeselect: () => void;
  onCameraChange: (preset: CameraPreset) => void;
  onFallbackTo2D: (reason?: string) => void;
  onToggleAdvancedReranker?: (enabled: boolean) => void;
}

export function Scene3DViewport({
  plan,
  selectedNodeId,
  selectedEdgeId,
  hoveredNodeId,
  activeNodeIds,
  activeEdgeIds = [],
  completedNodeIds = [],
  completedEdgeIds = [],
  failedNodeIds = [],
  isRunning,
  executionError = null,
  playback,
  playbackTimeline = null,
  currentPlaybackEvent = null,
  effectivePlaybackStatus,
  isPlaybackPlaying: isPlaybackPlayingProp,
  playbackSpeed: playbackSpeedProp,
  metrics,
  savedCameraPreset,
  executionSource = "static",
  hasRealRun = false,
  demoStepIndex = -1,
  demoActiveNodeIds = [],
  demoActiveEdgeIds = [],
  graphPayload = null,
  demoGraphPhase = "all",
  graphSelection = null,
  hoveredGraphEntityId = null,
  graphFilters = { search: "", entityType: "ALL", traversedOnly: false },
  trace = [],
  query = "",
  effectiveQueries = [],
  onSeekPlayback,
  onSelectTimelineStep,
  onSetExecutionSource,
  onSelectNode,
  onSelectEdge,
  onHoverNode,
  onHoverEnd,
  onSelectGraphEntity,
  onSelectGraphEdge,
  onHoverGraphEntity,
  onSetGraphFilters,
  onResetGraphFilters,
  onDeselect,
  onCameraChange,
  onFallbackTo2D,
  onToggleAdvancedReranker,
}: Scene3DViewportProps) {
  const isNaive3d = plan.source === "naive-3d";
  const isAdvanced3d = plan.source === "advanced-3d";
  const isModular3d = plan.source === "modular-3d";
  const isGraph3d = plan.source === "graph-3d";
  const isAgentic3d = plan.source === "agentic-3d";
  const isMultiAgent3d = plan.source === "multi-agent-3d";
  const isDemoCapable =
    isNaive3d || isAdvanced3d || isModular3d || isGraph3d || isAgentic3d || isMultiAgent3d;
  const advancedRerankerEnabled = plan.advancedConfig?.useReranker ?? true;
  const normalizedModularConfig = useMemo(
    () => (isModular3d ? normalizeModularConfig(plan.modularConfig) : null),
    [isModular3d, plan.modularConfig]
  );
  const normalizedGraphConfig = useMemo(
    () => (isGraph3d ? normalizeGraphConfig(plan.graphConfig) : null),
    [isGraph3d, plan.graphConfig]
  );
  const normalizedAgenticConfig = useMemo(
    () => (isAgentic3d ? normalizeAgenticConfig(plan.agenticConfig) : null),
    [isAgentic3d, plan.agenticConfig]
  );

  const effectiveGraphPayload = useMemo(() => {
    if (!isGraph3d) return null;
    if (executionSource === "real") return graphPayload;
    if (executionSource === "demo") return DEMO_GRAPH_PAYLOAD;
    return STATIC_GRAPH_PREVIEW_PAYLOAD;
  }, [isGraph3d, executionSource, graphPayload]);

  const graphFilterResult = useMemo(() => {
    if (!effectiveGraphPayload) {
      return {
        visibleNodeIds: new Set<string>(),
        visibleEdgeKeys: new Set<string>(),
        presentTypes: [] as string[],
      };
    }
    return filterGraphElements(effectiveGraphPayload, graphFilters);
  }, [effectiveGraphPayload, graphFilters]);

  const defaultCameraPreset = useMemo(
    () =>
      isNaive3d
        ? NAIVE_RAG_CAMERA_PRESETS.full
        : isAdvanced3d
        ? ADVANCED_RAG_CAMERA_PRESETS.full
        : isModular3d
        ? MODULAR_RAG_CAMERA_PRESETS.full
        : isGraph3d
        ? GRAPH_RAG_CAMERA_PRESETS.full
        : isAgentic3d
        ? AGENTIC_RAG_CAMERA_PRESETS.full
        : isMultiAgent3d
        ? MULTI_AGENT_CAMERA_PRESETS.full
        : computeDefaultCameraPreset(plan.nodes),
    [isNaive3d, isAdvanced3d, isModular3d, isGraph3d, isAgentic3d, isMultiAgent3d, plan.nodes]
  );

  const [webglStatus, setWebglStatus] = useState<{
    checked: boolean;
    supported: boolean;
    reason?: string;
  }>({ checked: false, supported: true });
  const [contextError, setContextError] = useState<string | null>(null);
  const [transitionCounter, setTransitionCounter] = useState<number>(0);
  const [activePresetKey, setActivePresetKey] =
    useState<CameraPresetKey | null>(isDemoCapable ? "full" : null);
  const [targetCameraPreset, setTargetCameraPreset] = useState<CameraPreset>(
    () =>
      isNaive3d
        ? NAIVE_RAG_CAMERA_PRESETS.full
        : isAdvanced3d
        ? ADVANCED_RAG_CAMERA_PRESETS.full
        : isModular3d
        ? MODULAR_RAG_CAMERA_PRESETS.full
        : isGraph3d
        ? GRAPH_RAG_CAMERA_PRESETS.full
        : isAgentic3d
        ? AGENTIC_RAG_CAMERA_PRESETS.full
        : isMultiAgent3d
        ? MULTI_AGENT_CAMERA_PRESETS.full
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
    setActivePresetKey(isDemoCapable ? (savedCameraPreset ? null : "full") : null);
    // Only reset preset pill highlight when switching architecture topology.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.architectureId, isNaive3d, isAdvanced3d, isModular3d, isGraph3d, isAgentic3d, isMultiAgent3d]);

  // Capture initial preset cleanly per architecture without re-reading on drag-end.
  const initialCameraPreset = useMemo(
    () => savedCameraPreset ?? defaultCameraPreset,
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

  const demoSteps = useMemo(() => {
    if (isMultiAgent3d) return buildMultiAgentDemoSteps();
    if (isAgentic3d) return buildAgenticDemoSteps(plan.agenticConfig);
    if (isGraph3d) return buildGraphDemoSteps(plan.graphConfig);
    if (isModular3d) return buildModularDemoSteps(plan.modularConfig);
    if (isAdvanced3d) return buildAdvancedDemoSteps(plan.advancedConfig);
    if (isNaive3d) return NAIVE_RAG_DEMO_STEPS;
    return [];
  }, [
    isMultiAgent3d,
    isAgentic3d,
    isGraph3d,
    isModular3d,
    isAdvanced3d,
    isNaive3d,
    plan.agenticConfig,
    plan.graphConfig,
    plan.modularConfig,
    plan.advancedConfig,
  ]);

  const resolvedPlaybackStatus = effectivePlaybackStatus ?? playback.status;
  const isPlaybackPlaying =
    isPlaybackPlayingProp ?? resolvedPlaybackStatus === "playing";
  const resolvedPlaybackSpeed = playbackSpeedProp ?? playback.speed;

  const resolvedActiveNodeIds = useMemo(
    () =>
      activeNodeIds.length > 0
        ? activeNodeIds
        : currentPlaybackEvent?.activeNodeIds ?? [],
    [activeNodeIds, currentPlaybackEvent]
  );

  const resolvedActiveEdgeIds = useMemo(
    () =>
      activeEdgeIds.length > 0
        ? activeEdgeIds
        : currentPlaybackEvent?.activeEdgeIds ?? [],
    [activeEdgeIds, currentPlaybackEvent]
  );

  const resolvedCompletedNodeIds = useMemo(
    () =>
      completedNodeIds.length > 0
        ? completedNodeIds
        : currentPlaybackEvent?.completedNodeIds ?? [],
    [completedNodeIds, currentPlaybackEvent]
  );

  const resolvedCompletedEdgeIds = useMemo(
    () =>
      completedEdgeIds.length > 0
        ? completedEdgeIds
        : currentPlaybackEvent?.completedEdgeIds ?? [],
    [completedEdgeIds, currentPlaybackEvent]
  );

  const resolvedFailedNodeIds = useMemo(
    () =>
      failedNodeIds.length > 0
        ? failedNodeIds
        : currentPlaybackEvent?.failedNodeIds ?? [],
    [failedNodeIds, currentPlaybackEvent]
  );

  const activeDemoStep = useMemo(() => {
    if (executionSource !== "demo" || !isDemoCapable || demoSteps.length === 0) {
      return null;
    }
    const total = demoSteps.length;
    const candidate =
      typeof currentPlaybackEvent?.sequenceNumber === "number"
        ? currentPlaybackEvent.sequenceNumber
        : playback.stepIndex >= 0 && playback.stepIndex < total
        ? playback.stepIndex
        : demoStepIndex >= 0 && demoStepIndex < total
        ? demoStepIndex
        : 0;
    const idx = Math.max(0, Math.min(total - 1, candidate));
    return { idx, total, step: demoSteps[idx] };
  }, [
    executionSource,
    isDemoCapable,
    demoSteps,
    currentPlaybackEvent?.sequenceNumber,
    playback.stepIndex,
    demoStepIndex,
  ]);

  const agenticActiveStepIndex = useMemo(() => {
    if (executionSource !== "real") return undefined;
    if (typeof currentPlaybackEvent?.sequenceNumber === "number") {
      return currentPlaybackEvent.sequenceNumber;
    }
    if (
      (resolvedPlaybackStatus === "playing" ||
        resolvedPlaybackStatus === "paused" ||
        resolvedPlaybackStatus === "completed") &&
      playback.stepIndex >= 0
    ) {
      return playback.stepIndex;
    }
    return undefined;
  }, [
    executionSource,
    currentPlaybackEvent?.sequenceNumber,
    resolvedPlaybackStatus,
    playback.stepIndex,
  ]);

  const handleTimelineItemClick = useCallback(
    (stepIndex: number, nodeId: string) => {
      if (onSeekPlayback) {
        onSeekPlayback(stepIndex);
        onSelectNode(nodeId);
        return;
      }
      onSelectTimelineStep?.(stepIndex, nodeId);
    },
    [onSeekPlayback, onSelectNode, onSelectTimelineStep]
  );

  const agenticReconstructedState = useMemo(
    () =>
      isAgentic3d
        ? reconstructAgenticStateFromTrace(
            query ?? "",
            trace ?? [],
            effectiveQueries ?? [],
            executionError ?? null,
            metrics,
            plan.agenticConfig,
            agenticActiveStepIndex
          )
        : null,
    [
      isAgentic3d,
      query,
      trace,
      effectiveQueries,
      executionError,
      metrics,
      plan.agenticConfig,
      agenticActiveStepIndex,
    ]
  );

  const agenticDemoState = useMemo(
    () =>
      isAgentic3d && executionSource === "demo" && activeDemoStep
        ? (activeDemoStep.step as AgenticDemoStep).stateSnapshot
        : null,
    [isAgentic3d, executionSource, activeDemoStep]
  );

  const agenticTraceSlice = useMemo<TraceEvent[]>(() => {
    if (!isAgentic3d) return [];
    if (executionSource === "demo" && activeDemoStep) {
      return demoSteps
        .slice(0, activeDemoStep.idx + 1)
        .map((step) => (step as AgenticDemoStep).traceEvent);
    }
    if (executionSource === "real") {
      if (typeof agenticActiveStepIndex === "number") {
        return trace.slice(0, agenticActiveStepIndex + 1);
      }
      return trace;
    }
    return [];
  }, [
    isAgentic3d,
    executionSource,
    activeDemoStep,
    demoSteps,
    agenticActiveStepIndex,
    trace,
  ]);

  const agenticObservedEdgeIds = useMemo(() => {
    if (!isAgentic3d) return new Set<string>();
    if (executionSource === "demo" && activeDemoStep) {
      const ids = new Set<string>();
      for (let i = 0; i <= activeDemoStep.idx; i += 1) {
        for (const edgeId of demoSteps[i]?.activeEdgeIds ?? []) {
          ids.add(edgeId);
        }
      }
      return ids;
    }
    if (executionSource === "real") {
      return deriveObservedAgenticEdgeIds(agenticTraceSlice);
    }
    return new Set<string>();
  }, [
    isAgentic3d,
    executionSource,
    activeDemoStep,
    demoSteps,
    agenticTraceSlice,
  ]);

  const effectiveDemoGraphPhase: GraphDemoPhase =
    isGraph3d && executionSource === "demo" && activeDemoStep
      ? ((activeDemoStep.step as GraphDemoStep).graphPhase ?? "all")
      : demoGraphPhase;

  const selectedGraphEntity = useMemo(() => {
    if (!isGraph3d || !effectiveGraphPayload || graphSelection?.kind !== "entity") {
      return null;
    }
    return effectiveGraphPayload.nodes.find((n) => n.id === graphSelection.id) ?? null;
  }, [isGraph3d, effectiveGraphPayload, graphSelection]);

  const selectedGraphEdge = useMemo(() => {
    if (!isGraph3d || !effectiveGraphPayload || graphSelection?.kind !== "edge") {
      return null;
    }
    return (
      effectiveGraphPayload.edges.find(
        (e) => getGraphEdgeKey(e) === graphSelection.key
      ) ?? null
    );
  }, [isGraph3d, effectiveGraphPayload, graphSelection]);

  const graphNodeLabelById = useMemo(() => {
    const map: Record<string, string> = {};
    if (effectiveGraphPayload) {
      for (const n of effectiveGraphPayload.nodes) {
        map[n.id] = n.label;
      }
    }
    return map;
  }, [effectiveGraphPayload]);

  const selectedGraphEntityEdges = useMemo(() => {
    if (!selectedGraphEntity || !effectiveGraphPayload) {
      return { incoming: [], outgoing: [] };
    }
    return {
      incoming: effectiveGraphPayload.edges.filter(
        (e) => e.target === selectedGraphEntity.id
      ),
      outgoing: effectiveGraphPayload.edges.filter(
        (e) => e.source === selectedGraphEntity.id
      ),
    };
  }, [selectedGraphEntity, effectiveGraphPayload]);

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

  const handleApplyCameraPreset = (key: CameraPresetKey) => {
    const preset = isMultiAgent3d
      ? MULTI_AGENT_CAMERA_PRESETS[key as MultiAgentCameraPresetKey]
      : isAgentic3d
      ? AGENTIC_RAG_CAMERA_PRESETS[key as AgenticCameraPresetKey]
      : isGraph3d
      ? GRAPH_RAG_CAMERA_PRESETS[key as GraphCameraPresetKey]
      : isModular3d
      ? MODULAR_RAG_CAMERA_PRESETS[key as ModularCameraPresetKey]
      : isAdvanced3d
      ? ADVANCED_RAG_CAMERA_PRESETS[key as AdvancedCameraPresetKey]
      : NAIVE_RAG_CAMERA_PRESETS[key as NaiveCameraPresetKey];
    if (!preset) return;
    setActivePresetKey(key);
    setTargetCameraPreset(preset);
    setTransitionCounter((prev) => prev + 1);
  };

  const handleFocusGraphEntity = useCallback(
    (entityId: string) => {
      if (!effectiveGraphPayload) return;
      const layout = computeDeterministicGraphLayout3d(
        effectiveGraphPayload,
        GRAPH_KG_ARENA_CENTER
      );
      const pos = layout.positions[entityId];
      if (!pos) return;
      setActivePresetKey(null);
      setTargetCameraPreset({
        position: [pos[0] + 2.2, pos[1] + 2.6, pos[2] + 3.6],
        target: [pos[0], pos[1], pos[2]],
      });
      setTransitionCounter((prev) => prev + 1);
    },
    [effectiveGraphPayload]
  );

  const handleResetCamera = () => {
    setActivePresetKey(isDemoCapable ? "full" : null);
    setTargetCameraPreset(defaultCameraPreset);
    setTransitionCounter((prev) => prev + 1);
  };

  const handleFitScene = () => {
    if (selectedGraphEntity) {
      handleFocusGraphEntity(selectedGraphEntity.id);
      return;
    }
    if (selectedNode) {
      setActivePresetKey(null);
      setTargetCameraPreset(computeDefaultCameraPreset([selectedNode]));
    } else {
      setActivePresetKey(isDemoCapable ? "full" : null);
      setTargetCameraPreset(defaultCameraPreset);
    }
    setTransitionCounter((prev) => prev + 1);
  };

  const selectedNodeStatusDisplay = useMemo(() => {
    if (!selectedNode) return null;
    if (selectedNode.metadata?.implementedInBackend === false) {
      return {
        label: "pass-through",
        color: "#64748b",
        className: "border-slate-600/70 bg-slate-800/80 text-slate-300",
      };
    }
    if (isModular3d && selectedNode.metadata?.enabled === false) {
      if (executionSource === "real" && selectedNode.status && !isRunning) {
        const statusColor = getStatusColor(selectedNode.status) ?? "#f59e0b";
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
      return {
        label: "disabled",
        color: "#64748b",
        className: "border-slate-600/70 bg-slate-800/80 text-slate-400",
      };
    }
    if (isRunning) {
      return {
        label: "running",
        color: "#22d3ee",
        className: "border-cyan-500/40 bg-cyan-500/10 text-cyan-300",
      };
    }
    if (executionSource === "demo") {
      const activeInDemo =
        demoActiveNodeSet.has(selectedNode.id) ||
        resolvedActiveNodeIds.includes(selectedNode.id);
      const completedInDemo =
        !activeInDemo && resolvedCompletedNodeIds.includes(selectedNode.id);
      if (activeInDemo) {
        return {
          label: "demo · active",
          color: "#f59e0b",
          className: "border-amber-400/60 bg-amber-500/20 text-amber-200",
        };
      }
      if (completedInDemo) {
        return {
          label: "demo · completed",
          color: "#10b981",
          className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
        };
      }
      return {
        label: "demo",
        color: "#c084fc",
        className: "border-purple-500/40 bg-purple-500/10 text-purple-300",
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
  }, [
    selectedNode,
    isModular3d,
    isRunning,
    executionSource,
    executionError,
    demoActiveNodeSet,
    resolvedActiveNodeIds,
    resolvedCompletedNodeIds,
  ]);

  const modularStaleMetricsNotice = useMemo(() => {
    if (
      !isModular3d ||
      executionSource !== "real" ||
      isRunning ||
      !metrics?.retrieverMode ||
      !normalizedModularConfig
    ) {
      return null;
    }
    const expectedMode = `${normalizedModularConfig.retriever}|tx=${normalizedModularConfig.queryTransform}|rr=${
      normalizedModularConfig.reranker !== "none" ? "on" : "off"
    }|ctx=${normalizedModularConfig.contextBuilder}`;
    if (metrics.retrieverMode === expectedMode) {
      return null;
    }
    return {
      previousMode: metrics.retrieverMode,
      expectedMode,
    };
  }, [
    isModular3d,
    executionSource,
    isRunning,
    metrics?.retrieverMode,
    normalizedModularConfig,
  ]);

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
              {isAdvanced3d && (
                <>
                  <span className="rounded-full border border-purple-500/40 bg-purple-500/10 px-2 py-0.5 text-[10px] font-medium text-purple-300">
                    Hybrid · 11 Nodes · Client RRF
                  </span>
                  {onToggleAdvancedReranker ? (
                    <button
                      type="button"
                      disabled={isRunning}
                      aria-pressed={advancedRerankerEnabled}
                      onClick={() => onToggleAdvancedReranker(!advancedRerankerEnabled)}
                      title={
                        isRunning
                          ? "Cannot toggle reranker during active run"
                          : "Toggle optional experimental cross-encoder reranker"
                      }
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                        advancedRerankerEnabled
                          ? "border-pink-500/50 bg-pink-500/15 text-pink-300 hover:bg-pink-500/25"
                          : "border-slate-600/70 bg-slate-800/80 text-slate-300 hover:bg-slate-700/80"
                      } ${isRunning ? "cursor-not-allowed opacity-60" : ""}`}
                    >
                      {advancedRerankerEnabled
                        ? "Rerank: ON (exp.)"
                        : "Rerank: OFF (bypass)"}
                    </button>
                  ) : (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                        advancedRerankerEnabled
                          ? "border-pink-500/50 bg-pink-500/15 text-pink-300"
                          : "border-slate-600/70 bg-slate-800/80 text-slate-300"
                      }`}
                    >
                      {advancedRerankerEnabled
                        ? "Rerank: ON (exp.)"
                        : "Rerank: OFF (bypass)"}
                    </span>
                  )}
                </>
              )}
              {isModular3d && normalizedModularConfig && (
                <>
                  <span className="rounded-full border border-purple-500/40 bg-purple-500/10 px-2 py-0.5 text-[10px] font-medium text-purple-300">
                    Composable · 13 Nodes · 6 Bays
                  </span>
                  <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-sky-300">
                    Retriever: {normalizedModularConfig.retriever}
                  </span>
                  {normalizedModularConfig.queryTransform !== "none" && (
                    <span className="rounded-full border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-cyan-300">
                      Transform: {normalizedModularConfig.queryTransform}
                    </span>
                  )}
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                      normalizedModularConfig.reranker !== "none"
                        ? "border-pink-500/50 bg-pink-500/15 text-pink-300"
                        : "border-slate-600/70 bg-slate-800/80 text-slate-300"
                    }`}
                  >
                    {normalizedModularConfig.reranker === "none"
                      ? "Rerank: OFF"
                      : normalizedModularConfig.reranker === JINA_RERANKER_MODEL_ID
                      ? "Rerank: ON (exp.)"
                      : "Rerank: ON"}
                  </span>
                </>
              )}
              {isGraph3d && normalizedGraphConfig && (
                <>
                  <span className="rounded-full border border-purple-500/40 bg-purple-500/10 px-2 py-0.5 text-[10px] font-medium text-purple-300">
                    KG + 10 Stages
                  </span>
                  <span className="rounded-full border border-indigo-500/40 bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-indigo-300">
                    Extractor: {normalizedGraphConfig.extractor}
                  </span>
                  <span className="rounded-full border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-cyan-300">
                    Hops: {normalizedGraphConfig.hops}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                      normalizedGraphConfig.hybridBackfill
                        ? "border-pink-500/50 bg-pink-500/15 text-pink-300"
                        : "border-slate-600/70 bg-slate-800/80 text-slate-300"
                    }`}
                  >
                    Backfill: {normalizedGraphConfig.hybridBackfill ? "ON" : "OFF"}
                  </span>
                </>
              )}
              {isAgentic3d && normalizedAgenticConfig && (
                <>
                  <span className="rounded-full border border-purple-500/40 bg-purple-500/10 px-2 py-0.5 text-[10px] font-medium text-purple-300">
                    StateGraph · 9 Nodes · Bounded Loop
                  </span>
                  <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-300">
                    max_iter={normalizedAgenticConfig.maxIterations}
                  </span>
                  <span className="rounded-full border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-cyan-300">
                    budget={normalizedAgenticConfig.maxLlmCalls} calls
                  </span>
                  <span className="rounded-full border border-slate-600/70 bg-slate-800/80 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-300">
                    rec_limit={getAgenticRecursionLimit(normalizedAgenticConfig.maxIterations)}
                  </span>
                </>
              )}
              {executionSource === "static" && (
                <span
                  data-testid="execution-source-badge"
                  className="rounded-full border border-slate-600/70 bg-slate-800/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300"
                >
                  STATIC ARCHITECTURE
                </span>
              )}
              {executionSource === "demo" && isDemoCapable && (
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
                ) : effectivePlaybackStatus === "cancelled" ? (
                  <span
                    data-testid="execution-source-badge"
                    className="rounded-full border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300"
                  >
                    REAL EXECUTION · CANCELLED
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
              {isDemoCapable && (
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
              {isAdvanced3d && (
                <div
                  role="group"
                  aria-label="Advanced RAG camera focus presets"
                  className="inline-flex flex-wrap items-center gap-1 rounded-md border border-slate-800 bg-slate-900/70 p-0.5"
                >
                  {ADVANCED_CAMERA_PRESET_ITEMS.map((item) => (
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
              {isModular3d && (
                <div
                  role="group"
                  aria-label="Modular RAG camera focus presets"
                  className="inline-flex flex-wrap items-center gap-1 rounded-md border border-slate-800 bg-slate-900/70 p-0.5"
                >
                  {MODULAR_CAMERA_PRESET_ITEMS.map((item) => (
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
              {isGraph3d && (
                <div
                  role="group"
                  aria-label="Graph RAG camera focus presets"
                  className="inline-flex flex-wrap items-center gap-1 rounded-md border border-slate-800 bg-slate-900/70 p-0.5"
                >
                  {GRAPH_CAMERA_PRESET_ITEMS.map((item) => (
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
              {isAgentic3d && (
                <div
                  role="group"
                  aria-label="Agentic RAG camera focus presets"
                  className="inline-flex flex-wrap items-center gap-1 rounded-md border border-slate-800 bg-slate-900/70 p-0.5"
                >
                  {AGENTIC_CAMERA_PRESET_ITEMS.map((item) => (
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
              {isMultiAgent3d && (
                <div
                  role="group"
                  aria-label="Multi-Agent Coordinator camera focus presets"
                  className="inline-flex flex-wrap items-center gap-1 rounded-md border border-slate-800 bg-slate-900/70 p-0.5"
                >
                  {MULTI_AGENT_CAMERA_PRESET_ITEMS.map((item) => (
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
                  selectedGraphEntity
                    ? `Focus camera on ${selectedGraphEntity.label}`
                    : selectedNode
                    ? `Focus camera on ${selectedNode.label}`
                    : "Fit scene to viewport"
                }
              >
                <Maximize2 className="mr-1 h-3 w-3" />
                {selectedGraphEntity
                  ? "Focus Entity"
                  : selectedNode
                  ? "Focus Node"
                  : "Fit Scene"}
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

          {/* Non-destructive Knowledge Graph Filter Bar (only for Graph RAG 3D) */}
          {isGraph3d && (
            <div
              role="region"
              aria-label="Knowledge graph filters"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-800/80 bg-slate-900/60 px-2.5 py-1.5 text-[11px]"
            >
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
                <div className="relative flex-1 min-w-[160px] max-w-[260px]">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={graphFilters.search}
                    onChange={(e) =>
                      onSetGraphFilters?.({ search: e.target.value })
                    }
                    placeholder="Filter entities, IDs, chunks..."
                    aria-label="Filter knowledge graph entities"
                    className="h-6 w-full rounded border border-slate-700/80 bg-slate-950/90 pl-6 pr-2 text-[11px] text-slate-200 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <select
                  value={graphFilters.entityType}
                  onChange={(e) =>
                    onSetGraphFilters?.({ entityType: e.target.value })
                  }
                  aria-label="Filter by entity type"
                  className="h-6 rounded border border-slate-700/80 bg-slate-950/90 px-2 text-[11px] text-slate-200 focus:border-cyan-400 focus:outline-none"
                >
                  <option value="ALL">All Types</option>
                  {graphFilterResult.presentTypes.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  aria-pressed={graphFilters.traversedOnly}
                  onClick={() =>
                    onSetGraphFilters?.({
                      traversedOnly: !graphFilters.traversedOnly,
                    })
                  }
                  className={`h-6 rounded border px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                    graphFilters.traversedOnly
                      ? "border-sky-400/70 bg-sky-500/20 text-sky-200"
                      : "border-slate-700/80 bg-slate-950/80 text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  Traversed Only
                </button>

                {(graphFilters.search.trim() !== "" ||
                  graphFilters.entityType !== "ALL" ||
                  graphFilters.traversedOnly) && (
                  <button
                    type="button"
                    onClick={() => onResetGraphFilters?.()}
                    className="h-6 rounded border border-slate-700/80 bg-slate-900 px-2 text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  >
                    Reset
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400">
                <span>
                  {effectiveGraphPayload
                    ? `${graphFilterResult.visibleNodeIds.size}/${effectiveGraphPayload.nodes.length} entities · ${graphFilterResult.visibleEdgeKeys.size}/${effectiveGraphPayload.edges.length} edges`
                    : "Awaiting backend graph"}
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
                  activeNodeIds={resolvedActiveNodeIds}
                  activeEdgeIds={resolvedActiveEdgeIds}
                  completedNodeIds={resolvedCompletedNodeIds}
                  completedEdgeIds={resolvedCompletedEdgeIds}
                  failedNodeIds={resolvedFailedNodeIds}
                  isRunning={isRunning}
                  isPlaybackPlaying={isPlaybackPlaying}
                  playbackSpeed={resolvedPlaybackSpeed}
                  executionSource={executionSource}
                  demoActiveNodeIds={demoActiveNodeIds}
                  demoActiveEdgeIds={demoActiveEdgeIds}
                  graphPayload={effectiveGraphPayload}
                  demoGraphPhase={effectiveDemoGraphPhase}
                  graphSelection={graphSelection}
                  hoveredGraphEntityId={hoveredGraphEntityId}
                  graphFilters={graphFilters}
                  agenticDemoState={agenticDemoState}
                  agenticReconstructedState={agenticReconstructedState}
                  initialCameraPreset={initialCameraPreset}
                  targetCameraPreset={targetCameraPreset}
                  transitionCounter={transitionCounter}
                  onSelectNode={onSelectNode}
                  onSelectEdge={onSelectEdge}
                  onHoverNode={onHoverNode}
                  onHoverEnd={onHoverEnd}
                  onSelectGraphEntity={onSelectGraphEntity}
                  onSelectGraphEdge={onSelectGraphEdge}
                  onHoverGraphEntity={onHoverGraphEntity}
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
                {isAgentic3d ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#f59e0b" }}
                      />
                      Control/Router
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#22d3ee" }}
                      />
                      Retrieval
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#818cf8" }}
                      />
                      Query Refiner
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#a855f7" }}
                      />
                      LLM Generate
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#f43f5e" }}
                      />
                      Guardrail
                    </span>
                  </>
                ) : isGraph3d ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#10b981" }}
                      />
                      Matched Seed
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#38bdf8" }}
                      />
                      Traversed
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#818cf8" }}
                      />
                      Offline KG
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#22d3ee" }}
                      />
                      Online Query
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#6366f1" }}
                      />
                      Doc
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#0ea5e9" }}
                      />
                      Spec
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#a855f7" }}
                      />
                      Symbol
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#f59e0b" }}
                      />
                      Concept
                    </span>
                  </>
                ) : isModular3d ? (
                  <>
                    {MODULAR_LEGEND_ITEMS.map((item) => (
                      <span key={item.group} className="inline-flex items-center gap-1">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: MODULAR_MODULE_COLORS[item.group] }}
                        />
                        {item.label}
                      </span>
                    ))}
                  </>
                ) : isAdvanced3d ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#f59e0b" }}
                      />
                      Keyword (BM25)
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#38bdf8" }}
                      />
                      Semantic (Vector)
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#a855f7" }}
                      />
                      Hybrid / RRF
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#ec4899" }}
                      />
                      Optional / Rerank
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: "#10b981" }}
                      />
                      Output / Real OK
                    </span>
                  </>
                ) : (
                  <>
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
                  </>
                )}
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
                  {selectedGraphEntity
                    ? "Entity Inspector"
                    : selectedGraphEdge
                    ? "Relationship Inspector"
                    : "Component Inspector"}
                </span>
                {(selectedNode ||
                  selectedEdge ||
                  selectedGraphEntity ||
                  selectedGraphEdge) && (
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

              {selectedNode ? (() => {
                const isModularNode = selectedNode.metadata?.isModularNode === true;
                const moduleGroup = isModularNode
                  ? (selectedNode.metadata?.moduleGroup as ModularModuleGroupKey | undefined)
                  : undefined;
                const bayInfo =
                  moduleGroup && moduleGroup in MODULAR_BAY_LABELS
                    ? MODULAR_BAY_LABELS[moduleGroup]
                    : null;
                const modularStatusNotes = Array.isArray(selectedNode.metadata?.statusNotes)
                  ? (selectedNode.metadata.statusNotes as unknown[]).filter(
                      (note): note is string => typeof note === "string" && note.trim().length > 0
                    )
                  : [];
                const nodeCompatWarnings =
                  isModular3d &&
                  MODULAR_COMPAT_WARNING_NODE_IDS.has(selectedNode.id) &&
                  normalizedModularConfig
                    ? normalizedModularConfig.compatibilityWarnings
                    : [];
                const dotColor =
                  selectedNodeStatusDisplay?.color ??
                  (moduleGroup && moduleGroup in MODULAR_MODULE_COLORS
                    ? MODULAR_MODULE_COLORS[moduleGroup]
                    : selectedNode.lane
                    ? LANE_COLORS[selectedNode.lane]
                    : getCategoryColor(selectedNode.category));

                return (
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: dotColor,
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
                      {bayInfo && moduleGroup && (
                        <span
                          title={bayInfo.subtitle}
                          className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            borderColor: `${MODULAR_MODULE_COLORS[moduleGroup]}66`,
                            backgroundColor: `${MODULAR_MODULE_COLORS[moduleGroup]}1f`,
                            color: MODULAR_MODULE_COLORS[moduleGroup],
                          }}
                        >
                          {bayInfo.title}
                        </span>
                      )}
                      {!isModularNode && selectedNode.lane && (
                        <span
                          title={LANE_LABELS[selectedNode.lane]}
                          className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            borderColor: `${LANE_COLORS[selectedNode.lane]}66`,
                            backgroundColor: `${LANE_COLORS[selectedNode.lane]}1f`,
                            color: LANE_COLORS[selectedNode.lane],
                          }}
                        >
                          {getLaneShortLabel(selectedNode.lane, isAdvanced3d, isModular3d)}
                        </span>
                      )}
                      {isModularNode && (
                        <>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                              selectedNode.metadata?.optional
                                ? "border-indigo-500/40 bg-indigo-500/10 text-indigo-300"
                                : "border-slate-600/70 bg-slate-800/70 text-slate-300"
                            }`}
                          >
                            {selectedNode.metadata?.optional ? "Optional" : "Mandatory"}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                              selectedNode.metadata?.enabled === false
                                ? "border-slate-600/70 bg-slate-800/80 text-slate-400"
                                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                            }`}
                          >
                            {selectedNode.metadata?.enabled === false ? "Disabled" : "Enabled"}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                              selectedNode.metadata?.configurable
                                ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-300"
                                : "border-slate-700 bg-slate-900 text-slate-400"
                            }`}
                          >
                            {selectedNode.metadata?.configurable ? "Configurable" : "Fixed"}
                          </span>
                          {selectedNode.metadata?.experimental === true && (
                            <span className="rounded border border-amber-500/50 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                              Experimental
                            </span>
                          )}
                        </>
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

                  {isAgentic3d &&
                    AGENTIC_ROUTER_NODE_IDS.has(selectedNode.id) &&
                    (() => {
                      const activeState =
                        executionSource === "demo"
                          ? agenticDemoState
                          : executionSource === "real"
                          ? agenticReconstructedState
                          : null;
                      const matchingEvents = agenticTraceSlice.filter((ev) =>
                        selectedNode.matchSteps.includes(ev.step)
                      );
                      const latestEv =
                        matchingEvents.length > 0
                          ? matchingEvents[matchingEvents.length - 1]
                          : null;
                      const hasTrace =
                        executionSource !== "static" &&
                        agenticTraceSlice.length > 0;
                      const observedDecision = latestEv?.decision ?? "N/A";
                      const observedScore =
                        selectedNode.id === "grade_evidence" &&
                        typeof activeState?.latestScore === "number"
                          ? activeState.latestScore.toFixed(2)
                          : "N/A";
                      const observedMissingInfo =
                        activeState?.missingInfo &&
                        activeState.missingInfo.trim().length > 0
                          ? activeState.missingInfo
                          : "N/A";
                      const observedStoppedReason =
                        activeState?.stoppedReason ?? "N/A";

                      return (
                        <div
                          data-testid="agentic-branch-inspector"
                          className="space-y-2 rounded-md border border-amber-500/35 bg-amber-950/20 p-2.5 text-[10px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 font-semibold uppercase tracking-wide text-amber-300">
                              <GitBranch className="h-3 w-3 shrink-0" />
                              Conditional Routing &amp; Branch Inspector
                            </span>
                            <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
                              {hasTrace
                                ? executionSource === "demo"
                                  ? "Demo trace"
                                  : "Real trace"
                                : executionSource === "real"
                                ? executionError
                                  ? "Error (no trace)"
                                  : isRunning
                                  ? "Real (running)"
                                  : "Real (no trace)"
                                : "Static"}
                            </span>
                          </div>

                          <div className="overflow-hidden rounded border border-slate-800 bg-slate-900/70">
                            <table className="w-full text-[10px]">
                              <tbody className="divide-y divide-slate-800/80">
                                <tr>
                                  <td className="px-2 py-1 text-slate-400">
                                    Decision
                                  </td>
                                  <td className="px-2 py-1 font-mono text-amber-200 text-right">
                                    {observedDecision}
                                  </td>
                                </tr>
                                {selectedNode.id === "grade_evidence" && (
                                  <tr>
                                    <td className="px-2 py-1 text-slate-400">
                                      Grade Score
                                    </td>
                                    <td className="px-2 py-1 font-mono text-cyan-200 text-right">
                                      {observedScore}
                                    </td>
                                  </tr>
                                )}
                                <tr>
                                  <td className="px-2 py-1 text-slate-400 align-top">
                                    Missing Info
                                  </td>
                                  <td className="px-2 py-1 font-mono text-slate-200 text-right break-words">
                                    {observedMissingInfo}
                                  </td>
                                </tr>
                                <tr>
                                  <td className="px-2 py-1 text-slate-400">
                                    Stopped Reason
                                  </td>
                                  <td className="px-2 py-1 font-mono text-rose-200 text-right">
                                    {observedStoppedReason}
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>

                          <div className="space-y-1">
                            <div className="text-[9.5px] font-semibold uppercase tracking-wide text-slate-400">
                              Outgoing Branches ({outgoingEdges.length})
                            </div>
                            {outgoingEdges.map((edge) => {
                              const taken = agenticObservedEdgeIds.has(edge.id);
                              const cond =
                                typeof edge.metadata?.conditionExpr === "string"
                                  ? edge.metadata.conditionExpr
                                  : null;
                              return (
                                <button
                                  key={edge.id}
                                  type="button"
                                  onClick={() => onSelectEdge(edge.id)}
                                  className="w-full rounded border border-slate-800 bg-slate-900/75 px-2 py-1 text-left hover:border-cyan-500/60"
                                >
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="font-medium text-slate-200 truncate">
                                      {edge.label ||
                                        `${nodeLabelById[edge.source] ?? edge.source} → ${
                                          nodeLabelById[edge.target] ?? edge.target
                                        }`}
                                    </span>
                                    <span
                                      className={`shrink-0 rounded border px-1.5 py-0 text-[8.5px] font-mono uppercase ${
                                        !hasTrace
                                          ? "border-slate-700 bg-slate-800/80 text-slate-400"
                                          : taken
                                          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                                          : "border-slate-700 bg-slate-900 text-slate-500"
                                      }`}
                                    >
                                      {!hasTrace
                                        ? "Candidate"
                                        : taken
                                        ? "Executed"
                                        : "Untaken"}
                                    </span>
                                  </div>
                                  {cond && (
                                    <div className="mt-0.5 font-mono text-[9px] text-slate-400 break-words">
                                      if: {cond}
                                    </div>
                                  )}
                                </button>
                              );
                            })}
                          </div>

                          <p className="text-[9px] leading-snug text-slate-400">
                            Based strictly on emitted TraceEvent decisions; internal LLM chain-of-thought is not exposed.
                          </p>
                        </div>
                      );
                    })()}

                  {isAgentic3d &&
                    (selectedNode.id === "select_strategy" ||
                      selectedNode.id === "retrieve") &&
                    (() => {
                      const activeState =
                        executionSource === "demo"
                          ? agenticDemoState
                          : executionSource === "real"
                          ? agenticReconstructedState
                          : null;
                      const chosenStrategy = activeState?.selectedStrategy ?? null;
                      const history =
                        activeState?.selectedStrategiesHistory ?? [];
                      const retrieveEvents = agenticTraceSlice.filter(
                        (ev) => ev.step === "retrieve"
                      );
                      const latestRetrieveEv =
                        retrieveEvents.length > 0
                          ? retrieveEvents[retrieveEvents.length - 1]
                          : null;
                      const metaChunks = latestRetrieveEv?.metadata?.chunks_count;
                      const chunkCountLabel =
                        typeof metaChunks === "number"
                          ? `${metaChunks}`
                          : executionSource === "real" && metrics
                          ? `${metrics.chunksCount}`
                          : "N/A";
                      const retrieveLatencyLabel =
                        executionSource === "real" &&
                        latestRetrieveEv &&
                        latestRetrieveEv.latency_ms > 0
                          ? `${latestRetrieveEv.latency_ms.toFixed(1)} ms`
                          : executionSource === "real" && metrics
                          ? `${metrics.retrievalLatencyMs.toFixed(1)} ms`
                          : "N/A";

                      return (
                        <div
                          data-testid="agentic-strategy-dispatch"
                          className="space-y-2 rounded-md border border-purple-500/35 bg-purple-950/20 p-2.5 text-[10px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold uppercase tracking-wide text-purple-300">
                              Strategy Action Dispatch
                            </span>
                            <span className="rounded border border-purple-500/40 bg-purple-500/10 px-1.5 py-0.5 font-mono text-[9px] text-purple-200">
                              {chosenStrategy ?? "Pending"}
                            </span>
                          </div>

                          <div className="space-y-1">
                            {AGENTIC_FIXED_ACTIONS.map((action) => {
                              const isCurrent = chosenStrategy === action.id;
                              const wasUsed = history.includes(action.id);
                              return (
                                <div
                                  key={action.id}
                                  className={`rounded border px-2 py-1 ${
                                    isCurrent
                                      ? "border-purple-400/70 bg-purple-500/20 text-purple-100"
                                      : wasUsed
                                      ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-100"
                                      : "border-slate-800 bg-slate-900/70 text-slate-300"
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono font-semibold">
                                      {action.shortLabel}
                                    </span>
                                    <span className="text-[9px]">
                                      {isCurrent
                                        ? "Active Action"
                                        : wasUsed
                                        ? "Used Earlier"
                                        : action.label}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 text-[9px] text-slate-400">
                                    {action.description}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="grid grid-cols-2 gap-1.5">
                            <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                              <div className="text-slate-400">Chunks Retrieved</div>
                              <div className="font-mono font-semibold text-white">
                                {chunkCountLabel}
                              </div>
                            </div>
                            <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                              <div className="text-slate-400">Retrieve Latency</div>
                              <div className="font-mono font-semibold text-white">
                                {retrieveLatencyLabel}
                              </div>
                            </div>
                          </div>

                          <p className="rounded border border-slate-800 bg-slate-950/70 px-2 py-1 text-[9px] text-amber-200/90">
                            No @tool registry in backend (fixed StrategyChoice literal dispatch)
                          </p>
                        </div>
                      );
                    })()}

                  {modularStatusNotes.length > 0 && (
                    <div className="space-y-1 rounded-md border border-amber-500/35 bg-amber-500/10 p-2 text-[10px] leading-snug text-amber-200/90">
                      <div className="flex items-center gap-1.5 font-medium text-amber-300">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        Backend Notes
                      </div>
                      <ul className="space-y-0.5 pl-3.5 list-disc">
                        {modularStatusNotes.map((note, idx) => (
                          <li key={idx}>{note}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {nodeCompatWarnings.length > 0 && (
                    <div className="space-y-1 rounded-md border border-amber-500/45 bg-amber-950/50 p-2 text-[10px] leading-snug text-amber-200">
                      <div className="flex items-center gap-1.5 font-medium text-amber-300">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        Compatibility Warning
                      </div>
                      <ul className="space-y-0.5 pl-3.5 list-disc">
                        {nodeCompatWarnings.map((warning, idx) => (
                          <li key={idx}>{warning}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {isAdvanced3d && selectedNode.id === "reranker" && (
                    <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[10px]">
                      {onToggleAdvancedReranker && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isRunning}
                          onClick={() => onToggleAdvancedReranker(!advancedRerankerEnabled)}
                          className={`h-7 w-full text-[11px] font-medium ${
                            advancedRerankerEnabled
                              ? "border-pink-500/50 bg-pink-500/15 text-pink-200 hover:bg-pink-500/25 hover:text-white"
                              : "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 hover:text-white"
                          }`}
                        >
                          {advancedRerankerEnabled
                            ? "Disable Reranker"
                            : "Enable Reranker"}
                        </Button>
                      )}
                      <div className="flex items-start gap-1.5 leading-snug text-amber-200/90">
                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                        <span>
                          Exp 03 regression: jina-reranker-v1-tiny-en scored{" "}
                          <span className="font-mono">R@4 0.648 vs 0.680</span>,{" "}
                          <span className="font-mono">MRR 0.691 vs 0.761</span> vs
                          hybrid without reranking.
                        </span>
                      </div>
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
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                            Configuration
                          </p>
                          {isModularNode &&
                            typeof selectedNode.metadata?.configStatus === "string" &&
                            (() => {
                              const statusBadge = getModularConfigStatusDisplay(
                                selectedNode.metadata.configStatus
                              );
                              return (
                                <span
                                  data-testid="modular-config-status-tag"
                                  className={`rounded border px-1.5 py-0.5 text-[9.5px] font-medium leading-none ${statusBadge.className}`}
                                >
                                  {statusBadge.label}
                                </span>
                              );
                            })()}
                        </div>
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
                );
              })() : selectedEdge ? (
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
                      {getLaneShortLabel(selectedEdge.lane, isAdvanced3d, isModular3d)}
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
                  {isAgentic3d &&
                    (() => {
                      const hasTrace =
                        executionSource !== "static" &&
                        agenticTraceSlice.length > 0;
                      const wasTaken = agenticObservedEdgeIds.has(selectedEdge.id);
                      const conditionExpr =
                        typeof selectedEdge.metadata?.conditionExpr === "string"
                          ? selectedEdge.metadata.conditionExpr
                          : null;
                      const sourceEvents = agenticTraceSlice.filter((ev) => {
                        const srcNode = plan.nodes.find(
                          (n) => n.id === selectedEdge.source
                        );
                        return srcNode
                          ? srcNode.matchSteps.includes(ev.step)
                          : ev.node === selectedEdge.source;
                      });
                      const latestSrcEv =
                        sourceEvents.length > 0
                          ? sourceEvents[sourceEvents.length - 1]
                          : null;
                      const activeState =
                        executionSource === "demo"
                          ? agenticDemoState
                          : executionSource === "real"
                          ? agenticReconstructedState
                          : null;

                      return (
                        <div
                          data-testid="agentic-edge-branch-inspector"
                          className="space-y-2 rounded-md border border-amber-500/35 bg-amber-950/20 p-2.5 text-[10px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 font-semibold uppercase tracking-wide text-amber-300">
                              <GitBranch className="h-3 w-3 shrink-0" />
                              Branch Inspector
                            </span>
                            <span
                              className={`rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                                !hasTrace
                                  ? "border-slate-700 bg-slate-900 text-slate-400"
                                  : wasTaken
                                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                                  : "border-slate-700 bg-slate-900 text-slate-400"
                              }`}
                            >
                              {!hasTrace
                                ? "Static"
                                : wasTaken
                                ? "Executed"
                                : "Untaken"}
                            </span>
                          </div>
                          {conditionExpr && (
                            <div className="rounded border border-slate-800 bg-slate-900/75 px-2 py-1 font-mono text-[9.5px] text-slate-200 break-words">
                              Condition: {conditionExpr}
                            </div>
                          )}
                          <div className="overflow-hidden rounded border border-slate-800 bg-slate-900/70">
                            <table className="w-full text-[10px]">
                              <tbody className="divide-y divide-slate-800/80">
                                <tr>
                                  <td className="px-2 py-1 text-slate-400">
                                    Source Decision
                                  </td>
                                  <td className="px-2 py-1 font-mono text-amber-200 text-right">
                                    {latestSrcEv?.decision ?? "N/A"}
                                  </td>
                                </tr>
                                <tr>
                                  <td className="px-2 py-1 text-slate-400">
                                    Grade Score
                                  </td>
                                  <td className="px-2 py-1 font-mono text-cyan-200 text-right">
                                    {typeof activeState?.latestScore === "number"
                                      ? activeState.latestScore.toFixed(2)
                                      : "N/A"}
                                  </td>
                                </tr>
                                <tr>
                                  <td className="px-2 py-1 text-slate-400">
                                    Stopped Reason
                                  </td>
                                  <td className="px-2 py-1 font-mono text-rose-200 text-right">
                                    {activeState?.stoppedReason ?? "N/A"}
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                          <p className="text-[9px] leading-snug text-slate-400">
                            Based strictly on emitted TraceEvent decisions; internal LLM chain-of-thought is not exposed.
                          </p>
                        </div>
                      );
                    })()}
                </div>
              ) : selectedGraphEntity ? (() => {
                const entityColor = colorForGraphEntityType(selectedGraphEntity.type);
                const sourceDocs = parseDocIdsFromChunkIds(selectedGraphEntity.chunk_ids);
                const relevance = selectedGraphEntity.matched
                  ? {
                      label: "Matched Seed",
                      cls: "border-emerald-500/50 bg-emerald-500/15 text-emerald-300",
                    }
                  : selectedGraphEntity.traversed
                  ? {
                      label: "K-Hop Neighbor",
                      cls: "border-sky-500/50 bg-sky-500/15 text-sky-300",
                    }
                  : {
                      label: "Context Entity",
                      cls: "border-slate-600/70 bg-slate-800/80 text-slate-300",
                    };

                return (
                  <div className="space-y-3" data-testid="graph-entity-inspector">
                    <div className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: entityColor }}
                          />
                          <h4 className="text-sm font-semibold text-white truncate">
                            {selectedGraphEntity.label}
                          </h4>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleFocusGraphEntity(selectedGraphEntity.id)}
                          className="h-6 shrink-0 border-cyan-500/40 bg-cyan-500/10 px-2 text-[10px] text-cyan-200 hover:bg-cyan-500/20 hover:text-white"
                        >
                          <Crosshair className="mr-1 h-3 w-3" />
                          Focus Entity
                        </Button>
                      </div>
                      <p className="font-mono text-[10px] text-slate-400 break-all">
                        ID: {selectedGraphEntity.id}
                      </p>
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        <span
                          className="rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                          style={{
                            borderColor: `${entityColor}66`,
                            backgroundColor: `${entityColor}1f`,
                            color: entityColor,
                          }}
                        >
                          {selectedGraphEntity.type}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${relevance.cls}`}
                        >
                          {relevance.label}
                        </span>
                      </div>
                    </div>

                    <div className="overflow-hidden rounded border border-slate-800 bg-slate-900/60">
                      <table className="w-full text-[10px]">
                        <tbody className="divide-y divide-slate-800/80">
                          <tr>
                            <td className="px-2 py-1 text-slate-400">Match Score</td>
                            <td className="px-2 py-1 font-mono text-slate-400 text-right">
                              N/A
                            </td>
                          </tr>
                          <tr>
                            <td className="px-2 py-1 text-slate-400">Hop Distance</td>
                            <td className="px-2 py-1 font-mono text-slate-400 text-right">
                              N/A
                            </td>
                          </tr>
                          <tr>
                            <td className="px-2 py-1 text-slate-400">Degree</td>
                            <td className="px-2 py-1 font-mono text-slate-200 text-right">
                              {selectedGraphEntity.degree}
                            </td>
                          </tr>
                          <tr>
                            <td className="px-2 py-1 text-slate-400 align-top">
                              Source Docs
                            </td>
                            <td className="px-2 py-1 font-mono text-slate-200 text-right break-words">
                              {sourceDocs.length > 0
                                ? sourceDocs.join(", ")
                                : "Unavailable"}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {selectedGraphEntity.description && (
                      <div className="space-y-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Description
                        </p>
                        <p className="leading-relaxed text-[11px] text-slate-300">
                          {selectedGraphEntity.description}
                        </p>
                      </div>
                    )}

                    <div className="space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Associated Chunks ({selectedGraphEntity.chunk_ids.length})
                      </p>
                      {selectedGraphEntity.chunk_ids.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {selectedGraphEntity.chunk_ids.map((cid) => (
                            <span
                              key={cid}
                              className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[9.5px] text-slate-300"
                            >
                              {cid}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[10px] text-slate-400">None recorded</p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <div className="space-y-1">
                        <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          <ArrowDownLeft className="h-3 w-3 text-indigo-400" />
                          Incoming Relationships ({selectedGraphEntityEdges.incoming.length})
                        </p>
                        {selectedGraphEntityEdges.incoming.length > 0 ? (
                          <div className="space-y-1">
                            {selectedGraphEntityEdges.incoming.map((edge) => {
                              const edgeKey = getGraphEdgeKey(edge);
                              return (
                                <button
                                  key={edgeKey}
                                  type="button"
                                  onClick={() => onSelectGraphEdge?.(edgeKey)}
                                  className="w-full rounded border border-slate-800 bg-slate-900/70 px-2 py-1 text-left text-[10px] text-slate-300 hover:border-cyan-500/60 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                                >
                                  <div className="font-medium">
                                    {graphNodeLabelById[edge.source] ?? edge.source}{" "}
                                    <span className="font-mono text-[9px] text-cyan-300">
                                      --[{edge.relation}]→
                                    </span>{" "}
                                    {selectedGraphEntity.label}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-[10px] text-slate-400">None</p>
                        )}
                      </div>

                      <div className="space-y-1">
                        <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          <ArrowUpRight className="h-3 w-3 text-cyan-400" />
                          Outgoing Relationships ({selectedGraphEntityEdges.outgoing.length})
                        </p>
                        {selectedGraphEntityEdges.outgoing.length > 0 ? (
                          <div className="space-y-1">
                            {selectedGraphEntityEdges.outgoing.map((edge) => {
                              const edgeKey = getGraphEdgeKey(edge);
                              return (
                                <button
                                  key={edgeKey}
                                  type="button"
                                  onClick={() => onSelectGraphEdge?.(edgeKey)}
                                  className="w-full rounded border border-slate-800 bg-slate-900/70 px-2 py-1 text-left text-[10px] text-slate-300 hover:border-cyan-500/60 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                                >
                                  <div className="font-medium">
                                    {selectedGraphEntity.label}{" "}
                                    <span className="font-mono text-[9px] text-cyan-300">
                                      --[{edge.relation}]→
                                    </span>{" "}
                                    {graphNodeLabelById[edge.target] ?? edge.target}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-[10px] text-slate-400">None</p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })() : selectedGraphEdge ? (() => {
                const edgeKey = getGraphEdgeKey(selectedGraphEdge);
                const sourceDocs = parseDocIdsFromChunkIds(selectedGraphEdge.chunk_ids);
                return (
                  <div className="space-y-3" data-testid="graph-edge-inspector">
                    <div className="space-y-1">
                      <h4 className="text-sm font-semibold text-cyan-200">
                        {selectedGraphEdge.relation}
                      </h4>
                      <p className="font-mono text-[9.5px] text-slate-400 break-all">
                        ID: {edgeKey}
                      </p>
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                          selectedGraphEdge.traversed
                            ? "border-sky-500/50 bg-sky-500/15 text-sky-300"
                            : "border-slate-700 bg-slate-900 text-slate-400"
                        }`}
                      >
                        {selectedGraphEdge.traversed
                          ? "Traversed"
                          : "Not traversed"}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Connected Entities
                      </p>
                      <div className="flex flex-col gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onSelectGraphEntity?.(selectedGraphEdge.source)
                          }
                          className="w-full rounded border border-slate-800 bg-slate-900/70 px-2 py-1 text-left text-[10px] text-slate-200 hover:border-cyan-500/60 hover:text-cyan-200"
                        >
                          <span className="text-slate-400 mr-1">Source:</span>
                          <span className="font-semibold">
                            {graphNodeLabelById[selectedGraphEdge.source] ??
                              selectedGraphEdge.source}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onSelectGraphEntity?.(selectedGraphEdge.target)
                          }
                          className="w-full rounded border border-slate-800 bg-slate-900/70 px-2 py-1 text-left text-[10px] text-slate-200 hover:border-cyan-500/60 hover:text-cyan-200"
                        >
                          <span className="text-slate-400 mr-1">Target:</span>
                          <span className="font-semibold">
                            {graphNodeLabelById[selectedGraphEdge.target] ??
                              selectedGraphEdge.target}
                          </span>
                        </button>
                      </div>
                    </div>

                    <div className="overflow-hidden rounded border border-slate-800 bg-slate-900/60">
                      <table className="w-full text-[10px]">
                        <tbody className="divide-y divide-slate-800/80">
                          <tr>
                            <td className="px-2 py-1 text-slate-400">Type</td>
                            <td className="px-2 py-1 font-mono text-cyan-300 text-right">
                              {selectedGraphEdge.relation}
                            </td>
                          </tr>
                          <tr>
                            <td className="px-2 py-1 text-slate-400 align-top">
                              Direction
                            </td>
                            <td className="px-2 py-1 text-slate-300 text-right">
                              Directed in DiGraph; undirected in BFS
                            </td>
                          </tr>
                          <tr>
                            <td className="px-2 py-1 text-slate-400">Weight</td>
                            <td className="px-2 py-1 font-mono text-slate-200 text-right">
                              {selectedGraphEdge.weight.toFixed(2)}
                            </td>
                          </tr>
                          <tr>
                            <td className="px-2 py-1 text-slate-400 align-top">
                              Source Docs
                            </td>
                            <td className="px-2 py-1 font-mono text-slate-200 text-right break-words">
                              {sourceDocs.length > 0
                                ? sourceDocs.join(", ")
                                : "Unavailable"}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    <div className="space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Evidence
                      </p>
                      <p className="leading-relaxed text-[11px] text-slate-300">
                        {selectedGraphEdge.evidence || "No evidence recorded."}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Supporting Chunks ({selectedGraphEdge.chunk_ids.length})
                      </p>
                      {selectedGraphEdge.chunk_ids.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {selectedGraphEdge.chunk_ids.map((cid) => (
                            <span
                              key={cid}
                              className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[9.5px] text-slate-300"
                            >
                              {cid}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[10px] text-slate-400">None recorded</p>
                      )}
                    </div>
                  </div>
                );
              })() : isGraph3d ? (
                <div className="space-y-2.5" data-testid="graph-overview-inspector">
                  <div className="rounded-md border border-slate-800 bg-slate-900/50 p-3 text-slate-300 space-y-2">
                    <div className="flex items-center gap-1.5 font-medium text-white">
                      <Network className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                      Graph RAG (NetworkX DiGraph)
                    </div>
                    <p className="leading-relaxed text-[11px] text-slate-400">
                      <span className="font-semibold text-indigo-300">
                        Offline Construction:
                      </span>{" "}
                      Extracts typed entities &amp; directed edges into a JSON-cached{" "}
                      <span className="font-mono text-slate-300">nx.DiGraph</span>.
                    </p>
                    <p className="leading-relaxed text-[11px] text-slate-400">
                      <span className="font-semibold text-cyan-300">
                        Online Retrieval:
                      </span>{" "}
                      Matches query entities to seed nodes, expands via undirected K-hop BFS, and packs up to 15 triples + supporting chunks.
                    </p>
                    <div className="rounded border border-slate-800 bg-slate-950/70 px-2 py-1 text-[10px] text-slate-300">
                      Community detection: <span className="text-amber-300">Not implemented in backend</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      Query Entities ({effectiveGraphPayload?.query_entities.length ?? 0})
                    </p>
                    {effectiveGraphPayload &&
                    effectiveGraphPayload.query_entities.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {effectiveGraphPayload.query_entities.map((qe, idx) => (
                          <span
                            key={`${qe}-${idx}`}
                            className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200"
                          >
                            {qe}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[10px] text-slate-400">
                        {executionSource === "real"
                          ? "None reported yet (run Graph RAG above)."
                          : "Switch to Demo or run Graph RAG to view matched query entities."}
                      </p>
                    )}
                  </div>
                </div>
              ) : isModular3d ? (
                <div className="space-y-2">
                  <div className="rounded-md border border-slate-800 bg-slate-900/50 p-3 text-slate-300 space-y-2">
                    <div className="flex items-center gap-1.5 font-medium text-white">
                      <Info className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                      Composable Modular RAG
                    </div>
                    <p className="leading-relaxed text-[11px] text-slate-400">
                      Organizes the pipeline into 6 bays with a{" "}
                      <span style={{ color: MODULAR_MODULE_COLORS.retrieval }}>
                        swappable Retrieval Bay
                      </span>{" "}
                      (1 active slot, 2 inactive), an optional{" "}
                      <span style={{ color: MODULAR_MODULE_COLORS.query }}>
                        Query Transform
                      </span>
                      , and an optional{" "}
                      <span style={{ color: MODULAR_MODULE_COLORS.reranking }}>
                        Cross-Encoder Reranker
                      </span>
                      .
                    </p>
                    <p className="leading-relaxed text-[11px] text-slate-400">
                      Use the Playground dropdowns above to reconfigure the 3D topology live, click any module to inspect caveats and config, or step through{" "}
                      <span className="text-amber-300">Demo</span>.
                    </p>
                  </div>
                  {normalizedModularConfig &&
                    normalizedModularConfig.compatibilityWarnings.length > 0 && (
                      <div className="space-y-1 rounded-md border border-amber-500/45 bg-amber-950/50 p-2.5 text-[10px] leading-snug text-amber-200">
                        <div className="flex items-center gap-1.5 font-medium text-amber-300">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          Compatibility Warnings
                        </div>
                        <ul className="space-y-0.5 pl-3.5 list-disc">
                          {normalizedModularConfig.compatibilityWarnings.map(
                            (warning, idx) => (
                              <li key={idx}>{warning}</li>
                            )
                          )}
                        </ul>
                      </div>
                    )}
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
              ) : isAdvanced3d ? (
                <div className="rounded-md border border-slate-800 bg-slate-900/50 p-3 text-slate-300 space-y-2">
                  <div className="flex items-center gap-1.5 font-medium text-white">
                    <Info className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                    Hybrid Advanced RAG
                  </div>
                  <p className="leading-relaxed text-[11px] text-slate-400">
                    Combines parallel{" "}
                    <span style={{ color: LANE_COLORS.keyword }}>BM25 (sparse lexical)</span>{" "}
                    and{" "}
                    <span style={{ color: LANE_COLORS.semantic }}>Vector (dense semantic)</span>{" "}
                    lanes into{" "}
                    <span style={{ color: LANE_COLORS.shared }}>Client RRF</span>{" "}
                    using <span className="font-mono text-slate-200">weight / (rank + 1)</span>{" "}
                    so exact IDs and conceptual matches reinforce each other.
                  </p>
                  <p className="leading-relaxed text-[11px] text-slate-400">
                    An{" "}
                    <span style={{ color: LANE_COLORS.optional }}>optional cross-encoder reranker</span>{" "}
                    (experimental) can re-score candidates before context assembly. Use the presets above to inspect each stage, or click{" "}
                    <span className="text-amber-300">Demo</span> to step through the pipeline.
                  </p>
                </div>
              ) : isAgentic3d ? (
                <div className="rounded-md border border-slate-800 bg-slate-900/50 p-3 text-slate-300 space-y-2">
                  <div className="flex items-center gap-1.5 font-medium text-white">
                    <Bot className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                    Agentic RAG (LangGraph StateGraph)
                  </div>
                  <p className="leading-relaxed text-[11px] text-slate-400">
                    Routes queries through{" "}
                    <span className="text-amber-300">QueryAnalysis</span> (direct shortcut vs. bounded retrieval loop), selects among{" "}
                    <span className="text-purple-300">3 fixed strategies</span> (dense, mmr, hybrid_rrf), grades evidence, and enforces iteration, call-budget, and dedup guardrails.
                  </p>
                  <p className="leading-relaxed text-[11px] text-slate-400">
                    Click any node, edge, or timeline step below to inspect branches and reconstructed{" "}
                    <span className="font-mono text-cyan-300">AgentState</span>, or switch to{" "}
                    <span className="text-amber-300">Demo</span>.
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
                    effectivePlaybackStatus === "cancelled" &&
                    !isRunning &&
                    executionSource === "real"
                      ? "text-amber-300"
                      : executionError && !isRunning && executionSource === "real"
                      ? "text-red-300"
                      : "text-cyan-300"
                  }`}
                >
                  {executionSource === "demo"
                    ? "demo"
                    : isRunning
                    ? "running"
                    : effectivePlaybackStatus === "cancelled" &&
                      executionSource === "real"
                    ? "cancelled"
                    : executionError && executionSource === "real"
                    ? "error"
                    : resolvedPlaybackStatus}
                </span>
              </div>
              {currentPlaybackEvent && executionSource !== "static" && (
                <div
                  data-testid="inspector-active-playback-event"
                  className="rounded border border-slate-800/80 bg-slate-900/70 px-2 py-1.5 text-[10px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-200 truncate">
                      Step {currentPlaybackEvent.sequenceNumber + 1}
                      {playbackTimeline?.totalSteps
                        ? `/${playbackTimeline.totalSteps}`
                        : ""}
                      {" · "}
                      {currentPlaybackEvent.label}
                    </span>
                    <span className="font-mono text-[9.5px] text-slate-400 shrink-0">
                      {currentPlaybackEvent.durationMs != null
                        ? `${currentPlaybackEvent.durationMs.toFixed(1)} ms`
                        : "N/A"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[9.5px] text-slate-400">
                    <span>
                      Status:{" "}
                      <span className="font-mono text-slate-200">
                        {currentPlaybackEvent.status}
                      </span>
                    </span>
                    <span>
                      Decision:{" "}
                      <span className="font-mono text-slate-200">
                        {currentPlaybackEvent.decision ?? "N/A"}
                      </span>
                    </span>
                  </div>
                </div>
              )}
              {executionError && executionSource === "real" && !isRunning && (
                <div
                  role="alert"
                  className={`rounded border px-2 py-1.5 text-[10px] leading-snug break-words ${
                    effectivePlaybackStatus === "cancelled"
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                      : "border-red-500/40 bg-red-500/10 text-red-200"
                  }`}
                >
                  {executionError}
                </div>
              )}
              {modularStaleMetricsNotice && (
                <div
                  role="status"
                  data-testid="modular-stale-metrics-notice"
                  className="flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[10px] leading-snug text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                  <span>
                    Modular configuration changed since the last real run (metrics shown are from{" "}
                    <span className="font-mono text-amber-100">
                      {modularStaleMetricsNotice.previousMode}
                    </span>
                    ; current config is{" "}
                    <span className="font-mono text-amber-100">
                      {modularStaleMetricsNotice.expectedMode}
                    </span>
                    ). Re-run to update metrics.
                  </span>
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

                  {isModular3d && (
                    <div className="space-y-2 border-t border-slate-800/70 pt-2">
                      <div className="flex items-center justify-between gap-2 text-[9.5px] uppercase tracking-wide text-slate-400">
                        <span>Modular Stage Telemetry</span>
                        <span className="font-mono normal-case text-slate-500">
                          Source: backend / N/A
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                        <div
                          className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1"
                          title="Measured wall-clock latency for corpus trace event"
                        >
                          <div className="text-slate-400">Corpus</div>
                          <div
                            className={`font-mono font-semibold ${
                              metrics.corpusLatencyMs != null
                                ? "text-white"
                                : "text-slate-400"
                            }`}
                          >
                            {metrics.corpusLatencyMs != null
                              ? `${metrics.corpusLatencyMs.toFixed(1)} ms`
                              : "N/A"}
                          </div>
                        </div>
                        <div
                          className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1"
                          title="Measured latency for query_transform event (N/A when skipped or unavailable)"
                        >
                          <div className="text-slate-400">Query Transform</div>
                          <div
                            className={`font-mono font-semibold ${
                              metrics.queryTransformLatencyMs != null
                                ? "text-white"
                                : "text-slate-400"
                            }`}
                          >
                            {metrics.queryTransformLatencyMs != null
                              ? `${metrics.queryTransformLatencyMs.toFixed(1)} ms`
                              : "N/A"}
                          </div>
                        </div>
                        <div
                          className="col-span-2 rounded border border-slate-800 bg-slate-900/70 px-2 py-1"
                          title="Includes store open, embed, search, rerank & context"
                        >
                          <div className="flex items-center justify-between gap-1 text-slate-400">
                            <span>Retrieve (bundled)</span>
                            <span className="text-[8.5px] text-slate-500">
                              store/embed/search/rerank/ctx
                            </span>
                          </div>
                          <div className="font-mono font-semibold text-white">
                            {metrics.retrievalLatencyMs.toFixed(1)} ms
                          </div>
                        </div>
                        <div
                          className="rounded border border-slate-800/70 bg-slate-900/40 px-2 py-1"
                          title="Rerank latency is bundled inside retrieval_latency_ms"
                        >
                          <div className="text-slate-400">Rerank Latency</div>
                          <div className="font-mono font-semibold text-slate-400">
                            N/A
                            <span className="ml-1 text-[8.5px] font-normal text-slate-500">
                              bundled
                            </span>
                          </div>
                        </div>
                        <div
                          className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1"
                          title="Measured wall-clock latency for generate trace event"
                        >
                          <div className="text-slate-400">LLM Generate</div>
                          <div
                            className={`font-mono font-semibold ${
                              metrics.generateLatencyMs != null
                                ? "text-white"
                                : "text-slate-400"
                            }`}
                          >
                            {metrics.generateLatencyMs != null
                              ? `${metrics.generateLatencyMs.toFixed(1)} ms`
                              : "N/A"}
                          </div>
                        </div>
                        <div
                          className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1"
                          title="Source: backend citations array length"
                        >
                          <div className="text-slate-400">Citations</div>
                          <div
                            className={`font-mono font-semibold ${
                              metrics.citationsCount != null
                                ? "text-white"
                                : "text-slate-400"
                            }`}
                          >
                            {metrics.citationsCount != null
                              ? metrics.citationsCount
                              : "N/A"}
                          </div>
                        </div>
                        <div
                          className={`rounded border px-2 py-1 ${
                            metrics.candidatePoolCount != null
                              ? "border-slate-800 bg-slate-900/70"
                              : "border-slate-800/70 bg-slate-900/40"
                          }`}
                          title="Source: before_after.candidates (available when reranking runs on a single query)"
                        >
                          <div className="flex items-center justify-between gap-1 text-slate-400">
                            <span>Candidate Pool</span>
                            <span
                              className={`text-[8.5px] ${
                                metrics.candidatePoolCount != null
                                  ? "text-emerald-400/80"
                                  : "text-slate-500"
                              }`}
                            >
                              {metrics.candidatePoolCount != null
                                ? "before_after"
                                : "unavailable"}
                            </span>
                          </div>
                          <div
                            className={`font-mono font-semibold ${
                              metrics.candidatePoolCount != null
                                ? "text-white"
                                : "text-slate-400"
                            }`}
                          >
                            {metrics.candidatePoolCount != null
                              ? metrics.candidatePoolCount
                              : "N/A"}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {!isModular3d && (isAdvanced3d || metrics.candidatePoolCount != null) && (
                    <div className="space-y-2 border-t border-slate-800/70 pt-2">
                      <div className="flex items-center justify-between gap-2 text-[9.5px] uppercase tracking-wide text-slate-400">
                        <span>Hybrid / Rerank Metrics</span>
                        <span className="font-mono normal-case text-slate-500">
                          Source: backend / unavailable
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                        <div
                          className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1"
                          title="Source: before_after.candidates"
                        >
                          <div className="flex items-center justify-between gap-1 text-slate-400">
                            <span>Fused Pool</span>
                            <span className="text-[8.5px] text-emerald-400/80">
                              {metrics.candidatePoolCount != null ? "backend" : "—"}
                            </span>
                          </div>
                          <div className="font-mono font-semibold text-white">
                            {metrics.candidatePoolCount ?? "—"}
                          </div>
                        </div>
                        <div
                          className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1"
                          title="Source: before_after.reranked (or chunksCount fallback)"
                        >
                          <div className="flex items-center justify-between gap-1 text-slate-400">
                            <span>Selected Top-K</span>
                            <span className="text-[8.5px] text-emerald-400/80">
                              backend
                            </span>
                          </div>
                          <div className="font-mono font-semibold text-white">
                            {metrics.rerankedCount ?? metrics.chunksCount}
                          </div>
                        </div>
                        <div
                          className="rounded border border-slate-800/70 bg-slate-900/40 px-2 py-1"
                          title="Not exposed separately by backend (bundled in client_rrf)"
                        >
                          <div className="flex items-center justify-between gap-1 text-slate-400">
                            <span>BM25 Cands</span>
                            <span className="text-[8.5px] text-slate-500">
                              {metrics.keywordCandidatesCount != null ? "backend" : "unavailable"}
                            </span>
                          </div>
                          <div className={`font-mono font-semibold ${metrics.keywordCandidatesCount != null ? "text-white" : "text-slate-400"}`}>
                            {metrics.keywordCandidatesCount ?? "N/A"}
                          </div>
                        </div>
                        <div
                          className="rounded border border-slate-800/70 bg-slate-900/40 px-2 py-1"
                          title="Not exposed separately by backend (bundled in client_rrf)"
                        >
                          <div className="flex items-center justify-between gap-1 text-slate-400">
                            <span>Vector Cands</span>
                            <span className="text-[8.5px] text-slate-500">
                              {metrics.semanticCandidatesCount != null ? "backend" : "unavailable"}
                            </span>
                          </div>
                          <div className={`font-mono font-semibold ${metrics.semanticCandidatesCount != null ? "text-white" : "text-slate-400"}`}>
                            {metrics.semanticCandidatesCount ?? "N/A"}
                          </div>
                        </div>
                        <div
                          className="rounded border border-slate-800/70 bg-slate-900/40 px-2 py-1"
                          title="Bundled inside retrieval_latency_ms / hybrid_retrieve"
                        >
                          <div className="flex items-center justify-between gap-1 text-slate-400">
                            <span>Rerank Latency</span>
                            <span className="text-[8.5px] text-slate-500">
                              {metrics.rerankerLatencyMs != null ? "backend" : "unavailable"}
                            </span>
                          </div>
                          <div className={`font-mono font-semibold ${metrics.rerankerLatencyMs != null ? "text-white" : "text-slate-400"}`}>
                            {metrics.rerankerLatencyMs != null
                              ? `${metrics.rerankerLatencyMs.toFixed(1)} ms`
                              : "N/A"}
                          </div>
                        </div>
                        <div
                          className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1"
                          title={
                            metrics.generateLatencyMs != null
                              ? "Source: generate trace event latency_ms"
                              : "Source: unavailable"
                          }
                        >
                          <div className="flex items-center justify-between gap-1 text-slate-400">
                            <span>LLM Latency</span>
                            <span
                              className={`text-[8.5px] ${
                                metrics.generateLatencyMs != null
                                  ? "text-emerald-400/80"
                                  : "text-slate-500"
                              }`}
                            >
                              {metrics.generateLatencyMs != null
                                ? "backend"
                                : "unavailable"}
                            </span>
                          </div>
                          <div
                            className={`font-mono font-semibold ${
                              metrics.generateLatencyMs != null
                                ? "text-white"
                                : "text-slate-400"
                            }`}
                          >
                            {metrics.generateLatencyMs != null
                              ? `${metrics.generateLatencyMs.toFixed(1)} ms`
                              : "N/A"}
                          </div>
                        </div>
                        <div
                          className="col-span-2 rounded border border-slate-800 bg-slate-900/70 px-2 py-1"
                          title="Source: backend citations array length"
                        >
                          <div className="flex items-center justify-between gap-1 text-slate-400">
                            <span>Citations</span>
                            <span
                              className={`text-[8.5px] ${
                                metrics.citationsCount != null
                                  ? "text-emerald-400/80"
                                  : "text-slate-500"
                              }`}
                            >
                              {metrics.citationsCount != null
                                ? "backend"
                                : "unavailable"}
                            </span>
                          </div>
                          <div className="font-mono font-semibold text-white">
                            {metrics.citationsCount ?? "—"}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {metrics.beforeAfterPreview &&
                    metrics.beforeAfterPreview.length > 0 && (
                      <div className="space-y-1 border-t border-slate-800/70 pt-2">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[9.5px] text-slate-400">
                          <span className="font-semibold uppercase tracking-wide">
                            Rank Changes (Orig → New)
                          </span>
                          <span className="text-[8.5px] text-emerald-400/80">
                            Source: backend
                          </span>
                        </div>
                        <div className="overflow-hidden rounded border border-slate-800 bg-slate-900/60">
                          <table className="w-full text-[9.5px]">
                            <thead className="bg-slate-900 text-slate-400">
                              <tr>
                                <th className="px-1.5 py-1 text-left font-medium">
                                  Doc / Sec
                                </th>
                                <th className="px-1 py-1 text-center font-medium">
                                  Rank
                                </th>
                                <th className="px-1.5 py-1 text-right font-medium">
                                  Δ
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/80">
                              {metrics.beforeAfterPreview.map((row) => {
                                const origLabel =
                                  row.candidateRank != null
                                    ? `#${row.candidateRank}`
                                    : "—";
                                const nextLabel =
                                  row.finalRank != null
                                    ? `#${row.finalRank}`
                                    : "—";
                                const deltaBadge =
                                  row.status === "dropped"
                                    ? {
                                        text: "cut",
                                        cls: "border-amber-500/40 bg-amber-500/15 text-amber-300",
                                      }
                                    : row.status === "new"
                                    ? {
                                        text: "new",
                                        cls: "border-cyan-500/40 bg-cyan-500/15 text-cyan-300",
                                      }
                                    : row.rankDelta != null && row.rankDelta > 0
                                    ? {
                                        text: `+${row.rankDelta}`,
                                        cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
                                      }
                                    : row.rankDelta != null && row.rankDelta < 0
                                    ? {
                                        text: `${row.rankDelta}`,
                                        cls: "border-rose-500/40 bg-rose-500/15 text-rose-300",
                                      }
                                    : {
                                        text: "0",
                                        cls: "border-slate-700 bg-slate-800/80 text-slate-300",
                                      };
                                return (
                                  <tr key={row.chunkId}>
                                    <td
                                      className="max-w-[110px] truncate px-1.5 py-1 text-slate-200"
                                      title={`${row.docId}${row.section ? ` › ${row.section}` : ""}`}
                                    >
                                      <span className="font-mono">{row.docId}</span>
                                      {row.section && (
                                        <span className="text-slate-400">
                                          {" "}
                                          › {row.section}
                                        </span>
                                      )}
                                    </td>
                                    <td className="px-1 py-1 text-center font-mono text-slate-300 whitespace-nowrap">
                                      {origLabel}→{nextLabel}
                                    </td>
                                    <td className="px-1.5 py-1 text-right">
                                      <span
                                        className={`inline-block rounded border px-1 py-0 font-mono text-[8.5px] ${deltaBadge.cls}`}
                                      >
                                        {deltaBadge.text}
                                      </span>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        {metrics.beforeAfterPreview.some(
                          (row) => row.candidateScore === null
                        ) && (
                          <p className="text-[9px] text-slate-400">
                            Scores: N/A (RRF unexposed)
                          </p>
                        )}
                      </div>
                    )}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400 leading-snug">
                  {isRunning
                    ? `Executing ${plan.metadata.name} via POST /api/playground/run...`
                    : `No real run yet — metrics appear only after executing ${plan.metadata.name} above.`}
                </p>
              )}
              {isGraph3d && (
                <div
                  className="space-y-2 border-t border-slate-800/70 pt-2"
                  data-testid="graph-telemetry-panel"
                >
                  <div className="flex items-center justify-between gap-2 text-[9.5px] uppercase tracking-wide text-slate-400">
                    <span>Graph RAG Telemetry</span>
                    <span
                      className={`font-mono normal-case ${
                        executionSource === "demo"
                          ? "text-amber-300"
                          : metrics
                          ? "text-emerald-400/90"
                          : "text-slate-500"
                      }`}
                    >
                      {executionSource === "demo"
                        ? "Demo / Illustrative"
                        : metrics
                        ? "Real backend"
                        : "N/A (no run)"}
                    </span>
                  </div>
                  {executionSource === "demo" ? (
                    <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                      <div className="rounded border border-amber-500/30 bg-amber-500/5 px-2 py-1">
                        <div className="text-slate-400">Demo KG Nodes</div>
                        <div className="font-mono font-semibold text-amber-200">
                          {DEMO_GRAPH_PAYLOAD.total_nodes}
                        </div>
                      </div>
                      <div className="rounded border border-amber-500/30 bg-amber-500/5 px-2 py-1">
                        <div className="text-slate-400">Demo KG Edges</div>
                        <div className="font-mono font-semibold text-amber-200">
                          {DEMO_GRAPH_PAYLOAD.total_edges}
                        </div>
                      </div>
                      <div className="rounded border border-amber-500/30 bg-amber-500/5 px-2 py-1">
                        <div className="text-slate-400">Demo Seeds / Trav.</div>
                        <div className="font-mono font-semibold text-amber-200">
                          {DEMO_GRAPH_PAYLOAD.matched_node_ids.length} /{" "}
                          {DEMO_GRAPH_PAYLOAD.traversed_node_ids.length}
                        </div>
                      </div>
                      <div className="rounded border border-slate-800/70 bg-slate-900/40 px-2 py-1">
                        <div className="text-slate-400">Communities</div>
                        <div className="font-mono font-semibold text-slate-400">
                          N/A
                        </div>
                      </div>
                    </div>
                  ) : metrics ? (
                    <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                      <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                        <div className="text-slate-400">KG Nodes</div>
                        <div className="font-mono font-semibold text-white">
                          {metrics.graphNodesCount ?? "N/A"}
                        </div>
                      </div>
                      <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                        <div className="text-slate-400">KG Edges</div>
                        <div className="font-mono font-semibold text-white">
                          {metrics.graphEdgesCount ?? "N/A"}
                        </div>
                      </div>
                      <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                        <div className="text-slate-400">Chunks Indexed</div>
                        <div className="font-mono font-semibold text-white">
                          {metrics.graphChunksIndexed ?? "N/A"}
                        </div>
                      </div>
                      <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                        <div className="text-slate-400">Cache Hit</div>
                        <div className="font-mono font-semibold text-white">
                          {metrics.graphCacheHit === true
                            ? "Yes (hit)"
                            : metrics.graphCacheHit === false
                            ? "No (built)"
                            : "N/A"}
                        </div>
                      </div>
                      <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                        <div className="text-slate-400">Extractor</div>
                        <div className="font-mono font-semibold text-white">
                          {metrics.graphExtractor ?? "N/A"}
                        </div>
                      </div>
                      <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                        <div className="text-slate-400">Query Entities</div>
                        <div className="font-mono font-semibold text-white">
                          {metrics.graphQueryEntitiesCount ?? "N/A"}
                        </div>
                      </div>
                      <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                        <div className="text-slate-400">Matched Seeds</div>
                        <div className="font-mono font-semibold text-emerald-300">
                          {metrics.graphMatchedSeedsCount ?? "N/A"}
                        </div>
                      </div>
                      <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                        <div className="text-slate-400">Traversed N / E</div>
                        <div className="font-mono font-semibold text-sky-300">
                          {metrics.graphTraversedNodesCount ?? "N/A"} /{" "}
                          {metrics.graphTraversedEdgesCount ?? "N/A"}
                        </div>
                      </div>
                      <div className="rounded border border-slate-800 bg-slate-900/70 px-2 py-1">
                        <div className="text-slate-400">Index Latency</div>
                        <div
                          className={`font-mono font-semibold ${
                            metrics.graphIndexLatencyMs != null
                              ? "text-white"
                              : "text-slate-400"
                          }`}
                        >
                          {metrics.graphIndexLatencyMs != null
                            ? `${metrics.graphIndexLatencyMs.toFixed(1)} ms`
                            : "N/A"}
                        </div>
                      </div>
                      <div
                        className="rounded border border-slate-800/70 bg-slate-900/40 px-2 py-1"
                        title="Community detection is not implemented in backend"
                      >
                        <div className="text-slate-400">Communities</div>
                        <div className="font-mono font-semibold text-slate-400">
                          N/A
                          <span className="ml-1 text-[8px] font-normal text-slate-500">
                            unimpl.
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded border border-slate-800/70 bg-slate-900/40 px-2 py-1 text-[10px] text-slate-400">
                      Communities: <span className="font-mono">N/A (not implemented)</span>
                    </div>
                  )}
                </div>
              )}
              {isAgentic3d && normalizedAgenticConfig && (
                <div className="space-y-3 border-t border-slate-800/70 pt-2.5">
                  {/* 1. Workflow-Local State & Memory Inspector */}
                  <div
                    data-testid="agentic-state-inspector"
                    className="space-y-2 rounded-md border border-cyan-500/30 bg-slate-900/60 p-2.5 text-[10px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold uppercase tracking-wide text-cyan-300">
                        Workflow-Local State &amp; Memory
                      </span>
                      <span className="font-mono text-[9px] text-slate-400">
                        {executionSource === "demo"
                          ? "Demo snapshot"
                          : executionSource === "real"
                          ? "Real trace"
                          : "Static"}
                      </span>
                    </div>

                    <div className="rounded border border-cyan-500/35 bg-cyan-950/30 px-2 py-1 text-[9.5px] leading-snug text-cyan-200">
                      Workflow-local AgentState (ephemeral, compiled without checkpointer — no cross-turn memory)
                    </div>

                    {(() => {
                      const activeState =
                        executionSource === "demo"
                          ? agenticDemoState
                          : executionSource === "real"
                          ? agenticReconstructedState
                          : null;
                      const recLimit = getAgenticRecursionLimit(
                        normalizedAgenticConfig.maxIterations
                      );
                      const snapshotRows: Array<{ label: string; value: string }> =
                        activeState
                          ? [
                              {
                                label: "current_query",
                                value: activeState.currentQuery ?? "N/A",
                              },
                              {
                                label: "seen_queries",
                                value:
                                  activeState.seenQueries.length > 0
                                    ? `${activeState.seenQueries.length} (${activeState.seenQueries.join(" | ")})`
                                    : "N/A",
                              },
                              {
                                label: "iteration",
                                value:
                                  activeState.iteration !== null
                                    ? `${activeState.iteration} / ${activeState.maxIterations}`
                                    : "N/A",
                              },
                              {
                                label: "selected_strategy",
                                value: activeState.selectedStrategy ?? "N/A",
                              },
                              {
                                label: "needs_retrieval",
                                value:
                                  activeState.needsRetrieval === null
                                    ? "N/A"
                                    : String(activeState.needsRetrieval),
                              },
                              {
                                label: "is_sufficient / score",
                                value:
                                  activeState.isSufficient === null &&
                                  activeState.latestScore === null
                                    ? "N/A"
                                    : `${
                                        activeState.isSufficient === null
                                          ? "N/A"
                                          : String(activeState.isSufficient)
                                      } / ${
                                        typeof activeState.latestScore === "number"
                                          ? activeState.latestScore.toFixed(2)
                                          : "N/A"
                                      }`,
                              },
                              {
                                label: "missing_info",
                                value:
                                  activeState.missingInfo &&
                                  activeState.missingInfo.trim().length > 0
                                    ? activeState.missingInfo
                                    : "N/A",
                              },
                              {
                                label: "stopped_reason",
                                value: activeState.stoppedReason ?? "N/A",
                              },
                              {
                                label: "termination_status",
                                value: activeState.terminationStatus ?? "N/A",
                              },
                            ]
                          : [
                              {
                                label: "max_iterations",
                                value: `${normalizedAgenticConfig.maxIterations}`,
                              },
                              {
                                label: "max_llm_calls",
                                value: `${normalizedAgenticConfig.maxLlmCalls}`,
                              },
                              {
                                label: "recursion_limit",
                                value: `${recLimit}`,
                              },
                              {
                                label: "current_query",
                                value: "N/A",
                              },
                              {
                                label: "selected_strategy",
                                value: "N/A",
                              },
                              {
                                label: "stopped_reason",
                                value: "N/A",
                              },
                            ];

                      const safeJsonPayload = activeState ?? {
                        memoryType:
                          "Workflow-local AgentState (ephemeral, no checkpointer)",
                        toolRegistry:
                          "None (3 fixed retrieval actions: dense, mmr, hybrid_rrf)",
                        streamingSupported: false,
                        maxIterations: normalizedAgenticConfig.maxIterations,
                        maxLlmCalls: normalizedAgenticConfig.maxLlmCalls,
                        timeoutS: normalizedAgenticConfig.timeoutS,
                        recursionLimit: recLimit,
                      };

                      return (
                        <>
                          <div className="overflow-hidden rounded border border-slate-800 bg-slate-950/70">
                            <table className="w-full text-[9.5px]">
                              <tbody className="divide-y divide-slate-800/80">
                                {snapshotRows.map((row) => (
                                  <tr key={row.label}>
                                    <td className="px-2 py-1 font-mono text-slate-400 align-top">
                                      {row.label}
                                    </td>
                                    <td className="px-2 py-1 font-mono text-slate-200 text-right break-words max-w-[140px]">
                                      {row.value}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          <details className="rounded border border-slate-800/80 bg-slate-950/60 px-2 py-1">
                            <summary className="cursor-pointer text-[9.5px] font-medium text-slate-400 hover:text-slate-200">
                              Safe AgentState JSON snapshot
                            </summary>
                            <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap font-mono text-[9px] text-slate-300">
                              {JSON.stringify(safeJsonPayload, null, 2)}
                            </pre>
                          </details>
                        </>
                      );
                    })()}
                  </div>

                  {/* 2. Execution Timeline */}
                  <div
                    data-testid="agentic-timeline-panel"
                    className="space-y-2 rounded-md border border-slate-800 bg-slate-900/60 p-2.5 text-[10px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold uppercase tracking-wide text-slate-300">
                        Execution Timeline
                      </span>
                      <span className="font-mono text-[9px] text-slate-400">
                        {agenticTraceSlice.length > 0
                          ? `${
                              executionSource === "demo"
                                ? demoSteps.length
                                : trace.length
                            } steps`
                          : "0 steps"}
                      </span>
                    </div>

                    <p className="rounded border border-slate-800 bg-slate-950/70 px-2 py-1 text-[9px] text-slate-400">
                      Synchronous POST execution (complete trace rendered after finish; no live streaming)
                    </p>

                    {executionSource === "demo" ? (
                      <div className="space-y-1 max-h-48 overflow-y-auto pr-0.5">
                        {demoSteps.map((step, idx) => {
                          const agenticStep = step as AgenticDemoStep;
                          const ev = agenticStep.traceEvent;
                          const isCurrent = activeDemoStep?.idx === idx;
                          const targetNodeId =
                            ev.node || agenticStep.activeNodeIds[0] || "analyze";
                          return (
                            <button
                              key={agenticStep.id}
                              type="button"
                              onClick={() =>
                                handleTimelineItemClick(idx, targetNodeId)
                              }
                              className={`w-full rounded border px-2 py-1 text-left transition-colors ${
                                isCurrent
                                  ? "border-amber-400/70 bg-amber-500/15 text-white"
                                  : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-cyan-500/50"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="font-mono font-semibold text-[9.5px] uppercase truncate">
                                  {idx + 1}. {ev.step}
                                </span>
                                <span className="font-mono text-[9px] text-slate-400 shrink-0">
                                  {ev.latency_ms > 0
                                    ? `${ev.latency_ms.toFixed(0)} ms`
                                    : "N/A"}
                                </span>
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9px]">
                                <span className="rounded bg-slate-800 px-1 py-0 font-mono text-slate-300">
                                  iter {ev.iteration}
                                </span>
                                <span className="rounded bg-slate-800 px-1 py-0 font-mono text-slate-300">
                                  {ev.status}
                                </span>
                                {ev.decision && (
                                  <span className="rounded bg-purple-500/20 px-1 py-0 font-mono text-purple-200 truncate max-w-[120px]">
                                    {ev.decision}
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : executionSource === "real" && trace.length > 0 ? (
                      <div className="space-y-1 max-h-48 overflow-y-auto pr-0.5">
                        {trace.map((ev, idx) => {
                          const isCurrent = agenticActiveStepIndex === idx;
                          const matchedNodeId = plan.nodes.some(
                            (n) => n.id === ev.node
                          )
                            ? ev.node
                            : plan.nodes.find((n) =>
                                n.matchSteps.includes(ev.step)
                              )?.id ?? ev.node;
                          return (
                            <button
                              key={`${ev.step}-${ev.iteration}-${idx}`}
                              type="button"
                              onClick={() =>
                                handleTimelineItemClick(idx, matchedNodeId)
                              }
                              className={`w-full rounded border px-2 py-1 text-left transition-colors ${
                                isCurrent
                                  ? "border-cyan-400/70 bg-cyan-500/15 text-white"
                                  : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-cyan-500/50"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="font-mono font-semibold text-[9.5px] uppercase truncate">
                                  {idx + 1}. {ev.step}
                                </span>
                                <span className="inline-flex items-center gap-0.5 font-mono text-[9px] text-slate-400 shrink-0">
                                  <Clock className="h-2.5 w-2.5" />
                                  {ev.latency_ms > 0
                                    ? `${ev.latency_ms.toFixed(0)} ms`
                                    : "N/A"}
                                </span>
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9px]">
                                <span className="rounded bg-slate-800 px-1 py-0 font-mono text-slate-300">
                                  iter {ev.iteration}
                                </span>
                                <span className="rounded bg-slate-800 px-1 py-0 font-mono text-slate-300">
                                  {ev.status}
                                </span>
                                {ev.decision && (
                                  <span className="rounded bg-cyan-500/20 px-1 py-0 font-mono text-cyan-200 truncate max-w-[120px]">
                                    {ev.decision}
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[9.5px] text-slate-400">
                        No execution trace yet — run Agentic RAG above or switch to Demo.
                      </p>
                    )}
                  </div>

                  {/* 3. Agentic Guardrails & Telemetry */}
                  <div
                    data-testid="agentic-telemetry-panel"
                    className="space-y-2 rounded-md border border-slate-800 bg-slate-900/60 p-2.5 text-[10px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1 font-semibold uppercase tracking-wide text-slate-300">
                        <ShieldAlert className="h-3 w-3 text-rose-400 shrink-0" />
                        Agentic Guardrails &amp; Telemetry
                      </span>
                      <span className="font-mono text-[9px] text-slate-400">
                        {executionSource === "demo"
                          ? "Simulated"
                          : metrics
                          ? "Real"
                          : "Static"}
                      </span>
                    </div>

                    {(() => {
                      const recLimit = getAgenticRecursionLimit(
                        normalizedAgenticConfig.maxIterations
                      );
                      const isReal = executionSource === "real" && metrics !== null;
                      const isDemo = executionSource === "demo";

                      const executedNodesVal = isDemo
                        ? new Set(agenticTraceSlice.map((t) => t.node)).size
                        : isReal && metrics.agenticExecutedNodesCount != null
                        ? metrics.agenticExecutedNodesCount
                        : "N/A";
                      const iterationsVal = isDemo
                        ? agenticDemoState?.iteration ?? "N/A"
                        : isReal && metrics.agenticIterations != null
                        ? metrics.agenticIterations
                        : "N/A";
                      const retrievalActionsVal = isDemo
                        ? agenticTraceSlice.filter((t) => t.step === "retrieve")
                            .length
                        : isReal && metrics.agenticRetrievalAttempts != null
                        ? metrics.agenticRetrievalAttempts
                        : "N/A";
                      const rewritesVal = isDemo
                        ? agenticTraceSlice.filter(
                            (t) =>
                              t.step === "rewrite_query" &&
                              t.status === "retried"
                          ).length
                        : isReal && metrics.agenticRewriteCount != null
                        ? metrics.agenticRewriteCount
                        : "N/A";
                      const guardrailStopsVal = isDemo
                        ? 0
                        : isReal && metrics.agenticGuardrailStops != null
                        ? metrics.agenticGuardrailStops
                        : "N/A";
                      const errorsVal = isDemo
                        ? 0
                        : isReal && metrics.agenticErrorCount != null
                        ? metrics.agenticErrorCount
                        : "N/A";
                      const llmCallsVal = isDemo
                        ? agenticDemoState?.llmCalls ?? "N/A"
                        : isReal
                        ? metrics.llmCalls
                        : "N/A";
                      const totalLatencyVal = isReal
                        ? `${metrics.totalLatencyMs.toFixed(1)} ms`
                        : "N/A";
                      const decisionLatencyVal =
                        isReal && metrics.agenticDecisionLatencyMs != null
                          ? `${metrics.agenticDecisionLatencyMs.toFixed(1)} ms`
                          : "N/A";
                      const tokensVal =
                        isReal && metrics.totalTokens != null
                          ? metrics.totalTokens
                          : "N/A";
                      const citationsVal =
                        isReal && metrics.citationsCount != null
                          ? metrics.citationsCount
                          : "N/A";

                      const cells: Array<{ label: string; value: string | number }> = [
                        {
                          label: "Max Iterations",
                          value: normalizedAgenticConfig.maxIterations,
                        },
                        {
                          label: "Max LLM Calls",
                          value: normalizedAgenticConfig.maxLlmCalls,
                        },
                        { label: "Recursion Limit", value: recLimit },
                        { label: "Executed Nodes", value: executedNodesVal },
                        { label: "Iterations", value: iterationsVal },
                        { label: "Retrieval Actions", value: retrievalActionsVal },
                        { label: "Rewrites / Retries", value: rewritesVal },
                        { label: "Guardrail Stops", value: guardrailStopsVal },
                        { label: "Errors", value: errorsVal },
                        { label: "LLM Calls", value: llmCallsVal },
                        { label: "Tool Registry Calls", value: "N/A" },
                        { label: "Total Latency", value: totalLatencyVal },
                        { label: "Decision Latency", value: decisionLatencyVal },
                        { label: "Tokens", value: tokensVal },
                        { label: "Citations", value: citationsVal },
                      ];

                      return (
                        <div className="grid grid-cols-2 gap-1.5 text-[9.5px]">
                          {cells.map((cell) => (
                            <div
                              key={cell.label}
                              className={`rounded border px-2 py-1 ${
                                cell.value === "N/A"
                                  ? "border-slate-800/70 bg-slate-900/40"
                                  : "border-slate-800 bg-slate-900/75"
                              }`}
                            >
                              <div className="text-slate-400">{cell.label}</div>
                              <div
                                className={`font-mono font-semibold ${
                                  cell.value === "N/A"
                                    ? "text-slate-400"
                                    : "text-white"
                                }`}
                              >
                                {cell.value}
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                </div>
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
