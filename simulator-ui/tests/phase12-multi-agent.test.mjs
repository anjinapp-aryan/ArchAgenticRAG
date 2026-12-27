import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SIMULATOR_UI_ROOT = path.resolve(TESTS_DIR, "..");
const SRC_ROOT = path.join(SIMULATOR_UI_ROOT, "src");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    if (specifier.startsWith("@/")) {
      const target = path.join(SRC_ROOT, specifier.slice(2));
      const tsCandidate = target.endsWith(".ts") ? target : `${target}.ts`;
      if (fs.existsSync(tsCandidate)) {
        return { url: pathToFileURL(tsCandidate).href, shortCircuit: true };
      }
      const indexCandidate = path.join(target, "index.ts");
      if (fs.existsSync(indexCandidate)) {
        return { url: pathToFileURL(indexCandidate).href, shortCircuit: true };
      }
    }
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

const agentsListRoute = await import("../src/app/api/playground/agents/route.ts");
const agentsRunRoute = await import("../src/app/api/playground/agents/run/route.ts");
const agentsStreamRoute = await import("../src/app/api/playground/agents/stream/route.ts");
const { resetBffRateLimits } = await import("../src/lib/bff-security.ts");
const {
  buildMultiAgentDemoSteps,
  buildVisualizationPlan,
  multiAgentRunToTraceEvents,
  resolveSelectedEdgeId,
  resolveSelectedNodeId,
} = await import("../src/app/playground/visualization/plans.ts");
const { buildPlaybackTimeline, getPlaybackFrameAt } = await import(
  "../src/app/playground/visualization/playback.ts"
);
const { useVisualizationStore } = await import(
  "../src/app/stores/playground/visualization-store.ts"
);

async function withEnv(vars, fn) {
  const prev = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return await fn();
  } finally {
    for (const k of Object.keys(vars)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

async function withMockFetch(impl, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = orig;
  }
}

test("Phase 12 BFF /api/playground/agents/* enforces safe header allowlists and incremental SSE streaming", async () => {
  resetBffRateLimits();
  await withEnv(
    { SIMULATOR_API_URL: "https://backend.example.com", PLAYGROUND_API_TOKEN: "p12-bff-tok" },
    async () => {
      await withMockFetch(
        async (url) => {
          assert.match(String(url), /\/api\/playground\/agents$/);
          return new Response(JSON.stringify({ agents: [{ agent_type: "coordinator" }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
        async () => {
          const res = await agentsListRoute.GET(
            new Request("http://localhost:3000/api/playground/agents")
          );
          assert.equal(res.status, 200);
          assert.equal((await res.json()).agents[0].agent_type, "coordinator");
        }
      );

      let seenRunHeaders = null;
      await withMockFetch(
        async (_url, init) => {
          seenRunHeaders = new Headers(init?.headers);
          return new Response(
            JSON.stringify({ execution_id: "exec_ma_bff", status: "COMPLETED" }),
            {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "X-Execution-Id": "exec_ma_bff",
                "X-Idempotent-Replay": "true",
              },
            }
          );
        },
        async () => {
          const req = new Request("http://localhost:3000/api/playground/agents/run", {
            method: "POST",
            headers: {
              "Idempotency-Key": "idem-p12-1",
              "X-Execution-Id": "exec_ma_bff",
              "X-Approval-Id": "apr_p12",
              "X-User-Id": "spoofed-operator",
              "X-Approver-Id": "spoofed-approver",
            },
            body: JSON.stringify({ query: "PEP 518" }),
          });
          const res = await agentsRunRoute.POST(req);
          assert.equal(res.status, 200);
          assert.equal(res.headers.get("x-execution-id"), "exec_ma_bff");
          assert.equal(seenRunHeaders.get("idempotency-key"), "idem-p12-1");
          assert.equal(seenRunHeaders.get("x-execution-id"), "exec_ma_bff");
          assert.equal(seenRunHeaders.get("x-approval-id"), "apr_p12");
          assert.equal(seenRunHeaders.get("x-user-id"), null);
          assert.equal(seenRunHeaders.get("x-approver-id"), null);
        }
      );

      const enc = new TextEncoder();
      await withMockFetch(
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  enc.encode('data: {"type":"RUN_STARTED","threadId":"t","runId":"exec_ma_sse"}\n\n')
                );
                controller.enqueue(
                  enc.encode('data: {"type":"RUN_FINISHED","threadId":"t","runId":"exec_ma_sse"}\n\n')
                );
                controller.close();
              },
            }),
            {
              status: 200,
              headers: {
                "Content-Type": "text/event-stream",
                "X-Execution-Id": "exec_ma_sse",
              },
            }
          ),
        async () => {
          const req = new Request("http://localhost:3000/api/playground/agents/stream", {
            method: "POST",
            headers: { "Idempotency-Key": "idem-p12-sse" },
            body: JSON.stringify({ query: "PEP 518" }),
          });
          const res = await agentsStreamRoute.POST(req);
          assert.equal(res.status, 200);
          assert.equal(res.headers.get("x-execution-id"), "exec_ma_sse");
          assert.match(await res.text(), /"type":"RUN_FINISHED"/);
        }
      );
    }
  );
});

