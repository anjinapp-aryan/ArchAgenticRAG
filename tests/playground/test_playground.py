"""Offline tests for the Five-Architecture RAG Playground (no network, no API quota)."""

from __future__ import annotations

import asyncio
import hashlib
import math
from typing import Any

import httpx
import pytest
from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.runnables import RunnableLambda
from pydantic import PrivateAttr
from qdrant_client.http import models as qm

from archagenticrag.playground import (
    CompareRequest,
    PlaygroundRequest,
    compare_strategies,
    run_strategy,
)
from archagenticrag.playground.components import compute_rank_comparison, extractive_compress
from archagenticrag.playground.corpus import score_retrieval_if_available
from archagenticrag.playground.graph_rag import (
    ChunkExtraction,
    ExtractedEntity,
    ExtractedRelation,
    QueryEntities,
    build_or_load_graph,
    query_graph,
)
from archagenticrag.playground.providers import (
    BudgetAndUsageCallback,
    CallBudgetExceededError,
    list_configured_providers,
    resolve_selected_provider,
)
from archagenticrag.playground.schemas import GraphConfig
from archagenticrag.playground.server import app
from archagenticrag.providers import ProviderError

SAMPLE_CORPUS = (
    "PEP 518 specifies the pyproject.toml file for declaring Python build-system requirements. "
    "Tools such as pip and setuptools read the [build-system] table from pyproject.toml. "
    "It references PEP 517 for the build backend interface and replaces ad-hoc setup.py needs.\n\n"
    "PEP 484 introduces optional static type annotations for Python functions and variables. "
    "Type checkers analyze annotations using typing module symbols such as Optional and Union. "
    "PEP 484 builds on PEP 3107 function annotations without affecting runtime behavior.\n\n"
    "PEP 604 allows writing union types as X | Y instead of Union[X, Y]. "
    "It also allows X | None instead of Optional[X], improving readability in annotations. "
    "PEP 604 interacts with PEP 563 postponed evaluation of annotations.\n\n"
    "PEP 563 enables postponed evaluation of annotations using from __future__ import annotations. "
    "Under PEP 563 annotations are stored as strings at runtime rather than evaluated eagerly. "
    "PEP 563 references PEP 484 and PEP 526 variable annotations.\n\n"
    "PEP 20 defines the Zen of Python including Readability counts and Simple is better than complex. "
    "It provides 19 guiding aphorisms for idiomatic Python design and code review culture."
)


class _FakeEmbeddings(Embeddings):
    """Deterministic 16-d bag-of-words hashed embeddings."""

    dim: int = 16

    def _vec(self, text: str) -> list[float]:
        v = [0.0] * self.dim
        for tok in text.lower().replace(".", " ").replace("|", " ").split():
            h = int(hashlib.md5(tok.encode("utf-8")).hexdigest()[:8], 16)
            v[h % self.dim] += 1.0
        norm = math.sqrt(sum(x * x for x in v)) or 1.0
        return [x / norm for x in v]

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self._vec(t) for t in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._vec(text)


class _FakeSparseEmbeddings:
    """Minimal sparse embeddings matching langchain-qdrant SparseEmbeddings protocol."""

    def _sv(self, text: str):
        counts: dict[int, float] = {}
        for tok in text.lower().replace(".", " ").split():
            idx = int(hashlib.md5(tok.encode("utf-8")).hexdigest()[:6], 16) % 512
            counts[idx] = counts.get(idx, 0.0) + 1.0
        indices = sorted(counts.keys())
        values = [counts[i] for i in indices]
        return qm.SparseVector(indices=indices, values=values)

    def embed_documents(self, texts: list[str]):
        return [self._sv(t) for t in texts]

    def embed_query(self, text: str):
        return self._sv(text)


class _FakeEncoder:
    """Deterministic cross-encoder scoring exact keyword overlap."""

    def rerank(self, query: str, documents: list[str]) -> list[float]:
        q_terms = set(query.lower().replace("?", "").split())
        scores = []
        for i, doc in enumerate(documents):
            d_terms = set(doc.lower().replace(".", "").split())
            # Slightly prefer later items on ties so we verify rank reordering occurs
            scores.append(float(len(q_terms & d_terms)) + 0.001 * i)
        return scores


