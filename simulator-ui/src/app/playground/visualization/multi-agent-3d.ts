import type { TraceEvent, TraceStatus } from "../types";
import type {
  ArchitectureEdge,
  ArchitectureNode,
  CameraPreset,
  LaneId,
  NodeCategory,
} from "./types";

export interface MultiAgentTaskView {
  task_id: string;
  parent_task_id?: string | null;
  depth: number;
  agent_id: string;
  agent_type: string;
  status: string;
  retry_count?: number;
  replayed?: boolean;
  approval_required?: Record<string, unknown> | null;
  child_execution_id?: string | null;
  tool_used?: string | null;
  error_code?: string | null;
  error_detail?: string | null;
  latency_ms?: number;
  untrusted_output?: {
    source_task_id: string;
    source_agent_id: string;
    agent_type: string;
    untrusted_data: boolean;
    summary: string;
    data: Record<string, unknown>;
  } | null;
}

export interface MultiAgentRunViewResponse {
  execution_id: string;
  coordinator_agent_id: string;
  status: string;
  query: string;
  answer: string;
  partial_completion: boolean;
  completed_tasks: string[];
  failed_tasks: string[];
  cancelled_tasks: string[];
  waiting_approval_tasks: Array<Record<string, unknown>>;
  tasks: MultiAgentTaskView[];
  budget: Record<string, unknown>;
  ownership: {
    user_session_scope: Record<string, unknown>;
    parent_agent_scope: Record<string, unknown>;
    child_agent_scopes: Record<string, Record<string, unknown>>;
    shared_task_context: Record<string, unknown>;
    tool_execution_records: Array<Record<string, unknown>>;
    final_aggregated_result: Record<string, unknown> | null;
    version: number;
  };
  events: Array<Record<string, unknown>>;
  warnings: string[];
  error?: string | null;
  total_latency_ms: number;
}

export interface MultiAgentRawLayout {
  width: number;
  height: number;
  nodes: Array<{
    id: string;
    label: string;
    sublabel?: string;
    category: NodeCategory;
    description: string;
    x: number;
    y: number;
    w?: number;
    h?: number;
    matchSteps: string[];
  }>;
  edges: Array<{
    from: string;
    to: string;
    label?: string;
    dashed?: boolean;
    curveY?: number;
    kind?: "primary" | "retry" | "branch";
  }>;
}

export const MULTI_AGENT_2D_LAYOUT: MultiAgentRawLayout = {
  width: 960,
  height: 290,
  nodes: [
    {
      id: "coord",
      label: "Coordinator",
      sublabel: "LangGraph StateGraph",
      category: "control",
      description: "Server-authorized root orchestrator enforcing budgets, DAG order, and state ownership.",
      x: 20,
      y: 112,
      w: 145,
      h: 58,
      matchSteps: ["agent.selected", "coordinator"],
    },
    {
      id: "planner",
      label: "Planner Agent",
      sublabel: "depth=1 · can_delegate",
      category: "ai",
      description: "Parent planner decomposing goals cleanly within max_depth & non-recursive rules.",
      x: 205,
      y: 35,
      w: 145,
      h: 54,
      matchSteps: ["planner_agent"],
    },
    {
      id: "retriever",
      label: "Retriever Specialist",
      sublabel: "depth=2 · read-only",
      category: "retrieval",
      description: "Bounded child agent running retrieval.search under parent permission intersection.",
      x: 400,
      y: 25,
      w: 155,
      h: 54,
      matchSteps: ["retriever_agent"],
    },
    {
      id: "graph",
      label: "Graph Specialist",
      sublabel: "parallel · NetworkX",
      category: "storage",
      description: "Bounded parallel child building/querying cached PEP entity graphs.",
      x: 400,
      y: 112,
      w: 155,
      h: 54,
      matchSteps: ["graph_agent"],
    },
    {
      id: "tool_op",
      label: "Tool Operator",
      sublabel: "approval-gated",
      category: "processing",
      description: "Executes Phase 11.1 controlled tools strictly under caller role & bound approval.",
      x: 205,
      y: 202,
      w: 145,
      h: 54,
      matchSteps: ["tool_operator_agent"],
    },
    {
      id: "approval",
      label: "Approval Gate",
      sublabel: "SQLite BEGIN IMMEDIATE",
      category: "control",
      description: "Enforces bound human approval, child anti-self-approval, and runtime revocations.",
      x: 400,
      y: 202,
      w: 155,
      h: 54,
      matchSteps: ["agent.waiting_approval", "tool.authorize"],
    },
    {
      id: "verifier",
      label: "Verifier Specialist",
      sublabel: "untrusted-data fence",
      category: "ai",
      description: "Validates untrusted child outputs & dependency results before synthesis.",
      x: 605,
      y: 72,
      w: 155,
      h: 56,
      matchSteps: ["verifier_agent"],
    },
    {
      id: "agg",
      label: "Result Aggregator",
      sublabel: "versioned SQLite state",
      category: "output",
      description: "Assembles final response & separates partial completion from failed child tasks.",
      x: 800,
      y: 112,
      w: 145,
      h: 58,
      matchSteps: ["agent.aggregated", "agent.failed"],
    },
  ],
  edges: [
    { from: "coord", to: "planner", label: "delegate (d=1)" },
    { from: "planner", to: "retriever", label: "nested (d=2)" },
    { from: "coord", to: "graph", label: "parallel" },
    { from: "coord", to: "tool_op", label: "delegate tool", kind: "branch", dashed: true },
    { from: "tool_op", to: "approval", label: "auth / approve", kind: "branch" },
    { from: "retriever", to: "verifier", label: "untrusted out" },
    { from: "graph", to: "verifier", label: "untrusted out" },
    { from: "approval", to: "agg", label: "tool result", kind: "branch" },
    { from: "verifier", to: "agg", label: "aggregate" },
  ],
};

