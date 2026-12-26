import type {
  ArchitectureEdge,
  ArchitectureNode,
  CameraPreset,
  LaneId,
} from "./types";

/**
 * Bidirectional mapping between the 4-node existing Naive 2D SVG layout and the
 * 9-node Phase 3D-02 converging two-lane Naive RAG 3D topology (with ONE shared
 * Embedding Model node). Zero silent drops: every 2D and 3D ID resolves cleanly.
 */
export const NAIVE_2D_TO_3D_NODE_MAP: Record<string, string> = {
  corpus: "documents",
  embed: "embedding_model",
  context: "retriever",
  generate: "llm",
};

export const NAIVE_3D_TO_2D_NODE_MAP: Record<string, string> = {
  documents: "corpus",
  chunking: "corpus",
  embedding_model: "embed",
  vector_db: "embed",
  user_query: "context",
  retriever: "context",
  prompt_context: "context",
  llm: "generate",
  answer: "generate",
};

export const NAIVE_2D_TO_3D_EDGE_MAP: Record<string, string> = {
  "corpus->embed:0": "chunking->embedding_model",
  "embed->context:1": "vector_db->retriever",
  "context->generate:2": "prompt_context->llm",
};

export const NAIVE_3D_TO_2D_EDGE_MAP: Record<string, string> = {
  "documents->chunking": "corpus->embed:0",
  "chunking->embedding_model": "corpus->embed:0",
  "embedding_model->vector_db": "embed->context:1",
  "user_query->embedding_model": "embed->context:1",
  "embedding_model->retriever": "embed->context:1",
  "vector_db->retriever": "embed->context:1",
  "retriever->prompt_context": "context->generate:2",
  "prompt_context->llm": "context->generate:2",
  "llm->answer": "context->generate:2",
};

export const LANE_COLORS: Record<LaneId, string> = {
  indexing: "#6366f1",
  query: "#06b6d4",
  shared: "#a855f7",
  keyword: "#f59e0b",
  semantic: "#38bdf8",
  optional: "#ec4899",
};

export const LANE_LABELS: Record<LaneId, string> = {
  indexing: "Offline Indexing Lane",
  query: "Online Query Lane",
  shared: "Shared Bi-Encoder / Convergence Bridge",
  keyword: "Keyword Retrieval Lane (BM25)",
  semantic: "Semantic Retrieval Lane (Dense Vector)",
  optional: "Optional / Experimental Stage",
};

