import type { TraceEvent } from "../types";
import type {
  AgenticPlanConfig,
  ArchitectureEdge,
  ArchitectureNode,
  CameraPreset,
  ExecutionMetricsSnapshot,
  LaneId,
} from "./types";

/**
 * Agentic RAG Immersive 3D Topology, State Reconstruction & Demo Trace (Phase 3D-06).
 *
 * Strictly grounded in the actual backend implementation:
 * - `src/archagenticrag/playground/schemas.py` (`AgenticConfig`, `PlaygroundRequest`)
 * - `src/archagenticrag/playground/strategies.py` (`strategy="agentic"`, `AgentState`,
 *   `QueryAnalysis`, `StrategyChoice`, `EvidenceGrade`, `StateGraph`, `loop_guard`, `budget_guard`)
 *
 * Honest architectural boundaries:
 * - Memory: Workflow-local `AgentState` (`TypedDict`) per turn — ephemeral, no LangGraph checkpointer.
 * - Tools: No `@tool` registry or arbitrary tool execution; `StrategyChoice` picks among 3 fixed
 *   retrieval actions (`dense`, `mmr`, `hybrid_rrf`).
 * - Streaming: Not implemented (`invoke()` executes synchronously with `recursion_limit = max_iterations * 6 + 6`).
 */

export const DEFAULT_AGENTIC_PLAN_CONFIG: Required<AgenticPlanConfig> = {
  maxIterations: 2,
  maxLlmCalls: 8,
  timeoutS: 60,
  topK: 4,
  corpusMode: "demo_peps",
  embeddingModel: "BAAI/bge-small-en-v1.5",
  chunkMaxTokens: 480,
  model: "llama-3.3-70b-versatile",
  provider: "groq",
};

export function getAgenticRecursionLimit(maxIterations: number): number {
  const clamped = Math.min(4, Math.max(1, Math.round(maxIterations)));
  return clamped * 6 + 6;
}

export function normalizeAgenticConfig(
  cfg?: AgenticPlanConfig
): Required<AgenticPlanConfig> {
  const maxIterations =
    typeof cfg?.maxIterations === "number" && Number.isFinite(cfg.maxIterations)
      ? Math.min(4, Math.max(1, Math.round(cfg.maxIterations)))
      : DEFAULT_AGENTIC_PLAN_CONFIG.maxIterations;

  const maxLlmCalls =
    typeof cfg?.maxLlmCalls === "number" && Number.isFinite(cfg.maxLlmCalls)
      ? Math.min(16, Math.max(4, Math.round(cfg.maxLlmCalls)))
      : DEFAULT_AGENTIC_PLAN_CONFIG.maxLlmCalls;

  const timeoutS =
    typeof cfg?.timeoutS === "number" && Number.isFinite(cfg.timeoutS)
      ? Math.min(180, Math.max(2, Math.round(cfg.timeoutS)))
      : DEFAULT_AGENTIC_PLAN_CONFIG.timeoutS;

  const topK =
    typeof cfg?.topK === "number" && Number.isFinite(cfg.topK)
      ? Math.max(1, Math.round(cfg.topK))
      : DEFAULT_AGENTIC_PLAN_CONFIG.topK;

  const corpusMode =
    cfg?.corpusMode?.trim() || DEFAULT_AGENTIC_PLAN_CONFIG.corpusMode;

  const embeddingModel =
    cfg?.embeddingModel?.trim() || DEFAULT_AGENTIC_PLAN_CONFIG.embeddingModel;

  const chunkMaxTokens =
    typeof cfg?.chunkMaxTokens === "number" && Number.isFinite(cfg.chunkMaxTokens)
      ? Math.max(64, Math.round(cfg.chunkMaxTokens))
      : DEFAULT_AGENTIC_PLAN_CONFIG.chunkMaxTokens;

  const model = cfg?.model?.trim() || DEFAULT_AGENTIC_PLAN_CONFIG.model;
  const provider =
    cfg?.provider?.trim() || DEFAULT_AGENTIC_PLAN_CONFIG.provider;

  return {
    maxIterations,
    maxLlmCalls,
    timeoutS,
    topK,
    corpusMode,
    embeddingModel,
    chunkMaxTokens,
    model,
    provider,
  };
}

export type AgenticFixedActionId = "dense" | "mmr" | "hybrid_rrf";

export interface AgenticFixedActionSpec {
  id: AgenticFixedActionId;
  label: string;
  shortLabel: string;
  description: string;
  whenUsed: string;
}

/**
 * The 3 fixed retrieval actions exposed in backend `StrategyChoice.strategy`.
 * No dynamic `@tool` registry is implemented.
 */
export const AGENTIC_FIXED_ACTIONS: readonly AgenticFixedActionSpec[] = [
  {
    id: "dense",
    label: "Dense Vector",
    shortLabel: "dense",
    description:
      "Cosine semantic similarity search over embedded chunks in Qdrant.",
    whenUsed:
      "Conceptual or paraphrased queries where semantic similarity suffices.",
  },
  {
    id: "mmr",
    label: "MMR Diverse",
    shortLabel: "mmr",
    description:
      "Maximal Marginal Relevance balancing query relevance with inter-chunk diversity.",
    whenUsed:
      "Multi-aspect questions or broad comparisons where duplicate chunks waste context.",
  },
  {
    id: "hybrid_rrf",
    label: "Hybrid RRF",
    shortLabel: "hybrid_rrf",
    description:
      "Client-side Reciprocal Rank Fusion combining dense cosine + BM25 sparse retrieval.",
    whenUsed:
      "Exact PEP numbers, config keys, filenames, or retries needing lexical + semantic recall.",
  },
] as const;

/**
 * Zero-drop bidirectional mapping between the 7-node / 7-edge 2D SVG layout
 * (`ARCHITECTURE_LAYOUTS_2D.agentic`) and the 9-node / 11-edge 3D `StateGraph` topology.
 */
export const AGENTIC_2D_TO_3D_NODE_MAP: Record<string, string> = {
  analyze: "analyze",
  direct: "direct_answer",
  select: "select_strategy",
  retrieve: "retrieve",
  grade: "grade_evidence",
  rewrite: "rewrite_query",
  gen: "generate",
};

export const AGENTIC_3D_TO_2D_NODE_MAP: Record<string, string> = {
  corpus_loader: "analyze",
  analyze: "analyze",
  direct_answer: "direct",
  select_strategy: "select",
  retrieve: "retrieve",
  grade_evidence: "grade",
  rewrite_query: "rewrite",
  loop_guard: "rewrite",
  generate: "gen",
};

