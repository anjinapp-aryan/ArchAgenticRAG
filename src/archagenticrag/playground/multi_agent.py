"""Phase 12: Controlled multi-agent identity, bounded delegation, state ownership, and LangGraph coordination.

Reuses:
- ``langgraph.graph.StateGraph`` for the Coordinator orchestration state machine.
- ``archagenticrag.playground.authorization`` for runtime tool authorization and bound human approvals.
- ``archagenticrag.playground.store.PlaygroundStateStore`` for SQLite WAL versioned persistence and Phase 11.2 idempotency.
- ``archagenticrag.playground.corpus`` & ``graph_rag`` for grounded child specialist retrieval.
"""

from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError, as_completed
from dataclasses import dataclass
from enum import StrEnum
from graphlib import CycleError, TopologicalSorter
import hashlib
import json
import logging
import threading
import time
from typing import Any, Literal, TypedDict
import uuid

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from archagenticrag.playground.authorization import (
    AgentIdentity,
    ApprovalInvalidError,
    ApprovalRequiredError,
    AuthorizationDeniedError,
    ExecutionContext,
    InvalidToolArgumentsError,
    ToolNotFoundError,
    ToolRegistry,
    ToolTimeoutError,
    authorize_and_execute_tool,
    build_default_tool_registry,
    build_execution_context,
)
from archagenticrag.playground.corpus import list_corpus_docs, load_corpus_documents
from archagenticrag.playground.graph_rag import build_or_load_graph, query_graph
from archagenticrag.playground.providers import redact_secrets
from archagenticrag.playground.security import sanitize_error_detail
from archagenticrag.playground.store import (
    ExecutionStatus,
    IllegalLifecycleTransitionError,
    PlaygroundStateStore,
    VersionConflictError,
    canonical_request_digest,
)
from archagenticrag.playground.strategies import RunCancelledError

_LOGGER = logging.getLogger("archagenticrag.playground.multi_agent")

_DISALLOWED_CONTEXT_KEYS = frozenset(
    {
        "api_key",
        "apikey",
        "token",
        "secret",
        "password",
        "passwd",
        "private_key",
        "authorization",
        "credential",
        "x-user-id",
        "x-session-id",
        "x-approver-id",
        "x-playground-token",
        "role",
        "allowed_tools",
        "allowed_capabilities",
        "capabilities",
        "system_prompt",
        "policy_override",
        "approval_override",
    }
)


class AgentLifecycleStatus(StrEnum):
    """Explicit Phase 12 per-agent lifecycle states."""

    CREATED = "CREATED"
    PLANNING = "PLANNING"
    WAITING_FOR_APPROVAL = "WAITING_FOR_APPROVAL"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"
    TIMED_OUT = "TIMED_OUT"


TERMINAL_AGENT_STATUSES: frozenset[AgentLifecycleStatus] = frozenset(
    {
        AgentLifecycleStatus.COMPLETED,
        AgentLifecycleStatus.FAILED,
        AgentLifecycleStatus.CANCELLED,
        AgentLifecycleStatus.TIMED_OUT,
    }
)


class MultiAgentError(RuntimeError):
    """Base Phase 12 multi-agent coordination error."""


class UnknownAgentError(LookupError):
    """Raised when a workflow or delegation references an unregistered agent type."""


class UnauthorizedDelegationError(PermissionError):
    """Raised when an unauthorized caller/parent attempts to delegate or escalate permissions."""


class CircularDelegationError(ValueError):
    """Raised when parent-child delegation or task dependencies contain a cycle."""


class RecursiveDelegationError(ValueError):
    """Raised when recursive same-agent delegation is attempted while disabled."""


class BudgetExceededError(ValueError):
    """Raised when depth, total agent count, tool calls, duration, or context exceeds policy budget."""


class InvalidDelegationError(ValueError):
    """Raised when delegation inputs, outputs, or task dependency graphs fail schema validation."""


class _StrictAgentModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ── Strict Registered Agent I/O Schemas (M1) ──────────────────────────────────


class PlannerInput(_StrictAgentModel):
    query: str = Field(min_length=1, max_length=2000)
    corpus_mode: Literal["demo_peps", "all_peps", "custom"] = "demo_peps"
    focus_hints: list[str] = Field(default_factory=list, max_length=6)


class PlannerOutput(_StrictAgentModel):
    subtasks: list[str]
    recommended_corpus_docs: list[str] = Field(default_factory=list)
    summary: str


class RetrieverInput(_StrictAgentModel):
    query: str = Field(min_length=1, max_length=2000)
    top_k: int = Field(default=4, ge=1, le=12)
    corpus_mode: Literal["demo_peps", "all_peps", "custom"] = "demo_peps"
    document_text: str | None = Field(default=None, max_length=100_000)


class RetrieverOutput(_StrictAgentModel):
    chunk_count: int
    doc_ids: list[str]
    passages: list[dict[str, Any]] = Field(default_factory=list)
    summary: str


class GraphAgentInput(_StrictAgentModel):
    query: str = Field(min_length=1, max_length=2000)
    corpus_mode: Literal["demo_peps", "all_peps", "custom"] = "demo_peps"
    document_text: str | None = Field(default=None, max_length=100_000)
    max_chunks: int = Field(default=6, ge=1, le=16)
    hops: int = Field(default=1, ge=1, le=2)


class GraphAgentOutput(_StrictAgentModel):
    total_nodes: int
    total_edges: int
    matched_node_ids: list[str] = Field(default_factory=list)
    relations: list[str] = Field(default_factory=list)
    summary: str


class ToolOperatorInput(_StrictAgentModel):
    tool_id: str = Field(min_length=1, max_length=128)
    arguments: dict[str, Any] = Field(default_factory=dict)
    approval_id: str | None = Field(default=None, max_length=128)


class ToolOperatorOutput(_StrictAgentModel):
    tool_id: str
    output: dict[str, Any]
    meta: dict[str, Any] = Field(default_factory=dict)
    summary: str


class VerifierInput(_StrictAgentModel):
    query: str = Field(min_length=1, max_length=2000)
    evidence_summaries: list[str] = Field(default_factory=list, max_length=12)
    doc_ids: list[str] = Field(default_factory=list, max_length=24)


class VerifierOutput(_StrictAgentModel):
    grounded: bool
    cited_doc_ids: list[str] = Field(default_factory=list)
    answer: str
    summary: str


class CoordinatorInput(_StrictAgentModel):
    query: str = Field(min_length=1, max_length=2000)
    corpus_mode: Literal["demo_peps", "all_peps", "custom"] = "demo_peps"


class CoordinatorOutput(_StrictAgentModel):
    answer: str
    completed_tasks: list[str]
    failed_tasks: list[str] = Field(default_factory=list)
    summary: str


# ── Server-Controlled Agent Identity & Registry (M1) ─────────────────────────


@dataclass(frozen=True)
class RegisteredAgentSpec:
    agent_type: str
    role: str
    description: str
    input_schema: type[BaseModel]
    output_schema: type[BaseModel]
    capabilities: frozenset[str]
    allowed_tools: frozenset[str]
    can_delegate: bool = False
    allowed_delegate_targets: frozenset[str] = frozenset()
    default_timeout_s: float = 30.0
    policy_version: str = "v1"


class ExecutionBudget(_StrictAgentModel):
    """Explicit hard execution limits preventing unbounded agent recursion or spend."""

    max_agents: int = Field(default=5, ge=1, le=8)
    max_depth: int = Field(default=2, ge=1, le=3)
    max_parallel_agents: int = Field(default=2, ge=1, le=4)
    max_duration_s: float = Field(default=60.0, gt=1.0, le=180.0)
    max_tool_calls: int = Field(default=8, ge=1, le=16)
    max_retries: int = Field(default=1, ge=0, le=2)
    max_context_chars: int = Field(default=12_000, ge=256, le=40_000)
    max_tokens: int = Field(default=4096, ge=128, le=32_768)
    allow_recursive_delegation: bool = False


class AgentInstanceIdentity(BaseModel):
    """Immutable, server-issued identity bound to one coordinator/child agent instance."""

    model_config = ConfigDict(frozen=True)

    agent_id: str
    agent_type: str
    role: str
    description: str
    allowed_capabilities: frozenset[str]
    allowed_tools: frozenset[str]
    execution_id: str
    task_id: str
    parent_task_id: str | None = None
    depth: int = 0
    status: AgentLifecycleStatus = AgentLifecycleStatus.CREATED
    timeout_s: float = 30.0
    max_retries: int = 1
    user_id: str
    session_id: str
    policy_version: str = "v1"

    def to_auth_identity(self, *, base_role: Literal["reader", "executor", "operator"]) -> AgentIdentity:
        return AgentIdentity(
            agent_id=self.agent_id,
            agent_type=self.agent_type,
            role=base_role,
            allowed_capabilities=self.allowed_capabilities,
            allowed_tools=self.allowed_tools,
            user_id=self.user_id,
            session_id=self.session_id,
        )


def _deterministic_agent_id(
    *,
    execution_id: str,
    task_id: str,
    agent_type: str,
    user_id: str,
    session_id: str,
) -> str:
    digest = hashlib.sha256(
        f"{execution_id}:{task_id}:{agent_type}:{user_id}:{session_id}".encode("utf-8")
    ).hexdigest()[:12]
    return f"agt_{digest}"


