"""retrieval.prefetch_k: hybrid branch depth before RRF, cut back to top_k."""

from __future__ import annotations

import pytest
from langchain_core.documents import Document
from langchain_qdrant import SparseEmbeddings
from langchain_qdrant.sparse_embeddings import SparseVector

from archagenticrag.evaluation.config import load_config
from archagenticrag.evaluation.retrieval_trace import RetrievalRecorder
from archagenticrag.graphs.basic_rag import make_retriever
from archagenticrag.rag.rerank import KeepTopN
from archagenticrag.rag.settings import SettingsError, parse_settings
from archagenticrag.rag.vector_store import index_documents, open_store

from .conftest import BASELINE_CONFIG


class WordSparse(SparseEmbeddings):
    def _one(self, text: str) -> SparseVector:
        ids = sorted({sum(map(ord, w)) for w in text.lower().split()})
        return SparseVector(indices=ids, values=[1.0] * len(ids))

    def embed_documents(self, texts):
        return [self._one(t) for t in texts]

    def embed_query(self, text):
        return self._one(text)


def hybrid(system: dict, **retrieval) -> dict:
    system["retrieval"].update(
        mode="hybrid", fusion="rrf", sparse={"provider": "local", "model": "Qdrant/bm25", "modifier": "idf"}, top_k=2
    )
    system["retrieval"].update(retrieval)
    return system


@pytest.mark.parametrize(
    "retrieval",
    [{"prefetch_k": 2}, {"prefetch_k": 10, "candidate_k": 10}],
)
def test_invalid_prefetch_k(system, retrieval):
    with pytest.raises(SettingsError):
        parse_settings(hybrid(system, **retrieval))


def test_prefetch_k_needs_hybrid(system):
    system["retrieval"]["prefetch_k"] = 20
    with pytest.raises(SettingsError):
        parse_settings(system)


def test_unset_prefetch_k_keeps_search_depth_and_baseline_fingerprint(system):
    assert parse_settings(system).retrieval.search_kwargs() == {"k": 4}
    assert load_config(BASELINE_CONFIG).fingerprint() == "63bf3b5f990cc9e5"


def test_retrieves_deep_then_keeps_top_k(system, memory_client, fake_embeddings):
    settings = parse_settings(hybrid(system, prefetch_k=5))
    docs = [
        Document(page_content=f"walrus operator note {i}", metadata={"doc_id": "d", "chunk_id": f"d#{i:03d}"})
        for i in range(8)
    ]
    sparse = WordSparse()
    index_documents(memory_client, settings, fake_embeddings, docs, {}, sparse_embeddings=sparse)
    store, _ = open_store(memory_client, settings, fake_embeddings, sparse)
    recorder = RetrievalRecorder()

    found = make_retriever(store, settings).invoke("walrus operator", config={"callbacks": [recorder]})

    stages = {call["retrieval_stage"]: call for call in recorder.calls}
    assert len(found) == 2
    assert "candidate" not in stages  # benchmark.py reads that stage as a reranker pool
    assert len(stages["prefetch"]["results"]) == 5
    assert [d.metadata["chunk_id"] for d in found] == [h["chunk_id"] for h in stages["prefetch"]["results"][:2]]


def test_keep_top_n_preserves_order():
    docs = [Document(page_content=str(i)) for i in range(3)]
    assert KeepTopN(top_n=2).compress_documents(docs, "q") == docs[:2]
