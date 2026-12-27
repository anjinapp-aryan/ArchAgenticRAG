import type {
  PlaygroundResponse,
  StrategyId,
  StrategyMeta,
  TraceEvent,
  TraceStatus,
} from "../types";
import type {
  AdvancedPlanConfig,
  AgenticPlanConfig,
  ArchitectureEdge,
  ArchitectureNode,
  Bounds3D,
  CameraPreset,
  ExecutionMetricsSnapshot,
  ExecutionSource,
  GraphPlanConfig,
  ModularPlanConfig,
  NodeCategory,
  RendererMode,
  Vec3,
  VisualizationArchitectureId,
  VisualizationPlan,
  WebGLSupportResult,
} from "./types";
import {
  NAIVE_2D_TO_3D_EDGE_MAP,
  NAIVE_2D_TO_3D_NODE_MAP,
  NAIVE_3D_TO_2D_EDGE_MAP,
  NAIVE_3D_TO_2D_NODE_MAP,
  NAIVE_RAG_3D_EDGES,
  NAIVE_RAG_3D_NODES,
} from "./naive-rag-3d";
import {
  ADVANCED_2D_TO_3D_EDGE_MAP,
  ADVANCED_2D_TO_3D_NODE_MAP,
  ADVANCED_3D_TO_2D_EDGE_MAP,
  ADVANCED_3D_TO_2D_NODE_MAP,
  buildAdvancedRag3dEdges,
  buildAdvancedRag3dNodes,
} from "./advanced-rag-3d";
import {
  buildModularRag3dEdges,
  buildModularRag3dNodes,
  getModular2dTo3dEdgeMap,
  getModular2dTo3dNodeMap,
  MODULAR_3D_TO_2D_EDGE_MAP,
  MODULAR_3D_TO_2D_NODE_MAP,
} from "./modular-rag-3d";
import {
  buildGraphRag3dEdges,
  buildGraphRag3dNodes,
  GRAPH_2D_TO_3D_EDGE_MAP,
  GRAPH_2D_TO_3D_NODE_MAP,
  GRAPH_3D_TO_2D_EDGE_MAP,
  GRAPH_3D_TO_2D_NODE_MAP,
} from "./graph-rag-3d";
import {
  AGENTIC_2D_TO_3D_EDGE_MAP,
  AGENTIC_2D_TO_3D_NODE_MAP,
  AGENTIC_3D_TO_2D_EDGE_MAP,
  AGENTIC_3D_TO_2D_NODE_MAP,
  buildAgenticRag3dEdges,
  buildAgenticRag3dNodes,
} from "./agentic-rag-3d";
import {
  MULTI_AGENT_2D_LAYOUT,
  MULTI_AGENT_2D_TO_3D_EDGE_MAP,
  MULTI_AGENT_2D_TO_3D_NODE_MAP,
  MULTI_AGENT_3D_EDGES,
  MULTI_AGENT_3D_NODES,
  MULTI_AGENT_3D_TO_2D_EDGE_MAP,
  MULTI_AGENT_3D_TO_2D_NODE_MAP,
} from "./multi-agent-3d";

export * from "./graph-rag-3d";
export * from "./agentic-rag-3d";
export * from "./multi-agent-3d";

export {
  NAIVE_2D_TO_3D_EDGE_MAP,
  NAIVE_2D_TO_3D_NODE_MAP,
  NAIVE_3D_TO_2D_EDGE_MAP,
  NAIVE_3D_TO_2D_NODE_MAP,
  NAIVE_RAG_CAMERA_PRESETS,
  NAIVE_RAG_DEMO_STEPS,
  LANE_COLORS,
  LANE_LABELS,
} from "./naive-rag-3d";

export {
  ADVANCED_2D_TO_3D_EDGE_MAP,
  ADVANCED_2D_TO_3D_NODE_MAP,
  ADVANCED_3D_TO_2D_EDGE_MAP,
  ADVANCED_3D_TO_2D_NODE_MAP,
  ADVANCED_LANE_COLORS,
  ADVANCED_RAG_CAMERA_PRESETS,
  ADVANCED_RAG_DEMO_STEPS,
  ADVANCED_RAG_3D_EDGES,
  ADVANCED_RAG_3D_NODES,
  buildAdvancedDemoSteps,
  buildAdvancedRag3dEdges,
  buildAdvancedRag3dNodes,
  DEFAULT_ADVANCED_PLAN_CONFIG,
  normalizeAdvancedConfig,
} from "./advanced-rag-3d";

export {
  BGE_RERANKER_MODEL_ID,
  buildModularDemoSteps,
  buildModularRag3dEdges,
  buildModularRag3dNodes,
  DEFAULT_EMBEDDING_MODEL_ID,
  DEFAULT_MODULAR_PLAN_CONFIG,
  getActiveModularRetrieverNodeId,
  getModular2dTo3dEdgeMap,
  getModular2dTo3dNodeMap,
  JINA_RERANKER_MODEL_ID,
  MINILM_EMBEDDING_MODEL_ID,
  MODULAR_2D_TO_3D_EDGE_MAP,
  MODULAR_2D_TO_3D_NODE_MAP,
  MODULAR_3D_TO_2D_EDGE_MAP,
  MODULAR_3D_TO_2D_NODE_MAP,
  MODULAR_BAY_LABELS,
  MODULAR_MODULE_COLORS,
  MODULAR_RAG_3D_EDGES,
  MODULAR_RAG_3D_NODES,
  MODULAR_RAG_CAMERA_PRESETS,
  MODULAR_RAG_DEMO_STEPS,
  MODULAR_RETRIEVER_NODE_ID,
  normalizeModularConfig,
} from "./modular-rag-3d";

interface RawLayoutNode {
  id: string;
  label: string;
  sublabel?: string;
  category: NodeCategory;
  description: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  matchSteps?: string[];
}

interface RawLayoutEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
  curveY?: number;
  kind?: "primary" | "retry" | "branch";
}

interface RawStrategyLayout {
  width: number;
  height: number;
  nodes: RawLayoutNode[];
  edges: RawLayoutEdge[];
}

/**
 * Single source of truth for the existing 2D SVG layouts across all five RAG architectures.
 * Coordinates match the pre-existing ArchitectureDiagram output to prevent visual regression.
 */
