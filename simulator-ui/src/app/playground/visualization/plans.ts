import type {
  PlaygroundResponse,
  StrategyId,
  StrategyMeta,
  TraceEvent,
  TraceStatus,
} from "../types";
import type {
  ArchitectureEdge,
  ArchitectureNode,
  Bounds3D,
  CameraPreset,
  ExecutionMetricsSnapshot,
  ModularPlanConfig,
  NodeCategory,
  RendererMode,
  Vec3,
  VisualizationPlan,
  WebGLSupportResult,
} from "./types";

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
 * Bidirectional mapping between the 4-node existing Naive 2D SVG layout and the
 * 7-stage Phase 3D-01 sample Naive RAG 3D topology so component selection survives toggling.
 */
export const NAIVE_2D_TO_3D_NODE_MAP: Record<string, string> = {
  corpus: "documents",
  embed: "embedding",
  context: "retriever",
  generate: "llm",
};

export const NAIVE_3D_TO_2D_NODE_MAP: Record<string, string> = {
  documents: "corpus",
  chunking: "corpus",
  embedding: "embed",
  vector_db: "embed",
  retriever: "context",
  llm: "generate",
  answer: "generate",
};

/**
 * Bidirectional mapping between Naive 2D SVG edge IDs and Naive 3D sample edge IDs
 * so edge selection survives 2D <-> 3D renderer switches.
 */
export const NAIVE_2D_TO_3D_EDGE_MAP: Record<string, string> = {
  "corpus->embed:0": "chunking->embedding",
  "embed->context:1": "vector_db->retriever",
  "context->generate:2": "retriever->llm",
};

export const NAIVE_3D_TO_2D_EDGE_MAP: Record<string, string> = {
  "documents->chunking": "corpus->embed:0",
  "chunking->embedding": "corpus->embed:0",
  "embedding->vector_db": "embed->context:1",
  "vector_db->retriever": "embed->context:1",
  "retriever->llm": "context->generate:2",
  "llm->answer": "context->generate:2",
};

const NAIVE_SAMPLE_3D_NODES: ArchitectureNode[] = [
  {
    id: "documents",
    label: "Documents",
    sublabel: "Source corpus",
    category: "source",
    description: "Raw source documents (e.g., PEP corpus or custom text) entering the pipeline.",
    position2d: { x: 30, y: 42, w: 145, h: 56 },
    position3d: [-9.0, 0.2, 0],
    matchSteps: ["corpus"],
    mappedNodeId: "corpus",
  },
  {
    id: "chunking",
    label: "Chunking",
    sublabel: "Docling HybridChunker",
    category: "processing",
    description: "Splits documents into bounded semantic chunks ready for embedding.",
    position2d: { x: 30, y: 42, w: 145, h: 56 },
    position3d: [-6.0, 0.2, 0.35],
    matchSteps: ["corpus"],
    mappedNodeId: "corpus",
  },
  {
    id: "embedding",
    label: "Embedding",
    sublabel: "FastEmbed dense",
    category: "embedding",
    description: "Transforms text chunks and the user query into dense vector representations.",
    position2d: { x: 225, y: 42, w: 155, h: 56 },
    position3d: [-3.0, 0.45, -0.25],
    matchSteps: ["retrieve"],
    mappedNodeId: "embed",
  },
  {
    id: "vector_db",
    label: "Vector Database",
    sublabel: "Qdrant index",
    category: "storage",
    description: "Stores dense chunk vectors and serves cosine similarity search.",
    position2d: { x: 225, y: 42, w: 155, h: 56 },
    position3d: [0.0, 0.1, 0.0],
    matchSteps: ["retrieve"],
    mappedNodeId: "embed",
  },
  {
    id: "retriever",
    label: "Retriever",
    sublabel: "Top-K cosine",
    category: "retrieval",
    description: "Selects the top-K relevant passages and formats prompt context.",
    position2d: { x: 430, y: 42, w: 150, h: 56 },
    position3d: [3.0, 0.45, -0.25],
    matchSteps: ["retrieve"],
    mappedNodeId: "context",
  },
  {
    id: "llm",
    label: "LLM",
    sublabel: "Grounded prompt",
    category: "ai",
    description: "Single-pass language model call synthesizing evidence into a response.",
    position2d: { x: 630, y: 42, w: 155, h: 56 },
    position3d: [6.0, 0.6, 0.2],
    matchSteps: ["generate"],
    mappedNodeId: "generate",
  },
  {
    id: "answer",
    label: "Answer",
    sublabel: "Cited output",
    category: "output",
    description: "Final grounded answer returned with source chunk citations.",
    position2d: { x: 630, y: 42, w: 155, h: 56 },
    position3d: [9.0, 0.2, 0],
    matchSteps: ["generate"],
    mappedNodeId: "generate",
  },
];

