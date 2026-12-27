"""M2 (Phase 11.1) agent identity, tool authorization, bound approval, and audit tests."""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import time
from typing import Any

import httpx
import pytest

from archagenticrag.playground.authorization import (
    ApprovalInvalidError,
    ApprovalRequiredError,
    AuthorizationDeniedError,
    InvalidToolArgumentsError,
    ToolNotFoundError,
    authorize_and_execute_tool,
    build_default_tool_registry,
    build_execution_context,
    canonical_args_digest,
    resolve_agent_identity,
)
from archagenticrag.playground import security as security_mod
from archagenticrag.playground import server as server_mod
from archagenticrag.playground.store import PlaygroundStateStore


def _asgi(method: str, path: str, **kwargs: Any) -> httpx.Response:
    async def _call() -> httpx.Response:
        transport = httpx.ASGITransport(app=server_mod.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.request(method, path, **kwargs)

    return asyncio.run(_call())


@pytest.fixture
def isolated_env(tmp_path, monkeypatch):
    monkeypatch.setenv("PLAYGROUND_CACHE_DIR", str(tmp_path / "pg_cache"))
    monkeypatch.setenv("PLAYGROUND_OPERATOR_USERS", "op-alice")
    monkeypatch.delenv("PLAYGROUND_API_TOKEN", raising=False)
    monkeypatch.delenv("PLAYGROUND_ENV", raising=False)
    server_mod._STORE_CACHE.clear()
    security_mod.reset_rate_limiter()
    yield tmp_path
    for st in server_mod._STORE_CACHE.values():
        st.close()
    server_mod._STORE_CACHE.clear()
    security_mod.reset_rate_limiter()


def test_identity_ignores_unknown_role_claims_and_enforces_least_privilege():
    # Spoofed/unknown role collapses to reader; executor lacks graph:write / cache:write
    spoofed = resolve_agent_identity(role="superadmin", user_id="u1", session_id="s1")
    assert spoofed.role == "reader"
    assert "graph.rebuild_index" not in spoofed.allowed_tools

    executor = resolve_agent_identity(role="executor", user_id="u1", session_id="s1")
    assert "corpus.read_docs" in executor.allowed_tools
    assert "graph.rebuild_index" not in executor.allowed_tools


def test_authorized_unauthorized_unknown_and_invalid_args(isolated_env):
    store = PlaygroundStateStore(isolated_env / "state.db")
    reg = build_default_tool_registry()
    reader = resolve_agent_identity(role="reader", user_id="alice", session_id="s1")
    ctx = build_execution_context(reader, execution_id="exec_1")

    # Authorized low-risk read-only tool
    out, meta = authorize_and_execute_tool(
        registry=reg,
        store=store,
        context=ctx,
        tool_id="corpus.read_docs",
        arguments={"limit": 3},
    )
    assert out.total_count >= 1
    assert len(out.doc_ids) <= 3
    assert meta["execution_id"] == "exec_1"

    # Unauthorized side-effecting tool for reader
    with pytest.raises(AuthorizationDeniedError):
        authorize_and_execute_tool(
            registry=reg,
            store=store,
            context=ctx,
            tool_id="graph.rebuild_index",
            arguments={"corpus_mode": "demo_peps"},
        )

    # Unknown tool rejected
    with pytest.raises(ToolNotFoundError):
        authorize_and_execute_tool(
            registry=reg,
            store=store,
            context=ctx,
            tool_id="shell.exec",
            arguments={},
        )

    # Extra/invalid arguments rejected (extra='forbid')
    with pytest.raises(InvalidToolArgumentsError):
        authorize_and_execute_tool(
            registry=reg,
            store=store,
            context=ctx,
            tool_id="corpus.read_docs",
            arguments={"limit": 5, "unexpected_flag": True},
        )

    events = store.list_audit_events(execution_id="exec_1")
    decisions = {e["decision"] for e in events}
    assert {"ALLOWED", "EXECUTED", "DENIED"}.issubset(decisions)
    store.close()


def test_approval_lifecycle_binding_expiry_tamper_reuse_and_rejection(isolated_env):
    db_file = isolated_env / "state.db"
    store = PlaygroundStateStore(db_file)
    reg = build_default_tool_registry()
    op = resolve_agent_identity(role="operator", user_id="op-alice", session_id="s1")
    ctx = build_execution_context(op, execution_id="exec_approval")
    args = {"corpus_mode": "demo_peps", "max_chunks": 2, "force_rebuild": True}

    # 1. Missing approval creates PENDING record bound to exact args digest
    with pytest.raises(ApprovalRequiredError) as exc_info:
        authorize_and_execute_tool(
            registry=reg,
            store=store,
            context=ctx,
            tool_id="graph.rebuild_index",
            arguments=args,
        )
    approval = exc_info.value.approval
    approval_id = approval["approval_id"]
    assert approval["status"] == "PENDING"
    assert approval["execution_id"] == "exec_approval"

    # 2. Cannot execute while PENDING
    with pytest.raises(ApprovalInvalidError, match="pending"):
        authorize_and_execute_tool(
            registry=reg,
            store=store,
            context=ctx,
            tool_id="graph.rebuild_index",
            arguments=args,
            approval_id=approval_id,
        )

    # 3. Approve in DB, then test persistence across store reopen (process restart)
    ok, _, decided = store.decide_approval(
        approval_id=approval_id, decision="approve", decided_by="op-alice", reason="verified"
    )
    assert ok and decided["status"] == "APPROVED"
    store.close()

    reopened = PlaygroundStateStore(db_file)

    # 4. Argument tampering after approval MUST fail without consuming approval
    with pytest.raises(ApprovalInvalidError, match="do not match"):
        authorize_and_execute_tool(
            registry=reg,
            store=reopened,
            context=ctx,
            tool_id="graph.rebuild_index",
            arguments={**args, "max_chunks": 5},
            approval_id=approval_id,
        )

    # 5. Different execution / user binding MUST fail
    other_ctx = build_execution_context(op, execution_id="exec_other")
    with pytest.raises(ApprovalInvalidError, match="execution ID"):
        authorize_and_execute_tool(
            registry=reg,
            store=reopened,
            context=other_ctx,
            tool_id="graph.rebuild_index",
            arguments=args,
            approval_id=approval_id,
        )

    # 6. Valid execution succeeds and atomically consumes approval
    out, _ = authorize_and_execute_tool(
        registry=reg,
        store=reopened,
        context=ctx,
        tool_id="graph.rebuild_index",
        arguments=args,
        approval_id=approval_id,
    )
    assert out.total_nodes >= 0

    # 7. Replay / reuse of consumed approval MUST fail
    with pytest.raises(ApprovalInvalidError, match="consumed"):
        authorize_and_execute_tool(
            registry=reg,
            store=reopened,
            context=ctx,
            tool_id="graph.rebuild_index",
            arguments=args,
            approval_id=approval_id,
        )

    # 8. Expired approval MUST fail
    exp_rec = reopened.create_or_get_pending_approval(
        user_id="op-alice",
        session_id="s1",
        execution_id="exec_exp",
        tool_id="cache.purge_graphs",
        args_digest=canonical_args_digest({"purge_all": True}),
        policy_version="v1",
        ttl_seconds=5.0,
        now=1000.0,
    )
    reopened.decide_approval(
        approval_id=exp_rec["approval_id"],
        decision="approve",
        decided_by="op-alice",
        now=1001.0,
    )
    ok_exp, reason_exp, _ = reopened.verify_and_consume_approval(
        approval_id=exp_rec["approval_id"],
        user_id="op-alice",
        session_id="s1",
        execution_id="exec_exp",
        tool_id="cache.purge_graphs",
        args_digest=canonical_args_digest({"purge_all": True}),
        policy_version="v1",
        now=2000.0,
    )
    assert not ok_exp and "expired" in reason_exp.lower()

    # 9. Rejected approval cannot execute
    with pytest.raises(ApprovalRequiredError) as rej_exc:
        authorize_and_execute_tool(
            registry=reg,
            store=reopened,
            context=ctx,
            tool_id="cache.purge_graphs",
            arguments={"purge_all": False, "cache_key": "nonexistent"},
        )
    rej_id = rej_exc.value.approval["approval_id"]
    reopened.decide_approval(approval_id=rej_id, decision="reject", decided_by="op-alice")
    with pytest.raises(ApprovalInvalidError, match="rejected"):
        authorize_and_execute_tool(
            registry=reg,
            store=reopened,
            context=ctx,
            tool_id="cache.purge_graphs",
            arguments={"purge_all": False, "cache_key": "nonexistent"},
            approval_id=rej_id,
        )
    reopened.close()


def test_concurrent_approval_consumption_allows_only_one_winner(isolated_env):
    store = PlaygroundStateStore(isolated_env / "concurrent.db")
    digest = canonical_args_digest({"purge_all": True})
    apr = store.create_or_get_pending_approval(
        user_id="op-alice",
        session_id="s1",
        execution_id="exec_conc",
        tool_id="cache.purge_graphs",
        args_digest=digest,
        policy_version="v1",
    )
    store.decide_approval(approval_id=apr["approval_id"], decision="approve", decided_by="op-alice")

    def _consume(_i: int) -> bool:
        ok, _, _ = store.verify_and_consume_approval(
            approval_id=apr["approval_id"],
            user_id="op-alice",
            session_id="s1",
            execution_id="exec_conc",
            tool_id="cache.purge_graphs",
            args_digest=digest,
            policy_version="v1",
        )
        return ok

    with ThreadPoolExecutor(max_workers=6) as pool:
        outcomes = list(pool.map(_consume, range(6)))

    assert outcomes.count(True) == 1
    assert outcomes.count(False) == 5
    store.close()


def test_revoked_permission_and_http_api_enforcement(isolated_env):
    # Direct API bypass / escalation attempt: normal caller cannot run operator tool
    escalated = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers={"X-User-Id": "eve", "X-Session-Id": "s1"},
        json={
            "tool_id": "graph.rebuild_index",
            "arguments": {"corpus_mode": "demo_peps", "force_rebuild": True},
        },
    )
    assert escalated.status_code == 403

    # Operator requests rebuild -> HTTP 409 APPROVAL_REQUIRED
    op_headers = {"X-User-Id": "op-alice", "X-Session-Id": "s1"}
    r_req = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers=op_headers,
        json={
            "tool_id": "graph.rebuild_index",
            "execution_id": "exec_http_1",
            "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2, "force_rebuild": True},
        },
    )
    assert r_req.status_code == 409
    apr_id = r_req.json()["approval"]["approval_id"]

    # Automated agent identity cannot approve human gate
    bot_decide = _asgi(
        "POST",
        f"/api/playground/approvals/{apr_id}/decide",
        headers={**op_headers, "X-Approver-Id": "agent"},
        json={"decision": "approve", "reason": "self-approve"},
    )
    assert bot_decide.status_code == 403

    # Another user cannot approve op-alice's request
    other_decide = _asgi(
        "POST",
        f"/api/playground/approvals/{apr_id}/decide",
        headers={"X-User-Id": "eve", "X-Session-Id": "s1"},
        json={"decision": "approve", "reason": "hijack"},
    )
    assert other_decide.status_code == 403

    # Spoofed X-Approver-Id != X-User-Id MUST fail 403
    spoof_decide = _asgi(
        "POST",
        f"/api/playground/approvals/{apr_id}/decide",
        headers={**op_headers, "X-Approver-Id": "other-human"},
        json={"decision": "approve", "reason": "spoof"},
    )
    assert spoof_decide.status_code == 403

    # Operator approves, then executes cleanly
    ok_decide = _asgi(
        "POST",
        f"/api/playground/approvals/{apr_id}/decide",
        headers={**op_headers, "X-Approver-Id": "op-alice"},
        json={"decision": "approve", "reason": "confirmed"},
    )
    assert ok_decide.status_code == 200

    ok_exec = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers=op_headers,
        json={
            "tool_id": "graph.rebuild_index",
            "execution_id": "exec_http_1",
            "approval_id": apr_id,
            "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2, "force_rebuild": True},
        },
    )
    assert ok_exec.status_code == 200
    assert ok_exec.json()["status"] == "completed"

    # Mutating /api/playground/graph/index (force_rebuild=True) also enforces approval & operator permission
    gi_unauth = _asgi(
        "POST",
        "/api/playground/graph/index",
        headers={"X-User-Id": "eve", "X-Session-Id": "s1"},
        json={"corpus_mode": "demo_peps", "max_chunks": 2, "extractor": "heuristic", "force_rebuild": True},
    )
    assert gi_unauth.status_code == 403

    gi_req = _asgi(
        "POST",
        "/api/playground/graph/index",
        headers={**op_headers, "X-Execution-Id": "exec_gi_1"},
        json={"corpus_mode": "demo_peps", "max_chunks": 2, "extractor": "heuristic", "force_rebuild": True},
    )
    assert gi_req.status_code == 409
    gi_apr = gi_req.json()["approval"]["approval_id"]

    assert (
        _asgi(
            "POST",
            f"/api/playground/approvals/{gi_apr}/decide",
            headers=op_headers,
            json={"decision": "approve", "reason": "ok"},
        ).status_code
        == 200
    )
    gi_ok = _asgi(
        "POST",
        "/api/playground/graph/index",
        headers={**op_headers, "X-Execution-Id": "exec_gi_1", "X-Approval-Id": gi_apr},
        json={"corpus_mode": "demo_peps", "max_chunks": 2, "extractor": "heuristic", "force_rebuild": True},
    )
    assert gi_ok.status_code == 200

    # Revoke permission for op-alice -> subsequent corpus.read_docs MUST fail with 403
    rev = _asgi(
        "POST",
        "/api/playground/permissions/revoke",
        headers=op_headers,
        json={"subject_type": "user", "subject_id": "op-alice", "permission": "corpus:read"},
    )
    assert rev.status_code == 200

    denied_after_revoke = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers=op_headers,
        json={"tool_id": "corpus.read_docs", "arguments": {"limit": 5}},
    )
    assert denied_after_revoke.status_code == 403

    # Audit trail records full sequence
    audit = _asgi("GET", "/api/playground/audit?execution_id=exec_http_1", headers=op_headers)
    assert audit.status_code == 200
    assert len(audit.json()["events"]) >= 4