export const AGENTIC_2D_TO_3D_EDGE_MAP: Record<string, string> = {
  "analyze->direct:0": "analyze->direct_answer",
  "analyze->select:1": "analyze->select_strategy",
  "select->retrieve:2": "select_strategy->retrieve",
  "retrieve->grade:3": "retrieve->grade_evidence",
  "grade->gen:4": "grade_evidence->generate",
  "grade->rewrite:5": "grade_evidence->rewrite_query",
  "rewrite->select:6": "rewrite_query->select_strategy",
};

export const AGENTIC_3D_TO_2D_EDGE_MAP: Record<string, string> = {
  "corpus_loader->analyze": "analyze->select:1",
  "analyze->direct_answer": "analyze->direct:0",
  "analyze->select_strategy": "analyze->select:1",
  "select_strategy->retrieve": "select->retrieve:2",
  "retrieve->grade_evidence": "retrieve->grade:3",
  "grade_evidence->generate": "grade->gen:4",
  "grade_evidence->rewrite_query": "grade->rewrite:5",
  "grade_evidence->loop_guard": "grade->rewrite:5",
  "loop_guard->generate": "grade->gen:4",
  "rewrite_query->select_strategy": "rewrite->select:6",
  "rewrite_query->generate": "grade->gen:4",
};

