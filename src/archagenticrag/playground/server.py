"""FastAPI HTTP server for the ArchAgenticRAG Five-Architecture RAG Playground.

Runs in the root ``.venv`` so it reuses ``src/archagenticrag/`` directly with zero
duplication of ingestion, retrieval, providers, or ir-measures evaluation.

Run:
    .venv/Scripts/uvicorn archagenticrag.playground.server:app --reload --port 8000
"""

from __future__ import annotations

from contextlib import asynccontextmanager
import hmac
import json
import logging
import os
import re
import threading
import time
from typing import Any, Literal
import uuid

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from archagenticrag.playground.agui import (
    StreamPlaygroundRequest,
    sanitize_snapshot_payload,
    stream_controlled_tool_events,
    stream_idempotent_replay_events,
    stream_multi_agent_events,
    stream_playground_events,
)
from archagenticrag.playground.multi_agent import (
    BudgetExceededError,
    CircularDelegationError,
    InvalidDelegationError,
    MultiAgentRunRequest,
    RecursiveDelegationError,
    UnauthorizedDelegationError,
    UnknownAgentError,
    build_default_agent_registry,
    run_multi_agent_workflow,
)
from archagenticrag.playground.authorization import (
    ApprovalInvalidError,
    ApprovalRequiredError,
    AuthorizationDeniedError,
    InvalidToolArgumentsError,
    ToolTimeoutError,
    ToolNotFoundError,
    authorize_and_execute_tool,
    build_default_tool_registry,
    build_execution_context,
    resolve_agent_identity,
)
from archagenticrag.playground.store import (
    ExecutionStatus,
    IllegalLifecycleTransitionError,
    VersionConflictError,
    PlaygroundStateStore,
    canonical_request_digest,
    get_state_db_path,
)

from archagenticrag.playground.corpus import (
    SUPPORTED_EMBEDDING_MODELS,
    SUPPORTED_RERANKER_MODELS,
    get_qdrant_api_key,
    get_qdrant_collection,
    get_qdrant_url,
    list_corpus_docs,
    load_corpus_documents,
    load_demo_questions,
    probe_qdrant_server,
)
from archagenticrag.playground.graph_rag import build_or_load_graph, list_cached_graphs
from archagenticrag.playground.providers import (
    BudgetAndUsageCallback,
    build_playground_llm,
    failover_meta,
    list_configured_providers,
    loaded_pricing_count,
    redact_secrets,
    resolve_selected_provider,
)
from archagenticrag.playground.schemas import (
    CompareRequest,
    CompareResponse,
    GraphIndexRequest,
    GraphIndexResponse,
    GraphPayload,
    PlaygroundMetaResponse,
    PlaygroundRequest,
    PlaygroundResponse,
)
from archagenticrag.playground.security import (
    BodySizeLimitMiddleware,
    get_cors_origins,
    get_environment_name,
    is_auth_required,
    is_production_env,
    rate_limit_dependency,
    require_playground_auth,
    sanitize_error_detail,
    validate_security_startup,
)
from archagenticrag.playground.strategies import (
    STRATEGY_CATALOG,
    compare_strategies,
    get_modular_options,
    run_strategy,
)
from archagenticrag.providers import ProviderError

_LOGGER = logging.getLogger("archagenticrag.playground.server")
_STORE_LOCK = threading.Lock()
_STORE_CACHE: dict[str, PlaygroundStateStore] = {}
_TOOL_REGISTRY = build_default_tool_registry()
_AGENT_REGISTRY = build_default_agent_registry()


def get_state_store() -> PlaygroundStateStore:
    with _STORE_LOCK:
        db_path = str(get_state_db_path())
        if db_path not in _STORE_CACHE:
            _STORE_CACHE[db_path] = PlaygroundStateStore(db_path)
        return _STORE_CACHE[db_path]


def _parse_csv_env(name: str) -> set[str]:
    return {
        item.strip()
        for item in os.environ.get(name, "").split(",")
        if item.strip()
    }


_BOT_APPROVER_RE = re.compile(r"\b(agent|llm|model|workflow|tool|bot|assistant)\b", re.IGNORECASE)


def _resolve_caller_identity(request: Request):
    """Resolve user, session, and server-side role strictly from trusted headers/config.

    Never reads role, allowed_tools, or capabilities from request bodies or model outputs.
    In production, trusting proxy-injected ``X-User-Id`` / ``X-Session-Id`` headers fails
    closed by default (``PLAYGROUND_TRUST_IDENTITY_HEADERS`` unset/false); opt in explicitly
    with ``PLAYGROUND_TRUST_IDENTITY_HEADERS=1`` only behind an authenticating reverse proxy
    or BFF that strips client-supplied identity headers.
    """
    raw_trust = os.environ.get("PLAYGROUND_TRUST_IDENTITY_HEADERS", "").strip().lower()
    if is_production_env():
        trust_headers = raw_trust in {"1", "true", "yes"}
    else:
        trust_headers = raw_trust not in {"0", "false", "no"}
    user_id = (
        (request.headers.get("x-user-id") or "local-dev").strip()[:128] or "local-dev"
        if trust_headers
        else "authenticated-user"
    )
    session_id = (
        (request.headers.get("x-session-id") or "default").strip()[:128] or "default"
        if trust_headers
        else "default"
    )
    operators = _parse_csv_env("PLAYGROUND_OPERATOR_USERS")
    role = "operator" if user_id in operators else "executor"
    return resolve_agent_identity(
        role=role,
        user_id=user_id,
        session_id=session_id,
        agent_type="playground_http",
    )


def _ensure_not_revoked(identity, permissions: set[str] | frozenset[str] = frozenset({"*"})) -> None:
    revoked, reason = get_state_store().is_revoked(
        user_id=identity.user_id,
        session_id=identity.session_id,
        agent_id=identity.agent_id,
        permissions=permissions,
    )
    if revoked:
        raise HTTPException(status_code=403, detail=reason or "Permissions have been revoked.")


class _StrictApiModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ToolExecuteApiRequest(_StrictApiModel):
    tool_id: str = Field(min_length=1, max_length=128)
    arguments: dict[str, Any] = Field(default_factory=dict)
    execution_id: str | None = Field(default=None, max_length=128)
    approval_id: str | None = Field(default=None, max_length=128)
    idempotency_key: str | None = Field(default=None, max_length=128)
    thread_id: str | None = Field(default=None, max_length=128)


def _extract_idempotency(request: Request, body_key: str | None = None) -> tuple[str | None, bool]:
    raw_key = (request.headers.get("idempotency-key") or body_key or "").strip()[:128]
    retry_failed = request.headers.get("x-retry-failed", "").strip().lower() in {"1", "true", "yes"}
    return (raw_key or None), retry_failed


