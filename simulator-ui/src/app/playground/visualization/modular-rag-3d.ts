import type {
  ArchitectureEdge,
  ArchitectureNode,
  CameraPreset,
  LaneId,
  ModularPlanConfig,
} from "./types";

/**
 * Modular RAG Immersive 3D Topology (Phase 3D-04).
 *
 * Strictly grounded in the actual backend implementation:
 * - `src/archagenticrag/playground/schemas.py` (`ModularConfig`, `PlaygroundRequest`)
 * - `src/archagenticrag/playground/strategies.py` (`strategy="modular"`, lines 617-925)
 * - `src/archagenticrag/playground/corpus.py` (`SUPPORTED_EMBEDDING_MODELS`, `SUPPORTED_RERANKER_MODELS`)
 * - `src/archagenticrag/playground/components.py` (`rewrite`, `decompose`, `hyde`, `extractive_compress`)
 * - `src/archagenticrag/rag/window.py` (`NeighborWindow`, hardcoded `window=1`)
 * - `src/archagenticrag/rag/fusion.py` (`client_rrf_retriever`, `RRF_C=1`, `TIE_MARGIN=16`)
 *
 * Communicates composability across 6 modular bays (13 nodes, 15 edges):
 * - Bay A: Input & Ingestion (`corpus_loader`, `document_chunker`)
 * - Bay B: Embedding & Indexing (`embedding_model`, `vector_store`)
 * - Bay C: Query Processing (`user_query`, `query_transform`)
 * - Bay D: Swappable Retrieval Bay (`dense_retriever`, `mmr_retriever`, `hybrid_retriever`)
 * - Bay E: Optional Reranking (`reranker` + bypass arc)
 * - Bay F: Context & Generation (`context_builder`, `llm`, `answer`)
 *
 * Zero invented modules: no fake router, memory, standalone BM25-only retriever,
 * graph retriever, prompt selector, or output guardrails.
 */

export const JINA_RERANKER_MODEL_ID = "jinaai/jina-reranker-v1-tiny-en";
export const BGE_RERANKER_MODEL_ID = "BAAI/bge-reranker-base";
export const DEFAULT_EMBEDDING_MODEL_ID = "BAAI/bge-small-en-v1.5";
export const MINILM_EMBEDDING_MODEL_ID = "sentence-transformers/all-MiniLM-L6-v2";

export type ModularModuleGroup =
  | "ingestion"
  | "embedding"
  | "query"
  | "retrieval"
  | "reranking"
  | "context_generation";

export const MODULAR_MODULE_COLORS: Record<ModularModuleGroup, string> = {
  ingestion: "#6366f1", // Indigo — Document input & chunking
  embedding: "#a855f7", // Purple — Embedding model & vector store
  query: "#06b6d4", // Cyan — Query entry & transformation
  retrieval: "#38bdf8", // Sky — Swappable retrieval bay
  reranking: "#ec4899", // Pink — Optional experimental reranker
  context_generation: "#10b981", // Emerald — Context builder, LLM & answer
};

export const MODULAR_BAY_LABELS: Record<
  ModularModuleGroup,
  { title: string; subtitle: string }
> = {
  ingestion: {
    title: "A. Input & Ingestion",
    subtitle: "Mandatory · Fixed loader + chunker",
  },
  embedding: {
    title: "B. Embedding & Indexing",
    subtitle: "Configurable ONNX model · Qdrant store",
  },
  query: {
    title: "C. Query Processing",
    subtitle: "Optional transform slot",
  },
  retrieval: {
    title: "D. Swappable Retrieval Bay",
    subtitle: "1 active slot · 3 supported backends",
  },
  reranking: {
    title: "E. Optional Reranking",
    subtitle: "Bypassed when None · Exp. cross-encoder",
  },
  context_generation: {
    title: "F. Context & Generation",
    subtitle: "Context builder · Grounded LLM · Answer",
  },
};

export const DEFAULT_MODULAR_PLAN_CONFIG: Required<
  Omit<ModularPlanConfig, "model" | "provider">
> & { model: string; provider: string } = {
  retriever: "hybrid_rrf",
  queryTransform: "none",
  reranker: "none",
  contextBuilder: "standard",
  model: "default",
  embeddingModel: DEFAULT_EMBEDDING_MODEL_ID,
  candidateK: 12,
  denseWeight: 0.5,
  topK: 4,
  corpusMode: "demo_peps",
  chunkMaxTokens: 480,
  provider: "auto",
  compatibilityWarnings: [],
};

export const MODULAR_RETRIEVER_NODE_ID: Record<string, string> = {
  dense: "dense_retriever",
  mmr: "mmr_retriever",
  hybrid_rrf: "hybrid_retriever",
};

/**
 * Default bidirectional mapping between the 5-node / 4-edge 2D SVG layout
 * (`ARCHITECTURE_LAYOUTS_2D.modular`) and the 13-node / 15-edge 3D Modular RAG topology.
 * Every 2D and 3D ID resolves cleanly with zero silent drops.
 */
export const MODULAR_2D_TO_3D_NODE_MAP: Record<string, string> = {
  tx: "query_transform",
  ret: "hybrid_retriever",
  rr: "reranker",
  ctx: "context_builder",
  gen: "llm",
};

export const MODULAR_3D_TO_2D_NODE_MAP: Record<string, string> = {
  corpus_loader: "tx",
  document_chunker: "tx",
  embedding_model: "ret",
  vector_store: "ret",
  user_query: "tx",
  query_transform: "tx",
  dense_retriever: "ret",
  mmr_retriever: "ret",
  hybrid_retriever: "ret",
  reranker: "rr",
  context_builder: "ctx",
  llm: "gen",
  answer: "gen",
};

export const MODULAR_2D_TO_3D_EDGE_MAP: Record<string, string> = {
  "tx->ret:0": "query_transform->hybrid_retriever",
  "ret->rr:1": "hybrid_retriever->reranker",
  "rr->ctx:2": "reranker->context_builder",
  "ctx->gen:3": "context_builder->llm",
};

export const MODULAR_3D_TO_2D_EDGE_MAP: Record<string, string> = {
  "corpus_loader->document_chunker": "tx->ret:0",
  "document_chunker->embedding_model": "tx->ret:0",
  "embedding_model->vector_store": "tx->ret:0",
  "user_query->query_transform": "tx->ret:0",
  "query_transform->dense_retriever": "tx->ret:0",
  "query_transform->mmr_retriever": "tx->ret:0",
  "query_transform->hybrid_retriever": "tx->ret:0",
  "vector_store->retriever": "tx->ret:0",
  "dense_retriever->reranker": "ret->rr:1",
  "mmr_retriever->reranker": "ret->rr:1",
  "hybrid_retriever->reranker": "ret->rr:1",
  "retriever_bypass->context_builder": "rr->ctx:2",
  "reranker->context_builder": "rr->ctx:2",
  "context_builder->llm": "ctx->gen:3",
  "llm->answer": "ctx->gen:3",
};

