import type {
  AdvancedPlanConfig,
  ArchitectureEdge,
  ArchitectureNode,
  CameraPreset,
  LaneId,
} from "./types";

/**
 * Bidirectional mapping between the existing 6-node / 5-edge Advanced RAG 2D SVG layout
 * (`ARCHITECTURE_LAYOUTS_2D.advanced`) and the 11-node / 12-edge Phase 3D-03 Advanced RAG 3D
 * topology grounded in `src/archagenticrag/playground/strategies.py` (`strategy="advanced"`)
 * and `src/archagenticrag/rag/fusion.py` (`client_rrf_retriever`).
 *
 * Zero silent drops: every 2D and 3D node/edge ID resolves cleanly.
 */
export const ADVANCED_2D_TO_3D_NODE_MAP: Record<string, string> = {
  dense: "vector_retrieval",
  bm25: "bm25_retrieval",
  rrf: "rrf_fusion",
  rerank: "reranker",
  compress: "context_assembly",
  generate: "llm",
};

export const ADVANCED_3D_TO_2D_NODE_MAP: Record<string, string> = {
  user_query: "dense",
  query_transform: "dense",
  bm25_retrieval: "bm25",
  query_embedding: "dense",
  vector_retrieval: "dense",
  hybrid_retrieval: "rrf",
  rrf_fusion: "rrf",
  reranker: "rerank",
  context_assembly: "compress",
  llm: "generate",
  answer: "generate",
};

export const ADVANCED_2D_TO_3D_EDGE_MAP: Record<string, string> = {
  "dense->rrf:0": "vector_retrieval->hybrid_retrieval",
  "bm25->rrf:1": "bm25_retrieval->hybrid_retrieval",
  "rrf->rerank:2": "rrf_fusion->reranker",
  "rerank->compress:3": "reranker->context_assembly",
  "compress->generate:4": "context_assembly->llm",
};

export const ADVANCED_3D_TO_2D_EDGE_MAP: Record<string, string> = {
  "user_query->query_transform": "dense->rrf:0",
  "query_transform->bm25_retrieval": "bm25->rrf:1",
  "query_transform->query_embedding": "dense->rrf:0",
  "query_embedding->vector_retrieval": "dense->rrf:0",
  "bm25_retrieval->hybrid_retrieval": "bm25->rrf:1",
  "vector_retrieval->hybrid_retrieval": "dense->rrf:0",
  "hybrid_retrieval->rrf_fusion": "rrf->rerank:2",
  "rrf_fusion->reranker": "rrf->rerank:2",
  "rrf_fusion->context_assembly": "rerank->compress:3",
  "reranker->context_assembly": "rerank->compress:3",
  "context_assembly->llm": "compress->generate:4",
  "llm->answer": "compress->generate:4",
};

export const ADVANCED_LANE_COLORS = {
  keyword: "#f59e0b",
  semantic: "#38bdf8",
  shared: "#a855f7",
  optional: "#ec4899",
  query: "#06b6d4",
  passthrough: "#64748b",
} as const;

export const DEFAULT_ADVANCED_PLAN_CONFIG: Required<AdvancedPlanConfig> = {
  candidateK: 12,
  denseWeight: 0.5,
  useReranker: true,
  rerankerModel: "jinaai/jina-reranker-v1-tiny-en",
  contextMode: "compressed",
  topK: 4,
};

function formatContextModeLabel(mode: string): string {
  switch (mode) {
    case "compressed":
      return "Extractive Compress";
    case "neighbor_window":
      return "Neighbor Window ±1";
    case "standard":
      return "Standard Passages";
    default:
      return mode;
  }
}

function shortModelName(model: string): string {
  const leaf = model.includes("/") ? model.split("/").pop() || model : model;
  return leaf.replace("jina-reranker-v1-tiny-en", "jina-tiny");
}