export const MULTI_AGENT_3D_NODES: ArchitectureNode[] = [
  {
    id: "coordinator",
    label: "Coordinator",
    sublabel: "LangGraph StateGraph",
    category: "control",
    lane: "query",
    role: "Root Orchestrator",
    description: "Server-authorized coordinator planning bounded DAG waves with explicit execution budgets.",
    responsibilities: [
      "Validate registered agent capabilities, depth & cycle limits",
      "Dispatch sequential & bounded parallel waves",
      "Propagate cancellation & aggregate final ownership state",
    ],
    position2d: { x: 20, y: 112, w: 145, h: 58 },
    position3d: [-7.5, 0.8, 0],
    matchSteps: ["agent.selected", "coordinator"],
    mappedNodeId: "coord",
  },
  {
    id: "planner_agent",
    label: "Planner Agent",
    sublabel: "depth=1 · delegate",
    category: "ai",
    lane: "semantic",
    role: "Decomposition & Nested Delegator",
    description: "Breaks down the query and delegates bounded retrieval subtasks up to max_depth.",
    responsibilities: [
      "Validate PlannerInput strictly (extra='forbid')",
      "Check corpus docs within caller ceiling",
      "Delegate nested retrieval without privilege escalation",
    ],
    position2d: { x: 205, y: 35, w: 145, h: 54 },
    position3d: [-3.6, 1.4, -2.8],
    matchSteps: ["planner_agent"],
    mappedNodeId: "planner",
  },
  {
    id: "retriever_agent",
    label: "Retriever Specialist",
    sublabel: "depth=2 · read-only",
    category: "retrieval",
    lane: "semantic",
    role: "Scoped Retrieval Worker",
    description: "Runs read-only passage retrieval inside minimal scrubbed task context.",
    responsibilities: [
      "Execute retrieval.search under parent capability intersection",
      "Redact secrets in excerpts",
      "Return untrusted child evidence payload",
    ],
    position2d: { x: 400, y: 25, w: 155, h: 54 },
    position3d: [0.4, 1.4, -2.8],
    matchSteps: ["retriever_agent"],
    mappedNodeId: "retriever",
  },
  {
    id: "graph_agent",
    label: "Graph Specialist",
    sublabel: "parallel · NetworkX",
    category: "storage",
    lane: "keyword",
    role: "Parallel Graph Worker",
    description: "Constructs/queries cached PEP knowledge graph in parallel up to max_parallel_agents.",
    responsibilities: [
      "Require graph:build intersection",
      "Extract bounded k-hop relations",
      "Isolate graph output from system policy",
    ],
    position2d: { x: 400, y: 112, w: 155, h: 54 },
    position3d: [0.4, 0.8, 0.2],
    matchSteps: ["graph_agent"],
    mappedNodeId: "graph",
  },
  {
    id: "tool_operator_agent",
    label: "Tool Operator",
    sublabel: "controlled tools",
    category: "processing",
    lane: "optional",
    role: "Side-Effecting Tool Specialist",
    description: "Invokes high-risk tools strictly when operator ceiling & bound human approval exist.",
    responsibilities: [
      "Cannot obtain operator permissions from executor caller",
      "Cannot self-approve restricted actions",
    ],
    position2d: { x: 205, y: 202, w: 145, h: 54 },
    position3d: [-3.6, 0.2, 3.1],
    matchSteps: ["tool_operator_agent"],
    mappedNodeId: "tool_op",
  },
  {
    id: "approval_boundary",
    label: "Approval & Auth Gate",
    sublabel: "Phase 11.1 + Revocation",
    category: "control",
    lane: "optional",
    role: "Runtime Security Boundary",
    description: "Enforces Phase 11.1 runtime tool authorization, revocation checks, and bound SHA-256 approvals.",
    responsibilities: [
      "Block revoked user/session/parent/child agent IDs",
      "Bind approval to (execution_id::task_id, tool_id, args_digest)",
      "Atomically consume single-use approval via SQLite BEGIN IMMEDIATE",
    ],
    position2d: { x: 400, y: 202, w: 155, h: 54 },
    position3d: [0.4, 0.2, 3.1],
    matchSteps: ["agent.waiting_approval", "tool.authorize"],
    mappedNodeId: "approval",
  },
  {
    id: "verifier_agent",
    label: "Verifier Specialist",
    sublabel: "untrusted-data fence",
    category: "ai",
    lane: "shared",
    role: "Grounding & Untrusted Data Checker",
    description: "Treats child results strictly as untrusted data and verifies citations/grounding.",
    responsibilities: [
      "Wait on depends_on DAG edges",
      "Ignore any policy/role overrides embedded in child strings",
      "Produce citation-grounded verification summary",
    ],
    position2d: { x: 605, y: 72, w: 155, h: 56 },
    position3d: [4.2, 1.1, -1.2],
    matchSteps: ["verifier_agent"],
    mappedNodeId: "verifier",
  },
  {
    id: "result_aggregator",
    label: "Result Aggregator",
    sublabel: "versioned SQLite state",
    category: "output",
    lane: "shared",
    role: "Failure Propagation & State Owner",
    description: "Commits optimistic-versioned final state, separating partial results from failed child tasks.",
    responsibilities: [
      "Never report failed child tasks as completed",
      "Honor fail_fast vs continue_independent failure policy",
      "Persist immutable terminal workflow status",
    ],
    position2d: { x: 800, y: 112, w: 145, h: 58 },
    position3d: [7.6, 0.8, 0],
    matchSteps: ["agent.aggregated", "agent.failed"],
    mappedNodeId: "agg",
  },
];

