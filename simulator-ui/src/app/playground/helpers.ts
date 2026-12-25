import type {
  StrategyId,
  StrategyMeta,
} from "./types";

export const JINA_RERANKER_ID = "jinaai/jina-reranker-v1-tiny-en";
export const JINA_EXPERIMENTAL_NOTICE =
  "Experimental reranker: in Experiment 03, jina-reranker-v1-tiny-en regressed vs Experiment 02 hybrid retrieval (R@4 0.648 vs 0.680, MRR 0.691 vs 0.761).";

export function isTimeoutError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  );
}

export function upstreamErrorStatus(err: unknown): 504 | 502 {
  return isTimeoutError(err) ? 504 : 502;
}

export function upstreamErrorDetail(
  err: unknown,
  serviceLabel = "Playground API"
): string {
  return isTimeoutError(err)
    ? `${serviceLabel} request timed out.`
    : `${serviceLabel} is unreachable.`;
}

export type ChatQueryResult =
  | { ok: true; query: string; isUseChat: boolean }
  | { ok: false; error: string };

export function extractChatQuery(payload: unknown): ChatQueryResult {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      ok: false,
      error: "Request requires a non-empty query or user message.",
    };
  }

  const record = payload as Record<string, unknown>;
  if (typeof record.query === "string" && record.query.trim().length > 0) {
    return { ok: true, query: record.query.trim(), isUseChat: false };
  }

  if (Array.isArray(record.messages)) {
    for (let i = record.messages.length - 1; i >= 0; i -= 1) {
      const msg = record.messages[i];
      if (
        msg &&
        typeof msg === "object" &&
        (msg as Record<string, unknown>).role === "user"
      ) {
        const content = (msg as Record<string, unknown>).content;
        if (typeof content === "string" && content.trim().length > 0) {
          return { ok: true, query: content.trim(), isUseChat: true };
        }
      }
    }
  }

  return {
    ok: false,
    error: "Request requires a non-empty query or user message.",
  };
}

export function buildUseChatUpstreamPayload(
  payload: Record<string, unknown>,
  query: string
): Record<string, unknown> {
  const modelConfig =
    payload.modelConfig && typeof payload.modelConfig === "object"
      ? (payload.modelConfig as Record<string, unknown>)
      : {};
  const system =
    typeof payload.system === "string" && payload.system.trim().length > 0
      ? payload.system
      : undefined;

  const body: Record<string, unknown> = {
    query,
    strategy: "naive",
  };
  if (system !== undefined) {
    body.document_text = system;
  }
  if (typeof modelConfig.temperature === "number" && Number.isFinite(modelConfig.temperature)) {
    body.temperature = Math.min(2, Math.max(0, modelConfig.temperature));
  }
  if (typeof modelConfig.maxTokens === "number" && Number.isFinite(modelConfig.maxTokens)) {
    body.max_tokens = Math.min(4096, Math.max(1, Math.round(modelConfig.maxTokens)));
  }
  return body;
}

const ALLOWED_DIRECT_CHAT_KEYS = [
  "strategy",
  "chunk_size",
  "chunk_overlap",
  "top_k",
  "document_text",
  "provider",
  "model",
  "temperature",
  "max_tokens",
  "use_qdrant",
  "qdrant_collection",
] as const;

export function buildDirectChatUpstreamPayload(
  payload: Record<string, unknown>,
  query: string
): Record<string, unknown> {
  const body: Record<string, unknown> = { query };
  for (const key of ALLOWED_DIRECT_CHAT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(payload, key) && payload[key] !== undefined) {
      body[key] = payload[key];
    }
  }
  return body;
}

export function formatVercelDataStreamText(answer: string): string {
  return `0:${JSON.stringify(answer)}\n`;
}

export interface ModularCompatibilityInput {
  retriever: string;
  queryTransform: string;
  reranker: string;
  contextBuilder: string;
  candidateK: number;
  topK: number;
  corpusMode?: string;
}