def _finalize_tracked_outcome(
    *,
    store: PlaygroundStateStore,
    user_id: str,
    operation: str,
    idempotency_key: str | None,
    execution_id: str,
    status: ExecutionStatus,
    http_status: int,
    payload: Any,
    error_code: str | None = None,
    error_detail: str | None = None,
    retryable: bool = False,
) -> None:
    try:
        store.transition_execution(
            execution_id=execution_id,
            to_status=status,
            result_payload=payload if status == ExecutionStatus.COMPLETED else None,
            error_code=error_code,
            error_detail=error_detail,
        )
    except IllegalLifecycleTransitionError:
        pass
    if operation in {"playground.agents_run", "playground.agents_stream"}:
        ma_rec = store.get_multi_agent_execution(execution_id)
        if (
            ma_rec is not None
            and str(ma_rec["status"])
            not in {
                ExecutionStatus.COMPLETED.value,
                ExecutionStatus.FAILED.value,
                ExecutionStatus.CANCELLED.value,
                ExecutionStatus.TIMED_OUT.value,
            }
            and str(ma_rec["status"]) != status.value
        ):
            try:
                ownership_obj = json.loads(ma_rec["ownership_json"] or "{}")
            except ValueError:
                ownership_obj = {}
            try:
                store.update_multi_agent_execution_versioned(
                    execution_id=execution_id,
                    expected_version=int(ma_rec["version"]),
                    status=status.value,
                    ownership=ownership_obj,
                    result_payload=payload if isinstance(payload, dict) else None,
                    error_code=error_code,
                    error_detail=error_detail,
                )
            except (VersionConflictError, IllegalLifecycleTransitionError):
                pass
    if idempotency_key:
        store.finalize_idempotency(
            user_id=user_id,
            operation=operation,
            idempotency_key=idempotency_key,
            execution_id=execution_id,
            status=status,
            response_status=http_status,
            response_payload=payload,
            retryable=retryable,
        )


def _verify_multi_agent_resume_plan(
    *,
    store: PlaygroundStateStore,
    user_id: str,
    execution_id: str,
    plan_digest: str,
) -> None:
    existing_exec = store.get_execution(execution_id)
    if existing_exec is None:
        return
    if existing_exec["user_id"] != user_id:
        raise HTTPException(
            status_code=409,
            detail=f"Execution '{execution_id}' already exists in status '{existing_exec['status']}'.",
        )
    if existing_exec["status"] == ExecutionStatus.APPROVAL_PENDING.value:
        ma_rec = store.get_multi_agent_execution(execution_id)
        if ma_rec is not None and not hmac.compare_digest(str(ma_rec["request_digest"]), plan_digest):
            raise HTTPException(
                status_code=409,
                detail="Cannot modify multi-agent plan, query, or budget while resuming an APPROVAL_PENDING execution.",
            )


def _create_unkeyed_execution(
    *,
    store: PlaygroundStateStore,
    identity,
    operation: str,
    execution_id: str,
    req_digest: str,
    allow_approval_resume: bool = False,
) -> dict[str, Any]:
    try:
        return store.claim_or_create_execution(
            execution_id=execution_id,
            user_id=identity.user_id,
            session_id=identity.session_id,
            operation=operation,
            request_digest=req_digest,
            allow_approval_resume=allow_approval_resume,
        )
    except IllegalLifecycleTransitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


class ApprovalDecisionApiRequest(_StrictApiModel):
    decision: Literal["approve", "reject"]
    reason: str = Field(default="", max_length=240)


class RevokePermissionApiRequest(_StrictApiModel):
    subject_type: Literal["user", "session", "agent"]
    subject_id: str = Field(min_length=1, max_length=128)
    permission: str = Field(default="*", min_length=1, max_length=64)
    reason: str = Field(default="revoked_by_request", max_length=240)


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    validate_security_startup()
    get_state_store()
    yield


app = FastAPI(
    title="ArchAgenticRAG Playground API",
    version="0.1.0",
    description="Educational Five-Architecture RAG Playground reusing src/archagenticrag directly.",
    lifespan=_lifespan,
)

app.add_middleware(BodySizeLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_cors_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=[
        "Content-Type",
        "X-Playground-Token",
        "Authorization",
        "X-User-Id",
        "X-Session-Id",
        "X-Approver-Id",
        "X-Approval-Id",
        "X-Execution-Id",
        "Idempotency-Key",
    ],
)


@app.get("/health")
def health() -> dict[str, Any]:
    qdrant_configured = bool(
        os.environ.get("QDRANT_URL", "").strip()
        or get_qdrant_api_key()
    )
    return {
        "status": "ok",
        "service": "archagenticrag-playground",
        "environment": get_environment_name(),
        "auth_required": is_auth_required(),
        "qdrant_configured": qdrant_configured,
    }


@app.get("/health/ready")
def health_ready(check_qdrant: bool = False) -> JSONResponse:
    try:
        validate_security_startup()
        security_ok = True
    except RuntimeError as exc:
        _LOGGER.error("Readiness check failed security validation: %s", redact_secrets(exc))
        return JSONResponse(
            status_code=503,
            content={
                "status": "not_ready",
                "service": "archagenticrag-playground",
                "environment": get_environment_name(),
                "security_ok": False,
                "qdrant_checked": False,
                "qdrant_ok": None,
            },
        )

    qdrant_url_env = os.environ.get("QDRANT_URL", "").strip()
    qdrant_configured = bool(qdrant_url_env or get_qdrant_api_key())
    should_check_qdrant = (
        check_qdrant
        or qdrant_configured
        or get_qdrant_url() != "http://localhost:6333"
    )
    qdrant_ok: bool | None = None
    if should_check_qdrant:
        qdrant_ok, _ = probe_qdrant_server()

    ready = security_ok and (qdrant_ok is not False)
    return JSONResponse(
        status_code=200 if ready else 503,
        content={
            "status": "ready" if ready else "not_ready",
            "service": "archagenticrag-playground",
            "environment": get_environment_name(),
            "security_ok": security_ok,
            "qdrant_checked": should_check_qdrant,
            "qdrant_ok": qdrant_ok,
        },
    )


@app.get(
    "/api/playground/meta",
    response_model=PlaygroundMetaResponse,
    dependencies=[Depends(require_playground_auth)],
)
def playground_meta() -> PlaygroundMetaResponse:
    qdrant_ok, collections = probe_qdrant_server()
    return PlaygroundMetaResponse(
        strategies=STRATEGY_CATALOG,
        providers=list_configured_providers(),
        failover=failover_meta(),
        embedding_models=SUPPORTED_EMBEDDING_MODELS,
        reranker_models=SUPPORTED_RERANKER_MODELS,
        modular_options=get_modular_options(),
        demo_questions=load_demo_questions(limit=12),
        corpus_docs=list_corpus_docs(),
        qdrant_available=qdrant_ok,
        qdrant_collections=collections,
        default_qdrant_collection=get_qdrant_collection(),
        cached_graphs=list_cached_graphs(),
        pricing_models_loaded=loaded_pricing_count(),
    )