export const NAIVE_RAG_3D_NODES: ArchitectureNode[] = [
  // Offline Indexing Lane (z = -2.6)
  {
    id: "documents",
    label: "Document Loader",
    sublabel: "PEP corpus / custom",
    category: "source",
    lane: "indexing",
    role: "Corpus Ingestion",
    description:
      "Loads source documents entering the indexing pipeline (demo PEPs, full PEP corpus, custom pasted text, or pre-indexed Qdrant collection).",
    responsibilities: [
      "Loads markdown/PEP files from data/corpus/peps or custom user input.",
      "Preserves doc_id, title, section, and source metadata for downstream citations.",
      "In qdrant mode, skips re-ingestion and reads the existing collection read-only.",
    ],
    configSummary: {
      "Default Demo Subset": "pep-0020, 0484, 0518, 0563, 0604",
      "Corpus Modes": "demo_peps | all_peps | custom | qdrant",
      "Trace Step": "corpus (corpus_loader)",
    },
    position2d: { x: 30, y: 42, w: 145, h: 56 },
    position3d: [-10.0, 0.3, -2.6],
    matchSteps: ["corpus"],
    mappedNodeId: "corpus",
  },
  {
    id: "chunking",
    label: "Document Chunking",
    sublabel: "Docling Hybrid · 480 tok",
    category: "processing",
    lane: "indexing",
    role: "Semantic Splitter",
    description:
      "Splits loaded documents into token-bounded, heading-aware semantic chunks ready for dense embedding.",
    responsibilities: [
      "Uses Docling HybridChunker (PepChunker) with merge_peers enabled for corpus modes.",
      "Tokenizes with BAAI/bge-small-en-v1.5 tokenizer at max_tokens=480 by default.",
      "Falls back to RecursiveCharacterTextSplitter for raw custom text inputs.",
    ],
    configSummary: {
      Chunker: "Docling HybridChunker (PepChunker)",
      "Max Tokens": "480 (configurable)",
      "Merge Peers": "true",
      "Trace Step": "corpus (corpus_loader)",
    },
    position2d: { x: 30, y: 42, w: 145, h: 56 },
    position3d: [-5.8, 0.3, -2.6],
    matchSteps: ["corpus"],
    mappedNodeId: "corpus",
  },
  {
    id: "vector_db",
    label: "Vector Database",
    sublabel: "Qdrant · Cosine Index",
    category: "storage",
    lane: "indexing",
    role: "Persistent / In-Memory Vector Store",
    description:
      "Stores 384-dimensional document chunk vectors and serves cosine similarity lookups for the online retrieval stage.",
    responsibilities: [
      "Persists dense vectors paired with chunk text and document citation metadata.",
      "Serves cosine top-K similarity queries from the online Similarity Search stage.",
      "Runs Qdrant :memory: in playground demo/custom modes or read-only server Qdrant.",
    ],
    configSummary: {
      Engine: "Qdrant (cosine similarity)",
      "Default Collection": "peps_v1_bge_small_docling_480",
      "Playground Mode": ":memory: or read-only external Qdrant",
      "Vector Dim": "384d",
    },
    position2d: { x: 225, y: 42, w: 155, h: 56 },
    position3d: [1.9, 0.25, -2.6],
    matchSteps: ["retrieve"],
    mappedNodeId: "embed",
  },

  // Shared Bi-Encoder Junction (z = 0.0)
  {
    id: "embedding_model",
    label: "Embedding Model",
    sublabel: "bge-small-en-v1.5 · 384d",
    category: "embedding",
    lane: "shared",
    role: "Shared Bi-Encoder (FastEmbed ONNX)",
    description:
      "Single shared dense embedding model serving both offline document indexing and online query encoding so documents and queries live in the exact same 384-d vector space.",
    responsibilities: [
      "Document Embedding (offline lane): encodes chunks into 384-d dense vectors stored in Qdrant.",
      "Query Embedding (online lane): encodes the user question into the exact same 384-d vector space at runtime.",
      "Alignment Guarantee: one shared model ensures cosine similarity compares compatible representations.",
    ],
    configSummary: {
      Model: "BAAI/bge-small-en-v1.5",
      Runtime: "FastEmbed ONNX (local CPU)",
      Dimensions: "384",
      "Dual Role": "Document + Query Embedding",
    },
    position2d: { x: 225, y: 42, w: 155, h: 56 },
    position3d: [-2.0, 0.52, 0.0],
    matchSteps: ["retrieve"],
    mappedNodeId: "embed",
  },

  // Online Query Lane (z = +2.6)
  {
    id: "user_query",
    label: "User Query",
    sublabel: "Question input",
    category: "source",
    lane: "query",
    role: "Online Request Entry",
    description:
      "Receives the user's natural-language question at query time and routes it directly to the shared Embedding Model.",
    responsibilities: [
      "Captures the user question entering the online query lane.",
      "Does NOT re-trigger document loading or chunking.",
      "Flows into the shared Embedding Model for dense query encoding.",
    ],
    configSummary: {
      Lane: "Online Query",
      "Trace Step": "retrieve (basic_rag.retrieve)",
    },
    position2d: { x: 430, y: 42, w: 150, h: 56 },
    position3d: [-6.2, 0.3, 2.6],
    matchSteps: ["retrieve"],
    mappedNodeId: "context",
  },
  {
    id: "retriever",
    label: "Similarity Search",
    sublabel: "Retrieval · Top-K (k=4)",
    category: "retrieval",
    lane: "query",
    role: "Dense Cosine Retriever",
    description:
      "Matches the embedded query vector against indexed chunk vectors in Qdrant and returns the top-K highest-scoring passages.",
    responsibilities: [
      "Accepts the query embedding from the shared Embedding Model.",
      "Queries the Vector Database via dense cosine similarity search.",
      "Returns the top-K ranked chunks and scores for context assembly.",
    ],
    configSummary: {
      "Retriever Mode": "dense(similarity)",
      "Default Top-K": "4",
      Reranker: "none (baseline Naive RAG)",
      "Trace Step": "retrieve (basic_rag.retrieve)",
    },
    position2d: { x: 430, y: 42, w: 150, h: 56 },
    position3d: [1.9, 0.3, 2.6],
    matchSteps: ["retrieve"],
    mappedNodeId: "context",
  },
  {
    id: "prompt_context",
    label: "Context Assembly",
    sublabel: "basic_rag.PROMPT",
    category: "processing",
    lane: "query",
    role: "Prompt & Passage Formatter",
    description:
      "Combines the retrieved top-K chunks with the system prompt and original question into a grounded LLM prompt.",
    responsibilities: [
      "Formats retrieved chunks as numbered citations via format_documents.",
      "Injects formatted passages and question into archagenticrag.graphs.basic_rag.PROMPT.",
      "Tracks approximate context token/character budget.",
    ],
    configSummary: {
      Formatter: "format_documents ([i] doc_id › section)",
      Template: "archagenticrag.graphs.basic_rag.PROMPT",
      "Trace Steps": "retrieve -> generate",
    },
    position2d: { x: 430, y: 42, w: 150, h: 56 },
    position3d: [5.2, 0.3, 2.6],
    matchSteps: ["retrieve", "generate"],
    mappedNodeId: "context",
  },
  {
    id: "llm",
    label: "LLM",
    sublabel: "Single-pass inference",
    category: "ai",
    lane: "query",
    role: "Grounded Answer Generator",
    description:
      "Performs a single inference call over the assembled context and question to synthesize a grounded answer.",
    responsibilities: [
      "Executes PROMPT | llm | StrOutputParser() inside basic_rag.generate.",
      "Single LLM call (no rewrite, decomposition, or agentic retry loop).",
      "Uses the user-selected provider and model (temperature=0 by default).",
    ],
    configSummary: {
      "LLM Calls": "1 (single-pass)",
      "Default Temperature": "0.0",
      "Default Max Tokens": "512",
      "Trace Step": "generate (basic_rag.generate)",
    },
    position2d: { x: 630, y: 42, w: 155, h: 56 },
    position3d: [8.4, 0.48, 2.6],
    matchSteps: ["generate"],
    mappedNodeId: "generate",
  },
  {
    id: "answer",
    label: "Generated Answer",
    sublabel: "Grounded + citations",
    category: "output",
    lane: "query",
    role: "Final Response Output",
    description:
      "Returns the synthesized grounded response paired with source chunk references and citation metadata.",
    responsibilities: [
      "Delivers the grounded answer text returned by basic_rag.generate.",
      "Exposes numbered source citations tied back to retrieved chunks.",
      "Displays real latency, chunk count, token usage, and IR metrics when available.",
    ],
    configSummary: {
      Output: "Answer + CitationItem[]",
      "Trace Step": "generate (basic_rag.generate)",
    },
    position2d: { x: 630, y: 42, w: 155, h: 56 },
    position3d: [11.5, 0.3, 2.6],
    matchSteps: ["generate"],
    mappedNodeId: "generate",
  },
];

