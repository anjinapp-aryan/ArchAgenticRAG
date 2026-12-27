"""M3 (Phase 11.2) security, AG-UI streaming, and durable idempotency integration tests."""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
import threading
from typing import Any

import httpx
import pytest

from archagenticrag.playground import authorization as auth_mod
from archagenticrag.playground import security as security_mod
from archagenticrag.playground import server as server_mod
from archagenticrag.playground.agui import (
    StreamPlaygroundRequest,
    stream_controlled_tool_events,
    stream_playground_events,
)
from archagenticrag.playground.authorization import (
    ToolTimeoutError,
    build_default_tool_registry,
    build_execution_context,
    resolve_agent_identity,
)
from archagenticrag.playground.schemas import (
    PlaygroundResponse,
    RetrievalMetrics,
    TraceEvent,
    UsageSummary,
)
from archagenticrag.playground.store import (
    ExecutionStatus,
    IllegalLifecycleTransitionError,
    PlaygroundStateStore,
    canonical_request_digest,
)


def _asgi(method: str, path: str, **kwargs: Any) -> httpx.Response:
    async def _call() -> httpx.Response:
        transport = httpx.ASGITransport(app=server_mod.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.request(method, path, **kwargs)

    return asyncio.run(_call())


def _parse_sse_frames(body_text: str) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for frame in body_text.split("\n\n"):
        line = frame.strip()
        if line.startswith("data:"):
            events.append(json.loads(line[5:].strip()))
    return events


@pytest.fixture
def isolated_env(tmp_path, monkeypatch):
    monkeypatch.setenv("PLAYGROUND_CACHE_DIR", str(tmp_path / "pg_cache"))
    monkeypatch.setenv("PLAYGROUND_OPERATOR_USERS", "op-alice")
    monkeypatch.setenv("PLAYGROUND_APPROVERS", "approver-bob")
    monkeypatch.delenv("PLAYGROUND_API_TOKEN", raising=False)
    monkeypatch.delenv("PLAYGROUND_ENV", raising=False)
    server_mod._STORE_CACHE.clear()
    security_mod.reset_rate_limiter()
    yield tmp_path
    for st in server_mod._STORE_CACHE.values():
        st.close()
    server_mod._STORE_CACHE.clear()
    security_mod.reset_rate_limiter()


def _simulate_restart() -> None:
    for st in server_mod._STORE_CACHE.values():
        st.close()
    server_mod._STORE_CACHE.clear()


def test_execution_lifecycle_terminal_locks_and_transitions(isolated_env):
    store = PlaygroundStateStore(isolated_env / "state.db")
    try:
        digest = canonical_request_digest({"tool_id": "corpus.read_docs"})
        rec = store.create_execution(
            execution_id="exec_life_1",
            user_id="alice",
            session_id="s1",
            operation="playground.tool_execute",
            request_digest=digest,
        )
        assert rec["status"] == ExecutionStatus.CREATED.value

        rec = store.transition_execution(
            execution_id="exec_life_1",
            to_status=ExecutionStatus.AUTHORIZATION_PENDING,
        )
        rec = store.transition_execution(
            execution_id="exec_life_1",
            to_status=ExecutionStatus.APPROVAL_PENDING,
        )
        assert rec["status"] == ExecutionStatus.APPROVAL_PENDING.value

        rec = store.transition_execution(
            execution_id="exec_life_1",
            to_status=ExecutionStatus.RUNNING,
        )
        rec = store.transition_execution(
            execution_id="exec_life_1",
            to_status=ExecutionStatus.FAILED,
            error_code="BOOM",
            error_detail="failed",
        )
        assert rec["status"] == ExecutionStatus.FAILED.value

        # Terminal state cannot be overwritten to COMPLETED or RUNNING
        for target in (ExecutionStatus.RUNNING, ExecutionStatus.COMPLETED, ExecutionStatus.CANCELLED):
            with pytest.raises(IllegalLifecycleTransitionError):
                store.transition_execution(execution_id="exec_life_1", to_status=target)

        # Cancelled execution is likewise immutable
        store.create_execution(
            execution_id="exec_life_2",
            user_id="alice",
            session_id="s1",
            operation="playground.stream",
            request_digest=digest,
        )
        store.transition_execution(execution_id="exec_life_2", to_status=ExecutionStatus.RUNNING)
        store.transition_execution(execution_id="exec_life_2", to_status=ExecutionStatus.CANCELLED)
        with pytest.raises(IllegalLifecycleTransitionError):
            store.transition_execution(execution_id="exec_life_2", to_status=ExecutionStatus.COMPLETED)
    finally:
        store.close()


def test_concurrent_idempotency_single_winner_and_conflict(isolated_env):
    store = PlaygroundStateStore(isolated_env / "state.db")
    try:
        barrier = threading.Barrier(6)
        digest = canonical_request_digest({"query": "same"})

        def _worker(idx: int) -> str:
            barrier.wait(timeout=5)
            slot = store.acquire_idempotency(
                user_id="alice",
                session_id="s1",
                operation="playground.run",
                idempotency_key="idem-race-1",
                request_digest=digest,
                execution_id=f"exec_w_{idx}",
            )
            return slot["action"]

        with ThreadPoolExecutor(max_workers=6) as pool:
            actions = list(pool.map(_worker, range(6)))

        assert actions.count("EXECUTE") == 1
        assert actions.count("IN_PROGRESS") == 5

        # Different parameters under same key -> CONFLICT
        conflict = store.acquire_idempotency(
            user_id="alice",
            session_id="s1",
            operation="playground.run",
            idempotency_key="idem-race-1",
            request_digest=canonical_request_digest({"query": "different"}),
            execution_id="exec_conflict",
        )
        assert conflict["action"] == "CONFLICT"
    finally:
        store.close()


def test_tool_execute_idempotent_replay_across_restart_and_conflict(isolated_env, monkeypatch):
    calls = 0
    orig_exec = auth_mod.authorize_and_execute_tool

    def _counting_exec(**kwargs):
        nonlocal calls
        calls += 1
        return orig_exec(**kwargs)

    monkeypatch.setattr(server_mod, "authorize_and_execute_tool", _counting_exec)

    headers = {
        "x-user-id": "op-alice",
        "x-session-id": "sess-1",
        "Idempotency-Key": "idem-tool-read-1",
    }
    r1 = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers=headers,
        json={"tool_id": "corpus.read_docs", "arguments": {"limit": 2}},
    )
    assert r1.status_code == 200
    assert r1.headers.get("x-idempotent-replay") is None
    exec_id = r1.headers["x-execution-id"]
    assert calls == 1

    # Simulate process restart: clear in-memory store cache & reload from SQLite
    _simulate_restart()

    r2 = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers=headers,
        json={"tool_id": "corpus.read_docs", "arguments": {"limit": 2}},
    )
    assert r2.status_code == 200
    assert r2.headers.get("x-idempotent-replay") == "true"
    assert r2.headers.get("x-execution-id") == exec_id
    assert r2.json() == r1.json()
    assert calls == 1

    # Conflicting arguments with same key must reject with 409
    r_conflict = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers=headers,
        json={"tool_id": "corpus.read_docs", "arguments": {"limit": 5}},
    )
    assert r_conflict.status_code == 409

    # Execution lookup enforces ownership / operator access
    r_owner = _asgi(
        "GET",
        f"/api/playground/executions/{exec_id}",
        headers={"x-user-id": "op-alice"},
    )
    assert r_owner.status_code == 200
    assert r_owner.json()["execution"]["status"] == "COMPLETED"

    r_other = _asgi(
        "GET",
        f"/api/playground/executions/{exec_id}",
        headers={"x-user-id": "mallory"},
    )
    assert r_other.status_code == 403