export function buildAgenticRag3dNodes(
  config?: AgenticPlanConfig
): ArchitectureNode[] {
  const cfg = normalizeAgenticConfig(config);
  const recursionLimit = getAgenticRecursionLimit(cfg.maxIterations);

  return [
    {
      id: "corpus_loader",
      label: "Corpus Setup",
      sublabel: `${cfg.corpusMode} · top_k=${cfg.topK}`,
      category: "source",
      lane: "indexing",
      role: "Corpus Setup",
      description:
        "Prepares corpus chunks and lazy Qdrant vector store bindings before invoking the compiled LangGraph StateGraph.",
      responsibilities: [
        `Loads ${cfg.corpusMode} chunks (${cfg.chunkMaxTokens} max tokens) with ${cfg.embeddingModel}`,
        "Lazily caches dense vs. hybrid Qdrant stores per selected retrieval action",
        "Initializes single-turn AgentState and CallBudgetCallbackHandler",
      ],
      configSummary: {
        "Corpus Mode": cfg.corpusMode,
        Embedding: cfg.embeddingModel,
        "Chunk Max Tokens": `${cfg.chunkMaxTokens}`,
        Memory: "Workflow-local AgentState (no checkpointer)",
        Tools: "None (@tool registry unsupported; 3 fixed strategies)",
      },
      position2d: { x: 20, y: 78, w: 118, h: 54 },
      position3d: [-13.0, 0.35, 0.0],
      matchSteps: ["corpus"],
      mappedNodeId: "analyze",
      metadata: {
        isAgenticStage: true,
        zone: "entry",
        backendNode: "corpus_loader",
        optional: false,
        enabled: true,
      },
    },
    {
      id: "analyze",
      label: "Analyze Query",
      sublabel: "QueryAnalysis router",
      category: "control",
      lane: "query",
      role: "Entry Router (QueryAnalysis)",
      description:
        "Structured-output entry router deciding whether the user query requires corpus retrieval or can be answered directly.",
      responsibilities: [
        "Invokes ANALYZE_PROMPT with QueryAnalysis schema (needs_retrieval, intent, rationale)",
        "Seeds AgentState: current_query, seen_queries=[normalized_query], iteration=0",
        "Defaults safely to RETRIEVE if call budget is hit or structured output fails",
      ],
      configSummary: {
        Schema: "QueryAnalysis (needs_retrieval, intent, rationale)",
        "Max Iterations": `${cfg.maxIterations}`,
        "Call Budget": `${cfg.maxLlmCalls} LLM calls`,
        "Recursion Limit": `${recursionLimit} (max_iter * 6 + 6)`,
        Memory: "Workflow-local AgentState (no checkpointer)",
        Tools: "None (@tool registry unsupported; 3 fixed strategies)",
      },
      position2d: { x: 20, y: 78, w: 118, h: 54 },
      position3d: [-8.4, 0.65, 0.0],
      matchSteps: ["analyze"],
      mappedNodeId: "analyze",
      metadata: {
        isAgenticStage: true,
        zone: "orchestrator",
        backendNode: "analyze",
        isRouter: true,
        optional: false,
        enabled: true,
      },
    },
    {
      id: "direct_answer",
      label: "Direct Answer",
      sublabel: "Shortcut (no retrieval)",
      category: "output",
      lane: "optional",
      role: "Shortcut Output",
      description:
        "Optional shortcut branch taken when QueryAnalysis sets needs_retrieval=False; bypasses the retrieval loop entirely.",
      responsibilities: [
        "Calls DIRECT_PROMPT without corpus retrieval when query needs no external evidence",
        "Sets documents=[] and stopped_reason='direct_no_retrieval'",
        "Terminates immediately at LangGraph END",
      ],
      configSummary: {
        Trigger: "needs_retrieval == False",
        "Stopped Reason": "direct_no_retrieval",
        Memory: "Workflow-local AgentState (no checkpointer)",
        Tools: "None (@tool registry unsupported; 3 fixed strategies)",
      },
      position2d: { x: 20, y: 158, w: 118, h: 48 },
      position3d: [-8.4, 0.25, 5.4],
      matchSteps: ["direct_answer"],
      mappedNodeId: "direct",
      metadata: {
        isAgenticStage: true,
        zone: "direct",
        backendNode: "direct_answer",
        optional: true,
        enabled: true,
      },
    },
    {
      id: "select_strategy",
      label: "Select Strategy",
      sublabel: "dense | mmr | hybrid_rrf",
      category: "control",
      lane: "query",
      role: "Action Selector (StrategyChoice)",
      description:
        "Selects one of 3 fixed retrieval actions (dense, mmr, hybrid_rrf) for the current iteration using current_query and missing_info.",
      responsibilities: [
        "Increments AgentState.iteration (1..max_iterations)",
        "Invokes SELECT_PROMPT with StrategyChoice structured output",
        "Falls back to hybrid_rrf if timeout approaches or call budget is exhausted",
      ],
      configSummary: {
        Actions: "dense | mmr | hybrid_rrf (3 fixed actions)",
        Tools: "None (@tool registry unsupported; 3 fixed strategies)",
        "Max Iterations": `${cfg.maxIterations}`,
        "Call Budget": `${cfg.maxLlmCalls} LLM calls`,
        Memory: "Workflow-local AgentState (no checkpointer)",
      },
      position2d: { x: 184, y: 78, w: 138, h: 54 },
      position3d: [-3.4, 0.45, 0.0],
      matchSteps: ["select_strategy"],
      mappedNodeId: "select",
      metadata: {
        isAgenticStage: true,
        zone: "loop",
        backendNode: "select_strategy",
        isActionHub: true,
        optional: false,
        enabled: true,
      },
    },
    {
      id: "retrieve",
      label: "Retrieve",
      sublabel: `Top-${cfg.topK} · Qdrant`,
      category: "retrieval",
      lane: "semantic",
      role: "Strategy Dispatcher",
      description:
        "Executes the chosen fixed retrieval strategy (dense, mmr, or hybrid_rrf) against the lazily initialized Qdrant store.",
      responsibilities: [
        `Fetches top_k=${cfg.topK} chunks (candidate_k=max(top_k*2, 8), reranker=None)`,
        "Records current_query in response effective_queries",
        "Updates AgentState.documents for evidence grading",
      ],
      configSummary: {
        "Top K": `${cfg.topK}`,
        "Candidate K": `${Math.max(cfg.topK * 2, 8)}`,
        Reranker: "None (disabled inside agentic loop)",
        Tools: "None (@tool registry unsupported; 3 fixed strategies)",
        Memory: "Workflow-local AgentState (no checkpointer)",
      },
      position2d: { x: 368, y: 78, w: 122, h: 54 },
      position3d: [1.8, 0.45, 0.0],
      matchSteps: ["retrieve"],
      mappedNodeId: "retrieve",
      metadata: {
        isAgenticStage: true,
        zone: "loop",
        backendNode: "retrieve",
        optional: false,
        enabled: true,
      },
    },
    {
      id: "grade_evidence",
      label: "Grade Evidence",
      sublabel: "EvidenceGrade router",
      category: "control",
      lane: "query",
      role: "Evidence Router (EvidenceGrade)",
      description:
        "Evaluates whether retrieved passages are relevant and sufficient to ground an answer, emitting a score (0..1) and missing_info.",
      responsibilities: [
        "Invokes GRADE_PROMPT with EvidenceGrade (is_relevant, is_sufficient, score, missing_info)",
        "Routes to Generate when is_relevant && is_sufficient",
        "Otherwise routes to Rewrite Query or Loop Guard if iteration/budget/timeout caps trigger",
      ],
      configSummary: {
        Schema: "EvidenceGrade (is_relevant, is_sufficient, score, missing_info)",
        "Max Iterations": `${cfg.maxIterations}`,
        "Call Budget": `${cfg.maxLlmCalls} LLM calls`,
        Timeout: `${cfg.timeoutS}s`,
        "Recursion Limit": `${recursionLimit}`,
        Memory: "Workflow-local AgentState (no checkpointer)",
      },
      position2d: { x: 536, y: 78, w: 132, h: 54 },
      position3d: [7.0, 0.7, 0.0],
      matchSteps: ["grade_evidence"],
      mappedNodeId: "grade",
      metadata: {
        isAgenticStage: true,
        zone: "loop",
        backendNode: "grade_evidence",
        isRouter: true,
        optional: false,
        enabled: true,
      },
    },
    {
      id: "rewrite_query",
      label: "Rewrite Query",
      sublabel: "Bounded refiner + dedup",
      category: "processing",
      lane: "optional",
      role: "Bounded Query Refiner",
      description:
        "Rewrites insufficient queries using missing_info and deduplicates against seen_queries to prevent infinite retry cycles.",
      responsibilities: [
        "Invokes AGENT_REWRITE_PROMPT with QueryRewrite schema",
        "Aborts retry loop if rewritten query already exists in seen_queries (LOOP_DETECTED)",
        "Aborts cleanly to Generate on CALL_BUDGET or rewrite error",
      ],
      configSummary: {
        "Dedup Guard": "seen_queries lowercase check (LOOP_DETECTED)",
        "Max Iterations": `${cfg.maxIterations}`,
        "Call Budget": `${cfg.maxLlmCalls} LLM calls`,
        Memory: "Workflow-local AgentState (no checkpointer)",
        Tools: "None (@tool registry unsupported; 3 fixed strategies)",
      },
      position2d: { x: 360, y: 14, w: 138, h: 46 },
      position3d: [1.8, 1.45, -5.2],
      matchSteps: ["rewrite_query"],
      mappedNodeId: "rewrite",
      metadata: {
        isAgenticStage: true,
        zone: "retry",
        backendNode: "rewrite_query",
        isRouter: true,
        optional: true,
        enabled: true,
      },
    },
    {
      id: "loop_guard",
      label: "Loop & Budget Guard",
      sublabel: `max ${cfg.maxIterations} iter · ${cfg.maxLlmCalls} calls`,
      category: "control",
      lane: "optional",
      role: "Iteration & Budget Guard",
      description:
        "Logical guardrail stage representing route_after_grade checks and CallBudgetCallbackHandler enforcement.",
      responsibilities: [
        `Stops retry loop when iteration >= max_iterations (${cfg.maxIterations})`,
        `Blocks retry when remaining LLM calls < 4 out of max_llm_calls (${cfg.maxLlmCalls})`,
        `Enforces deadline (${cfg.timeoutS}s) and LangGraph recursion_limit=${recursionLimit}`,
      ],
      configSummary: {
        "Max Iterations": `${cfg.maxIterations}`,
        "Call Budget": `${cfg.maxLlmCalls} LLM calls (needs >=4 for retry)`,
        "Timeout Guard": `${cfg.timeoutS}s`,
        "Recursion Limit": `${recursionLimit}`,
        Memory: "Workflow-local AgentState (no checkpointer)",
      },
      position2d: { x: 360, y: 14, w: 138, h: 46 },
      position3d: [8.6, 0.35, 5.2],
      matchSteps: ["loop_guard", "budget_guard"],
      mappedNodeId: "rewrite",
      metadata: {
        isAgenticStage: true,
        zone: "guard",
        backendNode: "loop_guard",
        isGuardrail: true,
        optional: true,
        enabled: true,
      },
    },
    {
      id: "generate",
      label: "Generate Answer",
      sublabel: cfg.model,
      category: "ai",
      lane: "shared",
      role: "Grounded Answer LLM",
      description:
        "Synthesizes the final grounded answer from the latest retrieved documents once evidence is sufficient or a guardrail stops retries.",
      responsibilities: [
        "Formats final AgentState.documents into RAG prompt context",
        `Calls ${cfg.provider} / ${cfg.model} via _safe_generate`,
        "Returns final answer, citations, trace events, and token usage",
      ],
      configSummary: {
        Provider: cfg.provider,
        Model: cfg.model,
        "Recursion Limit": `${recursionLimit}`,
        Streaming: "Not supported (single-turn invoke)",
        Memory: "Workflow-local AgentState (no checkpointer)",
      },
      position2d: { x: 724, y: 78, w: 148, h: 54 },
      position3d: [12.4, 0.55, 0.0],
      matchSteps: ["generate", "error"],
      mappedNodeId: "gen",
      metadata: {
        isAgenticStage: true,
        zone: "generate",
        backendNode: "generate",
        optional: false,
        enabled: true,
      },
    },
  ];
}

