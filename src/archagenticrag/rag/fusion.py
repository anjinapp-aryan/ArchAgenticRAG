"""Client-side hybrid fusion with an explicit tie order (``retrieval.fusion: client_rrf``).

Qdrant's server-side RRF leaves chunks with equal fused scores in an order the caller cannot
choose, and a server and the in-memory store choose differently (docs/REPRODUCIBILITY-EXP02.md).
Here the two branches are separate Qdrant searches and the fusion is LangChain's
``EnsembleRetriever`` (weighted reciprocal rank fusion, MIT). The tie order is:

1. within a branch: higher score first, then smaller ``chunk_id``;
2. after fusion: ``EnsembleRetriever`` keeps first appearance, so the dense list's order comes
   first, then the sparse list's.

Both rules apply to scores that are equal as floating point numbers. At some depths and weights
two mathematically equal sums differ in the last bit and are ordered by that bit instead; the
result is still the same on every run. A branch tie group longer than ``TIE_MARGIN`` past the cut
would still be cut by the store.

``EnsembleRetriever`` scores ``weight / (rank + c)`` with rank starting at 1; ``c=1`` gives the
same ranking as Qdrant's default RRF (``1 / (rank0 + 2)``).
"""

from __future__ import annotations

from typing import Any

from langchain_core.callbacks import CallbackManagerForRetrieverRun
from langchain_core.documents import Document
from langchain_core.retrievers import BaseRetriever

RRF_C = 1
# Extra hits fetched per branch so that a tie at the branch cut is resolved here, not by the store.
TIE_MARGIN = 16


class OrderedBranch(BaseRetriever):
    """Top ``k`` of one vector store search, ordered by (-score, chunk_id)."""

    store: Any
    k: int

    def _get_relevant_documents(self, query: str, *, run_manager: CallbackManagerForRetrieverRun) -> list[Document]:
        hits = self.store.similarity_search_with_score(query, k=self.k + TIE_MARGIN)
        hits.sort(key=lambda hit: (-hit[1], hit[0].metadata["chunk_id"]))
        return [document for document, _ in hits[: self.k]]


def client_rrf_retriever(store: Any, k: int, dense_weight: float = 0.5) -> BaseRetriever:
    """The ``k`` best of dense and sparse (each ``k`` deep) from a hybrid collection."""
    from langchain_classic.retrievers import ContextualCompressionRetriever, EnsembleRetriever
    from langchain_qdrant import QdrantVectorStore, RetrievalMode

    from archagenticrag.rag.rerank import KeepTopN

    shared = {"client": store.client, "collection_name": store.collection_name, "validate_collection_config": False}
    dense = QdrantVectorStore(embedding=store.embeddings, vector_name=store.vector_name, **shared)
    sparse = QdrantVectorStore(
        retrieval_mode=RetrievalMode.SPARSE,
        sparse_embedding=store.sparse_embeddings,
        sparse_vector_name=store.sparse_vector_name,
        **shared,
    )
    # The parts carry their own stage, so a caller's "candidate" label stays on the fused list only
    # (benchmark.py reads the first "candidate" call as the reranker's pool).
    inner = {"retrieval_stage": "fusion_part"}
    fused = EnsembleRetriever(
        metadata=inner,
        retrievers=[OrderedBranch(store=dense, k=k, metadata=inner), OrderedBranch(store=sparse, k=k, metadata=inner)],
        weights=[dense_weight, 1 - dense_weight],
        c=RRF_C,
        id_key="chunk_id",
    )
    return ContextualCompressionRetriever(base_compressor=KeepTopN(top_n=k), base_retriever=fused)