export function getModularCompatibilityWarnings(
  opts: ModularCompatibilityInput
): string[] {
  const warnings: string[] = [];
  if (opts.queryTransform === "hyde" && opts.retriever === "hybrid_rrf") {
    warnings.push(
      "HyDE + Hybrid RRF: the generated hypothetical passage helps dense similarity, but can inject noisy lexical terms into BM25 sparse matching."
    );
  }
  if (
    opts.contextBuilder === "neighbor_window" &&
    opts.corpusMode === "custom"
  ) {
    warnings.push(
      "Neighbor Window + Custom Text: adjacent custom chunks (custom#000, custom#001, ...) are expanded when available; very short single-chunk texts have no neighbors to add."
    );
  }
  if (opts.reranker !== "none" && opts.queryTransform === "decompose") {
    warnings.push(
      "Reranker + Decompose: reranking runs per sub-question before merging; the before/after rerank table is omitted when multiple sub-questions are produced."
    );
  }
  if (opts.reranker !== "none" && opts.candidateK <= opts.topK) {
    warnings.push(
      `Reranker pool (${opts.candidateK}) <= top K (${opts.topK}): backend expands candidate_k automatically to ${opts.topK + 1} so reranking can reorder results.`
    );
  }
  return warnings;
}

export function validateAgentGuardrails(
  maxIterations: number,
  maxLlmCalls: number
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!Number.isFinite(maxIterations) || maxIterations < 1 || maxIterations > 4) {
    errors.push("max_iterations must be between 1 and 4.");
  }
  if (!Number.isFinite(maxLlmCalls) || maxLlmCalls < 4 || maxLlmCalls > 16) {
    errors.push("max_llm_calls must be between 4 and 16.");
  }
  return { valid: errors.length === 0, errors };
}

export function countRetrievalAttempts(
  trace: Array<{ step: string }>
): number {
  return trace.filter((ev) => ev.step === "retrieve").length;
}

export function buildNodeLabelMap(
  nodes: Array<{ id: string; label: string }>
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const node of nodes) {
    map[node.id] = node.label;
  }
  return map;
}

export function getTraversedEdges<T extends { traversed: boolean }>(
  edges: T[]
): T[] {
  return edges.filter((edge) => edge.traversed);
}