class _FakeLLM(BaseChatModel):
    """Configurable fake chat model supporting structured output and usage metadata."""

    model_name: str = "fake-rag-model"
    _script: dict[str, Any] = PrivateAttr(default_factory=dict)
    _grade_seq: list[bool] = PrivateAttr(default_factory=list)
    _rewrite_seq: list[str] = PrivateAttr(default_factory=list)
    _calls: int = PrivateAttr(default=0)
    _raise_error: bool = PrivateAttr(default=False)

    def __init__(
        self,
        *,
        needs_retrieval: bool = True,
        selected_strategy: str = "hybrid_rrf",
        grade_seq: list[bool] | None = None,
        rewrite_seq: list[str] | None = None,
        raise_error: bool = False,
        **kwargs: Any,
    ) -> None:
        super().__init__(**kwargs)
        self._script = {
            "needs_retrieval": needs_retrieval,
            "selected_strategy": selected_strategy,
        }
        self._grade_seq = list(grade_seq or [True])
        self._rewrite_seq = list(rewrite_seq or ["PEP 518 build-system pyproject.toml"])
        self._raise_error = raise_error

    @property
    def _llm_type(self) -> str:
        return "fake-playground-llm"

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        self._calls += 1
        if self._raise_error:
            raise RuntimeError("Simulated provider failure (HTTP 503)")
        content = "Grounded fake answer citing [1] PEP 518 specifies pyproject.toml."
        msg = AIMessage(
            content=content,
            usage_metadata={"input_tokens": 120, "output_tokens": 25, "total_tokens": 145},
        )
        return ChatResult(generations=[ChatGeneration(message=msg)])

    def with_structured_output(self, schema: Any, **kwargs: Any):
        schema_name = getattr(schema, "__name__", "")

        def _invoke(_input: Any):
            self._calls += 1
            if self._raise_error:
                raise RuntimeError("Simulated structured provider failure")
            if schema_name == "QueryAnalysis":
                return schema(
                    needs_retrieval=self._script["needs_retrieval"],
                    intent="lookup" if self._script["needs_retrieval"] else "chitchat",
                    rationale="Test analysis decision.",
                )
            if schema_name == "StrategyChoice":
                return schema(strategy=self._script["selected_strategy"], rationale="Test strategy choice.")
            if schema_name == "EvidenceGrade":
                ok = self._grade_seq.pop(0) if self._grade_seq else True
                return schema(
                    is_relevant=ok,
                    is_sufficient=ok,
                    score=0.9 if ok else 0.25,
                    missing_info="" if ok else "Need pyproject.toml details",
                    rationale="Sufficient evidence" if ok else "Missing key file name",
                )
            if schema_name == "QueryRewrite":
                rq = self._rewrite_seq.pop(0) if self._rewrite_seq else "PEP 518 pyproject.toml"
                return schema(rewritten_query=rq, rationale="Refined search terms.")
            if schema_name == "SubQuestions":
                return schema(sub_questions=["PEP 518 build-system requirements", "pyproject.toml table"])
            if schema_name == "ChunkExtraction":
                return ChunkExtraction(
                    entities=[
                        ExtractedEntity(name="PEP-0518", type="SPEC", description="Build system spec"),
                        ExtractedEntity(name="pyproject.toml", type="FILE", description="Config file"),
                    ],
                    relationships=[
                        ExtractedRelation(source="PEP-0518", target="pyproject.toml", relation="SPECIFIES_FILE")
                    ],
                )
            if schema_name == "QueryEntities":
                return QueryEntities(entities=["PEP-0518", "pyproject.toml"])
            return schema()

        return RunnableLambda(_invoke)


def _base_req(strategy: str, **overrides: Any) -> PlaygroundRequest:
    kwargs: dict[str, Any] = {
        "query": "What file does PEP 518 specify for build-system requirements?",
        "strategy": strategy,
        "corpus_mode": "custom",
        "document_text": SAMPLE_CORPUS,
        "chunk_max_tokens": 120,
        "top_k": 3,
        "provider": "groq",
        "model": "openai/gpt-oss-120b",
    }
    kwargs.update(overrides)
    return PlaygroundRequest(**kwargs)


def _asgi_request(method: str, path: str, **kwargs: Any) -> httpx.Response:
    async def _call():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.request(method, path, **kwargs)

    return asyncio.run(_call())


# ── Five Strategy Tests ───────────────────────────────────────────────────────

def test_naive_rag_delegates_to_basic_rag():
    res = run_strategy(
        _base_req("naive"),
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
    )
    assert res.error is None
    assert res.strategy == "naive"
    assert len(res.retrieved_chunks) == 3
    assert len(res.citations) == 3
    assert "pyproject.toml" in res.answer
    assert any(t.node == "basic_rag.retrieve" for t in res.trace)
    assert res.usage.total_tokens == 145
    assert res.metrics.available is False  # custom text has no qrels


def test_advanced_rag_produces_before_after_rerank_and_compression():
    res = run_strategy(
        _base_req(
            "advanced",
            advanced={
                "candidate_k": 5,
                "dense_weight": 0.5,
                "use_reranker": True,
                "reranker_model": "jinaai/jina-reranker-v1-tiny-en",
                "context_mode": "compressed",
            },
        ),
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
        sparse_embeddings=_FakeSparseEmbeddings(),
        encoder=_FakeEncoder(),
    )
    assert res.error is None
    assert res.before_after is not None
    assert len(res.before_after.candidates) >= 3
    assert len(res.before_after.reranked) == 3
    assert len(res.before_after.comparisons) >= 3
    assert all(c.score_key == "relevance_score" for c in res.retrieved_chunks)
    assert any(t.step == "rerank" and t.status == "completed" for t in res.trace)