export function normalizeAdvancedConfig(
  cfg?: AdvancedPlanConfig
): Required<AdvancedPlanConfig> {
  return {
    candidateK:
      typeof cfg?.candidateK === "number" && Number.isFinite(cfg.candidateK)
        ? cfg.candidateK
        : DEFAULT_ADVANCED_PLAN_CONFIG.candidateK,
    denseWeight:
      typeof cfg?.denseWeight === "number" && Number.isFinite(cfg.denseWeight)
        ? cfg.denseWeight
        : DEFAULT_ADVANCED_PLAN_CONFIG.denseWeight,
    useReranker:
      typeof cfg?.useReranker === "boolean"
        ? cfg.useReranker
        : DEFAULT_ADVANCED_PLAN_CONFIG.useReranker,
    rerankerModel:
      cfg?.rerankerModel || DEFAULT_ADVANCED_PLAN_CONFIG.rerankerModel,
    contextMode: cfg?.contextMode || DEFAULT_ADVANCED_PLAN_CONFIG.contextMode,
    topK:
      typeof cfg?.topK === "number" && Number.isFinite(cfg.topK)
        ? cfg.topK
        : DEFAULT_ADVANCED_PLAN_CONFIG.topK,
  };
}

/**
 * Builds the 11-node Advanced RAG 3D topology with honest backend grounding.
 * Note: Query Transformation is NOT implemented inside Playground `strategy="advanced"`
 * (it lives in `modular` and `agentic`); it is represented explicitly as a dashed
 * pass-through slot with `matchSteps: []` so real execution never pretends it ran.
 */
