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
  ARCHITECTURE_LAYOUTS_2D,
  CATEGORY_COLORS,
  NAIVE_2D_TO_3D_EDGE_MAP,
  NAIVE_2D_TO_3D_NODE_MAP,
  NAIVE_3D_TO_2D_EDGE_MAP,
  NAIVE_3D_TO_2D_NODE_MAP,
  NAIVE_RAG_CAMERA_PRESETS,
  NAIVE_RAG_DEMO_STEPS,
  buildExecutionId,
  buildVisualizationPlan,
  clearWebGLSupportCache,
  computeBounds3d,
  computeDefaultCameraPreset,
  deriveNodeStatuses,
  detectWebGLSupport,
  disposeObject3DResources,
  getActiveNodeIdsForStep,
  getCategoryColor,
  getConnectedEdgeIds,
  getNeighborNodeIds,
  getStatusColor,
  resolveSelectedEdgeId,
  resolveSelectedNodeId,
  toMetricsSnapshot,
} = await import("../src/app/playground/visualization/plans.ts");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UI_ROOT = path.resolve(__dirname, "..");

const STRATEGIES = ["naive", "advanced", "modular", "graph", "agentic"];

test("all 5 architectures build valid 2D and 3D VisualizationPlans from shared topology", () => {
  for (const id of STRATEGIES) {
    const plan2d = buildVisualizationPlan(id, { rendererMode: "2d" });
    const plan3d = buildVisualizationPlan(id, { rendererMode: "3d" });

    assert.equal(plan2d.architectureId, id);
    assert.equal(plan3d.architectureId, id);
    assert.ok(plan2d.nodes.length >= 4);
    assert.ok(plan2d.edges.length >= 3);
    assert.ok(plan3d.nodes.length >= 4);
    assert.ok(plan3d.edges.length >= 3);
    assert.equal(plan2d.canvas2d.width, ARCHITECTURE_LAYOUTS_2D[id].width);
    assert.equal(plan2d.canvas2d.height, ARCHITECTURE_LAYOUTS_2D[id].height);

    // Every edge must point to existing nodes and be directional.
    for (const plan of [plan2d, plan3d]) {
      const nodeIds = new Set(plan.nodes.map((n) => n.id));
      for (const edge of plan.edges) {
        assert.equal(edge.directional, true);
        assert.ok(nodeIds.has(edge.source), `Missing source ${edge.source} in ${id}`);
        assert.ok(nodeIds.has(edge.target), `Missing target ${edge.target} in ${id}`);
      }
      for (const node of plan.nodes) {
        assert.equal(node.position3d.length, 3);
        assert.ok(node.position3d.every((v) => Number.isFinite(v)));
      }
    }
  }
});