@app.post(
    "/api/playground/run",
    response_model=PlaygroundResponse,
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("run", 30)),
    ],
)
def playground_run(req: PlaygroundRequest, request: Request) -> PlaygroundResponse | JSONResponse:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity, {"playground:run"})
    if req.graph.force_rebuild:
        raise HTTPException(
            status_code=403,
            detail="Graph force_rebuild is not allowed via /api/playground/run; use /api/playground/graph/index or controlled tool execution with approval.",
        )

    store = get_state_store()
    idem_key, retry_failed = _extract_idempotency(request)
    req_digest = canonical_request_digest(req.model_dump(mode="json"))
    execution_id = (request.headers.get("x-execution-id") or "").strip()[:128] or f"exec_{uuid.uuid4().hex[:14]}"

    if idem_key:
        try:
            slot = store.acquire_idempotency(
                user_id=identity.user_id,
                session_id=identity.session_id,
                operation="playground.run",
                idempotency_key=idem_key,
                request_digest=req_digest,
                execution_id=execution_id,
                retry_failed=retry_failed,
            )
        except IllegalLifecycleTransitionError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

        action = slot["action"]
        rec = slot["record"]
        if action == "CONFLICT":
            raise HTTPException(
                status_code=409,
                detail="Idempotency-Key reused with different request parameters.",
            )
        if action == "IN_PROGRESS":
            return JSONResponse(
                status_code=409,
                content={
                    "detail": "Execution with this Idempotency-Key is currently in progress.",
                    "code": "EXECUTION_IN_PROGRESS",
                    "execution_id": rec["execution_id"],
                },
            )
        if action in {"REPLAY_COMPLETED", "REPLAY_PENDING", "REPLAY_TERMINAL"}:
            stored_payload = json.loads(rec["response_json"] or "{}")
            return JSONResponse(
                status_code=int(rec["response_status"] or 200),
                content=stored_payload,
                headers={"X-Idempotent-Replay": "true", "X-Execution-Id": str(rec["execution_id"])},
            )
        execution_id = str(rec["execution_id"])
    else:
        _create_unkeyed_execution(
            store=store,
            identity=identity,
            operation="playground.run",
            execution_id=execution_id,
            req_digest=req_digest,
        )

    store.transition_execution(execution_id=execution_id, to_status=ExecutionStatus.RUNNING)
    try:
        res = run_strategy(req)
        payload = sanitize_snapshot_payload(res.model_dump(mode="json"))
        if res.error is not None:
            _finalize_tracked_outcome(
                store=store,
                user_id=identity.user_id,
                operation="playground.run",
                idempotency_key=idem_key,
                execution_id=execution_id,
                status=ExecutionStatus.FAILED,
                http_status=200,
                payload=payload,
                error_code="STRATEGY_ERROR",
                error_detail=sanitize_error_detail(res.error),
                retryable=True,
            )
        else:
            _finalize_tracked_outcome(
                store=store,
                user_id=identity.user_id,
                operation="playground.run",
                idempotency_key=idem_key,
                execution_id=execution_id,
                status=ExecutionStatus.COMPLETED,
                http_status=200,
                payload=payload,
                retryable=False,
            )
        return JSONResponse(status_code=200, content=payload, headers={"X-Execution-Id": execution_id})
    except (ProviderError, ValueError) as exc:
        detail = sanitize_error_detail(exc)
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.run",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.FAILED,
            http_status=400,
            payload={"detail": detail},
            error_code=type(exc).__name__,
            error_detail=detail,
            retryable=False,
        )
        _LOGGER.warning("Playground run rejected (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=400, detail=detail) from exc
    except Exception as exc:
        detail = "Playground run failed due to an internal error."
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.run",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.FAILED,
            http_status=500,
            payload={"detail": detail},
            error_code=type(exc).__name__,
            error_detail=detail,
            retryable=True,
        )
        _LOGGER.error("Playground run failed (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=500, detail=detail) from exc


@app.post(
    "/api/playground/stream",
    response_model=None,
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("stream", 30)),
    ],
)
async def playground_stream(req: StreamPlaygroundRequest, request: Request) -> StreamingResponse | JSONResponse:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity, {"playground:run"})
    if req.graph.force_rebuild:
        raise HTTPException(
            status_code=403,
            detail="Graph force_rebuild is not allowed via /api/playground/stream; use /api/playground/graph/index or controlled tool execution with approval.",
        )

    store = get_state_store()
    idem_key, retry_failed = _extract_idempotency(request, req.idempotency_key)
    req_digest = canonical_request_digest(
        req.model_dump(mode="json", exclude={"idempotency_key", "run_id", "thread_id"})
    )
    execution_id = (
        (req.run_id or request.headers.get("x-execution-id") or "").strip()[:128]
        or f"exec_{uuid.uuid4().hex[:14]}"
    )

    if idem_key:
        try:
            slot = store.acquire_idempotency(
                user_id=identity.user_id,
                session_id=identity.session_id,
                operation="playground.stream",
                idempotency_key=idem_key,
                request_digest=req_digest,
                execution_id=execution_id,
                retry_failed=retry_failed,
            )
        except IllegalLifecycleTransitionError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

        action = slot["action"]
        rec = slot["record"]
        if action == "CONFLICT":
            raise HTTPException(
                status_code=409,
                detail="Idempotency-Key reused with different request parameters.",
            )
        if action == "IN_PROGRESS":
            return JSONResponse(
                status_code=409,
                content={
                    "detail": "Streaming execution with this Idempotency-Key is currently in progress.",
                    "code": "EXECUTION_IN_PROGRESS",
                    "execution_id": rec["execution_id"],
                },
            )
        if action in {"REPLAY_COMPLETED", "REPLAY_PENDING", "REPLAY_TERMINAL"}:
            stored_payload = json.loads(rec["response_json"] or "{}")
            return StreamingResponse(
                stream_idempotent_replay_events(
                    execution_id=str(rec["execution_id"]),
                    status=ExecutionStatus(str(rec["status"])),
                    payload=stored_payload,
                    thread_id=req.thread_id,
                ),
                media_type="text/event-stream",
                headers={
                    "Cache-Control": "no-cache, no-transform",
                    "Connection": "keep-alive",
                    "X-Accel-Buffering": "no",
                    "X-Idempotent-Replay": "true",
                    "X-Execution-Id": str(rec["execution_id"]),
                },
            )
        execution_id = str(rec["execution_id"])
    else:
        _create_unkeyed_execution(
            store=store,
            identity=identity,
            operation="playground.stream",
            execution_id=execution_id,
            req_digest=req_digest,
        )

    store.transition_execution(execution_id=execution_id, to_status=ExecutionStatus.RUNNING)
    stream_req = req.model_copy(update={"run_id": execution_id})

    def _on_complete(
        st: ExecutionStatus,
        http_status: int,
        payload: Any,
        err_code: str | None,
        err_detail: str | None,
        retryable: bool,
    ) -> None:
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.stream",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=st,
            http_status=http_status,
            payload=payload,
            error_code=err_code,
            error_detail=err_detail,
            retryable=retryable,
        )

    return StreamingResponse(
        stream_playground_events(
            stream_req,
            is_disconnected=request.is_disconnected,
            on_complete=_on_complete,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
            "X-Execution-Id": execution_id,
        },
    )