export function buildAdvancedRag3dNodes(
  rawConfig?: AdvancedPlanConfig
): ArchitectureNode[] {
  const cfg = normalizeAdvancedConfig(rawConfig);
  const sparseWeight = Number((1 - cfg.denseWeight).toFixed(2));
  const poolDepth = Math.max(cfg.candidateK, cfg.topK + 1);
  const shortReranker = shortModelName(cfg.rerankerModel);

  return [
    // Stage 1 — Query Input
    {
      id: "user_query",
      label: "User Query",
      sublabel: "Online question input",
      category: "source",
      lane: "query",
      role: "Online Request Entry",
      description:
        "Receives the user's natural-language question and dispatches it into the Advanced RAG retrieval pipeline.",
      responsibilities: [
        "Captures the exact user query string (1..2000 chars) sent to POST /api/playground/run.",
        "Unlike Naive RAG, triggers dual-lane keyword + semantic hybrid retrieval.",
      ],
      configSummary: {
        Strategy: "advanced",
        "API Endpoint": "POST /api/playground/run",
        "Top-K": String(cfg.topK),
      },
      position2d: { x: 24, y: 20, w: 140, h: 48 },
      position3d: [-11.8, 0.3, 0.0],
      matchSteps: ["hybrid_retrieve"],
      mappedNodeId: "dense",
    },

    // Stage 2 — Query Transformation (honest pass-through in Playground `advanced`)
    {
      id: "query_transform",
      label: "Query Transform",
      sublabel: "Pass-through",
      category: "control",
      lane: "optional",
      role: "Unmodified Pass-Through (Not Implemented in Advanced)",
      description:
        "In the actual ArchAgenticRAG Playground advanced strategy, query rewriting, expansion, multi-query decomposition, and HyDE are NOT executed—the raw query passes straight through to both retrieval lanes. Use Modular RAG (none/rewrite/decompose/HyDE) or Agentic RAG (bounded rewrite loop) to execute query transforms.",
      responsibilities: [
        "Passes req.query verbatim to both BM25 and Dense Vector retrieval lanes.",
        "Conceptual placeholder for interview comparison — never marked as executed in Real mode.",
        "Actual repo support lives in Modular RAG (components.py) and decompose_rag.py.",
      ],
      configSummary: {
        "In Advanced Strategy": "NOT IMPLEMENTED (pass-through)",
        "Available Elsewhere": "Modular RAG (rewrite/decompose/HyDE)",
        "Trace Event": "none emitted",
      },
      position2d: { x: 24, y: 20, w: 140, h: 48 },
      position3d: [-8.6, 0.22, 0.0],
      matchSteps: [],
      mappedNodeId: "dense",
      metadata: {
        implementedInBackend: false,
        stageKind: "passthrough",
        optionalConcept: true,
      },
    },

    // Stage 3A — Keyword Retrieval Lane (BM25, z = -3.4)
    {
      id: "bm25_retrieval",
      label: "BM25 Retrieval",
      sublabel: "Qdrant/bm25 · IDF",
      category: "retrieval",
      lane: "keyword",
      role: "Lexical Sparse Retrieval (Lane A)",
      description:
        "Executes exact-term sparse lexical matching using FastEmbed Qdrant/bm25 vectors with IDF weighting. Excels at PEP numbers, filenames, symbols, and rare identifiers that dense embeddings can smooth over.",
      responsibilities: [
        "Searches named sparse vector langchain-sparse via Qdrant OrderedBranch.",
        "Fetches depth (candidate_k + TIE_MARGIN=16) and sorts deterministically by (-score, chunk_id).",
        "Preserves exact lexical tokens without semantic drift.",
      ],
      configSummary: {
        Model: "Qdrant/bm25 (FastEmbed Sparse)",
        "IDF Modifier": "enabled (modifier=idf)",
        "Vector Name": "langchain-sparse",
        "Sparse Weight": String(sparseWeight),
        "Branch Depth": cfg.useReranker
          ? `${poolDepth} (+16 tie margin)`
          : `${cfg.topK} (+16 tie margin)`,
        "Trace Telemetry": "Bundled inside hybrid_retrieve (raw scores stripped)",
      },
      position2d: { x: 24, y: 98, w: 140, h: 48 },
      position3d: [-3.6, 0.32, -3.4],
      matchSteps: ["hybrid_retrieve"],
      mappedNodeId: "bm25",
      metadata: {
        branch: "keyword",
        timingGranularity: "combined-hybrid_retrieve",
        rawScoresExposed: false,
      },
    },

    // Stage 3B — Semantic Retrieval Lane (Query Embedding + Dense Vector Search, z = +3.4)
    {
      id: "query_embedding",
      label: "Query Embedding",
      sublabel: "bge-small · 384d",
      category: "embedding",
      lane: "semantic",
      role: "Dense Query Bi-Encoder (Lane B)",
      description:
        "Encodes the raw user query into a 384-dimensional dense vector using FastEmbed ONNX so semantic cosine similarity can match conceptually related passages even without exact keyword overlap.",
      responsibilities: [
        "Encodes user query locally on CPU via BAAI/bge-small-en-v1.5 (384d).",
        "Aligns the query vector with the same vector space used to index corpus chunks.",
      ],
      configSummary: {
        Model: "BAAI/bge-small-en-v1.5",
        Runtime: "FastEmbed ONNX (CPU)",
        Dimensions: "384",
        "Trace Telemetry": "Bundled inside hybrid_retrieve",
      },
      position2d: { x: 24, y: 20, w: 140, h: 48 },
      position3d: [-5.5, 0.38, 3.4],
      matchSteps: ["hybrid_retrieve"],
      mappedNodeId: "dense",
      metadata: {
        branch: "semantic",
        timingGranularity: "combined-hybrid_retrieve",
      },
    },
    {
      id: "vector_retrieval",
      label: "Vector Retrieval",
      sublabel: "Cosine · Dense",
      category: "retrieval",
      lane: "semantic",
      role: "Dense Semantic Search (Lane B)",
      description:
        "Queries Qdrant's dense cosine index for semantically similar document chunks. Paired with BM25 in the parallel lane to capture paraphrases and conceptual questions.",
      responsibilities: [
        "Runs OrderedBranch over Qdrant dense vectors sorted by (-score, chunk_id).",
        "Fetches depth (candidate_k + TIE_MARGIN=16) for deterministic tie breaking.",
      ],
      configSummary: {
        Engine: "Qdrant (cosine similarity)",
        "Dense Weight": String(cfg.denseWeight),
        "Branch Depth": cfg.useReranker
          ? `${poolDepth} (+16 tie margin)`
          : `${cfg.topK} (+16 tie margin)`,
        "Trace Telemetry": "Bundled inside hybrid_retrieve (raw scores stripped)",
      },
      position2d: { x: 24, y: 20, w: 140, h: 48 },
      position3d: [-2.0, 0.32, 3.4],
      matchSteps: ["hybrid_retrieve"],
      mappedNodeId: "dense",
      metadata: {
        branch: "semantic",
        timingGranularity: "combined-hybrid_retrieve",
        rawScoresExposed: false,
      },
    },

    // Stage 4 — Hybrid Retrieval Convergence
    {
      id: "hybrid_retrieval",
      label: "Hybrid Retrieval",
      sublabel: "2× OrderedBranch",
      category: "retrieval",
      lane: "shared",
      role: "Parallel Branch Convergence",
      description:
        "Combines the independent BM25 sparse hit list and dense cosine vector hit list returned by OrderedBranch wrappers in archagenticrag.rag.fusion.client_rrf_retriever. Both streams feed into Reciprocal Rank Fusion.",
      responsibilities: [
        "Collects deterministic dense and sparse candidate lists keyed by chunk_id.",
        "Applies TIE_MARGIN = 16 per branch so store-level tie ordering never alters rankings.",
        "Deduplicates overlapping chunks using id_key=\"chunk_id\" during fusion.",
      ],
      configSummary: {
        Module: "archagenticrag.rag.fusion",
        Retriever: "client_rrf_retriever",
        "Tie Margin": "16 per branch",
        "Branch Order": "dense first, then sparse",
        "Eval Exp 02 vs Baseline": "R@4 0.680 vs 0.589 (MRR 0.761 vs 0.640)",
      },
      position2d: { x: 215, y: 54, w: 145, h: 58 },
      position3d: [1.0, 0.34, 0.0],
      matchSteps: ["hybrid_retrieve"],
      mappedNodeId: "rrf",
      metadata: {
        timingGranularity: "combined-hybrid_retrieve",
      },
    },

    // Stage 5 — Reciprocal Rank Fusion (RRF)
    {
      id: "rrf_fusion",
      label: "RRF Fusion",
      sublabel: `client_rrf · c=1 · w=${cfg.denseWeight.toFixed(1)}`,
      category: "processing",
      lane: "shared",
      role: "Reciprocal Rank Fusion (Client-Side)",
      description:
        "Merges dense and sparse rankings without needing incompatible raw score scales to match. ArchAgenticRAG uses LangChain's EnsembleRetriever with formula score = weight / (rank + c) where c = 1 (matching Qdrant's default 1 / (rank0 + 2)).",
      responsibilities: [
        "Fuses ranked lists using scale-invariant reciprocal ranks instead of raw cosine vs BM25 scores.",
        `Weights: dense=${cfg.denseWeight.toFixed(2)}, sparse=${sparseWeight.toFixed(2)}, RRF_C=1.`,
        `Keeps top-${cfg.useReranker ? poolDepth : cfg.topK} candidates via KeepTopN before ${cfg.useReranker ? "reranking" : "context assembly"}.`,
      ],
      configSummary: {
        Implementation: "LangChain EnsembleRetriever (client_rrf)",
        Formula: "weight / (rank + 1)  [1-based rank]",
        "RRF Constant (c)": "1 (NOT textbook 60)",
        "Dense / Sparse Weights": `${cfg.denseWeight.toFixed(2)} / ${sparseWeight.toFixed(2)}`,
        "Candidate Pool (K)": String(cfg.useReranker ? poolDepth : cfg.topK),
        "Fused Score Exposed": "No (candidate_score is null in API)",
      },
      position2d: { x: 215, y: 54, w: 145, h: 58 },
      position3d: [4.0, 0.44, 0.0],
      matchSteps: ["hybrid_retrieve"],
      mappedNodeId: "rrf",
      metadata: {
        formula: "weight / (rank + 1)",
        rrfC: 1,
        denseWeight: cfg.denseWeight,
        sparseWeight,
        candidateK: cfg.useReranker ? poolDepth : cfg.topK,
        rawScoresExposed: false,
      },
    },

    // Stage 6 — Optional Reranking (Experimental!)
    {
      id: "reranker",
      label: "Cross-Encoder Rerank",
      sublabel: cfg.useReranker
        ? `ON · ${shortReranker}`
        : "OFF · Bypass",
      category: "processing",
      lane: "optional",
      role: "Optional Cross-Encoder Reranker (Experimental)",
      description: cfg.useReranker
        ? `Scores each of the ${poolDepth} fused candidates jointly with the query using local ONNX FastEmbedRerank (${cfg.rerankerModel}) and selects top-${cfg.topK}. Experimental: in Exp 03, jina-reranker-v1-tiny-en REGRESSED vs Exp 02 hybrid without reranking (R@4 0.648 vs 0.680, MRR 0.691 vs 0.761, retrieval p50 1,197 ms).`
        : `Reranking is currently DISABLED. The top-${cfg.topK} fused RRF candidates bypass the cross-encoder directly into Context Assembly, matching Experiment 02's stronger retrieval baseline.`,
      responsibilities: [
        "Jointly encodes (query, chunk) pairs for finer relevance scoring than bi-encoders.",
        "Outputs relevance_score into metadata and drives the Before vs After rank diff table.",
        "Optional & experimental — toggle in Playground config to compare ON vs OFF.",
      ],
      configSummary: {
        Status: cfg.useReranker ? "ENABLED (experimental)" : "DISABLED (bypassed)",
        Model: cfg.rerankerModel,
        Runtime: "FastEmbed TextCrossEncoder (CPU ONNX)",
        "Input → Output": cfg.useReranker
          ? `${poolDepth} candidates → top-${cfg.topK}`
          : `bypassed (top-${cfg.topK} from RRF)`,
        "Exp 03 Benchmark": "R@4 0.648 vs 0.680 (regressed vs Exp 02)",
        "Rerank Latency": "Unavailable separately (bundled in hybrid_retrieve)",
      },
      position2d: { x: 408, y: 54, w: 150, h: 58 },
      position3d: [7.0, 0.36, 0.0],
      matchSteps: ["rerank"],
      mappedNodeId: "rerank",
      metadata: {
        optional: true,
        experimental: true,
        enabled: cfg.useReranker,
        model: cfg.rerankerModel,
        latencyExposed: false,
      },
    },

    // Stage 7 — Context Assembly
    {
      id: "context_assembly",
      label: "Context Assembly",
      sublabel: formatContextModeLabel(cfg.contextMode),
      category: "processing",
      lane: "query",
      role: "Context Selection & Prompt Formatting",
      description:
        "Refines the final selected chunks using the active context mode (compressed deterministic sentence scoring, neighbor_window ±1 sibling chunk expansion, or standard), then formats numbered passages into basic_rag.PROMPT.",
      responsibilities: [
        "compressed: zero-LLM extractive sentence scoring (max 650 chars/doc, 2600 total).",
        "neighbor_window: appends ±1 adjacent chunks from Qdrant by chunk_id.",
        "Formats citations via format_documents ([i] doc_id › section).",
      ],
      configSummary: {
        "Context Mode": cfg.contextMode,
        "Compression Limit": "650 chars/doc · 2600 total (compressed)",
        Formatter: "basic_rag.format_documents",
        "Trace Event": "context (latency_ms=0.0, bundled in retrieval_latency_ms)",
      },
      position2d: { x: 604, y: 54, w: 142, h: 58 },
      position3d: [9.9, 0.3, 0.0],
      matchSteps: ["context"],
      mappedNodeId: "compress",
    },

    // Stage 8 — LLM Generation
    {
      id: "llm",
      label: "LLM Generation",
      sublabel: "Single-pass",
      category: "ai",
      lane: "query",
      role: "Grounded Answer Generator",
      description:
        "Executes a single LLM inference call over the assembled hybrid context and original question. No automatic rewriting or retry loop is performed inside Advanced RAG.",
      responsibilities: [
        "Invokes PROMPT | llm | StrOutputParser() with the user-selected provider & model.",
        "Records exact generation latency on generate trace event and token counts in usage.",
      ],
      configSummary: {
        "LLM Calls": "1 (single-pass)",
        "Default Temperature": "0.0",
        "Trace Event": "generate (latency_ms measured)",
      },
      position2d: { x: 778, y: 54, w: 102, h: 58 },
      position3d: [12.5, 0.46, 0.0],
      matchSteps: ["generate"],
      mappedNodeId: "generate",
    },

    // Stage 9 — Generated Answer & Citations
    {
      id: "answer",
      label: "Generated Answer",
      sublabel: "Answer + Citations",
      category: "output",
      lane: "query",
      role: "Final Response Output",
      description:
        "Displays the generated grounded response alongside numbered passage citations built deterministically from final_docs metadata (build_citations, 220-char excerpt).",
      responsibilities: [
        "Delivers answer text and deterministic CitationItem[] passage references.",
        "Note: citations map to retrieved context chunks, not inline verified claim spans.",
        "No dedicated citations TraceEvent is emitted by the backend.",
      ],
      configSummary: {
        Output: "Answer + CitationItem[] (220-char excerpt)",
        "Citation Source": "build_citations(final_docs)",
        "Inline Verification": "Not implemented",
      },
      position2d: { x: 778, y: 54, w: 102, h: 58 },
      position3d: [14.9, 0.3, 0.0],
      matchSteps: ["generate"],
      mappedNodeId: "generate",
    },
  ];
}

