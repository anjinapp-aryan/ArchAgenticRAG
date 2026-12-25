"""Strict settings for the RAG system, parsed from the ``system`` section of a config.

The evaluation config keeps ``retrieval`` and ``chunking`` as free-form dicts. This
module is where they are validated, so a typo fails at graph build time, not mid-run.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from archagenticrag.providers import PROVIDERS, ProviderStrategy


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LLMSettings(_Strict):
    provider: str
    model: str = Field(min_length=1)
    temperature: float | None = Field(default=None, ge=0, le=2)

    @field_validator("provider")
    @classmethod
    def _known(cls, value: str) -> str:
        if value not in PROVIDERS:
            raise ValueError(f"unknown LLM provider {value!r}; known: {sorted(PROVIDERS)}")
        return value


class EmbeddingSettings(_Strict):
    # "local" = FastEmbed (ONNX, runs on CPU, no API key, no server).
    provider: Literal["local"]
    model: str = Field(min_length=1)
    temperature: None = None  # accepted for config symmetry, never used


class QdrantSettings(_Strict):
    url: str = "http://localhost:6333"
    collection: str = Field(pattern=r"^[A-Za-z0-9_-]+$")
    api_key_env: str | None = None  # only for a secured / cloud Qdrant


class SparseSettings(_Strict):
    """Experiment 02 sparse branch: FastEmbed BM25 term weights; Qdrant applies IDF at query time."""

    provider: Literal["local"] = "local"  # FastEmbed SparseTextEmbedding, CPU, no key
    model: Literal["Qdrant/bm25"] = "Qdrant/bm25"
    modifier: Literal["idf"] = "idf"  # required by Qdrant/bm25 (fastembed Bm25 docstring)


class RetrievalSettings(_Strict):
    # "dense" = the baseline. "hybrid" = Experiment 02: dense + BM25, each branch limited to top_k,
    # fused by Qdrant RRF to top_k (langchain-qdrant RetrievalMode.HYBRID).
    mode: Literal["dense", "hybrid"] = "dense"
    sparse: SparseSettings | None = None  # hybrid only
    # hybrid only. "rrf" = Qdrant FusionQuery(Fusion.RRF); "client_rrf" = rag.fusion, explicit tie order.
    fusion: Literal["rrf", "client_rrf"] | None = None
    dense_weight: float | None = Field(default=None, gt=0, lt=1)  # client_rrf only; None = 0.5
    # Chunks before and after each retrieved chunk that are added to the context (rag.window).
    neighbor_window: int | None = Field(default=None, ge=1, le=3)
    top_k: int = Field(ge=1, le=50)  # chunks the generator receives
    # Experiment 03: candidates fetched before reranking down to top_k. Only with system.reranker.
    candidate_k: int | None = Field(default=None, ge=1, le=200)
    # Hybrid only: depth of each branch before RRF, cut to top_k afterwards. None = top_k (Experiment 02).
    prefetch_k: int | None = Field(default=None, ge=1, le=200)
    # "similarity" = dense top-k (the baseline). "mmr" = maximal marginal relevance, used only by
    # the Phase 3.1 control B2 (docs/PHASE-3.1-DESIGN.md).
    search_type: Literal["similarity", "mmr"] = "similarity"
    # Note: do NOT expose lambda_mult naively — langchain-qdrant==1.1.0 forwards it directly to
    # Qdrant's Mmr(diversity=lambda_mult), where qdrant-client interprets lambda_ = 1.0 - diversity.
    # At the default 0.5 both interpretations agree (1.0 - 0.5 == 0.5), so control B2 is unaffected.
    fetch_k: int | None = Field(default=None, ge=1, le=200)  # MMR candidate pool; MMR only
    embedding_dimension: int = Field(ge=1)
    qdrant: QdrantSettings

    @model_validator(mode="after")
    def _hybrid_needs_sparse_and_fusion(self) -> RetrievalSettings:
        if self.mode == "hybrid":
            if self.sparse is None or self.fusion is None:
                raise ValueError("retrieval.mode 'hybrid' needs retrieval.sparse and retrieval.fusion")
            if self.search_type != "similarity":
                raise ValueError("retrieval.mode 'hybrid' supports only search_type 'similarity'")
        elif self.sparse is not None or self.fusion is not None:
            raise ValueError("retrieval.sparse and retrieval.fusion are only used with mode 'hybrid'")
        return self

    @model_validator(mode="after")
    def _fetch_k_only_for_mmr(self) -> RetrievalSettings:
        if self.search_type == "mmr":
            if self.fetch_k is None or self.fetch_k < self.top_k:
                raise ValueError("search_type 'mmr' needs fetch_k >= top_k")
        elif self.fetch_k is not None:
            raise ValueError("fetch_k is only used with search_type 'mmr'")
        return self

    @model_validator(mode="after")
    def _dense_weight_only_for_client_rrf(self) -> RetrievalSettings:
        if self.dense_weight is not None and self.fusion != "client_rrf":
            raise ValueError("retrieval.dense_weight is only used with fusion 'client_rrf'")
        return self

    @model_validator(mode="after")
    def _prefetch_k_only_for_hybrid(self) -> RetrievalSettings:
        if self.prefetch_k is None:
            return self
        if self.mode != "hybrid" or self.prefetch_k <= self.top_k:
            raise ValueError("retrieval.prefetch_k needs mode 'hybrid' and prefetch_k > top_k")
        if self.candidate_k is not None:
            raise ValueError("retrieval.prefetch_k cannot be combined with candidate_k (the reranker's pool)")
        return self

    def search_kwargs(self) -> dict[str, int]:
        kwargs = {"k": self.candidate_k or self.prefetch_k or self.top_k}
        if self.search_type == "mmr":
            kwargs["fetch_k"] = self.fetch_k
        return kwargs


class RerankerSettings(_Strict):
    """Experiment 03 cross-encoder: FastEmbed ``TextCrossEncoder``, CPU, no key."""

    provider: Literal["local"]
    model: str = Field(min_length=1)
    temperature: None = None  # accepted for config symmetry, never used


class ChunkingSettings(_Strict):
    strategy: Literal["docling_hybrid"] = "docling_hybrid"
    tokenizer: str = Field(min_length=1)  # Hugging Face tokenizer id; should match the embedding model
    max_tokens: int = Field(ge=32, le=8192)
    merge_peers: bool = True


class DecompositionSettings(_Strict):
    """Phase 3.1 query decomposition (docs/PHASE-3.1-DESIGN.md)."""

    max_sub_questions: int = Field(default=3, ge=1, le=3)  # includes the original question
    max_context_chunks: int = Field(default=8, ge=1, le=50)  # cap after the merge


class RAGSettings(_Strict):
    generator: LLMSettings
    embedding: EmbeddingSettings
    reranker: RerankerSettings | None = None  # Experiment 03; Basic RAG has none
    retrieval: RetrievalSettings
    chunking: ChunkingSettings
    decomposition: DecompositionSettings | None = None  # Phase 3.1 graph only
    provider_strategy: ProviderStrategy | None = None  # generator provider pool; None = single provider

    @model_validator(mode="after")
    def _no_window_with_decomposition(self) -> RAGSettings:
        # The merge caps the context, so the first query's neighbours would push out sub-question hits.
        if self.decomposition is not None and self.retrieval.neighbor_window is not None:
            raise ValueError("retrieval.neighbor_window is not supported with system.decomposition")
        return self

    @model_validator(mode="after")
    def _max_context_chunks_covers_top_k(self) -> RAGSettings:
        if self.decomposition is not None and self.decomposition.max_context_chunks < self.retrieval.top_k:
            raise ValueError("decomposition.max_context_chunks must be >= retrieval.top_k")
        return self

    @model_validator(mode="after")
    def _candidate_k_only_with_reranker(self) -> RAGSettings:
        retrieval = self.retrieval
        if self.reranker is None:
            if retrieval.candidate_k is not None:
                raise ValueError("retrieval.candidate_k is only used with system.reranker")
            return self
        if retrieval.candidate_k is None or retrieval.candidate_k <= retrieval.top_k:
            raise ValueError("system.reranker needs retrieval.candidate_k > retrieval.top_k")
        if retrieval.search_type != "similarity":
            raise ValueError("system.reranker supports only search_type 'similarity'")
        return self


class SettingsError(ValueError):
    pass


def parse_settings(system: dict[str, Any]) -> RAGSettings:
    try:
        return RAGSettings.model_validate(system)
    except ValidationError as exc:
        raise SettingsError(f"invalid RAG system settings:\n{exc}") from exc
