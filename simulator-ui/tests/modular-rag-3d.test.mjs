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
  BGE_RERANKER_MODEL_ID,
  buildModularDemoSteps,
  buildModularRag3dNodes,
  buildVisualizationPlan,
  DEFAULT_EMBEDDING_MODEL_ID,
  DEFAULT_MODULAR_PLAN_CONFIG,
  deriveNodeStatuses,
  getActiveNodeIdsForStep,
  getModular2dTo3dEdgeMap,
  getModular2dTo3dNodeMap,
  JINA_RERANKER_MODEL_ID,
  MINILM_EMBEDDING_MODEL_ID,
  MODULAR_3D_TO_2D_EDGE_MAP,
  MODULAR_3D_TO_2D_NODE_MAP,
  MODULAR_BAY_LABELS,
  MODULAR_RAG_CAMERA_PRESETS,
  MODULAR_RETRIEVER_NODE_ID,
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

function makeModularResponse(overrides = {}) {
  return {
    strategy: "modular",
    strategy_name: "Modular RAG",
    query: "What file does PEP 518 specify for declaring build-system requirements?",
    answer: "PEP 518 specifies pyproject.toml.",
    retrieval_latency_ms: 52.4,
    total_latency_ms: 284.7,
    context_chars: 1120,
    context_tokens_approx: 280,
    retrieved_chunks: [
      { chunk_id: "c1" },
      { chunk_id: "c2" },
      { chunk_id: "c3" },
      { chunk_id: "c4" },
    ],
    citations: [
      { index: 1, doc_id: "pep-518", section: "Specification", excerpt: "..." },
      { index: 2, doc_id: "pep-518", section: "Rationale", excerpt: "..." },
    ],
    trace: [
      {
        step: "corpus",
        node: "corpus_loader",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Loaded demo_peps (Docling max_tokens=480)",
        latency_ms: 14.5,
        metadata: {},
      },
      {
        step: "query_transform",
        node: "skip_transform",
        iteration: 0,
        status: "skipped",
        decision: null,
        detail: "query_transform=none",
        latency_ms: 0.0,
        metadata: {},
      },
      {
        step: "retrieve",
        node: "hybrid_rrf",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Retrieved 4 chunks",
        latency_ms: 52.4,
        metadata: {},
      },
      {
        step: "rerank",
        node: "skip_rerank",
        iteration: 0,
        status: "skipped",
        decision: null,
        detail: "reranker=none",
        latency_ms: 0.0,
        metadata: {},
      },
      {
        step: "context_builder",
        node: "standard",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Built standard context",
        latency_ms: 0.0,
        metadata: {},
      },
      {
        step: "generate",
        node: "generator",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Generated grounded answer",
        latency_ms: 217.8,
        metadata: {},
      },
    ],
    before_after: null,
    provider_used: "groq",
    model_used: "openai/gpt-oss-120b",
    retriever_mode: "hybrid_rrf",
    usage: {
      llm_calls: 1,
      input_tokens: 810,
      output_tokens: 95,
      total_tokens: 905,
      estimated_cost_usd: null,
    },
    metrics: {
      available: true,
      recall_at_k: 0.75,
      mrr: 1.0,
      ndcg_at_k: 0.85,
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

test("Modular RAG 3D default topology is a 13-node / 15-edge acyclic DAG across 6 bays", () => {
  const plan = buildVisualizationPlan("modular", { rendererMode: "3d" });

  assert.equal(plan.architectureId, "modular");
  assert.equal(plan.source, "modular-3d");
  assert.equal(plan.metadata.isSample3dTopology, false);
  assert.equal(plan.executionSource, "static");
  assert.equal(plan.nodes.length, 13);
  assert.equal(plan.edges.length, 15);

  const expectedBays = [
    "ingestion",
    "embedding",
    "query",
    "retrieval",
    "reranking",
    "context_generation",
  ];
  assert.deepEqual(Object.keys(MODULAR_BAY_LABELS).sort(), expectedBays.sort());

  const groupsSeen = new Set();
  const degreeById = new Map(plan.nodes.map((n) => [n.id, 0]));
  for (const node of plan.nodes) {
    assert.equal(node.metadata?.isModularNode, true);
    groupsSeen.add(node.metadata?.moduleGroup);
    assert.equal(node.position3d.length, 3);
    assert.ok(
      node.position3d.every((v) => Number.isFinite(v)),
      `Non-finite 3D coordinate on ${node.id}`
    );
  }
  assert.deepEqual([...groupsSeen].sort(), expectedBays.sort());

  for (const edge of plan.edges) {
    assert.equal(edge.directional, true, `Edge ${edge.id} must be directional`);
    degreeById.set(edge.source, (degreeById.get(edge.source) ?? 0) + 1);
    degreeById.set(edge.target, (degreeById.get(edge.target) ?? 0) + 1);
  }
  for (const [id, degree] of degreeById.entries()) {
    assert.ok(degree >= 1, `Orphan node detected: ${id}`);
  }

  assertAcyclicDag(plan.nodes, plan.edges);
});

test("Modular RAG 3D reacts to retriever, queryTransform, reranker, contextBuilder, and corpus/model config", () => {
  // 1. Retriever bay switching across dense, mmr, and hybrid_rrf
  for (const retriever of ["dense", "mmr", "hybrid_rrf"]) {
    const plan = buildVisualizationPlan("modular", {
      rendererMode: "3d",
      modularConfig: { retriever },
    });
    const byId = Object.fromEntries(plan.nodes.map((n) => [n.id, n]));
    const edgesById = Object.fromEntries(plan.edges.map((e) => [e.id, e]));
    const activeSlotId = MODULAR_RETRIEVER_NODE_ID[retriever];
    const allSlots = ["dense_retriever", "mmr_retriever", "hybrid_retriever"];

    for (const slotId of allSlots) {
      const slot = byId[slotId];
      if (slotId === activeSlotId) {
        assert.equal(slot.metadata.enabled, true);
        assert.equal(slot.metadata.isSelectedRetriever, true);
        assert.deepEqual(slot.matchSteps, ["retrieve"]);
        assert.equal(edgesById[`query_transform->${slotId}`].active, true);
        assert.equal(edgesById[`query_transform->${slotId}`].dashed, false);
      } else {
        assert.equal(slot.metadata.enabled, false);
        assert.equal(slot.metadata.isSelectedRetriever, false);
        assert.deepEqual(slot.matchSteps, []);
        assert.equal(edgesById[`query_transform->${slotId}`].active, false);
        assert.equal(edgesById[`query_transform->${slotId}`].dashed, true);
      }
    }
    assert.equal(edgesById["vector_store->retriever"].target, activeSlotId);
    assert.equal(edgesById["retriever_bypass->context_builder"].source, activeSlotId);
  }

  // 2. Query transform: none vs rewrite / decompose / hyde
  const noneTxPlan = buildVisualizationPlan("modular", {
    rendererMode: "3d",
    modularConfig: { queryTransform: "none" },
  });
  const noneTxNode = noneTxPlan.nodes.find((n) => n.id === "query_transform");
  assert.equal(noneTxNode.metadata.enabled, false);
  assert.equal(noneTxNode.metadata.configStatus, "disabled");

  for (const queryTransform of ["rewrite", "decompose", "hyde"]) {
    const txPlan = buildVisualizationPlan("modular", {
      rendererMode: "3d",
      modularConfig: { queryTransform },
    });
    const txNode = txPlan.nodes.find((n) => n.id === "query_transform");
    assert.equal(txNode.metadata.enabled, true);
    assert.equal(txNode.metadata.configStatus, "configured");
    assert.match(txNode.configSummary["Active Mode"], new RegExp(queryTransform));
  }

  // 3. Reranker: none vs jina experimental vs bge configured
  const rerankNonePlan = buildVisualizationPlan("modular", {
    rendererMode: "3d",
    modularConfig: { retriever: "dense", reranker: "none", topK: 5 },
  });
  const rerankNoneNode = rerankNonePlan.nodes.find((n) => n.id === "reranker");
  const rerankNoneEdges = Object.fromEntries(rerankNonePlan.edges.map((e) => [e.id, e]));
  assert.equal(rerankNoneNode.metadata.enabled, false);
  assert.equal(rerankNoneNode.metadata.configStatus, "disabled");
  assert.equal(rerankNoneEdges["retriever_bypass->context_builder"].active, true);
  assert.equal(
    rerankNoneEdges["retriever_bypass->context_builder"].metadata.isBypassActive,
    true
  );
  assert.equal(rerankNoneEdges["retriever_bypass->context_builder"].label, "Bypass (Top-5)");
  assert.equal(rerankNoneEdges["reranker->context_builder"].active, false);
  assert.equal(rerankNoneEdges["dense_retriever->reranker"].active, false);

  const rerankJinaPlan = buildVisualizationPlan("modular", {
    rendererMode: "3d",
    modularConfig: {
      retriever: "mmr",
      reranker: JINA_RERANKER_MODEL_ID,
      candidateK: 14,
      topK: 4,
    },
  });
  const rerankJinaNode = rerankJinaPlan.nodes.find((n) => n.id === "reranker");
  const rerankJinaEdges = Object.fromEntries(rerankJinaPlan.edges.map((e) => [e.id, e]));
  assert.equal(rerankJinaNode.metadata.enabled, true);
  assert.equal(rerankJinaNode.metadata.experimental, true);
  assert.equal(rerankJinaNode.metadata.configStatus, "experimental");
  assert.equal(rerankJinaEdges["mmr_retriever->reranker"].active, true);
  assert.equal(rerankJinaEdges["mmr_retriever->reranker"].label, "Pool (K=14)");
  assert.equal(rerankJinaEdges["reranker->context_builder"].active, true);
  assert.equal(rerankJinaEdges["retriever_bypass->context_builder"].active, false);
  assert.equal(
    rerankJinaEdges["retriever_bypass->context_builder"].metadata.isBypassActive,
    false
  );

  const rerankBgePlan = buildVisualizationPlan("modular", {
    rendererMode: "3d",
    modularConfig: {
      retriever: "hybrid_rrf",
      reranker: BGE_RERANKER_MODEL_ID,
    },
  });
  const rerankBgeNode = rerankBgePlan.nodes.find((n) => n.id === "reranker");
  assert.equal(rerankBgeNode.metadata.enabled, true);
  assert.equal(rerankBgeNode.metadata.experimental, false);
  assert.equal(rerankBgeNode.metadata.configStatus, "configured");

  // 4. Context builder modes
  for (const [mode, expectedSublabel] of [
    ["standard", "Standard Passages"],
    ["compressed", "Extractive Compress"],
    ["neighbor_window", "Neighbor Window ±1"],
  ]) {
    const ctxPlan = buildVisualizationPlan("modular", {
      rendererMode: "3d",
      modularConfig: { contextBuilder: mode },
    });
    const ctxNode = ctxPlan.nodes.find((n) => n.id === "context_builder");
    assert.equal(ctxNode.sublabel, expectedSublabel);
    assert.match(ctxNode.configSummary["Active Mode"], new RegExp(mode));
  }

  // 5. Embedding model, corpus mode, chunk max tokens, provider, model, compatibility warnings
  const customCfgPlan = buildVisualizationPlan("modular", {
    rendererMode: "3d",
    modularConfig: {
      embeddingModel: MINILM_EMBEDDING_MODEL_ID,
      corpusMode: "custom",
      chunkMaxTokens: 256,
      provider: "openai",
      model: "gpt-4o-mini",
      compatibilityWarnings: ["Synthetic compatibility warning for QA"],
    },
  });
  const customNodes = Object.fromEntries(customCfgPlan.nodes.map((n) => [n.id, n]));
  assert.equal(customNodes.corpus_loader.sublabel, "custom");
  assert.equal(customNodes.corpus_loader.metadata.configStatus, "configured");
  assert.equal(customNodes.document_chunker.sublabel, "char-split (~1024ch)");
  assert.equal(customNodes.document_chunker.metadata.configStatus, "configured");
  assert.equal(customNodes.embedding_model.sublabel, "MiniLM-L6");
  assert.equal(customNodes.embedding_model.metadata.configStatus, "configured");
  assert.equal(customNodes.embedding_model.configSummary["Qrels Available"], "No (bge-small-en-v1.5 only)");
  assert.equal(customNodes.llm.sublabel, "gpt-4o-mini");
  assert.equal(customNodes.llm.configSummary["Provider"], "openai (configured)");
  assert.equal(customNodes.llm.configSummary["Model"], "gpt-4o-mini (configured)");
  assert.deepEqual(customCfgPlan.modularConfig.compatibilityWarnings, [
    "Synthetic compatibility warning for QA",
  ]);
  // Default embedding baseline check
  const defaultEmbedPlan = buildVisualizationPlan("modular", {
    rendererMode: "3d",
    modularConfig: { embeddingModel: DEFAULT_EMBEDDING_MODEL_ID },
  });
  assert.equal(
    defaultEmbedPlan.nodes.find((n) => n.id === "embedding_model").metadata.configStatus,
    "default"
  );
});

test("bidirectional 2D <-> 3D node and edge mappings resolve all 13 nodes and 15 edges with zero silent drops", () => {
  const mod2d = buildVisualizationPlan("modular", { rendererMode: "2d" });
  const mod3dDefault = buildVisualizationPlan("modular", { rendererMode: "3d" });

  assert.equal(mod2d.nodes.length, 5);
  assert.equal(mod3dDefault.nodes.length, 13);
  assert.equal(Object.keys(MODULAR_3D_TO_2D_NODE_MAP).length, 13);
  assert.equal(mod2d.edges.length, 4);
  assert.equal(mod3dDefault.edges.length, 15);
  assert.equal(Object.keys(MODULAR_3D_TO_2D_EDGE_MAP).length, 15);

  // Every 3D node -> valid 2D node
  for (const node of mod3dDefault.nodes) {
    const resolved = resolveSelectedNodeId(mod2d, node.id);
    assert.ok(resolved, `3D node ${node.id} did not map to 2D`);
    assert.equal(resolved, MODULAR_3D_TO_2D_NODE_MAP[node.id]);
    assert.ok(mod2d.nodes.some((n) => n.id === resolved));
  }

  // Every 3D edge -> valid 2D edge
  for (const edge of mod3dDefault.edges) {
    const resolved = resolveSelectedEdgeId(mod2d, edge.id);
    assert.ok(resolved, `3D edge ${edge.id} did not map to 2D`);
    assert.equal(resolved, MODULAR_3D_TO_2D_EDGE_MAP[edge.id]);
    assert.ok(mod2d.edges.some((e) => e.id === resolved));
  }

  // Every 2D node & edge dynamically resolves to the active retriever/reranker 3D IDs
  for (const cfg of [
    { retriever: "dense", reranker: "none" },
    { retriever: "mmr", reranker: JINA_RERANKER_MODEL_ID },
    { retriever: "hybrid_rrf", reranker: BGE_RERANKER_MODEL_ID },
  ]) {
    const plan3d = buildVisualizationPlan("modular", {
      rendererMode: "3d",
      modularConfig: cfg,
    });
    const nodeMap = getModular2dTo3dNodeMap(cfg);
    const edgeMap = getModular2dTo3dEdgeMap(cfg);

    for (const node of mod2d.nodes) {
      const resolved = resolveSelectedNodeId(plan3d, node.id);
      assert.equal(resolved, nodeMap[node.id]);
      assert.ok(plan3d.nodes.some((n) => n.id === resolved));
    }
    for (const edge of mod2d.edges) {
      const resolved = resolveSelectedEdgeId(plan3d, edge.id);
      assert.equal(resolved, edgeMap[edge.id]);
      assert.ok(plan3d.edges.some((e) => e.id === resolved));
    }
  }

  assert.equal(resolveSelectedNodeId(mod3dDefault, "missing-node"), null);
  assert.equal(resolveSelectedNodeId(mod2d, null), null);
  assert.equal(resolveSelectedEdgeId(mod3dDefault, "missing->edge"), null);
  assert.equal(resolveSelectedEdgeId(mod2d, null), null);
});

test("Modular RAG camera presets and config-reactive demo steps reference only valid IDs", () => {
  const expectedPresets = [
    "full",
    "ingestion",
    "embedding",
    "query",
    "retrieval",
    "reranking",
    "contextGen",
  ];
  assert.deepEqual(
    Object.keys(MODULAR_RAG_CAMERA_PRESETS).sort(),
    expectedPresets.sort()
  );
  for (const key of expectedPresets) {
    const preset = MODULAR_RAG_CAMERA_PRESETS[key];
    assert.equal(preset.position.length, 3);
    assert.equal(preset.target.length, 3);
    assert.ok(preset.position.every((v) => Number.isFinite(v)));
    assert.ok(preset.target.every((v) => Number.isFinite(v)));
  }

  const combos = [
    { retriever: "dense", queryTransform: "none", reranker: "none", contextBuilder: "standard" },
    { retriever: "mmr", queryTransform: "rewrite", reranker: JINA_RERANKER_MODEL_ID, contextBuilder: "compressed" },
    { retriever: "hybrid_rrf", queryTransform: "decompose", reranker: BGE_RERANKER_MODEL_ID, contextBuilder: "neighbor_window" },
  ];

  for (const cfg of combos) {
    const plan = buildVisualizationPlan("modular", {
      rendererMode: "3d",
      modularConfig: cfg,
    });
    const nodeIds = new Set(plan.nodes.map((n) => n.id));
    const edgeIds = new Set(plan.edges.map((e) => e.id));
    const steps = buildModularDemoSteps(cfg);
    assert.equal(steps.length, 8);
    for (const step of steps) {
      assert.ok(step.activeNodeIds.length > 0);
      assert.ok(step.activeEdgeIds.length > 0);
      for (const id of step.activeNodeIds) {
        assert.ok(nodeIds.has(id), `Unknown demo node ID ${id} for ${cfg.retriever}`);
      }
      for (const id of step.activeEdgeIds) {
        assert.ok(edgeIds.has(id), `Unknown demo edge ID ${id} for ${cfg.retriever}`);
      }
    }
  }
});

test("execution-source integrity and deriveNodeStatuses never mark inactive retriever slots", () => {
  const trace = [
    {
      step: "corpus",
      node: "corpus_loader",
      iteration: 0,
      status: "completed",
      decision: null,
      detail: "ok",
      latency_ms: 11.2,
      metadata: {},
    },
    {
      step: "query_transform",
      node: "skip_transform",
      iteration: 0,
      status: "skipped",
      decision: null,
      detail: "none",
      latency_ms: 0,
      metadata: {},
    },
    {
      step: "retrieve",
      node: "dense",
      iteration: 0,
      status: "completed",
      decision: null,
      detail: "ok",
      latency_ms: 41.0,
      metadata: {},
    },
    {
      step: "rerank",
      node: "jina",
      iteration: 0,
      status: "fallback",
      decision: "fallback",
      detail: "fallback to unreranked",
      latency_ms: 0,
      metadata: {},
    },
    {
      step: "context_builder",
      node: "standard",
      iteration: 0,
      status: "completed",
      decision: null,
      detail: "ok",
      latency_ms: 0,
      metadata: {},
    },
    {
      step: "generate",
      node: "generator",
      iteration: 0,
      status: "completed",
      decision: null,
      detail: "ok",
      latency_ms: 190.5,
      metadata: {},
    },
  ];

  const modularConfig = {
    retriever: "dense",
    queryTransform: "none",
    reranker: JINA_RERANKER_MODEL_ID,
  };

  // Static and demo modes suppress all node execution statuses.
  for (const executionSource of ["static", "demo"]) {
    const plan = buildVisualizationPlan("modular", {
      rendererMode: "3d",
      executionSource,
      modularConfig,
      trace,
    });
    assert.ok(plan.nodes.every((n) => n.status === undefined));
  }

  // Real mode maps events and leaves inactive retriever slots (mmr, hybrid) strictly undefined.
  const realPlan = buildVisualizationPlan("modular", {
    rendererMode: "3d",
    executionSource: "real",
    modularConfig,
    trace,
  });
  const byId = Object.fromEntries(realPlan.nodes.map((n) => [n.id, n]));
  assert.equal(byId.corpus_loader.status, "completed");
  assert.equal(byId.document_chunker.status, "completed");
  assert.equal(byId.query_transform.status, "skipped");
  assert.equal(byId.embedding_model.status, "completed");
  assert.equal(byId.vector_store.status, "completed");
  assert.equal(byId.user_query.status, "completed");
  assert.equal(byId.dense_retriever.status, "completed");
  assert.equal(byId.mmr_retriever.status, undefined);
  assert.equal(byId.hybrid_retriever.status, undefined);
  assert.equal(byId.reranker.status, "fallback");
  assert.equal(byId.context_builder.status, "completed");
  assert.equal(byId.llm.status, "completed");
  assert.equal(byId.answer.status, "completed");

  // Query transform completed + rerank skipped + rerank completed variants
  const activeTxTrace = trace.map((ev) => {
    if (ev.step === "query_transform") return { ...ev, status: "completed", latency_ms: 88.3 };
    if (ev.step === "rerank") return { ...ev, status: "skipped" };
    return ev;
  });
  const activeTxPlan = buildVisualizationPlan("modular", {
    rendererMode: "3d",
    executionSource: "real",
    modularConfig: { retriever: "mmr", queryTransform: "rewrite", reranker: "none" },
    trace: activeTxTrace,
  });
  const activeById = Object.fromEntries(activeTxPlan.nodes.map((n) => [n.id, n]));
  assert.equal(activeById.query_transform.status, "completed");
  assert.equal(activeById.reranker.status, "skipped");
  assert.equal(activeById.mmr_retriever.status, "completed");
  assert.equal(activeById.dense_retriever.status, undefined);
  assert.equal(activeById.hybrid_retriever.status, undefined);

  // Step cap and active node IDs align
  const partialStatuses = deriveNodeStatuses(realPlan.nodes, trace, 2);
  assert.equal(partialStatuses.dense_retriever, "completed");
  assert.equal(partialStatuses.mmr_retriever, undefined);
  assert.equal(partialStatuses.reranker, undefined);
  assert.deepEqual(getActiveNodeIdsForStep(realPlan.nodes, trace, 2), [
    "embedding_model",
    "vector_store",
    "user_query",
    "dense_retriever",
  ]);
});

test("toMetricsSnapshot reports honest Modular RAG stage telemetry and nulls unavailable fields", () => {
  const skippedTxSnap = toMetricsSnapshot(makeModularResponse());
  assert.equal(skippedTxSnap.corpusLatencyMs, 14.5);
  assert.equal(skippedTxSnap.queryTransformLatencyMs, null);
  assert.equal(skippedTxSnap.generateLatencyMs, 217.8);
  assert.equal(skippedTxSnap.candidatePoolCount, null);
  assert.equal(skippedTxSnap.rerankerLatencyMs, null);
  assert.equal(skippedTxSnap.keywordCandidatesCount, null);
  assert.equal(skippedTxSnap.semanticCandidatesCount, null);

  const activeTxWithRerankSnap = toMetricsSnapshot(
    makeModularResponse({
      trace: [
        {
          step: "corpus",
          node: "corpus_loader",
          iteration: 0,
          status: "completed",
          decision: null,
          detail: "ok",
          latency_ms: 19.2,
          metadata: {},
        },
        {
          step: "query_transform",
          node: "rewrite",
          iteration: 0,
          status: "completed",
          decision: null,
          detail: "ok",
          latency_ms: 76.4,
          metadata: {},
        },
        {
          step: "rerank",
          node: "jina",
          iteration: 0,
          status: "completed",
          decision: null,
          detail: "ok",
          latency_ms: 0,
          metadata: {},
        },
        {
          step: "generate",
          node: "generator",
          iteration: 0,
          status: "completed",
          decision: null,
          detail: "ok",
          latency_ms: 245.1,
          metadata: {},
        },
      ],
      before_after: {
        candidate_method: "hybrid_rrf",
        final_method: "fastembed_rerank",
        candidates: Array.from({ length: 12 }, (_, idx) => ({
          chunk_id: `c${idx + 1}`,
          rank: idx + 1,
          score: null,
        })),
        reranked: Array.from({ length: 4 }, (_, idx) => ({
          chunk_id: `c${idx + 1}`,
          rank: idx + 1,
          score: 0.9 - idx * 0.1,
        })),
        comparisons: [],
      },
    })
  );

  assert.equal(activeTxWithRerankSnap.corpusLatencyMs, 19.2);
  assert.equal(activeTxWithRerankSnap.queryTransformLatencyMs, 76.4);
  assert.equal(activeTxWithRerankSnap.generateLatencyMs, 245.1);
  assert.equal(activeTxWithRerankSnap.candidatePoolCount, 12);
  assert.equal(activeTxWithRerankSnap.rerankedCount, 4);
  assert.equal(activeTxWithRerankSnap.rerankerLatencyMs, null);
  assert.equal(activeTxWithRerankSnap.keywordCandidatesCount, null);
  assert.equal(activeTxWithRerankSnap.semanticCandidatesCount, null);
});

test("useVisualizationStore preserves Modular RAG continuity across 2D <-> 3D, demo playback, reset, and syncExecution", () => {
  resetStore();

  useVisualizationStore.getState().setArchitectureId("modular");
  useVisualizationStore.getState().setExecutionSource("demo");
  useVisualizationStore.getState().setDemoStepIndex(4);
  useVisualizationStore.getState().setSelected({ type: "node", id: "reranker" });

  useVisualizationStore.getState().setRendererMode("3d");
  useVisualizationStore.getState().setRendererMode("2d");
  useVisualizationStore.getState().setRendererMode("3d");

  assert.equal(useVisualizationStore.getState().executionSource, "demo");
  assert.equal(useVisualizationStore.getState().demoStepIndex, 4);
  assert.deepEqual(useVisualizationStore.getState().selected, {
    type: "node",
    id: "reranker",
  });

  // Switching modular -> naive resets demo -> static and clears selection
  useVisualizationStore.getState().setArchitectureId("naive");
  assert.equal(useVisualizationStore.getState().executionSource, "static");
  assert.equal(useVisualizationStore.getState().demoStepIndex, -1);
  assert.equal(useVisualizationStore.getState().selected, null);

  // Return to modular and verify syncExecution updates metrics including corpus/transform latency
  useVisualizationStore.getState().setArchitectureId("modular");
  const baseResp = makeModularResponse();
  const baseMetrics = toMetricsSnapshot(baseResp);

  let notifications = 0;
  const unsubscribe = useVisualizationStore.subscribe(() => {
    notifications += 1;
  });

  try {
    useVisualizationStore.getState().syncExecution({
      architectureId: "modular",
      executionId: "mod-run-1",
      isRunning: false,
      events: baseResp.trace,
      metrics: baseMetrics,
    });
    const afterBase = notifications;
    assert.equal(useVisualizationStore.getState().executionSource, "real");
    assert.equal(useVisualizationStore.getState().metrics.corpusLatencyMs, 14.5);

    // Duplicate sync is idempotent
    useVisualizationStore.getState().syncExecution({
      architectureId: "modular",
      executionId: "mod-run-1",
      isRunning: false,
      events: baseResp.trace,
      metrics: baseMetrics,
    });
    assert.equal(notifications, afterBase);

    // queryTransformLatencyMs change propagates cleanly
    useVisualizationStore.getState().syncExecution({
      architectureId: "modular",
      executionId: "mod-run-1",
      isRunning: false,
      events: baseResp.trace,
      metrics: { ...baseMetrics, queryTransformLatencyMs: 63.4 },
    });
    assert.equal(notifications, afterBase + 1);
    assert.equal(useVisualizationStore.getState().metrics.queryTransformLatencyMs, 63.4);

    // Switching architectures after an errored/cancelled run (no executionId/events/metrics) resets real -> static
    useVisualizationStore.getState().syncExecution({
      architectureId: "modular",
      executionId: null,
      isRunning: true,
      events: [],
      metrics: null,
    });
    assert.equal(useVisualizationStore.getState().executionSource, "real");
    useVisualizationStore.getState().syncExecution({
      architectureId: "modular",
      executionId: null,
      isRunning: false,
      events: [],
      metrics: null,
    });
    assert.equal(useVisualizationStore.getState().executionSource, "real");
    useVisualizationStore.getState().setArchitectureId("naive");
    assert.equal(useVisualizationStore.getState().executionSource, "static");
  } finally {
    unsubscribe();
  }
});

test("regression check: Naive RAG 3D (9 nodes/9 edges) and Advanced RAG 3D (11 nodes/12 edges) unchanged", () => {
  const defaultNodes = buildModularRag3dNodes(DEFAULT_MODULAR_PLAN_CONFIG);
  const defaultLlm = defaultNodes.find((n) => n.id === "llm");
  assert.equal(defaultLlm.metadata.configStatus, "default");
  assert.equal(defaultLlm.configSummary.Provider, "auto (default)");
  assert.equal(defaultLlm.configSummary.Model, "provider default");

  const naivePlan = buildVisualizationPlan("naive", { rendererMode: "3d" });
  assert.equal(naivePlan.source, "naive-3d");
  assert.equal(naivePlan.nodes.length, 9);
  assert.equal(naivePlan.edges.length, 9);

  const advPlan = buildVisualizationPlan("advanced", { rendererMode: "3d" });
  assert.equal(advPlan.source, "advanced-3d");
  assert.equal(advPlan.nodes.length, 11);
  assert.equal(advPlan.edges.length, 12);
});