test("naive 3D topology exposes two-lane 9-node / 9-edge DAG with ONE shared Embedding Model", () => {
  const plan = buildVisualizationPlan("naive", { rendererMode: "3d" });
  assert.equal(plan.source, "naive-3d");
  assert.equal(plan.metadata.isSample3dTopology, false);
  assert.equal(plan.executionSource, "static");
  assert.equal(plan.nodes.length, 9);
  assert.equal(plan.edges.length, 9);

  assert.deepEqual(
    plan.nodes.map((n) => n.label),
    [
      "Document Loader",
      "Document Chunking",
      "Vector Database",
      "Embedding Model",
      "User Query",
      "Similarity Search",
      "Context Assembly",
      "LLM",
      "Generated Answer",
    ]
  );

  // Exactly ONE shared Embedding Model node with dual responsibilities
  const embeddingNodes = plan.nodes.filter((n) => n.category === "embedding");
  assert.equal(embeddingNodes.length, 1);
  const shared = embeddingNodes[0];
  assert.equal(shared.id, "embedding_model");
  assert.equal(shared.lane, "shared");
  assert.ok(Array.isArray(shared.responsibilities) && shared.responsibilities.length >= 2);
  assert.ok(shared.responsibilities.some((r) => /document/i.test(r)));
  assert.ok(shared.responsibilities.some((r) => /query/i.test(r)));

  // Converging edges: chunking + user_query -> embedding_model -> vector_db + retriever
  const incomingToEmbed = plan.edges
    .filter((e) => e.target === "embedding_model")
    .map((e) => e.source)
    .sort();
  const outgoingFromEmbed = plan.edges
    .filter((e) => e.source === "embedding_model")
    .map((e) => e.target)
    .sort();
  assert.deepEqual(incomingToEmbed, ["chunking", "user_query"]);
  assert.deepEqual(outgoingFromEmbed, ["retriever", "vector_db"]);

  // Vector Database is a storage dependency read by Similarity Search, NOT after query embedding sequentially
  const incomingToRetriever = plan.edges
    .filter((e) => e.target === "retriever")
    .map((e) => e.source)
    .sort();
  assert.deepEqual(incomingToRetriever, ["embedding_model", "vector_db"]);

  // Static mode must NOT assign fake execution statuses even if caller passes a trace
  const staticPlan = buildVisualizationPlan("naive", {
    rendererMode: "3d",
    executionSource: "static",
    trace: [
      { step: "corpus", node: "load", iteration: 0, status: "completed", decision: null, detail: "ok", latency_ms: 10, metadata: {} },
    ],
  });
  assert.ok(staticPlan.nodes.every((n) => n.status === undefined));

  // Demo steps and camera presets reference only valid node and edge IDs
  const nodeIds = new Set(plan.nodes.map((n) => n.id));
  const edgeIds = new Set(plan.edges.map((e) => e.id));
  assert.equal(NAIVE_RAG_DEMO_STEPS.length, 9);
  for (const step of NAIVE_RAG_DEMO_STEPS) {
    for (const id of step.activeNodeIds) assert.ok(nodeIds.has(id), `Unknown demo node ${id}`);
    for (const id of step.activeEdgeIds) assert.ok(edgeIds.has(id), `Unknown demo edge ${id}`);
  }
  for (const preset of Object.values(NAIVE_RAG_CAMERA_PRESETS)) {
    assert.ok(preset.position.every((n) => Number.isFinite(n)));
    assert.ok(preset.target.every((n) => Number.isFinite(n)));
  }
});

test("bidirectional node selection mapping preserves selection across 2D and 3D", () => {
  const naive2d = buildVisualizationPlan("naive", { rendererMode: "2d" });
  const naive3d = buildVisualizationPlan("naive", { rendererMode: "3d" });

  // 2D -> 3D covers all 4 2D nodes
  assert.equal(Object.keys(NAIVE_2D_TO_3D_NODE_MAP).length, naive2d.nodes.length);
  for (const [id2d, id3d] of Object.entries(NAIVE_2D_TO_3D_NODE_MAP)) {
    assert.equal(resolveSelectedNodeId(naive3d, id2d), id3d);
  }
  // 3D -> 2D covers all 9 3D nodes (zero silent drops)
  assert.equal(Object.keys(NAIVE_3D_TO_2D_NODE_MAP).length, naive3d.nodes.length);
  for (const [id3d, id2d] of Object.entries(NAIVE_3D_TO_2D_NODE_MAP)) {
    assert.equal(resolveSelectedNodeId(naive2d, id3d), id2d);
  }
  // Dedicated Agentic 3D topology maps 2D IDs <-> backend node identifiers
  const agentic2d = buildVisualizationPlan("agentic", { rendererMode: "2d" });
  const agentic3d = buildVisualizationPlan("agentic", { rendererMode: "3d" });
  assert.equal(resolveSelectedNodeId(agentic3d, "grade"), "grade_evidence");
  assert.equal(resolveSelectedNodeId(agentic2d, "grade_evidence"), "grade");
  // Unknown node ID returns null safely
  assert.equal(resolveSelectedNodeId(naive3d, "nonexistent"), null);
  assert.equal(resolveSelectedNodeId(naive3d, null), null);
});