@pytest.mark.parametrize("tx", ["none", "rewrite", "decompose", "hyde"])
@pytest.mark.parametrize("ret", ["dense", "mmr", "hybrid_rrf"])
def test_modular_rag_combinations(tx: str, ret: str):
    res = run_strategy(
        _base_req(
            "modular",
            modular={
                "retriever": ret,
                "embedding_model": "BAAI/bge-small-en-v1.5",
                "query_transform": tx,
                "reranker": "jinaai/jina-reranker-v1-tiny-en" if ret == "hybrid_rrf" else "none",
                "context_builder": "compressed" if tx == "none" else "standard",
            },
        ),
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
        sparse_embeddings=_FakeSparseEmbeddings(),
        encoder=_FakeEncoder(),
    )
    assert res.error is None
    assert len(res.retrieved_chunks) >= 1
    assert any(t.step == "query_transform" for t in res.trace)
    if tx == "decompose":
        assert len(res.effective_queries) > 1
        assert not any("Decomposition fell back" in w for w in res.warnings)
    if ret == "hybrid_rrf" and tx != "decompose":
        assert res.before_after is not None


def test_graph_rag_builds_caches_and_traverses(tmp_path):
    req = _base_req(
        "graph",
        graph=GraphConfig(max_chunks=4, hops=1, extractor="heuristic", hybrid_backfill=True).model_dump(),
    )
    res1 = run_strategy(
        req,
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
        sparse_embeddings=_FakeSparseEmbeddings(),
        graph_cache_dir=tmp_path,
    )
    assert res1.error is None
    assert res1.graph is not None
    assert res1.graph.cache_hit is False
    assert res1.graph.total_nodes > 0
    assert res1.graph.total_edges > 0
    assert len(res1.retrieved_chunks) >= 1

    # Second run reuses persisted JSON cache
    res2 = run_strategy(
        req,
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
        sparse_embeddings=_FakeSparseEmbeddings(),
        graph_cache_dir=tmp_path,
    )
    assert res2.graph is not None
    assert res2.graph.cache_hit is True
    assert res2.graph.cache_key == res1.graph.cache_key


def test_graph_rag_llm_extractor_caches(tmp_path):
    docs = [
        Document(page_content="PEP 518 specifies pyproject.toml.", metadata={"chunk_id": "pep-0518#000", "doc_id": "pep-0518", "title": "PEP 518"})
    ]
    g1, meta1, hit1 = build_or_load_graph(
        documents=docs, corpus_key="test", max_chunks=2, extractor="llm", llm=_FakeLLM(), model_used="fake", cache_dir=tmp_path
    )
    assert hit1 is False
    assert g1.has_node("pep_0518")
    assert g1.has_node("pyproject_toml")

    g2, meta2, hit2 = build_or_load_graph(
        documents=docs, corpus_key="test", max_chunks=2, extractor="llm", llm=_FakeLLM(), model_used="fake", cache_dir=tmp_path
    )
    assert hit2 is True
    assert meta2["cache_key"] == meta1["cache_key"]

    found, payload, _ = query_graph(g=g2, meta=meta2, cache_hit=True, query="What is pyproject.toml in PEP 518?", documents=docs, top_k=1)
    assert len(found) == 1
    assert "pep_0518" in payload.matched_node_ids or "pyproject_toml" in payload.matched_node_ids


def test_agentic_rag_direct_path_skips_retrieval():
    res = run_strategy(
        _base_req("agentic", query="Hello there!"),
        llm=_FakeLLM(needs_retrieval=False),
        embeddings=_FakeEmbeddings(),
        sparse_embeddings=_FakeSparseEmbeddings(),
    )
    assert res.error is None
    assert len(res.retrieved_chunks) == 0
    assert any(t.step == "direct_answer" and t.decision == "NO_RETRIEVAL" for t in res.trace)


def test_agentic_rag_retries_and_respects_max_iterations():
    res = run_strategy(
        _base_req("agentic", agentic={"max_iterations": 2, "max_llm_calls": 12, "timeout_s": 30}),
        llm=_FakeLLM(grade_seq=[False, False, False], rewrite_seq=["PEP 518 build table", "PEP 518 pyproject"]),
        embeddings=_FakeEmbeddings(),
        sparse_embeddings=_FakeSparseEmbeddings(),
    )
    assert res.error is None
    assert any(t.step == "rewrite_query" and t.status == "retried" for t in res.trace)
    assert any(t.step == "loop_guard" and t.decision == "MAX_ITERATIONS" for t in res.trace)
    assert len([t for t in res.trace if t.step == "retrieve"]) == 2


def test_agentic_rag_detects_duplicate_rewrite_loop():
    res = run_strategy(
        _base_req("agentic", agentic={"max_iterations": 3, "max_llm_calls": 12, "timeout_s": 30}),
        llm=_FakeLLM(
            grade_seq=[False, False],
            rewrite_seq=["What file does PEP 518 specify for build-system requirements?"],
        ),
        embeddings=_FakeEmbeddings(),
        sparse_embeddings=_FakeSparseEmbeddings(),
    )
    assert res.error is None
    assert any(t.step == "rewrite_query" and t.decision == "LOOP_DETECTED" for t in res.trace)


# ── Helpers, Comparison, Providers, Error Handling ────────────────────────────

