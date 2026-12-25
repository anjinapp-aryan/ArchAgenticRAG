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
  PLAYBACK_BASE_INTERVAL_MS,
  PLAYBACK_SPEED_OPTIONS,
  buildPlaybackTimeline,
  clampStepIndex,
  deriveEffectivePlaybackStatus,
  getNextStepIndex,
  getPlaybackFrameAt,
  getPlaybackStepIntervalMs,
  getPrevStepIndex,
} = await import("../src/app/playground/visualization/playback.ts");

const { buildVisualizationPlan } = await import(
  "../src/app/playground/visualization/plans.ts"
);

const { useVisualizationStore } = await import(
  "../src/app/stores/playground/visualization-store.ts"
);

const STRATEGIES = ["naive", "advanced", "modular", "graph", "agentic"];
const RENDERERS = ["2d", "3d"];

function makeRealTraceForArchitecture(arch) {
  switch (arch) {
    case "naive":
      return [
        {
          step: "corpus",
          node: "corpus_loader",
          iteration: 0,
          status: "completed",
          decision: "demo_peps",
          detail: "Loaded 5 PEP documents",
          latency_ms: 12.4,
          metadata: {},
        },
        {
          step: "retrieve",
          node: "retriever",
          iteration: 0,
          status: "completed",
          decision: "4 chunks",
          detail: "Dense cosine search top_k=4",
          latency_ms: 18.7,
          metadata: { k: 4 },
        },
        {
          step: "generate",
          node: "llm",
          iteration: 0,
          status: "completed",
          decision: "ANSWER",
          detail: "Generated answer using pyproject.toml",
          latency_ms: 240.5,
          metadata: { total_tokens: 412 },
        },
      ];

    case "advanced":
      return [
        {
          step: "corpus",
          node: "corpus_loader",
          iteration: 0,
          status: "completed",
          decision: "demo_peps",
          detail: "Loaded demo_peps",
          latency_ms: 0,
          metadata: {},
        },
        {
          step: "hybrid_retrieve",
          node: "rrf_fusion",
          iteration: 0,
          status: "completed",
          decision: "12 candidates",
          detail: "Dense + BM25 fused via RRF",
          latency_ms: 31.2,
          metadata: {},
        },
        {
          step: "rerank",
          node: "reranker",
          iteration: 0,
          status: "completed",
          decision: "top-4",
          detail: "Reranked 12 -> 4 chunks",
          latency_ms: 54.8,
          metadata: {},
        },
        {
          step: "context",
          node: "context_assembly",
          iteration: 0,
          status: "completed",
          decision: "compressed",
          detail: "Built compressed context",
          latency_ms: 6.1,
          metadata: {},
        },
        {
          step: "generate",
          node: "llm",
          iteration: 0,
          status: "completed",
          decision: "ANSWER",
          detail: "Generated grounded answer",
          latency_ms: 215.0,
          metadata: {},
        },
      ];

    case "modular":
      return [
        {
          step: "corpus",
          node: "corpus_loader",
          iteration: 0,
          status: "completed",
          decision: "demo_peps",
          detail: "Loaded corpus",
          latency_ms: 9.0,
          metadata: {},
        },
        {
          step: "query_transform",
          node: "query_transform",
          iteration: 0,
          status: "completed",
          decision: "rewrite",
          detail: "Rewrote query",
          latency_ms: 112.0,
          metadata: {},
        },
        {
          step: "retrieve",
          node: "hybrid_retriever",
          iteration: 0,
          status: "completed",
          decision: "4 chunks",
          detail: "Hybrid RRF retrieval",
          latency_ms: 27.3,
          metadata: {},
        },
        {
          step: "rerank",
          node: "reranker",
          iteration: 0,
          status: "skipped",
          decision: "none",
          detail: "Reranker disabled",
          latency_ms: 0,
          metadata: {},
        },
        {
          step: "context_builder",
          node: "context_builder",
          iteration: 0,
          status: "completed",
          decision: "standard",
          detail: "Standard context assembled",
          latency_ms: 4.5,
          metadata: {},
        },
        {
          step: "generate",
          node: "llm",
          iteration: 0,
          status: "completed",
          decision: "ANSWER",
          detail: "Generated answer",
          latency_ms: 198.4,
          metadata: {},
        },
      ];

    case "graph":
      return [
        {
          step: "corpus",
          node: "corpus_loader",
          iteration: 0,
          status: "completed",
          decision: "demo_peps",
          detail: "Loaded 8 chunks",
          latency_ms: 8.2,
          metadata: {},
        },
        {
          step: "graph_index",
          node: "kg_store",
          iteration: 0,
          status: "completed",
          decision: "cache_hit",
          detail: "Loaded cached NetworkX graph",
          latency_ms: 3.7,
          metadata: {},
        },
        {
          step: "graph_traverse",
          node: "bfs_traversal",
          iteration: 0,
          status: "completed",
          decision: "5 nodes",
          detail: "Traversed 1-hop neighborhood",
          latency_ms: 14.9,
          metadata: {},
        },
        {
          step: "hybrid_backfill",
          node: "hybrid_backfill",
          iteration: 0,
          status: "completed",
          decision: "2 chunks",
          detail: "Backfilled remaining top_k slots",
          latency_ms: 19.6,
          metadata: {},
        },
        {
          step: "generate",
          node: "llm",
          iteration: 0,
          status: "completed",
          decision: "ANSWER",
          detail: "Generated graph-grounded answer",
          latency_ms: 230.0,
          metadata: {},
        },
      ];

    case "agentic":
      return [
        {
          step: "corpus",
          node: "corpus_loader",
          iteration: 0,
          status: "completed",
          decision: "demo_peps",
          detail: "Loaded demo_peps",
          latency_ms: 10.5,
          metadata: {},
        },
        {
          step: "analyze",
          node: "analyze",
          iteration: 0,
          status: "completed",
          decision: "RETRIEVE",
          detail: "Intent=specification_lookup",
          latency_ms: 120.2,
          metadata: {},
        },
        {
          step: "select_strategy",
          node: "select_strategy",
          iteration: 1,
          status: "completed",
          decision: "dense",
          detail: "Selected dense",
          latency_ms: 95.4,
          metadata: {},
        },
        {
          step: "retrieve",
          node: "retrieve",
          iteration: 1,
          status: "completed",
          decision: "4 chunks",
          detail: "Method=dense",
          latency_ms: 22.1,
          metadata: { selected_strategy: "dense" },
        },
        {
          step: "grade_evidence",
          node: "grade_evidence",
          iteration: 1,
          status: "completed",
          decision: "INSUFFICIENT",
          detail: "score=0.41",
          latency_ms: 110.0,
          metadata: { score: 0.41 },
        },
        {
          step: "rewrite_query",
          node: "rewrite_query",
          iteration: 1,
          status: "retried",
          decision: "PEP 518 pyproject.toml [build-system] requires",
          detail: "Rewrote query",
          latency_ms: 105.6,
          metadata: {},
        },
        {
          step: "select_strategy",
          node: "select_strategy",
          iteration: 2,
          status: "completed",
          decision: "hybrid_rrf",
          detail: "Switched to hybrid_rrf",
          latency_ms: 98.0,
          metadata: {},
        },
        {
          step: "retrieve",
          node: "retrieve",
          iteration: 2,
          status: "completed",
          decision: "4 chunks",
          detail: "Method=hybrid",
          latency_ms: 29.8,
          metadata: { selected_strategy: "hybrid_rrf" },
        },
        {
          step: "grade_evidence",
          node: "grade_evidence",
          iteration: 2,
          status: "completed",
          decision: "SUFFICIENT",
          detail: "score=0.92",
          latency_ms: 118.3,
          metadata: { score: 0.92 },
        },
        {
          step: "generate",
          node: "generate",
          iteration: 2,
          status: "completed",
          decision: "ANSWER",
          detail: "Generated answer",
          latency_ms: 225.4,
          metadata: {},
        },
      ];

    default:
      return [];
  }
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
    executionOutcome: null,
    metrics: null,
    graphPayload: null,
    graphSelection: null,
    graphFilters: { search: "", entityType: "ALL", traversedOnly: false },
    webglError: null,
    cameraStates: {},
  });
}