export const NAIVE_RAG_3D_EDGES: ArchitectureEdge[] = [
  // Offline Indexing Lane
  {
    id: "documents->chunking",
    source: "documents",
    target: "chunking",
    directional: true,
    kind: "primary",
    lane: "indexing",
    semanticRole: "ingest",
    label: "Source Docs",
    packetLabel: "raw docs",
  },
  {
    id: "chunking->embedding_model",
    source: "chunking",
    target: "embedding_model",
    directional: true,
    kind: "primary",
    lane: "indexing",
    semanticRole: "embed-index",
    label: "Doc Chunks",
    packetLabel: "chunks",
  },
  {
    id: "embedding_model->vector_db",
    source: "embedding_model",
    target: "vector_db",
    directional: true,
    kind: "primary",
    lane: "indexing",
    semanticRole: "store",
    label: "Doc Vectors",
    packetLabel: "384d vecs",
  },

  // Online Query Lane
  {
    id: "user_query->embedding_model",
    source: "user_query",
    target: "embedding_model",
    directional: true,
    kind: "primary",
    lane: "query",
    semanticRole: "query-input",
    label: "Query Text",
    packetLabel: "query",
  },
  {
    id: "embedding_model->retriever",
    source: "embedding_model",
    target: "retriever",
    directional: true,
    kind: "primary",
    lane: "query",
    semanticRole: "embed-query",
    label: "Query Vector",
    packetLabel: "query vec",
  },
  {
    id: "vector_db->retriever",
    source: "vector_db",
    target: "retriever",
    directional: true,
    kind: "primary",
    lane: "shared",
    semanticRole: "search",
    label: "Top-K Search",
    packetLabel: "cosine hits",
  },
  {
    id: "retriever->prompt_context",
    source: "retriever",
    target: "prompt_context",
    directional: true,
    kind: "primary",
    lane: "query",
    semanticRole: "augment",
    label: "Top-K Chunks",
    packetLabel: "passages",
  },
  {
    id: "prompt_context->llm",
    source: "prompt_context",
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
    packetLabel: "answer",
  },
];