def test_extractive_compression_and_rank_comparison():
    long_doc = Document(
        page_content=(
            "Unrelated intro paragraph about gardening and roses. " * 20
            + "PEP 518 specifies the pyproject.toml file for build-system requirements. "
            + "More unrelated filler text about weather patterns. " * 20
        ),
        metadata={"chunk_id": "d#000", "doc_id": "d", "section": "Spec"},
    )
    comp, orig = extractive_compress("PEP 518 pyproject.toml", [long_doc], max_chars_per_doc=260)
    assert comp[0].metadata["compressed"] is True
    assert len(comp[0].page_content) < orig["d#000"]
    assert "pyproject.toml" in comp[0].page_content

    cand = [
        Document(page_content="A", metadata={"chunk_id": "a#0", "doc_id": "a"}),
        Document(page_content="B", metadata={"chunk_id": "b#0", "doc_id": "b"}),
        Document(page_content="C", metadata={"chunk_id": "c#0", "doc_id": "c"}),
    ]
    final = [
        Document(page_content="B", metadata={"chunk_id": "b#0", "doc_id": "b", "relevance_score": 0.9}),
        Document(page_content="D", metadata={"chunk_id": "d#0", "doc_id": "d", "neighbor_of": "b#0"}),
    ]
    ba = compute_rank_comparison(cand, final, candidate_method="hybrid", final_method="rerank")
    by_id = {c.chunk_id: c for c in ba.comparisons}
    assert by_id["b#0"].status == "promoted" and by_id["b#0"].rank_delta == 1
    assert by_id["a#0"].status == "dropped"
    assert by_id["d#0"].status == "new"


def test_provider_failure_handled_gracefully():
    res = run_strategy(
        _base_req("naive"),
        llm=_FakeLLM(raise_error=True),
        embeddings=_FakeEmbeddings(),
    )
    assert res.error is not None
    assert "HTTP 503" in res.error
    assert any(t.status == "error" for t in res.trace)


def test_provider_validation_never_exposes_secrets(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "gsk_super_secret_should_never_appear")
    monkeypatch.delenv("XAI_API_KEY", raising=False)
    infos = list_configured_providers()
    serialized = str([i.model_dump() for i in infos])
    assert "gsk_super_secret_should_never_appear" not in serialized

    with pytest.raises(ProviderError, match="Unknown provider"):
        resolve_selected_provider("nonexistent_provider", None)

    with pytest.raises(ProviderError, match="not configured"):
        resolve_selected_provider("xai", None)

    with pytest.raises(ProviderError, match="not in supported configured models"):
        resolve_selected_provider("groq", "unsupported-random-model")


def test_call_budget_callback_blocks_excess():
    cb = BudgetAndUsageCallback(max_calls=2)
    cb.on_chat_model_start({}, [])
    cb.on_chat_model_start({}, [])
    with pytest.raises(CallBudgetExceededError):
        cb.on_chat_model_start({}, [])


def test_compare_strategies_shared_settings(tmp_path):
    req = CompareRequest(
        query="What file does PEP 518 specify for build-system requirements?",
        strategies=["naive", "advanced", "graph", "agentic"],
        corpus_mode="custom",
        document_text=SAMPLE_CORPUS,
        chunk_max_tokens=120,
        top_k=3,
        provider="groq",
        model="openai/gpt-oss-120b",
        graph=GraphConfig(max_chunks=4, extractor="heuristic"),
    )
    comp = compare_strategies(
        req,
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
        sparse_embeddings=_FakeSparseEmbeddings(),
        encoder=_FakeEncoder(),
        graph_cache_dir=tmp_path,
    )
    assert len(comp.rows) == 4
    assert all(r.ok for r in comp.rows)
    assert "answer quality is NOT scored" in comp.shared_settings_note


def test_qrels_scoring_uses_ir_measures_when_golden_matches():
    from archagenticrag.evaluation.dataset import load_dataset
    from archagenticrag.evaluation.relevance import load_qrels
    from pathlib import Path

    golden = load_dataset(Path("eval/datasets/peps-v1/golden.json"))
    qrels = load_qrels(Path("eval/datasets/peps-v1/qrels/peps_v1_bge_small_docling_480.json"))
    item = next(
        it for it in golden.items
        if qrels["queries"].get(it.id, {}).get("chunk_relevance")
    )
    pos_cid = next(iter(qrels["queries"][item.id]["chunk_relevance"]))
    pos_doc = qrels["chunk_catalog"][pos_cid]["doc_id"]
    docs = [Document(page_content="match", metadata={"chunk_id": pos_cid, "doc_id": pos_doc})]

    m = score_retrieval_if_available(
        query=item.question,
        documents=docs,
        top_k=4,
        corpus_mode="all_peps",
        retrieval_mode="dense",
        chunk_max_tokens=480,
    )
    assert m.available is True
    assert m.mrr == 1.0
    assert m.recall_at_k is not None and m.recall_at_k > 0

    # Strict qrels matching: incompatible chunk size or embedding model must return available=False
    m_bad_chunk = score_retrieval_if_available(
        query=item.question,
        documents=docs,
        top_k=4,
        corpus_mode="all_peps",
        retrieval_mode="dense",
        chunk_max_tokens=128,
    )
    assert m_bad_chunk.available is False

    m_bad_emb = score_retrieval_if_available(
        query=item.question,
        documents=docs,
        top_k=4,
        corpus_mode="demo_peps",
        retrieval_mode="dense",
        chunk_max_tokens=480,
        embedding_model="sentence-transformers/all-MiniLM-L6-v2",
    )
    assert m_bad_emb.available is False