export interface NormalizedModularConfig {
  retriever: "dense" | "mmr" | "hybrid_rrf";
  queryTransform: "none" | "rewrite" | "decompose" | "hyde";
  reranker: string;
  contextBuilder: "standard" | "compressed" | "neighbor_window";
  model: string;
  provider: string;
  embeddingModel: string;
  candidateK: number;
  denseWeight: number;
  topK: number;
  corpusMode: string;
  chunkMaxTokens: number;
  compatibilityWarnings: string[];
}

export function normalizeModularConfig(
  cfg?: ModularPlanConfig
): NormalizedModularConfig {
  const retriever =
    cfg?.retriever === "dense" ||
    cfg?.retriever === "mmr" ||
    cfg?.retriever === "hybrid_rrf"
      ? cfg.retriever
      : "hybrid_rrf";

  const queryTransform =
    cfg?.queryTransform === "none" ||
    cfg?.queryTransform === "rewrite" ||
    cfg?.queryTransform === "decompose" ||
    cfg?.queryTransform === "hyde"
      ? cfg.queryTransform
      : "none";

  const contextBuilder =
    cfg?.contextBuilder === "standard" ||
    cfg?.contextBuilder === "compressed" ||
    cfg?.contextBuilder === "neighbor_window"
      ? cfg.contextBuilder
      : "standard";

  const reranker = cfg?.reranker?.trim() || "none";
  const embeddingModel =
    cfg?.embeddingModel?.trim() || DEFAULT_EMBEDDING_MODEL_ID;
  const candidateK =
    typeof cfg?.candidateK === "number" && Number.isFinite(cfg.candidateK)
      ? cfg.candidateK
      : DEFAULT_MODULAR_PLAN_CONFIG.candidateK;
  const denseWeight =
    typeof cfg?.denseWeight === "number" && Number.isFinite(cfg.denseWeight)
      ? cfg.denseWeight
      : DEFAULT_MODULAR_PLAN_CONFIG.denseWeight;
  const topK =
    typeof cfg?.topK === "number" && Number.isFinite(cfg.topK)
      ? cfg.topK
      : DEFAULT_MODULAR_PLAN_CONFIG.topK;
  const chunkMaxTokens =
    typeof cfg?.chunkMaxTokens === "number" && Number.isFinite(cfg.chunkMaxTokens)
      ? cfg.chunkMaxTokens
      : DEFAULT_MODULAR_PLAN_CONFIG.chunkMaxTokens;

  return {
    retriever,
    queryTransform,
    reranker,
    contextBuilder,
    model:
      cfg?.model?.trim() && cfg.model.trim() !== "default"
        ? cfg.model.trim()
        : "",
    provider:
      cfg?.provider?.trim() && cfg.provider.trim() !== "auto"
        ? cfg.provider.trim()
        : "",
    embeddingModel,
    candidateK,
    denseWeight,
    topK,
    corpusMode: cfg?.corpusMode?.trim() || DEFAULT_MODULAR_PLAN_CONFIG.corpusMode,
    chunkMaxTokens,
    compatibilityWarnings: Array.isArray(cfg?.compatibilityWarnings)
      ? cfg.compatibilityWarnings
      : [],
  };
}

export function getActiveModularRetrieverNodeId(
  rawConfig?: ModularPlanConfig
): string {
  const cfg = normalizeModularConfig(rawConfig);
  return MODULAR_RETRIEVER_NODE_ID[cfg.retriever] ?? "hybrid_retriever";
}

export function getModular2dTo3dNodeMap(
  rawConfig?: ModularPlanConfig
): Record<string, string> {
  return {
    ...MODULAR_2D_TO_3D_NODE_MAP,
    ret: getActiveModularRetrieverNodeId(rawConfig),
  };
}

export function getModular2dTo3dEdgeMap(
  rawConfig?: ModularPlanConfig
): Record<string, string> {
  const activeRet = getActiveModularRetrieverNodeId(rawConfig);
  const cfg = normalizeModularConfig(rawConfig);
  return {
    "tx->ret:0": `query_transform->${activeRet}`,
    "ret->rr:1": `${activeRet}->reranker`,
    "rr->ctx:2":
      cfg.reranker === "none"
        ? "retriever_bypass->context_builder"
        : "reranker->context_builder",
    "ctx->gen:3": "context_builder->llm",
  };
}

function shortModelName(model: string): string {
  const leaf = model.includes("/") ? model.split("/").pop() || model : model;
  return leaf
    .replace("jina-reranker-v1-tiny-en", "jina-tiny")
    .replace("bge-small-en-v1.5", "bge-small")
    .replace("all-MiniLM-L6-v2", "MiniLM-L6")
    .replace("bge-reranker-base", "bge-reranker");
}

function formatTransformLabel(mode: NormalizedModularConfig["queryTransform"]): string {
  switch (mode) {
    case "rewrite":
      return "Rewrite (LLM)";
    case "decompose":
      return "Decompose (≤3)";
    case "hyde":
      return "HyDE Passage";
    default:
      return "disabled (none)";
  }
}

function formatContextLabel(mode: NormalizedModularConfig["contextBuilder"]): string {
  switch (mode) {
    case "compressed":
      return "Extractive Compress";
    case "neighbor_window":
      return "Neighbor Window ±1";
    default:
      return "Standard Passages";
  }
}

/**
 * Builds the 13-node config-reactive Modular RAG 3D topology.
 *
 * Every module exposes honest metadata:
 * - `isModularNode: true`
 * - `moduleGroup`: which spatial bay it belongs to
 * - `optional`: whether backend treats the stage as optional
 * - `configurable`: whether the playground exposes a configuration choice
 * - `enabled`: whether active under the current configuration
 * - `experimental`: whether explicitly marked experimental in backend
 * - `configStatus`: "configured" | "default" | "fixed" | "disabled" | "experimental"
 * - `statusNotes`: backend caveats and unavailable telemetry notes
 */