test("1. Timing & step helpers: PLAYBACK_SPEED_OPTIONS, intervals, clamping, next/prev stepping", () => {
  assert.equal(PLAYBACK_BASE_INTERVAL_MS, 2000);
  assert.deepEqual([...PLAYBACK_SPEED_OPTIONS], [0.5, 1, 2, 4]);

  assert.equal(getPlaybackStepIntervalMs(0.5), 4000);
  assert.equal(getPlaybackStepIntervalMs(1), 2000);
  assert.equal(getPlaybackStepIntervalMs(2), 1000);
  assert.equal(getPlaybackStepIntervalMs(4), 500);

  // Invalid or <= 0 speeds safely fall back to 1x (2000ms)
  assert.equal(getPlaybackStepIntervalMs(0), 2000);
  assert.equal(getPlaybackStepIntervalMs(-1), 2000);
  assert.equal(getPlaybackStepIntervalMs(-0.5), 2000);
  assert.equal(getPlaybackStepIntervalMs(Number.NaN), 2000);
  assert.equal(getPlaybackStepIntervalMs(Number.POSITIVE_INFINITY), 2000);

  // clampStepIndex
  assert.equal(clampStepIndex(0, 0), -1);
  assert.equal(clampStepIndex(2, -5), -1);
  assert.equal(clampStepIndex(0, Number.NaN), -1);
  assert.equal(clampStepIndex(-3, 5), 0);
  assert.equal(clampStepIndex(99, 5), 4);
  assert.equal(clampStepIndex(2.8, 5), 2);
  assert.equal(clampStepIndex(Number.NaN, 5), 0);
  assert.equal(clampStepIndex(Number.POSITIVE_INFINITY, 5), 4);
  assert.equal(clampStepIndex(Number.NEGATIVE_INFINITY, 5), 0);

  // getNextStepIndex
  assert.equal(getNextStepIndex(0, 0, false), -1);
  assert.equal(getNextStepIndex(0, 0, true), -1);
  assert.equal(getNextStepIndex(-1, 5, false), 0);
  assert.equal(getNextStepIndex(Number.NaN, 5, false), 0);
  assert.equal(getNextStepIndex(1, 5, false), 2);
  assert.equal(getNextStepIndex(4, 5, false), 4);
  assert.equal(getNextStepIndex(4, 5, true), 0);

  // getPrevStepIndex
  assert.equal(getPrevStepIndex(0, 0, false), -1);
  assert.equal(getPrevStepIndex(0, 0, true), -1);
  assert.equal(getPrevStepIndex(0, 5, false), 0);
  assert.equal(getPrevStepIndex(0, 5, true), 4);
  assert.equal(getPrevStepIndex(-2, 5, true), 4);
  assert.equal(getPrevStepIndex(2, 5, false), 1);
  assert.equal(getPrevStepIndex(10, 5, false), 4);
  assert.equal(getPrevStepIndex(Number.NaN, 5, false), 0);
  assert.equal(getPrevStepIndex(Number.NaN, 5, true), 4);
});