export function buildAgenticRag3dEdges(
  config?: AgenticPlanConfig
): ArchitectureEdge[] {
  const cfg = normalizeAgenticConfig(config);

  return [
    {
      id: "corpus_loader->analyze",
      source: "corpus_loader",
      target: "analyze",
      label: "Prepare Corpus",
      packetLabel: `${cfg.corpusMode}`,
      lane: "indexing",
      semanticRole: "ingest",
      kind: "primary",
      directional: true,
      active: true,
      metadata: {
        isAgenticEdge: true,
      },
    },
    {
      id: "analyze->direct_answer",
      source: "analyze",
      target: "direct_answer",
      label: "NO: Direct",
      packetLabel: "no retrieval",
      lane: "optional",
      semanticRole: "route-direct",
      kind: "branch",
      dashed: true,
      directional: true,
      active: true,
      metadata: {
        isAgenticEdge: true,
        conditionExpr: "needs_retrieval == False",
      },
    },
    {
      id: "analyze->select_strategy",
      source: "analyze",
      target: "select_strategy",
      label: "YES: Retrieve",
      packetLabel: "needs_retrieval",
      lane: "query",
      semanticRole: "route-retrieve",
      kind: "branch",
      directional: true,
      active: true,
      metadata: {
        isAgenticEdge: true,
        conditionExpr: "needs_retrieval == True",
      },
    },
    {
      id: "select_strategy->retrieve",
      source: "select_strategy",
      target: "retrieve",
      label: "Action (dense|mmr|hybrid)",
      packetLabel: "StrategyChoice",
      lane: "query",
      semanticRole: "strategy-dispatch",
      kind: "primary",
      directional: true,
      active: true,
      metadata: {
        isAgenticEdge: true,
      },
    },
    {
      id: "retrieve->grade_evidence",
      source: "retrieve",
      target: "grade_evidence",
      label: "Top-K Chunks",
      packetLabel: `${cfg.topK} docs`,
      lane: "semantic",
      semanticRole: "evidence-grade",
      kind: "primary",
      directional: true,
      active: true,
      metadata: {
        isAgenticEdge: true,
      },
    },
    {
      id: "grade_evidence->generate",
      source: "grade_evidence",
      target: "generate",
      label: "SUFFICIENT",
      packetLabel: "grounded docs",
      lane: "shared",
      semanticRole: "generate",
      kind: "primary",
      directional: true,
      active: true,
      metadata: {
        isAgenticEdge: true,
        conditionExpr: "is_relevant and is_sufficient",
      },
    },
    {
      id: "grade_evidence->rewrite_query",
      source: "grade_evidence",
      target: "rewrite_query",
      label: "INSUFFICIENT -> Retry",
      packetLabel: "missing_info",
      lane: "optional",
      semanticRole: "rewrite-loop",
      kind: "retry",
      dashed: true,
      directional: true,
      active: true,
      metadata: {
        isAgenticEdge: true,
        conditionExpr: `not is_sufficient and iteration < ${cfg.maxIterations} and calls + 4 <= ${cfg.maxLlmCalls}`,
      },
    },
    {
      id: "grade_evidence->loop_guard",
      source: "grade_evidence",
      target: "loop_guard",
      label: "Cap / Budget Guard",
      packetLabel: "guard trigger",
      lane: "optional",
      semanticRole: "guardrail-stop",
      kind: "branch",
      dashed: true,
      directional: true,
      active: true,
      metadata: {
        isAgenticEdge: true,
        conditionExpr: `iteration >= ${cfg.maxIterations} or calls + 4 > ${cfg.maxLlmCalls} or timed_out`,
      },
    },
    {
      id: "loop_guard->generate",
      source: "loop_guard",
      target: "generate",
      label: "Stop -> Best Docs",
      packetLabel: "best evidence",
      lane: "optional",
      semanticRole: "guardrail-stop",
      kind: "branch",
      dashed: true,
      directional: true,
      active: true,
      metadata: {
        isAgenticEdge: true,
        conditionExpr: "proceed with best current docs",
      },
    },
    {
      id: "rewrite_query->select_strategy",
      source: "rewrite_query",
      target: "select_strategy",
      label: "Unique -> Next Iter",
      packetLabel: "rewritten_query",
      lane: "optional",
      semanticRole: "rewrite-loop",
      kind: "retry",
      dashed: true,
      directional: true,
      active: true,
      metadata: {
        isAgenticEdge: true,
        conditionExpr: "rewritten_query not in seen_queries",
      },
    },
    {
      id: "rewrite_query->generate",
      source: "rewrite_query",
      target: "generate",
      label: "Dup / Budget -> Gen",
      packetLabel: "loop stop",
      lane: "optional",
      semanticRole: "guardrail-stop",
      kind: "branch",
      dashed: true,
      directional: true,
      active: true,
      metadata: {
        isAgenticEdge: true,
        conditionExpr: "duplicate_rewrite or call_budget or rewrite_failed",
      },
    },
  ];
}

export const AGENTIC_RAG_3D_NODES: ArchitectureNode[] =
  buildAgenticRag3dNodes();
export const AGENTIC_RAG_3D_EDGES: ArchitectureEdge[] =
  buildAgenticRag3dEdges();

