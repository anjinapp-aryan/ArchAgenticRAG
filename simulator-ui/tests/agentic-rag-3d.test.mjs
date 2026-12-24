import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

// Allow Node 24 native TS stripping to resolve extensionless relative imports used by Next.js bundler.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !path.extname(specifier) &&
      context.parentURL?.endsWith(".ts")
    ) {
      const candidate = path.resolve(
        path.dirname(fileURLToPath(context.parentURL)),
        `${specifier}.ts`
      );
      if (fs.existsSync(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  AGENTIC_2D_TO_3D_EDGE_MAP,
  AGENTIC_2D_TO_3D_NODE_MAP,
  AGENTIC_3D_TO_2D_EDGE_MAP,
  AGENTIC_3D_TO_2D_NODE_MAP,
  AGENTIC_FIXED_ACTIONS,
  AGENTIC_RAG_3D_EDGES,
  AGENTIC_RAG_3D_NODES,
  AGENTIC_RAG_CAMERA_PRESETS,
  AGENTIC_RAG_DEMO_STEPS,
  ARCHITECTURE_LAYOUTS_2D,
  buildAgenticDemoSteps,
  buildAgenticRag3dEdges,
  buildAgenticRag3dNodes,
  buildVisualizationPlan,
  DEFAULT_AGENTIC_PLAN_CONFIG,
  deriveNodeStatuses,
  getAgenticRecursionLimit,
  normalizeAgenticConfig,
  reconstructAgenticStateFromTrace,
  resolveSelectedEdgeId,
  resolveSelectedNodeId,
  toMetricsSnapshot,
} = await import("../src/app/playground/visualization/plans.ts");

const { useVisualizationStore } = await import(
  "../src/app/stores/playground/visualization-store.ts"
);

const AGENTIC_METRIC_KEYS = [
  "agenticIterations",
  "agenticRetrievalAttempts",
  "agenticRewriteCount",
  "agenticGuardrailStops",
  "agenticErrorCount",
  "agenticExecutedNodesCount",
  "agenticDecisionLatencyMs",
  "agenticSelectedStrategy",
  "agenticLatestGradeScore",
  "agenticTerminationReason",
  "agenticDirectAnswer",
  "agenticToolCallCount",
];

function makeAgenticResponse(overrides = {}) {
  return {
    strategy: "agentic",
    strategy_name: "Agentic RAG",
    query: "What table and dependency key does PEP 518 define in pyproject.toml?",
    answer: "PEP 518 defines [build-system] and requires in pyproject.toml.",
    retrieval_latency_ms: 62.7,
    total_latency_ms: 1150.4,
    context_chars: 1420,
    context_tokens_approx: 355,
    retrieved_chunks: [
      { chunk_id: "pep-0518#001" },
      { chunk_id: "pep-0518#002" },
    ],
    citations: [
      { index: 1, doc_id: "pep-0518", section: "Specification", excerpt: "..." },
    ],
    effective_queries: [
      "What table and dependency key does PEP 518 define in pyproject.toml?",
      "PEP 518 pyproject.toml [build-system] requires",
    ],
    trace: [
      {
        step: "corpus",
        node: "corpus_loader",
        iteration: 0,
        status: "completed",
        decision: "demo_peps",
        detail: "Loaded demo_peps chunks",
        latency_ms: 21.3,
        metadata: {},
      },
      {
        step: "analyze",
        node: "analyze",
        iteration: 0,
        status: "completed",
        decision: "RETRIEVE",
        detail: "Intent=specification_lookup. Needs corpus evidence.",
        latency_ms: 145.0,
        metadata: { needs_retrieval: true },
      },
      {
        step: "select_strategy",
        node: "select_strategy",
        iteration: 1,
        status: "completed",
        decision: "dense",
        detail: "Selected dense for iter 1",
        latency_ms: 120.5,
        metadata: {},
      },
      {
        step: "retrieve",
        node: "retrieve",
        iteration: 1,
        status: "completed",
        decision: "4 chunks",
        detail: "Method=dense",
        latency_ms: 28.4,
        metadata: { selected_strategy: "dense", chunks_count: 4 },
      },
      {
        step: "grade_evidence",
        node: "grade_evidence",
        iteration: 1,
        status: "completed",
        decision: "INSUFFICIENT",
        detail: "score=0.42. Missing exact TOML key.",
        latency_ms: 155.0,
        metadata: { score: 0.42, missing_info: "Exact [build-system] requires key" },
      },
      {
        step: "rewrite_query",
        node: "rewrite_query",
        iteration: 1,
        status: "retried",
        decision: "PEP 518 pyproject.toml [build-system] requires",
        detail: "Added exact TOML table and key tokens",
        latency_ms: 132.0,
        metadata: {},
      },
      {
        step: "select_strategy",
        node: "select_strategy",
        iteration: 2,
        status: "completed",
        decision: "hybrid_rrf",
        detail: "Switched to hybrid_rrf for exact key match",
        latency_ms: 118.0,
        metadata: {},
      },
      {
        step: "retrieve",
        node: "retrieve",
        iteration: 2,
        status: "completed",
        decision: "4 chunks",
        detail: "Method=hybrid",
        latency_ms: 34.3,
        metadata: { selected_strategy: "hybrid_rrf", chunks_count: 4 },
      },
      {
        step: "grade_evidence",
        node: "grade_evidence",
        iteration: 2,
        status: "completed",
        decision: "SUFFICIENT",
        detail: "score=0.91. Contains [build-system] and requires.",
        latency_ms: 148.5,
        metadata: { score: 0.91, missing_info: "" },
      },
      {
        step: "generate",
        node: "generate",
        iteration: 2,
        status: "completed",
        decision: "ANSWER",
        detail: "Generated final answer",
        latency_ms: 247.4,
        metadata: {},
      },
    ],
    before_after: null,
    graph: null,
    provider_used: "groq",
    model_used: "llama-3.3-70b-versatile",
    retriever_mode: "agentic",
    usage: {
      llm_calls: 7,
      input_tokens: 1840,
      output_tokens: 210,
      total_tokens: 2050,
      estimated_cost_usd: null,
    },
    metrics: {
      available: true,
      recall_at_k: 1.0,
      mrr: 1.0,
      ndcg_at_k: 1.0,
      k: 4,
    },
    ...overrides,
  };
}

function resetStore() {
  useVisualizationStore.setState({
    rendererMode: "2d",
    executionSource: "static",
    demoStepIndex: -1,
    architectureId: "naive",
    executionId: null,
    isRunning: false,
    events: [],
    selected: null,
    hoveredNodeId: null,
    playback: { status: "idle", stepIndex: -1, totalSteps: 0, speed: 1 },
    metrics: null,
    graphPayload: null,
    graphSelection: null,
    graphFilters: { search: "", entityType: "ALL", traversedOnly: false },
    webglError: null,
    cameraStates: {},
  });
}

test("1. Agentic RAG 3D topology: 9 nodes, 11 directional edges matching LangGraph IDs, guardrails/abort edges, zero orphans", () => {
  const nodes = buildAgenticRag3dNodes();
  const edges = buildAgenticRag3dEdges();

  assert.equal(nodes.length, 9);
  assert.equal(edges.length, 11);
  assert.equal(AGENTIC_RAG_3D_NODES.length, 9);
  assert.equal(AGENTIC_RAG_3D_EDGES.length, 11);

  const expectedNodeIds = [
    "corpus_loader",
    "analyze",
    "direct_answer",
    "select_strategy",
    "retrieve",
    "grade_evidence",
    "rewrite_query",
    "loop_guard",
    "generate",
  ];
  assert.deepEqual(
    nodes.map((n) => n.id),
    expectedNodeIds
  );

  const expectedEdgeIds = [
    "corpus_loader->analyze",
    "analyze->direct_answer",
    "analyze->select_strategy",
    "select_strategy->retrieve",
    "retrieve->grade_evidence",
    "grade_evidence->generate",
    "grade_evidence->rewrite_query",
    "grade_evidence->loop_guard",
    "loop_guard->generate",
    "rewrite_query->select_strategy",
    "rewrite_query->generate",
  ];
  assert.deepEqual(
    edges.map((e) => e.id),
    expectedEdgeIds
  );

  const nodeIds = new Set(nodes.map((n) => n.id));
  const degreeById = new Map(nodes.map((n) => [n.id, 0]));
  for (const node of nodes) {
    assert.equal(node.metadata?.isAgenticStage, true);
    assert.equal(node.position3d.length, 3);
    assert.ok(
      node.position3d.every((v) => Number.isFinite(v)),
      `Non-finite 3D position on ${node.id}`
    );
  }

  for (const edge of edges) {
    assert.equal(edge.directional, true, `Edge ${edge.id} must be directional`);
    assert.ok(nodeIds.has(edge.source), `Missing edge source ${edge.source}`);
    assert.ok(nodeIds.has(edge.target), `Missing edge target ${edge.target}`);
    degreeById.set(edge.source, (degreeById.get(edge.source) ?? 0) + 1);
    degreeById.set(edge.target, (degreeById.get(edge.target) ?? 0) + 1);
  }
  for (const [id, degree] of degreeById.entries()) {
    assert.ok(degree >= 1, `Orphan node detected: ${id}`);
  }

  // Verify abort & guardrail edges explicitly
  const edgeById = Object.fromEntries(edges.map((e) => [e.id, e]));
  assert.equal(edgeById["rewrite_query->generate"].semanticRole, "guardrail-stop");
  assert.equal(edgeById["grade_evidence->loop_guard"].semanticRole, "guardrail-stop");
  assert.equal(edgeById["loop_guard->generate"].semanticRole, "guardrail-stop");

  // Verify fixed retrieval actions only (no @tool registry)
  assert.deepEqual(
    AGENTIC_FIXED_ACTIONS.map((a) => a.id),
    ["dense", "mmr", "hybrid_rrf"]
  );

  // Verify buildVisualizationPlan integration
  const plan = buildVisualizationPlan("agentic", { rendererMode: "3d" });
  assert.equal(plan.architectureId, "agentic");
  assert.equal(plan.source, "agentic-3d");
  assert.equal(plan.metadata.isSample3dTopology, false);
  assert.equal(plan.executionSource, "static");
  assert.equal(plan.nodes.length, 9);
  assert.equal(plan.edges.length, 11);
});

test("2. Agentic RAG config-reactive behavior: clamping, getAgenticRecursionLimit, node configSummary, and plan metadata", () => {
  // Lower bounds clamping
  const lowClamped = normalizeAgenticConfig({
    maxIterations: 0,
    maxLlmCalls: 1,
    timeoutS: 0,
    topK: 0,
    chunkMaxTokens: 16,
    corpusMode: "  ",
    model: " ",
    provider: "",
  });
  assert.equal(lowClamped.maxIterations, 1);
  assert.equal(lowClamped.maxLlmCalls, 4);
  assert.equal(lowClamped.timeoutS, 2);
  assert.equal(lowClamped.topK, 1);
  assert.equal(lowClamped.chunkMaxTokens, 64);
  assert.equal(lowClamped.corpusMode, DEFAULT_AGENTIC_PLAN_CONFIG.corpusMode);
  assert.equal(lowClamped.model, DEFAULT_AGENTIC_PLAN_CONFIG.model);
  assert.equal(lowClamped.provider, DEFAULT_AGENTIC_PLAN_CONFIG.provider);

  // Upper bounds clamping
  const highClamped = normalizeAgenticConfig({
    maxIterations: 99,
    maxLlmCalls: 50,
    timeoutS: 999,
  });
  assert.equal(highClamped.maxIterations, 4);
  assert.equal(highClamped.maxLlmCalls, 16);
  assert.equal(highClamped.timeoutS, 180);

  // getAgenticRecursionLimit formula: clamped(1..4) * 6 + 6
  assert.equal(getAgenticRecursionLimit(0), 12);
  assert.equal(getAgenticRecursionLimit(1), 12);
  assert.equal(getAgenticRecursionLimit(2), 18);
  assert.equal(getAgenticRecursionLimit(3), 24);
  assert.equal(getAgenticRecursionLimit(4), 30);
  assert.equal(getAgenticRecursionLimit(10), 30);

  // Config flows into nodes, edges, and visualization plan metadata
  const customCfg = {
    maxIterations: 3,
    maxLlmCalls: 12,
    timeoutS: 90,
    topK: 6,
    corpusMode: "all_peps",
    embeddingModel: "sentence-transformers/all-MiniLM-L6-v2",
    chunkMaxTokens: 512,
    model: "gpt-4o-mini",
    provider: "openai",
  };
  const plan = buildVisualizationPlan("agentic", {
    rendererMode: "3d",
    agenticConfig: customCfg,
  });
  assert.deepEqual(plan.agenticConfig, customCfg);
  assert.match(plan.metadata.sampleNote ?? "", /AgentState/);
  assert.match(plan.metadata.sampleNote ?? "", /no @tool registry/);

  const nodesById = Object.fromEntries(plan.nodes.map((n) => [n.id, n]));
  const edgesById = Object.fromEntries(plan.edges.map((e) => [e.id, e]));

  assert.equal(nodesById.corpus_loader.sublabel, "all_peps · top_k=6");
  assert.equal(nodesById.corpus_loader.configSummary["Corpus Mode"], "all_peps");
  assert.equal(
    nodesById.corpus_loader.configSummary.Embedding,
    "sentence-transformers/all-MiniLM-L6-v2"
  );
  assert.equal(nodesById.corpus_loader.configSummary["Chunk Max Tokens"], "512");

  assert.equal(nodesById.analyze.configSummary["Max Iterations"], "3");
  assert.equal(nodesById.analyze.configSummary["Call Budget"], "12 LLM calls");
  assert.equal(
    nodesById.analyze.configSummary["Recursion Limit"],
    "24 (max_iter * 6 + 6)"
  );

  assert.equal(nodesById.retrieve.sublabel, "Top-6 · Qdrant");
  assert.equal(nodesById.retrieve.configSummary["Top K"], "6");
  assert.equal(nodesById.retrieve.configSummary["Candidate K"], "12");

  assert.equal(nodesById.grade_evidence.configSummary.Timeout, "90s");
  assert.equal(nodesById.grade_evidence.configSummary["Recursion Limit"], "24");

  assert.equal(nodesById.loop_guard.sublabel, "max 3 iter · 12 calls");
  assert.equal(nodesById.loop_guard.configSummary["Max Iterations"], "3");
  assert.equal(
    nodesById.loop_guard.configSummary["Call Budget"],
    "12 LLM calls (needs >=4 for retry)"
  );
  assert.equal(nodesById.loop_guard.configSummary["Timeout Guard"], "90s");
  assert.equal(nodesById.loop_guard.configSummary["Recursion Limit"], "24");

  assert.equal(nodesById.generate.sublabel, "gpt-4o-mini");
  assert.equal(nodesById.generate.configSummary.Provider, "openai");
  assert.equal(nodesById.generate.configSummary.Model, "gpt-4o-mini");
  assert.equal(nodesById.generate.configSummary["Recursion Limit"], "24");

  assert.equal(edgesById["corpus_loader->analyze"].packetLabel, "all_peps");
  assert.equal(edgesById["retrieve->grade_evidence"].packetLabel, "6 docs");
  assert.match(
    String(edgesById["grade_evidence->rewrite_query"].metadata?.conditionExpr),
    /iteration < 3 and calls \+ 4 <= 12/
  );
  assert.match(
    String(edgesById["grade_evidence->loop_guard"].metadata?.conditionExpr),
    /iteration >= 3 or calls \+ 4 > 12/
  );
});

test("3. Zero-drop bidirectional 2D <-> 3D mappings resolve all 7 2D nodes/7 2D edges and 9 3D nodes/11 3D edges", () => {
  const plan2d = buildVisualizationPlan("agentic", { rendererMode: "2d" });
  const plan3d = buildVisualizationPlan("agentic", { rendererMode: "3d" });

  assert.equal(ARCHITECTURE_LAYOUTS_2D.agentic.nodes.length, 7);
  assert.equal(ARCHITECTURE_LAYOUTS_2D.agentic.edges.length, 7);
  assert.equal(plan2d.nodes.length, 7);
  assert.equal(plan2d.edges.length, 7);
  assert.equal(plan3d.nodes.length, 9);
  assert.equal(plan3d.edges.length, 11);

  assert.equal(Object.keys(AGENTIC_2D_TO_3D_NODE_MAP).length, 7);
  assert.equal(Object.keys(AGENTIC_3D_TO_2D_NODE_MAP).length, 9);
  assert.equal(Object.keys(AGENTIC_2D_TO_3D_EDGE_MAP).length, 7);
  assert.equal(Object.keys(AGENTIC_3D_TO_2D_EDGE_MAP).length, 11);

  for (const n2d of plan2d.nodes) {
    const mapped3d = resolveSelectedNodeId(plan3d, n2d.id);
    assert.ok(mapped3d, `2D node ${n2d.id} failed to resolve into 3D`);
    assert.equal(mapped3d, AGENTIC_2D_TO_3D_NODE_MAP[n2d.id]);
    assert.ok(plan3d.nodes.some((n) => n.id === mapped3d));
  }

  for (const n3d of plan3d.nodes) {
    const mapped2d = resolveSelectedNodeId(plan2d, n3d.id);
    assert.ok(mapped2d, `3D node ${n3d.id} failed to resolve into 2D`);
    assert.equal(mapped2d, AGENTIC_3D_TO_2D_NODE_MAP[n3d.id]);
    assert.ok(plan2d.nodes.some((n) => n.id === mapped2d));
  }

  for (const e2d of plan2d.edges) {
    const mapped3d = resolveSelectedEdgeId(plan3d, e2d.id);
    assert.ok(mapped3d, `2D edge ${e2d.id} failed to resolve into 3D`);
    assert.equal(mapped3d, AGENTIC_2D_TO_3D_EDGE_MAP[e2d.id]);
    assert.ok(plan3d.edges.some((e) => e.id === mapped3d));
  }

  for (const e3d of plan3d.edges) {
    const mapped2d = resolveSelectedEdgeId(plan2d, e3d.id);
    assert.ok(mapped2d, `3D edge ${e3d.id} failed to resolve into 2D`);
    assert.equal(mapped2d, AGENTIC_3D_TO_2D_EDGE_MAP[e3d.id]);
    assert.ok(plan2d.edges.some((e) => e.id === mapped2d));
  }

  // Round-trip key conditional node grade <-> grade_evidence
  assert.equal(resolveSelectedNodeId(plan3d, "grade"), "grade_evidence");
  assert.equal(resolveSelectedNodeId(plan2d, "grade_evidence"), "grade");

  // Unknown IDs return null safely
  assert.equal(resolveSelectedNodeId(plan3d, "nonexistent_node"), null);
  assert.equal(resolveSelectedNodeId(plan2d, null), null);
  assert.equal(resolveSelectedEdgeId(plan3d, "unknown->edge"), null);
  assert.equal(resolveSelectedEdgeId(plan2d, null), null);
});

test("4. Camera presets (6 valid presets, finite vectors) and buildAgenticDemoSteps (valid IDs, TraceEvent, stateSnapshot, retry loop)", () => {
  const expectedPresets = [
    "full",
    "orchestrator",
    "loop",
    "strategy",
    "guardrails",
    "direct",
  ];
  assert.deepEqual(
    Object.keys(AGENTIC_RAG_CAMERA_PRESETS).sort(),
    expectedPresets.sort()
  );

  for (const key of expectedPresets) {
    const preset = AGENTIC_RAG_CAMERA_PRESETS[key];
    assert.equal(preset.id, key);
    assert.ok(typeof preset.label === "string" && preset.label.length > 0);
    assert.ok(
      typeof preset.description === "string" && preset.description.length > 0
    );
    assert.equal(preset.position.length, 3);
    assert.equal(preset.target.length, 3);
    assert.ok(preset.position.every((v) => Number.isFinite(v)));
    assert.ok(preset.target.every((v) => Number.isFinite(v)));
  }

  const plan = buildVisualizationPlan("agentic", {
    rendererMode: "3d",
    agenticConfig: { maxIterations: 3, maxLlmCalls: 10, timeoutS: 45, topK: 5 },
  });
  const nodeIds = new Set(plan.nodes.map((n) => n.id));
  const edgeIds = new Set(plan.edges.map((e) => e.id));

  const steps = buildAgenticDemoSteps({
    maxIterations: 3,
    maxLlmCalls: 10,
    timeoutS: 45,
    topK: 5,
  });
  assert.equal(AGENTIC_RAG_DEMO_STEPS.length, 9);
  assert.equal(steps.length, 9);

  for (const step of steps) {
    assert.ok(step.id.length > 0);
    assert.ok(step.label.length > 0);
    assert.ok(step.activeNodeIds.length > 0);
    assert.ok(step.activeEdgeIds.length > 0);
    for (const id of step.activeNodeIds) {
      assert.ok(nodeIds.has(id), `Unknown demo activeNodeId: ${id}`);
    }
    for (const id of step.activeEdgeIds) {
      assert.ok(edgeIds.has(id), `Unknown demo activeEdgeId: ${id}`);
    }

    // Valid TraceEvent contract
    const ev = step.traceEvent;
    assert.ok(typeof ev.step === "string" && ev.step.length > 0);
    assert.ok(typeof ev.node === "string" && nodeIds.has(ev.node));
    assert.ok(typeof ev.iteration === "number" && Number.isFinite(ev.iteration));
    assert.ok(
      ["completed", "retried", "skipped", "fallback", "error"].includes(ev.status)
    );
    assert.ok(typeof ev.latency_ms === "number" && ev.latency_ms >= 0);

    // Valid stateSnapshot contract
    const snap = step.stateSnapshot;
    assert.equal(snap.maxIterations, 3);
    assert.equal(snap.maxLlmCalls, 10);
    assert.equal(snap.timeoutS, 45);
    assert.equal(snap.recursionLimit, 24);
    assert.equal(snap.streamingSupported, false);
    assert.match(snap.memoryType, /no checkpointer/i);
    assert.match(snap.toolRegistry, /3 fixed retrieval actions/i);
  }

  // Explicitly verify retry loop path and final generation
  const grade1 = steps.find((s) => s.id === "demo-5-grade-1");
  const rewrite1 = steps.find((s) => s.id === "demo-6-rewrite-1");
  const select2 = steps.find((s) => s.id === "demo-7-select-retrieve-2");
  const gen = steps.find((s) => s.id === "demo-9-generate");

  assert.ok(grade1.activeEdgeIds.includes("grade_evidence->rewrite_query"));
  assert.equal(grade1.stateSnapshot.isSufficient, false);
  assert.equal(grade1.stateSnapshot.latestScore, 0.45);

  assert.equal(rewrite1.traceEvent.status, "retried");
  assert.ok(rewrite1.activeEdgeIds.includes("rewrite_query->select_strategy"));
  assert.equal(rewrite1.stateSnapshot.seenQueries.length, 2);

  assert.ok(select2.activeNodeIds.includes("select_strategy"));
  assert.ok(select2.activeNodeIds.includes("retrieve"));
  assert.equal(select2.stateSnapshot.selectedStrategy, "hybrid_rrf");
  assert.deepEqual(select2.stateSnapshot.selectedStrategiesHistory, [
    "dense",
    "hybrid_rrf",
  ]);

  assert.ok(gen.activeNodeIds.includes("generate"));
  assert.ok(gen.activeEdgeIds.includes("grade_evidence->generate"));
  assert.equal(gen.stateSnapshot.isSufficient, true);
  assert.equal(gen.stateSnapshot.latestScore, 0.92);
  assert.equal(gen.stateSnapshot.terminationStatus, "completed_sufficient");
});

test("5. Execution-source integrity (static vs demo vs real) and reconstructAgenticStateFromTrace without fabrication", () => {
  const realTrace = makeAgenticResponse().trace;

  // Static & Demo must never show real trace statuses even if trace is passed
  for (const executionSource of ["static", "demo"]) {
    const plan = buildVisualizationPlan("agentic", {
      rendererMode: "3d",
      executionSource,
      trace: realTrace,
    });
    assert.ok(
      plan.nodes.every((n) => n.status === undefined),
      `${executionSource} mode leaked node status`
    );
  }

  // Real mode derives node statuses strictly from trace
  const realPlan = buildVisualizationPlan("agentic", {
    rendererMode: "3d",
    executionSource: "real",
    trace: realTrace,
  });
  const byId = Object.fromEntries(realPlan.nodes.map((n) => [n.id, n]));
  assert.equal(byId.corpus_loader.status, "completed");
  assert.equal(byId.analyze.status, "completed");
  assert.equal(byId.direct_answer.status, undefined);
  assert.equal(byId.select_strategy.status, "completed");
  assert.equal(byId.retrieve.status, "completed");
  assert.equal(byId.grade_evidence.status, "completed");
  assert.equal(byId.rewrite_query.status, "retried");
  assert.equal(byId.loop_guard.status, undefined);
  assert.equal(byId.generate.status, "completed");

  // Step-capped deriveNodeStatuses check
  const partialStatuses = deriveNodeStatuses(realPlan.nodes, realTrace, 5);
  assert.equal(partialStatuses.rewrite_query, "retried");
  assert.equal(partialStatuses.generate, undefined);

  // Direct-answer reconstruction
  const directTrace = [
    {
      step: "corpus",
      node: "corpus_loader",
      iteration: 0,
      status: "completed",
      decision: "demo_peps",
      detail: "Loaded corpus",
      latency_ms: 10,
      metadata: {},
    },
    {
      step: "analyze",
      node: "analyze",
      iteration: 0,
      status: "completed",
      decision: "DIRECT",
      detail: "Intent=general_knowledge. No corpus retrieval needed.",
      latency_ms: 82.5,
      metadata: {},
    },
    {
      step: "direct_answer",
      node: "direct_answer",
      iteration: 0,
      status: "completed",
      decision: "ANSWER",
      detail: "Answered directly without retrieval",
      latency_ms: 110.2,
      metadata: {},
    },
  ];
  const directState = reconstructAgenticStateFromTrace(
    "What is 2 + 2?",
    directTrace,
    [],
    null,
    { llmCalls: 2 }
  );
  assert.equal(directState.needsRetrieval, false);
  assert.equal(directState.intent, "general_knowledge");
  assert.equal(directState.iteration, 0);
  assert.equal(directState.selectedStrategy, null);
  assert.deepEqual(directState.selectedStrategiesHistory, []);
  assert.equal(directState.isSufficient, null);
  assert.equal(directState.latestScore, null);
  assert.equal(directState.stoppedReason, "direct_no_retrieval");
  assert.equal(directState.terminationStatus, "direct_answer");
  assert.equal(directState.llmCalls, 2);
  assert.deepEqual(directState.seenQueries, ["what is 2 + 2?"]);

  // Retry + loop_guard (MAX_ITERATIONS) reconstruction
  const loopGuardTrace = [
    ...realTrace.slice(0, 8),
    {
      step: "grade_evidence",
      node: "grade_evidence",
      iteration: 2,
      status: "completed",
      decision: "INSUFFICIENT",
      detail: "score=0.58. Still missing edge case.",
      latency_ms: 140.0,
      metadata: { score: 0.58, missing_info: "Edge case details" },
    },
    {
      step: "loop_guard",
      node: "loop_guard",
      iteration: 2,
      status: "skipped",
      decision: "MAX_ITERATIONS",
      detail: "Stopped at max_iterations=2",
      latency_ms: 0,
      metadata: {},
    },
    {
      step: "generate",
      node: "generate",
      iteration: 2,
      status: "completed",
      decision: "ANSWER",
      detail: "Generated best-effort answer",
      latency_ms: 215.0,
      metadata: {},
    },
  ];
  const loopState = reconstructAgenticStateFromTrace(
    "What table and dependency key does PEP 518 define in pyproject.toml?",
    loopGuardTrace,
    ["What table and dependency key does PEP 518 define in pyproject.toml?"],
    null,
    { llmCalls: 7 },
    { maxIterations: 2, maxLlmCalls: 8, timeoutS: 60 }
  );
  assert.equal(loopState.iteration, 2);
  assert.equal(loopState.selectedStrategy, "hybrid_rrf");
  assert.deepEqual(loopState.selectedStrategiesHistory, ["dense", "hybrid_rrf"]);
  assert.equal(loopState.isSufficient, false);
  assert.equal(loopState.latestScore, 0.58);
  assert.equal(loopState.missingInfo, "Edge case details");
  assert.equal(loopState.stoppedReason, "max_iterations");
  assert.equal(loopState.terminationStatus, "max_iterations_guard");
  assert.equal(loopState.seenQueries.length, 2);
  assert.equal(loopState.llmCalls, 7);

  // Bounded step slicing hides future trace events and llmCalls
  const partialState = reconstructAgenticStateFromTrace(
    "What table and dependency key does PEP 518 define in pyproject.toml?",
    loopGuardTrace,
    [],
    null,
    { llmCalls: 7 },
    { maxIterations: 2 },
    2 // up to select_strategy (iter 1)
  );
  assert.equal(partialState.selectedStrategy, "dense");
  assert.equal(partialState.latestScore, null);
  assert.equal(partialState.stoppedReason, null);
  assert.equal(partialState.llmCalls, null);

  // Empty trace without error -> fields remain strictly null/empty (no fabrication)
  const emptyState = reconstructAgenticStateFromTrace(
    "Query with empty trace",
    [],
    null,
    null,
    null
  );
  assert.equal(emptyState.currentQuery, null);
  assert.deepEqual(emptyState.seenQueries, []);
  assert.equal(emptyState.iteration, null);
  assert.equal(emptyState.selectedStrategy, null);
  assert.equal(emptyState.needsRetrieval, null);
  assert.equal(emptyState.isSufficient, null);
  assert.equal(emptyState.latestScore, null);
  assert.equal(emptyState.stoppedReason, null);
  assert.equal(emptyState.terminationStatus, null);
  assert.equal(emptyState.llmCalls, null);

  // Error state reconstruction (empty trace + error string, and error trace event)
  const errorOnlyState = reconstructAgenticStateFromTrace(
    "Failing query",
    [],
    null,
    "Provider timeout",
    null
  );
  assert.equal(errorOnlyState.terminationStatus, "error");
  assert.equal(errorOnlyState.selectedStrategy, null);

  const budgetGuardTrace = [
    {
      step: "budget_guard",
      node: "budget_guard",
      iteration: 1,
      status: "error",
      decision: "CALL_BUDGET",
      detail: "Call budget exceeded",
      latency_ms: 0,
      metadata: {},
    },
  ];
  const budgetState = reconstructAgenticStateFromTrace(
    "Budget query",
    budgetGuardTrace,
    null,
    "Call budget exceeded",
    { llmCalls: 8 }
  );
  assert.equal(budgetState.stoppedReason, "budget_guard");
  assert.equal(budgetState.terminationStatus, "budget_guard_error");
});

test("6. Honest toMetricsSnapshot telemetry: all 12 agentic* fields on direct, retry+loop_guard, toolCount ALWAYS null, and null for other strategies", () => {
  // 1) Direct-answer run
  const directResp = makeAgenticResponse({
    retrieved_chunks: [],
    citations: [],
    trace: [
      {
        step: "corpus",
        node: "corpus_loader",
        iteration: 0,
        status: "completed",
        decision: "demo_peps",
        detail: "Loaded",
        latency_ms: 12.0,
        metadata: {},
      },
      {
        step: "analyze",
        node: "analyze",
        iteration: 0,
        status: "completed",
        decision: "DIRECT",
        detail: "Intent=general",
        latency_ms: 95.5,
        metadata: {},
      },
      {
        step: "direct_answer",
        node: "direct_answer",
        iteration: 0,
        status: "completed",
        decision: "ANSWER",
        detail: "Direct answer",
        latency_ms: 140.0,
        metadata: {},
      },
    ],
    usage: { llm_calls: 2, input_tokens: 120, output_tokens: 30, total_tokens: 150, estimated_cost_usd: null },
  });
  const directSnap = toMetricsSnapshot(directResp);
  assert.equal(directSnap.agenticIterations, 0);
  assert.equal(directSnap.agenticRetrievalAttempts, 0);
  assert.equal(directSnap.agenticRewriteCount, 0);
  assert.equal(directSnap.agenticGuardrailStops, 0);
  assert.equal(directSnap.agenticErrorCount, 0);
  assert.equal(directSnap.agenticExecutedNodesCount, 3);
  assert.equal(directSnap.agenticDecisionLatencyMs, 95.5);
  assert.equal(directSnap.agenticSelectedStrategy, null);
  assert.equal(directSnap.agenticLatestGradeScore, null);
  assert.equal(directSnap.agenticTerminationReason, "direct_no_retrieval");
  assert.equal(directSnap.agenticDirectAnswer, true);
  assert.equal(directSnap.agenticToolCallCount, null);

  // 2) Retry + loop_guard (MAX_ITERATIONS) run
  const baseResp = makeAgenticResponse();
  const loopGuardResp = makeAgenticResponse({
    trace: [
      ...baseResp.trace.slice(0, 8),
      {
        step: "grade_evidence",
        node: "grade_evidence",
        iteration: 2,
        status: "completed",
        decision: "INSUFFICIENT",
        detail: "score=0.61",
        latency_ms: 150.0,
        metadata: { score: 0.61 },
      },
      {
        step: "loop_guard",
        node: "loop_guard",
        iteration: 2,
        status: "skipped",
        decision: "MAX_ITERATIONS",
        detail: "Hit max iterations",
        latency_ms: 0,
        metadata: {},
      },
      {
        step: "generate",
        node: "generate",
        iteration: 2,
        status: "completed",
        decision: "ANSWER",
        detail: "Generated",
        latency_ms: 210.0,
        metadata: {},
      },
    ],
  });
  const loopSnap = toMetricsSnapshot(loopGuardResp);
  assert.equal(loopSnap.agenticIterations, 2);
  assert.equal(loopSnap.agenticRetrievalAttempts, 2);
  assert.equal(loopSnap.agenticRewriteCount, 1);
  assert.equal(loopSnap.agenticGuardrailStops, 1);
  assert.equal(loopSnap.agenticErrorCount, 0);
  assert.equal(loopSnap.agenticExecutedNodesCount, 8);
  // Decision steps: analyze(145) + select_strategy(120.5) + grade_evidence(155) + rewrite_query(132) + select_strategy(118) + grade_evidence(150) = 820.5
  assert.equal(loopSnap.agenticDecisionLatencyMs, 820.5);
  assert.equal(loopSnap.agenticSelectedStrategy, "hybrid_rrf");
  assert.equal(loopSnap.agenticLatestGradeScore, 0.61);
  assert.equal(loopSnap.agenticTerminationReason, "MAX_ITERATIONS");
  assert.equal(loopSnap.agenticDirectAnswer, false);
  assert.equal(loopSnap.agenticToolCallCount, null);

  // 3) Empty trace + error fallback on agentic
  const errorSnap = toMetricsSnapshot(
    makeAgenticResponse({ trace: [], error: "LLM failed" })
  );
  assert.equal(errorSnap.agenticIterations, null);
  assert.equal(errorSnap.agenticExecutedNodesCount, null);
  assert.equal(errorSnap.agenticDecisionLatencyMs, null);
  assert.equal(errorSnap.agenticTerminationReason, "ERROR");
  assert.equal(errorSnap.agenticToolCallCount, null);

  // 4) Non-agentic strategies MUST keep all 12 agentic* fields strictly null
  for (const strategy of ["naive", "advanced", "modular", "graph"]) {
    const otherSnap = toMetricsSnapshot(
      makeAgenticResponse({
        strategy,
        strategy_name: strategy.toUpperCase(),
      })
    );
    for (const key of AGENTIC_METRIC_KEYS) {
      assert.equal(
        otherSnap[key],
        null,
        `Expected ${key} === null for strategy=${strategy}, got ${otherSnap[key]}`
      );
    }
  }
});

test("7. useVisualizationStore preserves Agentic state across 2D <-> 3D, exits demo on switch, and detects agentic* metric changes", () => {
  resetStore();

  useVisualizationStore.getState().setArchitectureId("agentic");
  useVisualizationStore.getState().setExecutionSource("demo");
  useVisualizationStore.getState().setDemoStepIndex(5);
  useVisualizationStore.getState().setSelected({ type: "node", id: "grade_evidence" });
  useVisualizationStore.getState().setPlayback({
    status: "paused",
    stepIndex: 5,
    totalSteps: 9,
    speed: 1.5,
  });

  // Toggle 2D <-> 3D <-> 2D <-> 3D
  useVisualizationStore.getState().setRendererMode("3d");
  useVisualizationStore.getState().setRendererMode("2d");
  useVisualizationStore.getState().setRendererMode("3d");

  const stateAfterToggle = useVisualizationStore.getState();
  assert.equal(stateAfterToggle.architectureId, "agentic");
  assert.equal(stateAfterToggle.executionSource, "demo");
  assert.equal(stateAfterToggle.demoStepIndex, 5);
  assert.deepEqual(stateAfterToggle.selected, {
    type: "node",
    id: "grade_evidence",
  });
  assert.deepEqual(stateAfterToggle.playback, {
    status: "paused",
    stepIndex: 5,
    totalSteps: 9,
    speed: 1.5,
  });

  // Switching architecture clears selection and exits demo -> static
  useVisualizationStore.getState().setArchitectureId("naive");
  assert.equal(useVisualizationStore.getState().selected, null);
  assert.equal(useVisualizationStore.getState().executionSource, "static");
  assert.equal(useVisualizationStore.getState().demoStepIndex, -1);

  // Return to agentic and verify syncExecution detects agentic* metric changes
  useVisualizationStore.getState().setArchitectureId("agentic");
  const resp = makeAgenticResponse();
  const snap1 = toMetricsSnapshot(resp);

  let notifications = 0;
  const unsubscribe = useVisualizationStore.subscribe(() => {
    notifications += 1;
  });

  try {
    useVisualizationStore.getState().syncExecution({
      architectureId: "agentic",
      executionId: "agentic-run-1",
      isRunning: false,
      events: resp.trace,
      metrics: snap1,
    });
    const afterRun1 = notifications;
    assert.equal(useVisualizationStore.getState().executionSource, "real");
    assert.equal(useVisualizationStore.getState().demoStepIndex, -1);
    assert.equal(
      useVisualizationStore.getState().metrics?.agenticSelectedStrategy,
      "hybrid_rrf"
    );

    // Idempotent sync with identical agentic* metrics produces zero notifications
    useVisualizationStore.getState().syncExecution({
      architectureId: "agentic",
      executionId: "agentic-run-1",
      isRunning: false,
      events: resp.trace.map((ev) => ({ ...ev })),
      metrics: { ...snap1 },
    });
    assert.equal(notifications, afterRun1);

    // Changing only an agentic* metric field MUST trigger store update
    const snapChangedAgentic = {
      ...snap1,
      agenticLatestGradeScore: 0.77,
      agenticGuardrailStops: 1,
      agenticTerminationReason: "MAX_ITERATIONS",
    };
    useVisualizationStore.getState().syncExecution({
      architectureId: "agentic",
      executionId: "agentic-run-1",
      isRunning: false,
      events: resp.trace,
      metrics: snapChangedAgentic,
    });
    assert.ok(notifications > afterRun1);
    assert.equal(
      useVisualizationStore.getState().metrics?.agenticLatestGradeScore,
      0.77
    );
    assert.equal(
      useVisualizationStore.getState().metrics?.agenticGuardrailStops,
      1
    );
    assert.equal(
      useVisualizationStore.getState().metrics?.agenticTerminationReason,
      "MAX_ITERATIONS"
    );

    // Preserve metrics across 3D -> 2D -> 3D toggle
    useVisualizationStore.getState().setRendererMode("2d");
    useVisualizationStore.getState().setRendererMode("3d");
    assert.equal(
      useVisualizationStore.getState().metrics?.agenticLatestGradeScore,
      0.77
    );
    assert.equal(useVisualizationStore.getState().executionSource, "real");
  } finally {
    unsubscribe();
  }
});

test("8. Non-regression sanity check: Naive (9/9), Advanced (11/12), Modular (13/15), and Graph (10/10) remain untouched", () => {
  const naive = buildVisualizationPlan("naive", { rendererMode: "3d" });
  assert.equal(naive.source, "naive-3d");
  assert.equal(naive.nodes.length, 9);
  assert.equal(naive.edges.length, 9);

  const adv = buildVisualizationPlan("advanced", { rendererMode: "3d" });
  assert.equal(adv.source, "advanced-3d");
  assert.equal(adv.nodes.length, 11);
  assert.equal(adv.edges.length, 12);

  const mod = buildVisualizationPlan("modular", { rendererMode: "3d" });
  assert.equal(mod.source, "modular-3d");
  assert.equal(mod.nodes.length, 13);
  assert.equal(mod.edges.length, 15);

  const graph = buildVisualizationPlan("graph", { rendererMode: "3d" });
  assert.equal(graph.source, "graph-3d");
  assert.equal(graph.nodes.length, 10);
  assert.equal(graph.edges.length, 10);
});