test("2. All 5 architectures normalize cleanly in demo, real, and static across both 2D and 3D", () => {
  for (const arch of STRATEGIES) {
    const rawTrace = makeRealTraceForArchitecture(arch);

    for (const rendererMode of RENDERERS) {
      // Static mode must return 0 events even if a trace is passed
      const staticTimeline = buildPlaybackTimeline({
        architecture: arch,
        rendererMode,
        executionSource: "static",
        trace: rawTrace,
      });
      assert.equal(staticTimeline.sourceMode, "static");
      assert.equal(staticTimeline.totalSteps, 0);
      assert.equal(staticTimeline.events.length, 0);

      for (const sourceMode of ["demo", "real"]) {
        const plan = buildVisualizationPlan(arch, {
          rendererMode,
          executionSource: sourceMode,
          trace: sourceMode === "real" ? rawTrace : [],
        });
        const validNodeIds = new Set(plan.nodes.map((n) => n.id));
        const validEdgeIds = new Set(plan.edges.map((e) => e.id));

        const timeline = buildPlaybackTimeline({
          architecture: arch,
          rendererMode,
          executionSource: sourceMode,
          executionId: `${arch}-${sourceMode}-run-1`,
          query: "What does PEP 518 specify?",
          trace: sourceMode === "real" ? rawTrace : [],
        });

        assert.equal(timeline.architecture, arch);
        assert.equal(timeline.rendererMode, rendererMode);
        assert.equal(timeline.sourceMode, sourceMode);
        assert.equal(timeline.totalSteps, timeline.events.length);
        assert.ok(
          timeline.totalSteps > 0,
          `Expected non-empty timeline for ${arch} ${rendererMode} ${sourceMode}`
        );

        for (let i = 0; i < timeline.events.length; i += 1) {
          const ev = timeline.events[i];
          assert.equal(ev.sequenceNumber, i);
          assert.equal(ev.architecture, arch);
          assert.equal(ev.sourceMode, sourceMode);

          // Valid node & edge IDs matching the active 2D or 3D VisualizationPlan
          for (const nid of ev.activeNodeIds) {
            assert.ok(
              validNodeIds.has(nid),
              `Invalid active node ${nid} in ${arch}/${rendererMode}/${sourceMode}`
            );
          }
          for (const nid of ev.completedNodeIds) {
            assert.ok(
              validNodeIds.has(nid),
              `Invalid completed node ${nid} in ${arch}/${rendererMode}/${sourceMode}`
            );
          }
          for (const nid of ev.visitedNodeIds) {
            assert.ok(
              validNodeIds.has(nid),
              `Invalid visited node ${nid} in ${arch}/${rendererMode}/${sourceMode}`
            );
          }
          for (const nid of ev.failedNodeIds) {
            assert.ok(
              validNodeIds.has(nid),
              `Invalid failed node ${nid} in ${arch}/${rendererMode}/${sourceMode}`
            );
          }
          for (const eid of ev.activeEdgeIds) {
            assert.ok(
              validEdgeIds.has(eid),
              `Invalid active edge ${eid} in ${arch}/${rendererMode}/${sourceMode}`
            );
          }
          for (const eid of ev.completedEdgeIds) {
            assert.ok(
              validEdgeIds.has(eid),
              `Invalid completed edge ${eid} in ${arch}/${rendererMode}/${sourceMode}`
            );
          }

          // Zero duplicate active edges or node sets
          assert.equal(
            new Set(ev.activeEdgeIds).size,
            ev.activeEdgeIds.length,
            `Duplicate activeEdgeIds in ${arch}/${rendererMode}/${sourceMode} step ${i}`
          );
          assert.equal(
            new Set(ev.activeNodeIds).size,
            ev.activeNodeIds.length,
            `Duplicate activeNodeIds in ${arch}/${rendererMode}/${sourceMode} step ${i}`
          );

          // Zero fabricated timestamps or durations
          assert.equal(ev.timestamp, null);
          if (sourceMode === "demo") {
            assert.equal(ev.durationMs, null);
            assert.equal(ev.rawTraceEvent, null);
          } else {
            const raw = rawTrace[i];
            const expectedDuration =
              typeof raw.latency_ms === "number" && raw.latency_ms > 0
                ? raw.latency_ms
                : null;
            assert.equal(ev.durationMs, expectedDuration);
          }

          assert.equal(getPlaybackFrameAt(timeline, i), ev);
        }

        // Out-of-bounds seeks return null safely
        assert.equal(getPlaybackFrameAt(timeline, -1), null);
        assert.equal(getPlaybackFrameAt(timeline, timeline.totalSteps), null);
        assert.equal(getPlaybackFrameAt(timeline, Number.NaN), null);
      }
    }
  }
});