export function buildModularRag3dNodes(
  rawConfig?: ModularPlanConfig
): ArchitectureNode[] {
  const cfg = normalizeModularConfig(rawConfig);
  const sparseWeight = Number((1 - cfg.denseWeight).toFixed(2));
  const poolDepth = Math.max(cfg.candidateK, cfg.topK + 1);
  const rerankerEnabled = cfg.reranker !== "none";
  const rerankerIsJina = cfg.reranker === JINA_RERANKER_MODEL_ID;
  const transformEnabled = cfg.queryTransform !== "none";
  const shortEmbed = shortModelName(cfg.embeddingModel);
  const shortReranker = shortModelName(cfg.reranker);
  const isCustomCorpus = cfg.corpusMode === "custom";
  const isQdrantCorpus = cfg.corpusMode === "qdrant";
  const isDefaultEmbed = cfg.embeddingModel === DEFAULT_EMBEDDING_MODEL_ID;
  const hasDefaultTokenizerMismatch = !isDefaultEmbed;

  return [
    // Bay A — Input & Ingestion (z = -3.8)
    {
      id: "corpus_loader",
      label: "Document Loader",
      sublabel: cfg.corpusMode,
      category: "source",
      lane: "indexing",
      role: "Corpus & Index Loader (Mandatory)",
      description:
        "Loads the selected document corpus or opens a pre-indexed Qdrant collection read-only before chunking and retrieval.",
      responsibilities: [
        "Supports demo_peps, all_peps, custom raw text, and read-only server Qdrant collections.",
        "Emits the real TraceEvent(step='corpus', node='corpus_loader') with measured wall-clock latency.",
        "No PDF/HTML/Markdown loader selector is exposed in the Playground backend.",
      ],
      configSummary: {
        "Corpus Mode":
          cfg.corpusMode === DEFAULT_MODULAR_PLAN_CONFIG.corpusMode
            ? `${cfg.corpusMode} (default)`
            : `${cfg.corpusMode} (configured)`,
        "Supported Modes": "demo_peps | all_peps | custom | qdrant",
        "Optionality": "Mandatory",
        "Configurability": "Mode selector only (fixed loader)",
        "Backend Step": "corpus",
        "Per-Doc Metrics": "Unavailable (N/A)",
      },
      position2d: { x: 18, y: 44, w: 160, h: 58 },
      position3d: [-10.2, 0.25, -3.8],
      matchSteps: ["corpus"],
      mappedNodeId: "tx",
      metadata: {
        isModularNode: true,
        moduleGroup: "ingestion",
        optional: false,
        configurable: true,
        enabled: true,
        configStatus:
          cfg.corpusMode === DEFAULT_MODULAR_PLAN_CONFIG.corpusMode
            ? "default"
            : "configured",
        statusNotes: isCustomCorpus
          ? [
              "Backend trace detail logs '(Docling max_tokens=...)' even though custom mode actually runs RecursiveCharacterTextSplitter.",
            ]
          : isQdrantCorpus
          ? ["corpus_chunk_count is reported as 0 in read-only qdrant mode."]
          : undefined,
      },
    },
    {
      id: "document_chunker",
      label: "Chunking",
      sublabel: isCustomCorpus
        ? `char-split (~${cfg.chunkMaxTokens * 4}ch)`
        : isQdrantCorpus
        ? "pre-indexed"
        : `Docling ${cfg.chunkMaxTokens} tok`,
      category: "processing",
      lane: "indexing",
      role: "Document Splitting Stage (Mandatory)",
      description: isCustomCorpus
        ? "Splits pasted custom text using RecursiveCharacterTextSplitter (character budget max_tokens × 4, overlap char_size // 8)."
        : isQdrantCorpus
        ? "Bypassed at runtime when querying an existing read-only Qdrant collection (uses pre-indexed chunks)."
        : "Chunks PEP documents with Docling PepChunker (strategy='docling_hybrid', merge_peers=True).",
      responsibilities: [
        "PEP modes use Docling HybridChunker with merge_peers=True.",
        "Custom text uses RecursiveCharacterTextSplitter (char-based, not token-exact).",
        "Shares TraceEvent(step='corpus') latency with Document Loader.",
      ],
      configSummary: {
        "Active Strategy": isCustomCorpus
          ? "RecursiveCharacterTextSplitter"
          : isQdrantCorpus
          ? "Pre-indexed (Qdrant)"
          : "Docling PepChunker",
        "chunk_max_tokens":
          cfg.chunkMaxTokens === DEFAULT_MODULAR_PLAN_CONFIG.chunkMaxTokens
            ? `${cfg.chunkMaxTokens} (default, 64-1024)`
            : `${cfg.chunkMaxTokens} (configured, 64-1024)`,
        "Tokenizer": hasDefaultTokenizerMismatch
          ? `${DEFAULT_EMBEDDING_MODEL_ID} (hardcoded)`
          : DEFAULT_EMBEDDING_MODEL_ID,
        "Optionality": "Mandatory",
        "Chunk Latency": "Bundled in corpus step (N/A)",
      },
      position2d: { x: 18, y: 44, w: 160, h: 58 },
      position3d: [-6.8, 0.25, -3.8],
      matchSteps: ["corpus"],
      mappedNodeId: "tx",
      metadata: {
        isModularNode: true,
        moduleGroup: "ingestion",
        optional: false,
        configurable: true,
        enabled: true,
        configStatus:
          cfg.chunkMaxTokens === DEFAULT_MODULAR_PLAN_CONFIG.chunkMaxTokens
            ? "default"
            : "configured",
        statusNotes: hasDefaultTokenizerMismatch
          ? [
              "PepChunker tokenizer remains hardcoded to BAAI/bge-small-en-v1.5 even when all-MiniLM-L6-v2 is selected.",
            ]
          : undefined,
      },
    },

    // Bay B — Embedding & Indexing (z = -3.8)
    {
      id: "embedding_model",
      label: "Embedding Model",
      sublabel: shortEmbed,
      category: "embedding",
      lane: "shared",
      role: "Configurable Dense Encoder (Mandatory)",
      description:
        "FastEmbed local ONNX CPU encoder shared for indexing chunks and embedding queries into the same 384-dimensional vector space.",
      responsibilities: [
        "Encodes document chunks and user/transformed queries into 384-d dense vectors.",
        "Supports 2 local ONNX models: BAAI/bge-small-en-v1.5 (default) and sentence-transformers/all-MiniLM-L6-v2.",
        "No standalone TraceEvent — execution is bundled inside step='retrieve'.",
      ],
      configSummary: {
        "Active Model": isDefaultEmbed
          ? `${cfg.embeddingModel} (default)`
          : `${cfg.embeddingModel} (configured)`,
        "Supported Models": "bge-small-en-v1.5 | all-MiniLM-L6-v2",
        "Vector Dim": "384 (local ONNX CPU)",
        "Sparse Encoder": "Qdrant/bm25 IDF (fixed when hybrid_rrf)",
        "Qrels Available": isDefaultEmbed
          ? "Yes (exact all_peps/qdrant match)"
          : "No (bge-small-en-v1.5 only)",
        "Embed Latency": "Bundled in retrieve (N/A)",
      },
      position2d: { x: 212, y: 44, w: 142, h: 58 },
      position3d: [-3.2, 0.34, -3.8],
      matchSteps: ["retrieve"],
      mappedNodeId: "ret",
      metadata: {
        isModularNode: true,
        moduleGroup: "embedding",
        optional: false,
        configurable: true,
        enabled: true,
        configStatus: isDefaultEmbed ? "default" : "configured",
        statusNotes: [
          "Single-run mode honors modular.embedding_model; compare mode overwrites it with top-level req.embedding_model.",
          "Schema accepts arbitrary string IDs without a Pydantic Literal validator.",
        ],
      },
    },
    {
      id: "vector_store",
      label: "Vector Store",
      sublabel: isQdrantCorpus ? "Qdrant (server)" : "Qdrant (:memory:)",
      category: "storage",
      lane: "shared",
      role: "Fixed Qdrant Vector Index (Mandatory)",
      description:
        "Stores dense chunk embeddings — plus sparse Qdrant/bm25 IDF vectors when hybrid_rrf is active. Qdrant is the only vector store supported.",
      responsibilities: [
        "Uses QdrantClient(location=':memory:') for demo_peps, all_peps, and custom modes.",
        "Connects read-only to Qdrant server when corpus_mode='qdrant'.",
        "Serves whichever retriever module is plugged into the Retrieval Bay.",
      ],
      configSummary: {
        "Backend": "Qdrant (fixed — only supported DB)",
        "Mode": isQdrantCorpus ? "Server read-only" : "In-memory (:memory:)",
        "Sparse Slot":
          cfg.retriever === "hybrid_rrf"
            ? "Qdrant/bm25 (IDF modifier)"
            : "Unused for dense/mmr",
        "Optionality": "Mandatory",
        "Configurability": "Fixed",
        "Index Latency": "Bundled in retrieve (N/A)",
      },
      position2d: { x: 212, y: 44, w: 142, h: 58 },
      position3d: [0.4, 0.28, -3.8],
      matchSteps: ["retrieve"],
      mappedNodeId: "ret",
      metadata: {
        isModularNode: true,
        moduleGroup: "embedding",
        optional: false,
        configurable: false,
        enabled: true,
        configStatus: "fixed",
      },
    },

    // Bay C — Query Processing (z = 1.8)
    {
      id: "user_query",
      label: "User Query",
      sublabel: "single-turn",
      category: "source",
      lane: "query",
      role: "Single-Turn Query Input (Mandatory)",
      description:
        "Accepts one user question (1–2,000 characters). Modular RAG has no conversation history or memory module.",
      responsibilities: [
        "Validates non-empty query string (min_length=1, max_length=2000).",
        "Preserves original query for extractive compression and final LLM generation even when HyDE is active.",
      ],
      configSummary: {
        "Input Constraint": "1..2000 chars",
        "Memory / History": "Not implemented in backend",
        "Optionality": "Mandatory",
        "Configurability": "Input only",
      },
      position2d: { x: 18, y: 44, w: 160, h: 58 },
      position3d: [-10.2, 0.25, 1.8],
      matchSteps: ["retrieve"],
      mappedNodeId: "tx",
      metadata: {
        isModularNode: true,
        moduleGroup: "query",
        optional: false,
        configurable: false,
        enabled: true,
        configStatus: "fixed",
      },
    },
    {
      id: "query_transform",
      label: "Query Transform",
      sublabel: formatTransformLabel(cfg.queryTransform),
      category: "processing",
      lane: "query",
      role: "Optional Query Transformation Module",
      description: transformEnabled
        ? `Transforms the input query before retrieval using '${cfg.queryTransform}' (1 LLM call).`
        : "Disabled (none): passes the original query unchanged and emits TraceEvent(step='query_transform', status='skipped').",
      responsibilities: [
        "none (default): 0 LLM calls, emits status='skipped'.",
        "rewrite: 1 LLM call via REWRITE_PROMPT (falls back to raw query if empty).",
        "decompose: 1 LLM call via decompose_rag.SubQuestions (max_sub_questions=3), then sequential per-query retrieval.",
        "hyde: 1 LLM call generating a hypothetical technical passage for retrieval only.",
      ],
      configSummary: {
        "Active Mode":
          cfg.queryTransform === DEFAULT_MODULAR_PLAN_CONFIG.queryTransform
            ? "none (default · disabled)"
            : `${cfg.queryTransform} (configured)`,
        "Supported Modes": "none | rewrite | decompose | hyde",
        "LLM Calls": transformEnabled ? "1 call" : "0 calls",
        "Execution":
          cfg.queryTransform === "decompose"
            ? "Sequential loop (≤3 sub-queries)"
            : transformEnabled
            ? "Single query replacement"
            : "Skipped pass-through",
        "Optionality": "Optional",
        "Backend Step": "query_transform",
      },
      position2d: { x: 18, y: 44, w: 160, h: 58 },
      position3d: [-6.4, 0.28, 1.8],
      matchSteps: ["query_transform"],
      mappedNodeId: "tx",
      metadata: {
        isModularNode: true,
        moduleGroup: "query",
        optional: true,
        configurable: true,
        enabled: transformEnabled,
        configStatus: transformEnabled ? "configured" : "disabled",
        statusNotes:
          cfg.queryTransform === "decompose"
            ? [
                "Unlike standalone decompose_rag.py (parallel LangGraph Send), Modular RAG loops sequentially over sub-questions.",
                "On non-budget decompose error, backend falls back to [query] while leaving trace status as 'completed'.",
              ]
            : undefined,
      },
    },

    // Bay D — Swappable Retrieval Bay (x = 0.0, z = -0.4 / 1.8 / 4.0)
    {
      id: "dense_retriever",
      label: "Dense Retriever",
      sublabel: cfg.retriever === "dense" ? "ACTIVE · cosine" : "swappable slot",
      category: "retrieval",
      lane: "semantic",
      role: "Swappable Retriever Option (Cosine Similarity)",
      description:
        "Semantic dense vector search over Qdrant chunk embeddings using cosine similarity.",
      responsibilities: [
        "mode='dense', search_type='similarity' via basic_rag.make_retriever.",
        `Fetches k=${rerankerEnabled ? poolDepth : cfg.topK} chunks${rerankerEnabled ? " (expanded pool for reranking)" : ""}.`,
        cfg.retriever === "dense"
          ? "Currently plugged into the active pipeline."
          : "Inactive option — switch Retriever dropdown to 'Dense Cosine (Qdrant)' to activate.",
      ],
      configSummary: {
        "Module Status":
          cfg.retriever === "dense" ? "Active (configured)" : "Inactive (swappable)",
        "Backend ID": "dense",
        "Search Mode": "mode='dense', search_type='similarity'",
        "Fetch K": `${rerankerEnabled ? poolDepth : cfg.topK}${rerankerEnabled ? " (candidate_k pool)" : " (top_k)"}`,
        "Dense Weight": "N/A (dense only)",
        "Retrieve Latency": "Bundled in retrieve (N/A individually)",
      },
      position2d: { x: 212, y: 44, w: 142, h: 58 },
      position3d: [0.0, 0.28, -0.4],
      matchSteps: cfg.retriever === "dense" ? ["retrieve"] : [],
      mappedNodeId: "ret",
      metadata: {
        isModularNode: true,
        moduleGroup: "retrieval",
        optional: false,
        configurable: true,
        enabled: cfg.retriever === "dense",
        isRetrieverSlot: true,
        isSelectedRetriever: cfg.retriever === "dense",
        configStatus: cfg.retriever === "dense" ? "configured" : "disabled",
      },
    },
    {
      id: "mmr_retriever",
      label: "MMR Retriever",
      sublabel: cfg.retriever === "mmr" ? "ACTIVE · diverse" : "swappable slot",
      category: "retrieval",
      lane: "semantic",
      role: "Swappable Retriever Option (Maximal Marginal Relevance)",
      description:
        "Diverse dense vector search balancing query relevance with inter-chunk diversity.",
      responsibilities: [
        "mode='dense', search_type='mmr' with fetch_k = top_k × 4.",
        "lambda_mult is not exposed in Playground schema (uses backend default 0.5).",
        cfg.retriever === "mmr"
          ? "Currently plugged into the active pipeline."
          : "Inactive option — switch Retriever dropdown to 'MMR (Diverse Dense)' to activate.",
      ],
      configSummary: {
        "Module Status":
          cfg.retriever === "mmr" ? "Active (configured)" : "Inactive (swappable)",
        "Backend ID": "mmr",
        "Search Mode": "mode='dense', search_type='mmr'",
        "fetch_k": `${cfg.topK * 4} (top_k × 4)`,
        "lambda_mult": "0.5 (default · not configurable)",
        "Retrieve Latency": "Bundled in retrieve (N/A individually)",
      },
      position2d: { x: 212, y: 44, w: 142, h: 58 },
      position3d: [0.0, 0.28, 1.8],
      matchSteps: cfg.retriever === "mmr" ? ["retrieve"] : [],
      mappedNodeId: "ret",
      metadata: {
        isModularNode: true,
        moduleGroup: "retrieval",
        optional: false,
        configurable: true,
        enabled: cfg.retriever === "mmr",
        isRetrieverSlot: true,
        isSelectedRetriever: cfg.retriever === "mmr",
        configStatus: cfg.retriever === "mmr" ? "configured" : "disabled",
        statusNotes: rerankerEnabled
          ? [
              "Modular runtime allows mmr + reranker (bypasses RAGSettings validation used by eval configs).",
            ]
          : undefined,
      },
    },
    {
      id: "hybrid_retriever",
      label: "Hybrid RRF",
      sublabel:
        cfg.retriever === "hybrid_rrf"
          ? `ACTIVE · d=${cfg.denseWeight.toFixed(1)}`
          : "swappable slot",
      category: "retrieval",
      lane: "shared",
      role: "Swappable Retriever Option (Dense + BM25 Client RRF)",
      description:
        "Default modular retriever combining dense cosine vectors and sparse Qdrant/bm25 (IDF) via client-side Reciprocal Rank Fusion (RRF_C=1, TIE_MARGIN=16).",
      responsibilities: [
        "Runs dense cosine + Qdrant/bm25 IDF OrderedBranch lists and fuses via EnsembleRetriever.",
        `Weights: dense=${cfg.denseWeight.toFixed(2)}, sparse=${sparseWeight.toFixed(2)}.`,
        "Separate BM25-only retriever is NOT implemented in Modular RAG backend.",
        "Branch-level BM25/vector candidate counts & raw RRF scores are unavailable (N/A).",
      ],
      configSummary: {
        "Module Status":
          cfg.retriever === "hybrid_rrf"
            ? "Active (default)"
            : "Inactive (swappable)",
        "Backend ID": "hybrid_rrf",
        "Fusion": "client_rrf (RRF_C=1, TIE_MARGIN=16)",
        "dense_weight": `${cfg.denseWeight.toFixed(2)} (${cfg.denseWeight === DEFAULT_MODULAR_PLAN_CONFIG.denseWeight ? "default" : "configured"} · shared with Advanced UI)`,
        "sparse_weight": `${sparseWeight.toFixed(2)} (1 - dense_weight)`,
        "candidate_k": `${cfg.candidateK} (${cfg.candidateK === DEFAULT_MODULAR_PLAN_CONFIG.candidateK ? "default" : "configured"}${rerankerEnabled ? `, pool=${poolDepth}` : ""})`,
        "Branch Counts": "Unavailable (N/A)",
      },
      position2d: { x: 212, y: 44, w: 142, h: 58 },
      position3d: [0.0, 0.28, 4.0],
      matchSteps: cfg.retriever === "hybrid_rrf" ? ["retrieve"] : [],
      mappedNodeId: "ret",
      metadata: {
        isModularNode: true,
        moduleGroup: "retrieval",
        optional: false,
        configurable: true,
        enabled: cfg.retriever === "hybrid_rrf",
        isRetrieverSlot: true,
        isSelectedRetriever: cfg.retriever === "hybrid_rrf",
        configStatus: cfg.retriever === "hybrid_rrf" ? "default" : "disabled",
        statusNotes: [
          "Playground UI forwards Advanced's denseWeight and candidateK state into modular requests.",
        ],
      },
    },

    // Bay E — Optional Reranking (x = 4.2, z = 1.8)
    {
      id: "reranker",
      label: "Reranker",
      sublabel: rerankerEnabled
        ? `${shortReranker}${rerankerIsJina ? " (exp.)" : ""}`
        : "OFF (bypassed)",
      category: "processing",
      lane: "optional",
      role: "Optional Cross-Encoder Reranking Module",
      description: rerankerEnabled
        ? `Local ONNX FastEmbedRerank cross-encoder (${cfg.reranker}) re-scoring ${poolDepth} candidates down to top-${cfg.topK}.`
        : "Disabled (none): candidates bypass reranking and backend emits TraceEvent(step='rerank', node='skip_rerank', status='skipped').",
      responsibilities: [
        "none (default): skips reranking completely with zero cross-encoder overhead.",
        "jinaai/jina-reranker-v1-tiny-en: explicitly EXPERIMENTAL (Exp 03 regression: R@4 0.648 vs 0.680, MRR 0.691 vs 0.761).",
        "BAAI/bge-reranker-base: larger local ONNX cross-encoder (slower on CPU).",
        "On failure, softly falls back to un-reranked top-K and emits status='fallback'.",
      ],
      configSummary: {
        "Active Value": rerankerEnabled
          ? `${cfg.reranker}${rerankerIsJina ? " (experimental)" : " (configured)"}`
          : "none (default · disabled)",
        "Supported Models": "none | jina-reranker-v1-tiny-en | bge-reranker-base",
        "Candidate Pool": rerankerEnabled ? `${poolDepth} → top-${cfg.topK}` : "Bypassed",
        "Optionality": "Optional",
        "Rerank Latency": "Bundled in retrieve (N/A individually)",
        "Backend Step": "rerank",
      },
      position2d: { x: 386, y: 44, w: 132, h: 58 },
      position3d: [4.2, 0.3, 1.8],
      matchSteps: ["rerank"],
      mappedNodeId: "rr",
      metadata: {
        isModularNode: true,
        moduleGroup: "reranking",
        optional: true,
        configurable: true,
        enabled: rerankerEnabled,
        experimental: rerankerIsJina,
        configStatus: rerankerIsJina
          ? "experimental"
          : rerankerEnabled
          ? "configured"
          : "disabled",
        statusNotes: rerankerIsJina
          ? [
              "Exp 03 benchmark regression: R@4 0.648 vs 0.680, MRR 0.691 vs 0.761 compared to hybrid without reranking.",
            ]
          : !rerankerEnabled
          ? ["Schema accepts arbitrary string IDs without a Pydantic Literal validator."]
          : undefined,
      },
    },

    // Bay F — Context & Generation (z = 1.8)
    {
      id: "context_builder",
      label: "Context Builder",
      sublabel: formatContextLabel(cfg.contextBuilder),
      category: "processing",
      lane: "query",
      role: "Context Assembly & Post-Processing (Mandatory)",
      description:
        cfg.contextBuilder === "compressed"
          ? "Extractive sentence compression (0 LLM cost, char budget 650/doc, 2600 total) preserving reading order and never dropping documents."
          : cfg.contextBuilder === "neighbor_window"
          ? "Expands retrieved chunks with adjacent ±1 neighbor chunks from Qdrant (window=1 hardcoded)."
          : "Passes ranked chunks straight into basic_rag.format_documents ([i] (doc_id › section)).",
      responsibilities: [
        "standard (default): unchanged ranked passages.",
        "compressed: extractive sentence selection (max 650 chars/doc, 2600 total, 0 LLM cost).",
        "neighbor_window: ±1 adjacent chunk lookup by deterministic point_id (hardcoded window=1).",
        "Emits TraceEvent(step='context_builder') — distinct from Advanced RAG's step='context'.",
      ],
      configSummary: {
        "Active Mode":
          cfg.contextBuilder === DEFAULT_MODULAR_PLAN_CONFIG.contextBuilder
            ? "standard (default)"
            : `${cfg.contextBuilder} (configured)`,
        "Supported Modes": "standard | compressed | neighbor_window",
        "Budget / Window":
          cfg.contextBuilder === "compressed"
            ? "650/doc, 2600 total chars (fixed)"
            : cfg.contextBuilder === "neighbor_window"
            ? "window=±1 (hardcoded)"
            : "Unmodified top-K",
        "Token Estimate": "Approx. len(text) // 4 (not exact)",
        "Optionality": "Mandatory",
        "Stage Latency": "Bundled in retrieve (N/A individually)",
      },
      position2d: { x: 550, y: 44, w: 142, h: 58 },
      position3d: [7.6, 0.28, 1.8],
      matchSteps: ["context_builder"],
      mappedNodeId: "ctx",
      metadata: {
        isModularNode: true,
        moduleGroup: "context_generation",
        optional: false,
        configurable: true,
        enabled: true,
        configStatus:
          cfg.contextBuilder === DEFAULT_MODULAR_PLAN_CONFIG.contextBuilder
            ? "default"
            : "configured",
        statusNotes:
          cfg.contextBuilder === "neighbor_window"
            ? [
                "On NeighborWindow error, backend warns and falls back to standard docs while trace status remains 'completed'.",
              ]
            : undefined,
      },
    },
    {
      id: "llm",
      label: "LLM Generator",
      sublabel: cfg.model ? cfg.model.split("/").pop() || cfg.model : "selected provider",
      category: "ai",
      lane: "query",
      role: "Grounded Answer Generation (Mandatory)",
      description:
        "Runs a single-pass grounded generation call using fixed basic_rag.PROMPT and the selected provider/model registry.",
      responsibilities: [
        "Reuses archagenticrag.providers.PROVIDERS with opt-in fallback pool.",
        "Always uses fixed basic_rag.PROMPT (prompt template selector is not implemented).",
        "Emits TraceEvent(step='generate', node='generator') with measured latency_ms.",
      ],
      configSummary: {
        "Provider": cfg.provider ? `${cfg.provider} (configured)` : "auto (default)",
        "Model": cfg.model ? `${cfg.model} (configured)` : "provider default",
        "Prompt Template": "basic_rag.PROMPT (fixed)",
        "Fallback": "Opt-in via request config",
        "Optionality": "Mandatory",
        "Backend Step": "generate",
      },
      position2d: { x: 724, y: 44, w: 136, h: 58 },
      position3d: [11.0, 0.38, 1.8],
      matchSteps: ["generate"],
      mappedNodeId: "gen",
      metadata: {
        isModularNode: true,
        moduleGroup: "context_generation",
        optional: false,
        configurable: true,
        enabled: true,
        configStatus: cfg.model || cfg.provider ? "configured" : "default",
      },
    },
    {
      id: "answer",
      label: "Generated Answer",
      sublabel: "answer + cites",
      category: "output",
      lane: "query",
      role: "Final Response & Deterministic Excerpts",
      description:
        "Delivers the generated answer alongside numbered 220-character passage excerpts and optional ir-measures retrieval metrics.",
      responsibilities: [
        "build_citations generates deterministic 220-char passage excerpts (not inline grounding verifier).",
        "ir-measures scoring runs only when corpus_mode/embedding_model/qrels/query match exactly.",
        "No answer quality (Ragas) metrics are computed in the Playground.",
      ],
      configSummary: {
        "Citations": "220-char excerpts (deterministic)",
        "IR Metrics": "Conditional (bge-small + exact qrels)",
        "Ragas Quality": "Unavailable in Playground (N/A)",
        "Optionality": "Output",
        "Configurability": "Fixed",
      },
      position2d: { x: 724, y: 44, w: 136, h: 58 },
      position3d: [14.0, 0.25, 1.8],
      matchSteps: ["generate"],
      mappedNodeId: "gen",
      metadata: {
        isModularNode: true,
        moduleGroup: "context_generation",
        optional: false,
        configurable: false,
        enabled: true,
        configStatus: "fixed",
      },
    },
  ];
}