def test_m2_remediation_guards_and_persistent_agent_revocation(isolated_env, monkeypatch):
    op_headers = {"X-User-Id": "op-alice", "X-Session-Id": "s1"}

    # 1. graph.force_rebuild=True is blocked across /run, /stream, and /compare
    for path in ("/api/playground/run", "/api/playground/stream"):
        res = _asgi(
            "POST",
            path,
            headers=op_headers,
            json={"query": "PEP 518", "strategy": "graph", "graph": {"force_rebuild": True}},
        )
        assert res.status_code == 403
    comp_res = _asgi(
        "POST",
        "/api/playground/compare",
        headers=op_headers,
        json={"query": "PEP 518", "strategies": ["graph"], "graph": {"force_rebuild": True}},
    )
    assert comp_res.status_code == 403

    # 2. force_rebuild=True with extractor="llm" is explicitly rejected (no silent heuristic downgrade)
    gi_llm = _asgi(
        "POST",
        "/api/playground/graph/index",
        headers=op_headers,
        json={"corpus_mode": "demo_peps", "max_chunks": 2, "extractor": "llm", "force_rebuild": True},
    )
    assert gi_llm.status_code == 400

    # 3. ValidationError does NOT echo sensitive document_text in error or audit log
    with pytest.raises(InvalidToolArgumentsError) as val_exc:
        authorize_and_execute_tool(
            registry=build_default_tool_registry(),
            store=server_mod.get_state_store(),
            context=build_execution_context(
                resolve_agent_identity(role="reader", user_id="reader-1", session_id="s1"),
                execution_id="exec_val",
            ),
            tool_id="retrieval.search",
            arguments={
                "query": "test",
                "corpus_mode": "custom",
                "document_text": "PRIVATE_DOC_MARKER_998877",
                "extra_forbidden": 1,
            },
        )
    assert "PRIVATE_DOC_MARKER_998877" not in str(val_exc.value)
    val_audit = server_mod.get_state_store().list_audit_events(execution_id="exec_val")
    assert all("PRIVATE_DOC_MARKER_998877" not in ev["detail"] for ev in val_audit)

    # 4. Deterministic agent_id persists across requests and revocation blocks subsequent requests
    tools_resp = _asgi("GET", "/api/playground/tools", headers={"X-User-Id": "eve", "X-Session-Id": "s2"})
    assert tools_resp.status_code == 200
    eve_agent_id = tools_resp.json()["identity"]["agent_id"]

    rev_agent = _asgi(
        "POST",
        "/api/playground/permissions/revoke",
        headers={"X-User-Id": "eve", "X-Session-Id": "s2"},
        json={"subject_type": "agent", "subject_id": eve_agent_id, "permission": "*"},
    )
    assert rev_agent.status_code == 200
    assert _asgi("GET", "/api/playground/tools", headers={"X-User-Id": "eve", "X-Session-Id": "s2"}).status_code == 403
    assert _asgi("GET", "/api/playground/audit", headers={"X-User-Id": "eve", "X-Session-Id": "s2"}).status_code == 403
    assert _asgi("GET", "/api/playground/approvals", headers={"X-User-Id": "eve", "X-Session-Id": "s2"}).status_code == 403

    # 5. PLAYGROUND_APPROVERS separates requester from approver and allows listing pending approvals
    monkeypatch.setenv("PLAYGROUND_APPROVERS", "sec-approver")
    req_resp = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers=op_headers,
        json={
            "tool_id": "graph.rebuild_index",
            "execution_id": "exec_sep_1",
            "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2, "force_rebuild": True},
        },
    )
    assert req_resp.status_code == 409
    apr_id = req_resp.json()["approval"]["approval_id"]

    # Requester op-alice cannot self-approve when PLAYGROUND_APPROVERS is configured
    self_apr = _asgi(
        "POST",
        f"/api/playground/approvals/{apr_id}/decide",
        headers=op_headers,
        json={"decision": "approve"},
    )
    assert self_apr.status_code == 403

    # Dedicated approver sec-approver CAN list and approve
    approver_list = _asgi(
        "GET",
        "/api/playground/approvals",
        headers={"X-User-Id": "sec-approver", "X-Session-Id": "admin-s"},
    )
    assert approver_list.status_code == 200
    assert any(a["approval_id"] == apr_id for a in approver_list.json()["approvals"])

    ok_apr = _asgi(
        "POST",
        f"/api/playground/approvals/{apr_id}/decide",
        headers={"X-User-Id": "sec-approver", "X-Session-Id": "admin-s"},
        json={"decision": "approve", "reason": "dual-control ok"},
    )
    assert ok_apr.status_code == 200