export const ARCHITECTURE_LAYOUTS_2D: Record<StrategyId, RawStrategyLayout> = {
  naive: {
    width: 820,
    height: 140,
    nodes: [
      {
        id: "corpus",
        label: "Docling Chunks",
        sublabel: "data/corpus/peps",
        category: "source",
        description: "Source documents parsed and chunked with Docling HybridChunker.",
        x: 30,
        y: 42,
        w: 145,
        h: 56,
        matchSteps: ["corpus"],
      },
      {
        id: "embed",
        label: "Dense Embed",
        sublabel: "FastEmbed + Qdrant",
        category: "embedding",
        description: "Encodes chunks and queries into dense vectors stored in Qdrant.",
        x: 225,
        y: 42,
        w: 155,
        h: 56,
        matchSteps: ["retrieve"],
      },
      {
        id: "context",
        label: "Top-K Context",
        sublabel: "format_documents",
        category: "retrieval",
        description: "Retrieves the top-K cosine-similar chunks and formats them into the prompt.",
        x: 430,
        y: 42,
        w: 150,
        h: 56,
        matchSteps: ["retrieve"],
      },
      {
        id: "generate",
        label: "LLM Generate",
        sublabel: "basic_rag.PROMPT",
        category: "ai",
        description: "Generates a grounded answer from the retrieved context in one LLM call.",
        x: 630,
        y: 42,
        w: 155,
        h: 56,
        matchSteps: ["generate"],
      },
    ],
    edges: [
      { from: "corpus", to: "embed", kind: "primary" },
      { from: "embed", to: "context", label: "Top-K", kind: "primary" },
      { from: "context", to: "generate", kind: "primary" },
    ],
  },
  advanced: {
    width: 900,
    height: 170,
    nodes: [
      {
        id: "dense",
        label: "Dense Vector",
        sublabel: "Cosine",
        category: "embedding",
        description: "Semantic vector similarity search over chunk embeddings.",
        x: 24,
        y: 20,
        w: 140,
        h: 48,
        matchSteps: ["hybrid_retrieve"],
      },
      {
        id: "bm25",
        label: "BM25 Sparse",
        sublabel: "Qdrant/bm25",
        category: "retrieval",
        description: "Lexical sparse retrieval for exact IDs, symbols, and keywords.",
        x: 24,
        y: 98,
        w: 140,
        h: 48,
        matchSteps: ["hybrid_retrieve"],
      },
      {
        id: "rrf",
        label: "Client RRF",
        sublabel: "Candidate Pool",
        category: "processing",
        description: "Reciprocal Rank Fusion merging dense and sparse candidate lists.",
        x: 215,
        y: 54,
        w: 145,
        h: 58,
        matchSteps: ["hybrid_retrieve"],
      },
      {
        id: "rerank",
        label: "Cross-Encoder",
        sublabel: "FastEmbedRerank",
        category: "processing",
        description: "Optional cross-encoder reranking of the candidate pool.",
        x: 408,
        y: 54,
        w: 150,
        h: 58,
        matchSteps: ["rerank"],
      },
      {
        id: "compress",
        label: "Context Select",
        sublabel: "Compress / Window",
        category: "processing",
        description: "Applies extractive compression, neighbor windowing, or standard selection.",
        x: 604,
        y: 54,
        w: 142,
        h: 58,
        matchSteps: ["context"],
      },
      {
        id: "generate",
        label: "LLM Answer",
        sublabel: "Grounded",
        category: "ai",
        description: "Single-pass grounded answer generation from refined context.",
        x: 778,
        y: 54,
        w: 102,
        h: 58,
        matchSteps: ["generate"],
      },
    ],
    edges: [
      { from: "dense", to: "rrf", kind: "primary" },
      { from: "bm25", to: "rrf", kind: "primary" },
      { from: "rrf", to: "rerank", label: "cand K", kind: "primary" },
      { from: "rerank", to: "compress", label: "top K", kind: "primary" },
      { from: "compress", to: "generate", kind: "primary" },
    ],
  },
  modular: {
    width: 880,
    height: 150,
    nodes: [
      {
        id: "tx",
        label: "Query Transform",
        sublabel: "none/rewrite/decompose/HyDE",
        category: "processing",
        description: "Optional query rewrite, decomposition, or HyDE expansion stage.",
        x: 18,
        y: 44,
        w: 160,
        h: 58,
        matchSteps: ["query_transform"],
      },
      {
        id: "ret",
        label: "Retriever",
        sublabel: "dense/MMR/hybrid",
        category: "retrieval",
        description: "Swappable dense, MMR, or hybrid RRF retrieval stage.",
        x: 212,
        y: 44,
        w: 142,
        h: 58,
        matchSteps: ["retrieve"],
      },
      {
        id: "rr",
        label: "Reranker",
        sublabel: "optional ONNX",
        category: "processing",
        description: "Optional ONNX cross-encoder reranking stage.",
        x: 386,
        y: 44,
        w: 132,
        h: 58,
        matchSteps: ["rerank"],
      },
      {
        id: "ctx",
        label: "Context Builder",
        sublabel: "std/compress/win",
        category: "processing",
        description: "Formats standard, compressed, or neighbor-windowed context passages.",
        x: 550,
        y: 44,
        w: 142,
        h: 58,
        matchSteps: ["context_builder"],
      },
      {
        id: "gen",
        label: "Generator",
        sublabel: "selected provider",
        category: "ai",
        description: "Generates the grounded response with the selected provider and model.",
        x: 724,
        y: 44,
        w: 136,
        h: 58,
        matchSteps: ["generate"],
      },
    ],
    edges: [
      { from: "tx", to: "ret", kind: "primary" },
      { from: "ret", to: "rr", kind: "primary" },
      { from: "rr", to: "ctx", kind: "primary" },
      { from: "ctx", to: "gen", kind: "primary" },
    ],
  },
  graph: {
    width: 890,
    height: 160,
    nodes: [
      {
        id: "index",
        label: "Cached KG",
        sublabel: "NetworkX JSON",
        category: "storage",
        description: "Disk-cached NetworkX directed knowledge graph built from corpus chunks.",
        x: 20,
        y: 48,
        w: 140,
        h: 58,
        matchSteps: ["graph_index"],
      },
      {
        id: "match",
        label: "Entity Match",
        sublabel: "Query -> Seeds",
        category: "processing",
        description: "Extracts query entities and maps them to seed graph nodes.",
        x: 196,
        y: 48,
        w: 138,
        h: 58,
        matchSteps: ["graph_traverse"],
      },
      {
        id: "bfs",
        label: "K-Hop Traverse",
        sublabel: "Neighbors & Edges",
        category: "retrieval",
        description: "Traverses k-hop neighbors and collects typed relationship triples.",
        x: 370,
        y: 48,
        w: 146,
        h: 58,
        matchSteps: ["graph_traverse"],
      },
      {
        id: "chunks",
        label: "Support Chunks",
        sublabel: "+ optional RRF",
        category: "storage",
        description: "Gathers supporting source chunks with optional hybrid RRF backfill.",
        x: 552,
        y: 48,
        w: 148,
        h: 58,
        matchSteps: ["graph_traverse", "hybrid_backfill"],
      },
      {
        id: "gen",
        label: "LLM Answer",
        sublabel: "Triples + Passages",
        category: "ai",
        description: "Generates an answer grounded in both explicit graph triples and chunks.",
        x: 734,
        y: 48,
        w: 136,
        h: 58,
        matchSteps: ["generate"],
      },
    ],
    edges: [
      { from: "index", to: "match", kind: "primary" },
      { from: "match", to: "bfs", kind: "primary" },
      { from: "bfs", to: "chunks", kind: "primary" },
      { from: "chunks", to: "gen", kind: "primary" },
    ],
  },
  agentic: {
    width: 900,
    height: 225,
    nodes: [
      {
        id: "analyze",
        label: "Analyze",
        sublabel: "Need retrieval?",
        category: "control",
        description: "Decides whether the query needs corpus retrieval or a direct answer.",
        x: 20,
        y: 78,
        w: 118,
        h: 54,
        matchSteps: ["analyze"],
      },
      {
        id: "direct",
        label: "Direct Answer",
        sublabel: "No retrieval",
        category: "output",
        description: "Answers directly when retrieval is unnecessary.",
        x: 20,
        y: 158,
        w: 118,
        h: 48,
        matchSteps: ["direct_answer"],
      },
      {
        id: "select",
        label: "Select Strategy",
        sublabel: "dense/MMR/hybrid",
        category: "control",
        description: "Selects dense, MMR, or hybrid retrieval for the current iteration.",
        x: 184,
        y: 78,
        w: 138,
        h: 54,
        matchSteps: ["select_strategy"],
      },
      {
        id: "retrieve",
        label: "Retrieve",
        sublabel: "Qdrant Store",
        category: "retrieval",
        description: "Executes the selected retrieval strategy against the vector store.",
        x: 368,
        y: 78,
        w: 122,
        h: 54,
        matchSteps: ["retrieve"],
      },
      {
        id: "grade",
        label: "Grade Evidence",
        sublabel: "Sufficient?",
        category: "control",
        description: "Grades whether retrieved passages sufficiently ground an answer.",
        x: 536,
        y: 78,
        w: 132,
        h: 54,
        matchSteps: ["grade_evidence"],
      },
      {
        id: "rewrite",
        label: "Rewrite Query",
        sublabel: "Bounded retry",
        category: "processing",
        description: "Rewrites weak queries inside hard iteration and LLM-call guardrails.",
        x: 360,
        y: 14,
        w: 138,
        h: 46,
        matchSteps: ["rewrite_query", "loop_guard"],
      },
      {
        id: "gen",
        label: "Generate",
        sublabel: "Grounded Answer",
        category: "ai",
        description: "Synthesizes the final grounded answer after evidence checks pass or cap.",
        x: 724,
        y: 78,
        w: 148,
        h: 54,
        matchSteps: ["generate"],
      },
    ],
    edges: [
      { from: "analyze", to: "direct", label: "NO", dashed: true, kind: "branch" },
      { from: "analyze", to: "select", label: "YES", kind: "primary" },
      { from: "select", to: "retrieve", kind: "primary" },
      { from: "retrieve", to: "grade", kind: "primary" },
      { from: "grade", to: "gen", label: "OK / max", kind: "primary" },
      { from: "grade", to: "rewrite", label: "Retry", dashed: true, curveY: -10, kind: "retry" },
      { from: "rewrite", to: "select", label: "Loop", dashed: true, curveY: -10, kind: "retry" },
    ],
  },
};