/**
 * Builds the 15-edge config-reactive Modular RAG 3D topology.
 * Active edges are solid and animated; inactive swappable slots and disabled optional
 * edges are marked `active: false` and `dashed: true` with no animated packets.
 */
export function buildModularRag3dEdges(
  rawConfig?: ModularPlanConfig
): ArchitectureEdge[] {
  const cfg = normalizeModularConfig(rawConfig);
  const activeRetId = getActiveModularRetrieverNodeId(cfg);
  const transformEnabled = cfg.queryTransform !== "none";
  const rerankerEnabled = cfg.reranker !== "none";
  const poolDepth = Math.max(cfg.candidateK, cfg.topK + 1);

  const isDense = cfg.retriever === "dense";
  const isMmr = cfg.retriever === "mmr";
  const isHybrid = cfg.retriever === "hybrid_rrf";

  return [
    // Bay A -> Bay B
    {
      id: "corpus_loader->document_chunker",
      source: "corpus_loader",
      target: "document_chunker",
      directional: true,
      kind: "primary",
      lane: "indexing",
      semanticRole: "ingest",
      label: "Raw Docs",
      packetLabel: cfg.corpusMode,
      active: true,
      metadata: { isModularEdge: true },
    },
    {
      id: "document_chunker->embedding_model",
      source: "document_chunker",
      target: "embedding_model",
      directional: true,
      kind: "primary",
      lane: "indexing",
      semanticRole: "embed-index",
      label: "Chunks",
      packetLabel: `${cfg.chunkMaxTokens} tok`,
      active: true,
      metadata: { isModularEdge: true },
    },
    {
      id: "embedding_model->vector_store",
      source: "embedding_model",
      target: "vector_store",
      directional: true,
      kind: "primary",
      lane: "shared",
      semanticRole: "store",
      label: "384d Vecs",
      packetLabel: "index",
      active: true,
      metadata: { isModularEdge: true },
    },

    // Bay C: Query -> Transform
    {
      id: "user_query->query_transform",
      source: "user_query",
      target: "query_transform",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "query-input",
      dashed: !transformEnabled,
      label: transformEnabled ? "Query Text" : "Raw Query",
      packetLabel: transformEnabled ? "input" : "pass-through",
      active: true,
      metadata: {
        isModularEdge: true,
        isPassthrough: !transformEnabled,
      },
    },

    // Bay C -> Bay D (3 swappable retriever slots — only 1 active)
    {
      id: "query_transform->dense_retriever",
      source: "query_transform",
      target: "dense_retriever",
      directional: true,
      kind: "primary",
      lane: "semantic",
      semanticRole: "search",
      dashed: !isDense,
      active: isDense,
      label: isDense ? (transformEnabled ? cfg.queryTransform : "Query") : "dense (off)",
      packetLabel: isDense ? "cosine" : "inactive",
      metadata: { isModularEdge: true, isRetrieverRoute: true },
    },
    {
      id: "query_transform->mmr_retriever",
      source: "query_transform",
      target: "mmr_retriever",
      directional: true,
      kind: "primary",
      lane: "semantic",
      semanticRole: "search",
      dashed: !isMmr,
      active: isMmr,
      label: isMmr ? (transformEnabled ? cfg.queryTransform : "Query") : "mmr (off)",
      packetLabel: isMmr ? "diverse" : "inactive",
      metadata: { isModularEdge: true, isRetrieverRoute: true },
    },
    {
      id: "query_transform->hybrid_retriever",
      source: "query_transform",
      target: "hybrid_retriever",
      directional: true,
      kind: "primary",
      lane: "shared",
      semanticRole: "semantic-search",
      dashed: !isHybrid,
      active: isHybrid,
      label: isHybrid ? (transformEnabled ? cfg.queryTransform : "Query") : "hybrid (off)",
      packetLabel: isHybrid ? "dense+bm25" : "inactive",
      metadata: { isModularEdge: true, isRetrieverRoute: true },
    },

    // Bay B -> Active Retriever in Bay D (single clean cross-bay link)
    {
      id: "vector_store->retriever",
      source: "vector_store",
      target: activeRetId,
      directional: true,
      kind: "primary",
      lane: "shared",
      semanticRole: "search",
      active: true,
      label: "Qdrant Index",
      packetLabel: isHybrid ? "dense+bm25" : "vectors",
      metadata: { isModularEdge: true, isIndexLink: true },
    },

    // Bay D -> Bay E (reranker input — only active retriever flows when reranker enabled)
    {
      id: "dense_retriever->reranker",
      source: "dense_retriever",
      target: "reranker",
      directional: true,
      kind: "primary",
      lane: "optional",
      semanticRole: "rerank",
      dashed: !(isDense && rerankerEnabled),
      active: isDense && rerankerEnabled,
      label: isDense && rerankerEnabled ? `Pool (K=${poolDepth})` : "off",
      packetLabel: isDense && rerankerEnabled ? `${poolDepth} cands` : "inactive",
      metadata: { isModularEdge: true, isRetrieverRoute: true },
    },
    {
      id: "mmr_retriever->reranker",
      source: "mmr_retriever",
      target: "reranker",
      directional: true,
      kind: "primary",
      lane: "optional",
      semanticRole: "rerank",
      dashed: !(isMmr && rerankerEnabled),
      active: isMmr && rerankerEnabled,
      label: isMmr && rerankerEnabled ? `Pool (K=${poolDepth})` : "off",
      packetLabel: isMmr && rerankerEnabled ? `${poolDepth} cands` : "inactive",
      metadata: { isModularEdge: true, isRetrieverRoute: true },
    },
    {
      id: "hybrid_retriever->reranker",
      source: "hybrid_retriever",
      target: "reranker",
      directional: true,
      kind: "primary",
      lane: "optional",
      semanticRole: "rerank",
      dashed: !(isHybrid && rerankerEnabled),
      active: isHybrid && rerankerEnabled,
      label: isHybrid && rerankerEnabled ? `Pool (K=${poolDepth})` : "off",
      packetLabel: isHybrid && rerankerEnabled ? `${poolDepth} cands` : "inactive",
      metadata: { isModularEdge: true, isRetrieverRoute: true },
    },

    // Bay D -> Bay F (explicit bypass arc arching over Reranker when reranker === "none")
    {
      id: "retriever_bypass->context_builder",
      source: activeRetId,
      target: "context_builder",
      directional: true,
      kind: "branch",
      lane: "optional",
      semanticRole: "bypass-rerank",
      dashed: true,
      active: !rerankerEnabled,
      label: rerankerEnabled ? "Bypass path" : `Bypass (Top-${cfg.topK})`,
      packetLabel: rerankerEnabled ? "when off" : `top-${cfg.topK}`,
      metadata: {
        isModularEdge: true,
        isBypassActive: !rerankerEnabled,
      },
    },

    // Bay E -> Bay F
    {
      id: "reranker->context_builder",
      source: "reranker",
      target: "context_builder",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "augment",
      dashed: !rerankerEnabled,
      active: rerankerEnabled,
      label: rerankerEnabled ? `Top-${cfg.topK} Ranked` : "Inactive",
      packetLabel: rerankerEnabled ? "reranked" : "bypassed",
      metadata: { isModularEdge: true },
    },

    // Bay F: Context -> LLM -> Answer
    {
      id: "context_builder->llm",
      source: "context_builder",
      target: "llm",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "generate",
      active: true,
      label: "Prompt",
      packetLabel: cfg.contextBuilder,
      metadata: { isModularEdge: true },
    },
    {
      id: "llm->answer",
      source: "llm",
      target: "answer",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "output",
      active: true,
      label: "Response",
      packetLabel: "answer + cites",
      metadata: { isModularEdge: true },
    },
  ];
}