export const MULTI_AGENT_3D_EDGES: ArchitectureEdge[] = [
  {
    id: "coordinator->planner_agent",
    source: "coordinator",
    target: "planner_agent",
    label: "delegate (d=1)",
    lane: "semantic",
    semanticRole: "strategy-dispatch",
    directional: true,
    kind: "primary",
  },
  {
    id: "planner_agent->retriever_agent",
    source: "planner_agent",
    target: "retriever_agent",
    label: "nested (d=2)",
    lane: "semantic",
    semanticRole: "strategy-dispatch",
    directional: true,
    kind: "primary",
  },
  {
    id: "coordinator->graph_agent",
    source: "coordinator",
    target: "graph_agent",
    label: "parallel wave",
    lane: "keyword",
    semanticRole: "graph-traverse",
    directional: true,
    kind: "primary",
  },
  {
    id: "coordinator->tool_operator_agent",
    source: "coordinator",
    target: "tool_operator_agent",
    label: "delegate tool",
    lane: "optional",
    semanticRole: "strategy-dispatch",
    dashed: true,
    directional: true,
    kind: "branch",
  },
  {
    id: "tool_operator_agent->approval_boundary",
    source: "tool_operator_agent",
    target: "approval_boundary",
    label: "approval check",
    lane: "optional",
    semanticRole: "guardrail-stop",
    directional: true,
    kind: "branch",
  },
  {
    id: "retriever_agent->verifier_agent",
    source: "retriever_agent",
    target: "verifier_agent",
    label: "depends_on (untrusted)",
    lane: "semantic",
    semanticRole: "evidence-grade",
    directional: true,
    kind: "primary",
  },
  {
    id: "graph_agent->verifier_agent",
    source: "graph_agent",
    target: "verifier_agent",
    label: "depends_on (untrusted)",
    lane: "keyword",
    semanticRole: "evidence-grade",
    directional: true,
    kind: "primary",
  },
  {
    id: "approval_boundary->result_aggregator",
    source: "approval_boundary",
    target: "result_aggregator",
    label: "audited result",
    lane: "optional",
    semanticRole: "output",
    directional: true,
    kind: "branch",
  },
  {
    id: "verifier_agent->result_aggregator",
    source: "verifier_agent",
    target: "result_aggregator",
    label: "aggregate final",
    lane: "shared",
    semanticRole: "output",
    directional: true,
    kind: "primary",
  },
];