test("bidirectional edge selection mapping preserves edge selection across 2D and 3D", () => {
  const naive2d = buildVisualizationPlan("naive", { rendererMode: "2d" });
  const naive3d = buildVisualizationPlan("naive", { rendererMode: "3d" });

  assert.equal(Object.keys(NAIVE_2D_TO_3D_EDGE_MAP).length, naive2d.edges.length);
  for (const [e2d, e3d] of Object.entries(NAIVE_2D_TO_3D_EDGE_MAP)) {
    assert.equal(resolveSelectedEdgeId(naive3d, e2d), e3d);
  }
  assert.equal(Object.keys(NAIVE_3D_TO_2D_EDGE_MAP).length, naive3d.edges.length);
  for (const [e3d, e2d] of Object.entries(NAIVE_3D_TO_2D_EDGE_MAP)) {
    assert.equal(resolveSelectedEdgeId(naive2d, e3d), e2d);
  }
  const agentic2d = buildVisualizationPlan("agentic", { rendererMode: "2d" });
  const agentic3d = buildVisualizationPlan("agentic", { rendererMode: "3d" });
  const firstAgenticEdgeId = agentic2d.edges[0].id;
  assert.equal(
    resolveSelectedEdgeId(agentic3d, firstAgenticEdgeId),
    "analyze->direct_answer"
  );
  assert.equal(
    resolveSelectedEdgeId(agentic2d, "analyze->direct_answer"),
    firstAgenticEdgeId
  );
  assert.equal(resolveSelectedEdgeId(naive3d, "missing-edge"), null);
  assert.equal(resolveSelectedEdgeId(naive3d, null), null);
});

test("deriveNodeStatuses and getActiveNodeIdsForStep stay synchronized across 2D and 3D", () => {
  const trace = [
    { step: "corpus", node: "load", iteration: 0, status: "completed", decision: null, detail: "ok", latency_ms: 12, metadata: {} },
    { step: "retrieve", node: "qdrant", iteration: 0, status: "retried", decision: "retry", detail: "retry", latency_ms: 35, metadata: {} },
    { step: "generate", node: "llm", iteration: 0, status: "completed", decision: null, detail: "done", latency_ms: 210, metadata: {} },
  ];

  const naive2d = buildVisualizationPlan("naive", { rendererMode: "2d", trace });
  const naive3d = buildVisualizationPlan("naive", { rendererMode: "3d", trace });

  assert.equal(naive2d.nodes.find((n) => n.id === "corpus").status, "completed");
  assert.equal(naive2d.nodes.find((n) => n.id === "embed").status, "retried");
  assert.equal(naive2d.nodes.find((n) => n.id === "generate").status, "completed");

  assert.equal(naive3d.nodes.find((n) => n.id === "documents").status, "completed");
  assert.equal(naive3d.nodes.find((n) => n.id === "vector_db").status, "retried");
  assert.equal(naive3d.nodes.find((n) => n.id === "llm").status, "completed");

  // Respect playback step index cap
  const partialStatuses = deriveNodeStatuses(naive3d.nodes, trace, 0);
  assert.equal(partialStatuses.documents, "completed");
  assert.equal(partialStatuses.vector_db, undefined);
  assert.equal(partialStatuses.llm, undefined);

  assert.deepEqual(getActiveNodeIdsForStep(naive3d.nodes, trace, 1), [
    "vector_db",
    "embedding_model",
    "user_query",
    "retriever",
    "prompt_context",
  ]);
  assert.deepEqual(getActiveNodeIdsForStep(naive3d.nodes, trace, -1), []);
});

test("connected edge highlighting and neighbor lookups work for selected nodes", () => {
  const plan = buildVisualizationPlan("naive", { rendererMode: "3d" });
  const edges = getConnectedEdgeIds(plan.edges, "vector_db");
  const neighbors = getNeighborNodeIds(plan.edges, "vector_db");

  assert.deepEqual(Array.from(edges).sort(), [
    "embedding_model->vector_db",
    "vector_db->retriever",
  ]);
  assert.deepEqual(Array.from(neighbors).sort(), ["embedding_model", "retriever"]);
  assert.equal(getConnectedEdgeIds(plan.edges, null).size, 0);
});

