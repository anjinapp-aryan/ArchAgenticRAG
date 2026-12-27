# AG-UI Streaming Architecture

## 1. Protocol & Reuse Evaluation (M0 Decision)

An audit of the baseline repository (`feat/rag-simulator` at `67c9084`) established that Next.js `simulator-ui` previously wrapped synchronous FastAPI `/api/simulate` responses inside a synthetic `X-Vercel-AI-Data-Stream: v1` payload, while `/api/playground/run` returned synchronous JSON only.

Official AG-UI event semantics (MIT license, CopilotKit / AG-UI protocol) were evaluated against the repository's reuse policy (`REUSE -> ADAPT -> COMPOSE -> REFERENCE -> BUILD`):
- **Decision:** **ADAPT** official AG-UI SSE schemas directly onto existing Pydantic (`pydantic==2.13.5`) and FastAPI (`StreamingResponse`) dependencies rather than introducing a separate agent framework (`0` new Python or JS runtime dependencies added).

## 2. End-to-End Streaming Topology

```text
Browser / Experiment & Playground UI
  └─▶ Next.js 14 BFF Routes (simulator-ui)
        ├─ /api/playground/stream         ──▶ SSE passthrough (pipeAguiSseStream)
        ├─ /api/playground/tools/stream   ──▶ SSE passthrough (pipeAguiSseStream)
        └─ /api/chat                      ──▶ SSE-to-AI-SDK-v1 incremental adapter (createAguiToVercelDataStream)
              └─▶ Python FastAPI Backend
                    ├─ POST /api/playground/stream        ──▶ stream_playground_events -> run_strategy()
                    └─ POST /api/playground/tools/stream  ──▶ stream_controlled_tool_events -> authorize_and_execute_tool()
```

## 3. Typed Event Model & Ordering

Defined in [agui.py](file:///d:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/agui.py):
- Lifecycle & progress events: `RUN_STARTED`, `STEP_STARTED`, `STEP_FINISHED`, `STATE_SNAPSHOT`, `CUSTOM`, `RUN_FINISHED`, `RUN_ERROR`.
- Tool-like RAG & controlled tool events: `TOOL_CALL_START`, `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `TOOL_CALL_RESULT`.
- Token delivery events: `TEXT_MESSAGE_START`, `TEXT_MESSAGE_CONTENT`, `TEXT_MESSAGE_END`.
- Every event carries monotonically increasing `sequence` numbers encoded via `AGUIEventEncoder.encode(...)` (`data: <json>\n\n`), scrubbing secrets and file paths via `sanitize_snapshot_payload` and `redact_secrets`.

## 4. Real Execution Bridge & Cancellation Semantics

- Worker execution runs inside `asyncio.to_thread` pushing real `_ObservedTraceList` updates (`TraceEvent`) and real LangChain `chain.stream` token deltas into an `asyncio.Queue` without fabricating artificial progress steps.
- Client disconnect (`request.is_disconnected()`), stream timeout (`deadline`), or generator teardown (`asyncio.CancelledError` / `GeneratorExit` via `aclose()`) sets the shared `threading.Event` (`stop_event`), raises `RunCancelledError` inside `strategies.py`, closes any open `TEXT_MESSAGE_START` block, emits `RUN_ERROR(code="CANCELLED"|"TIMEOUT")` (never `RUN_FINISHED`), and finalizes durable state via `finally:` cleanup.
- Next.js BFF transforms ([bff-security.ts](file:///d:/WORK_SPACE/ArchAgenticRAG/simulator-ui/src/lib/bff-security.ts)) process chunks incrementally, ignore trailing buffers after client `abort`, drop post-terminal text frames, and never convert `RUN_ERROR` or truncated upstream streams into fake completion frames.
