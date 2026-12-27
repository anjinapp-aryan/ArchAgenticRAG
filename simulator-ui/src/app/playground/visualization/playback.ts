import type { TraceEvent, TraceStatus } from "../types";
import type {
  AdvancedPlanConfig,
  AgenticPlanConfig,
  ArchitectureEdge,
  ArchitectureNode,
  ExecutionSource,
  GraphPlanConfig,
  LaneId,
  ModularPlanConfig,
  PlaybackOutcome,
  PlaybackSpeed,
  PlaybackStatus,
  RendererMode,
  VisualizationArchitectureId,
  VisualizationPlan,
} from "./types";
import {
  buildAdvancedDemoSteps,
  buildAgenticDemoSteps,
  buildGraphDemoSteps,
  buildModularDemoSteps,
  buildMultiAgentDemoSteps,
  buildVisualizationPlan,
  deriveNodeStatuses,
  getActiveNodeIdsForStep,
  NAIVE_RAG_DEMO_STEPS,
  resolveSelectedEdgeId,
  resolveSelectedNodeId,
  type AgenticDemoStateSnapshot,
  type GraphDemoPhase,
} from "./plans";

export const PLAYBACK_BASE_INTERVAL_MS = 2000;

export const PLAYBACK_SPEED_OPTIONS: readonly PlaybackSpeed[] = [0.5, 1, 2, 4];

export function getPlaybackStepIntervalMs(speed: number): number {
  const validSpeed =
    typeof speed === "number" && Number.isFinite(speed) && speed > 0
      ? speed
      : 1;
  return Math.round(PLAYBACK_BASE_INTERVAL_MS / validSpeed);
}

export function clampStepIndex(index: number, totalSteps: number): number {
  if (!Number.isFinite(totalSteps) || totalSteps <= 0) {
    return -1;
  }
  const maxIndex = Math.trunc(totalSteps) - 1;
  if (maxIndex < 0) return -1;
  if (!Number.isFinite(index)) {
    return Number.isNaN(index) ? 0 : index > 0 ? maxIndex : 0;
  }
  return Math.max(0, Math.min(maxIndex, Math.trunc(index)));
}

export function getNextStepIndex(
  currentIndex: number,
  totalSteps: number,
  loop: boolean
): number {
  if (!Number.isFinite(totalSteps) || totalSteps <= 0) {
    return -1;
  }
  const maxIndex = Math.trunc(totalSteps) - 1;
  if (maxIndex < 0) return -1;
  if (!Number.isFinite(currentIndex)) {
    return 0;
  }
  const idx = Math.trunc(currentIndex);
  if (idx < 0) return 0;
  if (idx >= maxIndex) {
    return loop ? 0 : maxIndex;
  }
  return idx + 1;
}

export function getPrevStepIndex(
  currentIndex: number,
  totalSteps: number,
  loop: boolean
): number {
  if (!Number.isFinite(totalSteps) || totalSteps <= 0) {
    return -1;
  }
  const maxIndex = Math.trunc(totalSteps) - 1;
  if (maxIndex < 0) return -1;
  if (!Number.isFinite(currentIndex)) {
    return loop ? maxIndex : 0;
  }
  const idx = Math.trunc(currentIndex);
  if (idx <= 0) {
    return loop ? maxIndex : 0;
  }
  if (idx > maxIndex) {
    return maxIndex;
  }
  return idx - 1;
}

export interface NormalizedPlaybackEvent {
  eventId: string;
  executionId: string | null;
  sequenceNumber: number;
  timestamp: string | null;
  eventType: string;
  architecture: VisualizationArchitectureId;
  sourceMode: ExecutionSource;
  activeNodeIds: string[];
  activeEdgeIds: string[];
  completedNodeIds: string[];
  visitedNodeIds: string[];
  completedEdgeIds: string[];
  failedNodeIds: string[];
  nodeStatusById: Record<string, TraceStatus>;
  label: string;
  phase: LaneId;
  status: TraceStatus;
  durationMs: number | null;
  decision: string | null;
  iteration: number | null;
  inputSummary: string | null;
  outputSummary: string | null;
  errorSummary: string | null;
  metadata: Record<string, unknown>;
  graphPhase?: GraphDemoPhase;
  agenticStateSnapshot?: AgenticDemoStateSnapshot | null;
  rawTraceEvent?: TraceEvent | null;
}

export interface PlaybackTimeline {
  architecture: VisualizationArchitectureId;
  rendererMode: RendererMode;
  sourceMode: ExecutionSource;
  executionId: string | null;
  totalSteps: number;
  events: NormalizedPlaybackEvent[];
}

