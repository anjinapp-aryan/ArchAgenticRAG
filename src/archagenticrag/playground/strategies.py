"""Orchestration of all five RAG architectures inside the RAG Playground.

1. Naive RAG    -> delegates directly to ``archagenticrag.graphs.basic_rag.build_graph``
2. Advanced RAG -> hybrid RRF (``client_rrf``) + ``FastEmbedRerank`` + optional context mode
3. Modular RAG  -> user-selectable retriever, embedding, query transform, reranker, context, generator
4. Graph RAG    -> cached NetworkX entity/relationship graph + traversal + supporting chunks
5. Agentic RAG  -> bounded LangGraph ``StateGraph`` (analyze -> select -> retrieve -> grade -> rewrite -> generate)
"""

from __future__ import annotations

from collections.abc import Callable
import threading
import time
from typing import Any, Literal, TypedDict

from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings
from langchain_core.language_models import BaseChatModel
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field

from archagenticrag.evaluation.retrieval_trace import RetrievalRecorder
from archagenticrag.graphs.basic_rag import (
    PROMPT as GROUNDED_PROMPT,
    build_graph as build_basic_rag_graph,
    format_documents,
    make_retriever,
)
from archagenticrag.graphs.decompose_rag import merge_hits
from archagenticrag.playground.components import (
    build_citations,
    compute_rank_comparison,
    decompose_query_with_llm,
    docs_to_chunk_results,
    extractive_compress,
    hyde_passage_with_llm,
    rewrite_query_with_llm,
)
from archagenticrag.playground.corpus import (
    DEFAULT_DEMO_DOC_IDS,
    SUPPORTED_EMBEDDING_MODELS,
    SUPPORTED_RERANKER_MODELS,
    build_rag_settings,
    get_cached_reranker,
    get_or_build_memory_store,
    get_qdrant_collection,
    load_corpus_documents,
    open_qdrant_readonly,
    score_retrieval_if_available,
)
from archagenticrag.playground.graph_rag import build_or_load_graph, query_graph
from archagenticrag.playground.providers import (
    BudgetAndUsageCallback,
    CallBudgetExceededError,
    build_playground_llm,
    build_usage_summary,
    failover_enabled,
    redact_secrets,
    resolve_selected_provider,
)
from archagenticrag.playground.schemas import (
    BeforeAfterRanking,
    CompareRequest,
    CompareResponse,
    ComparisonRow,
    GraphPayload,
    PlaygroundRequest,
    PlaygroundResponse,
    StrategyId,
    StrategyMeta,
    TraceEvent,
)
from archagenticrag.provider_fallback import cancel_scope, collect_provider_calls

STRATEGY_CATALOG: list[StrategyMeta] = [
    StrategyMeta(
        id="naive",
        name="Naive RAG",
        tagline="Embed → Dense Top-K → Grounded Answer",
        description=(
            "The project's baseline retrieval-augmented generation pipeline. Embeds the question with "
            "FastEmbed, retrieves top-K chunks via Qdrant cosine similarity, formats passages, and generates "
            "a strictly grounded answer."
        ),
        when_to_use="Simple factual lookups over clean, well-chunked documents with low latency and 1 LLM call.",
        trade_offs=[
            "Fastest and cheapest (single LLM call).",
            "Weak on exact keyword/identifier matches (no BM25).",
            "No reranking, query rewriting, or evidence sufficiency checks.",
        ],
        advantages=[
            "Lowest latency and minimal cost (single embedding + single LLM call).",
            "Simple, reproducible control baseline matching Experiment 01.",
            "Predictable execution path with zero hidden retries or query expansion.",
        ],
        limitations=[
            "Misses exact identifiers, symbols, or rare keywords that dense vectors smooth over.",
            "Cannot recover if the initial top-K dense search misses relevant passages.",
            "No post-retrieval reranking, context compression, or sufficiency grading.",
        ],
        differs_from="Baseline control architecture: dense-only single-shot retrieval with no fusion, reranking, graph traversal, or agent loop.",
        steps=["Load & Chunk", "Dense Vector Search", "Format Context", "LLM Generate"],
        uses_existing_modules=[
            "archagenticrag.graphs.basic_rag",
            "archagenticrag.rag.vector_store",
            "archagenticrag.providers",
        ],
    ),
    StrategyMeta(
        id="advanced",
        name="Advanced RAG",
        tagline="Hybrid RRF → Experimental Cross-Encoder Rerank → Context Selection",
        description=(
            "Fuses dense vector search with BM25 lexical search (explicit client RRF), fetches a larger "
            "candidate pool, optionally reranks with a local cross-encoder (FastEmbedRerank), and applies "
            "optional neighbor expansion or extractive compression. Note: jina-reranker-v1-tiny-en is "
            "experimental — in Exp 03 it regressed vs Exp 02 hybrid without reranking (R@4 0.648 vs 0.680, "
            "MRR 0.691 vs 0.761)."
        ),
        when_to_use="Technical corpora with exact identifiers (PEP numbers, APIs, filenames) where hybrid fusion and controlled rerank experiments matter.",
        trade_offs=[
            "Stronger candidate recall on exact terms via hybrid dense + BM25 RRF fusion.",
            "Still only 1 LLM call (local ONNX models run on CPU).",
            "Experimental reranking (jina-reranker-v1-tiny-en) adds latency and regressed in Exp 03 (R@4 0.648 vs 0.680, MRR 0.691 vs 0.761).",
        ],
        advantages=[
            "Combines semantic dense similarity with exact-keyword BM25 via explicit client RRF.",
            "Supports zero-LLM extractive context compression and neighbor window expansion.",
            "Exposes full before/after ranking diffs to inspect whether reranking helped or hurt.",
        ],
        limitations=[
            "jina-reranker-v1-tiny-en is experimental and does not universally improve ranking (Exp 03 regressed vs Exp 02 hybrid: R@4 0.648 vs 0.680, MRR 0.691 vs 0.761).",
            "Higher retrieval latency from sparse BM25 scoring and cross-encoder inference.",
            "Still single-pass: cannot rewrite or decompose queries when initial evidence is missing.",
        ],
        differs_from="Adds hybrid dense+BM25 RRF fusion, an optional experimental cross-encoder reranker, and context builders on top of Naive RAG.",
        steps=["Hybrid Dense+BM25 (RRF)", "Candidate Pool", "Cross-Encoder Rerank", "Context Compression", "LLM Generate"],
        uses_existing_modules=[
            "archagenticrag.graphs.basic_rag.make_retriever",
            "archagenticrag.rag.fusion.client_rrf_retriever",
            "archagenticrag.rag.rerank.FastEmbedRerank",
            "archagenticrag.rag.window.NeighborWindow",
        ],
    ),
    StrategyMeta(
        id="modular",
        name="Modular RAG",
        tagline="Plug-and-Play Pipeline Stages",
        description=(
            "Compose your own pipeline using existing ArchAgenticRAG building blocks: choose the retriever "
            "(dense, MMR, hybrid RRF), embedding model, query transformation (none, rewrite, decompose, HyDE), "
            "optional cross-encoder reranker, and context builder."
        ),
        when_to_use="Experimenting with one stage at a time to see how each component changes retrieved evidence and latency.",
        trade_offs=[
            "Maximum flexibility and learning visibility across components.",
            "Query transforms (rewrite/decompose/HyDE) add extra LLM calls and latency.",
            "Combining incompatible choices (e.g., aggressive transform on simple queries) can dilute recall.",
        ],
        advantages=[
            "Swap individual stages independently for controlled one-variable experimentation.",
            "Reuses existing repo modules (make_retriever, SubQuestions, FastEmbedRerank, NeighborWindow).",
            "Emits compatibility warnings when selected stage combinations interact poorly.",
        ],
        limitations=[
            "Query transforms (rewrite, decompose, HyDE) add extra LLM calls and latency.",
            "Some combinations conflict (e.g., HyDE prose can dilute BM25 in hybrid RRF).",
            "Static linear flow: does not inspect evidence sufficiency or retry dynamically.",
        ],
        differs_from="Generalizes Naive and Advanced RAG into independently selectable stage modules (query transform, retriever, reranker, context builder).",
        steps=["Query Transform", "Selected Retriever", "Optional Reranker", "Context Builder", "LLM Generate"],
        uses_existing_modules=[
            "archagenticrag.graphs.basic_rag.make_retriever",
            "archagenticrag.graphs.decompose_rag.SubQuestions",
            "archagenticrag.rag.rerank.FastEmbedRerank",
            "archagenticrag.rag.window.NeighborWindow",
        ],
    ),
    StrategyMeta(
        id="graph",
        name="Graph RAG",
        tagline="Cached Knowledge Graph → Traversal → Supporting Chunks",
        description=(
            "Extracts entities and relationships once using NetworkX (cached to disk as JSON), matches query "
            "entities, traverses k-hop neighbors, collects supporting source chunks (with optional hybrid backfill), "
            "and generates a grounded answer."
        ),
        when_to_use="Relationship, cross-document, and entity-centric questions across a bounded corpus.",
        trade_offs=[
            "Exposes explicit entity-to-entity relationships and supporting provenance.",
            "One-time graph indexing cost (cached locally; heuristic extractor uses zero LLM calls).",
            "Lightweight NetworkX graph — not full community-summary Microsoft GraphRAG.",
        ],
        advantages=[
            "Surfaces explicit multi-hop entity relationships alongside supporting source chunks.",
            "Caches extracted graphs on disk so repeat queries skip indexing cost.",
            "Offers a zero-LLM heuristic extractor plus optional hybrid RRF backfill.",
        ],
        limitations=[
            "Lightweight NetworkX entity graph without hierarchical community summaries.",
            "Quality depends on entity extraction coverage and bounded max_chunks indexing.",
            "LLM extraction adds upfront indexing calls and can miss implicit relations.",
        ],
        differs_from="Retrieves via entity matching and k-hop NetworkX graph traversal rather than relying solely on vector or lexical chunk similarity.",
        steps=["Build/Load Cached Graph", "Entity Matching", "K-Hop Traversal", "Gather Supporting Chunks", "LLM Generate"],
        uses_existing_modules=[
            "networkx.DiGraph",
            "archagenticrag.rag.ingestion",
            "archagenticrag.graphs.basic_rag.PROMPT",
            "archagenticrag.providers",
        ],
    ),
    StrategyMeta(
        id="agentic",
        name="Agentic RAG",
        tagline="LangGraph Analyze → Select → Retrieve → Grade → Rewrite Loop",
        description=(
            "Uses a bounded LangGraph StateGraph to analyze the question, decide if retrieval is needed, "
            "select dense/MMR/hybrid retrieval, grade evidence relevance and sufficiency, rewrite and retry "
            "on insufficient context, and return the full decision trace."
        ),
        when_to_use="Ambiguous, multi-part, or difficult questions where initial retrieval may fail or be unnecessary.",
        trade_offs=[
            "Self-correcting retrieval with transparent decision trace.",
            "Highest LLM call count and latency (bounded by max_iterations, max_llm_calls, and timeout).",
            "Over-rewriting or weak grader judgments can waste budget on simple lookups.",
        ],
        advantages=[
            "Can skip retrieval on pure chitchat and dynamically pick dense, MMR, or hybrid retrieval.",
            "Self-corrects weak retrievals via evidence grading, rewriting, and bounded retries.",
            "Includes loop detection, call-budget guards, and full step-by-step decision tracing.",
        ],
        limitations=[
            "Highest LLM call count and end-to-end latency among all five architectures.",
            "Requires structured-output reliability across analyze, select, grade, and rewrite nodes.",
            "Unnecessary overhead on simple factual lookups that Naive or Hybrid RAG answer in one pass.",
        ],
        differs_from="Replaces fixed single-pass pipelines with a bounded cyclic LangGraph StateGraph that grades evidence and retries on gaps.",
        steps=["Analyze Question", "Select Strategy", "Retrieve", "Grade Evidence", "Rewrite & Retry (bounded)", "Generate Answer"],
        uses_existing_modules=[
            "langgraph.graph.StateGraph",
            "archagenticrag.graphs.basic_rag.make_retriever",
            "archagenticrag.graphs.basic_rag.PROMPT",
            "archagenticrag.providers",
        ],
    ),
]

