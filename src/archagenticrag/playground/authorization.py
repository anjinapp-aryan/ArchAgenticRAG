"""Phase 11.1 agent identity, tool registry, runtime authorization, and human approvals."""

from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeoutError
from dataclasses import dataclass
import hashlib
import json
import logging
import os
from pathlib import Path
from typing import Any, Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from archagenticrag.playground.corpus import list_corpus_docs
from archagenticrag.playground.graph_rag import build_or_load_graph, get_graph_cache_dir, list_cached_graphs
from archagenticrag.playground.providers import redact_secrets
from archagenticrag.playground.schemas import CorpusMode, GraphExtractorKind
from archagenticrag.playground.store import PlaygroundStateStore

_LOGGER = logging.getLogger("archagenticrag.playground.authorization")

RiskLevel = Literal["low", "medium", "high"]
SideEffectKind = Literal["read_only", "write_cache", "write_state"]
ApprovalPolicyKind = Literal["none", "required", "conditional"]


class AuthorizationDeniedError(PermissionError):
    """Raised when caller identity, permissions, or revocations deny execution."""


class ToolNotFoundError(LookupError):
    """Raised when an unregistered tool is requested."""


class InvalidToolArgumentsError(ValueError):
    """Raised when tool arguments fail strict schema validation."""


class ApprovalRequiredError(RuntimeError):
    """Raised when a side-effecting tool requires human approval before execution."""

    def __init__(self, message: str, *, approval: dict[str, Any]) -> None:
        super().__init__(message)
        self.approval = approval


class ApprovalInvalidError(PermissionError):
    """Raised when a supplied approval is expired, rejected, consumed, or mismatched."""


class ToolTimeoutError(TimeoutError):
    """Raised when a controlled tool execution exceeds its timeout."""


class _StrictToolModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AgentIdentity(BaseModel):
    """Server-resolved execution identity (never trusted from model outputs)."""

    model_config = ConfigDict(frozen=True)

    agent_id: str
    agent_type: str
    role: Literal["reader", "executor", "operator"]
    allowed_capabilities: frozenset[str]
    allowed_tools: frozenset[str]
    user_id: str
    session_id: str


class ExecutionContext(BaseModel):
    """Execution correlation metadata bound to an agent execution."""

    model_config = ConfigDict(frozen=True)

    execution_id: str
    trace_id: str
    user_id: str
    session_id: str
    agent_identity: AgentIdentity


_ROLE_POLICIES: dict[str, tuple[frozenset[str], frozenset[str]]] = {
    "reader": (
        frozenset({"corpus:read", "retrieval:read"}),
        frozenset({"corpus.read_docs", "retrieval.search"}),
    ),
    "executor": (
        frozenset({"corpus:read", "retrieval:read", "graph:build", "playground:run", "agent:delegate"}),
        frozenset({"corpus.read_docs", "retrieval.search"}),
    ),
    "operator": (
        frozenset(
            {
                "corpus:read",
                "retrieval:read",
                "graph:build",
                "graph:write",
                "cache:write",
                "playground:run",
                "agent:delegate",
            }
        ),
        frozenset(
            {
                "corpus.read_docs",
                "retrieval.search",
                "graph.rebuild_index",
                "cache.purge_graphs",
            }
        ),
    ),
}


def resolve_agent_identity(
    *,
    role: str = "executor",
    user_id: str = "anonymous",
    session_id: str = "default",
    agent_type: str = "playground_workflow",
    agent_id: str | None = None,
) -> AgentIdentity:
    """Construct a server-authorized ``AgentIdentity`` strictly from ``_ROLE_POLICIES``."""
    normalized_role = role if role in _ROLE_POLICIES else "reader"
    caps, tools = _ROLE_POLICIES[normalized_role]
    clean_user = (user_id or "anonymous").strip()[:128] or "anonymous"
    clean_session = (session_id or "default").strip()[:128] or "default"
    deterministic_id = f"agt_{hashlib.sha256(f'{agent_type}:{clean_user}:{clean_session}:{normalized_role}'.encode('utf-8')).hexdigest()[:12]}"
    return AgentIdentity(
        agent_id=agent_id or deterministic_id,
        agent_type=agent_type,
        role=normalized_role,  # type: ignore[arg-type]
        allowed_capabilities=caps,
        allowed_tools=tools,
        user_id=clean_user,
        session_id=clean_session,
    )