test("3A. Conditional branch discipline: Advanced useReranker=false bypasses reranker without lighting inactive reranker", () => {
  const advBypassTrace = [
    {
      step: "hybrid_retrieve",
      node: "rrf_fusion",
      iteration: 0,
      status: "completed",
      decision: "12 candidates",
      detail: "RRF fusion",
      latency_ms: 25.0,
      metadata: {},
    },
    {
      step: "rerank",
      node: "reranker",
      iteration: 0,
      status: "skipped",
      decision: "disabled",
      detail: "Reranker disabled by config",
      latency_ms: 0,
      metadata: {},
    },
    {
      step: "context",
      node: "context_assembly",
      iteration: 0,
      status: "completed",
      decision: "compressed",
      detail: "Context assembled",
      latency_ms: 4.0,
      metadata: {},
    },
    {
      step: "generate",
      node: "llm",
      iteration: 0,
      status: "completed",
      decision: "ANSWER",
      detail: "Done",
      latency_ms: 150.0,
      metadata: {},
    },
  ];

  // Plan verifies reranker node is disabled
  const plan3d = buildVisualizationPlan("advanced", {
    rendererMode: "3d",
    executionSource: "real",
    trace: advBypassTrace,
    advancedConfig: { useReranker: false },
  });
  assert.equal(
    plan3d.nodes.find((n) => n.id === "reranker")?.metadata?.enabled,
    false
  );

  // Demo mode with useReranker=false
  const demo3d = buildPlaybackTimeline({
    architecture: "advanced",
    rendererMode: "3d",
    executionSource: "demo",
    advancedConfig: { useReranker: false },
  });
  const demoActiveNodes = demo3d.events.flatMap((e) => e.activeNodeIds);
  const demoActiveEdges = demo3d.events.flatMap((e) => e.activeEdgeIds);
  assert.equal(demoActiveNodes.includes("reranker"), false);
  assert.equal(demoActiveEdges.includes("rrf_fusion->reranker"), false);
  assert.equal(demoActiveEdges.includes("reranker->context_assembly"), false);
  assert.ok(demoActiveEdges.includes("rrf_fusion->context_assembly"));

  // Real mode with useReranker=false
  const real3d = buildPlaybackTimeline({
    architecture: "advanced",
    rendererMode: "3d",
    executionSource: "real",
    trace: advBypassTrace,
    advancedConfig: { useReranker: false },
  });
  const realActiveEdges = real3d.events.flatMap((e) => e.activeEdgeIds);
  assert.equal(realActiveEdges.includes("rrf_fusion->reranker"), false);
  assert.equal(realActiveEdges.includes("reranker->context_assembly"), false);
  const contextFrame = real3d.events.find((e) => e.eventType === "context");
  assert.ok(
    contextFrame.activeEdgeIds.includes("rrf_fusion->context_assembly"),
    "Expected bypass edge rrf_fusion->context_assembly to light on context step"
  );

  // Real mode with useReranker=true must NOT light bypass edge
  const advRerankTrace = [
    advBypassTrace[0],
    {
      step: "rerank",
      node: "reranker",
      iteration: 0,
      status: "completed",
      decision: "top-4",
      detail: "Reranked",
      latency_ms: 42.0,
      metadata: {},
    },
    advBypassTrace[2],
    advBypassTrace[3],
  ];
  const realRerankOn = buildPlaybackTimeline({
    architecture: "advanced",
    rendererMode: "3d",
    executionSource: "real",
    trace: advRerankTrace,
    advancedConfig: { useReranker: true },
  });
  const rerankOnEdges = realRerankOn.events.flatMap((e) => e.activeEdgeIds);
  assert.equal(rerankOnEdges.includes("rrf_fusion->context_assembly"), false);
  assert.ok(rerankOnEdges.includes("rrf_fusion->reranker"));
  assert.ok(rerankOnEdges.includes("reranker->context_assembly"));
});

test("3B. Conditional branch discipline: Modular respects active retriever & disabled reranker='none'", () => {
  const modularDenseConfig = {
    retriever: "dense",
    queryTransform: "none",
    reranker: "none",
    contextBuilder: "standard",
  };
  const modularTrace = makeRealTraceForArchitecture("modular");

  for (const sourceMode of ["demo", "real"]) {
    const timeline = buildPlaybackTimeline({
      architecture: "modular",
      rendererMode: "3d",
      executionSource: sourceMode,
      trace: sourceMode === "real" ? modularTrace : [],
      modularConfig: modularDenseConfig,
    });
    const allNodes = timeline.events.flatMap((e) => e.activeNodeIds);
    const allEdges = timeline.events.flatMap((e) => e.activeEdgeIds);

    assert.ok(allNodes.includes("dense_retriever"));
    assert.equal(allNodes.includes("mmr_retriever"), false);
    assert.equal(allNodes.includes("hybrid_retriever"), false);
    if (sourceMode === "demo") {
      assert.equal(allNodes.includes("reranker"), false);
    } else {
      const rerankFrame = timeline.events.find((e) => e.eventType === "rerank");
      assert.equal(rerankFrame.status, "skipped");
      assert.deepEqual(rerankFrame.activeEdgeIds, []);
      assert.equal(rerankFrame.nodeStatusById.reranker, "skipped");
    }

    assert.ok(allEdges.includes("retriever_bypass->context_builder"));
    assert.equal(allEdges.includes("reranker->context_builder"), false);
    assert.equal(allEdges.includes("dense_retriever->reranker"), false);
    assert.equal(allEdges.includes("mmr_retriever->reranker"), false);
    assert.equal(allEdges.includes("hybrid_retriever->reranker"), false);
  }

  // With MMR + active reranker, only MMR + reranker light up and bypass stays off
  const mmrRerankCfg = {
    retriever: "mmr",
    queryTransform: "rewrite",
    reranker: "BAAI/bge-reranker-base",
    contextBuilder: "compressed",
  };
  const demoMmr = buildPlaybackTimeline({
    architecture: "modular",
    rendererMode: "3d",
    executionSource: "demo",
    modularConfig: mmrRerankCfg,
  });
  const mmrNodes = demoMmr.events.flatMap((e) => e.activeNodeIds);
  const mmrEdges = demoMmr.events.flatMap((e) => e.activeEdgeIds);
  assert.ok(mmrNodes.includes("mmr_retriever"));
  assert.ok(mmrNodes.includes("reranker"));
  assert.equal(mmrNodes.includes("dense_retriever"), false);
  assert.equal(mmrNodes.includes("hybrid_retriever"), false);
  assert.ok(mmrEdges.includes("mmr_retriever->reranker"));
  assert.ok(mmrEdges.includes("reranker->context_builder"));
  assert.equal(mmrEdges.includes("retriever_bypass->context_builder"), false);
});