STRATEGY_BY_ID: dict[StrategyId, StrategyMeta] = {s.id: s for s in STRATEGY_CATALOG}

# ── Agentic RAG structured schemas & prompts ──────────────────────────────────

class QueryAnalysis(BaseModel):
    needs_retrieval: bool = Field(default=True, description="False only for pure greetings or arithmetic with no doc need.")
    intent: Literal["lookup", "comparison", "conceptual", "procedural", "chitchat"] = "lookup"
    rationale: str = Field(default="", max_length=240)


class StrategyChoice(BaseModel):
    strategy: Literal["dense", "mmr", "hybrid_rrf"] = "hybrid_rrf"
    rationale: str = Field(default="", max_length=240)


class EvidenceGrade(BaseModel):
    is_relevant: bool = True
    is_sufficient: bool = True
    score: float = Field(default=0.7, ge=0.0, le=1.0)
    missing_info: str = Field(default="", max_length=240)
    rationale: str = Field(default="", max_length=240)


class QueryRewrite(BaseModel):
    rewritten_query: str = Field(min_length=1, max_length=300)
    rationale: str = Field(default="", max_length=240)


ANALYZE_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "You analyze questions for a technical document RAG system. Decide if document retrieval is needed. "
            "Set needs_retrieval=true for any technical, PEP, specification, coding, or factual question about the corpus. "
            "Set needs_retrieval=false only for greetings or pure chitchat.",
        ),
        ("human", "{question}"),
    ]
)

SELECT_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Choose the best retrieval strategy for the question:\n"
            "- 'dense': semantic/conceptual questions.\n"
            "- 'mmr': broad exploratory or comparative questions needing diverse passages.\n"
            "- 'hybrid_rrf': questions with exact identifiers, PEP numbers, filenames, or technical keywords.\n"
            "Attempt {iteration}. Previous missing info: {missing_info}",
        ),
        ("human", "{question}"),
    ]
)

GRADE_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Grade whether the retrieved context is relevant and sufficient to answer the question accurately. "
            "Be strict about sufficiency: if key details requested are missing, set is_sufficient=false and describe what is missing.",
        ),
        ("human", "Question: {question}\n\nRetrieved Context:\n{context}"),
    ]
)

AGENT_REWRITE_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Rewrite the search query to retrieve the missing information while preserving exact identifiers "
            "(PEP numbers, filenames, symbols). Do not repeat the previous query verbatim.",
        ),
        ("human", "Original question: {question}\nPrevious query: {current_query}\nMissing info: {missing_info}"),
    ]
)

DIRECT_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Answer the user briefly and honestly. Note that document retrieval was skipped because "
            "the question was classified as not needing the corpus.",
        ),
        ("human", "{question}"),
    ]
)


class AgentState(TypedDict, total=False):
    question: str
    current_query: str
    seen_queries: list[str]
    needs_retrieval: bool
    selected_strategy: str
    iteration: int
    documents: list[Document]
    is_sufficient: bool
    missing_info: str
    answer: str
    prompt_preview: str
    stopped_reason: str


def validate_modular_config(req: PlaygroundRequest) -> list[str]:
    """Return educational compatibility warnings for Modular RAG combinations (non-blocking)."""
    mcfg = req.modular
    warnings: list[str] = []
    if mcfg.reranker != "none" and mcfg.candidate_k <= req.top_k:
        warnings.append(
            f"candidate_k ({mcfg.candidate_k}) <= top_k ({req.top_k}) with reranking enabled: "
            f"candidate pool will be expanded automatically to {req.top_k + 1} so the reranker can reorder results."
        )
    if mcfg.query_transform == "hyde" and mcfg.retriever == "hybrid_rrf":
        warnings.append(
            "HyDE generates hypothetical prose optimized for dense vector matching and may dilute "
            "exact-keyword BM25 scoring when paired with hybrid_rrf."
        )
    if mcfg.context_builder == "neighbor_window" and req.corpus_mode == "custom":
        warnings.append(
            "neighbor_window expands adjacent custom chunks (custom#000, custom#001, ...); "
            "very short custom texts with only 1 chunk have no neighbors to add."
        )
    if mcfg.reranker != "none" and mcfg.query_transform == "decompose":
        warnings.append(
            "With decompose + reranker enabled, reranking runs per sub-question before merging; "
            "the before/after rerank table is omitted when multiple sub-questions are produced."
        )
    return warnings