export const MODULAR_RAG_3D_NODES: ArchitectureNode[] =
  buildModularRag3dNodes();

export const MODULAR_RAG_3D_EDGES: ArchitectureEdge[] =
  buildModularRag3dEdges();

/**
 * Deterministic simulated demo steps for Modular RAG 3D.
 * Strictly visual animation — never creates fake TraceEvents or metrics.
 */
export interface ModularDemoStep {
  label: string;
  phase: LaneId;
  activeNodeIds: string[];
  activeEdgeIds: string[];
  summary: string;
}

export function buildModularDemoSteps(
  rawConfig?: ModularPlanConfig
): ModularDemoStep[] {
  const cfg = normalizeModularConfig(rawConfig);
  const activeRetId = getActiveModularRetrieverNodeId(cfg);
  const transformEnabled = cfg.queryTransform !== "none";
  const rerankerEnabled = cfg.reranker !== "none";
  const poolDepth = Math.max(cfg.candidateK, cfg.topK + 1);

  return [
    {
      label: "1. Load & Chunk Corpus",
      phase: "indexing",
      activeNodeIds: ["corpus_loader", "document_chunker"],
      activeEdgeIds: ["corpus_loader->document_chunker"],
      summary: `Simulated: corpus_mode='${cfg.corpusMode}' feeds chunking (${cfg.chunkMaxTokens} max tokens).`,
    },
    {
      label: "2. Embed & Index in Qdrant",
      phase: "shared",
      activeNodeIds: ["embedding_model", "vector_store"],
      activeEdgeIds: [
        "document_chunker->embedding_model",
        "embedding_model->vector_store",
      ],
      summary: `Simulated: ${shortModelName(cfg.embeddingModel)} encodes 384-d vectors into Qdrant.`,
    },
    {
      label: "3. User Query Entry",
      phase: "query",
      activeNodeIds: ["user_query"],
      activeEdgeIds: ["user_query->query_transform"],
      summary: "Simulated: single-turn question enters the online Modular RAG pipeline.",
    },
    {
      label: transformEnabled
        ? `4. Query Transform (${cfg.queryTransform})`
        : "4. Query Transform (OFF)",
      phase: "query",
      activeNodeIds: ["query_transform"],
      activeEdgeIds: [`query_transform->${activeRetId}`],
      summary: transformEnabled
        ? `Simulated: '${cfg.queryTransform}' transforms the query (1 LLM call).`
        : "Simulated: query_transform='none' — raw query passes straight through (0 LLM calls).",
    },
    {
      label: `5. Retrieve (${cfg.retriever})`,
      phase: cfg.retriever === "hybrid_rrf" ? "shared" : "semantic",
      activeNodeIds: [activeRetId, "vector_store"],
      activeEdgeIds: [
        "vector_store->retriever",
        rerankerEnabled
          ? `${activeRetId}->reranker`
          : "retriever_bypass->context_builder",
      ],
      summary: `Simulated: active retriever '${cfg.retriever}' queries Qdrant (other 2 slots remain inactive).`,
    },
    rerankerEnabled
      ? {
          label: "6. Optional Reranker (ON)",
          phase: "optional",
          activeNodeIds: ["reranker"],
          activeEdgeIds: [
            `${activeRetId}->reranker`,
            "reranker->context_builder",
          ],
          summary: `Simulated: ${shortModelName(cfg.reranker)} re-scores ${poolDepth} candidates → top-${cfg.topK}.`,
        }
      : {
          label: "6. Bypass Reranker (OFF)",
          phase: "optional",
          activeNodeIds: [activeRetId, "context_builder"],
          activeEdgeIds: ["retriever_bypass->context_builder"],
          summary: `Simulated: reranker='none' — top-${cfg.topK} chunks bypass reranking to Context Builder.`,
        },
    {
      label: `7. Context Builder (${cfg.contextBuilder})`,
      phase: "query",
      activeNodeIds: ["context_builder"],
      activeEdgeIds: ["context_builder->llm"],
      summary: `Simulated: applies '${cfg.contextBuilder}' mode and formats grounded prompt.`,
    },
    {
      label: "8. LLM & Generated Answer",
      phase: "query",
      activeNodeIds: ["llm", "answer"],
      activeEdgeIds: ["llm->answer"],
      summary: "Simulated: single LLM call produces grounded response with 220-char citation excerpts.",
    },
  ];
}