test("3C. Conditional branch discipline: Agentic DIRECT, TIMEOUT_STOP, and MAX_ITERATIONS highlight ONLY executed branches", () => {
  // 1. DIRECT path: analyze -> direct_answer
  const directTrace = [
    {
      step: "corpus",
      node: "corpus_loader",
      iteration: 0,
      status: "completed",
      decision: "demo_peps",
      detail: "Loaded corpus",
      latency_ms: 8.0,
      metadata: {},
    },
    {
      step: "analyze",
      node: "analyze",
      iteration: 0,
      status: "completed",
      decision: "DIRECT",
      detail: "No retrieval required",
      latency_ms: 75.0,
      metadata: {},
    },
    {
      step: "direct_answer",
      node: "direct_answer",
      iteration: 0,
      status: "completed",
      decision: "ANSWER",
      detail: "Direct response",
      latency_ms: 90.0,
      metadata: {},
    },
  ];

  const direct3d = buildPlaybackTimeline({
    architecture: "agentic",
    rendererMode: "3d",
    executionSource: "real",
    trace: directTrace,
  });
  const directNodes3d = direct3d.events.flatMap((e) => e.activeNodeIds);
  const directEdges3d = direct3d.events.flatMap((e) => e.activeEdgeIds);
  assert.ok(directEdges3d.includes("analyze->direct_answer"));
  assert.equal(directEdges3d.includes("analyze->select_strategy"), false);
  assert.equal(directNodes3d.includes("select_strategy"), false);
  assert.equal(directNodes3d.includes("retrieve"), false);
  assert.equal(directNodes3d.includes("grade_evidence"), false);
  assert.equal(directNodes3d.includes("rewrite_query"), false);
  assert.equal(directNodes3d.includes("loop_guard"), false);
  assert.equal(directNodes3d.includes("generate"), false);

  const direct2d = buildPlaybackTimeline({
    architecture: "agentic",
    rendererMode: "2d",
    executionSource: "real",
    trace: directTrace,
  });
  const directEdges2d = direct2d.events.flatMap((e) => e.activeEdgeIds);
  assert.ok(directEdges2d.includes("analyze->direct:0"));
  assert.equal(directEdges2d.includes("analyze->select:1"), false);

  // 2. TIMEOUT_STOP path: grade_evidence (TIMEOUT_STOP) -> generate
  const timeoutTrace = [
    {
      step: "corpus",
      node: "corpus_loader",
      iteration: 0,
      status: "completed",
      decision: "demo_peps",
      detail: "Loaded corpus",
      latency_ms: 9.0,
      metadata: {},
    },
    {
      step: "analyze",
      node: "analyze",
      iteration: 0,
      status: "completed",
      decision: "RETRIEVE",
      detail: "Needs retrieval",
      latency_ms: 88.0,
      metadata: {},
    },
    {
      step: "select_strategy",
      node: "select_strategy",
      iteration: 1,
      status: "completed",
      decision: "dense",
      detail: "Selected dense",
      latency_ms: 74.0,
      metadata: {},
    },
    {
      step: "retrieve",
      node: "retrieve",
      iteration: 1,
      status: "completed",
      decision: "4 chunks",
      detail: "Retrieved",
      latency_ms: 21.0,
      metadata: {},
    },
    {
      step: "grade_evidence",
      node: "grade_evidence",
      iteration: 1,
      status: "fallback",
      decision: "TIMEOUT_STOP",
      detail: "Timeout budget reached; proceeding to generate",
      latency_ms: 1.5,
      metadata: {},
    },
    {
      step: "generate",
      node: "generate",
      iteration: 1,
      status: "completed",
      decision: "ANSWER",
      detail: "Best-effort answer",
      latency_ms: 160.0,
      metadata: {},
    },
  ];
  const timeout3d = buildPlaybackTimeline({
    architecture: "agentic",
    rendererMode: "3d",
    executionSource: "real",
    trace: timeoutTrace,
  });
  const timeoutNodes = timeout3d.events.flatMap((e) => e.activeNodeIds);
  const timeoutEdges = timeout3d.events.flatMap((e) => e.activeEdgeIds);
  assert.ok(timeoutEdges.includes("grade_evidence->generate"));
  assert.equal(timeoutEdges.includes("grade_evidence->rewrite_query"), false);
  assert.equal(timeoutEdges.includes("grade_evidence->loop_guard"), false);
  assert.equal(timeoutEdges.includes("analyze->direct_answer"), false);
  assert.equal(timeoutNodes.includes("rewrite_query"), false);
  assert.equal(timeoutNodes.includes("loop_guard"), false);
  assert.equal(timeoutNodes.includes("direct_answer"), false);

  // 3. MAX_ITERATIONS path: grade_evidence -> loop_guard -> generate
  const maxIterTrace = [
    ...timeoutTrace.slice(0, 4),
    {
      step: "grade_evidence",
      node: "grade_evidence",
      iteration: 1,
      status: "completed",
      decision: "INSUFFICIENT",
      detail: "score=0.49",
      latency_ms: 92.0,
      metadata: { score: 0.49 },
    },
    {
      step: "loop_guard",
      node: "loop_guard",
      iteration: 1,
      status: "skipped",
      decision: "MAX_ITERATIONS",
      detail: "Stopped at max_iterations=1",
      latency_ms: 0,
      metadata: {},
    },
    {
      step: "generate",
      node: "generate",
      iteration: 1,
      status: "completed",
      decision: "ANSWER",
      detail: "Generated answer after guardrail stop",
      latency_ms: 185.0,
      metadata: {},
    },
  ];
  const maxIter3d = buildPlaybackTimeline({
    architecture: "agentic",
    rendererMode: "3d",
    executionSource: "real",
    trace: maxIterTrace,
  });
  const loopGuardFrame = maxIter3d.events.find(
    (e) => e.eventType === "loop_guard"
  );
  const generateFrame = maxIter3d.events.find(
    (e) => e.eventType === "generate"
  );
  assert.deepEqual(loopGuardFrame.activeEdgeIds, [
    "grade_evidence->loop_guard",
  ]);
  assert.deepEqual(generateFrame.activeEdgeIds, ["loop_guard->generate"]);
  const allMaxIterEdges = maxIter3d.events.flatMap((e) => e.activeEdgeIds);
  assert.equal(allMaxIterEdges.includes("grade_evidence->generate"), false);
  assert.equal(
    allMaxIterEdges.includes("grade_evidence->rewrite_query"),
    false
  );
  assert.equal(allMaxIterEdges.includes("analyze->direct_answer"), false);
});