def build_execution_context(
    identity: AgentIdentity,
    *,
    execution_id: str | None = None,
    trace_id: str | None = None,
) -> ExecutionContext:
    eid = (execution_id or "").strip() or f"exec_{uuid.uuid4().hex[:14]}"
    tid = (trace_id or "").strip() or f"trace_{uuid.uuid4().hex[:14]}"
    return ExecutionContext(
        execution_id=eid,
        trace_id=tid,
        user_id=identity.user_id,
        session_id=identity.session_id,
        agent_identity=identity,
    )


def canonical_args_digest(validated_args: BaseModel | dict[str, Any]) -> str:
    """Deterministic SHA-256 digest of validated tool arguments."""
    payload = (
        validated_args.model_dump(mode="json")
        if isinstance(validated_args, BaseModel)
        else validated_args
    )
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class ToolSpec:
    tool_id: str
    description: str
    input_schema: type[BaseModel]
    output_schema: type[BaseModel]
    required_permissions: frozenset[str]
    risk_level: RiskLevel
    side_effect: SideEffectKind
    approval_policy: ApprovalPolicyKind
    handler: Callable[[BaseModel, ExecutionContext], BaseModel]
    policy_version: str = "v1"
    timeout_s: float = 30.0
    requires_approval_fn: Callable[[BaseModel], bool] | None = None

    def requires_approval(self, validated_args: BaseModel) -> bool:
        if self.approval_policy == "required":
            return True
        if self.approval_policy == "conditional" and self.requires_approval_fn is not None:
            return bool(self.requires_approval_fn(validated_args))
        return False


class ToolRegistry:
    """Controlled registry of explicitly registered tools."""

    def __init__(self) -> None:
        self._tools: dict[str, ToolSpec] = {}

    def register(self, spec: ToolSpec) -> None:
        if spec.tool_id in self._tools:
            raise ValueError(f"Duplicate tool registration: {spec.tool_id!r}")
        self._tools[spec.tool_id] = spec

    def get(self, tool_id: str) -> ToolSpec:
        if tool_id not in self._tools:
            raise ToolNotFoundError(f"Unknown or unregistered tool: {tool_id!r}")
        return self._tools[tool_id]

    def list_tools(self) -> list[dict[str, Any]]:
        return [
            {
                "tool_id": spec.tool_id,
                "description": spec.description,
                "required_permissions": sorted(spec.required_permissions),
                "risk_level": spec.risk_level,
                "side_effect": spec.side_effect,
                "approval_policy": spec.approval_policy,
                "policy_version": spec.policy_version,
                "timeout_s": spec.timeout_s,
            }
            for spec in self._tools.values()
        ]


# ── Built-in Controlled Tool Schemas & Handlers ───────────────────────────────


class CorpusReadInput(_StrictToolModel):
    limit: int = Field(default=20, ge=1, le=100)


class CorpusReadOutput(_StrictToolModel):
    doc_ids: list[str]
    total_count: int


def _handle_corpus_read(args: CorpusReadInput, _ctx: ExecutionContext) -> CorpusReadOutput:
    docs = list_corpus_docs()
    ids = [d.doc_id for d in docs[: args.limit]]
    return CorpusReadOutput(doc_ids=ids, total_count=len(docs))


class RetrievalSearchInput(_StrictToolModel):
    query: str = Field(min_length=1, max_length=1000)
    top_k: int = Field(default=4, ge=1, le=12)
    corpus_mode: Literal["demo_peps", "all_peps", "custom"] = "demo_peps"
    document_text: str | None = Field(default=None, max_length=100_000)


class RetrievalSearchOutput(_StrictToolModel):
    chunk_count: int
    doc_ids: list[str]


