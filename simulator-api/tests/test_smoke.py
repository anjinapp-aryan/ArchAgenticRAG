"""End-to-end smoke tests for the FastAPI + FlashRAG simulator bridge."""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

import httpx
import numpy as np

# Ensure simulator-api/ is importable regardless of cwd
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.main import app
from app.pipelines import run_simulation
from app.retrieval import _DEFAULT_COLLECTION, InMemoryFlashRetriever
from app.schemas import SimulateRequest


class _FakeEmbedder:
    """Deterministic embedding stub for fast offline tests."""

    def embed(self, texts: list[str]):
        vecs = []
        for t in texts:
            low = t.lower()
            v = np.array(
                [
                    float(low.count("bm25") + low.count("sparse") + low.count("hybrid")),
                    float(low.count("dense") + low.count("vector") + low.count("semantic")),
                    float(low.count("self") + low.count("reflect") + low.count("critique")),
                    float(low.count("adaptive") + low.count("route") + low.count("query")),
                    float(len(low) % 17 + 1) * 0.05,
                    1.0,
                ],
                dtype=np.float32,
            )
            vecs.append(v / (np.linalg.norm(v) + 1e-12))
        return vecs


class _FakeGenerator:
    provider = "test-stub"
    model_name = "stub-rag-model"

    def generate(self, input_list, **params):
        outputs = []
        for prompt in input_list:
            text = str(prompt)
            if "Classify whether this question needs document retrieval" in text:
                outputs.append("MULTI")
            elif "Rewrite this question into a concise" in text:
                outputs.append("hybrid bm25 dense retrieval")
            elif "Is the following passage relevant" in text:
                outputs.append("YES")
            elif "Is the answer fully supported" in text:
                outputs.append("SUPPORTED")
            else:
                outputs.append("Simulated answer grounded in retrieved passages.")
        return outputs


SAMPLE_DOC = (
    "Dense retrieval encodes documents and queries into continuous vectors using neural embedders.\n\n"
    "Sparse retrieval such as BM25s matches exact keywords using term frequency and inverse document frequency.\n\n"
    "Hybrid retrieval combines BM25 sparse scores and dense cosine scores via Reciprocal Rank Fusion (RRF).\n\n"
    "Adaptive-RAG routes simple queries directly and complex queries through multi-step retrieval.\n\n"
    "Self-RAG grades retrieved passages for relevance and checks factual grounding after generation.\n\n"
    "UMAP projects high-dimensional embeddings into 2D coordinates so engineers can inspect neighborhoods."
)


async def _asgi_request(method: str, path: str, **kwargs) -> httpx.Response:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        return await client.request(method, path, **kwargs)


def test_health_and_pipelines_endpoint():
    r_health = asyncio.run(_asgi_request("GET", "/health"))
    assert r_health.status_code == 200
    assert r_health.json() == {"status": "ok"}

    r_pipes = asyncio.run(_asgi_request("GET", "/api/pipelines"))
    assert r_pipes.status_code == 200
    ids = [p["id"] for p in r_pipes.json()]
    assert {"naive", "hybrid", "adaptive", "self_rag"}.issubset(set(ids))


def test_simulate_all_strategies_offline(monkeypatch):
    import app.pipelines as pipelines_mod

    monkeypatch.setattr(pipelines_mod, "get_dense_embedder", lambda *a, **kw: _FakeEmbedder())
    monkeypatch.setattr(
        pipelines_mod,
        "resolve_provider",
        lambda provider=None, model=None: ("test-stub", None, "not-needed", "stub-rag-model"),
    )
    monkeypatch.setattr(pipelines_mod, "ChatTextGenerator", lambda **kw: _FakeGenerator())

    for strategy in ("naive", "hybrid", "adaptive", "self_rag"):
        resp = asyncio.run(
            _asgi_request(
                "POST",
                "/api/simulate",
                json={
                    "query": "How does hybrid BM25 and dense retrieval work?",
                    "strategy": strategy,
                    "chunk_size": 140,
                    "chunk_overlap": 20,
                    "top_k": 3,
                    "document_text": SAMPLE_DOC,
                },
            )
        )
        assert resp.status_code == 200, f"{strategy} failed: {resp.text}"
        data = resp.json()
        assert data["strategy"] == strategy
        assert data["answer"] == "Simulated answer grounded in retrieved passages."
        assert len(data["retrieved_chunks"]) == 3
        assert len(data["chunks"]) >= 5
        assert len(data["umap"]["chunks"]) == len(data["chunks"])
        assert "x" in data["umap"]["query"] and "y" in data["umap"]["query"]
        assert len(data["trace"]) >= 2
        assert "Question:" in data["prompt"]