export function buildAdvancedRag3dEdges(
  rawConfig?: AdvancedPlanConfig
): ArchitectureEdge[] {
  const cfg = normalizeAdvancedConfig(rawConfig);
  const poolDepth = Math.max(cfg.candidateK, cfg.topK + 1);

  return [
    {
      id: "user_query->query_transform",
      source: "user_query",
      target: "query_transform",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "query-input",
      label: "Query Text",
      packetLabel: "question",
    },
    {
      id: "query_transform->bm25_retrieval",
      source: "query_transform",
      target: "bm25_retrieval",
      directional: true,
      kind: "primary",
      lane: "keyword",
      semanticRole: "keyword-search",
      dashed: true,
      label: "Raw Query",
      packetLabel: "exact terms",
    },
    {
      id: "query_transform->query_embedding",
      source: "query_transform",
      target: "query_embedding",
      directional: true,
      kind: "primary",
      lane: "semantic",
      semanticRole: "passthrough",
      dashed: true,
      label: "Raw Query",
      packetLabel: "unmodified",
    },
    {
      id: "query_embedding->vector_retrieval",
      source: "query_embedding",
      target: "vector_retrieval",
      directional: true,
      kind: "primary",
      lane: "semantic",
      semanticRole: "embed-query",
      label: "384d Vector",
      packetLabel: "dense vec",
    },
    {
      id: "bm25_retrieval->hybrid_retrieval",
      source: "bm25_retrieval",
      target: "hybrid_retrieval",
      directional: true,
      kind: "primary",
      lane: "keyword",
      semanticRole: "keyword-search",
      label: "Sparse Hits",
      packetLabel: "BM25 list",
    },
    {
      id: "vector_retrieval->hybrid_retrieval",
      source: "vector_retrieval",
      target: "hybrid_retrieval",
      directional: true,
      kind: "primary",
      lane: "semantic",
      semanticRole: "semantic-search",
      label: "Dense Hits",
      packetLabel: "cosine list",
    },
    {
      id: "hybrid_retrieval->rrf_fusion",
      source: "hybrid_retrieval",
      target: "rrf_fusion",
      directional: true,
      kind: "primary",
      lane: "shared",
      semanticRole: "fuse",
      label: "Dual Stream",
      packetLabel: "2 ranked lists",
    },
    {
      id: "rrf_fusion->reranker",
      source: "rrf_fusion",
      target: "reranker",
      directional: true,
      kind: "primary",
      lane: "optional",
      semanticRole: "rerank",
      dashed: !cfg.useReranker,
      label: cfg.useReranker ? `Pool (K=${poolDepth})` : "Disabled",
      packetLabel: cfg.useReranker ? `${poolDepth} candidates` : "skipped",
    },
    {
      id: "reranker->context_assembly",
      source: "reranker",
      target: "context_assembly",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "augment",
      dashed: !cfg.useReranker,
      label: cfg.useReranker ? `Top-${cfg.topK} Ranked` : "Inactive",
      packetLabel: cfg.useReranker ? "reranked chunks" : "bypassed",
    },
    {
      id: "rrf_fusion->context_assembly",
      source: "rrf_fusion",
      target: "context_assembly",
      directional: true,
      kind: "branch",
      lane: "optional",
      semanticRole: "bypass-rerank",
      dashed: true,
      label: cfg.useReranker ? "Bypass path" : `Bypass (Top-${cfg.topK})`,
      packetLabel: cfg.useReranker ? "when off" : "fused chunks",
    },
    {
      id: "context_assembly->llm",
      source: "context_assembly",
      target: "llm",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "generate",
      label: "Prompt",
      packetLabel: "context",
    },
    {
      id: "llm->answer",
      source: "llm",
      target: "answer",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "output",
      label: "Response",
      packetLabel: "answer + cites",
    },
  ];
}