const NAIVE_SAMPLE_3D_EDGES: ArchitectureEdge[] = [
  { id: "documents->chunking", source: "documents", target: "chunking", directional: true, kind: "primary", label: "Parse" },
  { id: "chunking->embedding", source: "chunking", target: "embedding", directional: true, kind: "primary", label: "Chunks" },
  { id: "embedding->vector_db", source: "embedding", target: "vector_db", directional: true, kind: "primary", label: "Vectors" },
  { id: "vector_db->retriever", source: "vector_db", target: "retriever", directional: true, kind: "primary", label: "Search" },
  { id: "retriever->llm", source: "retriever", target: "llm", directional: true, kind: "primary", label: "Top-K" },
  { id: "llm->answer", source: "llm", target: "answer", directional: true, kind: "primary", label: "Response" },
];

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

export function buildVisualizationPlan(
  strategy: StrategyId,
  options: {
    rendererMode?: RendererMode;
    meta?: StrategyMeta;
    trace?: TraceEvent[];
    modularConfig?: ModularPlanConfig;
    activeStepIndex?: number | null;
  } = {}
): VisualizationPlan {
  const {
    rendererMode = "2d",
    meta,
    trace = [],
    modularConfig,
    activeStepIndex = null,
  } = options;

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
    const statusMap = deriveNodeStatuses(NAIVE_SAMPLE_3D_NODES, trace, activeStepIndex);
    return {
      architectureId: strategy,
      metadata: {
        ...baseMetadata,
        isSample3dTopology: true,
        sampleNote:
          "Phase 3D-01 sample 7-stage Naive RAG topology validating reusable 3D primitives and 2D <-> 3D state sync.",
      },
      canvas2d: { width: raw.width, height: raw.height },
      nodes: NAIVE_SAMPLE_3D_NODES.map((node) => ({
        ...node,
        status: statusMap[node.id],
      })),
      edges: NAIVE_SAMPLE_3D_EDGES.map((edge) => ({ ...edge })),
      source: "sample-3d-naive",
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
        strategy === "naive" ? NAIVE_2D_TO_3D_NODE_MAP[node.id] : node.id,
    };
  });

  const statusMap = deriveNodeStatuses(nodes, trace, activeStepIndex);
  const nodesWithStatus = nodes.map((node) => ({
    ...node,
    status: statusMap[node.id],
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
  };
}

/**
 * Resolves a stored selected node ID against the active plan, bridging Naive RAG's
 * 4-node 2D SVG layout and 7-stage 3D sample topology without losing selection state.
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
    const targetId =
      plan.source === "sample-3d-naive"
        ? NAIVE_2D_TO_3D_NODE_MAP[selectedNodeId]
        : NAIVE_3D_TO_2D_NODE_MAP[selectedNodeId];
    if (targetId && plan.nodes.some((n) => n.id === targetId)) {
      return targetId;
    }
  }
  return null;
}

/**
 * Resolves a stored selected edge ID against the active plan, bridging Naive RAG's
 * 2D SVG edges and 7-stage 3D sample edges without losing selection state.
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
    const targetId =
      plan.source === "sample-3d-naive"
        ? NAIVE_2D_TO_3D_EDGE_MAP[selectedEdgeId]
        : NAIVE_3D_TO_2D_EDGE_MAP[selectedEdgeId];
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
  return {
    retrievalLatencyMs: response.retrieval_latency_ms,
    totalLatencyMs: response.total_latency_ms,
    contextChars: response.context_chars,
    contextTokensApprox: response.context_tokens_approx,
    chunksCount: response.retrieved_chunks.length,
    llmCalls: response.usage.llm_calls,
    totalTokens: response.usage.total_tokens,
    estimatedCostUsd: response.usage.estimated_cost_usd,
    recallAtK: response.metrics.recall_at_k,
    mrr: response.metrics.mrr,
    ndcgAtK: response.metrics.ndcg_at_k,
    k: response.metrics.k,
    metricsAvailable: response.metrics.available,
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