export const FALLBACK_STRATEGIES: StrategyMeta[] = [
  {
    id: "naive",
    name: "Naive RAG",
    tagline: "Embed -> Dense Top-K -> Grounded Answer",
    description:
      "Baseline single-shot pipeline that embeds the user question, retrieves the top-K cosine-similar Docling chunks from Qdrant, formats them as context, and asks the LLM once.",
    when_to_use:
      "Simple factual lookups on cohesive documents where low latency and a single LLM call matter most.",
    trade_offs: [
      "Single LLM call (lowest cost)",
      "No BM25 lexical matching for exact IDs",
      "No reranking or retry loop",
    ],
    advantages: [
      "Fastest and cheapest end-to-end execution (1 LLM call).",
      "Simple, deterministic, and easy to debug as a controlled baseline.",
      "Zero extra model overhead beyond the embedding model.",
    ],
    limitations: [
      "Misses exact identifiers, acronyms, or rare tokens without BM25.",
      "Sensitive to chunk boundaries and initial top-K ranking quality.",
      "Cannot decompose multi-part queries or recover from weak evidence.",
    ],
    differs_from:
      "Baseline reference point: Advanced adds hybrid retrieval, reranking, and context selection; Agentic adds conditional loops.",
    steps: [
      "Load & Chunk",
      "Dense Vector Search",
      "Format Context",
      "LLM Generate",
    ],
    uses_existing_modules: ["archagenticrag.graphs.basic_rag"],
  },
  {
    id: "advanced",
    name: "Advanced RAG",
    tagline: "Hybrid RRF -> Cross-Encoder Rerank -> Context Selection",
    description:
      "Upgrades retrieval quality before generation by fusing dense vector search and sparse BM25 via client-side Reciprocal Rank Fusion (RRF), drawing a larger candidate pool, optionally cross-encoder reranking, and applying extractive compression or neighbor windows.",
    when_to_use:
      "Technical corpora with exact identifiers (like PEP numbers, APIs, or symbols) where retrieval precision directly limits answers.",
    trade_offs: [
      "Stronger lexical + semantic recall",
      "Still only 1 LLM call",
      "Higher retrieval latency when cross-encoder reranking is enabled",
    ],
    advantages: [
      "Combines semantic meaning (dense) with exact keyword matching (BM25).",
      "Still uses a single LLM call for answer generation.",
      "Context selection trims noise (compressed) or restores surrounding context (neighbor window).",
    ],
    limitations: [
      "Fixed linear pipeline: executes the same steps for trivial and complex queries.",
      "Local tiny cross-encoders can regress ranking on some corpora (Exp 03 vs Exp 02).",
      "Cannot rewrite a poorly phrased query or loop for missing evidence.",
    ],
    differs_from:
      "Extends Naive RAG with hybrid fusion, a wider candidate pool, optional reranking, and smarter context building while staying single-pass.",
    steps: [
      "Hybrid Dense+BM25 (RRF)",
      "Candidate Pool",
      "Cross-Encoder Rerank",
      "Context Compression",
      "LLM Generate",
    ],
    uses_existing_modules: [
      "archagenticrag.rag.fusion",
      "archagenticrag.rag.rerank",
    ],
  },
  {
    id: "modular",
    name: "Modular RAG",
    tagline: "Plug-and-Play Pipeline Stages",
    description:
      "Treats RAG as swappable stages so you can independently test dense/MMR/hybrid retrievers, query transforms (none, rewrite, decompose, HyDE), optional rerankers, and context builders while keeping everything else fixed.",
    when_to_use:
      "Controlled ablations and learning how each individual RAG stage affects retrieval ranking, latency, and token usage.",
    trade_offs: [
      "Maximum composability for experiments",
      "Query transforms add extra LLM calls",
      "Some stage combinations interact poorly (e.g., HyDE + BM25)",
    ],
    advantages: [
      "Cleanly isolates one pipeline variable at a time for fair experiments.",
      "Supports query rewriting, sub-question decomposition, and HyDE.",
      "Easy to disable reranking (default: none) when hybrid RRF already wins.",
    ],
    limitations: [
      "Still follows a predefined stage order rather than dynamically branching.",
      "Requires compatibility awareness between stages (e.g., candidate_k > top_k for reranking).",
      "Query transforms increase latency and LLM call count.",
    ],
    differs_from:
      "Generalizes Advanced RAG into interchangeable building blocks, whereas Agentic RAG decides at runtime which strategy to call and when to retry.",
    steps: [
      "Query Transform",
      "Selected Retriever",
      "Optional Reranker",
      "Context Builder",
      "LLM Generate",
    ],
    uses_existing_modules: [
      "archagenticrag.graphs.basic_rag",
      "archagenticrag.graphs.decompose_rag",
    ],
  },
  {
    id: "graph",
    name: "Graph RAG",
    tagline: "Cached Knowledge Graph -> Traversal -> Supporting Chunks",
    description:
      "Extracts entities and typed relationships into a cached NetworkX directed graph, matches query entities as seed nodes, traverses k-hop neighbors, and grounds generation in both explicit triples and their supporting source chunks (with optional hybrid backfill).",
    when_to_use:
      "Entity-centric or cross-document relationship questions where explicit links between specs, files, or concepts matter.",
    trade_offs: [
      "Explicit provenance triples and multi-hop links",
      "One-time cached extraction step (LLM or heuristic)",
      "Graph sparsity can miss passages without hybrid backfill",
    ],
    advantages: [
      "Surfaces explicit entity-to-entity relationships and supporting chunk provenance.",
      "Supports k-hop discovery across documents that share entities.",
      "Cached NetworkX JSON graph avoids repeated extraction costs on follow-up queries.",
    ],
    limitations: [
      "Extraction quality bounds traversal quality (heuristic is cheap but coarser).",
      "Only indexed chunks participate in graph coverage unless hybrid backfill is enabled.",
      "Extra upfront indexing latency and LLM cost for LLM-based extraction.",
    ],
    differs_from:
      "Retrieves via structured entity/relation traversal instead of purely vector or lexical chunk similarity.",
    steps: [
      "Build/Load Cached Graph",
      "Entity Matching",
      "K-Hop Traversal",
      "Gather Supporting Chunks",
      "LLM Generate",
    ],
    uses_existing_modules: [
      "networkx.DiGraph",
      "archagenticrag.rag.ingestion",
    ],
  },
  {
    id: "agentic",
    name: "Agentic RAG",
    tagline: "LangGraph Analyze -> Select -> Retrieve -> Grade -> Rewrite Loop",
    description:
      "A bounded LangGraph state machine that analyzes whether retrieval is needed, chooses a retrieval strategy, grades evidence sufficiency, rewrites weak queries within strict iteration and LLM-call guardrails, and generates a grounded answer.",
    when_to_use:
      "Ambiguous, complex, or multi-part questions that benefit from adaptive strategy selection and self-correcting retries.",
    trade_offs: [
      "Transparent step-by-step decision trace",
      "Self-corrects weak retrieval results",
      "Higher latency and bounded extra LLM calls",
    ],
    advantages: [
      "Skips retrieval when unnecessary via the direct-answer path.",
      "Chooses among dense, MMR, and hybrid strategies per query.",
      "Grades evidence and rewrites queries inside hard iteration and quota bounds.",
    ],
    limitations: [
      "Highest latency and token usage due to routing, grading, and potential retries.",
      "More moving parts to trace and evaluate than single-pass pipelines.",
      "Self-grading LLM judgments can be imperfect on subtle technical gaps.",
    ],
    differs_from:
      "Traditional RAG pipelines run a fixed sequence once; Agentic RAG uses stateful control flow, branching, grading, and bounded retry loops.",
    steps: [
      "Analyze Question",
      "Select Strategy",
      "Retrieve",
      "Grade Evidence",
      "Rewrite & Retry",
      "Generate Answer",
    ],
    uses_existing_modules: [
      "langgraph.graph.StateGraph",
      "archagenticrag.graphs.basic_rag",
    ],
  },
];

