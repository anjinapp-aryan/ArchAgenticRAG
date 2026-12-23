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
  ADVANCED_2D_TO_3D_EDGE_MAP,
  ADVANCED_2D_TO_3D_NODE_MAP,
  ADVANCED_3D_TO_2D_EDGE_MAP,
  ADVANCED_3D_TO_2D_NODE_MAP,
  ADVANCED_RAG_CAMERA_PRESETS,
  buildAdvancedDemoSteps,
  buildVisualizationPlan,
  deriveNodeStatuses,
  getActiveNodeIdsForStep,
  resolveSelectedEdgeId,
  resolveSelectedNodeId,
  toMetricsSnapshot,
} = await import("../src/app/playground/visualization/plans.ts");

const { useVisualizationStore } = await import(
  "../src/app/stores/playground/visualization-store.ts"
);

function assertAcyclicDag(nodes, edges) {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const adjacency = new Map();
  const inDegree = new Map();

  for (const id of nodeIds) {
    adjacency.set(id, []);
    inDegree.set(id, 0);
  }

  for (const edge of edges) {
    assert.ok(nodeIds.has(edge.source), `Missing edge source: ${edge.source}`);
    assert.ok(nodeIds.has(edge.target), `Missing edge target: ${edge.target}`);
    adjacency.get(edge.source).push(edge.target);
    inDegree.set(edge.target, inDegree.get(edge.target) + 1);
  }

  // Kahn's algorithm confirms DAG has zero directed cycles.
  const queue = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visited = 0;
  while (queue.length > 0) {
    const current = queue.shift();
    visited += 1;
    for (const next of adjacency.get(current)) {
      const nextDeg = inDegree.get(next) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }
  assert.equal(
    visited,
    nodeIds.size,
    `Expected acyclic DAG (${nodeIds.size} reachable), visited ${visited}`
  );
}

function makeAdvancedResponse(overrides = {}) {
  return {
    strategy: "advanced",
    query: "How does ArchAgenticRAG fuse BM25 and dense results?",
    answer: "ArchAgenticRAG uses client-side RRF with c=1.",
    retrieval_latency_ms: 48.2,
    total_latency_ms: 312.5,
    context_chars: 1450,
    context_tokens_approx: 363,
    retrieved_chunks: [
      { chunk_id: "c1" },
      { chunk_id: "c2" },
      { chunk_id: "c3" },
      { chunk_id: "c4" },
    ],
    citations: [
      { index: 1, doc_id: "pep-518", section: "Build", excerpt: "..." },
      { index: 2, doc_id: "pep-621", section: "Meta", excerpt: "..." },
    ],
    trace: [
      {
        step: "hybrid_retrieve",
        node: "client_rrf",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Fetched 12 candidates",
        latency_ms: 48.2,
        metadata: {},
      },
      {
        step: "rerank",
        node: "jina_reranker",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Reranked 12 -> 4",
        latency_ms: 0.0,
        metadata: {},
      },
      {
        step: "context",
        node: "compressed",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Compressed 4 chunks",
        latency_ms: 0.0,
        metadata: {},
      },
      {
        step: "generate",
        node: "llm",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Generated answer",
        latency_ms: 264.3,
        metadata: {},
      },
    ],
    before_after: {
      candidate_method: "client_rrf",
      final_method: "fastembed_rerank",
      candidates: Array.from({ length: 12 }, (_, idx) => ({
        chunk_id: `c${idx + 1}`,
        rank: idx + 1,
        score: null,
      })),
      reranked: [
        { chunk_id: "c3", rank: 1, score: 0.92 },
        { chunk_id: "c1", rank: 2, score: 0.84 },
        { chunk_id: "c4", rank: 3, score: 0.71 },
        { chunk_id: "c2", rank: 4, score: 0.65 },
      ],
      comparisons: [
        {
          chunk_id: "c3",
          doc_id: "pep-518",
          section: "Build",
          candidate_rank: 3,
          final_rank: 1,
          rank_delta: 2,
          candidate_score: null,
          final_score: 0.92,
          status: "promoted",
        },
        {
          chunk_id: "c1",
          doc_id: "pep-518",
          section: "Intro",
          candidate_rank: 1,
          final_rank: 2,
          rank_delta: -1,
          candidate_score: null,
          final_score: 0.84,
          status: "demoted",
        },
        {
          chunk_id: "c4",
          doc_id: "pep-621",
          section: "Meta",
          candidate_rank: 4,
          final_rank: 3,
          rank_delta: 1,
          candidate_score: null,
          final_score: 0.71,
          status: "promoted",
        },
        {
          chunk_id: "c2",
          doc_id: "pep-621",
          section: "Spec",
          candidate_rank: 2,
          final_rank: 4,
          rank_delta: -2,
          candidate_score: null,
          final_score: 0.65,
          status: "demoted",
        },
        {
          chunk_id: "c5",
          doc_id: "pep-517",
          section: "Hooks",
          candidate_rank: 5,
          final_rank: 5,
          rank_delta: 0,
          candidate_score: null,
          final_score: 0.4,
          status: "unchanged",
        },
        {
          chunk_id: "c6",
          doc_id: "pep-517",
          section: "Notes",
          candidate_rank: 6,
          final_rank: null,
          rank_delta: null,
          candidate_score: null,
          final_score: null,
          status: "dropped",
        },
        {
          chunk_id: "c99",
          doc_id: "pep-660",
          section: "Extra",
          candidate_rank: null,
          final_rank: 7,
          rank_delta: null,
          candidate_score: null,
          final_score: 0.12,
          status: "new",
        },
      ],
    },
    provider_used: "groq",
    model_used: "openai/gpt-oss-120b",
    retriever_mode: "hybrid_rrf",
    usage: {
      llm_calls: 1,
      input_tokens: 900,
      output_tokens: 150,
      total_tokens: 1050,
      estimated_cost_usd: null,
    },
    metrics: {
      available: true,
      recall_at_k: 0.75,
      mrr: 0.83,
      ndcg_at_k: 0.79,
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
    webglError: null,
    cameraStates: {},
  });
}

test("Advanced RAG 3D topology is an 11-node / 12-edge acyclic DAG with distinct parallel lanes", () => {
  const plan = buildVisualizationPlan("advanced", { rendererMode: "3d" });

  assert.equal(plan.architectureId, "advanced");
  assert.equal(plan.source, "advanced-3d");
  assert.equal(plan.metadata.isSample3dTopology, false);
  assert.equal(plan.executionSource, "static");
  assert.equal(plan.nodes.length, 11);
  assert.equal(plan.edges.length, 12);

  // All coordinates finite, all edges directional, valid acyclic DAG, zero orphans.
  const degreeById = new Map(plan.nodes.map((n) => [n.id, 0]));
  for (const node of plan.nodes) {
    assert.equal(node.position3d.length, 3);
    assert.ok(
      node.position3d.every((v) => Number.isFinite(v)),
      `Non-finite 3D position on ${node.id}`
    );
  }
  for (const edge of plan.edges) {
    assert.equal(edge.directional, true, `Edge ${edge.id} must be directional`);
    degreeById.set(edge.source, (degreeById.get(edge.source) ?? 0) + 1);
    degreeById.set(edge.target, (degreeById.get(edge.target) ?? 0) + 1);
  }
  for (const [id, degree] of degreeById.entries()) {
    assert.ok(degree >= 1, `Orphan node detected: ${id}`);
  }
  assertAcyclicDag(plan.nodes, plan.edges);

  const byId = Object.fromEntries(plan.nodes.map((n) => [n.id, n]));

  // Distinct parallel keyword vs semantic lanes separated cleanly along Z.
  assert.equal(byId.bm25_retrieval.lane, "keyword");
  assert.equal(byId.query_embedding.lane, "semantic");
  assert.equal(byId.vector_retrieval.lane, "semantic");
  assert.ok(byId.bm25_retrieval.position3d[2] < 0);
  assert.ok(byId.query_embedding.position3d[2] > 0);
  assert.ok(byId.vector_retrieval.position3d[2] > 0);

  // Parallel convergence at hybrid_retrieval -> rrf_fusion.
  const incomingToHybrid = plan.edges
    .filter((e) => e.target === "hybrid_retrieval")
    .map((e) => e.source)
    .sort();
  const outgoingFromHybrid = plan.edges
    .filter((e) => e.source === "hybrid_retrieval")
    .map((e) => e.target);
  assert.deepEqual(incomingToHybrid, ["bm25_retrieval", "vector_retrieval"]);
  assert.deepEqual(outgoingFromHybrid, ["rrf_fusion"]);

  // RRF metadata matches actual backend implementation (c=1, NOT textbook 60).
  assert.equal(byId.rrf_fusion.metadata.rrfC, 1);
  assert.equal(byId.rrf_fusion.metadata.formula, "weight / (rank + 1)");
  assert.equal(byId.rrf_fusion.metadata.rawScoresExposed, false);

  // Query transform is honestly pass-through and never marked executed in real mode.
  assert.deepEqual(byId.query_transform.matchSteps, []);
  assert.equal(byId.query_transform.metadata.implementedInBackend, false);

  const realPlan = buildVisualizationPlan("advanced", {
    rendererMode: "3d",
    executionSource: "real",
    trace: [
      {
        step: "query_transform",
        node: "rewrite",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Should not light up pass-through node in Advanced",
        latency_ms: 10,
        metadata: {},
      },
      {
        step: "hybrid_retrieve",
        node: "client_rrf",
        iteration: 0,
        status: "error",
        decision: null,
        detail: "Simulated error",
        latency_ms: 15,
        metadata: {},
      },
    ],
  });
  const realQueryTransform = realPlan.nodes.find((n) => n.id === "query_transform");
  assert.equal(realQueryTransform.status, undefined);
  assert.notEqual(realQueryTransform.status, "completed");
  assert.notEqual(realQueryTransform.status, "error");
});

test("Optional reranker and dynamic Advanced config reactively update nodes and edges", () => {
  const enabledPlan = buildVisualizationPlan("advanced", {
    rendererMode: "3d",
    advancedConfig: {
      candidateK: 16,
      denseWeight: 0.7,
      useReranker: true,
      rerankerModel: "jinaai/jina-reranker-v1-tiny-en",
      contextMode: "neighbor_window",
      topK: 6,
    },
  });
  const enabledNodes = Object.fromEntries(enabledPlan.nodes.map((n) => [n.id, n]));
  const enabledEdges = Object.fromEntries(enabledPlan.edges.map((e) => [e.id, e]));

  assert.equal(enabledNodes.reranker.metadata.enabled, true);
  assert.match(enabledNodes.reranker.sublabel, /ON/);
  assert.match(enabledNodes.reranker.sublabel, /jina-tiny/);
  assert.equal(Boolean(enabledEdges["rrf_fusion->reranker"].dashed), false);
  assert.equal(enabledEdges["rrf_fusion->reranker"].label, "Pool (K=16)");
  assert.equal(Boolean(enabledEdges["reranker->context_assembly"].dashed), false);
  assert.equal(enabledEdges["reranker->context_assembly"].label, "Top-6 Ranked");
  assert.equal(enabledEdges["rrf_fusion->context_assembly"].label, "Bypass path");

  assert.equal(enabledNodes.rrf_fusion.sublabel, "client_rrf · c=1 · w=0.7");
  assert.equal(enabledNodes.rrf_fusion.configSummary["Dense / Sparse Weights"], "0.70 / 0.30");
  assert.equal(enabledNodes.rrf_fusion.configSummary["Candidate Pool (K)"], "16");
  assert.equal(enabledNodes.bm25_retrieval.configSummary["Sparse Weight"], "0.3");
  assert.equal(enabledNodes.bm25_retrieval.configSummary["Branch Depth"], "16 (+16 tie margin)");
  assert.equal(enabledNodes.vector_retrieval.configSummary["Dense Weight"], "0.7");
  assert.equal(enabledNodes.vector_retrieval.configSummary["Branch Depth"], "16 (+16 tie margin)");
  assert.equal(enabledNodes.context_assembly.sublabel, "Neighbor Window ±1");
  assert.equal(enabledNodes.context_assembly.configSummary["Context Mode"], "neighbor_window");
  assert.equal(enabledNodes.user_query.configSummary["Top-K"], "6");

  // Disabled reranker + candidateK clamped relative to topK when enabled vs topK when disabled.
  const disabledPlan = buildVisualizationPlan("advanced", {
    rendererMode: "3d",
    advancedConfig: {
      candidateK: 10,
      denseWeight: 0.4,
      useReranker: false,
      contextMode: "standard",
      topK: 5,
    },
  });
  const disabledNodes = Object.fromEntries(disabledPlan.nodes.map((n) => [n.id, n]));
  const disabledEdges = Object.fromEntries(disabledPlan.edges.map((e) => [e.id, e]));

  assert.equal(disabledNodes.reranker.metadata.enabled, false);
  assert.match(disabledNodes.reranker.sublabel, /OFF · Bypass/);
  assert.equal(disabledEdges["rrf_fusion->reranker"].dashed, true);
  assert.equal(disabledEdges["rrf_fusion->reranker"].label, "Disabled");
  assert.equal(disabledEdges["reranker->context_assembly"].dashed, true);
  assert.equal(disabledEdges["reranker->context_assembly"].label, "Inactive");
  assert.equal(disabledEdges["rrf_fusion->context_assembly"].label, "Bypass (Top-5)");

  assert.equal(disabledNodes.rrf_fusion.sublabel, "client_rrf · c=1 · w=0.4");
  assert.equal(disabledNodes.rrf_fusion.configSummary["Dense / Sparse Weights"], "0.40 / 0.60");
  assert.equal(disabledNodes.rrf_fusion.configSummary["Candidate Pool (K)"], "5");
  assert.equal(disabledNodes.bm25_retrieval.configSummary["Branch Depth"], "5 (+16 tie margin)");
  assert.equal(disabledNodes.vector_retrieval.configSummary["Branch Depth"], "5 (+16 tie margin)");
  assert.equal(disabledNodes.context_assembly.sublabel, "Standard Passages");
  assert.equal(disabledNodes.context_assembly.configSummary["Context Mode"], "standard");
  assert.equal(disabledNodes.user_query.configSummary["Top-K"], "5");

  // Default compressed contextMode and poolDepth floor (candidateK <= topK => topK + 1).
  const clampedPlan = buildVisualizationPlan("advanced", {
    rendererMode: "3d",
    advancedConfig: {
      candidateK: 3,
      topK: 5,
      useReranker: true,
      contextMode: "compressed",
    },
  });
  const clampedNodes = Object.fromEntries(clampedPlan.nodes.map((n) => [n.id, n]));
  assert.equal(clampedNodes.rrf_fusion.configSummary["Candidate Pool (K)"], "6");
  assert.equal(clampedNodes.context_assembly.sublabel, "Extractive Compress");
});

test("bidirectional 2D <-> 3D node and edge mappings have zero silent drops", () => {
  const adv2d = buildVisualizationPlan("advanced", { rendererMode: "2d" });
  const adv3d = buildVisualizationPlan("advanced", { rendererMode: "3d" });

  // All 6 2D nodes -> valid 3D nodes.
  assert.equal(adv2d.nodes.length, 6);
  assert.equal(Object.keys(ADVANCED_2D_TO_3D_NODE_MAP).length, 6);
  for (const node of adv2d.nodes) {
    const resolved = resolveSelectedNodeId(adv3d, node.id);
    assert.ok(resolved, `2D node ${node.id} did not map to 3D`);
    assert.equal(resolved, ADVANCED_2D_TO_3D_NODE_MAP[node.id]);
    assert.ok(adv3d.nodes.some((n) => n.id === resolved));
  }

  // All 11 3D nodes -> valid 2D nodes.
  assert.equal(adv3d.nodes.length, 11);
  assert.equal(Object.keys(ADVANCED_3D_TO_2D_NODE_MAP).length, 11);
  for (const node of adv3d.nodes) {
    const resolved = resolveSelectedNodeId(adv2d, node.id);
    assert.ok(resolved, `3D node ${node.id} did not map to 2D`);
    assert.equal(resolved, ADVANCED_3D_TO_2D_NODE_MAP[node.id]);
    assert.ok(adv2d.nodes.some((n) => n.id === resolved));
  }

  // All 5 2D edges -> valid 3D edges.
  assert.equal(adv2d.edges.length, 5);
  assert.equal(Object.keys(ADVANCED_2D_TO_3D_EDGE_MAP).length, 5);
  for (const edge of adv2d.edges) {
    const resolved = resolveSelectedEdgeId(adv3d, edge.id);
    assert.ok(resolved, `2D edge ${edge.id} did not map to 3D`);
    assert.equal(resolved, ADVANCED_2D_TO_3D_EDGE_MAP[edge.id]);
    assert.ok(adv3d.edges.some((e) => e.id === resolved));
  }

  // All 12 3D edges -> valid 2D edges.
  assert.equal(adv3d.edges.length, 12);
  assert.equal(Object.keys(ADVANCED_3D_TO_2D_EDGE_MAP).length, 12);
  for (const edge of adv3d.edges) {
    const resolved = resolveSelectedEdgeId(adv2d, edge.id);
    assert.ok(resolved, `3D edge ${edge.id} did not map to 2D`);
    assert.equal(resolved, ADVANCED_3D_TO_2D_EDGE_MAP[edge.id]);
    assert.ok(adv2d.edges.some((e) => e.id === resolved));
  }

  // Unknown and null IDs return null safely in both directions.
  assert.equal(resolveSelectedNodeId(adv3d, "nonexistent"), null);
  assert.equal(resolveSelectedNodeId(adv2d, "nonexistent"), null);
  assert.equal(resolveSelectedNodeId(adv3d, null), null);
  assert.equal(resolveSelectedEdgeId(adv3d, "missing->edge"), null);
  assert.equal(resolveSelectedEdgeId(adv2d, "missing->edge"), null);
  assert.equal(resolveSelectedEdgeId(adv2d, null), null);
});

test("camera presets and demo steps reference only valid Advanced 3D IDs", () => {
  const expectedPresets = [
    "full",
    "queryTransform",
    "keyword",
    "semantic",
    "rrf",
    "rerank",
    "contextGen",
  ];
  assert.deepEqual(Object.keys(ADVANCED_RAG_CAMERA_PRESETS).sort(), expectedPresets.sort());
  for (const key of expectedPresets) {
    const preset = ADVANCED_RAG_CAMERA_PRESETS[key];
    assert.equal(preset.position.length, 3);
    assert.equal(preset.target.length, 3);
    assert.ok(preset.position.every((v) => Number.isFinite(v)), `Preset ${key} position invalid`);
    assert.ok(preset.target.every((v) => Number.isFinite(v)), `Preset ${key} target invalid`);
  }

  const plan = buildVisualizationPlan("advanced", { rendererMode: "3d" });
  const nodeIds = new Set(plan.nodes.map((n) => n.id));
  const edgeIds = new Set(plan.edges.map((e) => e.id));

  const stepsOn = buildAdvancedDemoSteps({ useReranker: true });
  const stepsOff = buildAdvancedDemoSteps({ useReranker: false });
  assert.equal(stepsOn.length, 9);
  assert.equal(stepsOff.length, 9);

  for (const steps of [stepsOn, stepsOff]) {
    for (const step of steps) {
      for (const id of step.activeNodeIds) {
        assert.ok(nodeIds.has(id), `Unknown demo node ID: ${id}`);
      }
      for (const id of step.activeEdgeIds) {
        assert.ok(edgeIds.has(id), `Unknown demo edge ID: ${id}`);
      }
    }
  }

  const rrfStepOn = stepsOn[5];
  const rrfStepOff = stepsOff[5];
  assert.deepEqual(rrfStepOn.activeEdgeIds, ["rrf_fusion->reranker"]);
  assert.deepEqual(rrfStepOff.activeEdgeIds, ["rrf_fusion->context_assembly"]);

  const rerankStepOn = stepsOn[6];
  const rerankStepOff = stepsOff[6];
  assert.deepEqual(rerankStepOn.activeNodeIds, ["reranker"]);
  assert.deepEqual(rerankStepOn.activeEdgeIds, [
    "rrf_fusion->reranker",
    "reranker->context_assembly",
  ]);
  assert.deepEqual(rerankStepOff.activeNodeIds, ["rrf_fusion", "context_assembly"]);
  assert.deepEqual(rerankStepOff.activeEdgeIds, ["rrf_fusion->context_assembly"]);
  assert.match(rerankStepOff.label, /Bypass/i);
});

test("execution source integrity and trace status derivation for Advanced RAG 3D", () => {
  const trace = [
    {
      step: "hybrid_retrieve",
      node: "client_rrf",
      iteration: 0,
      status: "completed",
      decision: null,
      detail: "ok",
      latency_ms: 40,
      metadata: {},
    },
    {
      step: "rerank",
      node: "jina_reranker",
      iteration: 0,
      status: "skipped",
      decision: null,
      detail: "disabled",
      latency_ms: 0,
      metadata: {},
    },
    {
      step: "context",
      node: "compressed",
      iteration: 0,
      status: "completed",
      decision: null,
      detail: "ok",
      latency_ms: 0,
      metadata: {},
    },
    {
      step: "generate",
      node: "llm",
      iteration: 0,
      status: "completed",
      decision: null,
      detail: "ok",
      latency_ms: 210,
      metadata: {},
    },
  ];

  // Static mode suppresses all node statuses even with trace data.
  const staticPlan = buildVisualizationPlan("advanced", {
    rendererMode: "3d",
    executionSource: "static",
    trace,
  });
  assert.ok(staticPlan.nodes.every((n) => n.status === undefined));

  // Demo mode also suppresses statuses so simulated flow never pretends real status.
  const demoPlan = buildVisualizationPlan("advanced", {
    rendererMode: "3d",
    executionSource: "demo",
    trace,
  });
  assert.ok(demoPlan.nodes.every((n) => n.status === undefined));

  // Real mode maps each trace event honestly (and never lights up query_transform).
  const realPlan = buildVisualizationPlan("advanced", {
    rendererMode: "3d",
    executionSource: "real",
    trace,
  });
  const byId = Object.fromEntries(realPlan.nodes.map((n) => [n.id, n]));

  assert.equal(byId.bm25_retrieval.status, "completed");
  assert.equal(byId.query_embedding.status, "completed");
  assert.equal(byId.vector_retrieval.status, "completed");
  assert.equal(byId.hybrid_retrieval.status, "completed");
  assert.equal(byId.rrf_fusion.status, "completed");
  assert.equal(byId.query_transform.status, undefined);
  assert.equal(byId.reranker.status, "skipped");
  assert.equal(byId.context_assembly.status, "completed");
  assert.equal(byId.llm.status, "completed");
  assert.equal(byId.answer.status, "completed");

  // Rerank completed also maps cleanly.
  const completedRerankTrace = trace.map((ev) =>
    ev.step === "rerank" ? { ...ev, status: "completed" } : ev
  );
  const completedPlan = buildVisualizationPlan("advanced", {
    rendererMode: "3d",
    executionSource: "real",
    trace: completedRerankTrace,
  });
  assert.equal(
    completedPlan.nodes.find((n) => n.id === "reranker").status,
    "completed"
  );

  // Active node IDs and step cap stay aligned.
  assert.deepEqual(getActiveNodeIdsForStep(realPlan.nodes, trace, 0), [
    "user_query",
    "bm25_retrieval",
    "query_embedding",
    "vector_retrieval",
    "hybrid_retrieval",
    "rrf_fusion",
  ]);
  const partialStatuses = deriveNodeStatuses(realPlan.nodes, trace, 0);
  assert.equal(partialStatuses.bm25_retrieval, "completed");
  assert.equal(partialStatuses.reranker, undefined);
  assert.equal(partialStatuses.llm, undefined);
  assert.equal(partialStatuses.query_transform, undefined);
});

test("toMetricsSnapshot reports honest Advanced RAG metrics and null for unexposed telemetry", () => {
  const advSnap = toMetricsSnapshot(makeAdvancedResponse());
  assert.equal(advSnap.candidatePoolCount, 12);
  assert.equal(advSnap.rerankedCount, 4);
  assert.deepEqual(advSnap.rankChangesSummary, {
    promoted: 2,
    demoted: 2,
    unchanged: 1,
    dropped: 1,
    added: 1,
  });
  assert.equal(advSnap.beforeAfterPreview.length, 6);
  assert.equal(advSnap.beforeAfterPreview[0].chunkId, "c3");
  assert.equal(advSnap.beforeAfterPreview[0].status, "promoted");
  assert.equal(advSnap.beforeAfterCandidateMethod, "client_rrf");
  assert.equal(advSnap.beforeAfterFinalMethod, "fastembed_rerank");
  assert.equal(advSnap.generateLatencyMs, 264.3);
  assert.equal(advSnap.citationsCount, 2);
  assert.equal(advSnap.advancedRerankerActive, true);

  // Explicitly null (unavailable), NOT zero.
  assert.equal(advSnap.keywordCandidatesCount, null);
  assert.equal(advSnap.semanticCandidatesCount, null);
  assert.equal(advSnap.rerankerLatencyMs, null);

  // When before_after is null (e.g., Naive RAG), derived Advanced fields stay null.
  const naiveSnap = toMetricsSnapshot(
    makeAdvancedResponse({
      strategy: "naive",
      before_after: null,
      trace: [
        {
          step: "retrieve",
          node: "qdrant",
          iteration: 0,
          status: "completed",
          decision: null,
          detail: "ok",
          latency_ms: 15,
          metadata: {},
        },
        {
          step: "generate",
          node: "llm",
          iteration: 0,
          status: "completed",
          decision: null,
          detail: "ok",
          latency_ms: 180,
          metadata: {},
        },
      ],
    })
  );
  assert.equal(naiveSnap.candidatePoolCount, null);
  assert.equal(naiveSnap.rerankedCount, null);
  assert.equal(naiveSnap.beforeAfterPreview, null);
  assert.equal(naiveSnap.rankChangesSummary, null);
  assert.equal(naiveSnap.beforeAfterCandidateMethod, null);
  assert.equal(naiveSnap.beforeAfterFinalMethod, null);
  assert.equal(naiveSnap.advancedRerankerActive, null);
  assert.equal(naiveSnap.keywordCandidatesCount, null);
  assert.equal(naiveSnap.semanticCandidatesCount, null);
  assert.equal(naiveSnap.rerankerLatencyMs, null);
});

test("Zustand visualization store preserves Advanced RAG demo continuity and detects metric changes", () => {
  resetStore();

  // Enter demo mode on advanced and toggle 3d <-> 2d.
  useVisualizationStore.getState().setArchitectureId("advanced");
  useVisualizationStore.getState().setExecutionSource("demo");
  useVisualizationStore.getState().setDemoStepIndex(3);
  useVisualizationStore.getState().setSelected({ type: "node", id: "rrf_fusion" });

  useVisualizationStore.getState().setRendererMode("3d");
  useVisualizationStore.getState().setRendererMode("2d");
  useVisualizationStore.getState().setRendererMode("3d");

  assert.equal(useVisualizationStore.getState().executionSource, "demo");
  assert.equal(useVisualizationStore.getState().demoStepIndex, 3);
  assert.deepEqual(useVisualizationStore.getState().selected, {
    type: "node",
    id: "rrf_fusion",
  });

  // Switching advanced -> naive resets demo -> static and clears selection.
  useVisualizationStore.getState().setArchitectureId("naive");
  assert.equal(useVisualizationStore.getState().architectureId, "naive");
  assert.equal(useVisualizationStore.getState().executionSource, "static");
  assert.equal(useVisualizationStore.getState().demoStepIndex, -1);
  assert.equal(useVisualizationStore.getState().selected, null);

  // Starting a real run on advanced exits demo immediately.
  useVisualizationStore.getState().setArchitectureId("advanced");
  useVisualizationStore.getState().setExecutionSource("demo");
  useVisualizationStore.getState().setDemoStepIndex(2);

  let notifications = 0;
  const unsubscribe = useVisualizationStore.subscribe(() => {
    notifications += 1;
  });

  try {
    useVisualizationStore.getState().syncExecution({
      architectureId: "advanced",
      executionId: null,
      isRunning: true,
      events: [],
      metrics: null,
    });
    assert.equal(useVisualizationStore.getState().executionSource, "real");
    assert.equal(useVisualizationStore.getState().demoStepIndex, -1);
    assert.equal(useVisualizationStore.getState().playback.status, "playing");

    // Cancelling/failing first real run exits playing back to idle.
    useVisualizationStore.getState().syncExecution({
      architectureId: "advanced",
      executionId: null,
      isRunning: false,
      events: [],
      metrics: null,
    });
    assert.equal(useVisualizationStore.getState().isRunning, false);
    assert.equal(useVisualizationStore.getState().playback.status, "idle");
    assert.equal(useVisualizationStore.getState().playback.stepIndex, -1);

    // syncExecution detects changes in candidatePoolCount, advancedRerankerActive, and rankChangesSummary.promoted.
    const baseMetrics = toMetricsSnapshot(makeAdvancedResponse());
    const baseEvents = makeAdvancedResponse().trace;

    useVisualizationStore.getState().syncExecution({
      architectureId: "advanced",
      executionId: "advanced-run-1",
      isRunning: false,
      events: baseEvents,
      metrics: baseMetrics,
    });
    const afterBase = notifications;

    // Duplicate sync must be idempotent.
    useVisualizationStore.getState().syncExecution({
      architectureId: "advanced",
      executionId: "advanced-run-1",
      isRunning: false,
      events: baseEvents,
      metrics: baseMetrics,
    });
    assert.equal(notifications, afterBase);

    // candidatePoolCount change propagates.
    useVisualizationStore.getState().syncExecution({
      architectureId: "advanced",
      executionId: "advanced-run-1",
      isRunning: false,
      events: baseEvents,
      metrics: { ...baseMetrics, candidatePoolCount: 20 },
    });
    assert.equal(notifications, afterBase + 1);
    assert.equal(useVisualizationStore.getState().metrics.candidatePoolCount, 20);

    // advancedRerankerActive change propagates.
    useVisualizationStore.getState().syncExecution({
      architectureId: "advanced",
      executionId: "advanced-run-1",
      isRunning: false,
      events: baseEvents,
      metrics: { ...baseMetrics, candidatePoolCount: 20, advancedRerankerActive: false },
    });
    assert.equal(notifications, afterBase + 2);
    assert.equal(useVisualizationStore.getState().metrics.advancedRerankerActive, false);

    // rankChangesSummary.promoted change propagates.
    useVisualizationStore.getState().syncExecution({
      architectureId: "advanced",
      executionId: "advanced-run-1",
      isRunning: false,
      events: baseEvents,
      metrics: {
        ...baseMetrics,
        candidatePoolCount: 20,
        advancedRerankerActive: false,
        rankChangesSummary: { ...baseMetrics.rankChangesSummary, promoted: 4 },
      },
    });
    assert.equal(notifications, afterBase + 3);
    assert.equal(useVisualizationStore.getState().metrics.rankChangesSummary.promoted, 4);
  } finally {
    unsubscribe();
  }
});

test("static regression check: Naive RAG 3D remains untouched", () => {
  const naivePlan = buildVisualizationPlan("naive", { rendererMode: "3d" });
  assert.equal(naivePlan.source, "naive-3d");
  assert.equal(naivePlan.metadata.isSample3dTopology, false);
  assert.equal(naivePlan.nodes.length, 9);
  assert.equal(naivePlan.edges.length, 9);

  const embeddingNodes = naivePlan.nodes.filter((n) => n.category === "embedding");
  assert.equal(embeddingNodes.length, 1);
  assert.equal(embeddingNodes[0].id, "embedding_model");
  assert.equal(embeddingNodes[0].lane, "shared");
});