/**
 * Naive RAG 3D two-lane topology and bidirectional maps live in `./naive-rag-3d.ts`
 * and are re-exported above to keep architecture topology separate from generic helpers.
 */

export const CATEGORY_COLORS: Record<NodeCategory, string> = {
  source: "#06b6d4",
  processing: "#818cf8",
  embedding: "#a855f7",
  storage: "#3b82f6",
  retrieval: "#22d3ee",
  ai: "#a855f7",
  output: "#10b981",
  control: "#f59e0b",
};

export const STATUS_COLORS: Record<TraceStatus, string> = {
  completed: "#10b981",
  retried: "#3b82f6",
  skipped: "#f59e0b",
  fallback: "#f59e0b",
  error: "#ef4444",
};

export function getCategoryColor(category: NodeCategory): string {
  return CATEGORY_COLORS[category] ?? "#64748b";
}

export function getStatusColor(status?: TraceStatus): string | null {
  return status ? STATUS_COLORS[status] ?? null : null;
}

function shortenLabel(value: string, maxLen = 22): string {
  const short = value.includes("/") ? value.split("/").pop() || value : value;
  return short.length > maxLen ? `${short.slice(0, maxLen - 1)}…` : short;
}

function project2dTo3d(
  x: number,
  y: number,
  w: number,
  h: number,
  canvasWidth: number,
  canvasHeight: number
): Vec3 {
  const cx = canvasWidth / 2;
  const cy = canvasHeight / 2;
  const nx = (x + w / 2 - cx) / Math.max(1, canvasWidth);
  const ny = (cy - (y + h / 2)) / Math.max(1, canvasHeight);
  return [
    Number((nx * 16).toFixed(2)),
    Number((ny * 4.2 + 0.35).toFixed(2)),
    0,
  ];
}

export function deriveNodeStatuses(
  nodes: ArchitectureNode[],
  trace: TraceEvent[] = [],
  activeStepIndex?: number | null
): Record<string, TraceStatus> {
  const map: Record<string, TraceStatus> = {};
  const priority: Record<TraceStatus, number> = {
    error: 4,
    retried: 3,
    completed: 2,
    fallback: 2,
    skipped: 1,
  };
  const limit =
    typeof activeStepIndex === "number" && activeStepIndex >= 0
      ? Math.min(trace.length, activeStepIndex + 1)
      : trace.length;

  for (const node of nodes) {
    const steps = node.matchSteps;
    let best: TraceStatus | undefined;
    for (let i = 0; i < limit; i += 1) {
      const ev = trace[i];
      if (steps.includes(ev.step)) {
        if (!best || priority[ev.status] >= priority[best]) {
          best = ev.status;
        }
      }
    }
    if (best) {
      map[node.id] = best;
    }
  }
  return map;
}

export function getActiveNodeIdsForStep(
  nodes: ArchitectureNode[],
  trace: TraceEvent[] = [],
  activeStepIndex?: number | null
): string[] {
  if (
    typeof activeStepIndex !== "number" ||
    activeStepIndex < 0 ||
    activeStepIndex >= trace.length
  ) {
    return [];
  }
  const stepName = trace[activeStepIndex].step;
  return nodes.filter((n) => n.matchSteps.includes(stepName)).map((n) => n.id);
}

export interface BuildPlanOptions {
  rendererMode?: RendererMode;
  executionSource?: ExecutionSource;
  meta?: StrategyMeta;
  trace?: TraceEvent[];
  modularConfig?: ModularPlanConfig;
  advancedConfig?: AdvancedPlanConfig;
  graphConfig?: GraphPlanConfig;
  agenticConfig?: AgenticPlanConfig;
  activeStepIndex?: number | null;
}

