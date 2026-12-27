# Phase 11.1 Security Architecture — Authorization & Bound Human Approval

## 1. Security Model & Non-Negotiable Boundaries

Phase 11.1 eliminates unauthenticated side-effecting tool execution, trust in client/model role claims, and unbound approvals across [authorization.py](file:///d:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/authorization.py), [store.py](file:///d:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/store.py), and [server.py](file:///d:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/server.py).

```text
HTTP Caller ──▶ BFF (strips X-User-Id / X-Approver-Id) ──▶ FastAPI (_resolve_caller_identity)
                                                                │
   role = "operator" ONLY if user_id in PLAYGROUND_OPERATOR_USERS else "executor"
   agent_id = agt_<sha256(agent_type:role:user_id:session_id)[:12]>
                                                                ▼
                                                    authorize_and_execute_tool(...)
                                                      1. Tool lookup & strict extra="forbid" Pydantic validation
                                                      2. store.is_revoked(user, session, agent, required_perms)
                                                      3. Capability & tool allowlist check
                                                      4. approval_policy == "required" ? -> Bound SQLite Approval
                                                      5. Execute handler inside bounded timeout + audit_log
```

## 2. Server-Controlled Roles & Capabilities

| Role | Source of Truth | Allowed Capabilities | Registered Tools |
|---|---|---|---|
| `reader` | Default / fallback for any unknown/spoofed role claim | `corpus:read`, `retrieval:read` | `corpus.read_docs`, `retrieval.search` |
| `executor` | Standard HTTP caller (`_resolve_caller_identity`) | `playground:run`, `corpus:read`, `retrieval:read`, `graph:read` | `corpus.read_docs`, `retrieval.search` |
| `operator` | Explicit server allowlist `PLAYGROUND_OPERATOR_USERS` | Above + `graph:build`, `graph:write`, `cache:write` | All 4 tools (high-risk tools require bound approval) |

Untrusted headers or prompt/model outputs (`role`, `allowed_tools`) never elevate privileges. Caller identity headers (`X-User-Id`, `X-Session-Id`, `X-Approver-Id`) are excluded from Next.js BFF client header forwarding via `extractSafeExecutionHeaders`.

## 3. Bound Single-Use Human Approval Lifecycle

High-risk tools (`graph.rebuild_index`, `cache.purge_graphs`, and `/api/playground/graph/index` when `force_rebuild=True`) enforce cryptographic argument binding stored atomically in SQLite (`BEGIN IMMEDIATE`):
- **Binding Tuple:** `(approval_id, execution_id, user_id, session_id, tool_id, args_digest, policy_version)` where `args_digest` is canonical SHA-256 JSON.
- **Anti-Self-Approval & Bot Rejection:** Production (`PLAYGROUND_ENV=production`) blocks self-approval when `PLAYGROUND_APPROVERS` is unset; `PLAYGROUND_APPROVERS` enforces explicit allowlisted human approvers; `_BOT_APPROVER_RE` rejects agent/llm/bot approver IDs (`403`).
- **Atomic Single-Use Consumption:** `verify_and_consume_approval` validates ownership, exact `args_digest`, `policy_version`, `APPROVED` state, and `expires_at` before atomically transitioning `APPROVED -> CONSUMED` inside `BEGIN IMMEDIATE` so concurrent threads/requests yield strictly one winner.
- **Force-Rebuild Bypass Closure:** `force_rebuild=True` is unconditionally blocked (`403`) on `/api/playground/run`, `/api/playground/stream`, and `/api/playground/compare`.
