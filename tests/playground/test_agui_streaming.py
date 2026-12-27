"""M1 AG-UI protocol streaming, ordering, disconnect/cancellation, and error tests."""

from __future__ import annotations

import asyncio
import json
import threading
import time
from typing import Any

import httpx
from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings
from langchain_core.language_models.fake_chat_models import FakeListChatModel
import pytest

from archagenticrag.playground.agui import (
    AGUIEventEncoder,
    AGUIEventType,
    RunErrorEvent,
    StreamPlaygroundRequest,
    stream_playground_events,
)
from archagenticrag.playground import security as security_mod
from archagenticrag.playground import server as server_mod
from archagenticrag.playground.schemas import PlaygroundResponse, TraceEvent
from archagenticrag.playground.strategies import RunCancelledError, run_strategy


class _FakeEmbeddings(Embeddings):
    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [[float((i % 7) + 1), 0.5, 0.25, 0.125] for i, _ in enumerate(texts)]

    def embed_query(self, text: str) -> list[float]:
        return [1.0, 0.5, 0.25, 0.125]


def _parse_sse(raw_chunks: list[str]) -> list[dict[str, Any]]:
    joined = "".join(raw_chunks)
    events = []
    for frame in joined.split("\n\n"):
        frame = frame.strip()
        if frame.startswith("data:"):
            events.append(json.loads(frame[5:].strip()))
    return events


@pytest.fixture(autouse=True)
def _reset_env(monkeypatch):
    for var in ("PLAYGROUND_ENV", "PLAYGROUND_API_TOKEN", "PLAYGROUND_RATE_LIMIT_RPM"):
        monkeypatch.delenv(var, raising=False)
    security_mod.reset_rate_limiter()
    yield
    security_mod.reset_rate_limiter()


def test_agui_encoder_redacts_secrets_from_errors():
    enc = AGUIEventEncoder()
    secret = "nvapi-" + "SecretToken123456789"
    encoded = enc.encode(
        RunErrorEvent(
            message=f"Error calling {secret} at C:\\secret\\path.py",
            code="EXECUTION_ERROR",
        )
    )
    assert "SecretToken123456789" not in encoded
    assert encoded.startswith("data: ") and encoded.endswith("\n\n")


def test_agui_stream_emits_real_ordered_events_for_naive_strategy():
    async def _collect():
        req = StreamPlaygroundRequest(
            query="What is PEP 518?",
            strategy="naive",
            corpus_mode="custom",
            document_text="PEP 518 introduces pyproject.toml for Python build system dependencies.",
            provider="groq",
            model="fake-model",
            thread_id="t-1",
            run_id="r-1",
        )
        llm = FakeListChatModel(responses=["PEP 518 introduces pyproject.toml."])
        emb = _FakeEmbeddings()

        def _runner(r, **kwargs):
            return run_strategy(r, llm=llm, embeddings=emb, **kwargs)

        chunks = []
        async for chunk in stream_playground_events(req, runner=_runner):
            chunks.append(chunk)
        return _parse_sse(chunks)

    events = asyncio.run(_collect())
    types = [e["type"] for e in events]
    assert types[0] == AGUIEventType.RUN_STARTED
    assert types[-1] == AGUIEventType.RUN_FINISHED
    assert AGUIEventType.RUN_ERROR not in types
    assert AGUIEventType.STEP_STARTED in types
    assert AGUIEventType.TOOL_CALL_START in types
    assert AGUIEventType.TOOL_CALL_RESULT in types
    assert AGUIEventType.TEXT_MESSAGE_CONTENT in types
    assert AGUIEventType.STATE_SNAPSHOT in types
    seqs = [e["sequence"] for e in events]
    assert seqs == sorted(seqs) and len(set(seqs)) == len(seqs)
    assert "".join(e["delta"] for e in events if e["type"] == "TEXT_MESSAGE_CONTENT") == "PEP 518 introduces pyproject.toml."


def test_agui_stream_disconnect_cancels_and_never_emits_run_finished():
    async def _collect():
        req = StreamPlaygroundRequest(
            query="slow query",
            strategy="naive",
            corpus_mode="custom",
            document_text="Sample content",
        )
        checks = {"count": 0}
        worker_saw_cancel = {"flag": False}

        async def _is_disconnected():
            checks["count"] += 1
            return checks["count"] >= 2

        def _slow_runner(r, *, on_trace_event=None, on_text_delta=None, cancel_event=None):
            if on_trace_event:
                on_trace_event(TraceEvent(step="corpus", node="loader", detail="loaded"))
            for _ in range(30):
                if cancel_event and cancel_event.is_set():
                    worker_saw_cancel["flag"] = True
                    raise RunCancelledError("cancelled")
                time.sleep(0.05)
            return PlaygroundResponse(strategy="naive", strategy_name="Naive", query="q", answer="should not emit")

        chunks = []
        async for chunk in stream_playground_events(
            req,
            is_disconnected=_is_disconnected,
            runner=_slow_runner,
            max_stream_seconds=5.0,
        ):
            chunks.append(chunk)
        return _parse_sse(chunks), worker_saw_cancel["flag"]

    events, saw_cancel = asyncio.run(_collect())
    types = [e["type"] for e in events]
    assert saw_cancel is True
    assert AGUIEventType.RUN_FINISHED not in types
    assert types[-1] == AGUIEventType.RUN_ERROR
    assert events[-1]["code"] == "CANCELLED"
    assert any(e["type"] == AGUIEventType.CUSTOM and e["name"] == "archagenticrag.run_cancelled" for e in events)