export function buildVisualizationPlan(
  strategy: VisualizationArchitectureId,
  options: BuildPlanOptions = {}
): VisualizationPlan {
  const {
    rendererMode = "2d",
    executionSource = traceHasData(options.trace) ? "real" : "static",
    meta,
    trace = [],
    modularConfig,
    advancedConfig,
    graphConfig,
    agenticConfig,
    activeStepIndex = null,
  } = options;

  if (strategy === "multi_agent") {
    const maMetadata = {
      id: "multi_agent" as const,
      name: meta?.name ?? "Multi-Agent Coordinator (Phase 12)",
      tagline: meta?.tagline ?? "LangGraph Bounded Coordinator -> Registered Specialists",
      description:
        meta?.description ??
        "Controlled multi-agent delegation across server-authorized specialist identities, dependency DAGs, runtime tool approvals, and versioned SQLite state.",
      whenToUse:
        meta?.when_to_use ??
        "Multi-step workflows combining planning, bounded parallel retrieval/graph analysis, controlled tools, and untrusted output verification.",
      steps: meta?.steps ?? [
        "Coordinator Plan",
        "Bounded Delegation",
        "Parallel Specialist Wave",
        "Approval Gate",
        "Verifier & Aggregation",
      ],
      usesExistingModules: meta?.uses_existing_modules ?? [
        "langgraph.graph.StateGraph",
        "archagenticrag.playground.multi_agent",
        "archagenticrag.playground.authorization",
        "archagenticrag.playground.agui",
      ],
      isSample3dTopology: false,
      sampleNote:
        executionSource === "demo"
          ? "Demo / simulated Phase 12 multi-agent flow only — no backend execution performed."
          : executionSource === "real"
          ? "Status badges reflect real POST /api/playground/agents/run delegation & approval records."
          : "Static Phase 12 bounded Multi-Agent architecture (no privilege escalation, cycle/depth caps, bound approvals).",
    };
    if (rendererMode === "3d") {
      const statusMap = deriveNodeStatuses(MULTI_AGENT_3D_NODES, trace, activeStepIndex);
      return {
        architectureId: "multi_agent",
        metadata: maMetadata,
        canvas2d: {
          width: MULTI_AGENT_2D_LAYOUT.width,
          height: MULTI_AGENT_2D_LAYOUT.height,
        },
        nodes: MULTI_AGENT_3D_NODES.map((node) => ({
          ...node,
          status: executionSource === "real" ? statusMap[node.id] : undefined,
        })),
        edges: MULTI_AGENT_3D_EDGES.map((edge) => ({ ...edge })),
        source: "multi-agent-3d",
        executionSource,
      };
    }
    const maNodes2d: ArchitectureNode[] = MULTI_AGENT_2D_LAYOUT.nodes.map((node) => {
      const w = node.w ?? 145;
      const h = node.h ?? 56;
      return {
        id: node.id,
        label: node.label,
        sublabel: node.sublabel,
        category: node.category,
        description: node.description,
        position2d: { x: node.x, y: node.y, w, h },
        position3d: project2dTo3d(
          node.x,
          node.y,
          w,
          h,
          MULTI_AGENT_2D_LAYOUT.width,
          MULTI_AGENT_2D_LAYOUT.height
        ),
        matchSteps: node.matchSteps,
        mappedNodeId: MULTI_AGENT_2D_TO_3D_NODE_MAP[node.id],
      };
    });
    const statusMap2d = deriveNodeStatuses(maNodes2d, trace, activeStepIndex);
    const maEdges2d: ArchitectureEdge[] = MULTI_AGENT_2D_LAYOUT.edges.map((edge, idx) => ({
      id: `${edge.from}->${edge.to}:${idx}`,
      source: edge.from,
      target: edge.to,
      label: edge.label,
      dashed: edge.dashed,
      curveY: edge.curveY,
      directional: true,
      kind: edge.kind ?? "primary",
    }));
    return {
      architectureId: "multi_agent",
      metadata: maMetadata,
      canvas2d: {
        width: MULTI_AGENT_2D_LAYOUT.width,
        height: MULTI_AGENT_2D_LAYOUT.height,
      },
      nodes: maNodes2d.map((node) => ({
        ...node,
        status: executionSource === "real" ? statusMap2d[node.id] : undefined,
      })),
      edges: maEdges2d,
      source: "playground-layout",
      executionSource,
    };
  }

  const raw = ARCHITECTURE_LAYOUTS_2D[strategy];

  const baseMetadata = {
    id: strategy,
    name: meta?.name ?? strategy.toUpperCase(),
    tagline: meta?.tagline ?? "",
    description: meta?.description ?? "",
    whenToUse: meta?.when_to_use ?? "",
    steps: meta?.steps ?? [],
    usesExistingModules: meta?.uses_existing_modules ?? [],
  };

  if (strategy === "naive" && rendererMode === "3d") {
    const statusMap = deriveNodeStatuses(NAIVE_RAG_3D_NODES, trace, activeStepIndex);
    return {
      architectureId: strategy,
      metadata: {
        ...baseMetadata,
        isSample3dTopology: false,
        sampleNote:
          executionSource === "demo"
            ? "Demo / simulated data flow animation only — no backend call executed and no real metrics generated."
            : executionSource === "real"
            ? "Status badges and metrics reflect the real POST /api/playground/run execution."
            : "Static two-lane Naive RAG architecture (offline indexing + online query sharing one Embedding Model).",
      },
      canvas2d: { width: raw.width, height: raw.height },
      nodes: NAIVE_RAG_3D_NODES.map((node) => ({
        ...node,
        status: executionSource === "real" ? statusMap[node.id] : undefined,
      })),
      edges: NAIVE_RAG_3D_EDGES.map((edge) => ({ ...edge })),
      source: "naive-3d",
      executionSource,
    };
  }

  if (strategy === "advanced" && rendererMode === "3d") {
    const advNodes = buildAdvancedRag3dNodes(advancedConfig);
    const advEdges = buildAdvancedRag3dEdges(advancedConfig);
    const statusMap = deriveNodeStatuses(advNodes, trace, activeStepIndex);
    return {
      architectureId: strategy,
      metadata: {
        ...baseMetadata,
        isSample3dTopology: false,
        sampleNote:
          executionSource === "demo"
            ? "Demo / simulated Advanced RAG flow animation only — no backend call executed and no real metrics generated."
            : executionSource === "real"
            ? "Status badges reflect real POST /api/playground/run trace events (BM25, dense, and RRF share the combined hybrid_retrieve event; Query Transform is pass-through)."
            : "Static Advanced RAG hybrid architecture (parallel BM25 + dense vector lanes converging into client RRF, optional experimental reranker).",
      },
      canvas2d: { width: raw.width, height: raw.height },
      nodes: advNodes.map((node) => ({
        ...node,
        status:
          executionSource === "real" && node.matchSteps.length > 0
            ? statusMap[node.id]
            : undefined,
      })),
      edges: advEdges,
      source: "advanced-3d",
      executionSource,
      advancedConfig,
    };
  }

  if (strategy === "modular" && rendererMode === "3d") {
    const modNodes = buildModularRag3dNodes(modularConfig);
    const modEdges = buildModularRag3dEdges(modularConfig);
    const statusMap = deriveNodeStatuses(modNodes, trace, activeStepIndex);
    return {
      architectureId: strategy,
      metadata: {
        ...baseMetadata,
        isSample3dTopology: false,
        sampleNote:
          executionSource === "demo"
            ? "Demo / simulated Modular RAG flow animation only — no backend call executed and no real metrics generated."
            : executionSource === "real"
            ? "Status badges reflect real POST /api/playground/run trace events (embedding, vector store, active retriever, rerank, and context builder share bundled retrieval_latency_ms; inactive slots never show execution status)."
            : "Static Modular RAG composable architecture across 6 module bays (configurable loader/chunker, embedding, query transform, swappable retriever bay, optional reranker, context builder, LLM).",
      },
      canvas2d: { width: raw.width, height: raw.height },
      nodes: modNodes.map((node) => ({
        ...node,
        status:
          executionSource === "real" && node.matchSteps.length > 0
            ? statusMap[node.id]
            : undefined,
      })),
      edges: modEdges,
      source: "modular-3d",
      executionSource,
      modularConfig,
    };
  }

  if (strategy === "graph" && rendererMode === "3d") {
    const graphNodes = buildGraphRag3dNodes(graphConfig);
    const graphEdges = buildGraphRag3dEdges(graphConfig);
    const statusMap = deriveNodeStatuses(graphNodes, trace, activeStepIndex);
    return {
      architectureId: strategy,
      metadata: {
        ...baseMetadata,
        isSample3dTopology: false,
        sampleNote:
          executionSource === "demo"
            ? "Demo / simulated Graph RAG flow and illustrative PEP Knowledge Graph only — no backend call executed and no real metrics generated."
            : executionSource === "real"
            ? "Status badges and Knowledge Graph reflect the real POST /api/playground/run execution (NetworkX DiGraph + JSON cache; community detection not implemented)."
            : "Static Graph RAG architecture with illustrative PEP Knowledge Graph preview (Offline Construction + Central KG Arena + Online Query Retrieval).",
      },
      canvas2d: { width: raw.width, height: raw.height },
      nodes: graphNodes.map((node) => ({
        ...node,
        status:
          executionSource === "real" && node.matchSteps.length > 0
            ? statusMap[node.id]
            : undefined,
      })),
      edges: graphEdges,
      source: "graph-3d",
      executionSource,
      graphConfig,
    };
  }

  if (strategy === "agentic" && rendererMode === "3d") {
    const agenticNodes = buildAgenticRag3dNodes(agenticConfig);
    const agenticEdges = buildAgenticRag3dEdges(agenticConfig);
    const statusMap = deriveNodeStatuses(agenticNodes, trace, activeStepIndex);
    return {
      architectureId: strategy,
      metadata: {
        ...baseMetadata,
        isSample3dTopology: false,
        sampleNote:
          executionSource === "demo"
            ? "Demo / simulated 2-iteration bounded retry flow only — no backend call executed and no real metrics generated. Represents synchronous POST /api/playground/run invoke() with workflow-local AgentState (no checkpointer) and 3 fixed retrieval actions (no @tool registry)."
            : executionSource === "real"
            ? "Status badges and reconstructed AgentState reflect real synchronous POST /api/playground/run trace events (workflow-local AgentState with no checkpointer; 3 fixed retrieval actions, no @tool registry)."
            : "Static Agentic RAG LangGraph StateGraph architecture (synchronous POST /api/playground/run, workflow-local AgentState with no checkpointer, and 3 fixed retrieval actions with no @tool registry).",
      },
      canvas2d: { width: raw.width, height: raw.height },
      nodes: agenticNodes.map((node) => ({
        ...node,
        status:
          executionSource === "real" && node.matchSteps.length > 0
            ? statusMap[node.id]
            : undefined,
      })),
      edges: agenticEdges,
      source: "agentic-3d",
      executionSource,
      agenticConfig,
    };
  }

  const sublabelOverrides: Record<string, string | undefined> =
    strategy === "modular" && modularConfig
      ? {
          tx: modularConfig.queryTransform
            ? shortenLabel(modularConfig.queryTransform)
            : undefined,
          ret: modularConfig.retriever
            ? shortenLabel(modularConfig.retriever)
            : undefined,
          rr: modularConfig.reranker
            ? modularConfig.reranker === "none"
              ? "disabled (none)"
              : shortenLabel(modularConfig.reranker)
            : undefined,
          ctx: modularConfig.contextBuilder
            ? shortenLabel(modularConfig.contextBuilder)
            : undefined,
          gen: modularConfig.model
            ? shortenLabel(modularConfig.model, 20)
            : undefined,
        }
      : {};

  const nodes: ArchitectureNode[] = raw.nodes.map((node) => {
    const w = node.w ?? 140;
    const h = node.h ?? 56;
    return {
      id: node.id,
      label: node.label,
      sublabel: sublabelOverrides[node.id] ?? node.sublabel,
      category: node.category,
      description: node.description,
      position2d: { x: node.x, y: node.y, w, h },
      position3d: project2dTo3d(node.x, node.y, w, h, raw.width, raw.height),
      matchSteps: node.matchSteps ?? [],
      mappedNodeId:
        strategy === "naive"
          ? NAIVE_2D_TO_3D_NODE_MAP[node.id]
          : strategy === "graph"
          ? GRAPH_2D_TO_3D_NODE_MAP[node.id]
          : strategy === "agentic"
          ? AGENTIC_2D_TO_3D_NODE_MAP[node.id]
          : node.id,
    };
  });

  const statusMap = deriveNodeStatuses(nodes, trace, activeStepIndex);
  const nodesWithStatus = nodes.map((node) => ({
    ...node,
    status: executionSource === "real" ? statusMap[node.id] : undefined,
  }));

  const edges: ArchitectureEdge[] = raw.edges.map((edge, idx) => ({
    id: `${edge.from}->${edge.to}:${idx}`,
    source: edge.from,
    target: edge.to,
    label: edge.label,
    dashed: edge.dashed,
    curveY: edge.curveY,
    directional: true,
    kind: edge.kind ?? "primary",
  }));

  return {
    architectureId: strategy,
    metadata: {
      ...baseMetadata,
      isSample3dTopology: rendererMode === "3d",
      sampleNote:
        rendererMode === "3d"
          ? `Foundation preview projected from shared ${baseMetadata.name} topology. Dedicated 3D layout scheduled for a later phase.`
          : undefined,
    },
    canvas2d: { width: raw.width, height: raw.height },
    nodes: nodesWithStatus,
    edges,
    source: "playground-layout",
    executionSource,
  };
}

