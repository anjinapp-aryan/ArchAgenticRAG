"""Interactive RAG Learning Playground built directly on ArchAgenticRAG components.

Demonstrates five RAG architectures without duplicating ingestion, retrieval,
provider registry, or ir-measures evaluation infrastructure:
  1. Naive RAG (delegates to ``archagenticrag.graphs.basic_rag``)
  2. Advanced RAG (hybrid RRF + cross-encoder reranking + optional context mode)
  3. Modular RAG (user-configurable retriever, embedding, transform, reranker, context, generator)
  4. Graph RAG (lightweight cached NetworkX entity/relationship graph + traversal)
  5. Agentic RAG (bounded LangGraph analyze -> select -> retrieve -> grade -> rewrite loop)
"""

from __future__ import annotations

__all__ = [
    "StrategyId",
    "PlaygroundRequest",
    "PlaygroundResponse",
    "CompareRequest",
    "CompareResponse",
    "run_strategy",
    "compare_strategies",
]

from archagenticrag.playground.schemas import (
    CompareRequest,
    CompareResponse,
    PlaygroundRequest,
    PlaygroundResponse,
    StrategyId,
)
from archagenticrag.playground.strategies import compare_strategies, run_strategy