def _handle_retrieval_search(args: RetrievalSearchInput, _ctx: ExecutionContext) -> RetrievalSearchOutput:
    from archagenticrag.playground.corpus import load_corpus_documents

    docs, _, _ = load_corpus_documents(
        corpus_mode=args.corpus_mode,
        corpus_doc_ids=None,
        document_text=args.document_text,
        chunk_max_tokens=480,
    )
    terms = [t for t in args.query.lower().split() if len(t) > 2]
    scored = sorted(
        docs,
        key=lambda d: sum(d.page_content.lower().count(t) for t in terms),
        reverse=True,
    )[: args.top_k]
    return RetrievalSearchOutput(
        chunk_count=len(scored),
        doc_ids=[str(d.metadata.get("doc_id") or "") for d in scored],
    )


class GraphRebuildInput(_StrictToolModel):
    corpus_mode: Literal["demo_peps", "all_peps", "custom"] = "demo_peps"
    corpus_doc_ids: list[str] | None = Field(default=None, max_length=50)
    document_text: str | None = Field(default=None, max_length=100_000)
    chunk_max_tokens: int = Field(default=480, ge=64, le=1024)
    max_chunks: int = Field(default=8, ge=1, le=24)
    force_rebuild: bool = True


class GraphRebuildOutput(_StrictToolModel):
    cache_key: str
    cache_hit: bool
    chunks_indexed: int
    total_nodes: int
    total_edges: int


def _handle_graph_rebuild(args: GraphRebuildInput, _ctx: ExecutionContext) -> GraphRebuildOutput:
    from archagenticrag.playground.corpus import load_corpus_documents

    docs, _, corpus_key = load_corpus_documents(
        corpus_mode=args.corpus_mode,
        corpus_doc_ids=args.corpus_doc_ids,
        document_text=args.document_text,
        chunk_max_tokens=args.chunk_max_tokens,
    )
    nx_graph, meta, cache_hit = build_or_load_graph(
        documents=docs,
        corpus_key=corpus_key,
        max_chunks=args.max_chunks,
        extractor="heuristic",
        force_rebuild=args.force_rebuild,
    )
    return GraphRebuildOutput(
        cache_key=str(meta.get("cache_key", "")),
        cache_hit=cache_hit,
        chunks_indexed=int(meta.get("chunks_indexed", 0)),
        total_nodes=nx_graph.number_of_nodes(),
        total_edges=nx_graph.number_of_edges(),
    )


class PurgeGraphCacheInput(_StrictToolModel):
    cache_key: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]+$")
    purge_all: bool = False


class PurgeGraphCacheOutput(_StrictToolModel):
    removed_count: int
    remaining_count: int


def _handle_purge_graph_cache(args: PurgeGraphCacheInput, _ctx: ExecutionContext) -> PurgeGraphCacheOutput:
    cache_dir = get_graph_cache_dir()
    removed = 0
    if args.purge_all:
        for path in cache_dir.glob("*.json"):
            path.unlink(missing_ok=True)
            removed += 1
    elif args.cache_key:
        target = (cache_dir / f"{args.cache_key}.json").resolve()
        if target.parent == cache_dir.resolve() and target.exists():
            target.unlink(missing_ok=True)
            removed = 1
    remaining = len(list_cached_graphs())
    return PurgeGraphCacheOutput(removed_count=removed, remaining_count=remaining)