def sanitize_delegated_context(raw: Any, *, max_chars: int = 12_000) -> dict[str, Any]:
    """Strip secret/policy keys and scrub sensitive strings before delegating context to a child."""
    if not isinstance(raw, dict):
        return {}

    def _clean(obj: Any, depth: int = 0) -> Any:
        if depth >= 6:
            return "[TRUNCATED]"
        if isinstance(obj, str):
            return redact_secrets(obj, max_len=2000)
        if isinstance(obj, (int, float, bool)) or obj is None:
            return obj
        if isinstance(obj, list):
            return [_clean(item, depth + 1) for item in obj[:50]]
        if isinstance(obj, dict):
            out: dict[str, Any] = {}
            for k, v in obj.items():
                key_str = str(k)
                if key_str.lower() in _DISALLOWED_CONTEXT_KEYS:
                    continue
                out[key_str] = _clean(v, depth + 1)
            return out
        return redact_secrets(str(obj), max_len=400)

    cleaned = _clean(raw)
    serialized = json.dumps(cleaned, ensure_ascii=False, sort_keys=True, default=str)
    if len(serialized) > max_chars:
        raise BudgetExceededError(
            f"Delegated context ({len(serialized)} chars) exceeds budget max_context_chars ({max_chars})."
        )
    return cleaned if isinstance(cleaned, dict) else {}


def resolve_child_agent_identity(
    *,
    parent_identity: AgentInstanceIdentity,
    spec: RegisteredAgentSpec,
    execution_id: str,
    task_id: str,
    depth: int,
    timeout_s: float,
    max_retries: int,
) -> AgentInstanceIdentity:
    """Derive a child's effective identity strictly by intersecting parent permissions and policy.

    A child agent can NEVER acquire capabilities or tools absent from its parent.
    """
    narrowed_caps = parent_identity.allowed_capabilities & spec.capabilities
    narrowed_tools = parent_identity.allowed_tools & spec.allowed_tools
    return AgentInstanceIdentity(
        agent_id=_deterministic_agent_id(
            execution_id=execution_id,
            task_id=task_id,
            agent_type=spec.agent_type,
            user_id=parent_identity.user_id,
            session_id=parent_identity.session_id,
        ),
        agent_type=spec.agent_type,
        role=spec.role,
        description=spec.description,
        allowed_capabilities=narrowed_caps,
        allowed_tools=narrowed_tools,
        execution_id=execution_id,
        task_id=task_id,
        parent_task_id=parent_identity.task_id,
        depth=depth,
        status=AgentLifecycleStatus.CREATED,
        timeout_s=timeout_s,
        max_retries=max_retries,
        user_id=parent_identity.user_id,
        session_id=parent_identity.session_id,
        policy_version=spec.policy_version,
    )


class AgentRegistry:
    """Bounded server-controlled registry of Phase 12 specialist agents."""

    def __init__(self) -> None:
        self._agents: dict[str, RegisteredAgentSpec] = {}

    def register(self, spec: RegisteredAgentSpec) -> None:
        if spec.agent_type in self._agents:
            raise ValueError(f"Duplicate agent type registration: {spec.agent_type!r}")
        self._agents[spec.agent_type] = spec

    def get(self, agent_type: str) -> RegisteredAgentSpec:
        if agent_type not in self._agents:
            raise UnknownAgentError(f"Unknown or unregistered agent type: {agent_type!r}")
        return self._agents[agent_type]

    def list_agents(self) -> list[dict[str, Any]]:
        return [
            {
                "agent_type": spec.agent_type,
                "role": spec.role,
                "description": spec.description,
                "capabilities": sorted(spec.capabilities),
                "allowed_tools": sorted(spec.allowed_tools),
                "can_delegate": spec.can_delegate,
                "allowed_delegate_targets": sorted(spec.allowed_delegate_targets),
                "default_timeout_s": spec.default_timeout_s,
                "policy_version": spec.policy_version,
                "input_fields": list(spec.input_schema.model_fields.keys()),
                "output_fields": list(spec.output_schema.model_fields.keys()),
            }
            for spec in self._agents.values()
        ]


def build_default_agent_registry() -> AgentRegistry:
    registry = AgentRegistry()
    registry.register(
        RegisteredAgentSpec(
            agent_type="coordinator",
            role="orchestrator",
            description="LangGraph workflow coordinator that plans, delegates, validates, and aggregates bounded multi-agent waves.",
            input_schema=CoordinatorInput,
            output_schema=CoordinatorOutput,
            capabilities=frozenset(
                {
                    "agent:delegate",
                    "corpus:read",
                    "retrieval:read",
                    "graph:build",
                    "graph:write",
                    "cache:write",
                    "playground:run",
                }
            ),
            allowed_tools=frozenset(
                {
                    "corpus.read_docs",
                    "retrieval.search",
                    "graph.rebuild_index",
                    "cache.purge_graphs",
                }
            ),
            can_delegate=True,
            allowed_delegate_targets=frozenset(
                {
                    "planner_agent",
                    "retriever_agent",
                    "graph_agent",
                    "tool_operator_agent",
                    "verifier_agent",
                }
            ),
            default_timeout_s=60.0,
        )
    )
    registry.register(
        RegisteredAgentSpec(
            agent_type="planner_agent",
            role="planner",
            description="Decomposes the user goal into bounded subtasks and allowed retrieval targets.",
            input_schema=PlannerInput,
            output_schema=PlannerOutput,
            capabilities=frozenset({"agent:delegate", "corpus:read", "retrieval:read"}),
            allowed_tools=frozenset({"corpus.read_docs", "retrieval.search"}),
            can_delegate=True,
            allowed_delegate_targets=frozenset({"retriever_agent", "graph_agent"}),
            default_timeout_s=20.0,
        )
    )
    registry.register(
        RegisteredAgentSpec(
            agent_type="retriever_agent",
            role="retriever",
            description="Executes read-only semantic/keyword passage retrieval within scoped corpus bounds.",
            input_schema=RetrieverInput,
            output_schema=RetrieverOutput,
            capabilities=frozenset({"corpus:read", "retrieval:read"}),
            allowed_tools=frozenset({"corpus.read_docs", "retrieval.search"}),
            can_delegate=False,
            default_timeout_s=25.0,
        )
    )
    registry.register(
        RegisteredAgentSpec(
            agent_type="graph_agent",
            role="graph_specialist",
            description="Queries or constructs bounded cached NetworkX entity-relationship context.",
            input_schema=GraphAgentInput,
            output_schema=GraphAgentOutput,
            capabilities=frozenset({"corpus:read", "graph:build"}),
            allowed_tools=frozenset({"corpus.read_docs"}),
            can_delegate=False,
            default_timeout_s=25.0,
        )
    )
    registry.register(
        RegisteredAgentSpec(
            agent_type="tool_operator_agent",
            role="tool_operator",
            description="Invokes Phase 11.1 controlled tools strictly under caller permission ceilings and bound human approval.",
            input_schema=ToolOperatorInput,
            output_schema=ToolOperatorOutput,
            capabilities=frozenset(
                {"corpus:read", "retrieval:read", "graph:build", "graph:write", "cache:write"}
            ),
            allowed_tools=frozenset(
                {"corpus.read_docs", "retrieval.search", "graph.rebuild_index", "cache.purge_graphs"}
            ),
            can_delegate=False,
            default_timeout_s=45.0,
        )
    )
    registry.register(
        RegisteredAgentSpec(
            agent_type="verifier_agent",
            role="verifier",
            description="Treats child outputs as untrusted data, verifies grounding against evidence, and builds the final answer.",
            input_schema=VerifierInput,
            output_schema=VerifierOutput,
            capabilities=frozenset({"corpus:read", "retrieval:read"}),
            allowed_tools=frozenset({"corpus.read_docs", "retrieval.search"}),
            can_delegate=False,
            default_timeout_s=20.0,
        )
    )
    return registry


# ── Delegation Specs, State Scopes & Untrusted Output Wrapper (M2/M3) ────────