// ---------------------------------------------------------------------------
// Camera Presets
// ---------------------------------------------------------------------------

export type AgenticCameraPresetId =
  | "full"
  | "orchestrator"
  | "loop"
  | "strategy"
  | "guardrails"
  | "direct";

export interface AgenticCameraPresetSpec extends CameraPreset {
  id: AgenticCameraPresetId;
  label: string;
  description: string;
}

export const AGENTIC_RAG_CAMERA_PRESETS: Record<
  AgenticCameraPresetId,
  AgenticCameraPresetSpec
> = {
  full: {
    id: "full",
    label: "Full StateGraph",
    description:
      "Full 9-node StateGraph view from Corpus Setup through bounded retry loop and Guardrails to Generate.",
    position: [-0.2, 16.5, 27.5],
    target: [-0.2, 0.3, 0.6],
  },
  orchestrator: {
    id: "orchestrator",
    label: "Entry & Orchestrator",
    description:
      "Close-up on Corpus Setup and QueryAnalysis entry routing (RETRIEVE vs. DIRECT).",
    position: [-10.6, 7.6, 12.8],
    target: [-10.4, 0.35, 0.4],
  },
  loop: {
    id: "loop",
    label: "Bounded Retry Loop",
    description:
      "Frames Select Strategy, Retrieve, Grade Evidence, and the elevated Rewrite Query retry arc.",
    position: [1.8, 9.8, 14.4],
    target: [1.8, 0.5, -1.0],
  },
  strategy: {
    id: "strategy",
    label: "Fixed Strategy Hub",
    description:
      "Inspects StrategyChoice action selection over the 3 fixed retrieval pads (dense, mmr, hybrid_rrf).",
    position: [-0.8, 6.2, 11.4],
    target: [-0.8, 0.2, 1.4],
  },
  guardrails: {
    id: "guardrails",
    label: "Guardrails & Output",
    description:
      "Focuses on Grade Evidence, Loop & Budget Guard, and final grounded answer generation.",
    position: [9.2, 7.8, 14.4],
    target: [9.0, 0.4, 2.0],
  },
  direct: {
    id: "direct",
    label: "Direct Shortcut",
    description:
      "Shows the optional needs_retrieval=False shortcut from Analyze Query to Direct Answer.",
    position: [-8.4, 6.4, 13.8],
    target: [-8.4, 0.3, 2.8],
  },
};

// ---------------------------------------------------------------------------
// Simulated 2-Iteration Bounded Retry Demo Steps (Never fed into Real mode)
// ---------------------------------------------------------------------------

export interface AgenticDemoStateSnapshot {
  query: string;
  currentQuery: string;
  seenQueries: string[];
  iteration: number;
  selectedStrategy: AgenticFixedActionId | null;
  selectedStrategiesHistory: AgenticFixedActionId[];
  needsRetrieval: boolean | null;
  intent: string | null;
  isSufficient: boolean | null;
  latestScore: number | null;
  missingInfo: string | null;
  stoppedReason: string | null;
  terminationStatus: string | null;
  llmCalls: number;
  maxIterations: number;
  maxLlmCalls: number;
  timeoutS: number;
  recursionLimit: number;
  documentsCount: number;
  memoryType: string;
  toolRegistry: string;
  streamingSupported: boolean;
}

export interface AgenticDemoStep {
  id: string;
  label: string;
  phase: LaneId;
  activeNodeIds: string[];
  activeEdgeIds: string[];
  summary: string;
  traceEvent: TraceEvent;
  stateSnapshot: AgenticDemoStateSnapshot;
}

const DEMO_QUERY =
  "What table and dependency key does PEP 518 define in pyproject.toml?";
const DEMO_REWRITTEN_QUERY =
  "PEP 518 pyproject.toml [build-system] requires build-backend specification";