@app.post(
    "/api/playground/compare",
    response_model=CompareResponse,
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("compare", 10)),
    ],
)
def playground_compare(req: CompareRequest, request: Request) -> CompareResponse:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity, {"playground:run"})
    if req.graph.force_rebuild:
        raise HTTPException(
            status_code=403,
            detail="Graph force_rebuild is not allowed via /api/playground/compare; use /api/playground/graph/index or controlled tool execution with approval.",
        )
    try:
        return compare_strategies(req)
    except (ProviderError, ValueError) as exc:
        _LOGGER.warning("Playground compare rejected (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=400, detail=sanitize_error_detail(exc)) from exc
    except Exception as exc:
        _LOGGER.error("Playground compare failed (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=500, detail="Comparison failed due to an internal error.") from exc


@app.get(
    "/api/playground/graph/status",
    dependencies=[Depends(require_playground_auth)],
)
def graph_status() -> dict[str, object]:
    return {"cached_graphs": list_cached_graphs()}


@app.post(
    "/api/playground/graph/index",
    response_model=GraphIndexResponse,
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("graph_index", 10)),
    ],
)
def graph_index(req: GraphIndexRequest, request: Request) -> GraphIndexResponse:
    started = time.perf_counter()
    identity = _resolve_caller_identity(request)
    store = get_state_store()
    try:
        if req.force_rebuild:
            if req.extractor == "llm":
                raise HTTPException(
                    status_code=400,
                    detail="force_rebuild=True through controlled graph.rebuild_index supports extractor='heuristic' only.",
                )
            ctx = build_execution_context(
                identity,
                execution_id=request.headers.get("x-execution-id"),
            )
            approval_id = request.headers.get("x-approval-id")
            out, _ = authorize_and_execute_tool(
                registry=_TOOL_REGISTRY,
                store=store,
                context=ctx,
                tool_id="graph.rebuild_index",
                arguments={
                    "corpus_mode": req.corpus_mode,
                    "corpus_doc_ids": req.corpus_doc_ids,
                    "document_text": req.document_text,
                    "chunk_max_tokens": req.chunk_max_tokens,
                    "max_chunks": req.max_chunks,
                    "force_rebuild": True,
                },
                approval_id=approval_id,
            )
            payload = GraphPayload(
                cache_key=out.cache_key,
                cache_hit=out.cache_hit,
                extractor="heuristic",
                model_used="heuristic",
                chunks_indexed=out.chunks_indexed,
                total_nodes=out.total_nodes,
                total_edges=out.total_edges,
            )
            return GraphIndexResponse(
                graph=payload,
                corpus_label=req.corpus_mode,
                extraction_latency_ms=round((time.perf_counter() - started) * 1000, 2),
                llm_calls=0,
                warnings=[],
            )
        _ensure_not_revoked(identity, {"graph:build"})
        if "graph:build" not in identity.allowed_capabilities:
            raise HTTPException(status_code=403, detail="Caller lacks graph:build capability.")
        documents, corpus_label, corpus_key = load_corpus_documents(
            corpus_mode=req.corpus_mode,
            corpus_doc_ids=req.corpus_doc_ids,
            document_text=req.document_text,
            chunk_max_tokens=req.chunk_max_tokens,
        )
        llm = None
        model_used = "heuristic"
        callback = BudgetAndUsageCallback(max_calls=req.max_chunks + 2)
        if req.extractor == "llm":
            provider_id, model_id = resolve_selected_provider(req.provider, req.model)
            model_used = model_id
            llm, _ = build_playground_llm(
                provider=provider_id,
                model=model_id,
                temperature=0.0,
                max_tokens=req.max_tokens,
                timeout_s=req.timeout_s,
                auto_mode=not (req.provider or "").strip(),
            )
        nx_graph, meta, cache_hit = build_or_load_graph(
            documents=documents,
            corpus_key=corpus_key,
            max_chunks=req.max_chunks,
            extractor=req.extractor,
            llm=llm,
            model_used=model_used,
            force_rebuild=req.force_rebuild,
            config={"callbacks": [callback]},
        )
        store.append_audit_event(
            execution_id=request.headers.get("x-execution-id") or f"exec_gi_{int(started * 1000)}",
            user_id=identity.user_id,
            session_id=identity.session_id,
            agent_id=identity.agent_id,
            tool_id="graph.build_index",
            action="graph_index",
            decision="EXECUTED",
            detail=f"corpus_mode={req.corpus_mode} extractor={req.extractor} cache_hit={cache_hit}",
        )
        payload = GraphPayload(
            cache_key=str(meta.get("cache_key", "")),
            cache_hit=cache_hit,
            extractor=meta.get("extractor", req.extractor),
            model_used=meta.get("model_used"),
            chunks_indexed=int(meta.get("chunks_indexed", 0)),
            total_nodes=nx_graph.number_of_nodes(),
            total_edges=nx_graph.number_of_edges(),
        )
        return GraphIndexResponse(
            graph=payload,
            corpus_label=corpus_label,
            extraction_latency_ms=round((time.perf_counter() - started) * 1000, 2),
            llm_calls=callback.calls,
            warnings=list(meta.get("warnings", [])),
        )
    except HTTPException:
        raise
    except ApprovalRequiredError as exc:
        return JSONResponse(
            status_code=409,
            content={
                "detail": str(exc),
                "code": "APPROVAL_REQUIRED",
                "approval": exc.approval,
            },
        )
    except (AuthorizationDeniedError, ApprovalInvalidError) as exc:
        raise HTTPException(status_code=403, detail=sanitize_error_detail(exc)) from exc
    except ToolTimeoutError as exc:
        raise HTTPException(status_code=504, detail=sanitize_error_detail(exc)) from exc
    except (ProviderError, ValueError) as exc:
        _LOGGER.warning("Graph index rejected (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=400, detail=sanitize_error_detail(exc)) from exc
    except Exception as exc:
        _LOGGER.error("Graph index failed (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=500, detail="Graph indexing failed due to an internal error.") from exc


@app.get(
    "/api/playground/tools",
    dependencies=[Depends(require_playground_auth)],
)
def playground_list_tools(request: Request) -> dict[str, Any]:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity)
    return {
        "identity": {
            "agent_id": identity.agent_id,
            "role": identity.role,
            "user_id": identity.user_id,
            "session_id": identity.session_id,
            "allowed_capabilities": sorted(identity.allowed_capabilities),
            "allowed_tools": sorted(identity.allowed_tools),
        },
        "tools": _TOOL_REGISTRY.list_tools(),
    }


@app.post(
    "/api/playground/tools/execute",
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("tools", 20)),
    ],
)
def playground_execute_tool(req: ToolExecuteApiRequest, request: Request) -> JSONResponse:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity)
    store = get_state_store()
    idem_key, retry_failed = _extract_idempotency(request, req.idempotency_key)
    execution_id = (
        (req.execution_id or request.headers.get("x-execution-id") or "").strip()[:128]
        or f"exec_{uuid.uuid4().hex[:14]}"
    )
    approval_id = req.approval_id or request.headers.get("x-approval-id")
    req_digest = canonical_request_digest(
        {
            "tool_id": req.tool_id,
            "arguments": req.arguments,
            "execution_id": req.execution_id,
            "approval_id": approval_id,
        }
    )

    if idem_key:
        try:
            slot = store.acquire_idempotency(
                user_id=identity.user_id,
                session_id=identity.session_id,
                operation="playground.tool_execute",
                idempotency_key=idem_key,
                request_digest=req_digest,
                execution_id=execution_id,
                retry_failed=retry_failed,
            )
        except IllegalLifecycleTransitionError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

        action = slot["action"]
        rec = slot["record"]
        if action == "CONFLICT":
            raise HTTPException(
                status_code=409,
                detail="Idempotency-Key reused with different tool request parameters.",
            )
        if action == "IN_PROGRESS":
            return JSONResponse(
                status_code=409,
                content={
                    "detail": "Tool execution with this Idempotency-Key is currently in progress.",
                    "code": "EXECUTION_IN_PROGRESS",
                    "execution_id": rec["execution_id"],
                },
            )
        if action in {"REPLAY_COMPLETED", "REPLAY_PENDING", "REPLAY_TERMINAL"}:
            stored_payload = json.loads(rec["response_json"] or "{}")
            return JSONResponse(
                status_code=int(rec["response_status"] or 200),
                content=stored_payload,
                headers={"X-Idempotent-Replay": "true", "X-Execution-Id": str(rec["execution_id"])},
            )
        execution_id = str(rec["execution_id"])
    else:
        _create_unkeyed_execution(
            store=store,
            identity=identity,
            operation="playground.tool_execute",
            execution_id=execution_id,
            req_digest=req_digest,
            allow_approval_resume=True,
        )

    current_exec = store.get_execution(execution_id)
    if current_exec and current_exec["status"] == ExecutionStatus.CREATED.value:
        store.transition_execution(
            execution_id=execution_id,
            to_status=ExecutionStatus.AUTHORIZATION_PENDING,
        )

    ctx = build_execution_context(identity, execution_id=execution_id)
    try:
        output, meta = authorize_and_execute_tool(
            registry=_TOOL_REGISTRY,
            store=store,
            context=ctx,
            tool_id=req.tool_id,
            arguments=req.arguments,
            approval_id=approval_id,
        )
        store.transition_execution(execution_id=execution_id, to_status=ExecutionStatus.RUNNING)
        ok_payload = {
            "status": "completed",
            "tool_id": req.tool_id,
            "output": output.model_dump(mode="json"),
            "meta": meta,
        }
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.tool_execute",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.COMPLETED,
            http_status=200,
            payload=ok_payload,
            retryable=False,
        )
        return JSONResponse(status_code=200, content=ok_payload, headers={"X-Execution-Id": execution_id})
    except ToolNotFoundError as exc:
        detail = sanitize_error_detail(exc)
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.tool_execute",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.FAILED,
            http_status=404,
            payload={"detail": detail},
            error_code="TOOL_NOT_FOUND",
            error_detail=detail,
            retryable=False,
        )
        raise HTTPException(status_code=404, detail=detail) from exc
    except InvalidToolArgumentsError as exc:
        detail = sanitize_error_detail(exc)
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.tool_execute",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.FAILED,
            http_status=400,
            payload={"detail": detail},
            error_code="INVALID_ARGUMENTS",
            error_detail=detail,
            retryable=False,
        )
        raise HTTPException(status_code=400, detail=detail) from exc
    except ApprovalRequiredError as exc:
        err_msg = sanitize_error_detail(exc)
        pending_payload = {
            "detail": err_msg,
            "code": "APPROVAL_REQUIRED",
            "execution_id": execution_id,
            "approval": exc.approval,
        }
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.tool_execute",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.APPROVAL_PENDING,
            http_status=409,
            payload=pending_payload,
            error_code="APPROVAL_REQUIRED",
            error_detail=err_msg,
            retryable=False,
        )
        return JSONResponse(status_code=409, content=pending_payload, headers={"X-Execution-Id": execution_id})
    except (AuthorizationDeniedError, ApprovalInvalidError) as exc:
        detail = sanitize_error_detail(exc)
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.tool_execute",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.FAILED,
            http_status=403,
            payload={"detail": detail},
            error_code="AUTHORIZATION_DENIED",
            error_detail=detail,
            retryable=False,
        )
        raise HTTPException(status_code=403, detail=detail) from exc
    except ToolTimeoutError as exc:
        detail = sanitize_error_detail(exc)
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.tool_execute",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.TIMED_OUT,
            http_status=504,
            payload={"detail": detail},
            error_code="TIMEOUT",
            error_detail=detail,
            retryable=True,
        )
        raise HTTPException(status_code=504, detail=detail) from exc
    except Exception as exc:
        detail = "Controlled tool execution failed."
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.tool_execute",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.FAILED,
            http_status=500,
            payload={"detail": detail},
            error_code=type(exc).__name__,
            error_detail=detail,
            retryable=True,
        )
        _LOGGER.error("Tool execution failed (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=500, detail=detail) from exc


@app.post(
    "/api/playground/tools/stream",
    response_model=None,
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("tools_stream", 20)),
    ],
)
async def playground_stream_tool(req: ToolExecuteApiRequest, request: Request) -> StreamingResponse | JSONResponse:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity)
    store = get_state_store()
    idem_key, retry_failed = _extract_idempotency(request, req.idempotency_key)
    execution_id = (
        (req.execution_id or request.headers.get("x-execution-id") or "").strip()[:128]
        or f"exec_{uuid.uuid4().hex[:14]}"
    )
    approval_id = req.approval_id or request.headers.get("x-approval-id")
    req_digest = canonical_request_digest(
        {
            "tool_id": req.tool_id,
            "arguments": req.arguments,
            "execution_id": req.execution_id,
            "approval_id": approval_id,
        }
    )

    if idem_key:
        try:
            slot = store.acquire_idempotency(
                user_id=identity.user_id,
                session_id=identity.session_id,
                operation="playground.tool_stream",
                idempotency_key=idem_key,
                request_digest=req_digest,
                execution_id=execution_id,
                retry_failed=retry_failed,
            )
        except IllegalLifecycleTransitionError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

        action = slot["action"]
        rec = slot["record"]
        if action == "CONFLICT":
            raise HTTPException(
                status_code=409,
                detail="Idempotency-Key reused with different tool request parameters.",
            )
        if action == "IN_PROGRESS":
            return JSONResponse(
                status_code=409,
                content={
                    "detail": "Tool stream with this Idempotency-Key is currently in progress.",
                    "code": "EXECUTION_IN_PROGRESS",
                    "execution_id": rec["execution_id"],
                },
            )
        if action in {"REPLAY_COMPLETED", "REPLAY_PENDING", "REPLAY_TERMINAL"}:
            stored_payload = json.loads(rec["response_json"] or "{}")
            return StreamingResponse(
                stream_idempotent_replay_events(
                    execution_id=str(rec["execution_id"]),
                    status=ExecutionStatus(str(rec["status"])),
                    payload=stored_payload,
                    thread_id=req.thread_id,
                ),
                media_type="text/event-stream",
                headers={
                    "Cache-Control": "no-cache, no-transform",
                    "Connection": "keep-alive",
                    "X-Accel-Buffering": "no",
                    "X-Idempotent-Replay": "true",
                    "X-Execution-Id": str(rec["execution_id"]),
                },
            )
        execution_id = str(rec["execution_id"])
    else:
        _create_unkeyed_execution(
            store=store,
            identity=identity,
            operation="playground.tool_stream",
            execution_id=execution_id,
            req_digest=req_digest,
            allow_approval_resume=True,
        )

    current_exec = store.get_execution(execution_id)
    if current_exec and current_exec["status"] == ExecutionStatus.CREATED.value:
        store.transition_execution(
            execution_id=execution_id,
            to_status=ExecutionStatus.AUTHORIZATION_PENDING,
        )

    ctx = build_execution_context(identity, execution_id=execution_id)

    def _on_complete(
        st: ExecutionStatus,
        http_status: int,
        payload: Any,
        err_code: str | None,
        err_detail: str | None,
        retryable: bool,
    ) -> None:
        if st == ExecutionStatus.COMPLETED:
            try:
                store.transition_execution(execution_id=execution_id, to_status=ExecutionStatus.RUNNING)
            except IllegalLifecycleTransitionError:
                pass
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.tool_stream",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=st,
            http_status=http_status,
            payload=payload,
            error_code=err_code,
            error_detail=err_detail,
            retryable=retryable,
        )

    return StreamingResponse(
        stream_controlled_tool_events(
            registry=_TOOL_REGISTRY,
            store=store,
            context=ctx,
            tool_id=req.tool_id,
            arguments=req.arguments,
            approval_id=approval_id,
            thread_id=req.thread_id,
            on_complete=_on_complete,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
            "X-Execution-Id": execution_id,
        },
    )