def test_agui_stream_exception_and_empty_answer_semantics():
    async def _collect_error():
        req = StreamPlaygroundRequest(query="q", strategy="naive", corpus_mode="custom", document_text="doc")

        fake_key = "sk-" + "secret1234567890abcdef"

        def _boom(r, **kwargs):
            raise RuntimeError(f"Upstream failed with {fake_key}")

        chunks = []
        async for chunk in stream_playground_events(req, runner=_boom):
            chunks.append(chunk)
        return _parse_sse(chunks), fake_key

    err_events, fake_key = asyncio.run(_collect_error())
    err_types = [e["type"] for e in err_events]
    assert AGUIEventType.RUN_FINISHED not in err_types
    assert err_types[-1] == AGUIEventType.RUN_ERROR
    assert fake_key not in err_events[-1]["message"]

    async def _collect_empty():
        req = StreamPlaygroundRequest(query="q", strategy="naive", corpus_mode="custom", document_text="doc")

        def _empty(r, **kwargs):
            return PlaygroundResponse(strategy="naive", strategy_name="Naive", query="q", answer="")

        chunks = []
        async for chunk in stream_playground_events(req, runner=_empty):
            chunks.append(chunk)
        return _parse_sse(chunks)

    empty_events = asyncio.run(_collect_empty())
    empty_types = [e["type"] for e in empty_events]
    assert AGUIEventType.TEXT_MESSAGE_CONTENT not in empty_types
    assert empty_types[-1] == AGUIEventType.RUN_FINISHED


def test_agui_stream_timeout_terminates_cleanly():
    async def _collect():
        req = StreamPlaygroundRequest(query="q", strategy="naive", corpus_mode="custom", document_text="doc")

        def _hang(r, *, cancel_event=None, **kwargs):
            for _ in range(40):
                if cancel_event and cancel_event.is_set():
                    raise RunCancelledError("cancelled")
                time.sleep(0.05)
            return PlaygroundResponse(strategy="naive", strategy_name="Naive", query="q", answer="late")

        chunks = []
        async for chunk in stream_playground_events(req, runner=_hang, max_stream_seconds=0.1):
            chunks.append(chunk)
        return _parse_sse(chunks)

    events = asyncio.run(_collect())
    assert AGUIEventType.RUN_FINISHED not in [e["type"] for e in events]
    assert events[-1]["type"] == AGUIEventType.RUN_ERROR
    assert events[-1]["code"] == "TIMEOUT"


def test_fastapi_stream_endpoint_requires_auth_and_streams(monkeypatch):
    monkeypatch.setenv("PLAYGROUND_API_TOKEN", "stream-secret-token-123456")

    def _fake_run_strategy(req, **kwargs):
        on_trace = kwargs.get("on_trace_event")
        if on_trace:
            on_trace(TraceEvent(step="retrieve", node="dense", detail="Retrieved 2 chunks"))
        return PlaygroundResponse(
            strategy=req.strategy,
            strategy_name="Naive RAG",
            query=req.query,
            answer="Streamed answer.",
        )

    monkeypatch.setattr(server_mod, "stream_playground_events", lambda req, **kw: stream_playground_events(req, runner=_fake_run_strategy, **kw))

    async def _call():
        transport = httpx.ASGITransport(app=server_mod.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            unauth = await client.post(
                "/api/playground/stream",
                json={"query": "What is PEP 518?", "corpus_mode": "custom", "document_text": "PEP 518 text"},
            )
            assert unauth.status_code == 401

            auth = await client.post(
                "/api/playground/stream",
                headers={"X-Playground-Token": "stream-secret-token-123456"},
                json={"query": "What is PEP 518?", "corpus_mode": "custom", "document_text": "PEP 518 text"},
            )
            assert auth.status_code == 200
            assert "text/event-stream" in auth.headers["content-type"]
            return auth.text

    raw = asyncio.run(_call())
    events = _parse_sse([raw])
    assert events[0]["type"] == "RUN_STARTED"
    assert any(e["type"] == "TOOL_CALL_RESULT" for e in events)
    assert events[-1]["type"] == "RUN_FINISHED"