export function buildAgenticDemoSteps(
  config?: AgenticPlanConfig
): AgenticDemoStep[] {
  const cfg = normalizeAgenticConfig(config);
  const recursionLimit = getAgenticRecursionLimit(cfg.maxIterations);
  const memoryType = "Workflow-local AgentState (ephemeral, no checkpointer)";
  const toolRegistry =
    "None (3 fixed retrieval actions: dense, mmr, hybrid_rrf)";

  const baseSnapshot = {
    query: DEMO_QUERY,
    maxIterations: cfg.maxIterations,
    maxLlmCalls: cfg.maxLlmCalls,
    timeoutS: cfg.timeoutS,
    recursionLimit,
    memoryType,
    toolRegistry,
    streamingSupported: false,
  };

  return [
    {
      id: "demo-1-corpus",
      label: "1. Corpus Setup",
      phase: "indexing",
      activeNodeIds: ["corpus_loader"],
      activeEdgeIds: ["corpus_loader->analyze"],
      summary: `Simulated: prepares ${cfg.corpusMode} corpus and initializes ephemeral workflow-local AgentState.`,
      traceEvent: {
        step: "corpus",
        node: "corpus_loader",
        iteration: 0,
        status: "completed",
        decision: cfg.corpusMode,
        detail: `Loaded ${cfg.corpusMode} chunks (${cfg.embeddingModel}) for lazy Qdrant stores.`,
        latency_ms: 42.5,
        metadata: { corpus_mode: cfg.corpusMode, top_k: cfg.topK },
      },
      stateSnapshot: {
        ...baseSnapshot,
        currentQuery: DEMO_QUERY,
        seenQueries: [],
        iteration: 0,
        selectedStrategy: null,
        selectedStrategiesHistory: [],
        needsRetrieval: null,
        intent: null,
        isSufficient: null,
        latestScore: null,
        missingInfo: null,
        stoppedReason: null,
        terminationStatus: "initialized",
        llmCalls: 0,
        documentsCount: 0,
      },
    },
    {
      id: "demo-2-analyze",
      label: "2. Analyze (RETRIEVE)",
      phase: "query",
      activeNodeIds: ["analyze"],
      activeEdgeIds: ["corpus_loader->analyze", "analyze->select_strategy"],
      summary:
        "Simulated: QueryAnalysis router determines corpus evidence is required (needs_retrieval=True).",
      traceEvent: {
        step: "analyze",
        node: "analyze",
        iteration: 0,
        status: "completed",
        decision: "RETRIEVE",
        detail:
          "Intent=specification_lookup. Question asks about exact PEP 518 pyproject.toml keys.",
        latency_ms: 195.2,
        metadata: { needs_retrieval: true, intent: "specification_lookup" },
      },
      stateSnapshot: {
        ...baseSnapshot,
        currentQuery: DEMO_QUERY,
        seenQueries: [DEMO_QUERY.toLowerCase()],
        iteration: 0,
        selectedStrategy: null,
        selectedStrategiesHistory: [],
        needsRetrieval: true,
        intent: "specification_lookup",
        isSufficient: null,
        latestScore: null,
        missingInfo: null,
        stoppedReason: null,
        terminationStatus: "routing_to_retrieval",
        llmCalls: 1,
        documentsCount: 0,
      },
    },
    {
      id: "demo-3-select-1",
      label: "3. Select Strategy (dense)",
      phase: "query",
      activeNodeIds: ["select_strategy"],
      activeEdgeIds: ["analyze->select_strategy", "select_strategy->retrieve"],
      summary:
        "Simulated (Iter 1): StrategyChoice selects fixed action 'dense' from [dense, mmr, hybrid_rrf].",
      traceEvent: {
        step: "select_strategy",
        node: "select_strategy",
        iteration: 1,
        status: "completed",
        decision: "dense",
        detail:
          "Selected dense semantic retrieval for initial PEP 518 concept lookup.",
        latency_ms: 168.4,
        metadata: { strategy: "dense" },
      },
      stateSnapshot: {
        ...baseSnapshot,
        currentQuery: DEMO_QUERY,
        seenQueries: [DEMO_QUERY.toLowerCase()],
        iteration: 1,
        selectedStrategy: "dense",
        selectedStrategiesHistory: ["dense"],
        needsRetrieval: true,
        intent: "specification_lookup",
        isSufficient: null,
        latestScore: null,
        missingInfo: null,
        stoppedReason: null,
        terminationStatus: "iter_1_strategy_selected",
        llmCalls: 2,
        documentsCount: 0,
      },
    },
    {
      id: "demo-4-retrieve-1",
      label: `4. Retrieve (${cfg.topK} chunks)`,
      phase: "semantic",
      activeNodeIds: ["retrieve"],
      activeEdgeIds: ["select_strategy->retrieve", "retrieve->grade_evidence"],
      summary: `Simulated (Iter 1): retrieves top-${cfg.topK} chunks via dense Qdrant search.`,
      traceEvent: {
        step: "retrieve",
        node: "retrieve",
        iteration: 1,
        status: "completed",
        decision: `${cfg.topK} chunks`,
        detail: `Method=dense for query=${JSON.stringify(DEMO_QUERY)}`,
        latency_ms: 28.6,
        metadata: { selected_strategy: "dense", chunks_count: cfg.topK },
      },
      stateSnapshot: {
        ...baseSnapshot,
        currentQuery: DEMO_QUERY,
        seenQueries: [DEMO_QUERY.toLowerCase()],
        iteration: 1,
        selectedStrategy: "dense",
        selectedStrategiesHistory: ["dense"],
        needsRetrieval: true,
        intent: "specification_lookup",
        isSufficient: null,
        latestScore: null,
        missingInfo: null,
        stoppedReason: null,
        terminationStatus: "iter_1_retrieved",
        llmCalls: 2,
        documentsCount: cfg.topK,
      },
    },
    {
      id: "demo-5-grade-1",
      label: "5. Grade (INSUFFICIENT · 0.45)",
      phase: "query",
      activeNodeIds: ["grade_evidence"],
      activeEdgeIds: [
        "retrieve->grade_evidence",
        "grade_evidence->rewrite_query",
      ],
      summary:
        "Simulated (Iter 1): EvidenceGrade scores 0.45 (INSUFFICIENT); missing exact [build-system] requires key.",
      traceEvent: {
        step: "grade_evidence",
        node: "grade_evidence",
        iteration: 1,
        status: "completed",
        decision: "INSUFFICIENT",
        detail:
          "score=0.45. Passages mention pyproject.toml motivation but omit the exact [build-system] requires key.",
        latency_ms: 214.0,
        metadata: {
          score: 0.45,
          missing_info:
            "Missing [build-system] requires key & PEP 518 pyproject.toml syntax",
        },
      },
      stateSnapshot: {
        ...baseSnapshot,
        currentQuery: DEMO_QUERY,
        seenQueries: [DEMO_QUERY.toLowerCase()],
        iteration: 1,
        selectedStrategy: "dense",
        selectedStrategiesHistory: ["dense"],
        needsRetrieval: true,
        intent: "specification_lookup",
        isSufficient: false,
        latestScore: 0.45,
        missingInfo:
          "Missing [build-system] requires key & PEP 518 pyproject.toml syntax",
        stoppedReason: null,
        terminationStatus: "iter_1_insufficient",
        llmCalls: 3,
        documentsCount: cfg.topK,
      },
    },
    {
      id: "demo-6-rewrite-1",
      label: "6. Rewrite Query (Retried)",
      phase: "optional",
      activeNodeIds: ["rewrite_query"],
      activeEdgeIds: [
        "grade_evidence->rewrite_query",
        "rewrite_query->select_strategy",
      ],
      summary:
        "Simulated (Iter 1 -> 2): QueryRewrite produces unique query targeting [build-system] requires; passes seen_queries dedup.",
      traceEvent: {
        step: "rewrite_query",
        node: "rewrite_query",
        iteration: 1,
        status: "retried",
        decision: DEMO_REWRITTEN_QUERY,
        detail:
          "Added exact TOML table and key tokens ([build-system], requires) missing from iteration 1.",
        latency_ms: 184.7,
        metadata: {},
      },
      stateSnapshot: {
        ...baseSnapshot,
        currentQuery: DEMO_REWRITTEN_QUERY,
        seenQueries: [
          DEMO_QUERY.toLowerCase(),
          DEMO_REWRITTEN_QUERY.toLowerCase(),
        ],
        iteration: 1,
        selectedStrategy: "dense",
        selectedStrategiesHistory: ["dense"],
        needsRetrieval: true,
        intent: "specification_lookup",
        isSufficient: false,
        latestScore: 0.45,
        missingInfo:
          "Missing [build-system] requires key & PEP 518 pyproject.toml syntax",
        stoppedReason: null,
        terminationStatus: "iter_1_rewritten",
        llmCalls: 4,
        documentsCount: cfg.topK,
      },
    },
    {
      id: "demo-7-select-retrieve-2",
      label: "7. Select + Retrieve (hybrid_rrf)",
      phase: "semantic",
      activeNodeIds: ["select_strategy", "retrieve"],
      activeEdgeIds: [
        "rewrite_query->select_strategy",
        "select_strategy->retrieve",
        "retrieve->grade_evidence",
      ],
      summary: `Simulated (Iter 2): switches to 'hybrid_rrf' for exact TOML token recall and retrieves top-${cfg.topK} chunks.`,
      traceEvent: {
        step: "retrieve",
        node: "retrieve",
        iteration: 2,
        status: "completed",
        decision: `${cfg.topK} chunks`,
        detail: `Method=hybrid (selected_strategy=hybrid_rrf) for query=${JSON.stringify(DEMO_REWRITTEN_QUERY)}`,
        latency_ms: 34.1,
        metadata: {
          selected_strategy: "hybrid_rrf",
          chunks_count: cfg.topK,
        },
      },
      stateSnapshot: {
        ...baseSnapshot,
        currentQuery: DEMO_REWRITTEN_QUERY,
        seenQueries: [
          DEMO_QUERY.toLowerCase(),
          DEMO_REWRITTEN_QUERY.toLowerCase(),
        ],
        iteration: 2,
        selectedStrategy: "hybrid_rrf",
        selectedStrategiesHistory: ["dense", "hybrid_rrf"],
        needsRetrieval: true,
        intent: "specification_lookup",
        isSufficient: false,
        latestScore: 0.45,
        missingInfo:
          "Missing [build-system] requires key & PEP 518 pyproject.toml syntax",
        stoppedReason: null,
        terminationStatus: "iter_2_retrieved_hybrid",
        llmCalls: 5,
        documentsCount: cfg.topK,
      },
    },
    {
      id: "demo-8-grade-2",
      label: "8. Grade (SUFFICIENT · 0.92)",
      phase: "query",
      activeNodeIds: ["grade_evidence"],
      activeEdgeIds: ["retrieve->grade_evidence", "grade_evidence->generate"],
      summary:
        "Simulated (Iter 2): EvidenceGrade scores 0.92 (SUFFICIENT); routes directly to Generate Answer.",
      traceEvent: {
        step: "grade_evidence",
        node: "grade_evidence",
        iteration: 2,
        status: "completed",
        decision: "SUFFICIENT",
        detail:
          "score=0.92. Retrieved PEP 518 passage explicitly specifies [build-system] and the requires dependency key.",
        latency_ms: 201.3,
        metadata: { score: 0.92, missing_info: "" },
      },
      stateSnapshot: {
        ...baseSnapshot,
        currentQuery: DEMO_REWRITTEN_QUERY,
        seenQueries: [
          DEMO_QUERY.toLowerCase(),
          DEMO_REWRITTEN_QUERY.toLowerCase(),
        ],
        iteration: 2,
        selectedStrategy: "hybrid_rrf",
        selectedStrategiesHistory: ["dense", "hybrid_rrf"],
        needsRetrieval: true,
        intent: "specification_lookup",
        isSufficient: true,
        latestScore: 0.92,
        missingInfo: "",
        stoppedReason: null,
        terminationStatus: "iter_2_sufficient",
        llmCalls: 6,
        documentsCount: cfg.topK,
      },
    },
    {
      id: "demo-9-generate",
      label: "9. Generate Answer",
      phase: "shared",
      activeNodeIds: ["generate"],
      activeEdgeIds: ["grade_evidence->generate"],
      summary:
        "Simulated: synthesizes grounded final answer after bounded 2-iteration retry succeeds.",
      traceEvent: {
        step: "generate",
        node: "generate",
        iteration: 2,
        status: "completed",
        decision: "ANSWER",
        detail: `Generated final grounded answer from ${cfg.topK} passages.`,
        latency_ms: 245.8,
        metadata: {},
      },
      stateSnapshot: {
        ...baseSnapshot,
        currentQuery: DEMO_REWRITTEN_QUERY,
        seenQueries: [
          DEMO_QUERY.toLowerCase(),
          DEMO_REWRITTEN_QUERY.toLowerCase(),
        ],
        iteration: 2,
        selectedStrategy: "hybrid_rrf",
        selectedStrategiesHistory: ["dense", "hybrid_rrf"],
        needsRetrieval: true,
        intent: "specification_lookup",
        isSufficient: true,
        latestScore: 0.92,
        missingInfo: "",
        stoppedReason: null,
        terminationStatus: "completed_sufficient",
        llmCalls: 7,
        documentsCount: cfg.topK,
      },
    },
  ];
}