function traceHasData(trace?: TraceEvent[]): boolean {
  return Array.isArray(trace) && trace.length > 0;
}

/**
 * Resolves a stored selected node ID against the active plan, bridging Naive RAG's
 * 4-node 2D SVG layout and 9-node converging 3D topology without losing selection state.
 */
export function resolveSelectedNodeId(
  plan: VisualizationPlan,
  selectedNodeId: string | null
): string | null {
  if (!selectedNodeId) return null;
  if (plan.nodes.some((n) => n.id === selectedNodeId)) {
    return selectedNodeId;
  }
  if (plan.architectureId === "naive") {
    const is3dNaive =
      plan.source === "naive-3d" || plan.source === "sample-3d-naive";
    const targetId = is3dNaive
      ? NAIVE_2D_TO_3D_NODE_MAP[selectedNodeId]
      : NAIVE_3D_TO_2D_NODE_MAP[selectedNodeId];
    if (targetId && plan.nodes.some((n) => n.id === targetId)) {
      return targetId;
    }
  }
  if (plan.architectureId === "advanced") {
    const is3dAdv = plan.source === "advanced-3d";
    const targetId = is3dAdv
      ? ADVANCED_2D_TO_3D_NODE_MAP[selectedNodeId]
      : ADVANCED_3D_TO_2D_NODE_MAP[selectedNodeId];
    if (targetId && plan.nodes.some((n) => n.id === targetId)) {
      return targetId;
    }
  }
  if (plan.architectureId === "modular") {
    const is3dMod = plan.source === "modular-3d";
    const targetId = is3dMod
      ? getModular2dTo3dNodeMap(plan.modularConfig)[selectedNodeId]
      : MODULAR_3D_TO_2D_NODE_MAP[selectedNodeId];
    if (targetId && plan.nodes.some((n) => n.id === targetId)) {
      return targetId;
    }
  }
  if (plan.architectureId === "graph") {
    const is3dGraph = plan.source === "graph-3d";
    const targetId = is3dGraph
      ? GRAPH_2D_TO_3D_NODE_MAP[selectedNodeId]
      : GRAPH_3D_TO_2D_NODE_MAP[selectedNodeId];
    if (targetId && plan.nodes.some((n) => n.id === targetId)) {
      return targetId;
    }
  }
  if (plan.architectureId === "agentic") {
    const is3dAgentic = plan.source === "agentic-3d";
    const targetId = is3dAgentic
      ? AGENTIC_2D_TO_3D_NODE_MAP[selectedNodeId]
      : AGENTIC_3D_TO_2D_NODE_MAP[selectedNodeId];
    if (targetId && plan.nodes.some((n) => n.id === targetId)) {
      return targetId;
    }
  }
  if (plan.architectureId === "multi_agent") {
    const is3dMa = plan.source === "multi-agent-3d";
    const targetId = is3dMa
      ? MULTI_AGENT_2D_TO_3D_NODE_MAP[selectedNodeId]
      : MULTI_AGENT_3D_TO_2D_NODE_MAP[selectedNodeId];
    if (targetId && plan.nodes.some((n) => n.id === targetId)) {
      return targetId;
    }
  }
  return null;
}