test("4. Deterministic O(1) seeking & bit-for-bit state reconstruction across jumps and restart", () => {
  for (const sourceMode of ["demo", "real"]) {
    const timeline = buildPlaybackTimeline({
      architecture: "agentic",
      rendererMode: "3d",
      executionSource: sourceMode,
      executionId: `seek-${sourceMode}`,
      trace: sourceMode === "real" ? makeRealTraceForArchitecture("agentic") : [],
    });
    assert.ok(timeline.totalSteps >= 6);

    // Record baseline snapshots for steps 0..N-1
    const baseline = Array.from({ length: timeline.totalSteps }, (_, idx) => {
      const f = getPlaybackFrameAt(timeline, idx);
      return {
        activeNodeIds: [...f.activeNodeIds],
        activeEdgeIds: [...f.activeEdgeIds],
        completedNodeIds: [...f.completedNodeIds],
        failedNodeIds: [...f.failedNodeIds],
        nodeStatusById: { ...f.nodeStatusById },
      };
    });

    // Jump sequence: 0 -> 5 -> 1 -> 0
    for (const targetIdx of [0, 5, 1, 0]) {
      const frame = getPlaybackFrameAt(timeline, targetIdx);
      assert.ok(frame !== null);
      assert.deepEqual(frame.activeNodeIds, baseline[targetIdx].activeNodeIds);
      assert.deepEqual(frame.activeEdgeIds, baseline[targetIdx].activeEdgeIds);
      assert.deepEqual(
        frame.completedNodeIds,
        baseline[targetIdx].completedNodeIds
      );
      assert.deepEqual(frame.failedNodeIds, baseline[targetIdx].failedNodeIds);
      assert.deepEqual(
        frame.nodeStatusById,
        baseline[targetIdx].nodeStatusById
      );
    }
  }
});

