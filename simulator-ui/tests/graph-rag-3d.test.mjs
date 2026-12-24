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
  buildGraphDemoSteps,
  buildGraphRag3dEdges,
  buildGraphRag3dNodes,
  buildVisualizationPlan,
  colorForGraphEntityType,
  computeDeterministicGraphLayout3d,
  DEFAULT_GRAPH_PLAN_CONFIG,
  DEMO_GRAPH_PAYLOAD,
  deriveNodeStatuses,
  filterGraphElements,
  getGraphEdgeKey,
  GRAPH_2D_TO_3D_EDGE_MAP,
  GRAPH_2D_TO_3D_NODE_MAP,
  GRAPH_3D_TO_2D_EDGE_MAP,
  GRAPH_3D_TO_2D_NODE_MAP,
  GRAPH_KG_ARENA_CENTER,
  GRAPH_RAG_CAMERA_PRESETS,
  normalizeGraphConfig,
  parseDocIdsFromChunkIds,
  resolveSelectedEdgeId,
  resolveSelectedNodeId,
  STATIC_GRAPH_PREVIEW_PAYLOAD,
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

function minPairwiseDistance(positions) {
  const entries = Object.entries(positions);
  let minDist = Infinity;
  let minPair = null;
  for (let i = 0; i < entries.length; i += 1) {
    const [idA, a] = entries[i];
    for (let j = i + 1; j < entries.length; j += 1) {
      const [idB, b] = entries[j];
      const dist = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (dist < minDist) {
        minDist = dist;
        minPair = [idA, idB];
      }
    }
  }
  return { minDist, minPair };
}

function makeSyntheticGraphPayload(nodeCount, edgeCount, matchedCount = 2, traversedCount = 8) {
  const types = ["DOCUMENT", "SPEC", "FILE", "SYMBOL", "CONCEPT", "ORGANIZATION"];
  const relations = ["SPECIFIES_FILE", "MENTIONS", "REFERENCES", "USES"];
  const nodes = [];
  for (let i = 0; i < nodeCount; i += 1) {
    const matched = i < matchedCount;
    const traversed = i < matchedCount + traversedCount;
    nodes.push({
      id: `entity_${String(i).padStart(2, "0")}`,
      label: `Entity ${i}`,
      type: types[i % types.length],
      description: `Synthetic node ${i} for layout & performance verification`,
      chunk_ids: [`pep-${String(500 + (i % 5))}#00${(i % 4) + 1}`],
      matched,
      traversed,
      degree: 0,
    });
  }

  const edges = [];
  const seen = new Set();
  for (let i = 0; i < edgeCount; i += 1) {
    const srcIdx = i % nodeCount;
    const dstIdx = (srcIdx + 1 + Math.floor(i / nodeCount)) % nodeCount;
    const relation = relations[i % relations.length];
    const source = nodes[srcIdx].id;
    const target = nodes[dstIdx].id;
    const key = `${source}::${relation}::${target}`;
    if (source === target || seen.has(key)) continue;
    seen.add(key);
    nodes[srcIdx].degree += 1;
    nodes[dstIdx].degree += 1;
    edges.push({
      source,
      target,
      relation,
      weight: 0.5 + (i % 5) * 0.1,
      evidence: `Evidence for ${key}`,
      chunk_ids: [`pep-0518#00${(i % 3) + 1}`],
      traversed: srcIdx < matchedCount + traversedCount && dstIdx < matchedCount + traversedCount,
    });
  }

  return {
    cache_key: `synth_${nodeCount}_${edgeCount}`,
    cache_hit: false,
    extractor: "heuristic",
    model_used: null,
    chunks_indexed: 12,
    total_nodes: nodes.length,
    total_edges: edges.length,
    matched_node_ids: nodes.filter((n) => n.matched).map((n) => n.id),
    traversed_node_ids: nodes.filter((n) => n.traversed).map((n) => n.id),
    nodes,
    edges,
    query_entities: nodes.slice(0, matchedCount).map((n) => n.label),
  };
}