/**
 * Resolves a stored selected edge ID against the active plan, bridging Naive RAG's,
 * Advanced RAG's, Modular RAG's, and Graph RAG's 2D SVG edges and dedicated 3D edges without losing selection state.
 */
export function resolveSelectedEdgeId(
  plan: VisualizationPlan,
  selectedEdgeId: string | null
): string | null {
  if (!selectedEdgeId) return null;
  if (plan.edges.some((e) => e.id === selectedEdgeId)) {
    return selectedEdgeId;
  }
  if (plan.architectureId === "naive") {
    const is3dNaive =
      plan.source === "naive-3d" || plan.source === "sample-3d-naive";
    const targetId = is3dNaive
      ? NAIVE_2D_TO_3D_EDGE_MAP[selectedEdgeId]
      : NAIVE_3D_TO_2D_EDGE_MAP[selectedEdgeId];
    if (targetId && plan.edges.some((e) => e.id === targetId)) {
      return targetId;
    }
  }
  if (plan.architectureId === "advanced") {
    const is3dAdv = plan.source === "advanced-3d";
    const targetId = is3dAdv
      ? ADVANCED_2D_TO_3D_EDGE_MAP[selectedEdgeId]
      : ADVANCED_3D_TO_2D_EDGE_MAP[selectedEdgeId];
    if (targetId && plan.edges.some((e) => e.id === targetId)) {
      return targetId;
    }
  }
  if (plan.architectureId === "modular") {
    const is3dMod = plan.source === "modular-3d";
    const targetId = is3dMod
      ? getModular2dTo3dEdgeMap(plan.modularConfig)[selectedEdgeId]
      : MODULAR_3D_TO_2D_EDGE_MAP[selectedEdgeId];
    if (targetId && plan.edges.some((e) => e.id === targetId)) {
      return targetId;
    }
  }
  if (plan.architectureId === "graph") {
    const is3dGraph = plan.source === "graph-3d";
    const targetId = is3dGraph
      ? GRAPH_2D_TO_3D_EDGE_MAP[selectedEdgeId]
      : GRAPH_3D_TO_2D_EDGE_MAP[selectedEdgeId];
    if (targetId && plan.edges.some((e) => e.id === targetId)) {
      return targetId;
    }
  }
  if (plan.architectureId === "agentic") {
    const is3dAgentic = plan.source === "agentic-3d";
    const targetId = is3dAgentic
      ? AGENTIC_2D_TO_3D_EDGE_MAP[selectedEdgeId]
      : AGENTIC_3D_TO_2D_EDGE_MAP[selectedEdgeId];
    if (targetId && plan.edges.some((e) => e.id === targetId)) {
      return targetId;
    }
  }
  if (plan.architectureId === "multi_agent") {
    const is3dMa = plan.source === "multi-agent-3d";
    const targetId = is3dMa
      ? MULTI_AGENT_2D_TO_3D_EDGE_MAP[selectedEdgeId]
      : MULTI_AGENT_3D_TO_2D_EDGE_MAP[selectedEdgeId];
    if (targetId && plan.edges.some((e) => e.id === targetId)) {
      return targetId;
    }
  }
  return null;
}