def test_review_regression_guards(tmp_path, monkeypatch):
    from archagenticrag.playground.providers import redact_secrets
    from archagenticrag.playground.schemas import GraphIndexRequest

    # Secret redaction
    scrubbed = redact_secrets("Error using gsk_1234567890abcdef and Bearer secret.tok.val?api_key=xyz")
    assert "gsk_1234567890abcdef" not in scrubbed
    assert "secret.tok.val" not in scrubbed
    assert "xyz" not in scrubbed

    # Silent model swap forbidden when provider=None
    monkeypatch.setenv("GROQ_API_KEY", "gsk_dummy")
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    with pytest.raises(ProviderError, match="not in supported configured models"):
        resolve_selected_provider(None, "unsupported-model-xyz")

    # extractive_compress never drops documents even when total exceeds budget
    docs = [
        Document(page_content=("Sentence about PEP 518 pyproject.toml. " * 30), metadata={"chunk_id": f"c#{i}", "doc_id": "d"})
        for i in range(6)
    ]
    comp, _ = extractive_compress("PEP 518", docs, max_chars_per_doc=300, max_total_chars=800)
    assert len(comp) == 6

    # CompareRequest / GraphIndexRequest reject invalid custom / qdrant modes
    with pytest.raises(ValueError):
        CompareRequest(query="hello", corpus_mode="custom", document_text="   ")
    with pytest.raises(ValueError):
        GraphIndexRequest(corpus_mode="qdrant")

    # Partial LLM failure graph is NOT persisted under clean extractor='llm' cache key
    docs_g = [Document(page_content="PEP 518 specifies pyproject.toml.", metadata={"chunk_id": "p#0", "doc_id": "pep-0518"})]
    _, meta_partial, hit_p = build_or_load_graph(
        documents=docs_g, corpus_key="partial", max_chunks=1, extractor="llm", llm=_FakeLLM(raise_error=True), model_used="fake", cache_dir=tmp_path
    )
    assert hit_p is False
    assert any("NOT cached" in w for w in meta_partial["warnings"])
    assert list(tmp_path.glob("*.json")) == []


# ── FastAPI ASGI Smoke Tests ──────────────────────────────────────────────────

def test_fastapi_endpoints_offline(monkeypatch, tmp_path):
    import archagenticrag.playground.server as server_mod
    import archagenticrag.playground.strategies as strat_mod

    monkeypatch.setattr(server_mod, "probe_qdrant_server", lambda: (False, []))
    monkeypatch.setattr(server_mod, "list_cached_graphs", lambda: [])

    h = _asgi_request("GET", "/health")
    assert h.status_code == 200
    assert h.json()["status"] == "ok"

    meta = _asgi_request("GET", "/api/playground/meta")
    assert meta.status_code == 200
    body = meta.json()
    assert [s["id"] for s in body["strategies"]] == ["naive", "advanced", "modular", "graph", "agentic"]

    pipes = _asgi_request("GET", "/api/pipelines")
    assert pipes.status_code == 200
    assert len(pipes.json()) == 5

    # Patch run_strategy/compare_strategies to use injected offline fakes
    def _fake_run(req):
        return run_strategy(
            req,
            llm=_FakeLLM(),
            embeddings=_FakeEmbeddings(),
            sparse_embeddings=_FakeSparseEmbeddings(),
            encoder=_FakeEncoder(),
            graph_cache_dir=tmp_path,
        )

    monkeypatch.setattr(server_mod, "run_strategy", _fake_run)
    monkeypatch.setattr(
        server_mod,
        "compare_strategies",
        lambda req: compare_strategies(
            req,
            llm=_FakeLLM(),
            embeddings=_FakeEmbeddings(),
            sparse_embeddings=_FakeSparseEmbeddings(),
            encoder=_FakeEncoder(),
            graph_cache_dir=tmp_path,
        ),
    )

    r_bad = _asgi_request("POST", "/api/playground/run", json={"query": "x", "corpus_mode": "custom"})
    assert r_bad.status_code == 422

    r_bad_col = _asgi_request(
        "POST",
        "/api/playground/run",
        json={"query": "x", "corpus_mode": "qdrant", "qdrant_collection": "../bad name!"},
    )
    assert r_bad_col.status_code == 422

    r_ok = _asgi_request(
        "POST",
        "/api/playground/run",
        json={
            "query": "What is PEP 518?",
            "strategy": "graph",
            "corpus_mode": "custom",
            "document_text": SAMPLE_CORPUS,
            "graph": {"extractor": "heuristic", "max_chunks": 3},
        },
    )
    assert r_ok.status_code == 200, r_ok.text
    assert r_ok.json()["graph"]["total_nodes"] > 0

    c_ok = _asgi_request(
        "POST",
        "/api/playground/compare",
        json={
            "query": "What is PEP 518?",
            "strategies": ["naive", "advanced"],
            "corpus_mode": "custom",
            "document_text": SAMPLE_CORPUS,
        },
    )
    assert c_ok.status_code == 200, c_ok.text
    assert len(c_ok.json()["rows"]) == 2


