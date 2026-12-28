"""Pydantic schemas for the RAG Playground API and strategy runners."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

StrategyId = Literal["naive", "advanced", "modular", "graph", "agentic"]
CorpusMode = Literal["demo_peps", "all_peps", "custom", "qdrant"]
RetrieverKind = Literal["dense", "mmr", "hybrid_rrf"]
QueryTransformKind = Literal["none", "rewrite", "decompose", "hyde"]
ContextBuilderKind = Literal["standard", "neighbor_window", "compressed"]
GraphExtractorKind = Literal["llm", "heuristic"]
TraceStatus = Literal["completed", "skipped", "retried", "fallback", "error"]


class _PlaygroundModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AdvancedConfig(_PlaygroundModel):
    candidate_k: int = Field(default=12, ge=2, le=50)
    dense_weight: float = Field(default=0.5, gt=0.0, lt=1.0)
    use_reranker: bool = True
    reranker_model: str = "jinaai/jina-reranker-v1-tiny-en"
    context_mode: ContextBuilderKind = "compressed"


class ModularConfig(_PlaygroundModel):
    retriever: RetrieverKind = "hybrid_rrf"
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    query_transform: QueryTransformKind = "none"
    reranker: str = "none"  # "none" or a supported reranker model id
    context_builder: ContextBuilderKind = "standard"
    candidate_k: int = Field(default=12, ge=2, le=50)
    dense_weight: float = Field(default=0.5, gt=0.0, lt=1.0)


class GraphConfig(_PlaygroundModel):
    max_chunks: int = Field(default=8, ge=1, le=24)
    hops: int = Field(default=1, ge=1, le=3)
    max_nodes: int = Field(default=18, ge=3, le=60)
    extractor: GraphExtractorKind = "llm"
    force_rebuild: bool = False
    hybrid_backfill: bool = True


class AgenticConfig(_PlaygroundModel):
    max_iterations: int = Field(default=2, ge=1, le=4)
    max_llm_calls: int = Field(default=8, ge=4, le=16)
    timeout_s: float = Field(default=60.0, gt=1.0, le=180.0)


class PlaygroundRequest(_PlaygroundModel):
    query: str = Field(min_length=1, max_length=2000)
    strategy: StrategyId = "naive"
    corpus_mode: CorpusMode = "demo_peps"
    corpus_doc_ids: list[str] | None = Field(default=None, max_length=50)
    document_text: str | None = Field(default=None, max_length=100_000)
    qdrant_collection: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]+$")
    chunk_max_tokens: int = Field(default=480, ge=64, le=1024)
    top_k: int = Field(default=4, ge=1, le=12)
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    provider: str | None = None
    model: str | None = None
    enable_fallback: bool = False
    fallback_providers: list[dict[str, str]] = Field(default_factory=list, max_length=4)
    temperature: float = Field(default=0.0, ge=0.0, le=1.5)
    max_tokens: int = Field(default=512, ge=32, le=2048)
    timeout_s: float = Field(default=45.0, gt=1.0, le=180.0)
    advanced: AdvancedConfig = Field(default_factory=AdvancedConfig)
    modular: ModularConfig = Field(default_factory=ModularConfig)
    graph: GraphConfig = Field(default_factory=GraphConfig)
    agentic: AgenticConfig = Field(default_factory=AgenticConfig)

    @model_validator(mode="after")
    def _validate_custom_text(self) -> PlaygroundRequest:
        if self.corpus_mode == "custom" and not (self.document_text and self.document_text.strip()):
            raise ValueError("corpus_mode='custom' requires non-empty document_text")
        return self


class CompareRequest(_PlaygroundModel):
    query: str = Field(min_length=1, max_length=2000)
    strategies: list[StrategyId] = Field(
        default_factory=lambda: ["naive", "advanced", "modular", "graph", "agentic"],
        min_length=1,
        max_length=5,
    )
    corpus_mode: CorpusMode = "demo_peps"
    corpus_doc_ids: list[str] | None = Field(default=None, max_length=50)
    document_text: str | None = Field(default=None, max_length=100_000)
    qdrant_collection: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]+$")
    chunk_max_tokens: int = Field(default=480, ge=64, le=1024)
    top_k: int = Field(default=4, ge=1, le=12)
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    provider: str | None = None
    model: str | None = None
    enable_fallback: bool = False
    fallback_providers: list[dict[str, str]] = Field(default_factory=list, max_length=4)
    temperature: float = Field(default=0.0, ge=0.0, le=1.5)
    max_tokens: int = Field(default=512, ge=32, le=2048)
    timeout_s: float = Field(default=45.0, gt=1.0, le=180.0)
    advanced: AdvancedConfig = Field(default_factory=AdvancedConfig)
    modular: ModularConfig = Field(default_factory=ModularConfig)
    graph: GraphConfig = Field(default_factory=GraphConfig)
    agentic: AgenticConfig = Field(default_factory=AgenticConfig)

    @model_validator(mode="after")
    def _validate_custom_text(self) -> CompareRequest:
        if self.corpus_mode == "custom" and not (self.document_text and self.document_text.strip()):
            raise ValueError("corpus_mode='custom' requires non-empty document_text")
        return self


class GraphIndexRequest(_PlaygroundModel):
    corpus_mode: CorpusMode = "demo_peps"
    corpus_doc_ids: list[str] | None = Field(default=None, max_length=50)
    document_text: str | None = Field(default=None, max_length=100_000)
    chunk_max_tokens: int = Field(default=480, ge=64, le=1024)
    max_chunks: int = Field(default=8, ge=1, le=24)
    extractor: GraphExtractorKind = "llm"
    force_rebuild: bool = False
    provider: str | None = None
    model: str | None = None
    max_tokens: int = Field(default=768, ge=128, le=2048)
    timeout_s: float = Field(default=45.0, gt=1.0, le=180.0)

    @model_validator(mode="after")
    def _validate_custom_text(self) -> GraphIndexRequest:
        if self.corpus_mode == "custom" and not (self.document_text and self.document_text.strip()):
            raise ValueError("corpus_mode='custom' requires non-empty document_text")
        if self.corpus_mode == "qdrant":
            raise ValueError("corpus_mode='qdrant' is not supported for graph indexing; choose demo_peps, all_peps, or custom")
        return self


class ChunkResult(BaseModel):
    rank: int
    chunk_id: str
    doc_id: str
    section: str | None = None
    title: str | None = None
    source: str | None = None
    text: str
    score: float | None = None
    score_key: str | None = None
    method: str | None = None
    is_neighbor: bool = False
    neighbor_of: str | None = None
    compressed: bool = False
    original_chars: int = 0
    final_chars: int = 0


class CitationItem(BaseModel):
    index: int
    chunk_id: str
    doc_id: str
    section: str | None = None
    title: str | None = None
    excerpt: str


class RankChange(BaseModel):
    chunk_id: str
    doc_id: str
    section: str | None = None
    text_preview: str
    candidate_rank: int | None = None
    final_rank: int | None = None
    rank_delta: int | None = None  # positive = promoted, negative = demoted
    candidate_score: float | None = None
    final_score: float | None = None
    status: Literal["promoted", "demoted", "unchanged", "dropped", "new"]
    why_selected: str = ""


class BeforeAfterRanking(BaseModel):
    candidate_method: str
    final_method: str
    candidates: list[ChunkResult]
    reranked: list[ChunkResult]
    comparisons: list[RankChange]


class GraphNode(BaseModel):
    id: str
    label: str
    type: str = "CONCEPT"
    description: str = ""
    chunk_ids: list[str] = Field(default_factory=list)
    matched: bool = False
    traversed: bool = False
    degree: int = 0


class GraphEdge(BaseModel):
    source: str
    target: str
    relation: str
    weight: float = 1.0
    evidence: str = ""
    chunk_ids: list[str] = Field(default_factory=list)
    traversed: bool = False


class GraphPayload(BaseModel):
    cache_key: str
    cache_hit: bool
    extractor: GraphExtractorKind
    model_used: str | None = None
    chunks_indexed: int
    total_nodes: int
    total_edges: int
    matched_node_ids: list[str] = Field(default_factory=list)
    traversed_node_ids: list[str] = Field(default_factory=list)
    nodes: list[GraphNode] = Field(default_factory=list)
    edges: list[GraphEdge] = Field(default_factory=list)
    query_entities: list[str] = Field(default_factory=list)


class TraceEvent(BaseModel):
    step: str
    node: str
    iteration: int = 0
    status: TraceStatus = "completed"
    decision: str | None = None
    detail: str
    latency_ms: float = 0.0
    metadata: dict[str, Any] = Field(default_factory=dict)


class RetrievalMetrics(BaseModel):
    """Strict retrieval-only ranking metrics via ir-measures (never answer quality)."""

    available: bool = False
    reason: str | None = None
    golden_item_id: str | None = None
    qrels_source: str | None = None
    recall_at_k: float | None = None
    mrr: float | None = None
    ndcg_at_k: float | None = None
    k: int = 4
    doc_recall_at_k: float | None = None
    doc_mrr: float | None = None
    doc_ndcg_at_k: float | None = None
    relevant_docs_total: int | None = None
    relevant_chunks_total: int | None = None


class UsageSummary(BaseModel):
    llm_calls: int = 0
    input_tokens: int | None = None
    output_tokens: int | None = None
    total_tokens: int | None = None
    estimated_cost_usd: float | None = None
    cost_note: str = "Unavailable (no published price entry in eval/pricing.yaml or provider did not report usage)"
    by_model: dict[str, dict[str, int]] = Field(default_factory=dict)
    provider_calls: list[dict[str, Any]] = Field(default_factory=list)


class PlaygroundResponse(BaseModel):
    strategy: StrategyId
    strategy_name: str
    query: str
    effective_queries: list[str] = Field(default_factory=list)
    answer: str
    prompt_preview: str = ""
    citations: list[CitationItem] = Field(default_factory=list)
    retrieved_chunks: list[ChunkResult] = Field(default_factory=list)
    context_chars: int = 0
    context_tokens_approx: int = 0
    corpus_label: str = ""
    corpus_chunk_count: int = 0
    embedding_model: str = ""
    retriever_mode: str = ""
    provider_used: str = ""
    model_used: str = ""
    retrieval_latency_ms: float = 0.0
    total_latency_ms: float = 0.0
    trace: list[TraceEvent] = Field(default_factory=list)
    before_after: BeforeAfterRanking | None = None
    graph: GraphPayload | None = None
    metrics: RetrievalMetrics = Field(default_factory=RetrievalMetrics)
    usage: UsageSummary = Field(default_factory=UsageSummary)
    warnings: list[str] = Field(default_factory=list)
    error: str | None = None
    config_snapshot: dict[str, Any] = Field(default_factory=dict)


class ComparisonRow(BaseModel):
    strategy: StrategyId
    strategy_name: str
    ok: bool
    error: str | None = None
    provider_used: str = ""
    model_used: str = ""
    retriever_mode: str = ""
    chunks_count: int = 0
    context_chars: int = 0
    context_tokens_approx: int = 0
    retrieval_latency_ms: float = 0.0
    total_latency_ms: float = 0.0
    llm_calls: int = 0
    total_tokens: int | None = None
    estimated_cost_usd: float | None = None
    recall_at_k: float | None = None
    mrr: float | None = None
    ndcg_at_k: float | None = None
    doc_recall_at_k: float | None = None
    doc_mrr: float | None = None
    doc_ndcg_at_k: float | None = None
    metrics_available: bool = False


class CompareResponse(BaseModel):
    query: str
    corpus_label: str
    embedding_model: str
    provider_used: str
    model_used: str
    top_k: int
    shared_settings_note: str
    rows: list[ComparisonRow]
    results: list[PlaygroundResponse]


class GraphIndexResponse(BaseModel):
    graph: GraphPayload
    corpus_label: str
    extraction_latency_ms: float
    llm_calls: int = 0
    warnings: list[str] = Field(default_factory=list)


ProviderStatus = Literal["ready", "missing_credentials", "disabled", "cooling_down", "local_only"]


class ProviderInfo(BaseModel):
    id: str
    configured: bool
    missing_env: list[str]
    default_model: str | None = None
    supported_models: list[str] = Field(default_factory=list)
    verified_in_repo: bool = False
    enabled: bool = Field(
        default=True, description="False when the provider is listed in PLAYGROUND_DISABLED_PROVIDERS."
    )
    status: ProviderStatus = Field(
        default="missing_credentials",
        description=(
            "'ready' only means the required credentials are present in the backend environment; it is NOT a "
            "live check, so a ready provider can still be rate limited, out of quota or down. "
            "'cooling_down': recently returned 429/quota or was misconfigured and is being skipped. "
            "'local_only': a local server (Ollama) on a hosted deployment without an explicit base URL."
        ),
    )
    free_tier: bool = Field(default=False, description="The provider offers a free tier or free models.")
    last_error_kind: str | None = Field(
        default=None,
        description="Category of the last failure seen by this process (e.g. 'rate_limit'); never a raw message.",
    )


class FailoverRoute(BaseModel):
    provider: str
    model: str


class FailoverInfo(BaseModel):
    enabled: bool = Field(description="Automatic failover is on when no provider is selected in the request.")
    order: list[str] = Field(description="Provider order used for the automatic chain.")
    active_chain: list[FailoverRoute] = Field(
        description="Enabled providers with credentials, in order, with the model each would use right now."
    )


class StrategyMeta(BaseModel):
    id: StrategyId
    name: str
    tagline: str
    description: str
    when_to_use: str
    trade_offs: list[str]
    advantages: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    differs_from: str = ""
    steps: list[str]
    uses_existing_modules: list[str]


class DemoQuestion(BaseModel):
    id: str
    question: str
    category: str
    expected_behavior: str
    evidence_doc_ids: list[str] = Field(default_factory=list)


class CorpusDocInfo(BaseModel):
    doc_id: str
    filename: str
    title: str
    size_bytes: int
    in_default_demo: bool


class PlaygroundMetaResponse(BaseModel):
    strategies: list[StrategyMeta]
    providers: list[ProviderInfo]
    embedding_models: list[dict[str, Any]]
    reranker_models: list[dict[str, Any]]
    modular_options: dict[str, list[dict[str, str]]]
    demo_questions: list[DemoQuestion]
    corpus_docs: list[CorpusDocInfo]
    qdrant_available: bool
    qdrant_collections: list[str]
    default_qdrant_collection: str
    cached_graphs: list[dict[str, Any]]
    pricing_models_loaded: int
    failover: FailoverInfo = Field(default_factory=lambda: FailoverInfo(enabled=False, order=[], active_chain=[]))