export const AGENTIC_RAG_DEMO_STEPS: AgenticDemoStep[] =
  buildAgenticDemoSteps();

// ---------------------------------------------------------------------------
// Honest Real-Trace StateGraph Reconstruction (Never fabricates missing fields)
// ---------------------------------------------------------------------------

export interface AgenticReconstructedState {
  query: string;
  currentQuery: string | null;
  seenQueries: string[];
  iteration: number | null;
  selectedStrategy: string | null;
  selectedStrategiesHistory: string[];
  needsRetrieval: boolean | null;
  intent: string | null;
  isSufficient: boolean | null;
  latestScore: number | null;
  missingInfo: string | null;
  stoppedReason: string | null;
  terminationStatus: string | null;
  llmCalls: number | null;
  maxIterations: number;
  maxLlmCalls: number;
  timeoutS: number;
  recursionLimit: number;
  memoryType: "Workflow-local AgentState (ephemeral, no checkpointer)";
  toolRegistry: "None (3 fixed retrieval actions: dense, mmr, hybrid_rrf)";
  streamingSupported: false;
}

function parseIntentFromAnalyzeDetail(detail: string): string | null {
  const match = /Intent=([^.\s]+)/i.exec(detail);
  return match?.[1]?.trim() || null;
}

function parseScoreFromGradeEvent(ev: TraceEvent): number | null {
  const metaScore = ev.metadata?.score;
  if (typeof metaScore === "number" && Number.isFinite(metaScore)) {
    return metaScore;
  }
  const match = /score=([0-9]+(?:\.[0-9]+)?)/i.exec(ev.detail || "");
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

function isFixedStrategyAction(value: string | null | undefined): boolean {
  return value === "dense" || value === "mmr" || value === "hybrid_rrf";
}

/**
 * Reconstructs strictly observable `AgentState` fields from backend `TraceEvent[]`
 * and `PlaygroundResponse` fields. Missing or unemitted fields remain `null`.
 */
export function reconstructAgenticStateFromTrace(
  query: string,
  trace: TraceEvent[] | null | undefined,
  effectiveQueries: string[] | null | undefined,
  error: string | null | undefined,
  responseMetrics: Pick<ExecutionMetricsSnapshot, "llmCalls"> | null | undefined,
  config?: AgenticPlanConfig,
  activeStepIndex?: number
): AgenticReconstructedState {
  const norm = normalizeAgenticConfig(config);
  const recursionLimit = getAgenticRecursionLimit(norm.maxIterations);
  const allEvents = Array.isArray(trace) ? trace : [];
  const hasBoundedIndex =
    typeof activeStepIndex === "number" &&
    Number.isFinite(activeStepIndex) &&
    activeStepIndex >= 0;
  const sliceEnd = hasBoundedIndex
    ? Math.min(allEvents.length, Math.floor(activeStepIndex) + 1)
    : allEvents.length;
  const events = allEvents.slice(0, sliceEnd);
  const isFullTrace = sliceEnd >= allEvents.length;

  let currentQuery: string | null = null;
  const seenQueries: string[] = [];
  let iteration: number | null = null;
  let selectedStrategy: string | null = null;
  const selectedStrategiesHistory: string[] = [];
  let needsRetrieval: boolean | null = null;
  let intent: string | null = null;
  let isSufficient: boolean | null = null;
  let latestScore: number | null = null;
  let missingInfo: string | null = null;
  let stoppedReason: string | null = null;
  let terminationStatus: string | null = null;

  const pushSeen = (q: string) => {
    const normalized = q.trim().toLowerCase();
    if (normalized && !seenQueries.includes(normalized)) {
      seenQueries.push(normalized);
    }
  };

  for (const ev of events) {
    if (typeof ev.iteration === "number" && Number.isFinite(ev.iteration)) {
      iteration = iteration === null ? ev.iteration : Math.max(iteration, ev.iteration);
    }

    switch (ev.step) {
      case "analyze": {
        if (query) {
          currentQuery = query;
          pushSeen(query);
        }
        if (ev.decision === "RETRIEVE") {
          needsRetrieval = true;
        } else if (ev.decision === "DIRECT") {
          needsRetrieval = false;
        }
        intent = parseIntentFromAnalyzeDetail(ev.detail || "") ?? intent;
        break;
      }
      case "direct_answer": {
        needsRetrieval = false;
        stoppedReason = "direct_no_retrieval";
        terminationStatus = "direct_answer";
        break;
      }
      case "select_strategy": {
        if (isFixedStrategyAction(ev.decision)) {
          selectedStrategy = ev.decision;
          selectedStrategiesHistory.push(ev.decision as string);
        }
        break;
      }
      case "retrieve": {
        const metaStrategy =
          typeof ev.metadata?.selected_strategy === "string"
            ? ev.metadata.selected_strategy
            : null;
        if (isFixedStrategyAction(metaStrategy) && selectedStrategy === null) {
          selectedStrategy = metaStrategy;
          selectedStrategiesHistory.push(metaStrategy as string);
        }
        break;
      }
      case "grade_evidence": {
        if (ev.decision === "TIMEOUT_STOP") {
          isSufficient = true;
          missingInfo = "";
          stoppedReason = "timeout";
          terminationStatus = "timeout_stop";
        } else if (
          ev.decision === "SUFFICIENT" ||
          ev.decision === "INSUFFICIENT"
        ) {
          isSufficient = ev.decision === "SUFFICIENT";
          latestScore = parseScoreFromGradeEvent(ev);
          if (typeof ev.metadata?.missing_info === "string") {
            missingInfo = ev.metadata.missing_info;
          }
        }
        break;
      }
      case "rewrite_query": {
        if (ev.status === "retried" && ev.decision?.trim()) {
          currentQuery = ev.decision.trim();
          pushSeen(currentQuery);
        } else if (ev.decision === "CALL_BUDGET") {
          isSufficient = true;
          stoppedReason = "call_budget";
          terminationStatus = "call_budget_stop";
        } else if (ev.decision === "LOOP_DETECTED") {
          isSufficient = true;
          stoppedReason = "duplicate_rewrite";
          terminationStatus = "duplicate_rewrite_stop";
        } else if (ev.decision === "STOP" || ev.status === "error") {
          isSufficient = true;
          stoppedReason = "rewrite_failed";
          terminationStatus = "rewrite_error_stop";
        }
        break;
      }
      case "loop_guard": {
        if (ev.decision === "MAX_ITERATIONS") {
          stoppedReason = "max_iterations";
          terminationStatus = "max_iterations_guard";
        } else if (ev.decision === "CALL_BUDGET") {
          stoppedReason = "call_budget";
          terminationStatus = "call_budget_guard";
        }
        break;
      }
      case "budget_guard": {
        stoppedReason = "budget_guard";
        terminationStatus = "budget_guard_error";
        break;
      }
      case "generate": {
        if (!terminationStatus) {
          terminationStatus = stoppedReason
            ? `completed_${stoppedReason}`
            : "completed_answer";
        }
        break;
      }
      case "error": {
        terminationStatus = "error";
        break;
      }
      default:
        break;
    }
  }

  if (
    isFullTrace &&
    currentQuery === null &&
    Array.isArray(effectiveQueries) &&
    effectiveQueries.length > 0
  ) {
    currentQuery = effectiveQueries[effectiveQueries.length - 1] ?? null;
  }

  if (isFullTrace && error && !terminationStatus) {
    terminationStatus = "error";
  }

  const llmCalls =
    isFullTrace &&
    typeof responseMetrics?.llmCalls === "number" &&
    Number.isFinite(responseMetrics.llmCalls)
      ? responseMetrics.llmCalls
      : null;

  return {
    query,
    currentQuery,
    seenQueries,
    iteration,
    selectedStrategy,
    selectedStrategiesHistory,
    needsRetrieval,
    intent,
    isSufficient,
    latestScore,
    missingInfo,
    stoppedReason,
    terminationStatus,
    llmCalls,
    maxIterations: norm.maxIterations,
    maxLlmCalls: norm.maxLlmCalls,
    timeoutS: norm.timeoutS,
    recursionLimit,
    memoryType: "Workflow-local AgentState (ephemeral, no checkpointer)",
    toolRegistry: "None (3 fixed retrieval actions: dense, mmr, hybrid_rrf)",
    streamingSupported: false,
  };
}