/**
 * Deterministic demo playback sequence illustrating how Naive RAG works across
 * the offline indexing lane first, then the online query lane. Used strictly in
 * "demo" mode (never writes fake TraceEvents or fake metrics).
 */
export interface NaiveDemoStep {
  label: string;
  phase: LaneId;
  activeNodeIds: string[];
  activeEdgeIds: string[];
  summary: string;
}

export const NAIVE_RAG_DEMO_STEPS: NaiveDemoStep[] = [
  {
    label: "1. Load Documents",
    phase: "indexing",
    activeNodeIds: ["documents"],
    activeEdgeIds: ["documents->chunking"],
    summary: "Source documents enter the offline indexing lane.",
  },
  {
    label: "2. Chunk Documents",
    phase: "indexing",
    activeNodeIds: ["chunking"],
    activeEdgeIds: ["chunking->embedding_model"],
    summary: "Docling HybridChunker splits documents into semantic chunks.",
  },
  {
    label: "3. Embed Chunks",
    phase: "shared",
    activeNodeIds: ["embedding_model"],
    activeEdgeIds: ["embedding_model->vector_db"],
    summary: "Shared Embedding Model encodes chunks into 384-d dense vectors.",
  },
  {
    label: "4. Index Vectors",
    phase: "indexing",
    activeNodeIds: ["vector_db"],
    activeEdgeIds: [],
    summary: "Qdrant stores document vectors and metadata for cosine search.",
  },
  {
    label: "5. Receive Query",
    phase: "query",
    activeNodeIds: ["user_query"],
    activeEdgeIds: ["user_query->embedding_model"],
    summary: "User question enters the online query lane (no re-chunking).",
  },
  {
    label: "6. Embed Query",
    phase: "shared",
    activeNodeIds: ["embedding_model"],
    activeEdgeIds: ["embedding_model->retriever"],
    summary: "The SAME Embedding Model projects the query into the identical vector space.",
  },
  {
    label: "7. Similarity Search",
    phase: "shared",
    activeNodeIds: ["vector_db", "retriever"],
    activeEdgeIds: ["vector_db->retriever", "retriever->prompt_context"],
    summary: "Retriever queries Qdrant for top-K cosine-similar document chunks.",
  },
  {
    label: "8. Context Assembly",
    phase: "query",
    activeNodeIds: ["prompt_context"],
    activeEdgeIds: ["prompt_context->llm"],
    summary: "Formats numbered passages into basic_rag.PROMPT with the question.",
  },
  {
    label: "9. LLM & Answer",
    phase: "query",
    activeNodeIds: ["llm", "answer"],
    activeEdgeIds: ["llm->answer"],
    summary: "Single LLM call generates the grounded answer with citations.",
  },
];

export const NAIVE_RAG_CAMERA_PRESETS: Record<
  "full" | "indexing" | "query" | "embedding",
  CameraPreset
> = {
  full: {
    position: [0.8, 10.6, 18.2],
    target: [0.8, 0.2, 0.0],
  },
  indexing: {
    position: [-3.9, 6.8, 9.2],
    target: [-3.9, 0.25, -2.0],
  },
  query: {
    position: [3.2, 7.6, 14.8],
    target: [3.2, 0.2, 1.9],
  },
  embedding: {
    position: [-2.0, 4.4, 7.4],
    target: [-2.0, 0.45, 0.0],
  },
};
