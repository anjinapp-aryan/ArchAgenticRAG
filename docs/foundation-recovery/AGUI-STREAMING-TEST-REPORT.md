# AG-UI Streaming Test Report

## 1. Test Scope & Suites Executed

| Suite | Scope Covered | Latest Observed Result | Test File |
|---|---|---|---|
| Python AG-UI Unit & Protocol Suite | Secret redaction, ordered event sequence on naive strategy, disconnect cancellation, exception & empty-answer semantics, timeout termination, HTTP `/api/playground/stream` auth & streaming | **6/6 PASS** (verified within 75/75 Playground run) | [test_agui_streaming.py](file:///d:/WORK_SPACE/ArchAgenticRAG/tests/playground/test_agui_streaming.py) |
| Phase 11.2 Streaming Lifecycle Integration | Real Starlette ASGI `http.disconnect` cancellation + replay `RUN_ERROR(CANCELLED)`, `aclose()`/`GeneratorExit` cleanup on both strategy & tool streams, `tools/stream` approval/auth/timeout SSE lifecycles, `STRATEGY_ERROR` code preservation | **PASS** (verified across all 7 tests in 75/75 Playground run) | [test_phase11_2_integration.py](file:///d:/WORK_SPACE/ArchAgenticRAG/tests/playground/test_phase11_2_integration.py) |
| Frontend BFF Streaming & Adapter Suite | `/api/playground/stream` malformed/truncated stream handling without false `RUN_FINISHED`, `/api/chat` incremental AG-UI-to-AI-SDK-v1 translation and upstream `RUN_ERROR` forwarding, `/api/playground/tools/stream` replay header preservation | **PASS** (verified within 85/85 `node --test` run) | [api-bff.test.mjs](file:///d:/WORK_SPACE/ArchAgenticRAG/simulator-ui/tests/api-bff.test.mjs) |

## 2. Specific Streaming Assertions Verified

- Monotonic `sequence` numbering without duplicates or skips in [test_agui_streaming.py](file:///d:/WORK_SPACE/ArchAgenticRAG/tests/playground/test_agui_streaming.py).
- Error and snapshot secret scrubbing (`nvapi-`, `sk-`, local file paths) across both live `RunErrorEvent` and persisted snapshots.
- Client disconnect (`is_disconnected` + raw ASGI `http.disconnect`) interrupts worker execution cleanly, emits `archagenticrag.run_cancelled` + `RUN_ERROR(code="CANCELLED")`, and never emits `RUN_FINISHED`.
- Early async generator teardown (`await gen.aclose()` / `await tgen.aclose()`) immediately after `RUN_STARTED` executes `finally:` cleanup and persists `ExecutionStatus.CANCELLED`.
- Next.js BFF transforms reject truncated/malformed upstream SSE streams with `RUN_ERROR` (`MALFORMED_EVENT` / interruption error) and prevent AI SDK v1 `finishReason: "stop"` emissions on upstream failures.
