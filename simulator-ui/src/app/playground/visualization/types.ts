import type { GraphPayload, StrategyId, TraceEvent, TraceStatus } from "../types";

export type MultiAgentArchitectureId = "multi_agent";

export type VisualizationArchitectureId = StrategyId | MultiAgentArchitectureId;

export type RendererMode = "2d" | "3d";

export type ExecutionSource = "static" | "demo" | "real";

export type LaneId =
  | "indexing"
  | "query"
  | "shared"
  | "keyword"
  | "semantic"
  | "optional";

export type EdgeSemanticRole =
  | "ingest"
  | "embed-index"
  | "store"
  | "query-input"
  | "embed-query"
  | "search"
  | "augment"
  | "generate"
  | "output"
  | "passthrough"
  | "keyword-search"
  | "semantic-search"
  | "fuse"
  | "rerank"
  | "bypass-rerank"
  | "graph-index"
  | "graph-traverse"
  | "graph-backfill"
  | "route-direct"
  | "route-retrieve"
  | "strategy-dispatch"
  | "evidence-grade"
  | "rewrite-loop"
  | "guardrail-stop";

export type NodeCategory =
  | "source"
  | "processing"
  | "embedding"
  | "storage"
  | "retrieval"
  | "ai"
  | "output"
  | "control";

export type EdgeKind = "primary" | "retry" | "branch";

export type PlaybackStatus =
  | "idle"
  | "ready"
  | "playing"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export type PlaybackSpeed = 0.5 | 1 | 2 | 4;

export type PlaybackOutcome = "completed" | "failed" | "cancelled";

export type Vec3 = [number, number, number];

export interface NodePosition2D {
  x: number;
  y: number;
  w?: number;
  h?: number;
}

export interface ArchitectureNode {
  id: string;
  label: string;
  sublabel?: string;
  category: NodeCategory;
  description?: string;
  lane?: LaneId;
  role?: string;
  responsibilities?: string[];
  configSummary?: Record<string, string>;
  position2d: NodePosition2D;
  position3d: Vec3;
  matchSteps: string[];
  status?: TraceStatus;
  /** Corresponding node ID in the alternate renderer when topologies differ (e.g., Naive 9-node 3D topology). */
  mappedNodeId?: string;
  metadata?: Record<string, unknown>;
}

export interface ArchitectureEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  packetLabel?: string;
  lane?: LaneId;
  semanticRole?: EdgeSemanticRole;
  dashed?: boolean;
  curveY?: number;
  directional: boolean;
  kind?: EdgeKind;
  active?: boolean;
  highlighted?: boolean;
  metadata?: Record<string, unknown>;
}

export interface ArchitectureMetadata {
  id: VisualizationArchitectureId;
  name: string;
  tagline: string;
  description: string;
  whenToUse: string;
  steps: string[];
  usesExistingModules: string[];
  isSample3dTopology?: boolean;
  sampleNote?: string;
}

/** Reuse the existing playground TraceEvent contract rather than duplicating it. */
export type ExecutionEvent = TraceEvent;

export interface SelectedComponent {
  type: "node" | "edge";
  id: string;
}

export interface PlaybackState {
  status: PlaybackStatus;
  stepIndex: number;
  totalSteps: number;
  speed: number;
}

export interface CameraPreset {
  position: Vec3;
  target: Vec3;
}

export interface AdvancedPlanConfig {
  candidateK?: number;
  denseWeight?: number;
  useReranker?: boolean;
  rerankerModel?: string;
  contextMode?: string;
  topK?: number;
}

export interface RankComparisonPreviewRow {
  chunkId: string;
  docId: string;
  section: string | null;
  candidateRank: number | null;
  finalRank: number | null;
  rankDelta: number | null;
  candidateScore: number | null;
  finalScore: number | null;
  status: "promoted" | "demoted" | "unchanged" | "dropped" | "new";
}