test("Phase 12 multi_agent 2D/3D visualization plans, bidirectional mappings, and playback timelines", () => {
  const plan2d = buildVisualizationPlan("multi_agent", { rendererMode: "2d" });
  const plan3d = buildVisualizationPlan("multi_agent", { rendererMode: "3d" });

  assert.equal(plan2d.nodes.length, 8);
  assert.equal(plan3d.nodes.length, 8);
  assert.equal(plan2d.edges.length, 9);
  assert.equal(plan3d.edges.length, 9);

  for (const node of plan2d.nodes) {
    const mapped3d = resolveSelectedNodeId(plan3d, node.id);
    assert.ok(mapped3d, `2D node ${node.id} should map to 3D`);
    assert.equal(resolveSelectedNodeId(plan2d, mapped3d), node.id);
  }
  for (const edge of plan2d.edges) {
    const mapped3d = resolveSelectedEdgeId(plan3d, edge.id);
    assert.ok(mapped3d, `2D edge ${edge.id} should map to 3D`);
    assert.equal(resolveSelectedEdgeId(plan2d, mapped3d), edge.id);
  }

  const demoSteps = buildMultiAgentDemoSteps();
  assert.equal(demoSteps.length, 5);

  const demoTimeline = buildPlaybackTimeline({
    architecture: "multi_agent",
    rendererMode: "3d",
    executionSource: "demo",
    query: "PEP 518",
  });
  assert.equal(demoTimeline.totalSteps, 5);
  assert.deepEqual(getPlaybackFrameAt(demoTimeline, 0)?.activeNodeIds, ["coordinator"]);

  const trace = multiAgentRunToTraceEvents({
    execution_id: "exec_ma_viz",
    coordinator_agent_id: "agt_coord",
    status: "FAILED",
    query: "q",
    answer: "Partial",
    partial_completion: true,
    completed_tasks: ["t_plan"],
    failed_tasks: ["t_tool"],
    cancelled_tasks: [],
    waiting_approval_tasks: [],
    tasks: [
      {
        task_id: "t_plan",
        depth: 1,
        agent_id: "agt_p",
        agent_type: "planner_agent",
        status: "COMPLETED",
      },
      {
        task_id: "t_tool",
        depth: 1,
        agent_id: "agt_t",
        agent_type: "tool_operator_agent",
        status: "WAITING_FOR_APPROVAL",
      },
    ],
    budget: {},
    ownership: {
      user_session_scope: {},
      parent_agent_scope: {},
      child_agent_scopes: {},
      shared_task_context: {},
      tool_execution_records: [],
      final_aggregated_result: null,
      version: 2,
    },
    events: [],
    warnings: [],
    total_latency_ms: 12,
  });

  const realTimeline = buildPlaybackTimeline({
    architecture: "multi_agent",
    rendererMode: "3d",
    executionSource: "real",
    trace,
  });
  assert.ok(realTimeline.totalSteps >= 4);

  // Round 1 checks: honest coordinator statuses + parallel DAG edge preservation + BFF rate limit
  const toTrace = multiAgentRunToTraceEvents({
    execution_id: "exec_ma_to",
    coordinator_agent_id: "agt_coord",
    status: "TIMED_OUT",
    query: "q",
    answer: "",
    partial_completion: false,
    completed_tasks: [],
    failed_tasks: ["t_ret"],
    cancelled_tasks: [],
    waiting_approval_tasks: [],
    tasks: [],
    budget: {},
    ownership: {
      user_session_scope: {},
      parent_agent_scope: {},
      child_agent_scopes: {},
      shared_task_context: {},
      tool_execution_records: [],
      final_aggregated_result: null,
      version: 1,
    },
    events: [],
    warnings: [],
    total_latency_ms: 10,
  });
  assert.equal(toTrace[0]?.status, "error");
  assert.equal(toTrace[toTrace.length - 1]?.status, "error");

  const aprTrace = multiAgentRunToTraceEvents({
    execution_id: "exec_ma_apr_ui",
    coordinator_agent_id: "agt_coord",
    status: "APPROVAL_PENDING",
    query: "q",
    answer: "",
    partial_completion: false,
    completed_tasks: [],
    failed_tasks: [],
    cancelled_tasks: [],
    waiting_approval_tasks: [],
    tasks: [],
    budget: {},
    ownership: {
      user_session_scope: {},
      parent_agent_scope: {},
      child_agent_scopes: {},
      shared_task_context: {},
      tool_execution_records: [],
      final_aggregated_result: null,
      version: 1,
    },
    events: [],
    warnings: [],
    total_latency_ms: 5,
  });
  assert.equal(aprTrace[0]?.status, "fallback");
  assert.equal(aprTrace[aprTrace.length - 1]?.status, "fallback");

  const workspaceSrc = fs.readFileSync(
    path.join(SIMULATOR_UI_ROOT, "src/app/playground/components/playground-workspace.tsx"),
    "utf8"
  );
  assert.match(workspaceSrc, /isApprovalPending409/);

  const parTrace = multiAgentRunToTraceEvents({
    execution_id: "exec_ma_par",
    coordinator_agent_id: "agt_coord",
    status: "COMPLETED",
    query: "q",
    answer: "ok",
    partial_completion: false,
    completed_tasks: ["t_plan", "t_retrieve", "t_graph"],
    failed_tasks: [],
    cancelled_tasks: [],
    waiting_approval_tasks: [],
    tasks: [
      { task_id: "t_plan", depth: 1, agent_id: "a1", agent_type: "planner_agent", status: "COMPLETED" },
      { task_id: "t_retrieve", parent_task_id: "t_plan", depth: 2, agent_id: "a2", agent_type: "retriever_agent", status: "COMPLETED" },
      { task_id: "t_graph", depth: 1, agent_id: "a3", agent_type: "graph_agent", status: "COMPLETED" },
    ],
    budget: {},
    ownership: {
      user_session_scope: {},
      parent_agent_scope: {},
      child_agent_scopes: {},
      shared_task_context: {},
      tool_execution_records: [],
      final_aggregated_result: null,
      version: 2,
    },
    events: [],
    warnings: [],
    total_latency_ms: 15,
  });
  const parTimeline = buildPlaybackTimeline({
    architecture: "multi_agent",
    rendererMode: "3d",
    executionSource: "real",
    trace: parTrace,
  });
  const graphFrame = parTimeline.events.find((ev) => ev.activeNodeIds.includes("graph_agent"));
  assert.ok(graphFrame && graphFrame.activeEdgeIds.includes("coordinator->graph_agent"));

  const agentsListSrc = fs.readFileSync(
    path.join(SIMULATOR_UI_ROOT, "src/app/api/playground/agents/route.ts"),
    "utf8"
  );
  assert.match(agentsListSrc, /checkBffRateLimit/);

  const store = useVisualizationStore.getState();
  store.setArchitectureId("multi_agent");
  store.setRendererMode("3d");
  store.setExecutionSource("demo");
  assert.equal(useVisualizationStore.getState().architectureId, "multi_agent");
  assert.equal(useVisualizationStore.getState().executionSource, "demo");
});