test("5. Failure, cancellation, empty trace, missing metadata & secret sanitization", () => {
  // Empty trace in real mode
  const emptyReal = buildPlaybackTimeline({
    architecture: "naive",
    rendererMode: "3d",
    executionSource: "real",
    trace: [],
  });
  assert.equal(emptyReal.totalSteps, 0);
  assert.deepEqual(emptyReal.events, []);

  // deriveEffectivePlaybackStatus covers all 7 status states accurately
  assert.equal(
    deriveEffectivePlaybackStatus({
      executionSource: "static",
      playbackStatus: "playing",
      executionOutcome: null,
      isRunning: false,
      totalSteps: 5,
      stepIndex: 0,
    }),
    "idle"
  );
  assert.equal(
    deriveEffectivePlaybackStatus({
      executionSource: "real",
      playbackStatus: "idle",
      executionOutcome: null,
      isRunning: false,
      totalSteps: 0,
      stepIndex: -1,
    }),
    "idle"
  );
  assert.equal(
    deriveEffectivePlaybackStatus({
      executionSource: "demo",
      playbackStatus: "idle",
      executionOutcome: null,
      isRunning: false,
      totalSteps: 9,
      stepIndex: -1,
    }),
    "ready"
  );
  assert.equal(
    deriveEffectivePlaybackStatus({
      executionSource: "demo",
      playbackStatus: "playing",
      executionOutcome: null,
      isRunning: false,
      totalSteps: 9,
      stepIndex: 2,
    }),
    "playing"
  );
  assert.equal(
    deriveEffectivePlaybackStatus({
      executionSource: "real",
      playbackStatus: "paused",
      executionOutcome: null,
      isRunning: false,
      totalSteps: 5,
      stepIndex: 1,
    }),
    "paused"
  );
  assert.equal(
    deriveEffectivePlaybackStatus({
      executionSource: "real",
      playbackStatus: "completed",
      executionOutcome: "completed",
      isRunning: false,
      totalSteps: 5,
      stepIndex: 4,
    }),
    "completed"
  );
  assert.equal(
    deriveEffectivePlaybackStatus({
      executionSource: "real",
      playbackStatus: "idle",
      executionOutcome: "failed",
      isRunning: false,
      totalSteps: 0,
      stepIndex: -1,
    }),
    "failed"
  );
  assert.equal(
    deriveEffectivePlaybackStatus({
      executionSource: "real",
      playbackStatus: "idle",
      executionOutcome: "cancelled",
      isRunning: false,
      totalSteps: 0,
      stepIndex: -1,
    }),
    "cancelled"
  );

  // Error event, missing metadata, and secret sanitization
  const syntheticPrefix = ["sk", "or", "v1", ""].join("-");
  const dirtyTrace = [
    {
      step: "retrieve",
      node: "retriever",
      iteration: 0,
      status: "completed",
      decision: null,
      detail: "",
      latency_ms: 0,
      metadata: {},
    },
    {
      step: "generate",
      node: "llm",
      iteration: 0,
      status: "error",
      decision: "Bearer secret123",
      detail:
        `Provider failed with key ${syntheticPrefix}abc1234567890xyz and header Bearer secret123`,
      latency_ms: 45.2,
      metadata: {
        api_key: `${syntheticPrefix}should-be-redacted`,
        nested: {
          authorization: "Bearer topsecret999",
          password: "my-password",
          note: `Token ${syntheticPrefix}nestedsecret in string`,
        },
        total_tokens: 450,
        model: "gpt-oss-120b",
      },
    },
  ];

  const timeline = buildPlaybackTimeline({
    architecture: "naive",
    rendererMode: "3d",
    executionSource: "real",
    trace: dirtyTrace,
    executionError: "Upstream rejected Bearer secret123",
  });

  const first = timeline.events[0];
  assert.equal(first.timestamp, null);
  assert.equal(first.durationMs, null);
  assert.equal(first.decision, null);
  assert.equal(first.outputSummary, null);

  const errEv = timeline.events[1];
  assert.equal(errEv.status, "error");
  assert.equal(errEv.durationMs, 45.2);
  assert.ok(errEv.failedNodeIds.includes("llm"));
  assert.equal(errEv.nodeStatusById.llm, "error");

  // Secrets must be redacted everywhere while keeping non-secret telemetry intact
  const serialized = JSON.stringify(errEv);
  assert.equal(serialized.includes(syntheticPrefix), false);
  assert.equal(serialized.includes("secret123"), false);
  assert.equal(serialized.includes("topsecret999"), false);
  assert.equal(serialized.includes("my-password"), false);
  assert.equal(errEv.metadata.api_key, "[REDACTED]");
  assert.equal(errEv.metadata.nested.authorization, "[REDACTED]");
  assert.equal(errEv.metadata.nested.password, "[REDACTED]");
  assert.match(errEv.decision, /Bearer \[REDACTED\]/);
  assert.match(errEv.errorSummary, /\[REDACTED\]/);
  assert.equal(errEv.metadata.total_tokens, 450);
  assert.equal(errEv.metadata.model, "gpt-oss-120b");
});

test("6. Long history scalability & performance benchmark (500-event TraceEvent[] + 500 seeks)", () => {
  const stepCycle = [
    "analyze",
    "select_strategy",
    "retrieve",
    "grade_evidence",
    "rewrite_query",
  ];
  const longTrace = Array.from({ length: 500 }, (_, i) => {
    const step = i === 499 ? "generate" : stepCycle[i % stepCycle.length];
    return {
      step,
      node: step,
      iteration: Math.floor(i / 5),
      status: step === "rewrite_query" ? "retried" : "completed",
      decision: step === "select_strategy" ? "hybrid_rrf" : "OK",
      detail: `Step ${i} execution detail`,
      latency_ms: 10 + (i % 50),
      metadata: { seq: i },
    };
  });

  const t0 = performance.now();
  const timeline = buildPlaybackTimeline({
    architecture: "agentic",
    rendererMode: "3d",
    executionSource: "real",
    executionId: "perf-500",
    trace: longTrace,
  });
  const buildMs = performance.now() - t0;

  assert.equal(timeline.totalSteps, 500);
  assert.equal(timeline.events.length, 500);

  // Deterministic pseudo-random index sequence for 500 O(1) seeks
  let seed = 1337;
  const seekIndices = Array.from({ length: 500 }, () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed % 500;
  });

  const t1 = performance.now();
  for (const idx of seekIndices) {
    const frame = getPlaybackFrameAt(timeline, idx);
    assert.equal(frame.sequenceNumber, idx);
  }
  const seekMs = performance.now() - t1;

  console.log(
    `[perf] buildPlaybackTimeline(500 events): ${buildMs.toFixed(2)}ms; 500 random getPlaybackFrameAt seeks: ${seekMs.toFixed(2)}ms`
  );
  assert.ok(buildMs < 500, `buildPlaybackTimeline took ${buildMs.toFixed(2)}ms (>= 500ms)`);
  assert.ok(seekMs < 500, `500 random seeks took ${seekMs.toFixed(2)}ms (>= 500ms)`);
});