test("modular config overrides flow into shared VisualizationPlan sublabels", () => {
  const modularConfig = {
    retriever: "hybrid_rrf",
    queryTransform: "decompose",
    reranker: "none",
    contextBuilder: "compressed",
    model: "openai/gpt-oss-20b",
  };

  const plan2d = buildVisualizationPlan("modular", {
    rendererMode: "2d",
    modularConfig,
  });
  assert.equal(plan2d.source, "playground-layout");
  assert.equal(plan2d.nodes.length, 5);
  const byId2d = Object.fromEntries(plan2d.nodes.map((n) => [n.id, n]));
  assert.equal(byId2d.tx.sublabel, "decompose");
  assert.equal(byId2d.ret.sublabel, "hybrid_rrf");
  assert.equal(byId2d.rr.sublabel, "disabled (none)");
  assert.equal(byId2d.ctx.sublabel, "compressed");
  assert.equal(byId2d.gen.sublabel, "gpt-oss-20b");

  const plan3d = buildVisualizationPlan("modular", {
    rendererMode: "3d",
    modularConfig,
  });
  assert.equal(plan3d.source, "modular-3d");
  assert.equal(plan3d.nodes.length, 13);
  const byId3d = Object.fromEntries(plan3d.nodes.map((n) => [n.id, n]));
  assert.equal(byId3d.query_transform.sublabel, "Decompose (≤3)");
  assert.equal(byId3d.hybrid_retriever.sublabel, "ACTIVE · d=0.5");
  assert.equal(byId3d.reranker.sublabel, "OFF (bypassed)");
  assert.equal(byId3d.context_builder.sublabel, "Extractive Compress");
  assert.equal(byId3d.llm.sublabel, "gpt-oss-20b");
});

test("3D bounds and default camera preset frame the scene with finite coordinates", () => {
  const plan = buildVisualizationPlan("naive", { rendererMode: "3d" });
  const bounds = computeBounds3d(plan.nodes);
  assert.ok(bounds.radius > 4);
  assert.equal(bounds.center[0], 0.75);

  const preset = computeDefaultCameraPreset(plan.nodes);
  assert.ok(preset.position.every((n) => Number.isFinite(n)));
  assert.ok(preset.target.every((n) => Number.isFinite(n)));
  assert.ok(preset.position[2] > bounds.max[2]);
  assert.ok(preset.position[1] > bounds.center[1]);

  // Empty node list fallback stays safe
  const emptyBounds = computeBounds3d([]);
  assert.equal(emptyBounds.radius, 5);
});

test("category and status palettes match visual design specification", () => {
  assert.equal(getCategoryColor("retrieval"), CATEGORY_COLORS.retrieval);
  assert.equal(getCategoryColor("ai"), "#a855f7");
  assert.equal(getStatusColor("completed"), "#10b981");
  assert.equal(getStatusColor("skipped"), "#f59e0b");
  assert.equal(getStatusColor("error"), "#ef4444");
  assert.equal(getStatusColor(undefined), null);
});

test("metrics snapshot and execution ID derive strictly from real response data", () => {
  assert.equal(toMetricsSnapshot(null), null);
  assert.equal(buildExecutionId(null), null);

  const fakeResponse = {
    strategy: "naive",
    query: "What is PEP 518?",
    retrieval_latency_ms: 42.5,
    total_latency_ms: 210.0,
    context_chars: 1200,
    context_tokens_approx: 300,
    retrieved_chunks: [{ chunk_id: "c1" }, { chunk_id: "c2" }],
    trace: [{ step: "retrieve" }, { step: "generate" }],
    usage: { llm_calls: 1, total_tokens: 450, estimated_cost_usd: null },
    metrics: { available: true, recall_at_k: 0.75, mrr: 1.0, ndcg_at_k: 0.85, k: 4 },
  };
  const snap = toMetricsSnapshot(fakeResponse);
  assert.equal(snap.chunksCount, 2);
  assert.equal(snap.totalLatencyMs, 210);
  assert.equal(snap.estimatedCostUsd, null);
  assert.equal(snap.recallAtK, 0.75);
  assert.match(buildExecutionId(fakeResponse), /^naive-[0-9a-f]+$/);

  // Full query hashing distinguishes queries that share the same 24-char prefix.
  const samePrefixA = { ...fakeResponse, query: "What does PEP 518 say about build-system A?" };
  const samePrefixB = { ...fakeResponse, query: "What does PEP 518 say about build-system B?" };
  assert.notEqual(buildExecutionId(samePrefixA), buildExecutionId(samePrefixB));
});