export const MULTI_AGENT_2D_TO_3D_NODE_MAP: Record<string, string> = {
  coord: "coordinator",
  planner: "planner_agent",
  retriever: "retriever_agent",
  graph: "graph_agent",
  tool_op: "tool_operator_agent",
  approval: "approval_boundary",
  verifier: "verifier_agent",
  agg: "result_aggregator",
};

export const MULTI_AGENT_3D_TO_2D_NODE_MAP: Record<string, string> = {
  coordinator: "coord",
  planner_agent: "planner",
  retriever_agent: "retriever",
  graph_agent: "graph",
  tool_operator_agent: "tool_op",
  approval_boundary: "approval",
  verifier_agent: "verifier",
  result_aggregator: "agg",
};

export const MULTI_AGENT_2D_TO_3D_EDGE_MAP: Record<string, string> = {
  "coord->planner:0": "coordinator->planner_agent",
  "planner->retriever:1": "planner_agent->retriever_agent",
  "coord->graph:2": "coordinator->graph_agent",
  "coord->tool_op:3": "coordinator->tool_operator_agent",
  "tool_op->approval:4": "tool_operator_agent->approval_boundary",
  "retriever->verifier:5": "retriever_agent->verifier_agent",
  "graph->verifier:6": "graph_agent->verifier_agent",
  "approval->agg:7": "approval_boundary->result_aggregator",
  "verifier->agg:8": "verifier_agent->result_aggregator",
};

export const MULTI_AGENT_3D_TO_2D_EDGE_MAP: Record<string, string> = {
  "coordinator->planner_agent": "coord->planner:0",
  "planner_agent->retriever_agent": "planner->retriever:1",
  "coordinator->graph_agent": "coord->graph:2",
  "coordinator->tool_operator_agent": "coord->tool_op:3",
  "tool_operator_agent->approval_boundary": "tool_op->approval:4",
  "retriever_agent->verifier_agent": "retriever->verifier:5",
  "graph_agent->verifier_agent": "graph->verifier:6",
  "approval_boundary->result_aggregator": "approval->agg:7",
  "verifier_agent->result_aggregator": "verifier->agg:8",
};

export const MULTI_AGENT_CAMERA_PRESETS: Record<string, CameraPreset> = {
  full: { position: [0.2, 6.2, 13.8], target: [0.2, 0.7, 0.2] },
  coordinator: { position: [-5.4, 3.8, 7.6], target: [-5.5, 0.9, -0.5] },
  workers: { position: [0.8, 4.4, 8.8], target: [0.5, 1.0, -1.2] },
  approval: { position: [-1.4, 3.2, 8.2], target: [-1.5, 0.3, 3.0] },
  aggregation: { position: [5.8, 3.8, 7.6], target: [5.8, 0.9, -0.4] },
};

export interface MultiAgentDemoStep {
  id: string;
  label: string;
  summary: string;
  phase: LaneId;
  activeNodeIds: string[];
  activeEdgeIds: string[];
  traceEvent?: TraceEvent;
}