def test_playground_run_retry_rules_and_idempotency(isolated_env, monkeypatch):
    attempt = 0

    def _flaky_run_strategy(req):
        nonlocal attempt
        attempt += 1
        if attempt == 1:
            return PlaygroundResponse(
                strategy="naive",
                strategy_name="Naive RAG",
                query=req.query,
                answer="",
                trace=[TraceEvent(step="init", node="init", detail="err", status="error")],
                metrics=RetrievalMetrics(available=False, reason="error"),
                usage=UsageSummary(llm_calls=0),
                total_latency_ms=2.0,
                error="Upstream rate limit exceeded with " + "sk-" + "secret1234567890",
            )
        return PlaygroundResponse(
            strategy="naive",
            strategy_name="Naive RAG",
            query=req.query,
            answer="Recovered answer.",
            trace=[TraceEvent(step="done", node="done", detail="ok", status="completed")],
            metrics=RetrievalMetrics(available=False, reason="stub"),
            usage=UsageSummary(llm_calls=1),
            total_latency_ms=2.0,
            error=None,
        )

    monkeypatch.setattr(server_mod, "run_strategy", _flaky_run_strategy)
    payload = {"strategy": "naive", "query": "What is PEP 518?"}
    headers = {"x-user-id": "alice", "x-session-id": "s1", "Idempotency-Key": "idem-run-retry"}

    r1 = _asgi("POST", "/api/playground/run", headers=headers, json=payload)
    assert r1.status_code == 200
    assert r1.json()["error"] is not None
    exec1 = r1.headers["x-execution-id"]
    assert attempt == 1

    # Without X-Retry-Failed, failure outcome replays deterministically without re-running
    r2 = _asgi("POST", "/api/playground/run", headers=headers, json=payload)
    assert r2.status_code == 200
    assert r2.headers.get("x-idempotent-replay") == "true"
    assert r2.headers.get("x-execution-id") == exec1
    assert attempt == 1

    # Secret must not appear in execution record error_detail
    exec_rec = _asgi("GET", f"/api/playground/executions/{exec1}", headers={"x-user-id": "alice"}).json()["execution"]
    assert exec_rec["status"] == "FAILED"
    assert ("sk-" + "secret1234567890") not in (exec_rec["error_detail"] or "")

    # Explicit X-Retry-Failed rotates execution_id and succeeds cleanly
    r3 = _asgi(
        "POST",
        "/api/playground/run",
        headers={**headers, "X-Retry-Failed": "true"},
        json=payload,
    )
    assert r3.status_code == 200
    assert r3.headers.get("x-idempotent-replay") is None
    exec2 = r3.headers["x-execution-id"]
    assert exec2 != exec1
    assert r3.json()["answer"] == "Recovered answer."
    assert attempt == 2

    # Once COMPLETED, even X-Retry-Failed replays completed output without duplicate execution
    r4 = _asgi(
        "POST",
        "/api/playground/run",
        headers={**headers, "X-Retry-Failed": "true"},
        json=payload,
    )
    assert r4.status_code == 200
    assert r4.headers.get("x-idempotent-replay") == "true"
    assert attempt == 2