test("detectWebGLSupport fails safely outside browser and releases probe context when available", () => {
  clearWebGLSupportCache();
  const nodeResult = detectWebGLSupport();
  assert.equal(nodeResult.supported, false);
  assert.equal(typeof nodeResult.reason, "string");

  // Simulate browser with WebGL2 + WEBGL_lose_context extension
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  let getContextCalls = 0;
  let loseContextCalls = 0;
  try {
    globalThis.window = {};
    globalThis.document = {
      createElement() {
        return {
          getContext() {
            getContextCalls += 1;
            return {
              getExtension(name) {
                if (name === "WEBGL_lose_context") {
                  return {
                    loseContext() {
                      loseContextCalls += 1;
                    },
                  };
                }
                return null;
              },
            };
          },
        };
      },
    };
    clearWebGLSupportCache();
    assert.deepEqual(detectWebGLSupport(), { supported: true });
    assert.equal(getContextCalls, 1);
    assert.equal(loseContextCalls, 1);
    // Second call uses cache without allocating another WebGL context
    assert.deepEqual(detectWebGLSupport(), { supported: true });
    assert.equal(getContextCalls, 1);
    // forceRefresh re-probes and still releases the context
    assert.deepEqual(detectWebGLSupport({ forceRefresh: true }), { supported: true });
    assert.equal(getContextCalls, 2);
    assert.equal(loseContextCalls, 2);
  } finally {
    clearWebGLSupportCache();
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
    if (origDocument === undefined) delete globalThis.document;
    else globalThis.document = origDocument;
  }
});

test("disposeObject3DResources disposes geometries and single/array materials cleanly", () => {
  let disposed = 0;
  const makeDisposable = () => ({
    dispose() {
      disposed += 1;
    },
  });
  const fakeRoot = {
    traverse(cb) {
      cb({ geometry: makeDisposable(), material: makeDisposable() });
      cb({ geometry: makeDisposable(), material: [makeDisposable(), makeDisposable()] });
      cb({});
    },
  };
  assert.equal(disposeObject3DResources(null), 0);
  assert.equal(disposeObject3DResources(fakeRoot), 5);
  assert.equal(disposed, 5);
});