export function getConnectedEdgeIds(
  edges: ArchitectureEdge[],
  nodeId: string | null
): Set<string> {
  const ids = new Set<string>();
  if (!nodeId) return ids;
  for (const edge of edges) {
    if (edge.source === nodeId || edge.target === nodeId) {
      ids.add(edge.id);
    }
  }
  return ids;
}

export function getNeighborNodeIds(
  edges: ArchitectureEdge[],
  nodeId: string | null
): Set<string> {
  const ids = new Set<string>();
  if (!nodeId) return ids;
  for (const edge of edges) {
    if (edge.source === nodeId) ids.add(edge.target);
    if (edge.target === nodeId) ids.add(edge.source);
  }
  return ids;
}

export function computeBounds3d(nodes: ArchitectureNode[]): Bounds3D {
  if (nodes.length === 0) {
    return {
      center: [0, 0, 0],
      radius: 5,
      min: [-2, -2, -2],
      max: [2, 2, 2],
    };
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const node of nodes) {
    const [x, y, z] = node.position3d;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const center: Vec3 = [
    (minX + maxX) / 2,
    (minY + maxY) / 2,
    (minZ + maxZ) / 2,
  ];
  const dx = maxX - minX + 2.4;
  const dy = maxY - minY + 2.0;
  const dz = maxZ - minZ + 2.0;
  const radius = Math.max(4, Math.sqrt(dx * dx + dy * dy + dz * dz) / 2);

  return {
    center,
    radius,
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  };
}

export function computeDefaultCameraPreset(
  nodes: ArchitectureNode[]
): CameraPreset {
  const bounds = computeBounds3d(nodes);
  const distance = Math.max(9.5, bounds.radius * 1.48);
  return {
    position: [
      bounds.center[0],
      bounds.center[1] + Math.max(3.6, bounds.radius * 0.48),
      bounds.center[2] + distance,
    ],
    target: [bounds.center[0], bounds.center[1], bounds.center[2]],
  };
}

export function toMetricsSnapshot(
  response: PlaygroundResponse | null
): ExecutionMetricsSnapshot | null {
  if (!response) return null;
  const trace = Array.isArray(response.trace) ? response.trace : [];
  const corpusEvent = trace.find((ev) => ev.step === "corpus");
  const queryTransformEvent = trace.find((ev) => ev.step === "query_transform");
  const generateEvent = trace.find((ev) => ev.step === "generate");
  const rerankEvent = trace.find((ev) => ev.step === "rerank");
  const graphIndexEvent = trace.find((ev) => ev.step === "graph_index");
  const graph = response.graph ?? null;
  const beforeAfter = response.before_after ?? null;
  const isAgentic = response.strategy === "agentic";

  const agenticIterations = isAgentic
    ? trace.length > 0
      ? Math.max(0, ...trace.map((t) => t.iteration || 0))
      : null
    : null;
  const agenticRetrievalAttempts = isAgentic
    ? trace.filter((t) => t.step === "retrieve").length
    : null;
  const agenticRewriteCount = isAgentic
    ? trace.filter((t) => t.step === "rewrite_query" && t.status === "retried").length
    : null;
  const agenticGuardrailStops = isAgentic
    ? trace.filter(
        (t) =>
          t.step === "loop_guard" ||
          t.step === "budget_guard" ||
          (t.step === "rewrite_query" &&
            (t.decision === "LOOP_DETECTED" || t.decision === "CALL_BUDGET")) ||
          (t.step === "grade_evidence" && t.decision === "TIMEOUT_STOP")
      ).length
    : null;
  const agenticErrorCount = isAgentic
    ? trace.filter((t) => t.status === "error").length
    : null;
  const agenticExecutedNodesCount = isAgentic
    ? trace.length > 0
      ? new Set(trace.map((t) => t.node)).size
      : null
    : null;

  const agenticDecisionSteps = new Set([
    "analyze",
    "select_strategy",
    "grade_evidence",
    "rewrite_query",
  ]);
  const agenticDecisionLatencySum = isAgentic
    ? trace.reduce(
        (sum, t) =>
          agenticDecisionSteps.has(t.step) && typeof t.latency_ms === "number"
            ? sum + t.latency_ms
            : sum,
        0
      )
    : 0;
  const agenticDecisionLatencyMs =
    isAgentic && agenticDecisionLatencySum > 0 ? agenticDecisionLatencySum : null;

  let agenticSelectedStrategy: string | null = null;
  let agenticLatestGradeScore: number | null = null;
  let agenticTerminationReason: string | null = null;
  const agenticDirectAnswer = isAgentic
    ? trace.some((t) => t.step === "direct_answer")
    : null;

  if (isAgentic) {
    for (let i = trace.length - 1; i >= 0; i -= 1) {
      const t = trace[i];
      if (t.step === "select_strategy" && t.decision) {
        agenticSelectedStrategy = t.decision;
        break;
      }
    }

    for (let i = trace.length - 1; i >= 0; i -= 1) {
      const t = trace[i];
      if (
        t.step === "grade_evidence" &&
        typeof t.metadata?.score === "number" &&
        Number.isFinite(t.metadata.score)
      ) {
        agenticLatestGradeScore = t.metadata.score;
        break;
      }
    }

    const abortDecisions = new Set([
      "MAX_ITERATIONS",
      "CALL_BUDGET",
      "TIMEOUT_STOP",
      "LOOP_DETECTED",
      "STOP",
    ]);
    if (agenticDirectAnswer) {
      agenticTerminationReason = "direct_no_retrieval";
    } else {
      for (let i = trace.length - 1; i >= 0; i -= 1) {
        const d = trace[i].decision;
        if (d && abortDecisions.has(d)) {
          agenticTerminationReason = d;
          break;
        }
      }
      if (!agenticTerminationReason) {
        if (trace.some((t) => t.step === "generate" && t.status === "completed")) {
          agenticTerminationReason = "ANSWER";
        } else if (
          trace.some((t) => t.step === "error" || t.status === "error") ||
          Boolean(response.error)
        ) {
          agenticTerminationReason = "ERROR";
        }
      }
    }
  }
  const rankChangesSummary = beforeAfter
    ? {
        promoted: beforeAfter.comparisons.filter((c) => c.status === "promoted").length,
        demoted: beforeAfter.comparisons.filter((c) => c.status === "demoted").length,
        unchanged: beforeAfter.comparisons.filter((c) => c.status === "unchanged").length,
        dropped: beforeAfter.comparisons.filter((c) => c.status === "dropped").length,
        added: beforeAfter.comparisons.filter((c) => c.status === "new").length,
      }
    : null;
  const beforeAfterPreview = beforeAfter
    ? beforeAfter.comparisons.slice(0, 6).map((row) => ({
        chunkId: row.chunk_id,
        docId: row.doc_id,
        section: row.section,
        candidateRank: row.candidate_rank,
        finalRank: row.final_rank,
        rankDelta: row.rank_delta,
        candidateScore: row.candidate_score,
        finalScore: row.final_score,
        status: row.status,
      }))
    : null;

  return {
    retrievalLatencyMs: response.retrieval_latency_ms,
    totalLatencyMs: response.total_latency_ms,
    contextChars: response.context_chars,
    contextTokensApprox: response.context_tokens_approx,
    chunksCount: response.retrieved_chunks.length,
    llmCalls: response.usage.llm_calls,
    totalTokens: response.usage.total_tokens,
    inputTokens: response.usage.input_tokens ?? null,
    outputTokens: response.usage.output_tokens ?? null,
    estimatedCostUsd: response.usage.estimated_cost_usd,
    recallAtK: response.metrics.recall_at_k,
    mrr: response.metrics.mrr,
    ndcgAtK: response.metrics.ndcg_at_k,
    k: response.metrics.k,
    metricsAvailable: response.metrics.available,
    metricsReason: response.metrics.reason ?? null,
    providerUsed: response.provider_used,
    modelUsed: response.model_used,
    retrieverMode: response.retriever_mode,
    candidatePoolCount: beforeAfter ? beforeAfter.candidates.length : null,
    rerankedCount: beforeAfter ? beforeAfter.reranked.length : null,
    // Backend does not expose separate BM25/dense branch counts or standalone reranker latency.
    keywordCandidatesCount: null,
    semanticCandidatesCount: null,
    rerankerLatencyMs: null,
    corpusLatencyMs:
      corpusEvent && corpusEvent.latency_ms > 0 ? corpusEvent.latency_ms : null,
    queryTransformLatencyMs:
      queryTransformEvent &&
      queryTransformEvent.status !== "skipped" &&
      queryTransformEvent.latency_ms > 0
        ? queryTransformEvent.latency_ms
        : null,
    generateLatencyMs:
      generateEvent && generateEvent.latency_ms > 0
        ? generateEvent.latency_ms
        : null,
    citationsCount: Array.isArray(response.citations)
      ? response.citations.length
      : null,
    rankChangesSummary,
    beforeAfterPreview,
    beforeAfterCandidateMethod: beforeAfter?.candidate_method ?? null,
    beforeAfterFinalMethod: beforeAfter?.final_method ?? null,
    advancedRerankerActive: rerankEvent
      ? rerankEvent.status === "completed"
      : null,
    graphNodesCount: graph ? graph.total_nodes : null,
    graphEdgesCount: graph ? graph.total_edges : null,
    graphChunksIndexed: graph ? graph.chunks_indexed : null,
    graphCacheHit: graph ? graph.cache_hit : null,
    graphExtractor: graph ? graph.extractor : null,
    graphQueryEntitiesCount: graph ? graph.query_entities.length : null,
    graphMatchedSeedsCount: graph ? graph.matched_node_ids.length : null,
    graphTraversedNodesCount: graph ? graph.traversed_node_ids.length : null,
    graphTraversedEdgesCount: graph
      ? graph.edges.filter((edge) => edge.traversed).length
      : null,
    graphIndexLatencyMs:
      graphIndexEvent &&
      graphIndexEvent.status !== "skipped" &&
      graphIndexEvent.latency_ms > 0
        ? graphIndexEvent.latency_ms
        : null,
    graphCommunityCount: null,
    agenticIterations,
    agenticRetrievalAttempts,
    agenticRewriteCount,
    agenticGuardrailStops,
    agenticErrorCount,
    agenticExecutedNodesCount,
    agenticDecisionLatencyMs,
    agenticSelectedStrategy,
    agenticLatestGradeScore,
    agenticTerminationReason,
    agenticDirectAnswer,
    agenticToolCallCount: null,
  };
}

export function buildExecutionId(
  response: PlaygroundResponse | null
): string | null {
  if (!response) return null;
  const key = `${response.strategy}:${response.query}:${response.total_latency_ms}:${response.trace.length}:${response.retrieved_chunks.length}:${response.error ?? ""}`;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0;
  }
  return `${response.strategy}-${Math.abs(hash).toString(16)}`;
}

