export type StrategyId = "naive" | "advanced" | "modular" | "graph" | "agentic";
export type CorpusMode = "demo_peps" | "all_peps" | "custom" | "qdrant";
export type RetrieverKind = "dense" | "mmr" | "hybrid_rrf";
export type QueryTransformKind = "none" | "rewrite" | "decompose" | "hyde";
export type ContextBuilderKind = "standard" | "neighbor_window" | "compressed";
export type GraphExtractorKind = "llm" | "heuristic";
export type TraceStatus = "completed" | "skipped" | "retried" | "fallback" | "error";

export interface StrategyMeta {
  id: StrategyId;
  name: string;
  tagline: string;
  description: string;
  when_to_use: string;
  trade_offs: string[];
  advantages?: string[];
  limitations?: string[];
  differs_from?: string;
  steps: string[];
  uses_existing_modules: string[];
}

export type ProviderStatusKind =
  | "ready"
  | "missing_credentials"
  | "disabled"
  | "cooling_down"
  | "local_only";

export interface ProviderInfo {
  id: string;
  configured: boolean;
  missing_env: string[];
  default_model: string | null;
  supported_models: string[];
  verified_in_repo: boolean;
  /** Added with provider failover; absent on older backends. */
  enabled?: boolean;
  status?: ProviderStatusKind;
  free_tier?: boolean;
  last_error_kind?: string | null;
}

export interface DemoQuestion {
  id: string;
  question: string;
  category: string;
  expected_behavior: string;
  evidence_doc_ids: string[];
}

export interface CorpusDocInfo {
  doc_id: string;
  filename: string;
  title: string;
  size_bytes: number;
  in_default_demo: boolean;
}

export interface EmbeddingOption {
  id: string;
  label: string;
  dimension: number;
  local: boolean;
  default: boolean;
}

export interface RerankerOption {
  id: string;
  label: string;
  default: boolean;
}

export interface CachedGraphSummary {
  cache_key: string;
  extractor: string;
  model_used: string | null;
  chunks_indexed: number;
  total_nodes: number;
  total_edges: number;
}

export interface PlaygroundMetaResponse {
  strategies: StrategyMeta[];
  providers: ProviderInfo[];
  embedding_models: EmbeddingOption[];
  reranker_models: RerankerOption[];
  modular_options: Record<string, Array<{ id: string; label: string }>>;
  demo_questions: DemoQuestion[];
  corpus_docs: CorpusDocInfo[];
  qdrant_available: boolean;
  qdrant_collections: string[];
  default_qdrant_collection: string;
  cached_graphs: CachedGraphSummary[];
  pricing_models_loaded: number;
  failover?: {
    enabled: boolean;
    order: string[];
    active_chain: Array<{ provider: string; model: string }>;
  };
}

export interface ChunkResult {
  rank: number;
  chunk_id: string;
  doc_id: string;
  section: string | null;
  title: string | null;
  source: string | null;
  text: string;
  score: number | null;
  score_key: string | null;
  method: string | null;
  is_neighbor: boolean;
  neighbor_of: string | null;
  compressed: boolean;
  original_chars: number;
  final_chars: number;
}

export interface CitationItem {
  index: number;
  chunk_id: string;
  doc_id: string;
  section: string | null;
  title: string | null;
  excerpt: string;
}

export interface RankChange {
  chunk_id: string;
  doc_id: string;
  section: string | null;
  text_preview: string;
  candidate_rank: number | null;
  final_rank: number | null;
  rank_delta: number | null;
  candidate_score: number | null;
  final_score: number | null;
  status: "promoted" | "demoted" | "unchanged" | "dropped" | "new";
  why_selected?: string;
}

export interface BeforeAfterRanking {
  candidate_method: string;
  final_method: string;
  candidates: ChunkResult[];
  reranked: ChunkResult[];
  comparisons: RankChange[];
}

export interface GraphNode {
  id: string;
  label: string;
  type: string;
  description: string;
  chunk_ids: string[];
  matched: boolean;
  traversed: boolean;
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  relation: string;
  weight: number;
  evidence: string;
  chunk_ids: string[];
  traversed: boolean;
}

export interface GraphPayload {
  cache_key: string;
  cache_hit: boolean;
  extractor: GraphExtractorKind;
  model_used: string | null;
  chunks_indexed: number;
  total_nodes: number;
  total_edges: number;
  matched_node_ids: string[];
  traversed_node_ids: string[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  query_entities: string[];
}

export interface TraceEvent {
  step: string;
  node: string;
  iteration: number;
  status: TraceStatus;
  decision: string | null;
  detail: string;
  latency_ms: number;
  metadata: Record<string, unknown>;
}

export interface RetrievalMetrics {
  available: boolean;
  reason: string | null;
  golden_item_id: string | null;
  qrels_source: string | null;
  recall_at_k: number | null;
  mrr: number | null;
  ndcg_at_k: number | null;
  k: number;
  doc_recall_at_k: number | null;
  doc_mrr: number | null;
  doc_ndcg_at_k: number | null;
  relevant_docs_total: number | null;
  relevant_chunks_total: number | null;
}

export interface UsageSummary {
  llm_calls: number;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  estimated_cost_usd: number | null;
  cost_note: string;
  by_model: Record<string, { input_tokens: number; output_tokens: number; total_tokens: number }>;
  provider_calls: Array<Record<string, unknown>>;
}

export interface PlaygroundResponse {
  strategy: StrategyId;
  strategy_name: string;
  query: string;
  effective_queries: string[];
  answer: string;
  prompt_preview: string;
  citations: CitationItem[];
  retrieved_chunks: ChunkResult[];
  context_chars: number;
  context_tokens_approx: number;
  corpus_label: string;
  corpus_chunk_count: number;
  embedding_model: string;
  retriever_mode: string;
  provider_used: string;
  model_used: string;
  retrieval_latency_ms: number;
  total_latency_ms: number;
  trace: TraceEvent[];
  before_after: BeforeAfterRanking | null;
  graph: GraphPayload | null;
  metrics: RetrievalMetrics;
  usage: UsageSummary;
  warnings: string[];
  error: string | null;
  config_snapshot: Record<string, unknown>;
}

export interface ComparisonRow {
  strategy: StrategyId;
  strategy_name: string;
  ok: boolean;
  error: string | null;
  provider_used: string;
  model_used: string;
  retriever_mode: string;
  chunks_count: number;
  context_chars: number;
  context_tokens_approx: number;
  retrieval_latency_ms: number;
  total_latency_ms: number;
  llm_calls: number;
  total_tokens: number | null;
  estimated_cost_usd: number | null;
  recall_at_k: number | null;
  mrr: number | null;
  ndcg_at_k: number | null;
  doc_recall_at_k: number | null;
  doc_mrr?: number | null;
  doc_ndcg_at_k?: number | null;
  metrics_available: boolean;
}

export interface CompareResponse {
  query: string;
  corpus_label: string;
  embedding_model: string;
  provider_used: string;
  model_used: string;
  top_k: number;
  shared_settings_note: string;
  rows: ComparisonRow[];
  results: PlaygroundResponse[];
}