def build_default_tool_registry() -> ToolRegistry:
    registry = ToolRegistry()
    registry.register(
        ToolSpec(
            tool_id="corpus.read_docs",
            description="Read sanitized metadata for available PEP corpus documents.",
            input_schema=CorpusReadInput,
            output_schema=CorpusReadOutput,
            required_permissions=frozenset({"corpus:read"}),
            risk_level="low",
            side_effect="read_only",
            approval_policy="none",
            handler=_handle_corpus_read,
            timeout_s=10.0,
        )
    )
    registry.register(
        ToolSpec(
            tool_id="retrieval.search",
            description="Search indexed corpus passages inside isolated memory/read-only store.",
            input_schema=RetrievalSearchInput,
            output_schema=RetrievalSearchOutput,
            required_permissions=frozenset({"retrieval:read"}),
            risk_level="low",
            side_effect="read_only",
            approval_policy="none",
            handler=_handle_retrieval_search,
            timeout_s=20.0,
        )
    )
    registry.register(
        ToolSpec(
            tool_id="graph.rebuild_index",
            description="Force-rebuild and overwrite cached NetworkX graph JSON on disk.",
            input_schema=GraphRebuildInput,
            output_schema=GraphRebuildOutput,
            required_permissions=frozenset({"graph:write"}),
            risk_level="high",
            side_effect="write_cache",
            approval_policy="required",
            handler=_handle_graph_rebuild,
            timeout_s=45.0,
        )
    )
    registry.register(
        ToolSpec(
            tool_id="cache.purge_graphs",
            description="Delete cached Graph RAG JSON artifacts from PLAYGROUND_CACHE_DIR.",
            input_schema=PurgeGraphCacheInput,
            output_schema=PurgeGraphCacheOutput,
            required_permissions=frozenset({"cache:write"}),
            risk_level="high",
            side_effect="write_state",
            approval_policy="required",
            handler=_handle_purge_graph_cache,
            timeout_s=15.0,
        )
    )
    return registry


