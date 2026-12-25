"""client_rrf (explicit tie order, weights) and neighbour-window expansion."""

from __future__ import annotations

import copy

import pytest
from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings

from archagenticrag.evaluation.config import load_config
from archagenticrag.evaluation.retrieval_trace import RetrievalRecorder
from archagenticrag.graphs.basic_rag import make_retriever
from archagenticrag.rag.settings import SettingsError, parse_settings
from archagenticrag.rag.vector_store import index_documents, open_store
from archagenticrag.rag.window import neighbor_ids

from .conftest import BASELINE_CONFIG
from .test_prefetch_k import WordSparse, hybrid


class TableEmbeddings(Embeddings):
    """Vectors by text, so the dense ranking is chosen by the test."""

    def __init__(self, table: dict[str, float]):
        self.table = table  # text -> cosine with the query

    def _vector(self, cosine: float) -> list[float]:
        return [cosine, (1 - cosine**2) ** 0.5] + [0.0] * 382

    def embed_documents(self, texts):
        return [self._vector(self.table.get(t, 0.0)) for t in texts]

    def embed_query(self, text):
        return self._vector(1.0)


# Dense order a, b, c, d. Only c and d share a word with the query (equal BM25-like scores).
TEXTS = {"a": "alpha", "b": "beta", "c": "walrus gamma", "d": "walrus delta"}
COSINE = {"alpha": 0.9, "beta": 0.8, "walrus gamma": 0.7, "walrus delta": 0.6}


def build(system, memory_client, order, **retrieval):
    settings = parse_settings(hybrid(system, fusion="client_rrf", **retrieval))
    docs = [
        Document(page_content=TEXTS[key], metadata={"doc_id": "d", "chunk_id": f"d#{'abcd'.index(key):03d}"})
        for key in order
    ]
    embeddings, sparse = TableEmbeddings(COSINE), WordSparse()
    index_documents(memory_client, settings, embeddings, docs, {}, sparse_embeddings=sparse)
    store, _ = open_store(memory_client, settings, embeddings, sparse)
    return make_retriever(store, settings)


def ids(documents):
    return [int(d.metadata["chunk_id"].split("#")[1]) for d in documents]


@pytest.mark.parametrize("order", ["abcd", "dcba", "cadb"])
def test_ties_resolve_the_same_way_for_any_insertion_order(system, memory_client, order):
    # top_k 2: dense = a, b; sparse = c, d (equal scores, smaller chunk_id first).
    # a ties c and b ties d after fusion; the dense hit goes first.
    retriever = build(system, memory_client, order, top_k=2)
    assert ids(retriever.invoke("walrus")) == [0, 2]


def test_dense_weight_changes_the_ranking(system, memory_client):
    mostly_dense = build(system, memory_client, "abcd", top_k=2, dense_weight=0.9)
    assert ids(mostly_dense.invoke("walrus")) == [0, 1]


def test_neighbor_window_appends_adjacent_chunks_after_the_hits(system, memory_client):
    retriever = build(system, memory_client, "abcd", top_k=2, neighbor_window=1)
    found = retriever.invoke("walrus")
    # hits: dense {a, b} + sparse {c, d} cut to 2 = a, c; neighbours of a = b, of c = d
    assert ids(found) == [0, 2, 1, 3]
    assert [d.metadata.get("neighbor_of") for d in found] == [None, None, "d#000", "d#002"]


def test_only_the_fused_list_is_the_reranker_candidate_stage(system, memory_client):
    class Encoder:
        def rerank(self, query, documents):
            return [float(len(d)) for d in documents]

    system["reranker"] = {"provider": "local", "model": "fake"}
    settings = parse_settings(hybrid(system, fusion="client_rrf", candidate_k=4))
    docs = [Document(page_content=TEXTS[k], metadata={"doc_id": "d", "chunk_id": f"d#{i:03d}"}) for i, k in enumerate("abcd")]
    embeddings, sparse = TableEmbeddings(COSINE), WordSparse()
    index_documents(memory_client, settings, embeddings, docs, {}, sparse_embeddings=sparse)
    store, _ = open_store(memory_client, settings, embeddings, sparse)
    recorder = RetrievalRecorder()

    make_retriever(store, settings, Encoder()).invoke("walrus", config={"callbacks": [recorder]})

    candidates = [c for c in recorder.calls if c["retrieval_stage"] == "candidate"]
    assert len(candidates) == 1
    assert len(candidates[0]["results"]) == 4  # the fused list, not the 2-hit sparse branch


def test_window_is_rejected_with_decomposition(system):
    system["decomposition"] = {}
    system["retrieval"]["neighbor_window"] = 1
    with pytest.raises(SettingsError, match="decomposition"):
        parse_settings(system)


def test_neighbor_ids():
    assert neighbor_ids("pep-0008#004", 1) == ["pep-0008#003", "pep-0008#005"]
    assert neighbor_ids("pep-0008#000", 2) == ["pep-0008#001", "pep-0008#002"]
    with pytest.raises(ValueError):
        neighbor_ids("no-index", 1)


@pytest.mark.parametrize("retrieval", [{"dense_weight": 0.7}, {"neighbor_window": 4}, {"fusion": "client_rrf", "dense_weight": 1}])
def test_invalid_settings(system, retrieval):
    with pytest.raises(SettingsError):
        parse_settings(hybrid(copy.deepcopy(system), **retrieval))


def test_new_settings_leave_the_baseline_fingerprint_alone():
    assert load_config(BASELINE_CONFIG).fingerprint() == "63bf3b5f990cc9e5"