def test_simulate_validation_rejects_bad_overlap():
    resp = asyncio.run(
        _asgi_request(
            "POST",
            "/api/simulate",
            json={
                "query": "test",
                "strategy": "naive",
                "chunk_size": 100,
                "chunk_overlap": 100,
            },
        )
    )
    assert resp.status_code == 422


def test_run_simulation_direct_with_flashrag_pipeline():
    req = SimulateRequest(
        query="What does UMAP project?",
        strategy="hybrid",
        chunk_size=140,
        chunk_overlap=20,
        top_k=2,
        document_text=SAMPLE_DOC,
    )
    res = run_simulation(req, embedder=_FakeEmbedder(), generator=_FakeGenerator())
    assert res.strategy == "hybrid"
    assert len(res.retrieved_chunks) == 2
    assert any(c.bm25_score and c.bm25_score > 0 for c in res.retrieved_chunks)


def test_default_collection_matches_baseline():
    assert _DEFAULT_COLLECTION == "peps_v1_bge_small_docling_480"


def test_adaptive_direct_returns_empty_retrieved_evidence():
    class _DirectGenerator(_FakeGenerator):
        def generate(self, input_list, **params):
            outputs = []
            for prompt in input_list:
                text = str(prompt)
                if "Classify whether this question needs document retrieval" in text:
                    outputs.append("DIRECT")
                else:
                    outputs.append("Direct answer without retrieval.")
            return outputs

    req = SimulateRequest(
        query="Say hello briefly.",
        strategy="adaptive",
        chunk_size=140,
        chunk_overlap=20,
        top_k=3,
        document_text=SAMPLE_DOC,
    )
    res = run_simulation(req, embedder=_FakeEmbedder(), generator=_DirectGenerator())
    assert res.retrieved_chunks == []
    assert all(not c.is_retrieved for c in res.chunks)
    assert all(not p.is_retrieved for p in res.umap.chunks)
    assert any(step.step == "retrieve" and step.status == "skipped" for step in res.trace)


def test_adaptive_multi_preserves_original_question_in_prompt():
    original_question = "Compare how dense vectors and sparse lexical scoring differ in practice?"
    rewritten_query = "dense vector bm25 sparse rrf comparison"

    class _MultiGenerator(_FakeGenerator):
        def generate(self, input_list, **params):
            outputs = []
            for prompt in input_list:
                text = str(prompt)
                if "Classify whether this question needs document retrieval" in text:
                    outputs.append("MULTI")
                elif "Rewrite this question into a concise" in text:
                    outputs.append(rewritten_query)
                else:
                    outputs.append("Comparative answer.")
            return outputs

    req = SimulateRequest(
        query=original_question,
        strategy="adaptive",
        chunk_size=140,
        chunk_overlap=20,
        top_k=3,
        document_text=SAMPLE_DOC,
    )
    res = run_simulation(req, embedder=_FakeEmbedder(), generator=_MultiGenerator())
    assert f"Question: {original_question}" in res.prompt
    assert rewritten_query not in res.prompt
    rewrite_steps = [s for s in res.trace if s.step == "rewrite"]
    assert len(rewrite_steps) == 1
    assert original_question in rewrite_steps[0].detail
    assert rewritten_query in rewrite_steps[0].detail