export interface BuildPlaybackTimelineOptions {
  architecture: VisualizationArchitectureId;
  rendererMode: RendererMode;
  executionSource: ExecutionSource;
  executionId?: string | null;
  query?: string;
  trace?: TraceEvent[];
  plan2d?: VisualizationPlan;
  plan3d?: VisualizationPlan;
  advancedConfig?: AdvancedPlanConfig;
  modularConfig?: ModularPlanConfig;
  graphConfig?: GraphPlanConfig;
  agenticConfig?: AgenticPlanConfig;
  executionError?: string | null;
}

export interface DeriveEffectivePlaybackStatusOptions {
  executionSource: ExecutionSource;
  playbackStatus: PlaybackStatus;
  executionOutcome?: PlaybackOutcome | null;
  isRunning: boolean;
  totalSteps: number;
  stepIndex: number;
}

const STEP_LABELS: Record<string, string> = {
  corpus: "Load Corpus",
  analyze: "Analyze Query",
  direct_answer: "Direct Answer",
  select_strategy: "Select Strategy",
  retrieve: "Retrieve Passages",
  hybrid_retrieve: "Hybrid Retrieve",
  graph_index: "Index Knowledge Graph",
  graph_traverse: "Graph Traversal",
  hybrid_backfill: "Hybrid Backfill",
  query_transform: "Transform Query",
  rerank: "Rerank Candidates",
  context: "Build Context",
  context_builder: "Build Context",
  grade_evidence: "Grade Evidence",
  rewrite_query: "Rewrite Query",
  loop_guard: "Guardrail Check",
  budget_guard: "Guardrail Check",
  generate: "Generate Answer",
  error: "Execution Error",
  "agent.selected": "Coordinator Selected",
  planner_agent: "Planner Agent",
  retriever_agent: "Retriever Specialist",
  graph_agent: "Graph Specialist",
  tool_operator_agent: "Tool Operator",
  verifier_agent: "Verifier Specialist",
  "agent.waiting_approval": "Approval Gate",
  "agent.aggregated": "Result Aggregator",
};

const SENSITIVE_KEY_SNAKE_RE =
  /(?:api[_-]?key|apikey|secret|password|passwd|private[_-]?key|authorization|credential|(?:^|[_-])token(?:$|[_-]))/i;
const SENSITIVE_KEY_CAMEL_RE = /(?:apiKey|privateKey|[a-z]Token(?![a-z]))/;

const SUMMARY_MAX_LEN = 260;

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_SNAKE_RE.test(key) || SENSITIVE_KEY_CAMEL_RE.test(key);
}