export const ADVANCED_RAG_3D_NODES: ArchitectureNode[] =
  buildAdvancedRag3dNodes();

export const ADVANCED_RAG_3D_EDGES: ArchitectureEdge[] =
  buildAdvancedRag3dEdges();

/**
 * Deterministic simulated demo steps for Advanced RAG 3D.
 * Strictly visual animation — never writes fake TraceEvents or fake metrics.
 */
export interface AdvancedDemoStep {
  label: string;
  phase: LaneId;
  activeNodeIds: string[];
  activeEdgeIds: string[];
  summary: string;
}

export function buildAdvancedDemoSteps(
  rawConfig?: AdvancedPlanConfig
): AdvancedDemoStep[] {
  const cfg = normalizeAdvancedConfig(rawConfig);
  const rerankStep: AdvancedDemoStep = cfg.useReranker
    ? {
        label: "7. Cross-Encoder Rerank",
        phase: "optional",
        activeNodeIds: ["reranker"],
        activeEdgeIds: ["rrf_fusion->reranker", "reranker->context_assembly"],
        summary: `Simulated: optional experimental FastEmbedRerank scores ${Math.max(cfg.candidateK, cfg.topK + 1)} candidates → top-${cfg.topK}.`,
      }
    : {
        label: "7. Bypass Reranker (OFF)",
        phase: "optional",
        activeNodeIds: ["rrf_fusion", "context_assembly"],
        activeEdgeIds: ["rrf_fusion->context_assembly"],
        summary: `Simulated: reranker disabled — top-${cfg.topK} RRF candidates go straight to Context Assembly.`,
      };

  return [
    {
      label: "1. Query Input",
      phase: "query",
      activeNodeIds: ["user_query"],
      activeEdgeIds: ["user_query->query_transform"],
      summary: "User question enters the online Advanced RAG pipeline.",
    },
    {
      label: "2. Transform Pass-Through",
      phase: "optional",
      activeNodeIds: ["query_transform"],
      activeEdgeIds: [
        "query_transform->bm25_retrieval",
        "query_transform->query_embedding",
      ],
      summary: "Playground advanced passes raw query unmodified (transforms live in Modular RAG).",
    },
    {
      label: "3. Keyword Lane (BM25)",
      phase: "keyword",
      activeNodeIds: ["bm25_retrieval"],
      activeEdgeIds: ["bm25_retrieval->hybrid_retrieval"],
      summary: "Simulated: Qdrant/bm25 sparse IDF matches exact identifiers and technical terms.",
    },
    {
      label: "4. Semantic Lane (Vector)",
      phase: "semantic",
      activeNodeIds: ["query_embedding", "vector_retrieval"],
      activeEdgeIds: [
        "query_embedding->vector_retrieval",
        "vector_retrieval->hybrid_retrieval",
      ],
      summary: "Simulated: bge-small-en-v1.5 encodes query for dense cosine similarity search.",
    },
    {
      label: "5. Hybrid Convergence",
      phase: "shared",
      activeNodeIds: ["hybrid_retrieval"],
      activeEdgeIds: ["hybrid_retrieval->rrf_fusion"],
      summary: "Parallel OrderedBranch lists (TIE_MARGIN=16) converge into client RRF fusion.",
    },
    {
      label: "6. RRF Fusion",
      phase: "shared",
      activeNodeIds: ["rrf_fusion"],
      activeEdgeIds: [
        cfg.useReranker ? "rrf_fusion->reranker" : "rrf_fusion->context_assembly",
      ],
      summary: `Simulated: EnsembleRetriever fuses ranks using weight/(rank+1) with dense=${cfg.denseWeight.toFixed(1)}.`,
    },
    rerankStep,
    {
      label: "8. Context Assembly",
      phase: "query",
      activeNodeIds: ["context_assembly"],
      activeEdgeIds: ["context_assembly->llm"],
      summary: `Simulated: applies '${cfg.contextMode}' context mode and formats grounded prompt.`,
    },
    {
      label: "9. LLM & Final Answer",
      phase: "query",
      activeNodeIds: ["llm", "answer"],
      activeEdgeIds: ["llm->answer"],
      summary: "Single LLM call produces the grounded response with deterministic citations.",
    },
  ];
}