def test_self_rag_excludes_rejected_chunks_and_tracks_retry(monkeypatch):
    # Case 1: Reject the first graded passage; verify it is excluded everywhere.
    rejected_passage: list[str] = []

    class _RejectFirstGenerator(_FakeGenerator):
        def __init__(self):
            self._grade_calls = 0

        def generate(self, input_list, **params):
            outputs = []
            for prompt in input_list:
                text = str(prompt)
                if "Is the following passage relevant" in text:
                    self._grade_calls += 1
                    if self._grade_calls == 1:
                        rejected_passage.append(text.split("Passage: ", 1)[1])
                        outputs.append("NO")
                    else:
                        outputs.append("YES")
                elif "Is the answer fully supported" in text:
                    outputs.append("SUPPORTED")
                else:
                    outputs.append("Grounded answer.")
            return outputs

    req = SimulateRequest(
        query="How does hybrid BM25 and dense retrieval work?",
        strategy="self_rag",
        chunk_size=140,
        chunk_overlap=20,
        top_k=3,
        document_text=SAMPLE_DOC,
    )
    res = run_simulation(req, embedder=_FakeEmbedder(), generator=_RejectFirstGenerator())
    assert len(res.retrieved_chunks) == 2
    assert len(rejected_passage) == 1
    rejected_chunk = next(c for c in res.chunks if c.text == rejected_passage[0])
    assert not rejected_chunk.is_retrieved
    assert rejected_chunk.id not in {c.id for c in res.retrieved_chunks}
    assert rejected_chunk.text not in res.prompt
    assert {p.index for p in res.umap.chunks if p.is_retrieved} == {c.index for c in res.retrieved_chunks}
    grade_step = next(s for s in res.trace if s.step == "grade_relevance")
    assert f"Rejected: {rejected_chunk.id}" in grade_step.detail

    # Case 2: UNSUPPORTED triggers retry; trace records retry_q and display reflects retried docs.
    orig_batch_search = InMemoryFlashRetriever.batch_search
    seen_queries: list[str] = []

    def _recording_batch_search(self, query, num=None, return_score=False):
        seen_queries.extend(query)
        results, scores = orig_batch_search(self, query, num=num, return_score=True)
        if any("key details" in q for q in query):
            k = min(num or self.topk, len(self.docs))
            tail_indices = list(range(len(self.docs) - k, len(self.docs)))
            forced_docs = []
            forced_scores = []
            for idx in tail_indices:
                item = dict(self.docs[idx])
                item["index"] = idx
                item["score"] = float(self.last_final_scores[idx])
                item["dense_score"] = float(self.last_dense_scores[idx])
                item["bm25_score"] = float(self.last_bm25_scores[idx])
                forced_docs.append(item)
                forced_scores.append(float(self.last_final_scores[idx]))
            results = [forced_docs]
            scores = [forced_scores]
        return (results, scores) if return_score else results

    monkeypatch.setattr(InMemoryFlashRetriever, "batch_search", _recording_batch_search)

    class _RetryGenerator(_FakeGenerator):
        def generate(self, input_list, **params):
            outputs = []
            for prompt in input_list:
                text = str(prompt)
                if "Is the following passage relevant" in text:
                    outputs.append("YES")
                elif "Is the answer fully supported" in text:
                    outputs.append("UNSUPPORTED")
                else:
                    outputs.append("Retried grounded answer.")
            return outputs

    res_retry = run_simulation(req, embedder=_FakeEmbedder(), generator=_RetryGenerator())
    expected_retry_q = f"{req.query} key details"
    assert expected_retry_q in seen_queries
    critique_step = next(s for s in res_retry.trace if s.step == "self_critique")
    assert critique_step.status == "retried"
    assert expected_retry_q in critique_step.detail
    expected_indices = list(range(len(res_retry.chunks) - 3, len(res_retry.chunks)))
    assert [c.index for c in res_retry.retrieved_chunks] == expected_indices
    assert {c.index for c in res_retry.chunks if c.is_retrieved} == set(expected_indices)
    assert {p.index for p in res_retry.umap.chunks if p.is_retrieved} == set(expected_indices)
    for chunk in res_retry.retrieved_chunks:
        assert chunk.text in res_retry.prompt


def test_tie_order_matches_prompt_and_display():
    class _ConstantEmbedder:
        def embed(self, texts: list[str]):
            return [np.array([1.0, 0.0, 0.0, 0.0], dtype=np.float32) for _ in texts]

    req = SimulateRequest(
        query="zzzzunmatchedtoken",
        strategy="naive",
        chunk_size=140,
        chunk_overlap=20,
        top_k=3,
        document_text=SAMPLE_DOC,
    )
    res = run_simulation(req, embedder=_ConstantEmbedder(), generator=_FakeGenerator())
    assert [c.index for c in res.retrieved_chunks] == [0, 1, 2]
    assert {c.index for c in res.chunks if c.is_retrieved} == {0, 1, 2}
    assert {p.index for p in res.umap.chunks if p.is_retrieved} == {0, 1, 2}

    positions = [res.prompt.index(c.text) for c in res.retrieved_chunks]
    assert positions == sorted(positions)