function redactSecretsInText(value: string): string {
  return value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{4,}\b/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{4,}\b/g, "[REDACTED]")
    .replace(/\bgsk_[A-Za-z0-9_-]{6,}\b/g, "[REDACTED]")
    .replace(/\bhf_[A-Za-z0-9_-]{6,}\b/g, "[REDACTED]")
    .replace(/\bAIza[A-Za-z0-9_-]{10,}\b/g, "[REDACTED]")
    .replace(
      /\b(api[_-]?key|secret|password|passwd|token)\s*([:=])\s*(['"]?)[^\s,'";}]+\3/gi,
      "$1$2[REDACTED]"
    );
}

function sanitizeSummary(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = redactSecretsInText(value)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  if (cleaned.length <= SUMMARY_MAX_LEN) return cleaned;
  return `${cleaned.slice(0, SUMMARY_MAX_LEN - 1)}…`;
}

function sanitizeUnknown(
  value: unknown,
  seen: WeakSet<object>,
  depth = 0
): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return redactSecretsInText(value);
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "boolean") {
    return value;
  }
  if (depth >= 8) {
    return "[Truncated]";
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    return value.map((item) => sanitizeUnknown(item, seen, depth + 1));
  }
  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>).sort(
      ([a], [b]) => a.localeCompare(b)
    );
    for (const [key, val] of entries) {
      if (isSensitiveKey(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeUnknown(val, seen, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

function sanitizeMetadata(
  metadata: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  if (!metadata || typeof metadata !== "object") return {};
  const result = sanitizeUnknown(metadata, new WeakSet<object>(), 0);
  return result && typeof result === "object" && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : {};
}

function sanitizeTraceEvent(ev: TraceEvent): TraceEvent {
  return {
    step: ev.step,
    node: ev.node,
    iteration: ev.iteration,
    status: ev.status,
    decision:
      typeof ev.decision === "string"
        ? redactSecretsInText(ev.decision)
        : ev.decision,
    detail: typeof ev.detail === "string" ? redactSecretsInText(ev.detail) : "",
    latency_ms: ev.latency_ms,
    metadata: sanitizeMetadata(ev.metadata),
  };
}

function dedupePreservingOrder(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    if (id && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

function formatStepLabel(step: string): string {
  const mapped = STEP_LABELS[step];
  if (mapped) return mapped;
  return step
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function extractRealTimestamp(
  metadata: Record<string, unknown> | null | undefined
): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  const raw = metadata.timestamp;
  if (typeof raw !== "string") return null;
  const trimmed = redactSecretsInText(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isNodeEnabledForStep(
  node: ArchitectureNode,
  status: TraceStatus
): boolean {
  if (status === "skipped") return true;
  return node.metadata?.enabled !== false;
}

function getMatchingNodeIds3dForStep(
  plan3d: VisualizationPlan,
  trace: TraceEvent[],
  stepIndex: number
): string[] {
  const ev = trace[stepIndex];
  const nodeById = new Map(plan3d.nodes.map((n) => [n.id, n]));
  const raw = getActiveNodeIdsForStep(plan3d.nodes, trace, stepIndex);
  return dedupePreservingOrder(
    raw.filter((id) => {
      const node = nodeById.get(id);
      return node ? isNodeEnabledForStep(node, ev.status) : false;
    })
  );
}

function getMatchingNodeIdsForStep(
  plan2d: VisualizationPlan,
  plan3d: VisualizationPlan,
  rendererMode: RendererMode,
  trace: TraceEvent[],
  stepIndex: number
): string[] {
  if (rendererMode === "3d") {
    return getMatchingNodeIds3dForStep(plan3d, trace, stepIndex);
  }
  const ev = trace[stepIndex];
  const node2dById = new Map(plan2d.nodes.map((n) => [n.id, n]));
  const raw2d = getActiveNodeIdsForStep(plan2d.nodes, trace, stepIndex).filter(
    (id) => {
      const node = node2dById.get(id);
      return node ? isNodeEnabledForStep(node, ev.status) : false;
    }
  );
  if (raw2d.length > 0) {
    return dedupePreservingOrder(raw2d);
  }

  // Fallback for steps like "corpus" in 2D layouts without a dedicated corpus node.
  const ids3d = getMatchingNodeIds3dForStep(plan3d, trace, stepIndex);
  const mapped: string[] = [];
  for (const id3d of ids3d) {
    const resolved = resolveSelectedNodeId(plan2d, id3d);
    if (resolved) {
      const node2d = node2dById.get(resolved);
      if (node2d && isNodeEnabledForStep(node2d, ev.status)) {
        mapped.push(resolved);
      }
    }
  }
  return dedupePreservingOrder(mapped);
}

interface RealRunContext {
  architecture: VisualizationArchitectureId;
  trace: TraceEvent[];
  rerankerBypassed: boolean;
  backfillSkipped: boolean;
}

function buildRealRunContext(
  architecture: VisualizationArchitectureId,
  trace: TraceEvent[],
  plan3d: VisualizationPlan
): RealRunContext {
  const rerankEvent = trace.find((e) => e.step === "rerank");
  const rerankerNode3d = plan3d.nodes.find((n) => n.id === "reranker");
  const rerankerBypassed =
    rerankerNode3d?.metadata?.enabled === false ||
    rerankEvent?.status === "skipped" ||
    rerankEvent?.status === "fallback";

  const backfillEvent = trace.find((e) => e.step === "hybrid_backfill");
  const backfillNode3d = plan3d.nodes.find((n) => n.id === "hybrid_backfill");
  const backfillSkipped =
    backfillNode3d?.metadata?.enabled === false ||
    backfillEvent?.status === "skipped";

  return {
    architecture,
    trace,
    rerankerBypassed,
    backfillSkipped,
  };
}

function getLatestAnalyzeDecision(
  trace: TraceEvent[],
  upToIndex: number
): string | null {
  for (let idx = upToIndex; idx >= 0; idx -= 1) {
    if (trace[idx].step === "analyze" && trace[idx].decision) {
      return trace[idx].decision;
    }
  }
  return null;
}

function isEdgeAllowedForRealStep(
  edge: ArchitectureEdge,
  ctx: RealRunContext,
  stepIndex: number,
  prevEvent: TraceEvent | null,
  currEvent: TraceEvent
): boolean {
  if (edge.active === false) {
    return false;
  }

  // Non-agentic bypassed optional stages never fire incoming edges when skipped.
  if (
    ctx.architecture !== "agentic" &&
    currEvent.status === "skipped" &&
    (currEvent.step === "rerank" || currEvent.step === "hybrid_backfill")
  ) {
    return false;
  }

  if (ctx.architecture === "advanced") {
    if (ctx.rerankerBypassed) {
      if (
        edge.id === "rrf_fusion->reranker" ||
        edge.id === "reranker->context_assembly" ||
        edge.id === "rrf->rerank:2"
      ) {
        return false;
      }
    } else if (edge.id === "rrf_fusion->context_assembly") {
      return false;
    }
  }

  if (ctx.architecture === "modular") {
    if (ctx.rerankerBypassed) {
      if (
        edge.target === "reranker" ||
        edge.id === "reranker->context_builder" ||
        edge.id === "ret->rr:1"
      ) {
        return false;
      }
    } else if (edge.id === "retriever_bypass->context_builder") {
      return false;
    }
  }

  if (ctx.architecture === "graph" && ctx.backfillSkipped) {
    if (
      edge.id === "bfs_traversal->hybrid_backfill" ||
      edge.id === "hybrid_backfill->context_assembly"
    ) {
      return false;
    }
  }

  if (ctx.architecture === "agentic") {
    const analyzeDecision = getLatestAnalyzeDecision(ctx.trace, stepIndex);
    if (analyzeDecision === "DIRECT") {
      if (
        edge.id === "analyze->select_strategy" ||
        edge.id === "analyze->select:1"
      ) {
        return false;
      }
    } else if (analyzeDecision === "RETRIEVE") {
      if (
        edge.id === "analyze->direct_answer" ||
        edge.id === "analyze->direct:0"
      ) {
        return false;
      }
    }

    if (prevEvent?.step === "grade_evidence") {
      if (currEvent.step === "generate") {
        if (
          edge.id === "grade_evidence->rewrite_query" ||
          edge.id === "grade_evidence->loop_guard" ||
          edge.id === "grade->rewrite:5"
        ) {
          return false;
        }
      } else if (currEvent.step === "rewrite_query") {
        if (
          edge.id === "grade_evidence->generate" ||
          edge.id === "grade_evidence->loop_guard" ||
          edge.id === "grade->gen:4"
        ) {
          return false;
        }
      } else if (currEvent.step === "loop_guard") {
        if (
          edge.id === "grade_evidence->generate" ||
          edge.id === "grade_evidence->rewrite_query" ||
          edge.id === "grade->gen:4"
        ) {
          return false;
        }
      }
    }

    if (prevEvent?.step === "rewrite_query") {
      const retried =
        prevEvent.status === "retried" ||
        currEvent.step === "select_strategy";
      if (retried) {
        if (
          edge.id === "rewrite_query->generate" ||
          edge.id === "grade->gen:4"
        ) {
          return false;
        }
      } else if (
        edge.id === "rewrite_query->select_strategy" ||
        edge.id === "rewrite->select:6"
      ) {
        return false;
      }
    }

    if (prevEvent?.step === "loop_guard") {
      if (
        edge.id === "rewrite->select:6" ||
        edge.id === "rewrite_query->select_strategy"
      ) {
        return false;
      }
    }
  }

  return true;
}

function selectEdgesForStep(
  plan: VisualizationPlan,
  ctx: RealRunContext,
  stepIndex: number,
  prevActiveNodes: string[],
  fallbackSourceNodes: string[],
  currActiveNodes: string[],
  prevEvent: TraceEvent | null,
  currEvent: TraceEvent,
  priorVisitedNodes: string[] = []
): string[] {
  const prevSet = new Set(prevActiveNodes);
  const fallbackSet = new Set(fallbackSourceNodes);
  const visitedSet = new Set(priorVisitedNodes);
  const currSet = new Set(currActiveNodes);
  const useFallbackSources =
    ctx.architecture !== "agentic" &&
    prevEvent?.status === "skipped" &&
    fallbackSourceNodes.length > 0;

  const selected: string[] = [];
  for (const edge of plan.edges) {
    if (
      !isEdgeAllowedForRealStep(edge, ctx, stepIndex, prevEvent, currEvent)
    ) {
      continue;
    }
    const isDirectTransition =
      prevSet.has(edge.source) && currSet.has(edge.target);
    const isBypassTransition =
      useFallbackSources &&
      fallbackSet.has(edge.source) &&
      currSet.has(edge.target);
    const isMultiAgentDagTransition =
      ctx.architecture === "multi_agent" &&
      visitedSet.has(edge.source) &&
      currSet.has(edge.target);
    const isIntraStep = currSet.has(edge.source) && currSet.has(edge.target);

    if (isDirectTransition || isBypassTransition || isMultiAgentDagTransition || isIntraStep) {
      selected.push(edge.id);
    }
  }
  return dedupePreservingOrder(selected);
}

function getPhaseForStep(
  activePlan: VisualizationPlan,
  plan3d: VisualizationPlan,
  activeNodeIds: string[],
  stepIndex: number,
  trace: TraceEvent[]
): LaneId {
  const byIdActive = new Map(activePlan.nodes.map((n) => [n.id, n]));
  for (const id of activeNodeIds) {
    const lane = byIdActive.get(id)?.lane;
    if (lane) return lane;
  }

  const ids3d = getMatchingNodeIds3dForStep(plan3d, trace, stepIndex);
  const byId3d = new Map(plan3d.nodes.map((n) => [n.id, n]));
  for (const id3d of ids3d) {
    const lane = byId3d.get(id3d)?.lane;
    if (lane) return lane;
  }

  const stepName = trace[stepIndex]?.step;
  if (stepName === "corpus" || stepName === "graph_index") {
    return "indexing";
  }
  return "query";
}

function deriveInputSummary(
  ev: TraceEvent,
  stepIndex: number,
  query?: string
): string | null {
  const metaInput =
    typeof ev.metadata?.input_summary === "string"
      ? ev.metadata.input_summary
      : typeof ev.metadata?.current_query === "string"
      ? ev.metadata.current_query
      : typeof ev.metadata?.query === "string"
      ? ev.metadata.query
      : null;
  if (metaInput) {
    return sanitizeSummary(metaInput);
  }
  if (
    query &&
    (stepIndex === 0 ||
      ev.step === "analyze" ||
      ev.step === "retrieve" ||
      ev.step === "hybrid_retrieve" ||
      ev.step === "query_transform" ||
      ev.step === "graph_traverse")
  ) {
    return sanitizeSummary(query);
  }
  return null;
}

function buildDemoTimeline(
  options: BuildPlaybackTimelineOptions,
  plan2d: VisualizationPlan,
  plan3d: VisualizationPlan
): PlaybackTimeline {
  const {
    architecture,
    rendererMode,
    executionId = null,
    query,
    advancedConfig,
    modularConfig,
    graphConfig,
    agenticConfig,
  } = options;

  const valid2dNodes = new Set(plan2d.nodes.map((n) => n.id));
  const valid2dEdges = new Set(plan2d.edges.map((e) => e.id));
  const valid3dNodes = new Set(plan3d.nodes.map((n) => n.id));
  const valid3dEdges = new Set(plan3d.edges.map((e) => e.id));

  interface RawDemoItem {
    id?: string;
    label: string;
    phase: LaneId;
    activeNodeIds: string[];
    activeEdgeIds: string[];
    summary: string;
    graphPhase?: GraphDemoPhase;
    traceEvent?: TraceEvent;
    stateSnapshot?: AgenticDemoStateSnapshot;
  }

  let rawSteps: RawDemoItem[] = [];
  switch (architecture) {
    case "naive":
      rawSteps = NAIVE_RAG_DEMO_STEPS;
      break;
    case "advanced":
      rawSteps = buildAdvancedDemoSteps(advancedConfig);
      break;
    case "modular":
      rawSteps = buildModularDemoSteps(modularConfig);
      break;
    case "graph":
      rawSteps = buildGraphDemoSteps(graphConfig);
      break;
    case "agentic":
      rawSteps = buildAgenticDemoSteps(agenticConfig);
      break;
    case "multi_agent":
      rawSteps = buildMultiAgentDemoSteps();
      break;
    default:
      rawSteps = [];
  }

  const node3dById = new Map(plan3d.nodes.map((n) => [n.id, n]));
  const priorVisitedNodes: string[] = [];
  const priorVisitedEdges: string[] = [];
  const events: NormalizedPlaybackEvent[] = [];

  for (let i = 0; i < rawSteps.length; i += 1) {
    const step = rawSteps[i];
    const resolvedNodes =
      rendererMode === "2d"
        ? dedupePreservingOrder(
            step.activeNodeIds
              .map((id) => resolveSelectedNodeId(plan2d, id))
              .filter((id): id is string => Boolean(id && valid2dNodes.has(id)))
          )
        : dedupePreservingOrder(
            step.activeNodeIds.filter((id) => valid3dNodes.has(id))
          );

    const resolvedEdges =
      rendererMode === "2d"
        ? dedupePreservingOrder(
            step.activeEdgeIds
              .map((id) => resolveSelectedEdgeId(plan2d, id))
              .filter((id): id is string => Boolean(id && valid2dEdges.has(id)))
          )
        : dedupePreservingOrder(
            step.activeEdgeIds.filter((id) => valid3dEdges.has(id))
          );

    const activeNodeSet = new Set(resolvedNodes);
    const activeEdgeSet = new Set(resolvedEdges);
    const status: TraceStatus = step.traceEvent?.status ?? "completed";

    const completedNodeIds = dedupePreservingOrder(
      priorVisitedNodes.filter((id) => !activeNodeSet.has(id))
    );
    const visitedNodeIds = dedupePreservingOrder([
      ...priorVisitedNodes,
      ...resolvedNodes,
    ]);
    const completedEdgeIds = dedupePreservingOrder(
      priorVisitedEdges.filter((id) => !activeEdgeSet.has(id))
    );

    for (const id of resolvedNodes) {
      if (!priorVisitedNodes.includes(id)) priorVisitedNodes.push(id);
    }
    for (const eid of resolvedEdges) {
      if (!priorVisitedEdges.includes(eid)) priorVisitedEdges.push(eid);
    }

    const firstNode3d = step.activeNodeIds
      .map((id) => node3dById.get(id))
      .find(Boolean);
    const eventType =
      step.traceEvent?.step ||
      firstNode3d?.matchSteps[0] ||
      step.phase ||
      `demo_${i + 1}`;

    const sanitizedMeta = step.traceEvent
      ? sanitizeMetadata(step.traceEvent.metadata)
      : {};

    const rawDecision = step.traceEvent?.decision ?? null;
    const decision =
      typeof rawDecision === "string" ? sanitizeSummary(rawDecision) : null;

    const demoQuery = step.stateSnapshot?.currentQuery ?? query ?? null;
    const inputSummary =
      i === 0 || step.stateSnapshot?.currentQuery
        ? sanitizeSummary(demoQuery)
        : null;

    events.push({
      eventId: step.id ?? `demo-${architecture}-${i}`,
      executionId,
      sequenceNumber: i,
      timestamp: null,
      eventType,
      architecture,
      sourceMode: "demo",
      activeNodeIds: resolvedNodes,
      activeEdgeIds: resolvedEdges,
      completedNodeIds,
      visitedNodeIds,
      completedEdgeIds,
      failedNodeIds: [],
      nodeStatusById: {},
      label: step.label,
      phase: step.phase,
      status,
      durationMs: null,
      decision,
      iteration:
        typeof step.traceEvent?.iteration === "number"
          ? step.traceEvent.iteration
          : null,
      inputSummary,
      outputSummary: sanitizeSummary(step.summary),
      errorSummary: null,
      metadata: sanitizedMeta,
      graphPhase: architecture === "graph" ? step.graphPhase : undefined,
      agenticStateSnapshot:
        architecture === "agentic" ? step.stateSnapshot ?? null : null,
      rawTraceEvent: null,
    });
  }

  return {
    architecture,
    rendererMode,
    sourceMode: "demo",
    executionId,
    totalSteps: events.length,
    events,
  };
}

function buildRealTimeline(
  options: BuildPlaybackTimelineOptions,
  plan2d: VisualizationPlan,
  plan3d: VisualizationPlan
): PlaybackTimeline {
  const {
    architecture,
    rendererMode,
    executionId = null,
    query,
    trace = [],
    executionError = null,
  } = options;

  if (!Array.isArray(trace) || trace.length === 0) {
    return {
      architecture,
      rendererMode,
      sourceMode: "real",
      executionId,
      totalSteps: 0,
      events: [],
    };
  }

  const activePlan = rendererMode === "3d" ? plan3d : plan2d;
  const ctx = buildRealRunContext(architecture, trace, plan3d);
  const valid2dEdgeIds = new Set(plan2d.edges.map((e) => e.id));
  const edge3dById = new Map(plan3d.edges.map((e) => [e.id, e]));

  const priorVisitedNodes: string[] = [];
  const priorVisitedNodes3d: string[] = [];
  const priorVisitedEdges: string[] = [];
  const failedSet = new Set<string>();
  const events: NormalizedPlaybackEvent[] = [];

  let prevActiveNodes: string[] = [];
  let prevActiveNodes3d: string[] = [];
  let lastNonSkippedNodes: string[] = [];
  let lastNonSkippedNodes3d: string[] = [];

  for (let i = 0; i < trace.length; i += 1) {
    const ev = trace[i];
    const prevEvent = i > 0 ? trace[i - 1] : null;

    const currActiveNodes3d = getMatchingNodeIds3dForStep(plan3d, trace, i);
    const currActiveNodes = getMatchingNodeIdsForStep(
      plan2d,
      plan3d,
      rendererMode,
      trace,
      i
    );

    const edges3d = selectEdgesForStep(
      plan3d,
      ctx,
      i,
      prevActiveNodes3d,
      lastNonSkippedNodes3d,
      currActiveNodes3d,
      prevEvent,
      ev,
      priorVisitedNodes3d
    );

    let currActiveEdges: string[];
    if (rendererMode === "3d") {
      currActiveEdges = edges3d;
    } else {
      const direct2dEdges = selectEdgesForStep(
        plan2d,
        ctx,
        i,
        prevActiveNodes,
        lastNonSkippedNodes,
        currActiveNodes,
        prevEvent,
        ev,
        priorVisitedNodes
      );

      if (direct2dEdges.length > 0) {
        currActiveEdges = direct2dEdges;
      } else {
        const mapped2d: string[] = [];
        for (const edge3dId of edges3d) {
          const edge3d = edge3dById.get(edge3dId);
          if (edge3d) {
            const src2d = resolveSelectedNodeId(plan2d, edge3d.source);
            const tgt2d = resolveSelectedNodeId(plan2d, edge3d.target);
            if (src2d && tgt2d && src2d === tgt2d) {
              continue;
            }
          }
          const resolvedEdgeId = resolveSelectedEdgeId(plan2d, edge3dId);
          if (!resolvedEdgeId || !valid2dEdgeIds.has(resolvedEdgeId)) {
            continue;
          }
          const edge2d = plan2d.edges.find((e) => e.id === resolvedEdgeId);
          if (
            edge2d &&
            isEdgeAllowedForRealStep(edge2d, ctx, i, prevEvent, ev)
          ) {
            mapped2d.push(resolvedEdgeId);
          }
        }
        currActiveEdges = dedupePreservingOrder(mapped2d);
      }
    }

    const nodeStatusById = deriveNodeStatuses(activePlan.nodes, trace, i);
    for (const [nodeId, status] of Object.entries(nodeStatusById)) {
      if (status === "error") {
        failedSet.add(nodeId);
      }
    }
    if (ev.status === "error") {
      for (const nodeId of currActiveNodes) {
        failedSet.add(nodeId);
      }
    }

    const activeNodeSet = new Set(currActiveNodes);
    const activeEdgeSet = new Set(currActiveEdges);

    const visitedNodeIds = dedupePreservingOrder([
      ...priorVisitedNodes,
      ...currActiveNodes,
    ]);
    for (const id3d of currActiveNodes3d) {
      if (!priorVisitedNodes3d.includes(id3d)) {
        priorVisitedNodes3d.push(id3d);
      }
    }
    const completedNodeIds = dedupePreservingOrder(
      priorVisitedNodes.filter(
        (id) => !activeNodeSet.has(id) && !failedSet.has(id)
      )
    );
    const completedEdgeIds = dedupePreservingOrder(
      priorVisitedEdges.filter((id) => !activeEdgeSet.has(id))
    );
    const failedNodeIds = dedupePreservingOrder([
      ...visitedNodeIds.filter((id) => failedSet.has(id)),
      ...activePlan.nodes
        .map((n) => n.id)
        .filter((id) => failedSet.has(id)),
    ]);

    for (const id of currActiveNodes) {
      if (!priorVisitedNodes.includes(id)) priorVisitedNodes.push(id);
    }
    for (const eid of currActiveEdges) {
      if (!priorVisitedEdges.includes(eid)) priorVisitedEdges.push(eid);
    }

    const isErrorEvent =
      ev.status === "error" ||
      ev.step === "error" ||
      ev.step === "budget_guard";
    const sanitizedEvent = sanitizeTraceEvent(ev);
    const durationMs =
      typeof ev.latency_ms === "number" &&
      Number.isFinite(ev.latency_ms) &&
      ev.latency_ms > 0
        ? ev.latency_ms
        : null;

    const decision =
      typeof sanitizedEvent.decision === "string" &&
      sanitizedEvent.decision.trim().length > 0
        ? sanitizeSummary(sanitizedEvent.decision)
        : null;

    const errorSummary = isErrorEvent
      ? sanitizeSummary(
          sanitizedEvent.detail ||
            executionError ||
            sanitizedEvent.decision ||
            "Execution error"
        )
      : null;

    const outputSummary = isErrorEvent
      ? null
      : sanitizeSummary(sanitizedEvent.detail || sanitizedEvent.decision);

    events.push({
      eventId: `${executionId ?? architecture}-step-${i}-${ev.step}`,
      executionId,
      sequenceNumber: i,
      timestamp: extractRealTimestamp(ev.metadata),
      eventType: ev.step,
      architecture,
      sourceMode: "real",
      activeNodeIds: currActiveNodes,
      activeEdgeIds: currActiveEdges,
      completedNodeIds,
      visitedNodeIds,
      completedEdgeIds,
      failedNodeIds,
      nodeStatusById,
      label: formatStepLabel(ev.step),
      phase: getPhaseForStep(activePlan, plan3d, currActiveNodes, i, trace),
      status: ev.status,
      durationMs,
      decision,
      iteration:
        typeof ev.iteration === "number" && Number.isFinite(ev.iteration)
          ? ev.iteration
          : null,
      inputSummary: deriveInputSummary(ev, i, query),
      outputSummary,
      errorSummary,
      metadata: sanitizedEvent.metadata,
      graphPhase: architecture === "graph" ? "all" : undefined,
      agenticStateSnapshot: null,
      rawTraceEvent: sanitizedEvent,
    });

    prevActiveNodes = currActiveNodes;
    prevActiveNodes3d = currActiveNodes3d;
    if (ev.status !== "skipped") {
      lastNonSkippedNodes = currActiveNodes;
      lastNonSkippedNodes3d = currActiveNodes3d;
    }
  }

  return {
    architecture,
    rendererMode,
    sourceMode: "real",
    executionId,
    totalSteps: events.length,
    events,
  };
}

export function buildPlaybackTimeline(
  options: BuildPlaybackTimelineOptions
): PlaybackTimeline {
  const {
    architecture,
    rendererMode,
    executionSource,
    executionId = null,
    trace = [],
    advancedConfig,
    modularConfig,
    graphConfig,
    agenticConfig,
  } = options;

  if (executionSource === "static") {
    return {
      architecture,
      rendererMode,
      sourceMode: "static",
      executionId,
      totalSteps: 0,
      events: [],
    };
  }

  const plan2d =
    options.plan2d ??
    buildVisualizationPlan(architecture, {
      rendererMode: "2d",
      executionSource,
      trace,
      advancedConfig,
      modularConfig,
      graphConfig,
      agenticConfig,
    });
  const plan3d =
    options.plan3d ??
    buildVisualizationPlan(architecture, {
      rendererMode: "3d",
      executionSource,
      trace,
      advancedConfig,
      modularConfig,
      graphConfig,
      agenticConfig,
    });

  if (executionSource === "demo") {
    return buildDemoTimeline(options, plan2d, plan3d);
  }

  return buildRealTimeline(options, plan2d, plan3d);
}

export function getPlaybackFrameAt(
  timeline: PlaybackTimeline,
  stepIndex: number
): NormalizedPlaybackEvent | null {
  if (!timeline || !Array.isArray(timeline.events)) {
    return null;
  }
  if (typeof stepIndex !== "number" || !Number.isFinite(stepIndex)) {
    return null;
  }
  const idx = Math.trunc(stepIndex);
  if (idx < 0 || idx >= timeline.events.length) {
    return null;
  }
  return timeline.events[idx] ?? null;
}

export function deriveEffectivePlaybackStatus({
  executionSource,
  playbackStatus,
  executionOutcome = null,
  isRunning,
  totalSteps,
  stepIndex,
}: DeriveEffectivePlaybackStatusOptions): PlaybackStatus {
  if (
    executionSource === "static" ||
    (totalSteps <= 0 && !executionOutcome && !isRunning)
  ) {
    return "idle";
  }

  if (
    executionSource === "real" &&
    !isRunning &&
    executionOutcome === "failed" &&
    (playbackStatus === "idle" ||
      playbackStatus === "completed" ||
      totalSteps <= 0)
  ) {
    return "failed";
  }

  if (
    executionSource === "real" &&
    !isRunning &&
    executionOutcome === "cancelled" &&
    (playbackStatus === "idle" ||
      playbackStatus === "completed" ||
      totalSteps <= 0)
  ) {
    return "cancelled";
  }

  if (
    totalSteps > 0 &&
    stepIndex < 0 &&
    !isRunning &&
    playbackStatus === "idle"
  ) {
    return "ready";
  }

  return playbackStatus;
}