def _approx_tokens(text: str) -> int:
    return max(0, len(text) // 4)


def _open_store_for_request(
    req: PlaygroundRequest,
    *,
    mode: str,
    embedding_model: str,
    provider: str,
    model: str,
    documents: list[Document],
    corpus_key: str,
    client: Any = None,
    embeddings: Embeddings | None = None,
    sparse_embeddings: Any = None,
):
    """Open read-only server Qdrant when requested, otherwise cached in-memory Qdrant."""
    if req.corpus_mode == "qdrant" and client is None:
        collection = req.qdrant_collection or get_qdrant_collection()
        return open_qdrant_readonly(
            collection=collection,
            embedding_model=embedding_model,
            chunk_max_tokens=req.chunk_max_tokens,
            mode=mode,
            provider=provider,
            model=model,
            top_k=req.top_k,
        )
    return get_or_build_memory_store(
        documents=documents,
        corpus_key=corpus_key,
        embedding_model=embedding_model,
        chunk_max_tokens=req.chunk_max_tokens,
        mode=mode,
        provider=provider,
        model=model,
        embeddings=embeddings,
        sparse_embeddings=sparse_embeddings,
        client=client,
    )


def _build_context_with_mode(
    query: str,
    docs: list[Document],
    mode: str,
    *,
    store: Any = None,
    warnings: list[str] | None = None,
) -> tuple[list[Document], dict[str, int]]:
    """Apply optional context selection/compression/windowing."""
    if mode == "compressed":
        return extractive_compress(query, docs)
    if mode == "neighbor_window" and store is not None:
        try:
            from archagenticrag.rag.window import NeighborWindow

            expander = NeighborWindow(client=store.client, collection=store.collection_name, window=1)
            expanded = list(expander.compress_documents(docs, query))
            return expanded, {str(d.metadata.get("chunk_id") or ""): len(d.page_content) for d in expanded}
        except Exception as exc:
            if warnings is not None:
                warnings.append(f"NeighborWindow unavailable ({redact_secrets(exc)}); used standard context.")
    return docs, {str(d.metadata.get("chunk_id") or ""): len(d.page_content) for d in docs}


def _safe_generate(
    llm: BaseChatModel,
    prompt_value: dict[str, Any],
    *,
    prompt_template: ChatPromptTemplate = GROUNDED_PROMPT,
    config: dict[str, Any] | None = None,
    on_text_delta: Callable[[str], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> tuple[str, str]:
    rendered = prompt_template.format(**prompt_value)
    chain = prompt_template | llm | StrOutputParser()
    if on_text_delta is None and cancel_event is None:
        answer = chain.invoke(prompt_value, config=config)
        return answer.strip(), rendered
    if cancel_event is not None and cancel_event.is_set():
        raise RunCancelledError("Execution cancelled.")
    parts: list[str] = []
    for chunk in chain.stream(prompt_value, config=config):
        if cancel_event is not None and cancel_event.is_set():
            raise RunCancelledError("Execution cancelled.")
        text = str(chunk or "")
        if text:
            parts.append(text)
            if on_text_delta is not None:
                on_text_delta(text)
    return "".join(parts).strip(), rendered


def _retrieve_with_optional_rerank(
    *,
    query: str,
    store: Any,
    dim: int,
    embedding_model: str,
    chunk_max_tokens: int,
    provider: str,
    model: str,
    top_k: int,
    retriever_kind: str,
    candidate_k: int,
    dense_weight: float,
    reranker_model: str | None,
    encoder: Any = None,
    warnings: list[str],
) -> tuple[list[Document], list[Document], str, str]:
    """Return ``(candidates, final_docs, candidate_method, final_method)`` reusing ``basic_rag.make_retriever``."""
    mode = "hybrid" if retriever_kind == "hybrid_rrf" else "dense"
    search_type = "mmr" if retriever_kind == "mmr" else "similarity"

    cand_settings = build_rag_settings(
        collection=store.collection_name,
        embedding_model=embedding_model,
        embedding_dimension_val=dim,
        chunk_max_tokens=chunk_max_tokens,
        provider=provider,
        model=model,
        top_k=candidate_k if reranker_model else top_k,
        mode=mode,
        search_type=search_type,
        fetch_k=(top_k * 4) if search_type == "mmr" else None,
        dense_weight=dense_weight if mode == "hybrid" else None,
    )
    cand_retriever = make_retriever(store, cand_settings)
    candidates = list(cand_retriever.invoke(query))
    candidate_method = (
        f"hybrid(dense+bm25,client_rrf,w={dense_weight})"
        if mode == "hybrid"
        else ("mmr" if search_type == "mmr" else "dense")
    )

    if not reranker_model or not candidates:
        return candidates, candidates[:top_k], candidate_method, candidate_method

    try:
        from archagenticrag.rag.rerank import FastEmbedRerank

        enc = encoder if encoder is not None else get_cached_reranker(reranker_model)
        compressor = FastEmbedRerank(encoder=enc, top_n=min(top_k, len(candidates)))
        reranked = list(compressor.compress_documents(candidates, query))
        return candidates, reranked, candidate_method, f"rerank({reranker_model})"
    except Exception as exc:
        warnings.append(f"Reranker {reranker_model!r} unavailable ({redact_secrets(exc)}); keeping un-reranked top-{top_k}.")
        return candidates, candidates[:top_k], candidate_method, candidate_method


# ── Five Strategy Implementations ─────────────────────────────────────────────


class RunCancelledError(RuntimeError):
    """Raised when an in-flight playground execution is cancelled."""


class _ObservedTraceList(list[TraceEvent]):
    """List that notifies a listener on append and checks cancellation checkpoints."""

    def __init__(
        self,
        *,
        on_trace_event: Callable[[TraceEvent], None] | None = None,
        cancel_event: threading.Event | None = None,
    ) -> None:
        super().__init__()
        self._on_trace_event = on_trace_event
        self._cancel_event = cancel_event

    def _check_cancel(self) -> None:
        if self._cancel_event is not None and self._cancel_event.is_set():
            raise RunCancelledError("Execution cancelled.")

    def append(self, item: TraceEvent) -> None:
        self._check_cancel()
        super().append(item)
        if self._on_trace_event is not None:
            self._on_trace_event(item)


def run_strategy(
    req: PlaygroundRequest,
    *,
    llm: BaseChatModel | None = None,
    embeddings: Embeddings | None = None,
    sparse_embeddings: Any = None,
    encoder: Any = None,
    client: Any = None,
    graph_cache_dir: Any = None,
    on_trace_event: Callable[[TraceEvent], None] | None = None,
    on_text_delta: Callable[[str], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> PlaygroundResponse:
    """Execute one of the five RAG architectures with full tracing, safety limits, and metrics."""
    started = time.perf_counter()
    warnings: list[str] = []
    trace: list[TraceEvent] = _ObservedTraceList(
        on_trace_event=on_trace_event,
        cancel_event=cancel_event,
    )
    meta = STRATEGY_BY_ID[req.strategy]
    if cancel_event is not None and cancel_event.is_set():
        raise RunCancelledError("Execution cancelled.")

    # Resolve provider & model (never silently swaps)
    if llm is None:
        provider_used, model_used = resolve_selected_provider(req.provider, req.model)
        llm, _ = build_playground_llm(
            provider=provider_used,
            model=model_used,
            temperature=req.temperature,
            max_tokens=req.max_tokens,
            timeout_s=req.timeout_s,
            enable_fallback=req.enable_fallback,
            fallback_providers=req.fallback_providers,
            auto_mode=not (req.provider or "").strip(),
        )
    else:
        provider_used = req.provider or "injected"
        model_used = req.model or "injected"

    max_calls = req.agentic.max_llm_calls if req.strategy == "agentic" else (
        req.graph.max_chunks + 4 if req.strategy == "graph" else 6
    )
    callback = BudgetAndUsageCallback(max_calls=max_calls, model_label=model_used)
    run_cfg = {"callbacks": [callback]}

    # Load corpus (custom text, demo PEPs, all PEPs, or read-only Qdrant)
    t_load = time.perf_counter()
    if req.corpus_mode == "qdrant":
        active_collection = req.qdrant_collection or get_qdrant_collection()
        documents, corpus_label, corpus_key = [], f"Qdrant ({active_collection})", "qdrant"
        trace.append(
            TraceEvent(
                step="corpus",
                node="corpus_loader",
                detail=f"Using existing Qdrant collection '{active_collection}' (read-only).",
                latency_ms=round((time.perf_counter() - t_load) * 1000, 2),
            )
        )
    else:
        documents, corpus_label, corpus_key = load_corpus_documents(
            corpus_mode=req.corpus_mode,
            corpus_doc_ids=req.corpus_doc_ids,
            document_text=req.document_text,
            chunk_max_tokens=req.chunk_max_tokens,
        )
        trace.append(
            TraceEvent(
                step="corpus",
                node="corpus_loader",
                detail=f"Loaded {len(documents)} chunks from {corpus_label} (Docling max_tokens={req.chunk_max_tokens}).",
                latency_ms=round((time.perf_counter() - t_load) * 1000, 2),
            )
        )

    embedding_model = req.modular.embedding_model if req.strategy == "modular" else req.embedding_model
    final_docs: list[Document] = []
    original_lengths: dict[str, int] = {}
    before_after: BeforeAfterRanking | None = None
    graph_payload: GraphPayload | None = None
    effective_queries: list[str] = [req.query]
    retriever_mode = "dense"
    answer = ""
    prompt_preview = ""
    retrieval_latency_ms = 0.0
    error_msg: str | None = None
    retrieval_mode_for_qrels: str | None = "dense"
    graph_context_prefix = ""
    opened_readonly_clients: list[Any] = []

    def _gen(
        prompt_value: dict[str, Any],
        *,
        prompt_template: ChatPromptTemplate = GROUNDED_PROMPT,
        cfg: dict[str, Any] | None = None,
    ) -> tuple[str, str]:
        return _safe_generate(
            llm,
            prompt_value,
            prompt_template=prompt_template,
            config=cfg,
            on_text_delta=on_text_delta,
            cancel_event=cancel_event,
        )

    def _open_store(**kwargs: Any):
        c, st, d, m = _open_store_for_request(req, **kwargs)
        if req.corpus_mode == "qdrant" and client is None:
            opened_readonly_clients.append(c)
        return c, st, d, m

    with collect_provider_calls() as provider_calls, cancel_scope(cancel_event):
        try:
            if req.strategy == "naive":
                retrieval_mode = "dense(similarity)"
                retrieval_mode_for_qrels = "dense"
                t_r = time.perf_counter()
                mem_client, store, dim, _ = _open_store(
                    mode="dense",
                    embedding_model=embedding_model,
                    provider=provider_used,
                    model=model_used,
                    documents=documents,
                    corpus_key=corpus_key,
                    client=client,
                    embeddings=embeddings,
                    sparse_embeddings=sparse_embeddings,
                )
                settings_dict = build_rag_settings(
                    collection=store.collection_name,
                    embedding_model=embedding_model,
                    embedding_dimension_val=dim,
                    chunk_max_tokens=req.chunk_max_tokens,
                    provider=provider_used,
                    model=model_used,
                    top_k=req.top_k,
                    mode="dense",
                ).model_dump(exclude_none=True)
                # Delegate directly to the existing basic_rag LangGraph!
                graph = build_basic_rag_graph(
                    settings_dict,
                    client=mem_client,
                    embeddings=embeddings or store.embeddings,
                    llm=llm,
                )
                recorder = RetrievalRecorder()
                out = graph.invoke({"question": req.query}, config={"callbacks": [callback, recorder]})
                final_docs = list(out.get("documents", []))
                answer = str(out.get("answer", "")).strip()
                prompt_preview = GROUNDED_PROMPT.format(
                    context=out.get("context") or format_documents(final_docs),
                    question=req.query,
                )
                # Measure retrieval-only time from RetrievalRecorder (never include LLM generation time)
                ret_s = sum(float(c.get("latency_s") or 0.0) for c in recorder.calls if c.get("latency_s") is not None)
                retrieval_latency_ms = round(ret_s * 1000, 2)
                trace.append(
                    TraceEvent(
                        step="retrieve",
                        node="basic_rag.retrieve",
                        detail=f"Qdrant dense similarity returned top-{len(final_docs)} chunks (reusing basic_rag.build_graph).",
                        latency_ms=retrieval_latency_ms,
                    )
                )
                trace.append(
                    TraceEvent(
                        step="generate",
                        node="basic_rag.generate",
                        detail="Generated grounded answer.",
                    )
                )

            elif req.strategy == "advanced":
                retrieval_mode = f"hybrid_rrf+{'rerank' if req.advanced.use_reranker else 'no_rerank'}+{req.advanced.context_mode}"
                retrieval_mode_for_qrels = "hybrid"
                t_r = time.perf_counter()
                _, store, dim, _ = _open_store(
                    mode="hybrid",
                    embedding_model=embedding_model,
                    provider=provider_used,
                    model=model_used,
                    documents=documents,
                    corpus_key=corpus_key,
                    client=client,
                    embeddings=embeddings,
                    sparse_embeddings=sparse_embeddings,
                )
                candidates, ranked_docs, cand_method, final_method = _retrieve_with_optional_rerank(
                    query=req.query,
                    store=store,
                    dim=dim,
                    embedding_model=embedding_model,
                    chunk_max_tokens=req.chunk_max_tokens,
                    provider=provider_used,
                    model=model_used,
                    top_k=req.top_k,
                    retriever_kind="hybrid_rrf",
                    candidate_k=max(req.advanced.candidate_k, req.top_k + 1),
                    dense_weight=req.advanced.dense_weight,
                    reranker_model=req.advanced.reranker_model if req.advanced.use_reranker else None,
                    encoder=encoder,
                    warnings=warnings,
                )
                trace.append(
                    TraceEvent(
                        step="hybrid_retrieve",
                        node="hybrid_rrf",
                        detail=f"Fetched {len(candidates)} candidates via {cand_method}.",
                        latency_ms=round((time.perf_counter() - t_r) * 1000, 2),
                    )
                )
                final_docs, original_lengths = _build_context_with_mode(
                    req.query, ranked_docs, req.advanced.context_mode, store=store, warnings=warnings
                )
                retrieval_latency_ms = round((time.perf_counter() - t_r) * 1000, 2)
                before_after = compute_rank_comparison(
                    candidates,
                    ranked_docs,
                    candidate_method=cand_method,
                    final_method=final_method,
                    original_lengths=original_lengths,
                )
                trace.append(
                    TraceEvent(
                        step="rerank",
                        node="FastEmbedRerank" if req.advanced.use_reranker else "skip_rerank",
                        status="completed" if req.advanced.use_reranker else "skipped",
                        detail=f"Selected top-{len(ranked_docs)} via {final_method}.",
                    )
                )
                trace.append(
                    TraceEvent(
                        step="context",
                        node=req.advanced.context_mode,
                        detail=f"Built context ({sum(len(d.page_content) for d in final_docs)} chars) using mode '{req.advanced.context_mode}'.",
                    )
                )
                t_g = time.perf_counter()
                answer, prompt_preview = _gen(
                    {"context": format_documents(final_docs), "question": req.query},
                    cfg=run_cfg,
                )
                trace.append(
                    TraceEvent(
                        step="generate",
                        node="generator",
                        detail="Generated grounded answer.",
                        latency_ms=round((time.perf_counter() - t_g) * 1000, 2),
                    )
                )

            elif req.strategy == "modular":
                mcfg = req.modular
                warnings.extend(validate_modular_config(req))
                mode = "hybrid" if mcfg.retriever == "hybrid_rrf" else "dense"
                retrieval_mode_for_qrels = mode
                reranker_model = None if mcfg.reranker == "none" else mcfg.reranker
                retrieval_mode = f"{mcfg.retriever}|tx={mcfg.query_transform}|rr={'on' if reranker_model else 'off'}|ctx={mcfg.context_builder}"

                # 1. Query transformation
                t_tx = time.perf_counter()
                if mcfg.query_transform == "rewrite":
                    rq = rewrite_query_with_llm(req.query, llm, config=run_cfg)
                    effective_queries = [rq]
                    trace.append(
                        TraceEvent(
                            step="query_transform",
                            node="rewrite",
                            decision=rq,
                            detail=f"Rewrote query to: {rq!r}",
                            latency_ms=round((time.perf_counter() - t_tx) * 1000, 2),
                        )
                    )
                elif mcfg.query_transform == "hyde":
                    hp = hyde_passage_with_llm(req.query, llm, config=run_cfg)
                    effective_queries = [hp]
                    trace.append(
                        TraceEvent(
                            step="query_transform",
                            node="hyde",
                            detail=f"Generated hypothetical passage ({len(hp)} chars) for vector retrieval.",
                            latency_ms=round((time.perf_counter() - t_tx) * 1000, 2),
                            metadata={"hyde_passage": hp},
                        )
                    )
                elif mcfg.query_transform == "decompose":
                    sub_qs, err = decompose_query_with_llm(req.query, llm, max_sub_questions=3, config=run_cfg)
                    effective_queries = sub_qs
                    if err:
                        warnings.append(f"Decomposition fell back to original query: {err}")
                    trace.append(
                        TraceEvent(
                            step="query_transform",
                            node="decompose",
                            detail=f"Reused decompose_rag.SubQuestions -> {len(sub_qs)} queries: {sub_qs}",
                            latency_ms=round((time.perf_counter() - t_tx) * 1000, 2),
                            metadata={"sub_questions": sub_qs},
                        )
                    )
                else:
                    trace.append(
                        TraceEvent(
                            step="query_transform",
                            node="none",
                            status="skipped",
                            detail="Passed original question unchanged.",
                        )
                    )

                # 2. Retrieve (per query, merge if decomposed)
                t_r = time.perf_counter()
                _, store, dim, _ = _open_store(
                    mode=mode,
                    embedding_model=embedding_model,
                    provider=provider_used,
                    model=model_used,
                    documents=documents,
                    corpus_key=corpus_key,
                    client=client,
                    embeddings=embeddings,
                    sparse_embeddings=sparse_embeddings,
                )
                if len(effective_queries) > 1:
                    hits = []
                    all_cands: list[Document] = []
                    cand_method = mcfg.retriever
                    final_method = mcfg.retriever
                    for idx, sq in enumerate(effective_queries):
                        cands, rdocs, cm, fm = _retrieve_with_optional_rerank(
                            query=sq,
                            store=store,
                            dim=dim,
                            embedding_model=embedding_model,
                            chunk_max_tokens=req.chunk_max_tokens,
                            provider=provider_used,
                            model=model_used,
                            top_k=req.top_k,
                            retriever_kind=mcfg.retriever,
                            candidate_k=max(mcfg.candidate_k, req.top_k + 1),
                            dense_weight=mcfg.dense_weight,
                            reranker_model=reranker_model,
                            encoder=encoder,
                            warnings=warnings,
                        )
                        cand_method, final_method = cm, fm
                        hits.append({"sub_question_index": idx, "documents": rdocs})
                        all_cands.extend(cands)
                    ranked_docs = merge_hits(hits, max_chunks=req.top_k)
                    # Deduplicate candidates preserving first seen order across sub-questions
                    deduped_cands: list[Document] = []
                    seen_cids: set[str] = set()
                    for cd in all_cands:
                        cid_k = str(cd.metadata.get("chunk_id") or cd.page_content[:80])
                        if cid_k not in seen_cids:
                            seen_cids.add(cid_k)
                            deduped_cands.append(cd)
                    candidates = deduped_cands
                else:
                    candidates, ranked_docs, cand_method, final_method = _retrieve_with_optional_rerank(
                        query=effective_queries[0],
                        store=store,
                        dim=dim,
                        embedding_model=embedding_model,
                        chunk_max_tokens=req.chunk_max_tokens,
                        provider=provider_used,
                        model=model_used,
                        top_k=req.top_k,
                        retriever_kind=mcfg.retriever,
                        candidate_k=max(mcfg.candidate_k, req.top_k + 1),
                        dense_weight=mcfg.dense_weight,
                        reranker_model=reranker_model,
                        encoder=encoder,
                        warnings=warnings,
                    )

                final_docs, original_lengths = _build_context_with_mode(
                    req.query, ranked_docs, mcfg.context_builder, store=store, warnings=warnings
                )
                retrieval_latency_ms = round((time.perf_counter() - t_r) * 1000, 2)
                if reranker_model and len(effective_queries) == 1:
                    before_after = compute_rank_comparison(
                        candidates,
                        ranked_docs,
                        candidate_method=cand_method,
                        final_method=final_method,
                        original_lengths=original_lengths,
                    )
                elif reranker_model and len(effective_queries) > 1:
                    pass  # Warning already emitted by validate_modular_config.
                trace.append(
                    TraceEvent(
                        step="retrieve",
                        node=mcfg.retriever,
                        detail=f"Retrieved {len(ranked_docs)} chunks using {cand_method} (embed={embedding_model}).",
                        latency_ms=retrieval_latency_ms,
                    )
                )
                rerank_failed = bool(reranker_model) and not final_method.startswith("rerank(")
                trace.append(
                    TraceEvent(
                        step="rerank",
                        node=reranker_model or "skip_rerank",
                        status="fallback" if rerank_failed else ("completed" if reranker_model else "skipped"),
                        detail=(
                            f"Reranker {reranker_model} failed; kept un-reranked top-{len(ranked_docs)} ({final_method})."
                            if rerank_failed
                            else (
                                f"Selected top-{len(ranked_docs)} via {final_method}."
                                if reranker_model
                                else "Reranking skipped (modular reranker set to 'none')."
                            )
                        ),
                    )
                )
                trace.append(
                    TraceEvent(
                        step="context_builder",
                        node=mcfg.context_builder,
                        detail=f"Assembled {len(final_docs)} passages via '{mcfg.context_builder}'.",
                    )
                )
                t_g = time.perf_counter()
                answer, prompt_preview = _gen(
                    {"context": format_documents(final_docs), "question": req.query},
                    cfg=run_cfg,
                )
                trace.append(
                    TraceEvent(
                        step="generate",
                        node="generator",
                        detail="Generated grounded answer.",
                        latency_ms=round((time.perf_counter() - t_g) * 1000, 2),
                    )
                )

            elif req.strategy == "graph":
                retrieval_mode = f"graph_networkx({req.graph.extractor},hops={req.graph.hops})"
                retrieval_mode_for_qrels = "hybrid" if req.graph.hybrid_backfill else "dense"
                if req.corpus_mode == "qdrant":
                    # Load local PEP docs matching Qdrant mode for graph extraction if needed
                    documents, _, corpus_key = load_corpus_documents(
                        corpus_mode="demo_peps", chunk_max_tokens=req.chunk_max_tokens
                    )
                    warnings.append("Graph extraction ran over the demo PEP corpus because Qdrant server mode has no full chunk export.")

                t_gi = time.perf_counter()
                nx_graph, gmeta, cache_hit = build_or_load_graph(
                    documents=documents,
                    corpus_key=corpus_key,
                    max_chunks=req.graph.max_chunks,
                    extractor=req.graph.extractor,
                    llm=llm if req.graph.extractor == "llm" else None,
                    model_used=model_used,
                    force_rebuild=req.graph.force_rebuild,
                    config=run_cfg,
                    cache_dir=graph_cache_dir,
                )
                trace.append(
                    TraceEvent(
                        step="graph_index",
                        node="networkx_cache",
                        status="skipped" if cache_hit else "completed",
                        detail=(
                            f"Cache HIT ({gmeta['cache_key']}): {nx_graph.number_of_nodes()} nodes, {nx_graph.number_of_edges()} edges."
                            if cache_hit
                            else f"Built & cached graph ({gmeta['cache_key']}): {nx_graph.number_of_nodes()} nodes, {nx_graph.number_of_edges()} edges from {gmeta['chunks_indexed']} chunks."
                        ),
                        latency_ms=round((time.perf_counter() - t_gi) * 1000, 2),
                    )
                )

                t_r = time.perf_counter()
                final_docs, graph_payload, g_warnings = query_graph(
                    g=nx_graph,
                    meta=gmeta,
                    cache_hit=cache_hit,
                    query=req.query,
                    documents=documents,
                    top_k=req.top_k,
                    hops=req.graph.hops,
                    max_nodes=req.graph.max_nodes,
                    llm=llm if req.graph.extractor == "llm" else None,
                    config=run_cfg,
                )
                warnings.extend(g_warnings)

                # Optional hybrid backfill if graph traversal found fewer than top_k chunks
                if req.graph.hybrid_backfill and len(final_docs) < req.top_k and documents:
                    if req.corpus_mode == "qdrant":
                        # Keep backfill on the same demo PEP corpus used to extract the graph.
                        _, store, dim, _ = get_or_build_memory_store(
                            documents=documents,
                            corpus_key=corpus_key,
                            embedding_model=embedding_model,
                            chunk_max_tokens=req.chunk_max_tokens,
                            mode="hybrid",
                            provider=provider_used,
                            model=model_used,
                            embeddings=embeddings,
                            sparse_embeddings=sparse_embeddings,
                            client=client,
                        )
                    else:
                        _, store, dim, _ = _open_store(
                            mode="hybrid",
                            embedding_model=embedding_model,
                            provider=provider_used,
                            model=model_used,
                            documents=documents,
                            corpus_key=corpus_key,
                            client=client,
                            embeddings=embeddings,
                            sparse_embeddings=sparse_embeddings,
                        )
                    _, backfill_docs, _, _ = _retrieve_with_optional_rerank(
                        query=req.query,
                        store=store,
                        dim=dim,
                        embedding_model=embedding_model,
                        chunk_max_tokens=req.chunk_max_tokens,
                        provider=provider_used,
                        model=model_used,
                        top_k=req.top_k,
                        retriever_kind="hybrid_rrf",
                        candidate_k=max(req.top_k * 2, 8),
                        dense_weight=0.5,
                        reranker_model=None,
                        warnings=warnings,
                    )
                    seen_cids = {str(d.metadata.get("chunk_id") or "") for d in final_docs}
                    for bd in backfill_docs:
                        bcid = str(bd.metadata.get("chunk_id") or "")
                        if bcid not in seen_cids:
                            final_docs.append(bd)
                            seen_cids.add(bcid)
                        if len(final_docs) >= req.top_k:
                            break
                    trace.append(
                        TraceEvent(
                            step="hybrid_backfill",
                            node="hybrid_rrf",
                            detail=f"Supplemented graph supporting chunks with hybrid RRF up to {len(final_docs)} passages.",
                        )
                    )

                retrieval_latency_ms = round((time.perf_counter() - t_r) * 1000, 2)
                trace.append(
                    TraceEvent(
                        step="graph_traverse",
                        node="bfs_traversal",
                        detail=(
                            f"Matched {len(graph_payload.matched_node_ids)} seed entities, traversed "
                            f"{len(graph_payload.traversed_node_ids)} nodes -> {len(final_docs)} supporting chunks."
                        ),
                        latency_ms=retrieval_latency_ms,
                    )
                )

                # Include compact relationship facts alongside supporting passages
                label_by_id = {n.id: n.label for n in graph_payload.nodes}
                rel_lines = [
                    f"- {label_by_id.get(e.source, e.source)} --[{e.relation}]--> {label_by_id.get(e.target, e.target)}"
                    for e in graph_payload.edges
                    if e.traversed
                ][:15]
                graph_ctx = format_documents(final_docs)
                if rel_lines:
                    graph_context_prefix = "Graph Relationships:\n" + "\n".join(rel_lines) + "\n\nSupporting Passages:\n"
                    graph_ctx = graph_context_prefix + graph_ctx
                t_g = time.perf_counter()
                answer, prompt_preview = _gen(
                    {"context": graph_ctx, "question": req.query},
                    cfg=run_cfg,
                )
                trace.append(
                    TraceEvent(
                        step="generate",
                        node="generator",
                        detail=f"Generated grounded answer using graph relationships + {len(final_docs)} passages.",
                        latency_ms=round((time.perf_counter() - t_g) * 1000, 2),
                    )
                )

            elif req.strategy == "agentic":
                retrieval_mode = f"agentic_langgraph(max_iter={req.agentic.max_iterations})"
                retrieval_mode_for_qrels = None  # updated dynamically from actual agent path
                acfg = req.agentic
                deadline = time.perf_counter() + acfg.timeout_s
                agent_trace: list[TraceEvent] = _ObservedTraceList(
                    on_trace_event=on_trace_event,
                    cancel_event=cancel_event,
                )
                retrieval_time_accum = 0.0

                # Prepare both dense & hybrid in-memory/read-only stores lazily
                store_cache: dict[str, tuple[Any, int]] = {}

                def _get_store(kind: str) -> tuple[Any, int]:
                    smode = "hybrid" if kind == "hybrid_rrf" else "dense"
                    if smode not in store_cache:
                        _, st, d, _ = _open_store(
                            mode=smode,
                            embedding_model=embedding_model,
                            provider=provider_used,
                            model=model_used,
                            documents=documents,
                            corpus_key=corpus_key,
                            client=client,
                            embeddings=embeddings,
                            sparse_embeddings=sparse_embeddings,
                        )
                        store_cache[smode] = (st, d)
                    return store_cache[smode]

                def _timed_out() -> bool:
                    return time.perf_counter() >= deadline

                def analyze_node(state: AgentState) -> AgentState:
                    t0 = time.perf_counter()
                    try:
                        out = (ANALYZE_PROMPT | llm.with_structured_output(QueryAnalysis)).invoke(
                            {"question": state["question"]}, config=run_cfg
                        )
                        if not isinstance(out, QueryAnalysis):
                            raise ValueError("non-structured output")
                        needs = out.needs_retrieval
                        intent = out.intent
                        rationale = out.rationale
                    except CallBudgetExceededError:
                        needs, intent, rationale = True, "lookup", "Call budget reached; defaulting to retrieval."
                    except Exception as exc:
                        needs, intent, rationale = True, "lookup", f"Fallback to retrieval ({redact_secrets(exc)})."
                    agent_trace.append(
                        TraceEvent(
                            step="analyze",
                            node="analyze",
                            iteration=0,
                            decision="RETRIEVE" if needs else "DIRECT",
                            detail=f"Intent={intent}. {rationale}".strip(),
                            latency_ms=round((time.perf_counter() - t0) * 1000, 2),
                        )
                    )
                    return {"needs_retrieval": needs, "current_query": state["question"], "seen_queries": [state["question"].strip().lower()], "iteration": 0}

                def direct_node(state: AgentState) -> AgentState:
                    t0 = time.perf_counter()
                    ans, pp = _gen({"question": state["question"]}, prompt_template=DIRECT_PROMPT, cfg=run_cfg)
                    agent_trace.append(
                        TraceEvent(
                            step="direct_answer",
                            node="direct_answer",
                            iteration=0,
                            status="skipped",
                            decision="NO_RETRIEVAL",
                            detail="Answered directly without retrieval per analyze decision.",
                            latency_ms=round((time.perf_counter() - t0) * 1000, 2),
                        )
                    )
                    return {"answer": ans, "prompt_preview": pp, "documents": [], "stopped_reason": "direct_no_retrieval"}

                def select_node(state: AgentState) -> AgentState:
                    t0 = time.perf_counter()
                    it = state.get("iteration", 0) + 1
                    missing = state.get("missing_info", "none")
                    if _timed_out():
                        chosen, rationale = "hybrid_rrf", "Timeout approaching; using hybrid_rrf."
                    else:
                        try:
                            out = (SELECT_PROMPT | llm.with_structured_output(StrategyChoice)).invoke(
                                {"question": state["current_query"], "iteration": it, "missing_info": missing},
                                config=run_cfg,
                            )
                            if not isinstance(out, StrategyChoice):
                                raise ValueError("non-structured output")
                            chosen, rationale = out.strategy, out.rationale
                        except CallBudgetExceededError:
                            chosen, rationale = "hybrid_rrf", "Call budget reached during strategy selection; using hybrid_rrf."
                        except Exception as exc:
                            chosen, rationale = "hybrid_rrf", f"Defaulted to hybrid_rrf ({redact_secrets(exc)})."
                    agent_trace.append(
                        TraceEvent(
                            step="select_strategy",
                            node="select_strategy",
                            iteration=it,
                            decision=chosen,
                            detail=rationale or f"Selected {chosen} retrieval.",
                            latency_ms=round((time.perf_counter() - t0) * 1000, 2),
                        )
                    )
                    return {"selected_strategy": chosen, "iteration": it}

                def retrieve_node(state: AgentState) -> AgentState:
                    nonlocal retrieval_time_accum, retrieval_mode_for_qrels
                    t0 = time.perf_counter()
                    kind = state.get("selected_strategy", "hybrid_rrf")
                    retrieval_mode_for_qrels = "hybrid" if kind == "hybrid_rrf" else "dense"
                    q = state["current_query"]
                    st, d = _get_store(kind)
                    _, rdocs, cm, _ = _retrieve_with_optional_rerank(
                        query=q,
                        store=st,
                        dim=d,
                        embedding_model=embedding_model,
                        chunk_max_tokens=req.chunk_max_tokens,
                        provider=provider_used,
                        model=model_used,
                        top_k=req.top_k,
                        retriever_kind=kind,
                        candidate_k=max(req.top_k * 2, 8),
                        dense_weight=0.5,
                        reranker_model=None,
                        warnings=warnings,
                    )
                    dt = round((time.perf_counter() - t0) * 1000, 2)
                    retrieval_time_accum += dt
                    if q not in effective_queries:
                        effective_queries.append(q)
                    agent_trace.append(
                        TraceEvent(
                            step="retrieve",
                            node="retrieve",
                            iteration=state.get("iteration", 1),
                            decision=f"{len(rdocs)} chunks",
                            detail=f"Method={cm} for query={q!r}",
                            latency_ms=dt,
                        )
                    )
                    return {"documents": rdocs}

                def grade_node(state: AgentState) -> AgentState:
                    t0 = time.perf_counter()
                    it = state.get("iteration", 1)
                    docs_now = state.get("documents", [])
                    if _timed_out():
                        agent_trace.append(
                            TraceEvent(
                                step="grade_evidence",
                                node="grade_evidence",
                                iteration=it,
                                status="skipped",
                                decision="TIMEOUT_STOP",
                                detail="Execution timeout reached; proceeding to answer with current evidence.",
                            )
                        )
                        return {"is_sufficient": True, "missing_info": "", "stopped_reason": "timeout"}
                    try:
                        out = (GRADE_PROMPT | llm.with_structured_output(EvidenceGrade)).invoke(
                            {"question": state["question"], "context": format_documents(docs_now)},
                            config=run_cfg,
                        )
                        if not isinstance(out, EvidenceGrade):
                            raise ValueError("non-structured output")
                        sufficient = out.is_relevant and out.is_sufficient
                        missing = out.missing_info
                        score_val = out.score
                        rationale = out.rationale
                    except CallBudgetExceededError:
                        sufficient, missing, score_val, rationale = True, "", 0.0, "Call budget reached; stopping retries."
                    except Exception as exc:
                        sufficient, missing, score_val, rationale = True, "", 0.0, f"Grader unavailable ({redact_secrets(exc)}); proceeding."
                    agent_trace.append(
                        TraceEvent(
                            step="grade_evidence",
                            node="grade_evidence",
                            iteration=it,
                            decision="SUFFICIENT" if sufficient else "INSUFFICIENT",
                            detail=f"score={score_val:.2f}. {rationale or missing}".strip(),
                            latency_ms=round((time.perf_counter() - t0) * 1000, 2),
                            metadata={"score": score_val, "missing_info": missing},
                        )
                    )
                    return {"is_sufficient": sufficient, "missing_info": missing}

                def rewrite_node(state: AgentState) -> AgentState:
                    t0 = time.perf_counter()
                    it = state.get("iteration", 1)
                    seen = list(state.get("seen_queries", []))
                    try:
                        out = (AGENT_REWRITE_PROMPT | llm.with_structured_output(QueryRewrite)).invoke(
                            {
                                "question": state["question"],
                                "current_query": state["current_query"],
                                "missing_info": state.get("missing_info", ""),
                            },
                            config=run_cfg,
                        )
                        if not isinstance(out, QueryRewrite):
                            raise ValueError("non-structured output")
                        new_q = out.rewritten_query.strip()
                        rationale = out.rationale
                    except CallBudgetExceededError:
                        agent_trace.append(
                            TraceEvent(
                                step="rewrite_query",
                                node="rewrite_query",
                                iteration=it,
                                status="skipped",
                                decision="CALL_BUDGET",
                                detail="Call budget reached during rewrite; generating from current evidence.",
                            )
                        )
                        return {"is_sufficient": True, "stopped_reason": "call_budget"}
                    except Exception as exc:
                        agent_trace.append(
                            TraceEvent(
                                step="rewrite_query",
                                node="rewrite_query",
                                iteration=it,
                                status="error",
                                decision="STOP",
                                detail=f"Rewrite failed ({redact_secrets(exc)}); generating from current evidence.",
                            )
                        )
                        return {"is_sufficient": True, "stopped_reason": "rewrite_failed"}
                    if new_q.lower() in seen:
                        agent_trace.append(
                            TraceEvent(
                                step="rewrite_query",
                                node="rewrite_query",
                                iteration=it,
                                status="skipped",
                                decision="LOOP_DETECTED",
                                detail=f"Skipped duplicate rewrite {new_q!r} to prevent infinite loop.",
                            )
                        )
                        return {"is_sufficient": True, "stopped_reason": "duplicate_rewrite"}
                    seen.append(new_q.lower())
                    agent_trace.append(
                        TraceEvent(
                            step="rewrite_query",
                            node="rewrite_query",
                            iteration=it,
                            status="retried",
                            decision=new_q,
                            detail=rationale or f"Rewrote query for retry #{it + 1}.",
                            latency_ms=round((time.perf_counter() - t0) * 1000, 2),
                        )
                    )
                    return {"current_query": new_q, "seen_queries": seen}

                def generate_node(state: AgentState) -> AgentState:
                    t0 = time.perf_counter()
                    docs_now = state.get("documents", [])
                    ans, pp = _gen(
                        {"context": format_documents(docs_now), "question": state["question"]},
                        cfg=run_cfg,
                    )
                    agent_trace.append(
                        TraceEvent(
                            step="generate",
                            node="generate",
                            iteration=state.get("iteration", 1),
                            decision="ANSWER",
                            detail=f"Generated final grounded answer from {len(docs_now)} passages.",
                            latency_ms=round((time.perf_counter() - t0) * 1000, 2),
                        )
                    )
                    return {"answer": ans, "prompt_preview": pp}

                def route_after_analyze(state: AgentState) -> str:
                    return "select_strategy" if state.get("needs_retrieval", True) else "direct_answer"

                def route_after_grade(state: AgentState) -> str:
                    if state.get("is_sufficient", True):
                        return "generate"
                    if state.get("iteration", 1) >= acfg.max_iterations:
                        agent_trace.append(
                            TraceEvent(
                                step="loop_guard",
                                node="loop_guard",
                                iteration=state.get("iteration", 1),
                                status="skipped",
                                decision="MAX_ITERATIONS",
                                detail=f"Reached max_iterations={acfg.max_iterations}; stopping retry loop.",
                            )
                        )
                        return "generate"
                    # Full retry cycle needs rewrite -> select -> grade -> generate (4 LLM calls).
                    if callback.calls + 4 > max_calls:
                        agent_trace.append(
                            TraceEvent(
                                step="loop_guard",
                                node="loop_guard",
                                iteration=state.get("iteration", 1),
                                status="skipped",
                                decision="CALL_BUDGET",
                                detail=f"Remaining LLM call budget ({max_calls - callback.calls} left) cannot fund a full retry cycle; generating from current evidence.",
                            )
                        )
                        return "generate"
                    if _timed_out():
                        return "generate"
                    return "rewrite_query"

                def route_after_rewrite(state: AgentState) -> str:
                    return "generate" if state.get("is_sufficient", False) else "select_strategy"

                builder = StateGraph(AgentState)
                builder.add_node("analyze", analyze_node)
                builder.add_node("direct_answer", direct_node)
                builder.add_node("select_strategy", select_node)
                builder.add_node("retrieve", retrieve_node)
                builder.add_node("grade_evidence", grade_node)
                builder.add_node("rewrite_query", rewrite_node)
                builder.add_node("generate", generate_node)

                builder.add_edge(START, "analyze")
                builder.add_conditional_edges("analyze", route_after_analyze, {"select_strategy": "select_strategy", "direct_answer": "direct_answer"})
                builder.add_edge("direct_answer", END)
                builder.add_edge("select_strategy", "retrieve")
                builder.add_edge("retrieve", "grade_evidence")
                builder.add_conditional_edges("grade_evidence", route_after_grade, {"rewrite_query": "rewrite_query", "generate": "generate"})
                builder.add_conditional_edges("rewrite_query", route_after_rewrite, {"select_strategy": "select_strategy", "generate": "generate"})
                builder.add_edge("generate", END)

                agent_graph = builder.compile(name="playground_agentic_rag")
                out = agent_graph.invoke({"question": req.query}, config={"recursion_limit": acfg.max_iterations * 6 + 6})
                final_docs = list(out.get("documents", []))
                answer = str(out.get("answer", "")).strip()
                prompt_preview = str(out.get("prompt_preview", ""))
                retrieval_latency_ms = round(retrieval_time_accum, 2)
                list.extend(trace, agent_trace)

        except RunCancelledError:
            raise
        except CallBudgetExceededError as exc:
            error_msg = redact_secrets(exc)
            warnings.append(error_msg)
            trace.append(TraceEvent(step="budget_guard", node="callback", status="error", detail=error_msg))
            if not answer:
                answer = f"Stopped early to protect API quota: {error_msg}"
        except Exception as exc:
            if cancel_event is not None and cancel_event.is_set():
                raise RunCancelledError("Execution cancelled.") from exc
            error_msg = f"{type(exc).__name__}: {redact_secrets(exc)}"
            trace.append(TraceEvent(step="error", node=req.strategy, status="error", detail=error_msg))
            if not answer:
                answer = ""
        finally:
            for roc in opened_readonly_clients:
                try:
                    roc.close()
                except Exception:
                    pass

    chunk_results = docs_to_chunk_results(final_docs, default_method=retriever_mode, original_lengths=original_lengths)
    citations = build_citations(final_docs)
    full_context_text = graph_context_prefix + "".join(d.page_content for d in final_docs)
    context_chars = len(full_context_text)
    metrics = score_retrieval_if_available(
        query=req.query,
        documents=final_docs,
        top_k=req.top_k,
        corpus_mode=req.corpus_mode,
        retrieval_mode=retrieval_mode_for_qrels,
        chunk_max_tokens=req.chunk_max_tokens,
        embedding_model=embedding_model,
        corpus_doc_ids=req.corpus_doc_ids,
        qdrant_collection=req.qdrant_collection,
    )
    usage = build_usage_summary(
        callback,
        provider=provider_used,
        model=model_used,
        provider_calls=provider_calls,
    )
    failovers: dict[tuple[Any, ...], int] = {}  # a provider swap is never silent, but is reported once per route
    for call in provider_calls:
        if call.get("fallback_used"):
            route = (call.get("primary_provider"), call.get("actual_provider"), call.get("actual_model"))
            failovers[route] = failovers.get(route, 0) + 1
    for (primary, actual, actual_model), count in failovers.items():
        calls_text = "1 call" if count == 1 else f"{count} calls"
        warnings.append(
            f"Provider failover: {primary} could not answer, so {actual} ({actual_model}) answered {calls_text}."
        )
    total_ms = round((time.perf_counter() - started) * 1000, 2)

    return PlaygroundResponse(
        strategy=req.strategy,
        strategy_name=meta.name,
        query=req.query,
        effective_queries=effective_queries,
        answer=answer,
        prompt_preview=prompt_preview,
        citations=citations,
        retrieved_chunks=chunk_results,
        context_chars=context_chars,
        context_tokens_approx=_approx_tokens(full_context_text),
        corpus_label=corpus_label,
        corpus_chunk_count=len(documents),
        embedding_model=embedding_model,
        retriever_mode=retriever_mode,
        provider_used=provider_used,
        model_used=model_used,
        retrieval_latency_ms=retrieval_latency_ms,
        total_latency_ms=total_ms,
        trace=trace,
        before_after=before_after,
        graph=graph_payload,
        metrics=metrics,
        usage=usage,
        warnings=warnings,
        error=error_msg,
        config_snapshot={
            "top_k": req.top_k,
            "chunk_max_tokens": req.chunk_max_tokens,
            "corpus_mode": req.corpus_mode,
            "embedding_model": embedding_model,
            "provider": provider_used,
            "model": model_used,
            "temperature": req.temperature,
            "max_tokens": req.max_tokens,
        },
    )


def compare_strategies(
    req: CompareRequest,
    *,
    llm: BaseChatModel | None = None,
    embeddings: Embeddings | None = None,
    sparse_embeddings: Any = None,
    encoder: Any = None,
    client: Any = None,
    graph_cache_dir: Any = None,
) -> CompareResponse:
    """Run multiple strategies sequentially against the exact same question, corpus, and model."""
    auto_requested = failover_enabled() and not (req.provider or "").strip()  # no provider chosen: keep failover on for every row
    if llm is None:
        provider_used, model_used = resolve_selected_provider(req.provider, req.model)
    else:
        provider_used = req.provider or "injected"
        model_used = req.model or "injected"

    rows: list[ComparisonRow] = []
    results: list[PlaygroundResponse] = []
    corpus_label = ""

    # Deduplicate keeping requested order
    ordered_strategies: list[StrategyId] = []
    for s in req.strategies:
        if s not in ordered_strategies:
            ordered_strategies.append(s)

    for strat in ordered_strategies:
        single_req = PlaygroundRequest(
            query=req.query,
            strategy=strat,
            corpus_mode=req.corpus_mode,
            corpus_doc_ids=req.corpus_doc_ids,
            document_text=req.document_text,
            qdrant_collection=req.qdrant_collection,
            chunk_max_tokens=req.chunk_max_tokens,
            top_k=req.top_k,
            embedding_model=req.embedding_model,
            provider=provider_used if llm is None else req.provider,
            model=model_used if llm is None else req.model,
            enable_fallback=req.enable_fallback or auto_requested,
            fallback_providers=req.fallback_providers,
            temperature=req.temperature,
            max_tokens=req.max_tokens,
            timeout_s=req.timeout_s,
            advanced=req.advanced,
            modular=req.modular.model_copy(update={"embedding_model": req.embedding_model}),
            graph=req.graph,
            agentic=req.agentic,
        )
        res = run_strategy(
            single_req,
            llm=llm,
            embeddings=embeddings,
            sparse_embeddings=sparse_embeddings,
            encoder=encoder,
            client=client,
            graph_cache_dir=graph_cache_dir,
        )
        results.append(res)
        corpus_label = corpus_label or res.corpus_label
        rows.append(
            ComparisonRow(
                strategy=res.strategy,
                strategy_name=res.strategy_name,
                ok=(res.error is None),
                error=res.error,
                provider_used=res.provider_used,
                model_used=res.model_used,
                retriever_mode=res.retriever_mode,
                chunks_count=len(res.retrieved_chunks),
                context_chars=res.context_chars,
                context_tokens_approx=res.context_tokens_approx,
                retrieval_latency_ms=res.retrieval_latency_ms,
                total_latency_ms=res.total_latency_ms,
                llm_calls=res.usage.llm_calls,
                total_tokens=res.usage.total_tokens,
                estimated_cost_usd=res.usage.estimated_cost_usd,
                recall_at_k=res.metrics.recall_at_k,
                mrr=res.metrics.mrr,
                ndcg_at_k=res.metrics.ndcg_at_k,
                doc_recall_at_k=res.metrics.doc_recall_at_k,
                doc_mrr=res.metrics.doc_mrr,
                doc_ndcg_at_k=res.metrics.doc_ndcg_at_k,
                metrics_available=res.metrics.available,
            )
        )

    return CompareResponse(
        query=req.query,
        corpus_label=corpus_label,
        embedding_model=req.embedding_model,
        provider_used=provider_used,
        model_used=model_used,
        top_k=req.top_k,
        shared_settings_note=(
            "All compared strategies shared the same corpus, question, embedding model, "
            "generator model, top-K, temperature, and max_tokens. Retrieval ranking metrics "
            "(Recall@K, MRR, nDCG) are reported separately; answer quality is NOT scored here."
        ),
        rows=rows,
        results=results,
    )


def get_modular_options() -> dict[str, list[dict[str, str]]]:
    return {
        "retrievers": [
            {"id": "dense", "label": "Dense Cosine (Qdrant)"},
            {"id": "mmr", "label": "MMR (Diverse Dense)"},
            {"id": "hybrid_rrf", "label": "Hybrid Dense + BM25 (Client RRF)"},
        ],
        "query_transforms": [
            {"id": "none", "label": "None (Original Question)"},
            {"id": "rewrite", "label": "Query Rewrite (LLM)"},
            {"id": "decompose", "label": "Query Decomposition (Exp 05 SubQuestions)"},
            {"id": "hyde", "label": "HyDE (Hypothetical Document Embedding)"},
        ],
        "rerankers": [
            {"id": "none", "label": "None"},
            *[{"id": m["id"], "label": m["label"]} for m in SUPPORTED_RERANKER_MODELS],
        ],
        "context_builders": [
            {"id": "standard", "label": "Standard Formatted Passages"},
            {"id": "compressed", "label": "Extractive Sentence Compression (0 LLM cost)"},
            {"id": "neighbor_window", "label": "Neighbor Window (±1 chunk)"},
        ],
    }