export const MODULAR_RAG_DEMO_STEPS: ModularDemoStep[] =
  buildModularDemoSteps();

export type ModularCameraPresetKey =
  | "full"
  | "ingestion"
  | "embedding"
  | "query"
  | "retrieval"
  | "reranking"
  | "contextGen";

export const MODULAR_RAG_CAMERA_PRESETS: Record<
  ModularCameraPresetKey,
  CameraPreset
> = {
  full: {
    position: [1.9, 17.5, 22.0],
    target: [1.9, 0.1, 0.0],
  },
  ingestion: {
    position: [-8.5, 6.2, 3.6],
    target: [-8.5, 0.25, -3.8],
  },
  embedding: {
    position: [-1.4, 6.4, 3.8],
    target: [-1.4, 0.3, -3.8],
  },
  query: {
    position: [-8.3, 5.8, 9.6],
    target: [-8.3, 0.25, 1.8],
  },
  retrieval: {
    position: [0.0, 8.6, 11.2],
    target: [0.0, 0.28, 1.8],
  },
  reranking: {
    position: [4.2, 5.8, 9.2],
    target: [4.2, 0.3, 1.8],
  },
  contextGen: {
    position: [10.9, 6.6, 11.4],
    target: [10.9, 0.3, 1.8],
  },
};