@app.get(
    "/api/playground/executions/{execution_id}",
    dependencies=[Depends(require_playground_auth)],
)
def playground_get_execution(execution_id: str, request: Request) -> dict[str, Any]:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity)
    rec = get_state_store().get_execution(execution_id)
    if rec is None:
        raise HTTPException(status_code=404, detail="Execution record not found.")
    if rec["user_id"] != identity.user_id and identity.role != "operator":
        raise HTTPException(status_code=403, detail="Not authorized to inspect this execution.")
    return {"execution": rec}


@app.get(
    "/api/playground/approvals",
    dependencies=[Depends(require_playground_auth)],
)
def playground_list_approvals(request: Request) -> dict[str, Any]:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity)
    approvers = _parse_csv_env("PLAYGROUND_APPROVERS")
    items = get_state_store().list_approvals(
        user_id=identity.user_id,
        session_id=identity.session_id,
        include_all=(identity.user_id in approvers),
    )
    return {"approvals": items}


@app.post(
    "/api/playground/approvals/{approval_id}/decide",
    dependencies=[Depends(require_playground_auth)],
)
def playground_decide_approval(
    approval_id: str,
    req: ApprovalDecisionApiRequest,
    request: Request,
) -> JSONResponse:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity)
    approver_header = request.headers.get("x-approver-id", "").strip()[:128]
    if _BOT_APPROVER_RE.search(approver_header) or _BOT_APPROVER_RE.search(identity.user_id):
        raise HTTPException(
            status_code=403,
            detail="Automated agent identities cannot decide human approvals.",
        )
    if approver_header and approver_header != identity.user_id:
        raise HTTPException(
            status_code=403,
            detail="Approver header must match authenticated caller identity.",
        )
    approver = identity.user_id

    store = get_state_store()
    existing = store.get_approval(approval_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Approval request not found.")

    approvers = _parse_csv_env("PLAYGROUND_APPROVERS")
    is_dedicated_approver = identity.user_id in approvers
    if approvers and not is_dedicated_approver:
        raise HTTPException(
            status_code=403,
            detail="Caller is not in PLAYGROUND_APPROVERS allowlist.",
        )
    if is_production_env() and existing["user_id"] == identity.user_id:
        raise HTTPException(
            status_code=403,
            detail="Self-approval is disabled in production; configure a separate approver in PLAYGROUND_APPROVERS.",
        )
    if existing["user_id"] != identity.user_id and not is_dedicated_approver:
        raise HTTPException(
            status_code=403,
            detail="Not authorized to decide an approval bound to another user.",
        )
    if existing["session_id"] != identity.session_id and not is_dedicated_approver:
        raise HTTPException(
            status_code=403,
            detail="Not authorized to decide an approval bound to another session.",
        )

    ok, msg, updated = store.decide_approval(
        approval_id=approval_id,
        decision=req.decision,
        decided_by=approver,
        reason=req.reason,
    )
    store.append_audit_event(
        execution_id=existing["execution_id"],
        user_id=existing["user_id"],
        session_id=existing["session_id"],
        agent_id=identity.agent_id,
        tool_id=existing["tool_id"],
        action="approval_decision",
        decision="APPROVED" if (ok and req.decision == "approve") else ("REJECTED" if ok else "DENIED"),
        args_digest=existing["args_digest"],
        policy_version=existing["policy_version"],
        detail=f"{msg} by {approver}",
    )
    if not ok:
        raise HTTPException(status_code=409, detail=msg)
    return JSONResponse(status_code=200, content={"status": updated["status"], "approval": updated})


@app.post(
    "/api/playground/permissions/revoke",
    dependencies=[Depends(require_playground_auth)],
)
def playground_revoke_permission(
    req: RevokePermissionApiRequest,
    request: Request,
) -> JSONResponse:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity)
    is_self = (
        (req.subject_type == "user" and req.subject_id == identity.user_id)
        or (req.subject_type == "session" and req.subject_id == identity.session_id)
        or (req.subject_type == "agent" and req.subject_id == identity.agent_id)
    )
    if identity.role != "operator" and not is_self:
        raise HTTPException(
            status_code=403,
            detail="Only operators may revoke permissions for other subjects.",
        )
    rec = get_state_store().revoke_permission(
        subject_type=req.subject_type,
        subject_id=req.subject_id,
        permission=req.permission,
        revoked_by=identity.user_id,
        reason=req.reason,
    )
    return JSONResponse(status_code=200, content={"revocation": rec})