let cachedWebGLSupport: WebGLSupportResult | null = null;

/**
 * Probes WebGL support once, immediately releasing the temporary probe context
 * so repeated 2D <-> 3D toggles cannot exhaust browser WebGL context limits.
 */
export function detectWebGLSupport(
  options: { forceRefresh?: boolean } = {}
): WebGLSupportResult {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { supported: false, reason: "Browser environment unavailable." };
  }
  if (!options.forceRefresh && cachedWebGLSupport) {
    return cachedWebGLSupport;
  }
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    const canvas = document.createElement("canvas");
    gl = (canvas.getContext("webgl2") ||
      canvas.getContext("webgl") ||
      canvas.getContext("experimental-webgl")) as
      | WebGLRenderingContext
      | WebGL2RenderingContext
      | null;
    const result: WebGLSupportResult = gl
      ? { supported: true }
      : {
          supported: false,
          reason: "WebGL is unavailable or disabled in this browser.",
        };
    cachedWebGLSupport = result;
    return result;
  } catch (err) {
    const result: WebGLSupportResult = {
      supported: false,
      reason:
        err instanceof Error
          ? err.message
          : "Failed to probe WebGL capabilities.",
    };
    cachedWebGLSupport = result;
    return result;
  } finally {
    if (gl && typeof gl.getExtension === "function") {
      try {
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      } catch {
        // Ignore cleanup errors on restricted drivers.
      }
    }
  }
}

export function clearWebGLSupportCache(): void {
  cachedWebGLSupport = null;
}

interface DisposableResource {
  dispose?: () => void;
}

interface TraversableObject3D {
  geometry?: DisposableResource;
  material?: DisposableResource | DisposableResource[];
  traverse?: (callback: (child: TraversableObject3D) => void) => void;
}

/**
 * Reusable helper for imperative Three.js object disposal (for future custom 3D
 * meshes/assets in Phases 3D-02 through 3D-06; R3F auto-disposes JSX primitives).
 */
export function disposeObject3DResources(root: TraversableObject3D | null): number {
  if (!root) return 0;
  let disposedCount = 0;
  const disposeOne = (item: TraversableObject3D) => {
    if (item.geometry && typeof item.geometry.dispose === "function") {
      item.geometry.dispose();
      disposedCount += 1;
    }
    if (Array.isArray(item.material)) {
      for (const mat of item.material) {
        if (mat && typeof mat.dispose === "function") {
          mat.dispose();
          disposedCount += 1;
        }
      }
    } else if (item.material && typeof item.material.dispose === "function") {
      item.material.dispose();
      disposedCount += 1;
    }
  };

  if (typeof root.traverse === "function") {
    root.traverse(disposeOne);
  } else {
    disposeOne(root);
  }
  return disposedCount;
}