# ── Polish & Metadata Regression Tests ────────────────────────────────────────

def test_strategy_catalog_educational_fields_complete():
    from archagenticrag.playground.strategies import STRATEGY_CATALOG

    assert len(STRATEGY_CATALOG) == 5
    for meta in STRATEGY_CATALOG:
        assert meta.advantages and all(a.strip() for a in meta.advantages)
        assert meta.limitations and all(lim.strip() for lim in meta.limitations)
        assert meta.differs_from.strip()
        assert meta.steps and all(s.strip() for s in meta.steps)
        assert meta.uses_existing_modules and all(m.strip() for m in meta.uses_existing_modules)


def test_supported_reranker_models_labels_jina_experimental():
    from archagenticrag.playground.corpus import SUPPORTED_RERANKER_MODELS

    jina = next(m for m in SUPPORTED_RERANKER_MODELS if m["id"] == "jinaai/jina-reranker-v1-tiny-en")
    assert "Experimental" in jina["label"]
    assert "Exp 03" in jina["label"]
    assert "0.648" in jina["label"] and "0.680" in jina["label"]


def test_validate_modular_config_warnings():
    from archagenticrag.playground.strategies import validate_modular_config

    req = _base_req(
        "modular",
        top_k=4,
        corpus_mode="custom",
        modular={
            "retriever": "hybrid_rrf",
            "query_transform": "hyde",
            "reranker": "jinaai/jina-reranker-v1-tiny-en",
            "context_builder": "neighbor_window",
            "candidate_k": 4,
        },
    )
    w = validate_modular_config(req)
    joined = " | ".join(w).lower()
    assert "expanded automatically to 5" in joined
    assert "hyde" in joined and "bm25" in joined
    assert "neighbor_window" in joined and "custom" in joined

    req_decomp = _base_req(
        "modular",
        top_k=3,
        modular={
            "retriever": "dense",
            "query_transform": "decompose",
            "reranker": "jinaai/jina-reranker-v1-tiny-en",
            "candidate_k": 8,
        },
    )
    w_decomp = validate_modular_config(req_decomp)
    assert any("per sub-question" in msg and "omitted" in msg for msg in w_decomp)


def test_modular_run_without_reranker_emits_skipped_rerank_event():
    res = run_strategy(
        _base_req(
            "modular",
            modular={
                "retriever": "dense",
                "query_transform": "none",
                "reranker": "none",
                "context_builder": "standard",
            },
        ),
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
    )
    assert res.error is None
    rerank_events = [t for t in res.trace if t.step == "rerank"]
    assert len(rerank_events) == 1
    assert rerank_events[0].node == "skip_rerank"
    assert rerank_events[0].status == "skipped"


def test_compute_rank_comparison_populates_why_selected():
    cand = [
        Document(page_content="A", metadata={"chunk_id": "a#0", "doc_id": "a"}),
        Document(page_content="B", metadata={"chunk_id": "b#0", "doc_id": "b"}),
        Document(page_content="C", metadata={"chunk_id": "c#0", "doc_id": "c"}),
        Document(page_content="E", metadata={"chunk_id": "e#0", "doc_id": "e"}),
    ]
    final = [
        Document(page_content="A", metadata={"chunk_id": "a#0", "doc_id": "a", "relevance_score": 0.95}),
        Document(page_content="C", metadata={"chunk_id": "c#0", "doc_id": "c", "relevance_score": 0.85}),
        Document(page_content="B", metadata={"chunk_id": "b#0", "doc_id": "b", "relevance_score": 0.70}),
        Document(page_content="D", metadata={"chunk_id": "d#0", "doc_id": "d", "neighbor_of": "b#0"}),
    ]
    ba = compute_rank_comparison(cand, final, candidate_method="hybrid", final_method="rerank(test)")
    by_id = {c.chunk_id: c for c in ba.comparisons}

    assert by_id["a#0"].status == "unchanged"
    assert by_id["a#0"].why_selected == "Kept at rank #1 by rerank(test)"

    assert by_id["c#0"].status == "promoted"
    assert by_id["c#0"].why_selected == "Promoted +1 by rerank(test) (cand #3 → #2)"

    assert by_id["b#0"].status == "demoted"
    assert by_id["b#0"].why_selected == "Moved -1 by rerank(test), kept in top-K (cand #2 → #3)"

    assert by_id["e#0"].status == "dropped"
    assert by_id["e#0"].why_selected == "Cut below top-K after rerank(test) (was cand #4)"

    assert by_id["d#0"].status == "new"
    assert by_id["d#0"].why_selected == "Added during context step (not in initial candidate pool)"


def test_agentic_config_max_llm_calls_bounds():
    from pydantic import ValidationError
    from archagenticrag.playground.schemas import AgenticConfig

    with pytest.raises(ValidationError):
        AgenticConfig(max_llm_calls=3)

    cfg = AgenticConfig(max_llm_calls=4)
    assert cfg.max_llm_calls == 4


