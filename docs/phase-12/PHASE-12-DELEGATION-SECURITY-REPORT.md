# Phase 12 Delegation Security Report

## 1. Enforced Security Boundaries

| Control | Mechanism | Verification |
|---|---|---|
| Delegation authority | Caller must hold `agent:delegate`; parent spec must have `can_delegate=True` and target in `allowed_delegate_targets`. | `reader` caller & leaf `retriever_agent` delegation rejected (`UnauthorizedDelegationError`). |
| Bounded delegation budgets | `ExecutionBudget` defaults: `max_agents=5` (`1..8`), `max_depth=2` (`1..3`), `max_parallel_agents=2` (`1..4`), `max_duration_s=60.0` (`1..180`), `max_tool_calls=8` (`1..16`), `max_retries=1` (`0..2`), `max_context_chars=12_000`, `max_tokens=4096` (declared; default specialists do not invoke LLMs). | Depth, agent count, parallel concurrency cap, and `graph_agent` `tool_budget` exhaustion tested. |
| Recursion & cycle prevention | `allow_recursive_delegation=False` by default; parent-chain cycle walk + `graphlib.TopologicalSorter` detect self-parent, parent cycles, and `depends_on` DAG cycles. | `CircularDelegationError` and `RecursiveDelegationError` tests pass. |
| Permission narrowing | `resolve_child_agent_identity` computes `parent.allowed_capabilities & spec.capabilities` and `parent.allowed_tools & spec.allowed_tools`. | Non-operator delegating `tool_operator_agent` for `graph.rebuild_index` returns `AUTHORIZATION_DENIED`. |
| Bound human approvals | Side-effecting child tools execute under `child_execution_id = f"{execution_id}::{task_id}"` via `authorize_and_execute_tool`. Single-use approval bound to user, session, child execution, tool, and SHA-256 args digest. | Bot/agent self-approval rejected (`403`); approval replay blocked; targeted `X-Approval-Id` does not fail sibling tool tasks. |
| Runtime revocations | Checked for caller before planning, for both caller and child `agent_id` before each task, and inside `authorize_and_execute_tool`. | Revoking child `graph:write` and caller `agent:delegate` verified (`AUTHORIZATION_DENIED` / `403`). |
| Untrusted child output fence | All child outputs are sanitized (`redact_secrets`, disallowed key strip), re-validated against `output_schema`, and wrapped in `UntrustedChildOutput(untrusted_data=True)`. | Malicious prompt-injection string cannot grant `operator` role or leak embedded secret tokens. |
| Cross-user resume oracle defense | `_verify_multi_agent_resume_plan` checks `existing_exec["user_id"] != user_id` before comparing `plan_digest` (returns generic `409`). | Tested (`P12-R1-01`). |
| Terminal-state immutability & ownership | `save_multi_agent_execution` enforces `user_id` match and rejects terminal overwrites; `update_multi_agent_execution_versioned` checks version first then rejects terminal mutations; `upsert_delegation_record` rejects updates from any terminal status (`COMPLETED`, `FAILED`, `CANCELLED`, `TIMED_OUT`) and checks `cur.rowcount == 1`. | Tested (`P12-R1-02`). |
| Phase 11.2 lifecycle preservation | `RUNNING -> APPROVAL_PENDING` removed from global `LEGAL_LIFECYCLE_TRANSITIONS[RUNNING]` and restricted strictly to `_AGENT_RESUME_OPS` inside `transition_execution`. | Single-tool `RUNNING -> APPROVAL_PENDING` rejected (`P12-R1-13`). |
| Non-transactional retry discipline | Automatic retry on `ToolTimeoutError` disabled (timed-out thread may still be running); `tool_operator_agent` capped at `max_attempts=1`. | Tested (`P12-R1-04`). |
| BFF header allowlists | `/api/playground/agents/run` and `/stream` forward only `extractSafeExecutionHeaders(req)` and strip `X-User-Id` / `X-Approver-Id`. | Verified in `phase12-multi-agent.test.mjs`. |

## 2. Residual Security Risks / Accepted Limitations

1. **No default per-user authentication in BFF:** Inherited Foundation limitation #3; `PLAYGROUND_API_TOKEN` is shared unless fronted by an authenticating proxy/IdP.
2. **Process-local rate limits:** Inherited Foundation limitation #1 (`agents_list` 60/min, `agents_run` 20/min, `agents_stream` 20/min).
3. **LLM token budget enforcement:** `ExecutionBudget.max_tokens` is validated and stored in `multi_agent_executions.budget_json`, but built-in specialists use deterministic corpus/graph retrieval without LLM calls; custom LLM-backed handlers must enforce token metering externally.
4. **Post-timeout thread continuation:** Python `ThreadPoolExecutor` cannot forcibly terminate a running thread; timed-out tasks fail/timeout immediately without retrying, but non-cooperative code may still finish in the background (non-transactional side-effect constraint).
5. **Global SQLite write locality:** Inherited Foundation limitation #2.