function makeGraphResponse(overrides = {}) {
  return {
    strategy: "graph",
    strategy_name: "Graph RAG",
    query: "Which configuration file does PEP 518 specify?",
    answer: "PEP 518 specifies pyproject.toml.",
    retrieval_latency_ms: 42.3,
    total_latency_ms: 295.8,
    context_chars: 980,
    context_tokens_approx: 245,
    retrieved_chunks: [{ chunk_id: "pep-0518#001" }, { chunk_id: "pep-0518#002" }],
    citations: [
      { index: 1, doc_id: "pep-0518", section: "Specification", excerpt: "..." },
    ],
    trace: [
      {
        step: "corpus",
        node: "corpus_loader",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Loaded 8 chunks from demo_peps",
        latency_ms: 11.4,
        metadata: {},
      },
      {
        step: "graph_index",
        node: "graph_cache",
        iteration: 0,
        status: "skipped",
        decision: "cache_hit",
        detail: "Loaded cached NetworkX DiGraph",
        latency_ms: 0.0,
        metadata: { cache_hit: true },
      },
      {
        step: "graph_traverse",
        node: "bfs_traversal",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Matched 2 seeds, traversed 10 nodes",
        latency_ms: 30.9,
        metadata: {},
      },
      {
        step: "hybrid_backfill",
        node: "skip_backfill",
        iteration: 0,
        status: "skipped",
        decision: null,
        detail: "Skipped hybrid backfill",
        latency_ms: 0.0,
        metadata: {},
      },
      {
        step: "generate",
        node: "generator",
        iteration: 0,
        status: "completed",
        decision: null,
        detail: "Generated answer from triples + chunks",
        latency_ms: 253.5,
        metadata: {},
      },
    ],
    before_after: null,
    graph: DEMO_GRAPH_PAYLOAD,
    provider_used: "groq",
    model_used: "openai/gpt-oss-120b",
    retriever_mode: "graph_bfs",
    usage: {
      llm_calls: 1,
      input_tokens: 720,
      output_tokens: 85,
      total_tokens: 805,
      estimated_cost_usd: null,
    },
    metrics: {
      available: true,
      recall_at_k: 0.75,
      mrr: 1.0,
      ndcg_at_k: 0.88,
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

test("1. Graph RAG 3D stage topology: 10 nodes, 10 directional edges, acyclic DAG, zero orphans, lane Z separation", () => {
  const plan = buildVisualizationPlan("graph", { rendererMode: "3d" });

  assert.equal(plan.architectureId, "graph");
  assert.equal(plan.source, "graph-3d");
  assert.equal(plan.metadata.isSample3dTopology, false);
  assert.equal(plan.executionSource, "static");
  assert.equal(plan.nodes.length, 10);
  assert.equal(plan.edges.length, 10);

  const byId = Object.fromEntries(plan.nodes.map((n) => [n.id, n]));
  const degreeById = new Map(plan.nodes.map((n) => [n.id, 0]));

  for (const node of plan.nodes) {
    assert.equal(node.metadata?.isGraphStage, true);
    assert.equal(node.position3d.length, 3);
    assert.ok(
      node.position3d.every((v) => Number.isFinite(v)),
      `Non-finite 3D coordinate on ${node.id}`
    );
  }

  // Offline Construction lane (z = -6.8)
  for (const id of ["corpus_loader", "kg_extractor", "kg_store"]) {
    assert.equal(byId[id].position3d[2], -6.8, `${id} must sit on z = -6.8`);
    assert.equal(byId[id].metadata?.stageGroup, "construction");
  }

  // Online Query Retrieval lane (z = +6.8)
  for (const id of ["user_query", "entity_matcher", "bfs_traversal"]) {
    assert.equal(byId[id].position3d[2], 6.8, `${id} must sit on z = +6.8`);
    assert.equal(byId[id].metadata?.stageGroup, "retrieval");
  }

  // Convergence & generation nodes
  assert.equal(byId.hybrid_backfill.position3d[2], 4.4);
  for (const id of ["context_assembly", "llm", "answer"]) {
    assert.equal(byId[id].position3d[2], 0.0);
    assert.equal(byId[id].metadata?.stageGroup, "convergence");
  }

  for (const edge of plan.edges) {
    assert.equal(edge.directional, true, `Edge ${edge.id} must be directional`);
    degreeById.set(edge.source, (degreeById.get(edge.source) ?? 0) + 1);
    degreeById.set(edge.target, (degreeById.get(edge.target) ?? 0) + 1);
  }
  for (const [id, degree] of degreeById.entries()) {
    assert.ok(degree >= 1, `Orphan stage node detected: ${id}`);
  }

  assertAcyclicDag(plan.nodes, plan.edges);
});

test("2. Graph RAG 3D config-reactive behavior across extractor, maxChunks, hops, maxNodes, hybridBackfill, corpusMode, topK, provider, model", () => {
  // Default normalization + clamping check
  const clamped = normalizeGraphConfig({
    extractor: "heuristic",
    maxChunks: 999,
    hops: 0,
    maxNodes: 200,
    hybridBackfill: false,
    corpusMode: "qdrant",
    topK: 0,
    provider: "auto",
    model: "default",
  });
  assert.equal(clamped.extractor, "heuristic");
  assert.equal(clamped.maxChunks, 24);
  assert.equal(clamped.hops, 1);
  assert.equal(clamped.maxNodes, 60);
  assert.equal(clamped.hybridBackfill, false);
  assert.equal(clamped.corpusMode, "qdrant");
  assert.equal(clamped.topK, 1);
  assert.equal(clamped.provider, "");
  assert.equal(clamped.model, "");

  // LLM + hybridBackfill ON
  const llmPlan = buildVisualizationPlan("graph", {
    rendererMode: "3d",
    graphConfig: {
      extractor: "llm",
      maxChunks: 16,
      hops: 2,
      maxNodes: 32,
      hybridBackfill: true,
      corpusMode: "demo_peps",
      topK: 6,
      provider: "groq",
      model: "llama-3.3-70b-versatile",
    },
  });
  const llmNodes = Object.fromEntries(llmPlan.nodes.map((n) => [n.id, n]));
  const llmEdges = Object.fromEntries(llmPlan.edges.map((e) => [e.id, e]));

  assert.equal(llmNodes.corpus_loader.sublabel, "16 chunks max");
  assert.equal(llmNodes.corpus_loader.configSummary["Corpus Mode"], "demo_peps");
  assert.equal(llmNodes.corpus_loader.configSummary["Max Chunks"], "16 chunks");
  assert.equal(llmNodes.kg_extractor.sublabel, "LLM Structured");
  assert.equal(llmNodes.kg_extractor.configSummary.Extractor, "llm (structured output)");
  assert.equal(llmNodes.kg_extractor.configSummary["LLM Model"], "llama-3.3-70b-versatile");
  assert.equal(llmNodes.user_query.configSummary["Top K"], "6 supporting chunks");
  assert.equal(llmNodes.user_query.configSummary.Provider, "groq");
  assert.equal(llmNodes.entity_matcher.configSummary["Query NER"], "LLM + lexical overlap");
  assert.equal(llmNodes.bfs_traversal.sublabel, "2-hop · max 32");
  assert.equal(llmNodes.bfs_traversal.configSummary["Hop Depth"], "2 hops");
  assert.equal(llmNodes.bfs_traversal.configSummary["Max Nodes"], "32 nodes");
  assert.equal(llmNodes.hybrid_backfill.sublabel, "RRF fallback ON");
  assert.equal(llmNodes.hybrid_backfill.metadata.enabled, true);
  assert.equal(llmNodes.context_assembly.sublabel, "Top-15 triples + 6 chunks");
  assert.equal(llmNodes.llm.sublabel, "llama-3.3-70b-versatile");
  assert.equal(llmNodes.llm.configSummary.Provider, "groq");
  assert.equal(llmNodes.llm.configSummary.Model, "llama-3.3-70b-versatile");

  assert.equal(llmEdges["corpus_loader->kg_extractor"].label, "16 chunks");
  assert.equal(llmEdges["kg_extractor->kg_store"].label, "LLM Triples");
  assert.equal(llmEdges["bfs_traversal->context_assembly"].label, "2-Hop Subgraph");
  assert.equal(llmEdges["bfs_traversal->hybrid_backfill"].active, true);
  assert.equal(llmEdges["bfs_traversal->hybrid_backfill"].dashed, false);
  assert.equal(llmEdges["bfs_traversal->hybrid_backfill"].label, "If < top_k");
  assert.equal(llmEdges["hybrid_backfill->context_assembly"].active, true);
  assert.equal(llmEdges["hybrid_backfill->context_assembly"].dashed, false);
  assert.equal(llmEdges["hybrid_backfill->context_assembly"].label, "RRF Passages");

  // Heuristic + hybridBackfill OFF + qdrant fallback corpus display
  const heuristicPlan = buildVisualizationPlan("graph", {
    rendererMode: "3d",
    graphConfig: {
      extractor: "heuristic",
      maxChunks: 10,
      hops: 3,
      maxNodes: 25,
      hybridBackfill: false,
      corpusMode: "qdrant",
      topK: 4,
      provider: "openai",
      model: "gpt-4o-mini",
    },
  });
  const hNodes = Object.fromEntries(heuristicPlan.nodes.map((n) => [n.id, n]));
  const hEdges = Object.fromEntries(heuristicPlan.edges.map((e) => [e.id, e]));

  assert.equal(hNodes.corpus_loader.configSummary["Corpus Mode"], "demo_peps (fallback)");
  assert.equal(hNodes.kg_extractor.sublabel, "Heuristic Regex");
  assert.equal(hNodes.kg_extractor.configSummary.Extractor, "heuristic (zero-quota regex)");
  assert.equal(hNodes.kg_extractor.configSummary["LLM Model"], "Not used (heuristic)");
  assert.equal(hNodes.entity_matcher.configSummary["Query NER"], "Lexical token overlap");
  assert.equal(hNodes.bfs_traversal.sublabel, "3-hop · max 25");
  assert.equal(hNodes.hybrid_backfill.sublabel, "Disabled (OFF)");
  assert.equal(hNodes.hybrid_backfill.metadata.enabled, false);
  assert.equal(hNodes.hybrid_backfill.configSummary["Hybrid Backfill"], "Disabled (OFF)");

  assert.equal(hEdges["kg_extractor->kg_store"].label, "Regex Triples");
  assert.equal(hEdges["bfs_traversal->hybrid_backfill"].active, false);
  assert.equal(hEdges["bfs_traversal->hybrid_backfill"].dashed, true);
  assert.equal(hEdges["bfs_traversal->hybrid_backfill"].label, "Backfill OFF");
  assert.equal(hEdges["hybrid_backfill->context_assembly"].active, false);
  assert.equal(hEdges["hybrid_backfill->context_assembly"].dashed, true);
  assert.equal(hEdges["hybrid_backfill->context_assembly"].label, "Bypassed");

  // Default constants exported properly
  assert.equal(DEFAULT_GRAPH_PLAN_CONFIG.extractor, "llm");
  assert.equal(buildGraphRag3dNodes().length, 10);
  assert.equal(buildGraphRag3dEdges().length, 10);
});

test("3. Bidirectional 2D <-> 3D stage mappings resolve all 5 2D nodes / 4 edges and 10 3D nodes / 10 edges with zero silent drops", () => {
  const graph2d = buildVisualizationPlan("graph", { rendererMode: "2d" });
  const graph3d = buildVisualizationPlan("graph", { rendererMode: "3d" });

  assert.equal(ARCHITECTURE_LAYOUTS_2D.graph.nodes.length, 5);
  assert.equal(graph2d.nodes.length, 5);
  assert.equal(graph2d.edges.length, 4);
  assert.equal(graph3d.nodes.length, 10);
  assert.equal(graph3d.edges.length, 10);

  assert.equal(Object.keys(GRAPH_2D_TO_3D_NODE_MAP).length, 5);
  assert.equal(Object.keys(GRAPH_3D_TO_2D_NODE_MAP).length, 10);
  assert.equal(Object.keys(GRAPH_2D_TO_3D_EDGE_MAP).length, 4);
  assert.equal(Object.keys(GRAPH_3D_TO_2D_EDGE_MAP).length, 10);

  for (const node2d of graph2d.nodes) {
    const resolved = resolveSelectedNodeId(graph3d, node2d.id);
    assert.ok(resolved, `2D node ${node2d.id} failed to map to 3D`);
    assert.equal(resolved, GRAPH_2D_TO_3D_NODE_MAP[node2d.id]);
    assert.ok(graph3d.nodes.some((n) => n.id === resolved));
  }

  for (const node3d of graph3d.nodes) {
    const resolved = resolveSelectedNodeId(graph2d, node3d.id);
    assert.ok(resolved, `3D node ${node3d.id} failed to map to 2D`);
    assert.equal(resolved, GRAPH_3D_TO_2D_NODE_MAP[node3d.id]);
    assert.ok(graph2d.nodes.some((n) => n.id === resolved));
  }

  for (const edge2d of graph2d.edges) {
    const resolved = resolveSelectedEdgeId(graph3d, edge2d.id);
    assert.ok(resolved, `2D edge ${edge2d.id} failed to map to 3D`);
    assert.equal(resolved, GRAPH_2D_TO_3D_EDGE_MAP[edge2d.id]);
    assert.ok(graph3d.edges.some((e) => e.id === resolved));
  }

  for (const edge3d of graph3d.edges) {
    const resolved = resolveSelectedEdgeId(graph2d, edge3d.id);
    assert.ok(resolved, `3D edge ${edge3d.id} failed to map to 2D`);
    assert.equal(resolved, GRAPH_3D_TO_2D_EDGE_MAP[edge3d.id]);
    assert.ok(graph2d.edges.some((e) => e.id === resolved));
  }

  assert.equal(resolveSelectedNodeId(graph3d, "nonexistent_node"), null);
  assert.equal(resolveSelectedNodeId(graph2d, null), null);
  assert.equal(resolveSelectedEdgeId(graph3d, "nonexistent->edge"), null);
  assert.equal(resolveSelectedEdgeId(graph2d, null), null);
});

test("4. Deterministic 3D Knowledge Graph layout across small (5), illustrative (14/18), and max-capped (40/70) graphs", () => {
  const smallGraph = makeSyntheticGraphPayload(5, 6, 1, 2);
  const maxGraph = makeSyntheticGraphPayload(40, 70, 3, 12);

  for (const [label, graph] of [
    ["small(5/6)", smallGraph],
    ["demo(14/18)", DEMO_GRAPH_PAYLOAD],
    ["max(40/70)", maxGraph],
  ]) {
    const first = computeDeterministicGraphLayout3d(graph, GRAPH_KG_ARENA_CENTER);
    const second = computeDeterministicGraphLayout3d(graph, GRAPH_KG_ARENA_CENTER);

    assert.deepEqual(first, second, `${label} layout must be deterministic`);
    assert.equal(Object.keys(first.positions).length, graph.nodes.length);
    assert.ok(Number.isFinite(first.boundsRadius) && first.boundsRadius > 0);

    for (const node of graph.nodes) {
      const pos = first.positions[node.id];
      assert.ok(pos && pos.length === 3, `Missing position for ${node.id} in ${label}`);
      assert.ok(
        pos.every((v) => Number.isFinite(v)),
        `Non-finite layout coord for ${node.id} in ${label}`
      );
    }

    // Elevation hierarchy: matched > traversed > outer context
    const matchedYs = graph.nodes
      .filter((n) => n.matched)
      .map((n) => first.positions[n.id][1]);
    const traversedYs = graph.nodes
      .filter((n) => n.traversed && !n.matched)
      .map((n) => first.positions[n.id][1]);
    const outerYs = graph.nodes
      .filter((n) => !n.traversed && !n.matched)
      .map((n) => first.positions[n.id][1]);

    if (matchedYs.length > 0 && traversedYs.length > 0) {
      assert.ok(
        Math.min(...matchedYs) > Math.max(...traversedYs),
        `${label}: matched core must sit above traversed ring`
      );
    }
    if (traversedYs.length > 0 && outerYs.length > 0) {
      assert.ok(
        Math.min(...traversedYs) > Math.max(...outerYs),
        `${label}: traversed ring must sit above outer context ring`
      );
    }

    const { minDist, minPair } = minPairwiseDistance(first.positions);
    assert.ok(
      minDist > 0.5,
      `${label}: overlapping nodes detected (${minPair?.join(" vs ")}, dist=${minDist.toFixed(3)})`
    );
  }

  // Empty graph guard
  const emptyLayout = computeDeterministicGraphLayout3d({
    ...STATIC_GRAPH_PREVIEW_PAYLOAD,
    nodes: [],
    edges: [],
  });
  assert.deepEqual(emptyLayout.positions, {});
  assert.equal(emptyLayout.boundsRadius, 4.8);

  // Measure execution time for 40 nodes / 70 edges
  const start = performance.now();
  const iterations = 50;
  for (let i = 0; i < iterations; i += 1) {
    computeDeterministicGraphLayout3d(maxGraph, GRAPH_KG_ARENA_CENTER);
  }
  const elapsedPerCallMs = (performance.now() - start) / iterations;
  console.log(
    `[perf] computeDeterministicGraphLayout3d(40 nodes, 70 edges): ${elapsedPerCallMs.toFixed(4)} ms/call`
  );
  assert.ok(
    elapsedPerCallMs < 50,
    `40-node layout unexpectedly slow: ${elapsedPerCallMs.toFixed(2)} ms`
  );
});

test("5. Non-destructive filterGraphElements (search, entityType, traversedOnly, combined) leaves GraphPayload unmutated", () => {
  const snapshot = structuredClone(DEMO_GRAPH_PAYLOAD);

  const allRes = filterGraphElements(DEMO_GRAPH_PAYLOAD, {
    search: "",
    entityType: "ALL",
    traversedOnly: false,
  });
  assert.equal(allRes.visibleNodeIds.size, DEMO_GRAPH_PAYLOAD.nodes.length);
  assert.equal(allRes.visibleEdgeKeys.size, DEMO_GRAPH_PAYLOAD.edges.length);
  assert.deepEqual(allRes.presentTypes, ["CONCEPT", "DOCUMENT", "FILE", "SPEC", "SYMBOL"]);

  // Search by chunk ID / label / id / description
  const searchRes = filterGraphElements(DEMO_GRAPH_PAYLOAD, {
    search: "pyproject",
    entityType: "ALL",
    traversedOnly: false,
  });
  assert.ok(searchRes.visibleNodeIds.has("pyproject_toml"));
  assert.ok(searchRes.visibleNodeIds.has("pep_0621")); // description mentions pyproject.toml
  assert.ok(!searchRes.visibleNodeIds.has("pep_0484"));

  const chunkSearchRes = filterGraphElements(DEMO_GRAPH_PAYLOAD, {
    search: "pep-0518#003",
    entityType: "ALL",
    traversedOnly: false,
  });
  assert.ok(chunkSearchRes.visibleNodeIds.has("pep_0518"));
  assert.ok(chunkSearchRes.visibleNodeIds.has("pep_0517"));
  assert.ok(!chunkSearchRes.visibleNodeIds.has("pep_0484"));

  // Entity type filter
  const specRes = filterGraphElements(DEMO_GRAPH_PAYLOAD, {
    search: "",
    entityType: "SPEC",
    traversedOnly: false,
  });
  assert.deepEqual(
    [...specRes.visibleNodeIds].sort(),
    ["pep_0484", "pep_0517", "pep_0621"]
  );
  // All visible edges must connect visible nodes only
  for (const edge of DEMO_GRAPH_PAYLOAD.edges) {
    const key = getGraphEdgeKey(edge);
    if (specRes.visibleEdgeKeys.has(key)) {
      assert.ok(specRes.visibleNodeIds.has(edge.source));
      assert.ok(specRes.visibleNodeIds.has(edge.target));
    }
  }

  // Traversed only filter
  const travRes = filterGraphElements(DEMO_GRAPH_PAYLOAD, {
    search: "",
    entityType: "ALL",
    traversedOnly: true,
  });
  assert.equal(travRes.visibleNodeIds.size, DEMO_GRAPH_PAYLOAD.traversed_node_ids.length);
  for (const edge of DEMO_GRAPH_PAYLOAD.edges) {
    const key = getGraphEdgeKey(edge);
    if (travRes.visibleEdgeKeys.has(key)) {
      assert.equal(edge.traversed, true);
    }
  }

  // Combined search + entityType + traversedOnly
  const combinedRes = filterGraphElements(DEMO_GRAPH_PAYLOAD, {
    search: "0517",
    entityType: "SPEC",
    traversedOnly: true,
  });
  assert.deepEqual([...combinedRes.visibleNodeIds], ["pep_0517"]);
  assert.equal(combinedRes.visibleEdgeKeys.size, 0);

  // Source payload strictly unmutated
  assert.deepEqual(DEMO_GRAPH_PAYLOAD, snapshot);

  // Supporting pure helpers
  assert.deepEqual(
    parseDocIdsFromChunkIds(["pep-0518#001", "pep-0518#002", "pep-0621::0"]),
    ["pep-0518", "pep-0621"]
  );
  assert.equal(colorForGraphEntityType("spec"), "#0ea5e9");
  assert.equal(colorForGraphEntityType("UNKNOWN_TYPE"), "#64748b");
});

test("6. Camera presets (no invented community preset) and 8-step buildGraphDemoSteps reference only valid IDs", () => {
  const expectedPresets = [
    "full",
    "graph",
    "construction",
    "extraction",
    "retrieval",
    "contextGen",
  ];
  assert.deepEqual(
    Object.keys(GRAPH_RAG_CAMERA_PRESETS).sort(),
    expectedPresets.sort()
  );
  assert.equal("community" in GRAPH_RAG_CAMERA_PRESETS, false);

  for (const key of expectedPresets) {
    const preset = GRAPH_RAG_CAMERA_PRESETS[key];
    assert.equal(preset.position.length, 3);
    assert.equal(preset.target.length, 3);
    assert.ok(preset.position.every((v) => Number.isFinite(v)));
    assert.ok(preset.target.every((v) => Number.isFinite(v)));
  }

  for (const cfg of [
    { extractor: "llm", hybridBackfill: true, hops: 1, maxChunks: 8, maxNodes: 18, topK: 4 },
    { extractor: "heuristic", hybridBackfill: false, hops: 2, maxChunks: 12, maxNodes: 30, topK: 5 },
  ]) {
    const plan = buildVisualizationPlan("graph", {
      rendererMode: "3d",
      graphConfig: cfg,
    });
    const nodeIds = new Set(plan.nodes.map((n) => n.id));
    const edgeIds = new Set(plan.edges.map((e) => e.id));
    const steps = buildGraphDemoSteps(cfg);

    assert.equal(steps.length, 8);
    for (const step of steps) {
      assert.ok(step.activeNodeIds.length > 0);
      assert.ok(step.activeEdgeIds.length > 0);
      for (const id of step.activeNodeIds) {
        assert.ok(nodeIds.has(id), `Unknown graph demo node ID: ${id}`);
      }
      for (const id of step.activeEdgeIds) {
        assert.ok(edgeIds.has(id), `Unknown graph demo edge ID: ${id}`);
      }
    }
    if (cfg.hybridBackfill) {
      assert.ok(steps[6].activeNodeIds.includes("hybrid_backfill"));
    } else {
      assert.ok(!steps[6].activeNodeIds.includes("hybrid_backfill"));
    }
  }
});

test("7. Execution-source integrity: static preview vs illustrative demo vs real trace status derivation", () => {
  assert.equal(STATIC_GRAPH_PREVIEW_PAYLOAD.matched_node_ids.length, 0);
  assert.equal(STATIC_GRAPH_PREVIEW_PAYLOAD.traversed_node_ids.length, 0);
  assert.equal(STATIC_GRAPH_PREVIEW_PAYLOAD.query_entities.length, 0);
  assert.ok(
    STATIC_GRAPH_PREVIEW_PAYLOAD.nodes.every((n) => !n.matched && !n.traversed)
  );
  assert.ok(STATIC_GRAPH_PREVIEW_PAYLOAD.edges.every((e) => !e.traversed));

  assert.equal(DEMO_GRAPH_PAYLOAD.cache_key, "demo_pep_kg_sample");
  assert.equal(DEMO_GRAPH_PAYLOAD.nodes.length, 14);
  assert.equal(DEMO_GRAPH_PAYLOAD.edges.length, 18);
  assert.ok(DEMO_GRAPH_PAYLOAD.query_entities.length > 0);
  assert.ok(DEMO_GRAPH_PAYLOAD.matched_node_ids.length > 0);
  assert.ok(DEMO_GRAPH_PAYLOAD.traversed_node_ids.length > 0);

  const traceCacheHit = makeGraphResponse().trace;
  for (const executionSource of ["static", "demo"]) {
    const plan = buildVisualizationPlan("graph", {
      rendererMode: "3d",
      executionSource,
      trace: traceCacheHit,
    });
    assert.ok(plan.nodes.every((n) => n.status === undefined));
  }

  // Real mode with cache hit (graph_index=skipped, hybrid_backfill=skipped)
  const realHitPlan = buildVisualizationPlan("graph", {
    rendererMode: "3d",
    executionSource: "real",
    trace: traceCacheHit,
  });
  const hitById = Object.fromEntries(realHitPlan.nodes.map((n) => [n.id, n]));
  assert.equal(hitById.corpus_loader.status, "completed");
  assert.equal(hitById.kg_extractor.status, "skipped");
  assert.equal(hitById.kg_store.status, "skipped");
  assert.equal(hitById.user_query.status, "completed");
  assert.equal(hitById.entity_matcher.status, "completed");
  assert.equal(hitById.bfs_traversal.status, "completed");
  assert.equal(hitById.hybrid_backfill.status, "skipped");
  assert.equal(hitById.context_assembly.status, "completed");
  assert.equal(hitById.llm.status, "completed");
  assert.equal(hitById.answer.status, "completed");

  // Real mode with fresh extraction + backfill triggered
  const traceFreshBuild = traceCacheHit.map((ev) => {
    if (ev.step === "graph_index") {
      return { ...ev, status: "completed", decision: "built", latency_ms: 142.7 };
    }
    if (ev.step === "hybrid_backfill") {
      return { ...ev, status: "completed", decision: "backfilled", latency_ms: 19.5 };
    }
    return ev;
  });
  const realFreshPlan = buildVisualizationPlan("graph", {
    rendererMode: "3d",
    executionSource: "real",
    trace: traceFreshBuild,
  });
  const freshById = Object.fromEntries(realFreshPlan.nodes.map((n) => [n.id, n]));
  assert.equal(freshById.kg_extractor.status, "completed");
  assert.equal(freshById.kg_store.status, "completed");
  assert.equal(freshById.hybrid_backfill.status, "completed");

  // Step cap check
  const partialStatuses = deriveNodeStatuses(realFreshPlan.nodes, traceFreshBuild, 1);
  assert.equal(partialStatuses.corpus_loader, "completed");
  assert.equal(partialStatuses.kg_store, "completed");
  assert.equal(partialStatuses.bfs_traversal, undefined);
});

test("8. toMetricsSnapshot reports Graph RAG metrics accurately and keeps graphCommunityCount strictly null", () => {
  // Skipped graph_index (cache hit) -> graphIndexLatencyMs must be null
  const hitSnap = toMetricsSnapshot(makeGraphResponse());
  assert.equal(hitSnap.graphNodesCount, 14);
  assert.equal(hitSnap.graphEdgesCount, 18);
  assert.equal(hitSnap.graphChunksIndexed, 8);
  assert.equal(hitSnap.graphCacheHit, false);
  assert.equal(hitSnap.graphExtractor, "heuristic");
  assert.equal(hitSnap.graphQueryEntitiesCount, 2);
  assert.equal(hitSnap.graphMatchedSeedsCount, 2);
  assert.equal(hitSnap.graphTraversedNodesCount, 10);
  assert.equal(
    hitSnap.graphTraversedEdgesCount,
    DEMO_GRAPH_PAYLOAD.edges.filter((e) => e.traversed).length
  );
  assert.equal(hitSnap.graphIndexLatencyMs, null);
  assert.equal(hitSnap.graphCommunityCount, null);

  // Built graph_index (completed with latency) -> graphIndexLatencyMs is measured
  const builtResp = makeGraphResponse({
    graph: { ...DEMO_GRAPH_PAYLOAD, cache_hit: false, extractor: "llm" },
    trace: makeGraphResponse().trace.map((ev) =>
      ev.step === "graph_index"
        ? { ...ev, status: "completed", latency_ms: 184.6 }
        : ev
    ),
  });
  const builtSnap = toMetricsSnapshot(builtResp);
  assert.equal(builtSnap.graphIndexLatencyMs, 184.6);
  assert.equal(builtSnap.graphExtractor, "llm");
  assert.equal(builtSnap.graphCommunityCount, null);

  // Non-graph response -> graph fields are null
  const nonGraphSnap = toMetricsSnapshot(makeGraphResponse({ graph: null }));
  assert.equal(nonGraphSnap.graphNodesCount, null);
  assert.equal(nonGraphSnap.graphEdgesCount, null);
  assert.equal(nonGraphSnap.graphCommunityCount, null);
});

test("9. useVisualizationStore preserves Graph RAG state across 2D <-> 3D, clears graphSelection on architecture switch, and syncs graphPayload cleanly", () => {
  resetStore();

  useVisualizationStore.getState().setArchitectureId("graph");
  useVisualizationStore.getState().setExecutionSource("demo");
  useVisualizationStore.getState().setDemoStepIndex(3);
  useVisualizationStore.getState().setGraphSelection({ kind: "entity", id: "pep_0518" });
  useVisualizationStore.getState().setGraphFilters({
    search: "pep",
    entityType: "SPEC",
    traversedOnly: true,
  });

  // Toggle 2D <-> 3D
  useVisualizationStore.getState().setRendererMode("3d");
  useVisualizationStore.getState().setRendererMode("2d");
  useVisualizationStore.getState().setRendererMode("3d");

  assert.equal(useVisualizationStore.getState().executionSource, "demo");
  assert.equal(useVisualizationStore.getState().demoStepIndex, 3);
  assert.deepEqual(useVisualizationStore.getState().graphSelection, {
    kind: "entity",
    id: "pep_0518",
  });
  assert.deepEqual(useVisualizationStore.getState().graphFilters, {
    search: "pep",
    entityType: "SPEC",
    traversedOnly: true,
  });

  // Switch architecture clears graphSelection and exits demo -> static
  useVisualizationStore.getState().setArchitectureId("naive");
  assert.equal(useVisualizationStore.getState().graphSelection, null);
  assert.equal(useVisualizationStore.getState().executionSource, "static");
  assert.equal(useVisualizationStore.getState().demoStepIndex, -1);

  // Return to graph and test syncExecution with graphPayload + selection resolution
  useVisualizationStore.getState().setArchitectureId("graph");
  const resp = makeGraphResponse();
  const snap = toMetricsSnapshot(resp);

  let notifications = 0;
  const unsubscribe = useVisualizationStore.subscribe(() => {
    notifications += 1;
  });

  try {
    useVisualizationStore.getState().syncExecution({
      architectureId: "graph",
      executionId: "graph-run-1",
      isRunning: false,
      events: resp.trace,
      metrics: snap,
      graphPayload: resp.graph,
    });
    const afterRun1 = notifications;
    assert.equal(useVisualizationStore.getState().executionSource, "real");
    assert.equal(useVisualizationStore.getState().graphPayload.cache_key, "demo_pep_kg_sample");

    // Select a valid entity and edge, verify idempotent sync preserves them
    useVisualizationStore.getState().setGraphSelection({ kind: "entity", id: "pep_0518" });
    const afterSelect = notifications;

    useVisualizationStore.getState().syncExecution({
      architectureId: "graph",
      executionId: "graph-run-1",
      isRunning: false,
      events: resp.trace,
      metrics: snap,
      graphPayload: { ...resp.graph },
    });
    assert.equal(notifications, afterSelect);
    assert.deepEqual(useVisualizationStore.getState().graphSelection, {
      kind: "entity",
      id: "pep_0518",
    });

    // Edge selection preserved when edge still exists in updated payload
    const validEdgeKey = getGraphEdgeKey(DEMO_GRAPH_PAYLOAD.edges[0]);
    useVisualizationStore.getState().setGraphSelection({ kind: "edge", key: validEdgeKey });
    const smallPayload = makeSyntheticGraphPayload(4, 3, 1, 2);
    useVisualizationStore.getState().syncExecution({
      architectureId: "graph",
      executionId: "graph-run-2",
      isRunning: false,
      events: resp.trace,
      metrics: toMetricsSnapshot({ ...resp, graph: smallPayload }),
      graphPayload: smallPayload,
    });
    // Edge from DEMO_GRAPH_PAYLOAD is not in smallPayload -> cleared to null cleanly
    assert.equal(useVisualizationStore.getState().graphSelection, null);
    assert.equal(useVisualizationStore.getState().graphPayload.cache_key, smallPayload.cache_key);

    // Valid entity in new payload IS preserved
    useVisualizationStore.getState().setGraphSelection({ kind: "entity", id: "entity_00" });
    useVisualizationStore.getState().syncExecution({
      architectureId: "graph",
      executionId: "graph-run-3",
      isRunning: false,
      events: resp.trace,
      metrics: toMetricsSnapshot({
        ...resp,
        graph: { ...smallPayload, cache_key: "synth_updated" },
      }),
      graphPayload: { ...smallPayload, cache_key: "synth_updated" },
    });
    assert.deepEqual(useVisualizationStore.getState().graphSelection, {
      kind: "entity",
      id: "entity_00",
    });
    assert.ok(notifications > afterRun1);
  } finally {
    unsubscribe();
  }
});

test("10. Regression check: Naive (9/9), Advanced (11/12), Modular (13/15) remain unchanged", () => {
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
});