def test_tools_stream_authorization_approval_resume_and_replay(isolated_env):
    # 1. Unauthorized executor cannot stream graph.rebuild_index
    unauth = _asgi(
        "POST",
        "/api/playground/tools/stream",
        headers={"x-user-id": "alice", "x-session-id": "s1"},
        json={"tool_id": "graph.rebuild_index", "arguments": {"corpus_mode": "demo_peps"}},
    )
    assert unauth.status_code == 200
    unauth_events = _parse_sse_frames(unauth.text)
    assert [e["type"] for e in unauth_events][-1] == "RUN_ERROR"
    assert unauth_events[-1]["code"] == "AUTHORIZATION_DENIED"
    unauth_exec = _asgi(
        "GET",
        f"/api/playground/executions/{unauth.headers['x-execution-id']}",
        headers={"x-user-id": "alice"},
    ).json()["execution"]
    assert unauth_exec["status"] == "FAILED"

    # 2. Operator requesting side-effecting tool pauses at APPROVAL_PENDING
    pending = _asgi(
        "POST",
        "/api/playground/tools/stream",
        headers={"x-user-id": "op-alice", "x-session-id": "s1"},
        json={"tool_id": "graph.rebuild_index", "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2}},
    )
    assert pending.status_code == 200
    pending_events = _parse_sse_frames(pending.text)
    pending_types = [e["type"] for e in pending_events]
    assert pending_types[0] == "RUN_STARTED"
    assert "CUSTOM" in pending_types
    assert pending_events[-1]["type"] == "RUN_ERROR"
    assert pending_events[-1]["code"] == "APPROVAL_REQUIRED"
    exec_id = pending.headers["x-execution-id"]
    approval_ev = [e for e in pending_events if e.get("name") == "archagenticrag.approval_required"][0]
    approval_id = approval_ev["value"]["approval_id"]

    exec_rec = _asgi("GET", f"/api/playground/executions/{exec_id}", headers={"x-user-id": "op-alice"}).json()["execution"]
    assert exec_rec["status"] == "APPROVAL_PENDING"

    # 3. Dedicated approver approves the request
    dec = _asgi(
        "POST",
        f"/api/playground/approvals/{approval_id}/decide",
        headers={"x-user-id": "approver-bob", "x-session-id": "s2"},
        json={"decision": "approve", "reason": "Verified bounded rebuild"},
    )
    assert dec.status_code == 200

    # 4. Resume same execution_id + approval_id with an Idempotency-Key -> streams TOOL_CALL_RESULT + RUN_FINISHED
    resumed_headers = {
        "x-user-id": "op-alice",
        "x-session-id": "s1",
        "X-Execution-Id": exec_id,
        "X-Approval-Id": approval_id,
        "Idempotency-Key": "idem-tool-stream-approved",
    }
    resumed = _asgi(
        "POST",
        "/api/playground/tools/stream",
        headers=resumed_headers,
        json={"tool_id": "graph.rebuild_index", "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2}},
    )
    assert resumed.status_code == 200
    resumed_events = _parse_sse_frames(resumed.text)
    resumed_types = [e["type"] for e in resumed_events]
    assert "TOOL_CALL_RESULT" in resumed_types
    assert resumed_types[-1] == "RUN_FINISHED"

    exec_done = _asgi("GET", f"/api/playground/executions/{exec_id}", headers={"x-user-id": "op-alice"}).json()["execution"]
    assert exec_done["status"] == "COMPLETED"

    # 5. Replay same Idempotency-Key -> replays without re-running (approval is single-use!)
    replay = _asgi(
        "POST",
        "/api/playground/tools/stream",
        headers=resumed_headers,
        json={"tool_id": "graph.rebuild_index", "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2}},
    )
    assert replay.status_code == 200
    assert replay.headers.get("x-idempotent-replay") == "true"
    replay_events = _parse_sse_frames(replay.text)
    assert replay_events[-1]["type"] == "RUN_FINISHED"
    assert replay_events[-1]["result"]["replayed"] is True


def test_tools_stream_timeout_and_playground_stream_cancel_replay(isolated_env, monkeypatch):
    # 1. Timeout in tools/stream maps cleanly to TIMED_OUT execution record
    def _timeout_exec(**kwargs):
        raise ToolTimeoutError("Exceeded " + "nvapi-" + "secret0000000000 deadline")

    monkeypatch.setattr("archagenticrag.playground.agui.authorize_and_execute_tool", _timeout_exec)
    t_resp = _asgi(
        "POST",
        "/api/playground/tools/stream",
        headers={"x-user-id": "op-alice", "x-session-id": "s1"},
        json={"tool_id": "corpus.read_docs", "arguments": {"limit": 1}},
    )
    t_events = _parse_sse_frames(t_resp.text)
    assert t_events[-1]["type"] == "RUN_ERROR"
    assert t_events[-1]["code"] == "TIMEOUT"
    assert "nvapi-" not in t_events[-1]["message"]
    t_exec = _asgi(
        "GET",
        f"/api/playground/executions/{t_resp.headers['x-execution-id']}",
        headers={"x-user-id": "op-alice"},
    ).json()["execution"]
    assert t_exec["status"] == "TIMED_OUT"

    # 2. Playground stream disconnect records CANCELLED, never COMPLETED, and rejects replay-as-finished
    async def _run_cancel_and_replay() -> tuple[dict[str, Any], list[dict[str, Any]]]:
        seen_calls = 0
        worker_entered = threading.Event()

        def _slow_strategy(req, **kwargs):
            nonlocal seen_calls
            seen_calls += 1
            worker_entered.set()
            cancel_event = kwargs.get("cancel_event")
            for _ in range(100):
                if cancel_event is not None and cancel_event.is_set():
                    from archagenticrag.playground.strategies import RunCancelledError
                    raise RunCancelledError("client disconnected")
                import time
                time.sleep(0.02)
            raise AssertionError("Should have been cancelled")

        monkeypatch.setattr("archagenticrag.playground.agui.run_strategy", _slow_strategy)

        headers = {
            "x-user-id": "alice",
            "x-session-id": "s1",
            "Idempotency-Key": "idem-stream-cancel",
        }
        payload = {"strategy": "naive", "query": "Cancel mid-stream"}
        raw_body = json.dumps(payload).encode("utf-8")

        # Drive real Starlette/FastAPI ASGI receive/send so http.disconnect fires after worker enters
        sent_req = False
        disconnect_gate = asyncio.Event()
        exec_id = ""
        body_chunks: list[bytes] = []

        async def _trigger_disconnect_once_running() -> None:
            for _ in range(100):
                if worker_entered.is_set():
                    disconnect_gate.set()
                    return
                await asyncio.sleep(0.01)
            disconnect_gate.set()

        async def _receive() -> dict[str, Any]:
            nonlocal sent_req
            if not sent_req:
                sent_req = True
                return {"type": "http.request", "body": raw_body, "more_body": False}
            await disconnect_gate.wait()
            return {"type": "http.disconnect"}

        async def _send(message: dict[str, Any]) -> None:
            nonlocal exec_id
            if message["type"] == "http.response.start":
                for k, v in message.get("headers", []):
                    if k.lower() == b"x-execution-id":
                        exec_id = v.decode("latin-1")
            elif message["type"] == "http.response.body":
                chunk = message.get("body", b"")
                if chunk:
                    body_chunks.append(chunk)

        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/api/playground/stream",
            "raw_path": b"/api/playground/stream",
            "query_string": b"",
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(raw_body)).encode("ascii")),
                (b"x-user-id", b"alice"),
                (b"x-session-id", b"s1"),
                (b"idempotency-key", b"idem-stream-cancel"),
            ],
            "client": ("127.0.0.1", 50000),
            "server": ("test", 80),
        }
        await asyncio.gather(
            server_mod.app(scope, _receive, _send),
            _trigger_disconnect_once_running(),
        )
        assert exec_id.startswith("exec_")
        assert not any(b"RUN_FINISHED" in c for c in body_chunks)

        transport = httpx.ASGITransport(app=server_mod.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            exec_resp = await client.get(f"/api/playground/executions/{exec_id}", headers={"x-user-id": "alice"})
            replay_resp = await client.post(
                "/api/playground/stream",
                headers={**headers, "X-Retry-Failed": "true"},
                json=payload,
            )
            assert seen_calls == 1
            assert replay_resp.headers.get("x-idempotent-replay") == "true"
            return exec_resp.json()["execution"], _parse_sse_frames(replay_resp.text)

    cancel_exec, replay_events = asyncio.run(_run_cancel_and_replay())
    assert cancel_exec["status"] == "CANCELLED"
    assert replay_events[-1]["type"] == "RUN_ERROR"
    assert replay_events[-1]["code"] == "CANCELLED"


def test_round1_remediation_aclose_execution_collisions_and_sanitized_errors(isolated_env, monkeypatch):
    # 1. aclose() / GeneratorExit cleanup finalizes both stream generators to CANCELLED
    async def _verify_aclose() -> tuple[list[ExecutionStatus], list[ExecutionStatus]]:
        pg_statuses: list[ExecutionStatus] = []
        tool_statuses: list[ExecutionStatus] = []

        req = StreamPlaygroundRequest(
            query="q", strategy="naive", corpus_mode="custom", document_text="doc", run_id="exec_aclose_pg"
        )
        gen = stream_playground_events(
            req,
            runner=lambda *a, **kw: PlaygroundResponse(
                strategy="naive", strategy_name="Naive", query="q", answer="ok"
            ),
            on_complete=lambda st, *_args: pg_statuses.append(st),
        )
        first = await anext(gen)
        assert '"RUN_STARTED"' in first
        await gen.aclose()

        store = PlaygroundStateStore(isolated_env / "aclose.db")
        try:
            reg = build_default_tool_registry()
            identity = resolve_agent_identity(role="reader", user_id="alice", session_id="s1")
            ctx = build_execution_context(identity, execution_id="exec_aclose_tool")
            tgen = stream_controlled_tool_events(
                registry=reg,
                store=store,
                context=ctx,
                tool_id="corpus.read_docs",
                arguments={"limit": 1},
                on_complete=lambda st, *_args: tool_statuses.append(st),
            )
            tfirst = await anext(tgen)
            assert '"RUN_STARTED"' in tfirst
            await tgen.aclose()
        finally:
            store.close()
        return pg_statuses, tool_statuses

    pg_st, tool_st = asyncio.run(_verify_aclose())
    assert pg_st == [ExecutionStatus.CANCELLED]
    assert tool_st == [ExecutionStatus.CANCELLED]

    # 2. Colliding X-Execution-Id on unkeyed /run and /stream returns 409, and
    # internal 500 error_detail never leaks raw exception text/paths
    def _boom_run(req):
        raise RuntimeError("DB failure at C:\\secret\\db\\host internal-node:5432")

    monkeypatch.setattr(server_mod, "run_strategy", _boom_run)
    r_err = _asgi(
        "POST",
        "/api/playground/run",
        headers={"x-user-id": "alice", "x-session-id": "s1", "X-Execution-Id": "exec_dup_1"},
        json={"strategy": "naive", "query": "boom"},
    )
    assert r_err.status_code == 500
    err_exec = _asgi("GET", "/api/playground/executions/exec_dup_1", headers={"x-user-id": "alice"}).json()["execution"]
    assert err_exec["status"] == "FAILED"
    assert "C:\\secret" not in (err_exec["error_detail"] or "")
    assert "internal-node" not in (err_exec["error_detail"] or "")

    r_dup_run = _asgi(
        "POST",
        "/api/playground/run",
        headers={"x-user-id": "alice", "x-session-id": "s1", "X-Execution-Id": "exec_dup_1"},
        json={"strategy": "naive", "query": "boom"},
    )
    assert r_dup_run.status_code == 409

    r_dup_stream = _asgi(
        "POST",
        "/api/playground/stream",
        headers={"x-user-id": "alice", "x-session-id": "s1", "X-Execution-Id": "exec_dup_1"},
        json={"strategy": "naive", "query": "boom"},
    )
    assert r_dup_stream.status_code == 409

    # 3. APPROVAL_PENDING tool execution cannot be hijacked by /run even with Idempotency-Key
    pending = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers={"x-user-id": "op-alice", "x-session-id": "s1", "X-Execution-Id": "exec_pending_tool"},
        json={"tool_id": "graph.rebuild_index", "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2}},
    )
    assert pending.status_code == 409
    hijack = _asgi(
        "POST",
        "/api/playground/run",
        headers={
            "x-user-id": "op-alice",
            "x-session-id": "s1",
            "X-Execution-Id": "exec_pending_tool",
            "Idempotency-Key": "idem-hijack",
        },
        json={"strategy": "naive", "query": "hijack"},
    )
    assert hijack.status_code == 409

    # 4. Retry with same Idempotency-Key + X-Retry-Failed + original X-Execution-Id rotates cleanly,
    # and strategy_error replay preserves code="STRATEGY_ERROR"
    calls = {"n": 0}

    def _strat_err_then_ok(req, **kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            return PlaygroundResponse(
                strategy="naive",
                strategy_name="Naive RAG",
                query=req.query,
                answer="",
                error="Upstream error details",
                warnings=["Warning with " + "nvapi-" + "SecretWarningToken123"],
            )
        return PlaygroundResponse(strategy="naive", strategy_name="Naive RAG", query=req.query, answer="Fixed.")

    monkeypatch.setattr("archagenticrag.playground.agui.run_strategy", _strat_err_then_ok)
    monkeypatch.setattr(server_mod, "run_strategy", _strat_err_then_ok)

    s1 = _asgi(
        "POST",
        "/api/playground/stream",
        headers={
            "x-user-id": "alice",
            "x-session-id": "s1",
            "Idempotency-Key": "idem-strat-err",
            "X-Execution-Id": "exec_retry_same_hdr",
        },
        json={"strategy": "naive", "query": "test"},
    )
    assert s1.status_code == 200
    s1_ev = _parse_sse_frames(s1.text)
    assert s1_ev[-1]["code"] == "STRATEGY_ERROR"
    snap = [e["snapshot"] for e in s1_ev if e["type"] == "STATE_SNAPSHOT"][0]
    assert "SecretWarningToken123" not in json.dumps(snap)

    s_replay = _asgi(
        "POST",
        "/api/playground/stream",
        headers={"x-user-id": "alice", "x-session-id": "s1", "Idempotency-Key": "idem-strat-err"},
        json={"strategy": "naive", "query": "test"},
    )
    assert s_replay.headers.get("x-idempotent-replay") == "true"
    assert _parse_sse_frames(s_replay.text)[-1]["code"] == "STRATEGY_ERROR"

    # Retrying with original X-Execution-Id auto-rotates without IntegrityError (no 500)
    s_retry = _asgi(
        "POST",
        "/api/playground/stream",
        headers={
            "x-user-id": "alice",
            "x-session-id": "s1",
            "Idempotency-Key": "idem-strat-err",
            "X-Execution-Id": "exec_retry_same_hdr",
            "X-Retry-Failed": "true",
        },
        json={"strategy": "naive", "query": "test"},
    )
    assert s_retry.status_code == 200
    assert s_retry.headers["x-execution-id"] != "exec_retry_same_hdr"
    assert _parse_sse_frames(s_retry.text)[-1]["type"] == "RUN_FINISHED"

    # 5. Stale IN_PROGRESS idempotency record expires after expires_at
    store2 = PlaygroundStateStore(isolated_env / "ttl.db")
    try:
        d = canonical_request_digest({"q": 1})
        w1 = store2.acquire_idempotency(
            user_id="alice",
            session_id="s1",
            operation="playground.run",
            idempotency_key="idem-ttl-inprog",
            request_digest=d,
            execution_id="exec_ttl_1",
            ttl_seconds=5.0,
            now=100.0,
        )
        assert w1["action"] == "EXECUTE"
        w2 = store2.acquire_idempotency(
            user_id="alice",
            session_id="s1",
            operation="playground.run",
            idempotency_key="idem-ttl-inprog",
            request_digest=d,
            execution_id="exec_ttl_1",
            ttl_seconds=5.0,
            now=200.0,
        )
        assert w2["action"] == "EXECUTE"
        assert w2["record"]["execution_id"] != "exec_ttl_1"
    finally:
        store2.close()


def test_http_ten_concurrent_idempotent_requests_and_approval_resume_race(isolated_env, monkeypatch):
    # 1. 10 simultaneous HTTP POST /api/playground/run requests with identical Idempotency-Key
    calls_lock = threading.Lock()
    run_calls = 0
    release_gate = threading.Event()
    first_entered = threading.Event()

    def _gated_strategy(req):
        nonlocal run_calls
        with calls_lock:
            run_calls += 1
        first_entered.set()
        release_gate.wait(timeout=5.0)
        return PlaygroundResponse(
            strategy="naive",
            strategy_name="Naive RAG",
            query=req.query,
            answer="Ten-way single winner.",
            trace=[TraceEvent(step="done", node="done", detail="ok")],
            metrics=RetrievalMetrics(available=False, reason="stub"),
            usage=UsageSummary(llm_calls=1),
            total_latency_ms=1.0,
        )

    monkeypatch.setattr(server_mod, "run_strategy", _gated_strategy)
    headers_10 = {"x-user-id": "alice", "x-session-id": "s10", "Idempotency-Key": "idem-10-way-http"}
    payload_10 = {"strategy": "naive", "query": "10 concurrent duplicate test"}

    # Phase A: True cold-start simultaneous 10-thread burst hitting get_state_store() + acquire_idempotency
    _simulate_restart()
    winner_barrier = threading.Barrier(10)
    collisions_done = {"count": 0}

    def _call_one(idx: int) -> httpx.Response:
        winner_barrier.wait(timeout=5.0)
        resp = _asgi("POST", "/api/playground/run", headers=headers_10, json=payload_10)
        with calls_lock:
            collisions_done["count"] += 1
            if collisions_done["count"] >= 9:
                # Let the in-flight winner complete once all other 9 requests have returned 409
                release_gate.set()
        return resp

    with ThreadPoolExecutor(max_workers=10) as pool:
        responses = list(pool.map(_call_one, range(10)))

    assert run_calls == 1
    assert any(r.status_code == 200 and r.headers.get("x-idempotent-replay") is None for r in responses)
    # While the winner is gated on the 9 others, all 9 overlapping calls receive 409 EXECUTION_IN_PROGRESS
    assert [r.status_code for r in responses].count(200) == 1
    assert [r.status_code for r in responses].count(409) == 9
    for r in responses:
        if r.status_code == 409:
            assert r.json()["code"] == "EXECUTION_IN_PROGRESS"

    # Subsequent replay returns cached 200 without re-executing
    replay_10 = _asgi("POST", "/api/playground/run", headers=headers_10, json=payload_10)
    assert replay_10.status_code == 200
    assert replay_10.headers.get("x-idempotent-replay") == "true"
    assert replay_10.json()["answer"] == "Ten-way single winner."
    assert run_calls == 1

    # 2. Strategy error in /api/playground/run sanitizes paths/secrets before storing error_detail
    def _dirty_err_strategy(req):
        return PlaygroundResponse(
            strategy="naive",
            strategy_name="Naive RAG",
            query=req.query,
            answer="",
            error="Failure at C:\\private\\secrets\\key.txt using " + "nvapi-" + "DirtyToken987654321",
        )

    monkeypatch.setattr(server_mod, "run_strategy", _dirty_err_strategy)
    err_resp = _asgi(
        "POST",
        "/api/playground/run",
        headers={"x-user-id": "alice", "x-session-id": "s10", "X-Execution-Id": "exec_dirty_err"},
        json={"strategy": "naive", "query": "dirty err"},
    )
    assert err_resp.status_code == 200
    err_exec = _asgi("GET", "/api/playground/executions/exec_dirty_err", headers={"x-user-id": "alice"}).json()["execution"]
    assert "C:\\private" not in (err_exec["error_detail"] or "")
    assert "DirtyToken987654321" not in (err_exec["error_detail"] or "")

    # 3. Concurrent APPROVAL_PENDING resumption race (unkeyed & distinct Idempotency-Keys)
    handler_calls = 0
    handler_lock = threading.Lock()
    orig_authorize = auth_mod.authorize_and_execute_tool

    def _slow_authorize(**kwargs):
        nonlocal handler_calls
        out, meta = orig_authorize(**kwargs)
        with handler_lock:
            handler_calls += 1
        import time

        time.sleep(0.06)
        return out, meta

    monkeypatch.setattr(server_mod, "authorize_and_execute_tool", _slow_authorize)

    pend_resp = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers={"x-user-id": "op-alice", "x-session-id": "s1", "X-Execution-Id": "exec_resume_race"},
        json={"tool_id": "graph.rebuild_index", "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2}},
    )
    assert pend_resp.status_code == 409
    apr_id = pend_resp.json()["approval"]["approval_id"]

    dec = _asgi(
        "POST",
        f"/api/playground/approvals/{apr_id}/decide",
        headers={"x-user-id": "approver-bob", "x-session-id": "s2"},
        json={"decision": "approve", "reason": "Race test"},
    )
    assert dec.status_code == 200

    resume_barrier = threading.Barrier(6)

    def _race_resume(i: int) -> httpx.Response:
        resume_barrier.wait(timeout=5.0)
        hdrs = {
            "x-user-id": "op-alice",
            "x-session-id": "s1",
            "X-Execution-Id": "exec_resume_race",
            "X-Approval-Id": apr_id,
        }
        if i % 2 == 0:
            hdrs["Idempotency-Key"] = f"idem-race-resume-{i}"
        return _asgi(
            "POST",
            "/api/playground/tools/execute",
            headers=hdrs,
            json={"tool_id": "graph.rebuild_index", "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2}},
        )

    with ThreadPoolExecutor(max_workers=6) as pool:
        resume_resps = list(pool.map(_race_resume, range(6)))

    resume_codes = [r.status_code for r in resume_resps]
    assert resume_codes.count(200) == 1
    assert resume_codes.count(409) == 5
    assert 500 not in resume_codes
    assert handler_calls == 1

    final_exec = _asgi("GET", "/api/playground/executions/exec_resume_race", headers={"x-user-id": "op-alice"}).json()["execution"]
    assert final_exec["status"] == "COMPLETED"

    # 4. Balanced TOOL_CALL_START / TOOL_CALL_END on tools/stream error & approval paths
    stream_pend = _asgi(
        "POST",
        "/api/playground/tools/stream",
        headers={"x-user-id": "op-alice", "x-session-id": "s1"},
        json={"tool_id": "graph.rebuild_index", "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2}},
    )
    pend_ev = _parse_sse_frames(stream_pend.text)
    assert [e["type"] for e in pend_ev].count("TOOL_CALL_START") == 1
    assert [e["type"] for e in pend_ev].count("TOOL_CALL_END") == 1
    assert pend_ev[-1]["type"] == "RUN_ERROR"

    stream_denied = _asgi(
        "POST",
        "/api/playground/tools/stream",
        headers={"x-user-id": "alice", "x-session-id": "s1"},
        json={"tool_id": "graph.rebuild_index", "arguments": {"corpus_mode": "demo_peps"}},
    )
    denied_ev = _parse_sse_frames(stream_denied.text)
    assert [e["type"] for e in denied_ev].count("TOOL_CALL_START") == 1
    assert [e["type"] for e in denied_ev].count("TOOL_CALL_END") == 1
    assert denied_ev[-1]["code"] == "AUTHORIZATION_DENIED"