@app.get(
    "/api/playground/audit",
    dependencies=[Depends(require_playground_auth)],
)
def playground_list_audit(
    request: Request,
    execution_id: str | None = None,
    limit: int = 50,
) -> dict[str, Any]:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity)
    capped_limit = max(1, min(limit, 200))
    events = get_state_store().list_audit_events(
        execution_id=execution_id,
        user_id=None if identity.role == "operator" else identity.user_id,
        limit=capped_limit,
    )
    return {"events": events}


@app.get(
    "/api/pipelines",
    dependencies=[Depends(require_playground_auth)],
)
def legacy_pipelines():
    """Compatibility list for existing Simulator tab pointing at the same server."""
    return [
        {
            "id": s.id,
            "name": s.name,
            "description": s.description,
            "flashrag_class": ", ".join(s.uses_existing_modules),
            "retrieval_mode": s.tagline,
        }
        for s in STRATEGY_CATALOG
    ]


# ── Phase 12 Multi-Agent Coordination Endpoints ──────────────────────────────


@app.get(
    "/api/playground/agents",
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("agents_list", 60)),
    ],
)
def playground_list_agents(request: Request) -> dict[str, Any]:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity, {"agent:delegate"})
    return {
        "caller_identity": {
            "agent_id": identity.agent_id,
            "role": identity.role,
            "user_id": identity.user_id,
            "session_id": identity.session_id,
            "allowed_capabilities": sorted(identity.allowed_capabilities),
            "allowed_tools": sorted(identity.allowed_tools),
        },
        "agents": _AGENT_REGISTRY.list_agents(),
    }