def test_self_rag_all_rejected_falls_back_to_candidates():
    class _RejectAllGenerator:
        provider = "test-stub"
        model_name = "stub-rag-model"

        def generate(self, input_list, **params):
            outputs = []
            for prompt in input_list:
                text = str(prompt)
                if "Is the following passage relevant" in text:
                    outputs.append("NO")
                elif "Is the answer fully supported" in text:
                    outputs.append("SUPPORTED")
                else:
                    outputs.append("Fallback answer.")
            return outputs

    req = SimulateRequest(
        query="How does hybrid BM25 work?",
        strategy="self_rag",
        chunk_size=140,
        chunk_overlap=20,
        top_k=3,
        document_text=SAMPLE_DOC,
    )
    res = run_simulation(req, embedder=_FakeEmbedder(), generator=_RejectAllGenerator())
    assert len(res.retrieved_chunks) == 3
    assert sum(1 for c in res.chunks if c.is_retrieved) == 3
    assert {p.index for p in res.umap.chunks if p.is_retrieved} == {c.index for c in res.retrieved_chunks}
    grade = next(t for t in res.trace if t.step == "grade_relevance")
    assert "0/3" in grade.detail
    assert "fell back" in grade.detail.lower()
    for ch in res.retrieved_chunks:
        assert ch.text in res.prompt
    for chunk in res.chunks:
        if not chunk.is_retrieved:
            assert chunk.text not in res.prompt


def test_simulate_validation_bounds_and_collection_pattern():
    bad_collection = asyncio.run(
        _asgi_request(
            "POST",
            "/api/simulate",
            json={
                "query": "test",
                "strategy": "naive",
                "qdrant_collection": "../bad collection!",
            },
        )
    )
    assert bad_collection.status_code == 422

    oversized_query = asyncio.run(
        _asgi_request(
            "POST",
            "/api/simulate",
            json={
                "query": "x" * 2001,
                "strategy": "naive",
            },
        )
    )
    assert oversized_query.status_code == 422


def test_simulate_500_redacts_internal_exception(monkeypatch):
    import app.main as main_mod

    def _boom(_req):
        raise ZeroDivisionError("secret-token-leaked-in-traceback")

    monkeypatch.setattr(main_mod, "run_simulation", _boom)
    resp = asyncio.run(
        _asgi_request(
            "POST",
            "/api/simulate",
            json={"query": "hello", "strategy": "naive"},
        )
    )
    assert resp.status_code == 500
    body = resp.json()
    assert "secret-token" not in body["detail"]
    assert body["detail"] == "Simulation failed due to an internal error."


def test_strict_verdict_parsing_adaptive_and_self_rag():
    class _NotDirectGenerator(_FakeGenerator):
        def generate(self, input_list, **params):
            outputs = []
            for prompt in input_list:
                text = str(prompt)
                if "Classify whether this question needs document retrieval" in text:
                    outputs.append("NOT DIRECT, needs lookup")
                else:
                    outputs.append("Grounded answer.")
            return outputs

    req_adaptive = SimulateRequest(
        query="What does UMAP project?",
        strategy="adaptive",
        chunk_size=140,
        chunk_overlap=20,
        top_k=2,
        document_text=SAMPLE_DOC,
    )
    res_adaptive = run_simulation(req_adaptive, embedder=_FakeEmbedder(), generator=_NotDirectGenerator())
    assert len(res_adaptive.retrieved_chunks) == 2

    class _NuancedSelfRagGenerator(_FakeGenerator):
        def generate(self, input_list, **params):
            outputs = []
            for prompt in input_list:
                text = str(prompt)
                if "Is the following passage relevant" in text:
                    outputs.append("YES, no other issues.")
                elif "Is the answer fully supported" in text:
                    outputs.append("NOT UNSUPPORTED; grounded.")
                else:
                    outputs.append("Nuanced answer.")
            return outputs

    req_self = SimulateRequest(
        query="How does hybrid BM25 work?",
        strategy="self_rag",
        chunk_size=140,
        chunk_overlap=20,
        top_k=3,
        document_text=SAMPLE_DOC,
    )
    res_self = run_simulation(req_self, embedder=_FakeEmbedder(), generator=_NuancedSelfRagGenerator())
    grade = next(t for t in res_self.trace if t.step == "grade_relevance")
    assert "kept 3/3" in grade.detail
    critique = next(t for t in res_self.trace if t.step == "self_critique")
    assert critique.status != "retried"