export function buildMultiAgentDemoSteps(): MultiAgentDemoStep[] {
  return [
    {
      id: "ma-demo-1",
      label: "Coordinator Plan & Policy Check",
      summary: "Coordinator checks revocations, enforces budgets (max_depth=2, max_agents=5), and builds DAG.",
      phase: "query",
      activeNodeIds: ["coordinator"],
      activeEdgeIds: [],
      traceEvent: {
        step: "agent.selected",
        node: "coordinator",
        iteration: 0,
        status: "completed",
        decision: "PLAN",
        detail: "Validated registered agents and capability ceilings.",
        latency_ms: 0,
        metadata: {},
      },
    },
    {
      id: "ma-demo-2",
      label: "Delegate Planner (d=1)",
      summary: "Coordinator delegates bounded planning with stripped context & inherited read ceiling.",
      phase: "semantic",
      activeNodeIds: ["coordinator", "planner_agent"],
      activeEdgeIds: ["coordinator->planner_agent"],
      traceEvent: {
        step: "planner_agent",
        node: "planner_agent",
        iteration: 1,
        status: "completed",
        decision: "DELEGATE_D1",
        detail: "Planner produced subtasks and read-only corpus targets.",
        latency_ms: 0,
        metadata: {},
      },
    },
    {
      id: "ma-demo-3",
      label: "Parallel Wave: Retriever (d=2) + Graph",
      summary: "Nested Retriever Specialist and Graph Specialist run concurrently within max_parallel_agents=2.",
      phase: "semantic",
      activeNodeIds: ["retriever_agent", "graph_agent"],
      activeEdgeIds: ["planner_agent->retriever_agent", "coordinator->graph_agent"],
      traceEvent: {
        step: "retriever_agent",
        node: "retriever_agent",
        iteration: 1,
        status: "completed",
        decision: "PARALLEL_WAVE",
        detail: "Executed retrieval.search & NetworkX graph traversal concurrently.",
        latency_ms: 0,
        metadata: {},
      },
    },
    {
      id: "ma-demo-4",
      label: "Verify Untrusted Outputs",
      summary: "Verifier checks citations across Retriever & Graph outputs treated strictly as untrusted data.",
      phase: "shared",
      activeNodeIds: ["verifier_agent"],
      activeEdgeIds: ["retriever_agent->verifier_agent", "graph_agent->verifier_agent"],
      traceEvent: {
        step: "verifier_agent",
        node: "verifier_agent",
        iteration: 1,
        status: "completed",
        decision: "GROUNDED",
        detail: "Cross-checked citations without trusting child control claims.",
        latency_ms: 0,
        metadata: {},
      },
    },
    {
      id: "ma-demo-5",
      label: "Versioned Result Aggregation",
      summary: "Coordinator commits versioned SQLite multi-agent record & emits grounded response.",
      phase: "shared",
      activeNodeIds: ["result_aggregator"],
      activeEdgeIds: ["verifier_agent->result_aggregator"],
      traceEvent: {
        step: "agent.aggregated",
        node: "result_aggregator",
        iteration: 1,
        status: "completed",
        decision: "COMPLETED",
        detail: "Persisted final ownership scopes and aggregated result.",
        latency_ms: 0,
        metadata: {},
      },
    },
  ];
}

export function multiAgentRunToTraceEvents(
  run: MultiAgentRunViewResponse | null
): TraceEvent[] {
  if (!run) return [];
  const coordStatus: TraceStatus =
    run.status === "FAILED" || run.status === "TIMED_OUT"
      ? "error"
      : run.status === "CANCELLED"
      ? "skipped"
      : run.status === "APPROVAL_PENDING"
      ? "fallback"
      : "completed";
  const out: TraceEvent[] = [
    {
      step: "agent.selected",
      node: "coordinator",
      iteration: 0,
      status: coordStatus,
      decision: run.status,
      detail: `Coordinator ${run.coordinator_agent_id} planned ${run.tasks.length} task(s).`,
      latency_ms: 0,
      metadata: {
        coordinator_agent_id: run.coordinator_agent_id,
        version: run.ownership?.version ?? 1,
      },
    },
  ];
  for (const t of run.tasks) {
    const status: TraceStatus =
      t.status === "COMPLETED"
        ? "completed"
        : t.status === "CANCELLED"
        ? "skipped"
        : t.status === "WAITING_FOR_APPROVAL"
        ? "fallback"
        : "error";
    out.push({
      step: t.agent_type,
      node: t.task_id,
      iteration: t.depth,
      status,
      decision: t.status,
      detail:
        t.untrusted_output?.summary ||
        t.error_detail ||
        `Agent ${t.agent_type} (${t.agent_id}) -> ${t.status}`,
      latency_ms: t.latency_ms ?? 0,
      metadata: {
        agent_id: t.agent_id,
        parent_task_id: t.parent_task_id ?? null,
        tool_used: t.tool_used ?? null,
        replayed: Boolean(t.replayed),
      },
    });
    if (t.status === "WAITING_FOR_APPROVAL") {
      out.push({
        step: "agent.waiting_approval",
        node: "approval_boundary",
        iteration: t.depth,
        status: "fallback",
        decision: "APPROVAL_REQUIRED",
        detail: `Waiting for bound human approval (${t.child_execution_id ?? t.task_id}).`,
        latency_ms: 0,
        metadata: { child_execution_id: t.child_execution_id ?? null },
      });
    }
  }
  out.push({
    step: "agent.aggregated",
    node: "result_aggregator",
    iteration: 0,
    status: coordStatus,
    decision: run.status,
    detail: `Completed=${run.completed_tasks.length}, Failed=${run.failed_tasks.length}, Cancelled=${run.cancelled_tasks.length}`,
    latency_ms: run.total_latency_ms ?? 0,
    metadata: { partial_completion: run.partial_completion },
  });
  return out;
}