def test_compare_response_rows_include_doc_mrr_and_doc_ndcg(tmp_path):
    req = CompareRequest(
        query="What file does PEP 518 specify for build-system requirements?",
        strategies=["naive"],
        corpus_mode="custom",
        document_text=SAMPLE_CORPUS,
        chunk_max_tokens=120,
        top_k=3,
        provider="groq",
        model="openai/gpt-oss-120b",
    )
    comp = compare_strategies(
        req,
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
        graph_cache_dir=tmp_path,
    )
    row_dump = comp.rows[0].model_dump()
    assert "doc_mrr" in row_dump
    assert "doc_ndcg_at_k" in row_dump
    assert comp.rows[0].doc_mrr == comp.results[0].metrics.doc_mrr
    assert comp.rows[0].doc_ndcg_at_k == comp.results[0].metrics.doc_ndcg_at_k


def test_modular_rerank_failure_emits_fallback_status(tmp_path, monkeypatch):
    import archagenticrag.playground.strategies as strategies_mod
    from archagenticrag.playground.schemas import ModularConfig

    def _boom(_model_name):
        raise RuntimeError("reranker unavailable")

    monkeypatch.setattr(strategies_mod, "get_cached_reranker", _boom)
    req = PlaygroundRequest(
        query="What file does PEP 518 specify?",
        strategy="modular",
        corpus_mode="custom",
        document_text=SAMPLE_CORPUS,
        chunk_max_tokens=120,
        top_k=2,
        provider="groq",
        model="openai/gpt-oss-120b",
        modular=ModularConfig(retriever="dense", query_transform="none", reranker="jinaai/jina-reranker-v1-tiny-en", context_builder="standard"),
    )
    res = run_strategy(
        req,
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
        graph_cache_dir=tmp_path,
    )
    rerank_ev = next(ev for ev in res.trace if ev.step == "rerank")
    assert rerank_ev.status == "fallback"
    assert "failed" in rerank_ev.detail.lower()


def test_compare_propagates_non_null_doc_mrr_and_doc_ndcg(tmp_path, monkeypatch):
    import archagenticrag.playground.strategies as strategies_mod
    from archagenticrag.playground.schemas import RetrievalMetrics

    monkeypatch.setattr(
        strategies_mod,
        "score_retrieval_if_available",
        lambda **kwargs: RetrievalMetrics(
            available=True,
            k=kwargs["top_k"],
            recall_at_k=0.75,
            mrr=0.8,
            ndcg_at_k=0.7,
            doc_recall_at_k=1.0,
            doc_mrr=0.9,
            doc_ndcg_at_k=0.85,
        ),
    )
    req = CompareRequest(
        query="What file does PEP 518 specify?",
        strategies=["naive"],
        corpus_mode="custom",
        document_text=SAMPLE_CORPUS,
        chunk_max_tokens=120,
        top_k=3,
        provider="groq",
        model="openai/gpt-oss-120b",
    )
    comp = compare_strategies(
        req,
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
        graph_cache_dir=tmp_path,
    )
    assert comp.rows[0].doc_mrr == 0.9
    assert comp.rows[0].doc_ndcg_at_k == 0.85


def test_single_provider_timeout_and_retry_applied_at_construction(monkeypatch):
    from archagenticrag.playground.providers import build_playground_llm

    monkeypatch.setenv("GROQ_API_KEY", "gsk_" + "unit_test_dummy_1234567890")
    llm, fallback_active = build_playground_llm(
        provider="groq",
        model="openai/gpt-oss-120b",
        timeout_s=17.0,
        enable_fallback=False,
    )
    assert fallback_active is False
    assert llm.root_client.timeout == 17.0
    # Retries belong to the failover transport only (bounded, recorded); SDK retries are off so they never multiply.
    assert llm.root_client.max_retries == 0


def test_redact_secrets_scrubs_new_prefixes_and_env_values(monkeypatch):
    from archagenticrag.playground.providers import redact_secrets

    env_secret = "sambanova-dummy-" + "9988776655"
    monkeypatch.setenv("CUSTOM_PROVIDER_TOKEN", env_secret)
    xai_tok = "xai-" + "1234567890abcdef"
    csk_tok = "csk-" + "1234567890abcdef"
    or_tok = "sk-or-" + "v1-" + "1234567890abcdef"
    raw = f"{xai_tok} {csk_tok} {or_tok} {env_secret}"
    scrubbed = redact_secrets(raw)
    assert xai_tok not in scrubbed
    assert csk_tok not in scrubbed
    assert or_tok not in scrubbed
    assert env_secret not in scrubbed
    assert "[REDACTED]" in scrubbed