/** Real execution metrics derived strictly from PlaygroundResponse (never fabricated). */
export interface ExecutionMetricsSnapshot {
  retrievalLatencyMs: number;
  totalLatencyMs: number;
  contextChars: number;
  contextTokensApprox: number;
  chunksCount: number;
  llmCalls: number;
  totalTokens: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  estimatedCostUsd: number | null;
  recallAtK: number | null;
  mrr: number | null;
  ndcgAtK: number | null;
  k: number;
  metricsAvailable: boolean;
  metricsReason?: string | null;
  providerUsed?: string;
  modelUsed?: string;
  retrieverMode?: string;
  /** Advanced RAG real & honestly-unavailable metrics (null means unavailable from backend). */
  candidatePoolCount?: number | null;
  rerankedCount?: number | null;
  keywordCandidatesCount?: number | null;
  semanticCandidatesCount?: number | null;
  rerankerLatencyMs?: number | null;
  corpusLatencyMs?: number | null;
  queryTransformLatencyMs?: number | null;
  generateLatencyMs?: number | null;
  citationsCount?: number | null;
  rankChangesSummary?: {
    promoted: number;
    demoted: number;
    unchanged: number;
    dropped: number;
    added: number;
  } | null;
  beforeAfterPreview?: RankComparisonPreviewRow[] | null;
  beforeAfterCandidateMethod?: string | null;
  beforeAfterFinalMethod?: string | null;
  advancedRerankerActive?: boolean | null;
  /** Graph RAG real & honestly-unavailable metrics (null means unavailable from backend). */
  graphNodesCount?: number | null;
  graphEdgesCount?: number | null;
  graphChunksIndexed?: number | null;
  graphCacheHit?: boolean | null;
  graphExtractor?: string | null;
  graphQueryEntitiesCount?: number | null;
  graphMatchedSeedsCount?: number | null;
  graphTraversedNodesCount?: number | null;
  graphTraversedEdgesCount?: number | null;
  graphIndexLatencyMs?: number | null;
  graphCommunityCount?: number | null;
  /** Agentic RAG real & honestly-unavailable metrics (null means unavailable from backend). */
  agenticIterations?: number | null;
  agenticRetrievalAttempts?: number | null;
  agenticRewriteCount?: number | null;
  agenticGuardrailStops?: number | null;
  agenticErrorCount?: number | null;
  agenticExecutedNodesCount?: number | null;
  agenticDecisionLatencyMs?: number | null;
  agenticSelectedStrategy?: string | null;
  agenticLatestGradeScore?: number | null;
  agenticTerminationReason?: string | null;
  agenticDirectAnswer?: boolean | null;
  agenticToolCallCount?: number | null;
}

export interface AgenticPlanConfig {
  maxIterations?: number;
  maxLlmCalls?: number;
  timeoutS?: number;
  topK?: number;
  corpusMode?: string;
  embeddingModel?: string;
  chunkMaxTokens?: number;
  model?: string;
  provider?: string;
}

export interface GraphPlanConfig {
  extractor?: string;
  maxChunks?: number;
  hops?: number;
  maxNodes?: number;
  hybridBackfill?: boolean;
  corpusMode?: string;
  topK?: number;
  model?: string;
  provider?: string;
}

export type GraphSelection =
  | { kind: "entity"; id: string }
  | { kind: "edge"; key: string };

export interface GraphFilterState {
  search: string;
  entityType: string;
  traversedOnly: boolean;
}

export interface VisualizationPlan {
  architectureId: VisualizationArchitectureId;
  metadata: ArchitectureMetadata;
  canvas2d: {
    width: number;
    height: number;
  };
  nodes: ArchitectureNode[];
  edges: ArchitectureEdge[];
  source:
    | "playground-layout"
    | "sample-3d-naive"
    | "naive-3d"
    | "advanced-3d"
    | "modular-3d"
    | "graph-3d"
    | "agentic-3d"
    | "multi-agent-3d";
  executionSource?: ExecutionSource;
  advancedConfig?: AdvancedPlanConfig;
  modularConfig?: ModularPlanConfig;
  graphConfig?: GraphPlanConfig;
  agenticConfig?: AgenticPlanConfig;
}

export interface VisualizationState {
  rendererMode: RendererMode;
  executionSource: ExecutionSource;
  demoStepIndex: number;
  architectureId: VisualizationArchitectureId;
  executionId: string | null;
  isRunning: boolean;
  events: ExecutionEvent[];
  selected: SelectedComponent | null;
  hoveredNodeId: string | null;
  playback: PlaybackState;
  executionOutcome?: PlaybackOutcome | null;
  metrics: ExecutionMetricsSnapshot | null;
  graphPayload: GraphPayload | null;
  graphSelection: GraphSelection | null;
  graphFilters: GraphFilterState;
  webglError: string | null;
  /** Decoupled per-architecture 3D camera state preserved across 2D <-> 3D switches. */
  cameraStates: Partial<Record<VisualizationArchitectureId, CameraPreset>>;
}

export interface ModularPlanConfig {
  retriever?: string;
  queryTransform?: string;
  reranker?: string;
  contextBuilder?: string;
  model?: string;
  embeddingModel?: string;
  candidateK?: number;
  denseWeight?: number;
  topK?: number;
  corpusMode?: string;
  chunkMaxTokens?: number;
  provider?: string;
  compatibilityWarnings?: string[];
}

export interface WebGLSupportResult {
  supported: boolean;
  reason?: string;
}

export interface Bounds3D {
  center: Vec3;
  radius: number;
  min: Vec3;
  max: Vec3;
}
