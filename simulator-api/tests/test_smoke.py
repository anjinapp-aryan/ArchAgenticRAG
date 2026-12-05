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