def authorize_and_execute_tool(
    *,
    registry: ToolRegistry,
    store: PlaygroundStateStore,
    context: ExecutionContext,
    tool_id: str,
    arguments: dict[str, Any],
    approval_id: str | None = None,
    approval_ttl_s: float = 300.0,
) -> tuple[BaseModel, dict[str, Any]]:
    """Enforce runtime authorization, schema validation, bound approval, timeout, and audit."""
    identity = context.agent_identity

    # 1. Lookup registered tool
    try:
        spec = registry.get(tool_id)
    except ToolNotFoundError as exc:
        store.append_audit_event(
            execution_id=context.execution_id,
            user_id=identity.user_id,
            session_id=identity.session_id,
            agent_id=identity.agent_id,
            tool_id=tool_id,
            action="tool_execute",
            decision="DENIED",
            detail=f"Unknown tool requested: {tool_id!r}",
        )
        raise

    # 2. Validate revocations before anything else
    revoked, rev_reason = store.is_revoked(
        user_id=identity.user_id,
        session_id=identity.session_id,
        agent_id=identity.agent_id,
        permissions=spec.required_permissions,
    )
    if revoked:
        store.append_audit_event(
            execution_id=context.execution_id,
            user_id=identity.user_id,
            session_id=identity.session_id,
            agent_id=identity.agent_id,
            tool_id=tool_id,
            action="tool_execute",
            decision="DENIED",
            policy_version=spec.policy_version,
            detail=rev_reason or "Subject permissions revoked.",
        )
        raise AuthorizationDeniedError(rev_reason or "Permissions have been revoked.")

    # 3. Validate identity tool allowlist & least-privilege permissions
    if tool_id not in identity.allowed_tools or not spec.required_permissions.issubset(
        identity.allowed_capabilities
    ):
        msg = f"Identity role '{identity.role}' lacks authorization for tool '{tool_id}'."
        store.append_audit_event(
            execution_id=context.execution_id,
            user_id=identity.user_id,
            session_id=identity.session_id,
            agent_id=identity.agent_id,
            tool_id=tool_id,
            action="tool_execute",
            decision="DENIED",
            policy_version=spec.policy_version,
            detail=msg,
        )
        raise AuthorizationDeniedError(msg)

    # 4. Validate raw arguments strictly against Pydantic input_schema (extra='forbid')
    try:
        validated_input = spec.input_schema.model_validate(arguments)
    except ValidationError as exc:
        field_errs = "; ".join(
            f"{'.'.join(str(p) for p in err.get('loc', ())) or 'body'}: {err.get('msg', 'invalid')}"
            for err in exc.errors()[:4]
        )
        msg = f"Invalid arguments for '{tool_id}': {redact_secrets(field_errs, max_len=200)}"
        store.append_audit_event(
            execution_id=context.execution_id,
            user_id=identity.user_id,
            session_id=identity.session_id,
            agent_id=identity.agent_id,
            tool_id=tool_id,
            action="tool_execute",
            decision="DENIED",
            policy_version=spec.policy_version,
            detail=msg,
        )
        raise InvalidToolArgumentsError(msg) from exc

    args_digest = canonical_args_digest(validated_input)

    # 5. Enforce bound human approval when policy requires it
    if spec.requires_approval(validated_input):
        if not approval_id:
            approval = store.create_or_get_pending_approval(
                user_id=identity.user_id,
                session_id=identity.session_id,
                execution_id=context.execution_id,
                tool_id=tool_id,
                args_digest=args_digest,
                policy_version=spec.policy_version,
                ttl_seconds=approval_ttl_s,
            )
            store.append_audit_event(
                execution_id=context.execution_id,
                user_id=identity.user_id,
                session_id=identity.session_id,
                agent_id=identity.agent_id,
                tool_id=tool_id,
                action="approval_request",
                decision="APPROVAL_REQUIRED",
                args_digest=args_digest,
                policy_version=spec.policy_version,
                detail=f"Human approval required ({approval['approval_id']}).",
            )
            raise ApprovalRequiredError(
                f"Tool '{tool_id}' requires human approval (approval_id={approval['approval_id']}).",
                approval=approval,
            )

        ok, reason, _ = store.verify_and_consume_approval(
            approval_id=approval_id,
            user_id=identity.user_id,
            session_id=identity.session_id,
            execution_id=context.execution_id,
            tool_id=tool_id,
            args_digest=args_digest,
            policy_version=spec.policy_version,
        )
        if not ok:
            store.append_audit_event(
                execution_id=context.execution_id,
                user_id=identity.user_id,
                session_id=identity.session_id,
                agent_id=identity.agent_id,
                tool_id=tool_id,
                action="approval_check",
                decision="DENIED",
                args_digest=args_digest,
                policy_version=spec.policy_version,
                detail=reason,
            )
            raise ApprovalInvalidError(reason)

    store.append_audit_event(
        execution_id=context.execution_id,
        user_id=identity.user_id,
        session_id=identity.session_id,
        agent_id=identity.agent_id,
        tool_id=tool_id,
        action="tool_execute",
        decision="ALLOWED",
        args_digest=args_digest,
        policy_version=spec.policy_version,
        detail=f"Authorized tool '{tool_id}'.",
    )

    # 6. Bounded timeout execution & output schema verification
    pool = ThreadPoolExecutor(max_workers=1)
    future = pool.submit(spec.handler, validated_input, context)
    try:
        raw_out = future.result(timeout=spec.timeout_s)
        validated_out = spec.output_schema.model_validate(raw_out)
    except FutureTimeoutError as exc:
        future.cancel()
        store.append_audit_event(
            execution_id=context.execution_id,
            user_id=identity.user_id,
            session_id=identity.session_id,
            agent_id=identity.agent_id,
            tool_id=tool_id,
            action="tool_result",
            decision="FAILED",
            args_digest=args_digest,
            policy_version=spec.policy_version,
            detail=f"Tool '{tool_id}' timed out after {spec.timeout_s}s.",
        )
        raise ToolTimeoutError(f"Tool '{tool_id}' exceeded timeout ({spec.timeout_s}s).") from exc
    except Exception as exc:
        store.append_audit_event(
            execution_id=context.execution_id,
            user_id=identity.user_id,
            session_id=identity.session_id,
            agent_id=identity.agent_id,
            tool_id=tool_id,
            action="tool_result",
            decision="FAILED",
            args_digest=args_digest,
            policy_version=spec.policy_version,
            detail=f"Tool failed: {type(exc).__name__}",
        )
        raise
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    audit_rec = store.append_audit_event(
        execution_id=context.execution_id,
        user_id=identity.user_id,
        session_id=identity.session_id,
        agent_id=identity.agent_id,
        tool_id=tool_id,
        action="tool_result",
        decision="EXECUTED",
        args_digest=args_digest,
        policy_version=spec.policy_version,
        detail=f"Executed '{tool_id}' cleanly.",
    )
    return validated_out, {
        "execution_id": context.execution_id,
        "trace_id": context.trace_id,
        "args_digest": args_digest,
        "audit_event_id": audit_rec["event_id"],
    }