test("renderer toggle, lazy loading, error boundary, and Zustand store contracts are intact", () => {
  const rendererSrc = fs.readFileSync(
    path.join(UI_ROOT, "src/app/playground/components/architecture-renderer.tsx"),
    "utf8"
  );
  const viewportSrc = fs.readFileSync(
    path.join(UI_ROOT, "src/app/playground/components/three/scene-3d-viewport.tsx"),
    "utf8"
  );
  const edgeSrc = fs.readFileSync(
    path.join(UI_ROOT, "src/app/playground/components/three/rag-edge-3d.tsx"),
    "utf8"
  );
  const sceneSrc = fs.readFileSync(
    path.join(UI_ROOT, "src/app/playground/components/three/rag-scene-3d.tsx"),
    "utf8"
  );
  const workspaceSrc = fs.readFileSync(
    path.join(UI_ROOT, "src/app/playground/components/playground-workspace.tsx"),
    "utf8"
  );

  // Lazy-loaded 3D viewport with SSR disabled and outer error boundary
  assert.match(rendererSrc, /dynamic\(/);
  assert.match(rendererSrc, /ssr:\s*false/);
  assert.match(rendererSrc, /<Scene3DErrorBoundary/);
  assert.match(rendererSrc, /2D View/);
  assert.match(rendererSrc, /3D View/);

  // WebGL probe, accessible region, context restoration, and declarative StrictMode-safe TubeGeometry
  assert.match(viewportSrc, /role="region"/);
  assert.match(viewportSrc, /detectWebGLSupport\(\)/);
  assert.match(viewportSrc, /Reset Camera/);
  assert.match(viewportSrc, /Fit Scene/);
  assert.match(edgeSrc, /<tubeGeometry /);
  assert.match(sceneSrc, /removeEventListener\("webglcontextlost"/);
  assert.match(sceneSrc, /removeEventListener\("webglcontextrestored"/);

  // Playground workspace delegates to ArchitectureRenderer without importing Three.js
  assert.match(workspaceSrc, /<ArchitectureRenderer/);
  assert.equal(/from\s+["']three["']/.test(workspaceSrc), false);
});

test("Zustand visualization store preserves state across repeated 2D <-> 3D toggles", async () => {
  const { useVisualizationStore } = await import(
    "../src/app/stores/playground/visualization-store.ts"
  );

  // Reset to initial baseline state
  useVisualizationStore.setState({
    rendererMode: "2d",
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

  // 1. Default mode is 2D
  assert.equal(useVisualizationStore.getState().rendererMode, "2d");

  // 2. Sync execution + select component + set playback + set camera state
  const events = [
    { step: "corpus", node: "load", iteration: 0, status: "completed", decision: null, detail: "ok", latency_ms: 10, metadata: {} },
    { step: "retrieve", node: "qdrant", iteration: 0, status: "completed", decision: null, detail: "ok", latency_ms: 30, metadata: {} },
    { step: "generate", node: "llm", iteration: 0, status: "completed", decision: null, detail: "ok", latency_ms: 120, metadata: {} },
  ];
  const metrics = {
    retrievalLatencyMs: 30,
    totalLatencyMs: 160,
    contextChars: 800,
    contextTokensApprox: 200,
    chunksCount: 4,
    llmCalls: 1,
    totalTokens: 320,
    estimatedCostUsd: null,
    recallAtK: 0.75,
    mrr: 1.0,
    ndcgAtK: 0.85,
    k: 4,
    metricsAvailable: true,
  };

  let notifications = 0;
  const unsubscribe = useVisualizationStore.subscribe(() => {
    notifications += 1;
  });

  useVisualizationStore.getState().syncExecution({
    architectureId: "naive",
    executionId: "naive-abc123",
    isRunning: false,
    events,
    metrics,
  });
  const afterFirstSync = notifications;

  // Idempotent sync must NOT trigger duplicate notifications
  useVisualizationStore.getState().syncExecution({
    architectureId: "naive",
    executionId: "naive-abc123",
    isRunning: false,
    events,
    metrics,
  });
  assert.equal(notifications, afterFirstSync);

  // Updated metrics for the same executionId MUST propagate
  const updatedMetrics = { ...metrics, recallAtK: 1.0 };
  useVisualizationStore.getState().syncExecution({
    architectureId: "naive",
    executionId: "naive-abc123",
    isRunning: false,
    events,
    metrics: updatedMetrics,
  });
  assert.equal(notifications, afterFirstSync + 1);
  assert.equal(useVisualizationStore.getState().metrics.recallAtK, 1.0);

  // Restore original metrics for subsequent equality assertion
  useVisualizationStore.getState().syncExecution({
    architectureId: "naive",
    executionId: "naive-abc123",
    isRunning: false,
    events,
    metrics,
  });

  useVisualizationStore.getState().setSelected({ type: "node", id: "embed" });
  useVisualizationStore.getState().setPlayback({ status: "paused", stepIndex: 1 });
  useVisualizationStore.getState().setCameraState("naive", {
    position: [2, 5, 14],
    target: [0, 0, 0],
  });

  // 3. Repeatedly toggle 2D <-> 3D (20 cycles) and verify zero state drift
  for (let i = 0; i < 20; i += 1) {
    useVisualizationStore.getState().setRendererMode("3d");
    assert.equal(useVisualizationStore.getState().rendererMode, "3d");
    useVisualizationStore.getState().setRendererMode("2d");
    assert.equal(useVisualizationStore.getState().rendererMode, "2d");
  }

  const finalState = useVisualizationStore.getState();
  assert.equal(finalState.architectureId, "naive");
  assert.equal(finalState.executionId, "naive-abc123");
  assert.equal(finalState.events.length, 3);
  assert.deepEqual(finalState.selected, { type: "node", id: "embed" });
  assert.equal(finalState.playback.status, "paused");
  assert.equal(finalState.playback.stepIndex, 1);
  assert.deepEqual(finalState.metrics, metrics);
  assert.deepEqual(finalState.cameraStates.naive, {
    position: [2, 5, 14],
    target: [0, 0, 0],
  });

  // 4. Switching architecture clears selection while preserving camera state for previous architecture
  useVisualizationStore.getState().setArchitectureId("agentic");
  assert.equal(useVisualizationStore.getState().selected, null);
  assert.deepEqual(useVisualizationStore.getState().cameraStates.naive, {
    position: [2, 5, 14],
    target: [0, 0, 0],
  });

  // 5. Fallback error persists when falling back to 2D and clears on retry ("3d") or explicit dismiss
  useVisualizationStore.getState().setWebglError("WebGL unavailable");
  useVisualizationStore.getState().setRendererMode("2d");
  assert.equal(useVisualizationStore.getState().webglError, "WebGL unavailable");
  useVisualizationStore.getState().setRendererMode("3d");
  assert.equal(useVisualizationStore.getState().webglError, null);
  useVisualizationStore.getState().setWebglError("Context lost");
  useVisualizationStore.getState().setRendererMode("2d");
  assert.equal(useVisualizationStore.getState().webglError, "Context lost");
  useVisualizationStore.getState().setWebglError(null);
  assert.equal(useVisualizationStore.getState().webglError, null);

  // 6. clearHoveredNodeId only clears if the leaving node matches active hover
  useVisualizationStore.getState().setHoveredNodeId("vector_db");
  useVisualizationStore.getState().clearHoveredNodeId("embedding");
  assert.equal(useVisualizationStore.getState().hoveredNodeId, "vector_db");
  useVisualizationStore.getState().clearHoveredNodeId("vector_db");
  assert.equal(useVisualizationStore.getState().hoveredNodeId, null);

  // 7. syncExecution propagates omitted metrics fields and same-length event status changes
  const beforeExtraSync = notifications;
  useVisualizationStore.getState().syncExecution({
    architectureId: "agentic",
    executionId: "agentic-sync1",
    isRunning: false,
    events,
    metrics,
  });
  assert.equal(notifications, beforeExtraSync + 1);

  useVisualizationStore.getState().syncExecution({
    architectureId: "agentic",
    executionId: "agentic-sync1",
    isRunning: false,
    events,
    metrics: { ...metrics, retrievalLatencyMs: 55 },
  });
  assert.equal(notifications, beforeExtraSync + 2);
  assert.equal(useVisualizationStore.getState().metrics.retrievalLatencyMs, 55);

  const changedEvents = events.map((ev, idx) =>
    idx === 1 ? { ...ev, status: "retried" } : ev
  );
  useVisualizationStore.getState().syncExecution({
    architectureId: "agentic",
    executionId: "agentic-sync1",
    isRunning: false,
    events: changedEvents,
    metrics: { ...metrics, retrievalLatencyMs: 55 },
  });
  assert.equal(notifications, beforeExtraSync + 3);
  assert.equal(useVisualizationStore.getState().events[1].status, "retried");

  // 8. executionSource ("static" | "demo" | "real") stays synchronized across 2D <-> 3D toggles on naive
  //    and resets demo -> static when switching away to non-naive strategies (no leaked demo state).
  useVisualizationStore.getState().setArchitectureId("naive");
  assert.equal(useVisualizationStore.getState().executionSource, "real");
  useVisualizationStore.getState().setExecutionSource("demo");
  useVisualizationStore.getState().setDemoStepIndex(4);
  assert.equal(useVisualizationStore.getState().executionSource, "demo");
  assert.equal(useVisualizationStore.getState().demoStepIndex, 4);
  useVisualizationStore.getState().setRendererMode("3d");
  useVisualizationStore.getState().setRendererMode("2d");
  assert.equal(useVisualizationStore.getState().executionSource, "demo");
  assert.equal(useVisualizationStore.getState().demoStepIndex, 4);
  // Real execution events/metrics remain intact and never overwritten by demo mode
  assert.equal(useVisualizationStore.getState().metrics.retrievalLatencyMs, 55);
  assert.equal(useVisualizationStore.getState().events.length, 3);
  // Switching to a non-naive strategy clears demo mode back to static
  useVisualizationStore.getState().setArchitectureId("agentic");
  assert.equal(useVisualizationStore.getState().executionSource, "static");
  assert.equal(useVisualizationStore.getState().demoStepIndex, -1);

  // 9. Running -> failed/cancelled first run (no events, null executionId) exits "playing" back to "idle"
  useVisualizationStore.setState({
    rendererMode: "3d",
    architectureId: "naive",
    executionSource: "demo",
    demoStepIndex: 3,
    executionId: null,
    isRunning: false,
    events: [],
    metrics: null,
    playback: { status: "idle", stepIndex: -1, totalSteps: 0, speed: 1 },
  });
  useVisualizationStore.getState().syncExecution({
    architectureId: "naive",
    executionId: null,
    isRunning: true,
    events: [],
    metrics: null,
  });
  assert.equal(useVisualizationStore.getState().executionSource, "real");
  assert.equal(useVisualizationStore.getState().demoStepIndex, -1);
  assert.equal(useVisualizationStore.getState().playback.status, "playing");

  useVisualizationStore.getState().syncExecution({
    architectureId: "naive",
    executionId: null,
    isRunning: false,
    events: [],
    metrics: null,
  });
  assert.equal(useVisualizationStore.getState().isRunning, false);
  assert.equal(useVisualizationStore.getState().playback.status, "idle");
  assert.equal(useVisualizationStore.getState().playback.stepIndex, -1);

  unsubscribe();
});

test("toMetricsSnapshot preserves extended real token, provider, and qrels-reason metadata", () => {
  const realShape = {
    strategy: "naive",
    query: "What file name and file format does PEP 518 specify?",
    retrieval_latency_ms: 13.99,
    total_latency_ms: 21514.93,
    context_chars: 3552,
    context_tokens_approx: 888,
    retrieved_chunks: [{ chunk_id: "c1" }, { chunk_id: "c2" }, { chunk_id: "c3" }, { chunk_id: "c4" }],
    trace: [{ step: "corpus" }, { step: "retrieve" }, { step: "generate" }],
    provider_used: "groq",
    model_used: "openai/gpt-oss-120b",
    retriever_mode: "dense",
    usage: {
      llm_calls: 1,
      input_tokens: 1028,
      output_tokens: 129,
      total_tokens: 1157,
      estimated_cost_usd: null,
    },
    metrics: {
      available: false,
      reason: "Demo PEP subset (5 docs) cannot be scored fairly against full-corpus qrels; switch to All PEPs.",
      recall_at_k: null,
      mrr: null,
      ndcg_at_k: null,
      k: 4,
    },
  };
  const snap = toMetricsSnapshot(realShape);
  assert.equal(snap.inputTokens, 1028);
  assert.equal(snap.outputTokens, 129);
  assert.equal(snap.totalTokens, 1157);
  assert.equal(snap.providerUsed, "groq");
  assert.equal(snap.modelUsed, "openai/gpt-oss-120b");
  assert.equal(snap.retrieverMode, "dense");
  assert.equal(snap.metricsAvailable, false);
  assert.match(snap.metricsReason, /Demo PEP subset/);
});