def test_production_identity_headers_fail_closed_and_block_self_approval(isolated_env, monkeypatch):
    prod_token = "prod-closure-token-123456"
    monkeypatch.setenv("PLAYGROUND_ENV", "production")
    monkeypatch.setenv("PLAYGROUND_API_TOKEN", prod_token)
    monkeypatch.setenv("PLAYGROUND_OPERATOR_USERS", "op-alice")
    monkeypatch.setenv("PLAYGROUND_APPROVERS", "op-alice,sec-approver")
    monkeypatch.delenv("PLAYGROUND_TRUST_IDENTITY_HEADERS", raising=False)

    # Without explicit PLAYGROUND_TRUST_IDENTITY_HEADERS=1 in production, spoofed X-User-Id is ignored
    spoofed_tools = _asgi(
        "GET",
        "/api/playground/tools",
        headers={"X-Playground-Token": prod_token, "X-User-Id": "op-alice", "X-Session-Id": "s1"},
    )
    assert spoofed_tools.status_code == 200
    assert spoofed_tools.json()["identity"]["user_id"] == "authenticated-user"
    assert spoofed_tools.json()["identity"]["role"] == "executor"

    spoofed_exec = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers={"X-Playground-Token": prod_token, "X-User-Id": "op-alice", "X-Session-Id": "s1"},
        json={"tool_id": "graph.rebuild_index", "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2}},
    )
    assert spoofed_exec.status_code == 403

    # Explicit trusted-proxy opt-in restores verified proxy header binding,
    # yet self-approval remains blocked in production even if requester is in PLAYGROUND_APPROVERS
    monkeypatch.setenv("PLAYGROUND_TRUST_IDENTITY_HEADERS", "1")
    trusted_req = _asgi(
        "POST",
        "/api/playground/tools/execute",
        headers={"X-Playground-Token": prod_token, "X-User-Id": "op-alice", "X-Session-Id": "s1"},
        json={"tool_id": "graph.rebuild_index", "arguments": {"corpus_mode": "demo_peps", "max_chunks": 2}},
    )
    assert trusted_req.status_code == 409
    apr_id = trusted_req.json()["approval"]["approval_id"]

    self_approve = _asgi(
        "POST",
        f"/api/playground/approvals/{apr_id}/decide",
        headers={"X-Playground-Token": prod_token, "X-User-Id": "op-alice", "X-Session-Id": "admin-s"},
        json={"decision": "approve", "reason": "self-approve attempt"},
    )
    assert self_approve.status_code == 403

    other_approve = _asgi(
        "POST",
        f"/api/playground/approvals/{apr_id}/decide",
        headers={"X-Playground-Token": prod_token, "X-User-Id": "sec-approver", "X-Session-Id": "admin-s"},
        json={"decision": "approve", "reason": "independent approver"},
    )
    assert other_approve.status_code == 200