@app.post(
    "/api/playground/agents/run",
    response_model=None,
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("agents_run", 20)),
    ],
)
def playground_agents_run(req: MultiAgentRunRequest, request: Request) -> JSONResponse:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity, {"agent:delegate", "playground:run"})
    store = get_state_store()
    idem_key, retry_failed = _extract_idempotency(request, req.idempotency_key)
    execution_id = (
        (req.execution_id or request.headers.get("x-execution-id") or "").strip()[:128]
        or f"exec_{uuid.uuid4().hex[:14]}"
    )
    approval_id = request.headers.get("x-approval-id")
    plan_digest = canonical_request_digest(
        req.model_dump(mode="json", exclude={"execution_id", "idempotency_key", "thread_id", "approvals"})
    )
    req_digest = canonical_request_digest(
        {
            **req.model_dump(mode="json", exclude={"execution_id", "idempotency_key", "thread_id"}),
            "header_approval_id": approval_id,
        }
    )
    _verify_multi_agent_resume_plan(
        store=store,
        user_id=identity.user_id,
        execution_id=execution_id,
        plan_digest=plan_digest,
    )

    if idem_key:
        try:
            slot = store.acquire_idempotency(
                user_id=identity.user_id,
                session_id=identity.session_id,
                operation="playground.agents_run",
                idempotency_key=idem_key,
                request_digest=req_digest,
                execution_id=execution_id,
                retry_failed=retry_failed,
            )
        except IllegalLifecycleTransitionError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

        action = slot["action"]
        rec = slot["record"]
        if action == "CONFLICT":
            raise HTTPException(
                status_code=409,
                detail="Idempotency-Key reused with different multi-agent parameters.",
            )
        if action == "IN_PROGRESS":
            return JSONResponse(
                status_code=409,
                content={
                    "detail": "Multi-agent execution with this Idempotency-Key is currently in progress.",
                    "code": "EXECUTION_IN_PROGRESS",
                    "execution_id": rec["execution_id"],
                },
            )
        if action in {"REPLAY_COMPLETED", "REPLAY_PENDING", "REPLAY_TERMINAL"}:
            stored_payload = json.loads(rec["response_json"] or "{}")
            return JSONResponse(
                status_code=int(rec["response_status"] or 200),
                content=stored_payload,
                headers={"X-Idempotent-Replay": "true", "X-Execution-Id": str(rec["execution_id"])},
            )
        execution_id = str(rec["execution_id"])
    else:
        _create_unkeyed_execution(
            store=store,
            identity=identity,
            operation="playground.agents_run",
            execution_id=execution_id,
            req_digest=req_digest,
            allow_approval_resume=True,
        )

    current_exec = store.get_execution(execution_id)
    try:
        if current_exec and current_exec["status"] == ExecutionStatus.CREATED.value:
            store.transition_execution(
                execution_id=execution_id,
                to_status=ExecutionStatus.AUTHORIZATION_PENDING,
            )
    except IllegalLifecycleTransitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    try:
        store.transition_execution(execution_id=execution_id, to_status=ExecutionStatus.RUNNING)
        res = run_multi_agent_workflow(
            req,
            caller_identity=identity,
            store=store,
            execution_id=execution_id,
            agent_registry=_AGENT_REGISTRY,
            tool_registry=_TOOL_REGISTRY,
            header_approval_id=approval_id,
        )
        payload = sanitize_snapshot_payload(res.model_dump(mode="json"))
        http_status = 409 if res.status == ExecutionStatus.APPROVAL_PENDING else 200
        resolved_error_code = (
            "APPROVAL_REQUIRED"
            if res.status == ExecutionStatus.APPROVAL_PENDING
            else (
                "CANCELLED"
                if res.status == ExecutionStatus.CANCELLED
                else (
                    "TIMEOUT"
                    if res.status == ExecutionStatus.TIMED_OUT
                    else (
                        next((t.error_code for t in res.tasks if t.error_code), "FAILED")
                        if res.status == ExecutionStatus.FAILED
                        else None
                    )
                )
            )
        )
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.agents_run",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=res.status,
            http_status=http_status,
            payload=payload,
            error_code=resolved_error_code,
            error_detail=sanitize_error_detail(res.error) if res.error else None,
            retryable=res.status in {ExecutionStatus.FAILED, ExecutionStatus.TIMED_OUT},
        )
        return JSONResponse(status_code=http_status, content=payload, headers={"X-Execution-Id": execution_id})
    except IllegalLifecycleTransitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except UnknownAgentError as exc:
        detail = sanitize_error_detail(exc)
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.agents_run",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.FAILED,
            http_status=404,
            payload={"detail": detail},
            error_code="UNKNOWN_AGENT",
            error_detail=detail,
            retryable=False,
        )
        raise HTTPException(status_code=404, detail=detail) from exc
    except (UnauthorizedDelegationError, AuthorizationDeniedError) as exc:
        detail = sanitize_error_detail(exc)
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.agents_run",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.FAILED,
            http_status=403,
            payload={"detail": detail},
            error_code="UNAUTHORIZED_DELEGATION",
            error_detail=detail,
            retryable=False,
        )
        raise HTTPException(status_code=403, detail=detail) from exc
    except (
        CircularDelegationError,
        RecursiveDelegationError,
        InvalidDelegationError,
        BudgetExceededError,
        ValueError,
    ) as exc:
        detail = sanitize_error_detail(exc)
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.agents_run",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.FAILED,
            http_status=400,
            payload={"detail": detail},
            error_code=type(exc).__name__,
            error_detail=detail,
            retryable=False,
        )
        raise HTTPException(status_code=400, detail=detail) from exc
    except Exception as exc:
        detail = "Multi-agent workflow failed due to an internal error."
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.agents_run",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=ExecutionStatus.FAILED,
            http_status=500,
            payload={"detail": detail},
            error_code=type(exc).__name__,
            error_detail=detail,
            retryable=True,
        )
        _LOGGER.error("Multi-agent run failed (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=500, detail=detail) from exc


@app.post(
    "/api/playground/agents/stream",
    response_model=None,
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("agents_stream", 20)),
    ],
)
async def playground_agents_stream(req: MultiAgentRunRequest, request: Request) -> StreamingResponse | JSONResponse:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity, {"agent:delegate", "playground:run"})
    store = get_state_store()
    idem_key, retry_failed = _extract_idempotency(request, req.idempotency_key)
    execution_id = (
        (req.execution_id or request.headers.get("x-execution-id") or "").strip()[:128]
        or f"exec_{uuid.uuid4().hex[:14]}"
    )
    approval_id = request.headers.get("x-approval-id")
    plan_digest = canonical_request_digest(
        req.model_dump(mode="json", exclude={"execution_id", "idempotency_key", "thread_id", "approvals"})
    )
    req_digest = canonical_request_digest(
        {
            **req.model_dump(mode="json", exclude={"execution_id", "idempotency_key", "thread_id"}),
            "header_approval_id": approval_id,
        }
    )
    _verify_multi_agent_resume_plan(
        store=store,
        user_id=identity.user_id,
        execution_id=execution_id,
        plan_digest=plan_digest,
    )

    if idem_key:
        try:
            slot = store.acquire_idempotency(
                user_id=identity.user_id,
                session_id=identity.session_id,
                operation="playground.agents_stream",
                idempotency_key=idem_key,
                request_digest=req_digest,
                execution_id=execution_id,
                retry_failed=retry_failed,
            )
        except IllegalLifecycleTransitionError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

        action = slot["action"]
        rec = slot["record"]
        if action == "CONFLICT":
            raise HTTPException(
                status_code=409,
                detail="Idempotency-Key reused with different multi-agent stream parameters.",
            )
        if action == "IN_PROGRESS":
            return JSONResponse(
                status_code=409,
                content={
                    "detail": "Multi-agent stream with this Idempotency-Key is currently in progress.",
                    "code": "EXECUTION_IN_PROGRESS",
                    "execution_id": rec["execution_id"],
                },
            )
        if action in {"REPLAY_COMPLETED", "REPLAY_PENDING", "REPLAY_TERMINAL"}:
            stored_payload = json.loads(rec["response_json"] or "{}")
            return StreamingResponse(
                stream_idempotent_replay_events(
                    execution_id=str(rec["execution_id"]),
                    status=ExecutionStatus(str(rec["status"])),
                    payload=stored_payload,
                    thread_id=req.thread_id,
                ),
                media_type="text/event-stream",
                headers={
                    "Cache-Control": "no-cache, no-transform",
                    "Connection": "keep-alive",
                    "X-Accel-Buffering": "no",
                    "X-Idempotent-Replay": "true",
                    "X-Execution-Id": str(rec["execution_id"]),
                },
            )
        execution_id = str(rec["execution_id"])
    else:
        _create_unkeyed_execution(
            store=store,
            identity=identity,
            operation="playground.agents_stream",
            execution_id=execution_id,
            req_digest=req_digest,
            allow_approval_resume=True,
        )

    current_exec = store.get_execution(execution_id)
    try:
        if current_exec and current_exec["status"] == ExecutionStatus.CREATED.value:
            store.transition_execution(
                execution_id=execution_id,
                to_status=ExecutionStatus.AUTHORIZATION_PENDING,
            )
        store.transition_execution(execution_id=execution_id, to_status=ExecutionStatus.RUNNING)
    except IllegalLifecycleTransitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    def _on_complete(
        st: ExecutionStatus,
        http_status: int,
        payload: Any,
        err_code: str | None,
        err_detail: str | None,
        retryable: bool,
    ) -> None:
        _finalize_tracked_outcome(
            store=store,
            user_id=identity.user_id,
            operation="playground.agents_stream",
            idempotency_key=idem_key,
            execution_id=execution_id,
            status=st,
            http_status=http_status,
            payload=payload,
            error_code=err_code,
            error_detail=err_detail,
            retryable=retryable,
        )

    return StreamingResponse(
        stream_multi_agent_events(
            req,
            caller_identity=identity,
            store=store,
            execution_id=execution_id,
            agent_registry=_AGENT_REGISTRY,
            tool_registry=_TOOL_REGISTRY,
            header_approval_id=approval_id,
            is_disconnected=request.is_disconnected,
            on_complete=_on_complete,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
            "X-Execution-Id": execution_id,
        },
    )


