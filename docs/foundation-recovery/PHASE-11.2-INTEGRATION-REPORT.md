# Phase 11.2 Integration Report — Security, Streaming & Durable Idempotency

## 1. Execution Lifecycle State Machine

Implemented in [store.py](file:///d:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/store.py) via `ExecutionStatus` (`CREATED`, `AUTHORIZATION_PENDING`, `APPROVAL_PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`, `TIMED_OUT`), `TERMINAL_EXECUTION_STATUSES`, and `LEGAL_LIFECYCLE_TRANSITIONS`:
- **Atomic SQLite Persistence:** `execution_records` and `idempotency_records` run in WAL mode with `BEGIN IMMEDIATE` write locks, surviving process restarts cleanly.
- **Terminal Immutability:** `COMPLETED`, `FAILED`, `CANCELLED`, and `TIMED_OUT` reject further transitions (`IllegalLifecycleTransitionError`), preventing disconnected or failed streams from later recording `COMPLETED`.
- **Stream Disconnect & Teardown Durability:** Both `stream_playground_events` and `stream_controlled_tool_events` in [agui.py](file:///d:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/agui.py) enforce outer `try/finally` finalization (`CANCELLED` / `499`) on `is_disconnected()`, `asyncio.CancelledError`, and `GeneratorExit` (`aclose()`).

## 2. Durable Idempotency & Replay Integration

Scoped per `(user_id, operation, idempotency_key)` with canonical SHA-256 request digests (`canonical_request_digest`) across:
- `POST /api/playground/run`
- `POST /api/playground/stream`
- `POST /api/playground/tools/execute`
- `POST /api/playground/tools/stream`
- `GET /api/playground/executions/{execution_id}`

Key semantics wired in [server.py](file:///d:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/server.py):
- Concurrent identical keys allow strictly one `EXECUTE` winner; overlapping callers receive HTTP `409 EXECUTION_IN_PROGRESS`.
- Mismatched parameters with an existing key fail closed with HTTP `409`.
- Completed runs return `X-Idempotent-Replay: true` and `X-Execution-Id` (JSON replay for `/run` and `/tools/execute`; ordered AG-UI `stream_idempotent_replay_events` for `/stream` and `/tools/stream`) without duplicating RAG or tool side effects.
- Failed/timed-out runs replay their error state unless `retryable=1` and `X-Retry-Failed: true` is supplied, which rotates `execution_id` cleanly. Cancelled executions (`retryable=0`) never retry or replay as `RUN_FINISHED`.
- `APPROVAL_PENDING` resumption validates owner `user_id` AND restricts operations to `{"playground.tool_execute", "playground.tool_stream"}`.

## 3. Next.js 14 BFF Synchronization

Extended [bff-security.ts](file:///d:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/lib/bff-security.ts) (`extractSafeExecutionHeaders`, `pickForwardResponseHeaders`, `proxyAguiStreamPost`), updated [run/route.ts](file:///d:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/api/playground/run/route.ts) and [stream/route.ts](file:///d:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/api/playground/stream/route.ts), and added [tools/stream/route.ts](file:///d:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/api/playground/tools/stream/route.ts) plus [executions/[executionId]/route.ts](file:///d:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/app/api/playground/executions/%5BexecutionId%5D/route.ts).