export function mergeStrategyWithFallback(
  meta: StrategyMeta
): Required<
  Pick<StrategyMeta, "advantages" | "limitations" | "differs_from">
> &
  StrategyMeta {
  const fallback =
    FALLBACK_STRATEGIES.find((s) => s.id === meta.id) ?? FALLBACK_STRATEGIES[0];
  return {
    ...fallback,
    ...meta,
    advantages:
      meta.advantages && meta.advantages.length > 0
        ? meta.advantages
        : fallback.advantages || [],
    limitations:
      meta.limitations && meta.limitations.length > 0
        ? meta.limitations
        : fallback.limitations || [],
    differs_from:
      meta.differs_from && meta.differs_from.trim().length > 0
        ? meta.differs_from
        : fallback.differs_from || "",
  };
}

export interface EducationComparisonPair {
  id: string;
  title: string;
  leftLabel: string;
  leftPoints: string[];
  rightLabel: string;
  rightPoints: string[];
  takeaway: string;
}

export const EDUCATION_COMPARISON_PAIRS: EducationComparisonPair[] = [
  {
    id: "naive-vs-advanced",
    title: "Naive vs Advanced RAG",
    leftLabel: "Naive RAG",
    leftPoints: [
      "Dense cosine similarity only",
      "Direct top-K straight into the prompt",
      "Fastest baseline (1 LLM call)",
      "Weaker on exact IDs like PEP numbers or symbols",
    ],
    rightLabel: "Advanced RAG",
    rightPoints: [
      "Dense + BM25 fused via client RRF",
      "Wider candidate pool with optional cross-encoder rerank",
      "Extractive compression or ±1 neighbor window",
      "Higher retrieval precision while keeping 1 LLM call",
    ],
    takeaway:
      "Upgrade from Naive to Advanced when exact terminology or ranking order hurts recall — before adding agent loops.",
  },
  {
    id: "advanced-vs-modular",
    title: "Advanced vs Modular RAG",
    leftLabel: "Advanced RAG",
    leftPoints: [
      "Opinionated hybrid -> rerank -> compress recipe",
      "Tuned knobs (candidate K, dense weight, context mode)",
      "Always uses the same retrieval family (hybrid RRF)",
    ],
    rightLabel: "Modular RAG",
    rightPoints: [
      "Swappable retriever (dense, MMR, hybrid RRF)",
      "Optional query transform (rewrite, decompose, HyDE)",
      "Plug-in reranker (default: none) and context builder",
    ],
    takeaway:
      "Use Modular RAG to isolate and ablate individual pipeline stages one variable at a time.",
  },
  {
    id: "modular-vs-agentic",
    title: "Modular vs Agentic RAG",
    leftLabel: "Modular RAG",
    leftPoints: [
      "Static DAG chosen before the query runs",
      "Every query executes the configured stages once",
      "Predictable latency and call count",
    ],
    rightLabel: "Agentic RAG",
    rightPoints: [
      "Runtime decisions via LangGraph state machine",
      "Can answer directly, switch retrieval strategy, or rewrite",
      "Grades evidence and retries inside strict loop guardrails",
    ],
    takeaway:
      "Modular chooses the recipe at design time; Agentic adapts the path at runtime based on the query and retrieved evidence.",
  },
  {
    id: "vector-vs-graph",
    title: "Vector Retrieval vs Graph Retrieval",
    leftLabel: "Vector Retrieval",
    leftPoints: [
      "Matches text similarity in embedding space",
      "Great for paraphrased questions and single-chunk facts",
      "Implicit relationships only (co-occurrence in top-K)",
    ],
    rightLabel: "Graph Retrieval",
    rightPoints: [
      "Matches extracted entities and traverses k-hop edges",
      "Surfaces explicit typed relationships with chunk provenance",
      "Requires graph indexing/caching; benefits from hybrid backfill",
    ],
    takeaway:
      "Vector retrieval finds semantically similar passages; Graph retrieval follows explicit links between named entities across documents.",
  },
  {
    id: "traditional-vs-agentic",
    title: "Traditional RAG vs Agentic RAG",
    leftLabel: "Traditional RAG (Naive / Advanced / Modular)",
    leftPoints: [
      "Linear one-pass pipeline: retrieve -> generate",
      "No self-check on whether evidence actually answers the query",
      "Lower latency and token cost",
    ],
    rightLabel: "Agentic RAG",
    rightPoints: [
      "Iterative loop: analyze -> select -> retrieve -> grade -> rewrite",
      "Explicit decision trace and loop safeguards",
      "Higher cost/latency traded for resilience on hard queries",
    ],
    takeaway:
      "Traditional RAG wins on cost and simplicity for clear questions; Agentic RAG earns its overhead when queries are ambiguous or require recovery.",
  },
];

