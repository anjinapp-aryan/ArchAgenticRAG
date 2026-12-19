from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator

StrategyId = Literal["naive", "hybrid", "adaptive", "self_rag"]


class PipelineInfo(BaseModel):
    id: StrategyId
    name: str
    description: str
    flashrag_class: str
    retrieval_mode: str


class SimulateRequest(BaseModel):
    query: str = Field(
        min_length=1,
        max_length=2000,
        description="User question to run through the selected RAG pipeline.",
    )
    strategy: StrategyId = "naive"
    chunk_size: int = Field(default=500, ge=64, le=4096)
    chunk_overlap: int = Field(default=50, ge=0, le=1024)
    top_k: int = Field(default=3, ge=1, le=20)
    document_text: str | None = Field(default=None, max_length=200_000)
    provider: str | None = Field(default=None, max_length=64)
    model: str | None = Field(default=None, max_length=128)
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    max_tokens: int = Field(default=512, ge=1, le=4096)
    use_qdrant: bool = False
    qdrant_collection: str | None = Field(
        default=None,
        max_length=128,
        pattern=r"^[A-Za-z0-9_-]+$",
    )

    @model_validator(mode="after")
    def _overlap_below_chunk_size(self) -> SimulateRequest:
        if self.chunk_overlap >= self.chunk_size:
            raise ValueError("chunk_overlap must be smaller than chunk_size")
        return self


class ChunkItem(BaseModel):
    index: int
    id: str
    text: str
    source: str = "document"
    score: float = 0.0
    dense_score: float | None = None
    bm25_score: float | None = None
    is_retrieved: bool = False


class UmapPoint(BaseModel):
    index: int
    x: float
    y: float
    title: str
    is_retrieved: bool = False
    score: float = 0.0


class UmapData(BaseModel):
    query: UmapPoint
    chunks: list[UmapPoint]


class TraceStep(BaseModel):
    step: str
    status: Literal["completed", "skipped", "retried"] = "completed"
    detail: str


class SimulateResponse(BaseModel):
    strategy: StrategyId
    query: str
    answer: str
    prompt: str
    chunks: list[ChunkItem]
    retrieved_chunks: list[ChunkItem]
    umap: UmapData
    trace: list[TraceStep]
    provider_used: str
    model_used: str
    latency_ms: float