def test_qrels_scoring_rejects_partial_corpora_and_mismatched_qdrant():
    from archagenticrag.playground.corpus import score_retrieval_if_available

    res_demo = score_retrieval_if_available(
        query="What file does PEP 518 specify?",
        documents=[],
        top_k=4,
        corpus_mode="demo_peps",
        retrieval_mode="dense",
        chunk_max_tokens=480,
    )
    assert res_demo.available is False
    assert "demo" in (res_demo.reason or "").lower()

    res_subset = score_retrieval_if_available(
        query="What file does PEP 518 specify?",
        documents=[],
        top_k=4,
        corpus_mode="all_peps",
        retrieval_mode="dense",
        chunk_max_tokens=480,
        corpus_doc_ids=["pep-0518"],
    )
    assert res_subset.available is False
    assert "subset" in (res_subset.reason or "").lower()

    res_qdrant = score_retrieval_if_available(
        query="What file does PEP 518 specify?",
        documents=[],
        top_k=4,
        corpus_mode="qdrant",
        retrieval_mode="hybrid",
        chunk_max_tokens=480,
        qdrant_collection="some_other_collection",
    )
    assert res_qdrant.available is False
    assert "does not match" in (res_qdrant.reason or "").lower()


def test_graph_qdrant_backfill_stays_on_in_memory_demo_corpus(tmp_path, monkeypatch):
    import archagenticrag.playground.strategies as strategies_mod
    from archagenticrag.playground.schemas import GraphConfig

    def _forbid_qdrant(**kwargs):
        raise AssertionError("open_qdrant_readonly must not be called for Graph hybrid backfill")

    monkeypatch.setattr(strategies_mod, "open_qdrant_readonly", _forbid_qdrant)
    req = PlaygroundRequest(
        query="What file does PEP 518 specify?",
        strategy="graph",
        corpus_mode="qdrant",
        qdrant_collection="peps_v1_bge_small_docling_480",
        chunk_max_tokens=480,
        top_k=3,
        provider="groq",
        model="openai/gpt-oss-120b",
        graph=GraphConfig(extractor="heuristic", hybrid_backfill=True, max_chunks=2, hops=1),
    )
    res = run_strategy(
        req,
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
        sparse_embeddings=_FakeSparseEmbeddings(),
        graph_cache_dir=tmp_path,
    )
    assert res.error is None
    assert res.context_chars >= sum(len(c.text) for c in res.retrieved_chunks)


def test_graph_context_chars_include_relationship_block_with_labels(tmp_path):
    from archagenticrag.playground.schemas import GraphConfig

    req = PlaygroundRequest(
        query="How does PEP 518 relate to pyproject.toml?",
        strategy="graph",
        corpus_mode="custom",
        document_text=SAMPLE_CORPUS,
        chunk_max_tokens=120,
        top_k=3,
        provider="groq",
        model="openai/gpt-oss-120b",
        graph=GraphConfig(extractor="heuristic", hybrid_backfill=True, max_chunks=4, hops=2),
    )
    res = run_strategy(
        req,
        llm=_FakeLLM(),
        embeddings=_FakeEmbeddings(),
        sparse_embeddings=_FakeSparseEmbeddings(),
        graph_cache_dir=tmp_path,
    )
    assert res.error is None
    if "Graph Relationships:" in res.prompt_preview:
        assert res.context_chars > sum(len(c.text) for c in res.retrieved_chunks)


def test_docs_to_chunk_results_uses_content_hash_fallback_id():
    from langchain_core.documents import Document
    from archagenticrag.playground.components import docs_to_chunk_results

    d_a = Document(page_content="Unique alpha passage")
    d_b = Document(page_content="Unique beta passage")
    first = docs_to_chunk_results([d_a, d_b])
    reversed_res = docs_to_chunk_results([d_b, d_a])
    assert first[0].chunk_id == reversed_res[1].chunk_id
    assert first[1].chunk_id == reversed_res[0].chunk_id
    assert first[0].chunk_id != first[1].chunk_id


def test_agentic_stops_before_unaffordable_retry(tmp_path):
    from archagenticrag.playground.schemas import AgenticConfig

    class _CountingInsufficientLLM(_FakeLLM):
        def with_structured_output(self, schema):
            base = super().with_structured_output(schema)

            def _run(inp, config=None):
                mgr = (config or {}).get("callbacks")
                handlers = mgr if isinstance(mgr, list) else (getattr(mgr, "handlers", None) or [])
                for cb in handlers:
                    if hasattr(cb, "on_llm_start") and hasattr(cb, "max_calls"):
                        cb.on_llm_start({}, [])
                return base.invoke(inp, config=config)

            return RunnableLambda(_run)

    req = PlaygroundRequest(
        query="Explain PEP 518 build-system requirements.",
        strategy="agentic",
        corpus_mode="custom",
        document_text=SAMPLE_CORPUS,
        chunk_max_tokens=120,
        top_k=2,
        provider="groq",
        model="openai/gpt-oss-120b",
        agentic=AgenticConfig(max_iterations=3, max_llm_calls=4, timeout_s=30.0),
    )
    res = run_strategy(
        req,
        llm=_CountingInsufficientLLM(grade_seq=[False, False, False]),
        embeddings=_FakeEmbeddings(),
        sparse_embeddings=_FakeSparseEmbeddings(),
        graph_cache_dir=tmp_path,
    )
    assert res.error is None
    assert any(ev.step == "grade_evidence" and ev.decision == "INSUFFICIENT" for ev in res.trace)
    assert any(ev.step == "loop_guard" and ev.decision == "CALL_BUDGET" for ev in res.trace)
    assert not any(ev.step == "rewrite_query" for ev in res.trace)
