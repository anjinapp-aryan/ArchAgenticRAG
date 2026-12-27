# Phase 12 Architecture — Multi-Agent Boundaries & Coordination

## 1. Foundation Baseline (M0)

- **Branch / HEAD:** `feat/rag-simulator` at commit `0ab1e01` (`fix(playground): close Foundation Recovery security, concurrency, and streaming gaps`)
- **Frozen Artifacts:** `guard.py verify` -> `14 OK, 0 MISMATCH, 0 SKIPPED`
- **Foundation Gate:** **PASS** (no critical Phase 11.2 security regressions discovered). All existing single-tool and 5-architecture RAG endpoints remain intact.

### Four Known Foundation Limitations (Carried Forward, Not Claimed Resolved)

1. **Process-local rate limiting:** `SlidingWindowRateLimiter` ([security.py](file:///D:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/security.py)) and BFF `rateLimitBuckets` ([bff-security.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/lib/bff-security.ts)) are in-memory per process/instance. Multi-replica deployments require external/edge rate limiting.
2. **SQLite persistence locality:** Durable idempotency, bound approvals, revocations, multi-agent state, and delegation records (`playground_state.db`) survive restarts only when `PLAYGROUND_CACHE_DIR` resides on persistent disk.
3. **No default per-user authentication:** The Next.js BFF relies on Origin validation, rate limits, body caps, and shared `PLAYGROUND_API_TOKEN` without per-end-user identity sessions; end-user accountability in production requires an external authenticating proxy/IdP.
4. **Non-transactional external LLM/tool calls:** External provider and side-effecting tool calls cannot be rolled back once dispatched. Phase 12 disables automatic retries on `ToolTimeoutError` and caps `tool_operator_agent` at `max_attempts = 1` to avoid duplicate dispatch of non-idempotent actions.

## 2. Layered Architecture

```mermaid
flowchart LR
    UI["Playground UI (multi_agent mode)"] --> BFF["Next.js BFF /api/playground/agents/*"]
    BFF --> API["FastAPI server.py (/api/playground/agents/*)"]
    API --> AUTH["Phase 11.1 authorization.py + revocations"]
    API --> STORE["Phase 11.2 store.py (SQLite WAL + versioned tables)"]
    API --> COORD["multi_agent.py (LangGraph StateGraph coordinator)"]
    COORD --> AGUI["agui.py (stream_multi_agent_events SSE)"]
    COORD --> SPEC["Registered Specialists (planner, retriever, graph, tool_operator, verifier)"]
    SPEC --> TOOLS["Controlled ToolRegistry + bound approvals"]
```

### Coordinator Graph Topology

`run_multi_agent_workflow` compiles a deterministic `langgraph.graph.StateGraph` (`phase12_multi_agent_coordinator`):

`START -> plan -> schedule_wave -> (execute_wave | finalize) -> aggregate_wave -> (schedule_wave | finalize) -> END`

- `schedule_wave`: checks cancellation/deadline, cascades `DEPENDENCY_UNSATISFIED` (terminal `CANCELLED`) and `APPROVAL_PAUSED` (non-terminal `WAITING_FOR_APPROVAL`), and dispatches at most `budget.max_parallel_agents` ready tasks.
- `execute_wave`: runs sequential (`len == 1` or `max_parallel_agents == 1`) or bounded `ThreadPoolExecutor` parallel waves, then commits an optimistic-versioned ownership snapshot.
- `aggregate_wave`: honors `fail_fast` vs `continue_independent` policies, persists skipped tasks, and halts cleanly on `WAITING_FOR_APPROVAL` with non-terminal sibling pause records so resumption succeeds.
- `recursion_limit`: `max(16, len(validated_nodes) * 4 + 8)`.

## 3. Execution State Ownership Scopes

`StateOwnershipSnapshot` partitions state into explicit, versioned scopes persisted in `multi_agent_executions.ownership_json`:

| Scope | Owner | Contents |
|---|---|---|
| `user_session_scope` | Server request auth | `user_id`, `session_id`, `caller_role`, `execution_id` |
| `parent_agent_scope` | Coordinator | `agent_id`, `agent_type`, `allowed_capabilities`, `failure_policy` |
| `child_agent_scopes` | Per-task server identity | `agent_id`, `agent_type`, `parent_task_id`, `depth`, `status`, `allowed_tools` |
| `shared_task_context` | Coordinator (read-only to children) | Redacted `query`, `corpus_mode`, `completed_summaries` |
| `tool_execution_records` | Append-only under lock | `task_id`, `tool_id`, `child_execution_id`, audit `meta` |
| `final_aggregated_result` | Coordinator finalize | `status`, `completed_tasks`, `failed_tasks`, `cancelled_tasks`, `partial_completion`, redacted `answer` |

Terminal states (`COMPLETED`, `FAILED`, `CANCELLED`, `TIMED_OUT`) are immutable across `multi_agent_executions` and `delegation_records` via `BEGIN IMMEDIATE` guards in [store.py](file:///D:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/store.py).

## 4. API & Visualization Surface

- **Backend:** `GET /api/playground/agents` (rate-limited 60/min), `POST /api/playground/agents/run` (20/min), `POST /api/playground/agents/stream` (20/min), `GET /api/playground/agents/executions/{execution_id}`.
- **Next.js BFF:** [route.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/api/playground/agents/route.ts), [run/route.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/api/playground/agents/run/route.ts), [stream/route.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/api/playground/agents/stream/route.ts).
- **2D/3D Visualization:** Reuses existing SVG/React Three Fiber engine via `multi_agent` topology (`8` nodes, `9` edges, bidirectional 2D↔3D maps) in [multi-agent-3d.ts](file:///D:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/playground/visualization/multi-agent-3d.ts). All 5 existing RAG architectures remain unchanged.