@app.get(
    "/api/playground/agents/executions/{execution_id}",
    dependencies=[Depends(require_playground_auth)],
)
def playground_get_multi_agent_execution(execution_id: str, request: Request) -> dict[str, Any]:
    identity = _resolve_caller_identity(request)
    _ensure_not_revoked(identity)
    store = get_state_store()
    ma_rec = store.get_multi_agent_execution(execution_id)
    if ma_rec is None:
        raise HTTPException(status_code=404, detail="Multi-agent execution record not found.")
    if ma_rec["user_id"] != identity.user_id and identity.role != "operator":
        raise HTTPException(status_code=403, detail="Not authorized to inspect this multi-agent execution.")
    delegations = store.list_delegation_records(execution_id)
    return {
        "execution": {
            "execution_id": ma_rec["execution_id"],
            "user_id": ma_rec["user_id"],
            "session_id": ma_rec["session_id"],
            "status": ma_rec["status"],
            "coordinator_agent_id": ma_rec["coordinator_agent_id"],
            "version": ma_rec["version"],
            "budget": json.loads(ma_rec["budget_json"] or "{}"),
            "plan": json.loads(ma_rec["plan_json"] or "[]"),
            "ownership": json.loads(ma_rec["ownership_json"] or "{}"),
            "result": json.loads(ma_rec["result_json"]) if ma_rec.get("result_json") else None,
            "error_code": ma_rec.get("error_code"),
            "error_detail": ma_rec.get("error_detail"),
        },
        "delegations": delegations,
    }


def get_app() -> FastAPI:
    return app
