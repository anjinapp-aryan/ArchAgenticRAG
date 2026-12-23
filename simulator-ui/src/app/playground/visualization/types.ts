import type { StrategyId, TraceEvent, TraceStatus } from "../types";

export type RendererMode = "2d" | "3d";

export type ExecutionSource = "static" | "demo" | "real";

export type LaneId = "indexing" | "query" | "shared";

export type EdgeSemanticRole =
  | "ingest"
  | "embed-index"
  | "store"
  | "query-input"
  | "embed-query"
  | "search"
  | "augment"
  | "generate"
  | "output";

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

export type PlaybackStatus = "idle" | "playing" | "paused" | "completed";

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
}

export interface ArchitectureMetadata {
  id: StrategyId;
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
}

export interface VisualizationPlan {
  architectureId: StrategyId;
  metadata: ArchitectureMetadata;
  canvas2d: {
    width: number;
    height: number;
  };
  nodes: ArchitectureNode[];
  edges: ArchitectureEdge[];
  source: "playground-layout" | "sample-3d-naive" | "naive-3d";
  executionSource?: ExecutionSource;
}

export interface VisualizationState {
  rendererMode: RendererMode;
  executionSource: ExecutionSource;
  demoStepIndex: number;
  architectureId: StrategyId;
  executionId: string | null;
  isRunning: boolean;
  events: ExecutionEvent[];
  selected: SelectedComponent | null;
  hoveredNodeId: string | null;
  playback: PlaybackState;
  metrics: ExecutionMetricsSnapshot | null;
  webglError: string | null;
  /** Decoupled per-architecture 3D camera state preserved across 2D <-> 3D switches. */
  cameraStates: Partial<Record<StrategyId, CameraPreset>>;
}

export interface ModularPlanConfig {
  retriever?: string;
  queryTransform?: string;
  reranker?: string;
  contextBuilder?: string;
  model?: string;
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