export const ADVANCED_RAG_DEMO_STEPS: AdvancedDemoStep[] =
  buildAdvancedDemoSteps();

export type AdvancedCameraPresetKey =
  | "full"
  | "queryTransform"
  | "keyword"
  | "semantic"
  | "rrf"
  | "rerank"
  | "contextGen";

export const ADVANCED_RAG_CAMERA_PRESETS: Record<
  AdvancedCameraPresetKey,
  CameraPreset
> = {
  full: {
    position: [1.55, 13.8, 17.8],
    target: [1.55, 0.1, 0.0],
  },
  queryTransform: {
    position: [-8.9, 5.4, 8.6],
    target: [-8.9, 0.25, 0.0],
  },
  keyword: {
    position: [-3.2, 6.2, 6.4],
    target: [-3.2, 0.28, -3.0],
  },
  semantic: {
    position: [-3.7, 5.8, 10.6],
    target: [-3.7, 0.3, 3.0],
  },
  rrf: {
    position: [2.5, 6.0, 9.6],
    target: [2.5, 0.36, 0.0],
  },
  rerank: {
    position: [7.0, 5.4, 8.8],
    target: [7.0, 0.34, 0.0],
  },
  contextGen: {
    position: [12.4, 6.2, 10.6],
    target: [12.4, 0.32, 0.0],
  },
};