export interface EducationMatrixRow {
  id: StrategyId;
  name: string;
  retrieval: string;
  queryTransform: string;
  reranking: string;
  graphOrState: string;
  llmCalls: string;
  latencyProfile: string;
  bestFor: string;
}

export const EDUCATION_MATRIX_ROWS: EducationMatrixRow[] = [
  {
    id: "naive",
    name: "Naive RAG",
    retrieval: "Dense cosine (Qdrant)",
    queryTransform: "None",
    reranking: "None",
    graphOrState: "Stateless linear",
    llmCalls: "1",
    latencyProfile: "Low",
    bestFor: "Fast baselines & simple lookups",
  },
  {
    id: "advanced",
    name: "Advanced RAG",
    retrieval: "Hybrid Dense + BM25 (RRF)",
    queryTransform: "None",
    reranking: "Optional cross-encoder (experimental)",
    graphOrState: "Stateless linear",
    llmCalls: "1",
    latencyProfile: "Low-Medium",
    bestFor: "Exact IDs & high-precision technical docs",
  },
  {
    id: "modular",
    name: "Modular RAG",
    retrieval: "Dense / MMR / Hybrid RRF",
    queryTransform: "None / Rewrite / Decompose / HyDE",
    reranking: "None (default) or ONNX",
    graphOrState: "Configurable static DAG",
    llmCalls: "1-2+",
    latencyProfile: "Medium (config-dependent)",
    bestFor: "Single-variable stage ablations",
  },
  {
    id: "graph",
    name: "Graph RAG",
    retrieval: "KG k-hop + optional hybrid backfill",
    queryTransform: "Entity seed extraction",
    reranking: "Graph traversal priority",
    graphOrState: "Cached NetworkX DiGraph",
    llmCalls: "1 (+ one-time LLM index)",
    latencyProfile: "Medium (fast on cache hit)",
    bestFor: "Cross-document entity & relation queries",
  },
  {
    id: "agentic",
    name: "Agentic RAG",
    retrieval: "Adaptive (Dense / MMR / Hybrid)",
    queryTransform: "Conditional rewrite on retry",
    reranking: "None (LLM evidence grading)",
    graphOrState: "Bounded LangGraph StateGraph",
    llmCalls: "Bounded (4-16 max)",
    latencyProfile: "High (iterative)",
    bestFor: "Complex, ambiguous, or multi-part queries",
  },
];