test("7. Zustand store playback controller & 2D/3D synchronization across demo & real", () => {
  resetStore();

  // Demo mode playback controller
  useVisualizationStore.getState().setArchitectureId("advanced");
  useVisualizationStore.getState().setExecutionSource("demo");
  assert.equal(useVisualizationStore.getState().demoStepIndex, 0);

  useVisualizationStore.getState().startPlayback(9);
  assert.equal(useVisualizationStore.getState().playback.status, "playing");
  assert.equal(useVisualizationStore.getState().playback.stepIndex, 0);
  assert.equal(useVisualizationStore.getState().playback.totalSteps, 9);
  assert.equal(useVisualizationStore.getState().demoStepIndex, 0);

  useVisualizationStore.getState().setPlaybackSpeed(2);
  assert.equal(useVisualizationStore.getState().playback.speed, 2);

  useVisualizationStore.getState().stepPlayback(2, 9, true);
  assert.equal(useVisualizationStore.getState().playback.status, "paused");
  assert.equal(useVisualizationStore.getState().playback.stepIndex, 2);
  assert.equal(useVisualizationStore.getState().demoStepIndex, 2);

  useVisualizationStore.getState().resumePlayback(9);
  assert.equal(useVisualizationStore.getState().playback.status, "playing");
  assert.equal(useVisualizationStore.getState().playback.stepIndex, 2);

  useVisualizationStore.getState().pausePlayback();
  assert.equal(useVisualizationStore.getState().playback.status, "paused");

  useVisualizationStore.getState().seekPlayback(6, 9);
  assert.equal(useVisualizationStore.getState().playback.stepIndex, 6);
  assert.equal(useVisualizationStore.getState().demoStepIndex, 6);

  // Repeated 2D <-> 3D toggles keep playback, source, speed, and step synced
  for (let i = 0; i < 6; i += 1) {
    useVisualizationStore.getState().setRendererMode("3d");
    assert.equal(useVisualizationStore.getState().playback.stepIndex, 6);
    assert.equal(useVisualizationStore.getState().demoStepIndex, 6);
    assert.equal(useVisualizationStore.getState().executionSource, "demo");
    useVisualizationStore.getState().setRendererMode("2d");
    assert.equal(useVisualizationStore.getState().playback.stepIndex, 6);
    assert.equal(useVisualizationStore.getState().demoStepIndex, 6);
    assert.equal(useVisualizationStore.getState().executionSource, "demo");
  }

  useVisualizationStore.getState().restartPlayback(9, false);
  assert.equal(useVisualizationStore.getState().playback.status, "paused");
  assert.equal(useVisualizationStore.getState().playback.stepIndex, 0);
  assert.equal(useVisualizationStore.getState().demoStepIndex, 0);

  useVisualizationStore.getState().completePlayback(9);
  assert.equal(useVisualizationStore.getState().playback.status, "completed");
  assert.equal(useVisualizationStore.getState().playback.stepIndex, 8);
  assert.equal(useVisualizationStore.getState().demoStepIndex, 8);

  // Real mode syncExecution & playback controller
  const realTrace = makeRealTraceForArchitecture("agentic");
  const realMetrics = {
    retrievalLatencyMs: 51.9,
    totalLatencyMs: 935.3,
    contextChars: 1400,
    contextTokensApprox: 350,
    chunksCount: 4,
    llmCalls: 7,
    totalTokens: 2050,
    estimatedCostUsd: null,
    recallAtK: 1.0,
    mrr: 1.0,
    ndcgAtK: 1.0,
    k: 4,
    metricsAvailable: true,
  };

  useVisualizationStore.getState().setArchitectureId("agentic");
  // Switching architecture exits demo back to static
  assert.equal(useVisualizationStore.getState().executionSource, "static");
  assert.equal(useVisualizationStore.getState().demoStepIndex, -1);

  useVisualizationStore.getState().syncExecution({
    architectureId: "agentic",
    executionId: "agentic-real-1",
    isRunning: false,
    events: realTrace,
    metrics: realMetrics,
    executionOutcome: "completed",
  });

  assert.equal(useVisualizationStore.getState().executionSource, "real");
  assert.equal(useVisualizationStore.getState().demoStepIndex, -1);
  assert.equal(useVisualizationStore.getState().playback.status, "completed");
  assert.equal(
    useVisualizationStore.getState().playback.stepIndex,
    realTrace.length - 1
  );

  // Real mode seeking & stepping never mutates demoStepIndex
  useVisualizationStore.getState().restartPlayback(realTrace.length, true);
  assert.equal(useVisualizationStore.getState().playback.status, "playing");
  assert.equal(useVisualizationStore.getState().playback.stepIndex, 0);
  assert.equal(useVisualizationStore.getState().demoStepIndex, -1);

  useVisualizationStore.getState().seekPlayback(4, realTrace.length);
  assert.equal(useVisualizationStore.getState().playback.stepIndex, 4);
  assert.equal(useVisualizationStore.getState().demoStepIndex, -1);

  useVisualizationStore.getState().stepPlayback(-1, realTrace.length, false);
  assert.equal(useVisualizationStore.getState().playback.stepIndex, 3);
  assert.equal(useVisualizationStore.getState().playback.status, "paused");

  // 2D <-> 3D toggle preserves real playback step & outcome
  useVisualizationStore.getState().setRendererMode("3d");
  assert.equal(useVisualizationStore.getState().executionSource, "real");
  assert.equal(useVisualizationStore.getState().playback.stepIndex, 3);
  assert.equal(useVisualizationStore.getState().executionOutcome, "completed");
  useVisualizationStore.getState().setRendererMode("2d");
  assert.equal(useVisualizationStore.getState().playback.stepIndex, 3);

  // Switching to another architecture clears selection and executionOutcome without regressing cameraStates
  useVisualizationStore.getState().setCameraState("agentic", {
    position: [1, 2, 3],
    target: [0, 0, 0],
  });
  useVisualizationStore.getState().setSelected({ type: "node", id: "analyze" });
  useVisualizationStore.getState().setArchitectureId("graph");
  assert.equal(useVisualizationStore.getState().selected, null);
  assert.equal(useVisualizationStore.getState().executionOutcome, null);
  assert.deepEqual(useVisualizationStore.getState().cameraStates.agentic, {
    position: [1, 2, 3],
    target: [0, 0, 0],
  });
});