class DelegationTaskSpec(_StrictAgentModel):
    task_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")
    agent_type: str = Field(min_length=1, max_length=64)
    parent_task_id: str | None = Field(default=None, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")
    depends_on: list[str] = Field(default_factory=list, max_length=8)
    goal: str = Field(default="", max_length=600)
    inputs: dict[str, Any] = Field(default_factory=dict)
    timeout_s: float | None = Field(default=None, gt=0.05, le=180.0)
    max_retries: int | None = Field(default=None, ge=0, le=2)


class MultiAgentRunRequest(_StrictAgentModel):
    query: str = Field(min_length=1, max_length=2000)
    corpus_mode: Literal["demo_peps", "all_peps", "custom"] = "demo_peps"
    document_text: str | None = Field(default=None, max_length=100_000)
    top_k: int = Field(default=4, ge=1, le=12)
    failure_policy: Literal["fail_fast", "continue_independent"] = "fail_fast"
    budget: ExecutionBudget = Field(default_factory=ExecutionBudget)
    tasks: list[DelegationTaskSpec] | None = Field(default=None, max_length=12)
    approvals: dict[str, str] = Field(default_factory=dict, max_length=12)
    execution_id: str | None = Field(default=None, max_length=128)
    idempotency_key: str | None = Field(default=None, max_length=128)
    thread_id: str | None = Field(default=None, max_length=128)


class UntrustedChildOutput(_StrictAgentModel):
    """Encapsulates child output explicitly as untrusted data, never system policy."""

    source_task_id: str
    source_agent_id: str
    agent_type: str
    untrusted_data: Literal[True] = True
    summary: str
    data: dict[str, Any] = Field(default_factory=dict)


class DelegatedTaskResult(_StrictAgentModel):
    task_id: str
    parent_task_id: str | None = None
    depth: int
    agent_id: str
    agent_type: str
    status: AgentLifecycleStatus
    retry_count: int = 0
    replayed: bool = False
    approval_required: dict[str, Any] | None = None
    child_execution_id: str | None = None
    tool_used: str | None = None
    untrusted_output: UntrustedChildOutput | None = None
    error_code: str | None = None
    error_detail: str | None = None
    latency_ms: float = 0.0


class StateOwnershipSnapshot(_StrictAgentModel):
    """Explicitly partitioned ownership scopes preventing unrestricted mutable shared state."""

    user_session_scope: dict[str, Any]
    parent_agent_scope: dict[str, Any]
    child_agent_scopes: dict[str, dict[str, Any]]
    shared_task_context: dict[str, Any]
    tool_execution_records: list[dict[str, Any]]
    final_aggregated_result: dict[str, Any] | None = None
    version: int = 1


class MultiAgentRunResponse(_StrictAgentModel):
    execution_id: str
    coordinator_agent_id: str
    status: ExecutionStatus
    query: str
    answer: str
    partial_completion: bool = False
    completed_tasks: list[str] = Field(default_factory=list)
    failed_tasks: list[str] = Field(default_factory=list)
    cancelled_tasks: list[str] = Field(default_factory=list)
    waiting_approval_tasks: list[dict[str, Any]] = Field(default_factory=list)
    tasks: list[DelegatedTaskResult] = Field(default_factory=list)
    budget: ExecutionBudget
    ownership: StateOwnershipSnapshot
    events: list[dict[str, Any]] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    error: str | None = None
    total_latency_ms: float = 0.0


def build_default_rag_tasks(req: MultiAgentRunRequest) -> list[DelegationTaskSpec]:
    """Build deterministic bounded RAG multi-agent DAG (sequential + parallel wave + verification)."""
    base_corpus: dict[str, Any] = {"corpus_mode": req.corpus_mode}
    if req.corpus_mode == "custom" and req.document_text:
        base_corpus["document_text"] = req.document_text

    return [
        DelegationTaskSpec(
            task_id="t_plan",
            agent_type="planner_agent",
            parent_task_id=None,
            depends_on=[],
            goal="Decompose question and identify corpus docs",
            inputs={"query": req.query, "corpus_mode": req.corpus_mode},
        ),
        DelegationTaskSpec(
            task_id="t_retrieve",
            agent_type="retriever_agent",
            parent_task_id="t_plan",
            depends_on=["t_plan"],
            goal="Retrieve top-K relevant passages",
            inputs={"query": req.query, "top_k": req.top_k, **base_corpus},
        ),
        DelegationTaskSpec(
            task_id="t_graph",
            agent_type="graph_agent",
            parent_task_id=None,
            depends_on=["t_plan"],
            goal="Query NetworkX entity graph in parallel with retrieval",
            inputs={"query": req.query, "max_chunks": 6, "hops": 1, **base_corpus},
        ),
        DelegationTaskSpec(
            task_id="t_verify",
            agent_type="verifier_agent",
            parent_task_id=None,
            depends_on=["t_retrieve", "t_graph"],
            goal="Cross-check untrusted specialist outputs and synthesize grounded answer",
            inputs={"query": req.query},
        ),
    ]


@dataclass
class ValidatedTaskNode:
    spec: DelegationTaskSpec
    agent_spec: RegisteredAgentSpec
    identity: AgentInstanceIdentity
    depth: int
    sanitized_inputs: dict[str, Any]
    input_digest: str


def validate_delegation_plan(
    *,
    registry: AgentRegistry,
    coordinator_identity: AgentInstanceIdentity,
    tasks: list[DelegationTaskSpec],
    budget: ExecutionBudget,
    execution_id: str,
) -> dict[str, ValidatedTaskNode]:
    """Validate delegation authority, schemas, cycles, recursion, depth, count, and dependency DAG."""
    if not tasks:
        raise InvalidDelegationError("At least one delegation task is required.")
    if len(tasks) > budget.max_agents:
        raise BudgetExceededError(
            f"Requested {len(tasks)} agents exceeds budget.max_agents ({budget.max_agents})."
        )
    if "agent:delegate" not in coordinator_identity.allowed_capabilities:
        raise UnauthorizedDelegationError(
            f"Identity '{coordinator_identity.user_id}' lacks 'agent:delegate' capability."
        )

    coord_spec = registry.get("coordinator")
    task_map: dict[str, DelegationTaskSpec] = {}
    for t in tasks:
        if t.task_id in task_map:
            raise InvalidDelegationError(f"Duplicate task_id in delegation plan: {t.task_id!r}")
        if t.task_id == "coordinator":
            raise InvalidDelegationError("Reserved task_id 'coordinator' cannot be overridden.")
        task_map[t.task_id] = t

    # Detect cycles across parent_task_id chains & verify parent references
    for t in tasks:
        if t.parent_task_id == t.task_id:
            raise CircularDelegationError(f"Task '{t.task_id}' cannot reference itself as parent.")
        if t.parent_task_id is not None and t.parent_task_id not in task_map:
            raise InvalidDelegationError(
                f"Task '{t.task_id}' references unknown parent_task_id {t.parent_task_id!r}."
            )
        seen_chain: set[str] = {t.task_id}
        cur_parent = t.parent_task_id
        while cur_parent is not None:
            if cur_parent in seen_chain:
                raise CircularDelegationError(
                    f"Circular parent delegation detected involving task '{t.task_id}'."
                )
            seen_chain.add(cur_parent)
            cur_parent = task_map[cur_parent].parent_task_id

    # Compute depths and validate dependency DAG via stdlib TopologicalSorter
    depths: dict[str, int] = {}

    def _compute_depth(tid: str) -> int:
        if tid in depths:
            return depths[tid]
        parent_tid = task_map[tid].parent_task_id
        d = 1 if parent_tid is None else _compute_depth(parent_tid) + 1
        depths[tid] = d
        return d

    sorter: TopologicalSorter[str] = TopologicalSorter()
    for t in tasks:
        d = _compute_depth(t.task_id)
        if d > budget.max_depth:
            raise BudgetExceededError(
                f"Task '{t.task_id}' delegation depth {d} exceeds budget.max_depth ({budget.max_depth})."
            )
        for dep in t.depends_on:
            if dep not in task_map:
                raise InvalidDelegationError(
                    f"Task '{t.task_id}' depends_on unknown task '{dep}'."
                )
            if dep == t.task_id:
                raise CircularDelegationError(f"Task '{t.task_id}' cannot depend on itself.")
        # Also ensure a child executes only after its parent_task_id when nested
        prereqs = set(t.depends_on)
        if t.parent_task_id is not None:
            prereqs.add(t.parent_task_id)
        sorter.add(t.task_id, *sorted(prereqs))

    try:
        ordered_ids = list(sorter.static_order())
    except CycleError as exc:
        raise CircularDelegationError(f"Circular task/delegation dependency detected: {exc}") from exc

    # Resolve server-controlled identities in topological parent-first order
    validated: dict[str, ValidatedTaskNode] = {}
    for tid in ordered_ids:
        t = task_map[tid]
        agent_spec = registry.get(t.agent_type)
        parent_id_obj = (
            coordinator_identity if t.parent_task_id is None else validated[t.parent_task_id].identity
        )
        parent_spec = coord_spec if t.parent_task_id is None else validated[t.parent_task_id].agent_spec

        if not parent_spec.can_delegate or "agent:delegate" not in parent_id_obj.allowed_capabilities:
            raise UnauthorizedDelegationError(
                f"Parent agent '{parent_id_obj.agent_type}' is not authorized to delegate."
            )
        if parent_id_obj.agent_type == t.agent_type and not budget.allow_recursive_delegation:
            raise RecursiveDelegationError(
                f"Recursive delegation from '{parent_id_obj.agent_type}' to '{t.agent_type}' is disabled."
            )
        if t.agent_type not in parent_spec.allowed_delegate_targets:
            raise UnauthorizedDelegationError(
                f"Parent agent '{parent_id_obj.agent_type}' may not delegate to '{t.agent_type}'."
            )

        sanitized_inputs = sanitize_delegated_context(t.inputs, max_chars=budget.max_context_chars)
        try:
            validated_model = agent_spec.input_schema.model_validate(sanitized_inputs)
        except ValidationError as exc:
            field_errs = "; ".join(
                f"{'.'.join(str(p) for p in err.get('loc', ())) or 'inputs'}: {err.get('msg', 'invalid')}"
                for err in exc.errors()[:4]
            )
            raise InvalidDelegationError(
                f"Invalid delegation inputs for '{t.task_id}' ({t.agent_type}): {redact_secrets(field_errs, max_len=200)}"
            ) from exc

        clean_payload = validated_model.model_dump(mode="json")
        timeout_val = min(
            t.timeout_s if t.timeout_s is not None else agent_spec.default_timeout_s,
            budget.max_duration_s,
        )
        retries_val = min(
            t.max_retries if t.max_retries is not None else budget.max_retries,
            budget.max_retries,
        )
        child_identity = resolve_child_agent_identity(
            parent_identity=parent_id_obj,
            spec=agent_spec,
            execution_id=execution_id,
            task_id=t.task_id,
            depth=depths[tid],
            timeout_s=timeout_val,
            max_retries=retries_val,
        )
        validated[tid] = ValidatedTaskNode(
            spec=t,
            agent_spec=agent_spec,
            identity=child_identity,
            depth=depths[tid],
            sanitized_inputs=clean_payload,
            input_digest=canonical_request_digest(clean_payload),
        )

    return validated


# ── Default Specialist Task Handlers (M3/M4/M5) ──────────────────────────────


class _ToolCallBudget:
    def __init__(self, max_calls: int) -> None:
        self._lock = threading.Lock()
        self.max_calls = max_calls
        self.used = 0

    def acquire(self) -> int:
        with self._lock:
            if self.used >= self.max_calls:
                raise BudgetExceededError(
                    f"Workflow tool call budget exhausted ({self.max_calls} max calls)."
                )
            self.used += 1
            return self.used


def _execute_default_specialist_task(
    *,
    node: ValidatedTaskNode,
    caller_role: Literal["reader", "executor", "operator"],
    shared_evidence: list[UntrustedChildOutput],
    tool_registry: ToolRegistry,
    store: PlaygroundStateStore,
    tool_budget: _ToolCallBudget,
    explicit_approval_id: str | None,
    cancel_event: threading.Event,
) -> tuple[BaseModel, list[dict[str, Any]]]:
    if cancel_event.is_set():
        raise RunCancelledError("Multi-agent task cancelled.")

    agent_type = node.agent_spec.agent_type
    child_auth_identity = node.identity.to_auth_identity(base_role=caller_role)
    child_exec_id = f"{node.identity.execution_id}::{node.spec.task_id}"
    tool_ctx = build_execution_context(child_auth_identity, execution_id=child_exec_id)
    tool_records: list[dict[str, Any]] = []

    if agent_type == "planner_agent":
        inp = PlannerInput.model_validate(node.sanitized_inputs)
        doc_ids: list[str] = []
        if "corpus.read_docs" in child_auth_identity.allowed_tools:
            tool_budget.acquire()
            out, meta = authorize_and_execute_tool(
                registry=tool_registry,
                store=store,
                context=tool_ctx,
                tool_id="corpus.read_docs",
                arguments={"limit": 10},
            )
            doc_ids = list(out.doc_ids)
            tool_records.append({"task_id": node.spec.task_id, "tool_id": "corpus.read_docs", "meta": meta})
        subtasks = [
            f"Retrieve semantic/lexical matches for: {inp.query[:120]}",
            f"Inspect entity relationships across {inp.corpus_mode}",
            "Verify grounding before synthesis",
        ]
        return PlannerOutput(
            subtasks=subtasks,
            recommended_corpus_docs=doc_ids[:5],
            summary=f"Planned {len(subtasks)} bounded steps across {len(doc_ids)} corpus docs.",
        ), tool_records

    if agent_type == "retriever_agent":
        inp = RetrieverInput.model_validate(node.sanitized_inputs)
        tool_budget.acquire()
        tool_args: dict[str, Any] = {
            "query": inp.query,
            "top_k": inp.top_k,
            "corpus_mode": inp.corpus_mode,
        }
        if inp.document_text is not None:
            tool_args["document_text"] = inp.document_text
        out, meta = authorize_and_execute_tool(
            registry=tool_registry,
            store=store,
            context=tool_ctx,
            tool_id="retrieval.search",
            arguments=tool_args,
        )
        tool_records.append({"task_id": node.spec.task_id, "tool_id": "retrieval.search", "meta": meta})
        docs, _, _ = load_corpus_documents(
            corpus_mode=inp.corpus_mode,
            document_text=inp.document_text,
            chunk_max_tokens=480,
        )
        terms = [tok for tok in inp.query.lower().split() if len(tok) > 2]
        ranked = sorted(
            docs,
            key=lambda d: sum(d.page_content.lower().count(t) for t in terms),
            reverse=True,
        )[: inp.top_k]
        passages = [
            {
                "doc_id": str(d.metadata.get("doc_id") or ""),
                "chunk_id": str(d.metadata.get("chunk_id") or ""),
                "excerpt": redact_secrets(d.page_content, max_len=240),
            }
            for d in ranked
        ]
        return RetrieverOutput(
            chunk_count=out.chunk_count,
            doc_ids=list(out.doc_ids),
            passages=passages,
            summary=f"Retrieved {len(passages)} grounded passages from {', '.join(sorted(set(out.doc_ids))) or 'corpus'}.",
        ), tool_records

    if agent_type == "graph_agent":
        inp = GraphAgentInput.model_validate(node.sanitized_inputs)
        if "graph:build" not in node.identity.allowed_capabilities:
            raise AuthorizationDeniedError("Child graph_agent lacks 'graph:build' capability.")
        tool_budget.acquire()
        docs, _, corpus_key = load_corpus_documents(
            corpus_mode=inp.corpus_mode,
            document_text=inp.document_text,
            chunk_max_tokens=480,
        )
        nx_g, gmeta, hit = build_or_load_graph(
            documents=docs,
            corpus_key=corpus_key,
            max_chunks=inp.max_chunks,
            extractor="heuristic",
        )
        _, payload, _ = query_graph(
            g=nx_g,
            meta=gmeta,
            cache_hit=hit,
            query=inp.query,
            documents=docs,
            top_k=4,
            hops=inp.hops,
        )
        store.append_audit_event(
            execution_id=child_exec_id,
            user_id=child_auth_identity.user_id,
            session_id=child_auth_identity.session_id,
            agent_id=child_auth_identity.agent_id,
            tool_id="graph.build_or_load",
            action="graph_cache_access",
            decision="ALLOWED",
            detail=f"cache_hit={hit}; corpus={corpus_key}; nodes={payload.total_nodes}; edges={payload.total_edges}",
        )
        rels = [f"{e.source}-[{e.relation}]->{e.target}" for e in payload.edges if e.traversed][:8]
        return GraphAgentOutput(
            total_nodes=payload.total_nodes,
            total_edges=payload.total_edges,
            matched_node_ids=list(payload.matched_node_ids),
            relations=rels,
            summary=f"Traversed {len(payload.traversed_node_ids)}/{payload.total_nodes} graph nodes ({len(rels)} relations).",
        ), tool_records

    if agent_type == "tool_operator_agent":
        inp = ToolOperatorInput.model_validate(node.sanitized_inputs)
        tool_budget.acquire()
        out, meta = authorize_and_execute_tool(
            registry=tool_registry,
            store=store,
            context=tool_ctx,
            tool_id=inp.tool_id,
            arguments=inp.arguments,
            approval_id=explicit_approval_id or inp.approval_id,
        )
        tool_records.append(
            {
                "task_id": node.spec.task_id,
                "tool_id": inp.tool_id,
                "child_execution_id": child_exec_id,
                "meta": meta,
            }
        )
        out_dict = out.model_dump(mode="json")
        return ToolOperatorOutput(
            tool_id=inp.tool_id,
            output=out_dict,
            meta=meta,
            summary=f"Executed controlled tool '{inp.tool_id}' cleanly.",
        ), tool_records

    if agent_type == "verifier_agent":
        inp = VerifierInput.model_validate(node.sanitized_inputs)
        # Treat all upstream child outputs strictly as untrusted data summaries
        evidence_lines: list[str] = []
        cited_docs: list[str] = list(inp.doc_ids)
        for item in shared_evidence:
            evidence_lines.append(f"[{item.agent_type}/{item.source_task_id}] {item.summary}")
            for did in item.data.get("doc_ids", []) if isinstance(item.data.get("doc_ids"), list) else []:
                if isinstance(did, str) and did not in cited_docs:
                    cited_docs.append(did)
        answer_text = (
            f"Verified answer for '{redact_secrets(inp.query, max_len=140)}' grounded across "
            f"{len(evidence_lines)} specialist output(s)"
            + (f" ({', '.join(cited_docs[:5])})." if cited_docs else ".")
        )
        if evidence_lines:
            answer_text += " " + " | ".join(evidence_lines[:4])
        return VerifierOutput(
            grounded=bool(evidence_lines or cited_docs),
            cited_doc_ids=cited_docs[:10],
            answer=redact_secrets(answer_text, max_len=1500),
            summary=f"Verified grounding across {len(cited_docs)} document reference(s).",
        ), tool_records

    raise UnknownAgentError(f"Unsupported agent type: {agent_type!r}")


# ── LangGraph Coordinator Orchestration (M4/M5) ───────────────────────────────


class _CoordinatorGraphState(TypedDict, total=False):
    ready_wave: list[str]
    done: bool
    stopped_reason: str | None


CustomTaskHandler = Callable[
    [ValidatedTaskNode, ExecutionContext, list[UntrustedChildOutput], threading.Event],
    tuple[dict[str, Any], str],
]


def run_multi_agent_workflow(
    req: MultiAgentRunRequest,
    *,
    caller_identity: AgentIdentity,
    store: PlaygroundStateStore,
    execution_id: str,
    agent_registry: AgentRegistry | None = None,
    tool_registry: ToolRegistry | None = None,
    header_approval_id: str | None = None,
    cancel_event: threading.Event | None = None,
    on_event: Callable[[dict[str, Any]], None] | None = None,
    custom_handlers: dict[str, CustomTaskHandler] | None = None,
) -> MultiAgentRunResponse:
    """Execute bounded multi-agent coordination inside a LangGraph StateGraph."""
    started = time.perf_counter()
    reg = agent_registry or build_default_agent_registry()
    t_reg = tool_registry or build_default_tool_registry()
    stop_event = cancel_event if cancel_event is not None else threading.Event()
    budget = req.budget
    deadline = started + budget.max_duration_s
    tool_budget = _ToolCallBudget(budget.max_tool_calls)

    coord_id = _deterministic_agent_id(
        execution_id=execution_id,
        task_id="coordinator",
        agent_type="coordinator",
        user_id=caller_identity.user_id,
        session_id=caller_identity.session_id,
    )
    coord_spec = reg.get("coordinator")
    coord_identity = AgentInstanceIdentity(
        agent_id=coord_id,
        agent_type="coordinator",
        role=coord_spec.role,
        description=coord_spec.description,
        allowed_capabilities=caller_identity.allowed_capabilities & coord_spec.capabilities,
        allowed_tools=caller_identity.allowed_tools & coord_spec.allowed_tools,
        execution_id=execution_id,
        task_id="coordinator",
        parent_task_id=None,
        depth=0,
        status=AgentLifecycleStatus.PLANNING,
        timeout_s=budget.max_duration_s,
        max_retries=budget.max_retries,
        user_id=caller_identity.user_id,
        session_id=caller_identity.session_id,
    )

    # Runtime revocation check for root caller/coordinator before planning
    revoked, rev_reason = store.is_revoked(
        user_id=caller_identity.user_id,
        session_id=caller_identity.session_id,
        agent_id=caller_identity.agent_id,
        permissions={"agent:delegate", "playground:run"},
    )
    if revoked:
        raise AuthorizationDeniedError(rev_reason or "Caller permissions have been revoked.")

    planned_specs = req.tasks if req.tasks is not None else build_default_rag_tasks(req)
    validated_nodes = validate_delegation_plan(
        registry=reg,
        coordinator_identity=coord_identity,
        tasks=planned_specs,
        budget=budget,
        execution_id=execution_id,
    )

    events_log: list[dict[str, Any]] = []
    events_lock = threading.Lock()
    warnings: list[str] = []

    def _emit(ev: dict[str, Any]) -> None:
        safe_ev = {
            **ev,
            "executionId": execution_id,
            "coordinatorAgentId": coord_id,
        }
        with events_lock:
            events_log.append(safe_ev)
        if on_event is not None:
            on_event(safe_ev)

    _emit(
        {
            "event": "agent.selected",
            "taskId": "coordinator",
            "agentId": coord_id,
            "agentType": "coordinator",
            "status": AgentLifecycleStatus.PLANNING.value,
            "depth": 0,
            "taskCount": len(validated_nodes),
        }
    )

    task_statuses: dict[str, AgentLifecycleStatus] = {
        tid: AgentLifecycleStatus.CREATED for tid in validated_nodes
    }
    task_results: dict[str, DelegatedTaskResult] = {}
    tool_exec_records: list[dict[str, Any]] = []
    prior_records = {r["task_id"]: r for r in store.list_delegation_records(execution_id)}
    ownership_version = 1

    # Load any already-completed tasks from prior execution attempt (idempotent resume)
    for tid, vnode in validated_nodes.items():
        prev = prior_records.get(tid)
        if (
            prev is not None
            and prev["status"] == AgentLifecycleStatus.COMPLETED.value
            and prev["input_digest"] == vnode.input_digest
            and prev.get("result_json")
        ):
            prior_out = json.loads(prev["result_json"])
            untrusted = UntrustedChildOutput(
                source_task_id=tid,
                source_agent_id=vnode.identity.agent_id,
                agent_type=vnode.agent_spec.agent_type,
                summary=str(prior_out.get("summary") or "Reused completed task output."),
                data=prior_out,
            )
            task_statuses[tid] = AgentLifecycleStatus.COMPLETED
            task_results[tid] = DelegatedTaskResult(
                task_id=tid,
                parent_task_id=vnode.spec.parent_task_id,
                depth=vnode.depth,
                agent_id=vnode.identity.agent_id,
                agent_type=vnode.agent_spec.agent_type,
                status=AgentLifecycleStatus.COMPLETED,
                retry_count=int(prev["retry_count"]),
                replayed=True,
                untrusted_output=untrusted,
            )

    def _build_ownership_snapshot(final_res: dict[str, Any] | None = None) -> StateOwnershipSnapshot:
        return StateOwnershipSnapshot(
            user_session_scope={
                "user_id": caller_identity.user_id,
                "session_id": caller_identity.session_id,
                "caller_role": caller_identity.role,
                "execution_id": execution_id,
            },
            parent_agent_scope={
                "agent_id": coord_id,
                "agent_type": "coordinator",
                "allowed_capabilities": sorted(coord_identity.allowed_capabilities),
                "failure_policy": req.failure_policy,
            },
            child_agent_scopes={
                tid: {
                    "agent_id": vnode.identity.agent_id,
                    "agent_type": vnode.agent_spec.agent_type,
                    "parent_task_id": vnode.spec.parent_task_id,
                    "depth": vnode.depth,
                    "status": task_statuses[tid].value,
                    "allowed_tools": sorted(vnode.identity.allowed_tools),
                }
                for tid, vnode in validated_nodes.items()
            },
            shared_task_context={
                "query": redact_secrets(req.query, max_len=500),
                "corpus_mode": req.corpus_mode,
                "completed_summaries": {
                    tid: res.untrusted_output.summary
                    for tid, res in task_results.items()
                    if res.untrusted_output is not None
                },
            },
            tool_execution_records=list(tool_exec_records),
            final_aggregated_result=final_res,
            version=ownership_version,
        )

    plan_digest = canonical_request_digest(
        req.model_dump(mode="json", exclude={"execution_id", "idempotency_key", "thread_id", "approvals"})
    )
    persisted_row = store.save_multi_agent_execution(
        execution_id=execution_id,
        user_id=caller_identity.user_id,
        session_id=caller_identity.session_id,
        status=ExecutionStatus.RUNNING.value,
        coordinator_agent_id=coord_id,
        request_digest=plan_digest,
        budget=budget.model_dump(mode="json"),
        plan=[t.model_dump(mode="json") for t in planned_specs],
        ownership=_build_ownership_snapshot().model_dump(mode="json"),
    )
    ownership_version = int(persisted_row["version"])

    tool_op_tids = [
        t_id for t_id, vn in validated_nodes.items() if vn.agent_spec.agent_type == "tool_operator_agent"
    ]
    prior_waiting_tids = [
        t_id
        for t_id, rec in prior_records.items()
        if rec["status"] == AgentLifecycleStatus.WAITING_FOR_APPROVAL.value
    ]

    def _resolve_task_approval_id(tid: str) -> str | None:
        if tid in req.approvals:
            return req.approvals[tid]
        if not header_approval_id:
            return None
        prev_rec = prior_records.get(tid)
        if prev_rec and prev_rec.get("approval_id") == header_approval_id:
            return header_approval_id
        if len(prior_waiting_tids) == 1 and tid == prior_waiting_tids[0]:
            return header_approval_id
        if not prior_waiting_tids and len(tool_op_tids) == 1 and tid == tool_op_tids[0]:
            return header_approval_id
        return None

    def _run_one_task(tid: str) -> DelegatedTaskResult:
        vnode = validated_nodes[tid]
        t_start = time.perf_counter()
        parent_ev_id = vnode.spec.parent_task_id or "coordinator"
        _emit(
            {
                "event": "delegation.started",
                "taskId": tid,
                "parentTaskId": parent_ev_id,
                "agentId": vnode.identity.agent_id,
                "agentType": vnode.agent_spec.agent_type,
                "depth": vnode.depth,
            }
        )
        store.upsert_delegation_record(
            execution_id=execution_id,
            task_id=tid,
            parent_task_id=vnode.spec.parent_task_id,
            depth=vnode.depth,
            agent_id=vnode.identity.agent_id,
            agent_type=vnode.agent_spec.agent_type,
            status=AgentLifecycleStatus.RUNNING.value,
            input_digest=vnode.input_digest,
            scoped_context=vnode.sanitized_inputs,
        )
        _emit(
            {
                "event": "agent.started",
                "taskId": tid,
                "agentId": vnode.identity.agent_id,
                "agentType": vnode.agent_spec.agent_type,
                "depth": vnode.depth,
                "status": AgentLifecycleStatus.RUNNING.value,
            }
        )

        # Runtime revocation checks for user, session, caller agent, and child agent
        for check_agent_id in (caller_identity.agent_id, vnode.identity.agent_id):
            is_rev, rev_msg = store.is_revoked(
                user_id=caller_identity.user_id,
                session_id=caller_identity.session_id,
                agent_id=check_agent_id,
                permissions=vnode.identity.allowed_capabilities | {"playground:run"},
            )
            if is_rev:
                detail = rev_msg or "Permissions have been revoked."
                store.upsert_delegation_record(
                    execution_id=execution_id,
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=AgentLifecycleStatus.FAILED.value,
                    input_digest=vnode.input_digest,
                    scoped_context=vnode.sanitized_inputs,
                    error_code="AUTHORIZATION_DENIED",
                    error_detail=detail,
                )
                _emit(
                    {
                        "event": "agent.failed",
                        "taskId": tid,
                        "agentId": vnode.identity.agent_id,
                        "agentType": vnode.agent_spec.agent_type,
                        "code": "AUTHORIZATION_DENIED",
                        "detail": detail,
                    }
                )
                return DelegatedTaskResult(
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=AgentLifecycleStatus.FAILED,
                    error_code="AUTHORIZATION_DENIED",
                    error_detail=detail,
                    latency_ms=round((time.perf_counter() - t_start) * 1000, 2),
                )

        dep_evidence: list[UntrustedChildOutput] = []
        for dep_id in vnode.spec.depends_on:
            dep_res = task_results.get(dep_id)
            if dep_res and dep_res.untrusted_output is not None:
                dep_evidence.append(dep_res.untrusted_output)

        explicit_apr = _resolve_task_approval_id(tid)
        attempts = 0
        # Non-transactional side-effect guard: never automatically retry tool_operator_agent
        # once dispatched, because external/cache side effects cannot be rolled back cleanly.
        max_attempts = (
            1
            if vnode.agent_spec.agent_type == "tool_operator_agent"
            else 1 + vnode.identity.max_retries
        )

        while attempts < max_attempts:
            if stop_event.is_set() or time.perf_counter() >= deadline:
                is_timeout = time.perf_counter() >= deadline and not stop_event.is_set()
                if is_timeout:
                    stop_event.set()
                st = AgentLifecycleStatus.TIMED_OUT if is_timeout else AgentLifecycleStatus.CANCELLED
                code = "TIMEOUT" if is_timeout else "CANCELLED"
                msg = "Workflow deadline exceeded." if is_timeout else "Cancelled by parent/client."
                store.upsert_delegation_record(
                    execution_id=execution_id,
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=st.value,
                    input_digest=vnode.input_digest,
                    scoped_context=vnode.sanitized_inputs,
                    error_code=code,
                    error_detail=msg,
                    retry_count=attempts,
                )
                _emit(
                    {
                        "event": "agent.cancelled" if st == AgentLifecycleStatus.CANCELLED else "agent.failed",
                        "taskId": tid,
                        "agentId": vnode.identity.agent_id,
                        "agentType": vnode.agent_spec.agent_type,
                        "code": code,
                        "detail": msg,
                    }
                )
                return DelegatedTaskResult(
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=st,
                    retry_count=attempts,
                    error_code=code,
                    error_detail=msg,
                    latency_ms=round((time.perf_counter() - t_start) * 1000, 2),
                )

            try:
                remaining_wf = deadline - time.perf_counter()
                if remaining_wf <= 0:
                    raise ToolTimeoutError("Workflow execution deadline exceeded.")
                attempt_timeout = min(vnode.identity.timeout_s, max(0.05, remaining_wf))

                def _invoke_attempt() -> tuple[BaseModel, list[dict[str, Any]]]:
                    if custom_handlers and tid in custom_handlers:
                        c_ctx = build_execution_context(
                            vnode.identity.to_auth_identity(base_role=caller_identity.role),
                            execution_id=f"{execution_id}::{tid}",
                        )
                        raw_out_dict, _summary = custom_handlers[tid](vnode, c_ctx, dep_evidence, stop_event)
                        val_out = vnode.agent_spec.output_schema.model_validate(
                            sanitize_delegated_context(raw_out_dict, max_chars=budget.max_context_chars)
                        )
                        return val_out, []
                    return _execute_default_specialist_task(
                        node=vnode,
                        caller_role=caller_identity.role,
                        shared_evidence=dep_evidence,
                        tool_registry=t_reg,
                        store=store,
                        tool_budget=tool_budget,
                        explicit_approval_id=explicit_apr,
                        cancel_event=stop_event,
                    )

                attempt_pool = ThreadPoolExecutor(max_workers=1)
                fut = attempt_pool.submit(_invoke_attempt)
                try:
                    validated_out, child_tool_recs = fut.result(timeout=attempt_timeout)
                except FuturesTimeoutError as exc:
                    attempt_pool.shutdown(wait=False, cancel_futures=True)
                    if time.perf_counter() >= deadline:
                        stop_event.set()
                    raise ToolTimeoutError(
                        f"Task '{tid}' timed out after {attempt_timeout:.2f}s."
                    ) from exc
                finally:
                    attempt_pool.shutdown(wait=False)

                out_dict = sanitize_delegated_context(
                    validated_out.model_dump(mode="json"),
                    max_chars=budget.max_context_chars,
                )
                # Ensure output schema validation remains strict even after sanitization
                validated_out = vnode.agent_spec.output_schema.model_validate(out_dict)
                safe_summary = redact_secrets(str(out_dict.get("summary") or "Completed"), max_len=400)
                untrusted = UntrustedChildOutput(
                    source_task_id=tid,
                    source_agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    summary=safe_summary,
                    data=validated_out.model_dump(mode="json"),
                )
                store.upsert_delegation_record(
                    execution_id=execution_id,
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=AgentLifecycleStatus.COMPLETED.value,
                    input_digest=vnode.input_digest,
                    scoped_context=vnode.sanitized_inputs,
                    result_payload=untrusted.data,
                    retry_count=attempts,
                )
                with events_lock:
                    tool_exec_records.extend(child_tool_recs)
                _emit(
                    {
                        "event": "delegation.completed",
                        "taskId": tid,
                        "parentTaskId": parent_ev_id,
                        "agentId": vnode.identity.agent_id,
                        "agentType": vnode.agent_spec.agent_type,
                        "status": AgentLifecycleStatus.COMPLETED.value,
                        "summary": safe_summary,
                    }
                )
                return DelegatedTaskResult(
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=AgentLifecycleStatus.COMPLETED,
                    retry_count=attempts,
                    tool_used=child_tool_recs[-1]["tool_id"] if child_tool_recs else None,
                    untrusted_output=untrusted,
                    latency_ms=round((time.perf_counter() - t_start) * 1000, 2),
                )
            except ApprovalRequiredError as exc:
                apr_id = str(exc.approval["approval_id"])
                child_exec = f"{execution_id}::{tid}"
                msg = sanitize_error_detail(exc)
                store.upsert_delegation_record(
                    execution_id=execution_id,
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=AgentLifecycleStatus.WAITING_FOR_APPROVAL.value,
                    input_digest=vnode.input_digest,
                    scoped_context=vnode.sanitized_inputs,
                    approval_id=apr_id,
                    error_code="APPROVAL_REQUIRED",
                    error_detail=msg,
                    retry_count=attempts,
                )
                _emit(
                    {
                        "event": "agent.waiting_approval",
                        "taskId": tid,
                        "agentId": vnode.identity.agent_id,
                        "agentType": vnode.agent_spec.agent_type,
                        "childExecutionId": child_exec,
                        "approval": exc.approval,
                    }
                )
                return DelegatedTaskResult(
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=AgentLifecycleStatus.WAITING_FOR_APPROVAL,
                    retry_count=attempts,
                    approval_required=exc.approval,
                    child_execution_id=child_exec,
                    tool_used=None,
                    error_code="APPROVAL_REQUIRED",
                    error_detail=msg,
                    latency_ms=round((time.perf_counter() - t_start) * 1000, 2),
                )
            except RunCancelledError:
                store.upsert_delegation_record(
                    execution_id=execution_id,
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=AgentLifecycleStatus.CANCELLED.value,
                    input_digest=vnode.input_digest,
                    scoped_context=vnode.sanitized_inputs,
                    error_code="CANCELLED",
                    error_detail="Cancelled during execution.",
                    retry_count=attempts,
                )
                _emit(
                    {
                        "event": "agent.cancelled",
                        "taskId": tid,
                        "agentId": vnode.identity.agent_id,
                        "agentType": vnode.agent_spec.agent_type,
                        "code": "CANCELLED",
                    }
                )
                return DelegatedTaskResult(
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=AgentLifecycleStatus.CANCELLED,
                    retry_count=attempts,
                    error_code="CANCELLED",
                    error_detail="Cancelled during execution.",
                    latency_ms=round((time.perf_counter() - t_start) * 1000, 2),
                )
            except (
                AuthorizationDeniedError,
                ApprovalInvalidError,
                ToolNotFoundError,
                InvalidToolArgumentsError,
                BudgetExceededError,
                ValidationError,
            ) as exc:
                code = (
                    "APPROVAL_INVALID"
                    if isinstance(exc, ApprovalInvalidError)
                    else "AUTHORIZATION_DENIED"
                    if isinstance(exc, AuthorizationDeniedError)
                    else "BUDGET_EXCEEDED"
                    if isinstance(exc, BudgetExceededError)
                    else "TOOL_NOT_FOUND"
                    if isinstance(exc, ToolNotFoundError)
                    else "INVALID_ARGUMENTS"
                )
                msg = sanitize_error_detail(exc)
                store.upsert_delegation_record(
                    execution_id=execution_id,
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=AgentLifecycleStatus.FAILED.value,
                    input_digest=vnode.input_digest,
                    scoped_context=vnode.sanitized_inputs,
                    error_code=code,
                    error_detail=msg,
                    retry_count=attempts,
                )
                _emit(
                    {
                        "event": "agent.failed",
                        "taskId": tid,
                        "agentId": vnode.identity.agent_id,
                        "agentType": vnode.agent_spec.agent_type,
                        "code": code,
                        "detail": msg,
                    }
                )
                return DelegatedTaskResult(
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=AgentLifecycleStatus.FAILED,
                    retry_count=attempts,
                    error_code=code,
                    error_detail=msg,
                    latency_ms=round((time.perf_counter() - t_start) * 1000, 2),
                )
            except (ToolTimeoutError, Exception) as exc:
                is_timeout = isinstance(exc, ToolTimeoutError)
                code = "TIMEOUT" if is_timeout else "AGENT_EXECUTION_ERROR"
                msg = sanitize_error_detail(exc)
                attempts += 1
                # External LLM/tool calls are non-transactional: a timed-out worker thread
                # may still be executing after FuturesTimeoutError, so never retry on timeout.
                can_retry = (
                    not is_timeout
                    and attempts < max_attempts
                    and not stop_event.is_set()
                    and time.perf_counter() < deadline
                )
                if can_retry:
                    _emit(
                        {
                            "event": "agent.progress",
                            "taskId": tid,
                            "agentId": vnode.identity.agent_id,
                            "agentType": vnode.agent_spec.agent_type,
                            "status": "RETRYING",
                            "attempt": attempts,
                            "detail": msg,
                        }
                    )
                    continue
                st = AgentLifecycleStatus.TIMED_OUT if is_timeout else AgentLifecycleStatus.FAILED
                store.upsert_delegation_record(
                    execution_id=execution_id,
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=st.value,
                    input_digest=vnode.input_digest,
                    scoped_context=vnode.sanitized_inputs,
                    error_code=code,
                    error_detail=msg,
                    retry_count=max(0, attempts - 1),
                )
                _emit(
                    {
                        "event": "agent.failed",
                        "taskId": tid,
                        "agentId": vnode.identity.agent_id,
                        "agentType": vnode.agent_spec.agent_type,
                        "code": code,
                        "detail": msg,
                    }
                )
                return DelegatedTaskResult(
                    task_id=tid,
                    parent_task_id=vnode.spec.parent_task_id,
                    depth=vnode.depth,
                    agent_id=vnode.identity.agent_id,
                    agent_type=vnode.agent_spec.agent_type,
                    status=st,
                    retry_count=max(0, attempts - 1),
                    error_code=code,
                    error_detail=msg,
                    latency_ms=round((time.perf_counter() - t_start) * 1000, 2),
                )

        raise AssertionError("Unreachable retry loop termination")

    def _persist_skipped_task(
        tid: str,
        st: AgentLifecycleStatus,
        code: str,
        detail: str,
    ) -> None:
        vnode = validated_nodes[tid]
        task_statuses[tid] = st
        task_results[tid] = DelegatedTaskResult(
            task_id=tid,
            parent_task_id=vnode.spec.parent_task_id,
            depth=vnode.depth,
            agent_id=vnode.identity.agent_id,
            agent_type=vnode.agent_spec.agent_type,
            status=st,
            error_code=code,
            error_detail=detail,
        )
        try:
            store.upsert_delegation_record(
                execution_id=execution_id,
                task_id=tid,
                parent_task_id=vnode.spec.parent_task_id,
                depth=vnode.depth,
                agent_id=vnode.identity.agent_id,
                agent_type=vnode.agent_spec.agent_type,
                status=st.value,
                input_digest=vnode.input_digest,
                scoped_context=vnode.sanitized_inputs,
                error_code=code,
                error_detail=detail,
            )
        except (IllegalLifecycleTransitionError, VersionConflictError):
            pass
        _emit(
            {
                "event": (
                    "agent.progress"
                    if code == "APPROVAL_PAUSED"
                    else ("agent.cancelled" if st == AgentLifecycleStatus.CANCELLED else "agent.failed")
                ),
                "taskId": tid,
                "agentId": vnode.identity.agent_id,
                "agentType": vnode.agent_spec.agent_type,
                "status": "PAUSED" if code == "APPROVAL_PAUSED" else st.value,
                "code": code,
                "detail": detail,
            }
        )

    def plan_node(_state: _CoordinatorGraphState) -> _CoordinatorGraphState:
        return {"ready_wave": [], "done": False, "stopped_reason": None}

    def schedule_wave_node(state: _CoordinatorGraphState) -> _CoordinatorGraphState:
        if stop_event.is_set() or time.perf_counter() >= deadline:
            reason = "cancelled" if stop_event.is_set() else "timeout"
            for tid, st in list(task_statuses.items()):
                if st == AgentLifecycleStatus.CREATED:
                    cancel_st = AgentLifecycleStatus.TIMED_OUT if reason == "timeout" else AgentLifecycleStatus.CANCELLED
                    _persist_skipped_task(
                        tid,
                        cancel_st,
                        "TIMEOUT" if reason == "timeout" else "CANCELLED",
                        "Cancelled before wave dispatch.",
                    )
            return {"ready_wave": [], "done": True, "stopped_reason": reason}

        # Cascade failure_policy='continue_independent' dependency skips
        changed = True
        while changed:
            changed = False
            for tid, st in list(task_statuses.items()):
                if st != AgentLifecycleStatus.CREATED:
                    continue
                vnode = validated_nodes[tid]
                prereqs = list(vnode.spec.depends_on)
                if vnode.spec.parent_task_id is not None:
                    prereqs.append(vnode.spec.parent_task_id)
                if any(
                    task_statuses[p]
                    in {
                        AgentLifecycleStatus.FAILED,
                        AgentLifecycleStatus.CANCELLED,
                        AgentLifecycleStatus.TIMED_OUT,
                    }
                    for p in prereqs
                ):
                    _persist_skipped_task(
                        tid,
                        AgentLifecycleStatus.CANCELLED,
                        "DEPENDENCY_UNSATISFIED",
                        "Skipped because an upstream dependency did not complete.",
                    )
                    changed = True
                elif any(
                    task_statuses[p] == AgentLifecycleStatus.WAITING_FOR_APPROVAL
                    for p in prereqs
                ):
                    # Non-terminal pause so dependent tasks can execute cleanly after approval resume
                    _persist_skipped_task(
                        tid,
                        AgentLifecycleStatus.WAITING_FOR_APPROVAL,
                        "APPROVAL_PAUSED",
                        "Paused because an upstream dependency awaits human approval.",
                    )
                    changed = True

        ready: list[str] = []
        for tid in validated_nodes:
            if task_statuses[tid] != AgentLifecycleStatus.CREATED:
                continue
            vnode = validated_nodes[tid]
            prereqs = list(vnode.spec.depends_on)
            if vnode.spec.parent_task_id is not None:
                prereqs.append(vnode.spec.parent_task_id)
            if all(task_statuses[p] == AgentLifecycleStatus.COMPLETED for p in prereqs):
                ready.append(tid)
            if len(ready) >= budget.max_parallel_agents:
                break

        if not ready:
            return {"ready_wave": [], "done": True, "stopped_reason": state.get("stopped_reason")}
        return {"ready_wave": ready, "done": False}

    def execute_wave_node(state: _CoordinatorGraphState) -> _CoordinatorGraphState:
        nonlocal ownership_version
        wave = state.get("ready_wave", [])
        if not wave:
            return {}
        if len(wave) == 1 or budget.max_parallel_agents == 1:
            for tid in wave:
                res = _run_one_task(tid)
                task_statuses[tid] = res.status
                task_results[tid] = res
        else:
            with ThreadPoolExecutor(max_workers=min(len(wave), budget.max_parallel_agents)) as pool:
                future_map = {pool.submit(_run_one_task, tid): tid for tid in wave}
                for fut in as_completed(future_map):
                    tid = future_map[fut]
                    res = fut.result()
                    task_statuses[tid] = res.status
                    task_results[tid] = res

        row = store.update_multi_agent_execution_versioned(
            execution_id=execution_id,
            expected_version=ownership_version,
            status=ExecutionStatus.RUNNING.value,
            ownership=_build_ownership_snapshot().model_dump(mode="json"),
        )
        ownership_version = int(row["version"])
        return {}

    def aggregate_wave_node(state: _CoordinatorGraphState) -> _CoordinatorGraphState:
        if req.failure_policy == "fail_fast" and any(
            st in {AgentLifecycleStatus.FAILED, AgentLifecycleStatus.TIMED_OUT, AgentLifecycleStatus.CANCELLED}
            for st in task_statuses.values()
        ):
            for tid, st in list(task_statuses.items()):
                if st == AgentLifecycleStatus.CREATED:
                    _persist_skipped_task(
                        tid,
                        AgentLifecycleStatus.CANCELLED,
                        "FAIL_FAST_CANCELLED",
                        "Cancelled after sibling/child failure under fail_fast policy.",
                    )
            return {"done": True, "stopped_reason": "fail_fast"}

        if any(st == AgentLifecycleStatus.WAITING_FOR_APPROVAL for st in task_statuses.values()):
            for tid, st in list(task_statuses.items()):
                if st == AgentLifecycleStatus.CREATED:
                    # Persist as non-terminal WAITING_FOR_APPROVAL (APPROVAL_PAUSED) so approval resume can run it
                    _persist_skipped_task(
                        tid,
                        AgentLifecycleStatus.WAITING_FOR_APPROVAL,
                        "APPROVAL_PAUSED",
                        "Paused pending bound human approval on a sibling task before dispatch.",
                    )
            return {"done": True, "stopped_reason": "approval_required"}
        return {"done": False}

    def finalize_node(state: _CoordinatorGraphState) -> _CoordinatorGraphState:
        return {}

    def _route_schedule(state: _CoordinatorGraphState) -> str:
        return "finalize" if state.get("done") or not state.get("ready_wave") else "execute_wave"

    def _route_aggregate(state: _CoordinatorGraphState) -> str:
        return "finalize" if state.get("done") else "schedule_wave"

    graph_builder = StateGraph(_CoordinatorGraphState)
    graph_builder.add_node("plan", plan_node)
    graph_builder.add_node("schedule_wave", schedule_wave_node)
    graph_builder.add_node("execute_wave", execute_wave_node)
    graph_builder.add_node("aggregate_wave", aggregate_wave_node)
    graph_builder.add_node("finalize", finalize_node)

    graph_builder.add_edge(START, "plan")
    graph_builder.add_edge("plan", "schedule_wave")
    graph_builder.add_conditional_edges(
        "schedule_wave",
        _route_schedule,
        {"execute_wave": "execute_wave", "finalize": "finalize"},
    )
    graph_builder.add_edge("execute_wave", "aggregate_wave")
    graph_builder.add_conditional_edges(
        "aggregate_wave",
        _route_aggregate,
        {"schedule_wave": "schedule_wave", "finalize": "finalize"},
    )
    graph_builder.add_edge("finalize", END)

    compiled = graph_builder.compile(name="phase12_multi_agent_coordinator")
    try:
        compiled.invoke({}, config={"recursion_limit": max(16, len(validated_nodes) * 4 + 8)})
    except Exception as exc:
        err_detail = sanitize_error_detail(exc)
        try:
            store.update_multi_agent_execution_versioned(
                execution_id=execution_id,
                expected_version=ownership_version,
                status=ExecutionStatus.FAILED.value,
                ownership=_build_ownership_snapshot().model_dump(mode="json"),
                error_code=type(exc).__name__,
                error_detail=err_detail,
            )
        except (VersionConflictError, IllegalLifecycleTransitionError):
            pass
        raise

    ordered_results = [task_results[tid] for tid in validated_nodes if tid in task_results]
    completed_ids = [r.task_id for r in ordered_results if r.status == AgentLifecycleStatus.COMPLETED]
    failed_ids = [
        r.task_id
        for r in ordered_results
        if r.status in {AgentLifecycleStatus.FAILED, AgentLifecycleStatus.TIMED_OUT}
    ]
    cancelled_ids = [r.task_id for r in ordered_results if r.status == AgentLifecycleStatus.CANCELLED]
    waiting_list = [
        {
            "task_id": r.task_id,
            "agent_id": r.agent_id,
            "child_execution_id": r.child_execution_id,
            "approval": r.approval_required,
        }
        for r in ordered_results
        if r.status == AgentLifecycleStatus.WAITING_FOR_APPROVAL and r.approval_required is not None
    ]

    if stop_event.is_set() and not any(r.status == AgentLifecycleStatus.TIMED_OUT for r in ordered_results) and not failed_ids:
        final_status = ExecutionStatus.CANCELLED
        err_code: str | None = "CANCELLED"
        err_msg: str | None = "Multi-agent workflow was cancelled."
    elif req.failure_policy == "fail_fast" and any(r.status == AgentLifecycleStatus.TIMED_OUT for r in ordered_results):
        final_status = ExecutionStatus.TIMED_OUT
        err_code = "TIMEOUT"
        err_msg = "Multi-agent workflow exceeded execution timeout."
    elif req.failure_policy == "fail_fast" and (failed_ids or cancelled_ids):
        final_status = ExecutionStatus.FAILED
        first_err = next((r.error_detail for r in ordered_results if r.error_detail), "Child task failure.")
        first_code = next((r.error_code for r in ordered_results if r.error_code), "CHILD_FAILED")
        err_code = first_code
        err_msg = first_err
    elif waiting_list:
        final_status = ExecutionStatus.APPROVAL_PENDING
        err_code = "APPROVAL_REQUIRED"
        err_msg = "Workflow paused pending bound human approval for a controlled child tool."
    elif stop_event.is_set() and not any(r.status == AgentLifecycleStatus.TIMED_OUT for r in ordered_results):
        final_status = ExecutionStatus.CANCELLED
        err_code = "CANCELLED"
        err_msg = "Multi-agent workflow was cancelled."
    elif any(r.status == AgentLifecycleStatus.TIMED_OUT for r in ordered_results):
        final_status = ExecutionStatus.TIMED_OUT
        err_code = "TIMEOUT"
        err_msg = "Multi-agent workflow exceeded execution timeout."
    elif failed_ids or cancelled_ids:
        final_status = ExecutionStatus.FAILED
        first_err = next((r.error_detail for r in ordered_results if r.error_detail), "Child task failure.")
        first_code = next((r.error_code for r in ordered_results if r.error_code), "CHILD_FAILED")
        err_code = first_code
        err_msg = first_err
    else:
        final_status = ExecutionStatus.COMPLETED
        err_code = None
        err_msg = None

    # Construct grounded answer from completed tasks (never claim failed tasks succeeded)
    verifier_out = next(
        (
            r.untrusted_output.data.get("answer")
            for r in reversed(ordered_results)
            if r.status == AgentLifecycleStatus.COMPLETED
            and r.agent_type == "verifier_agent"
            and r.untrusted_output is not None
        ),
        None,
    )
    if isinstance(verifier_out, str) and verifier_out.strip() and final_status == ExecutionStatus.COMPLETED:
        answer_text = verifier_out.strip()
    elif completed_ids:
        summaries = [
            f"{r.task_id}({r.agent_type}): {r.untrusted_output.summary}"
            for r in ordered_results
            if r.status == AgentLifecycleStatus.COMPLETED and r.untrusted_output is not None
        ]
        prefix = "Completed" if final_status == ExecutionStatus.COMPLETED else f"Partial ({final_status.value})"
        answer_text = f"{prefix}: " + " | ".join(summaries[:6])
    else:
        answer_text = err_msg or ""

    partial_flag = bool(completed_ids and (failed_ids or cancelled_ids or waiting_list))
    agg_summary = {
        "status": final_status.value,
        "completed_tasks": completed_ids,
        "failed_tasks": failed_ids,
        "cancelled_tasks": cancelled_ids,
        "partial_completion": partial_flag,
        "answer": redact_secrets(answer_text, max_len=1500),
    }
    _emit(
        {
            "event": "agent.aggregated",
            "taskId": "coordinator",
            "agentId": coord_id,
            "agentType": "coordinator",
            "status": final_status.value,
            "completedCount": len(completed_ids),
            "failedCount": len(failed_ids),
            "partialCompletion": partial_flag,
        }
    )

    final_ownership = _build_ownership_snapshot(final_res=agg_summary)
    try:
        updated_final = store.update_multi_agent_execution_versioned(
            execution_id=execution_id,
            expected_version=ownership_version,
            status=final_status.value,
            ownership=final_ownership.model_dump(mode="json"),
            result_payload=agg_summary,
            error_code=err_code,
            error_detail=err_msg,
        )
        final_ownership = final_ownership.model_copy(update={"version": int(updated_final["version"])})
    except (VersionConflictError, IllegalLifecycleTransitionError):
        # Reconcile if a concurrent stream disconnect/cancel already finalized the record.
        latest = store.get_multi_agent_execution(execution_id)
        if latest is not None:
            final_status = ExecutionStatus(str(latest["status"]))
            final_ownership = final_ownership.model_copy(update={"version": int(latest["version"])})
            if final_status != ExecutionStatus.COMPLETED:
                err_code = str(latest.get("error_code") or err_code or "CANCELLED")
                err_msg = str(latest.get("error_detail") or err_msg or "Workflow terminated concurrently.")

    return MultiAgentRunResponse(
        execution_id=execution_id,
        coordinator_agent_id=coord_id,
        status=final_status,
        query=redact_secrets(req.query, max_len=500),
        answer=redact_secrets(answer_text, max_len=1500),
        partial_completion=partial_flag,
        completed_tasks=completed_ids,
        failed_tasks=failed_ids,
        cancelled_tasks=cancelled_ids,
        waiting_approval_tasks=waiting_list,
        tasks=ordered_results,
        budget=budget,
        ownership=final_ownership,
        events=events_log,
        warnings=warnings,
        error=err_msg,
        total_latency_ms=round((time.perf_counter() - started) * 1000, 2),
    )
