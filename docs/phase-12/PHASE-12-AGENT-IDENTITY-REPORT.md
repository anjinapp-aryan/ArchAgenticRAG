# Phase 12 Agent Identity & Capability Report

## 1. Server-Controlled Identity Model

Agent identities are issued strictly server-side from `_ROLE_POLICIES` ([authorization.py](file:///D:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/authorization.py)) and `AgentRegistry` ([multi_agent.py](file:///D:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/multi_agent.py)). Client/LLM-supplied `role`, `allowed_tools`, `allowed_capabilities`, `capabilities`, `system_prompt`, `policy_override`, and `approval_override` keys are stripped by `sanitize_delegated_context` and rejected by `ConfigDict(extra="forbid")`.

`AgentInstanceIdentity` (frozen Pydantic model) binds:
- `agent_id`: deterministic SHA-256 prefix `agt_<12-hex>` derived from `(execution_id, task_id, agent_type, user_id, session_id)`.
- `agent_type`, `role`, `description`, `policy_version` (`"v1"`).
- `allowed_capabilities`, `allowed_tools` (effective narrowed sets).
- `execution_id`, `task_id`, `parent_task_id`, `depth`, `status` (`AgentLifecycleStatus`).
- `timeout_s`, `max_retries`, `user_id`, `session_id`.

## 2. Bounded Registered Agents (`build_default_agent_registry`)

| `agent_type` | Role | `can_delegate` | Allowed Delegate Targets | Capabilities | Allowed Tools | Default Timeout |
|---|---|---|---|---|---|---|
| `coordinator` | `orchestrator` | `True` | `planner_agent`, `retriever_agent`, `graph_agent`, `tool_operator_agent`, `verifier_agent` | `agent:delegate`, `corpus:read`, `retrieval:read`, `graph:build`, `graph:write`, `cache:write`, `playground:run` | `corpus.read_docs`, `retrieval.search`, `graph.rebuild_index`, `cache.purge_graphs` | `60.0s` |
| `planner_agent` | `planner` | `True` | `retriever_agent`, `graph_agent` | `agent:delegate`, `corpus:read`, `retrieval:read` | `corpus.read_docs`, `retrieval.search` | `20.0s` |
| `retriever_agent` | `retriever` | `False` | `∅` | `corpus:read`, `retrieval:read` | `corpus.read_docs`, `retrieval.search` | `25.0s` |
| `graph_agent` | `graph_specialist` | `False` | `∅` | `corpus:read`, `graph:build` | `corpus.read_docs` | `25.0s` |
| `tool_operator_agent` | `tool_operator` | `False` | `∅` | `corpus:read`, `retrieval:read`, `graph:build`, `graph:write`, `cache:write` | `corpus.read_docs`, `retrieval.search`, `graph.rebuild_index`, `cache.purge_graphs` | `45.0s` |
| `verifier_agent` | `verifier` | `False` | `∅` | `corpus:read`, `retrieval:read` | `corpus.read_docs`, `retrieval.search` | `20.0s` |

## 3. Caller Role Policies (`authorization.py`)

- `reader`: `corpus:read`, `retrieval:read` (no `agent:delegate` — blocked from orchestration).
- `executor`: `corpus:read`, `retrieval:read`, `graph:build`, `playground:run`, `agent:delegate`; tools `corpus.read_docs`, `retrieval.search`.
- `operator`: adds `graph:write`, `cache:write`; tools `graph.rebuild_index`, `cache.purge_graphs`.

Unknown or model-invented `agent_type` values raise `UnknownAgentError` (`HTTP 404` on `/api/playground/agents/run` and `UNKNOWN_AGENT` on `/stream`). Dynamic agent creation is prohibited.

## 4. Strict I/O Schemas

Every registered agent declares `input_schema` and `output_schema` subclassing `_StrictAgentModel` (`extra="forbid"`):
- `CoordinatorInput` / `CoordinatorOutput`
- `PlannerInput` / `PlannerOutput`
- `RetrieverInput` / `RetrieverOutput`
- `GraphAgentInput` / `GraphAgentOutput`
- `ToolOperatorInput` / `ToolOperatorOutput`
- `VerifierInput` / `VerifierOutput`

Both delegation inputs (pre-dispatch) and specialist outputs (post-sanitization) are validated against these schemas.
