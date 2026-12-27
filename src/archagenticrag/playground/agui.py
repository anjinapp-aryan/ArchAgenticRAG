"""AG-UI compatible typed streaming protocol models, SSE encoder, and FastAPI runner.

Adapts official AG-UI Protocol event types and wire schemas (MIT License;
https://github.com/ag-ui-protocol/ag-ui) onto ArchAgenticRAG's existing Pydantic v2
and FastAPI StreamingResponse stack without adding duplicate agent frameworks.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import suppress
from enum import StrEnum
import json
import logging
import threading
import time
from typing import Any, Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field

from archagenticrag.playground.authorization import (
    AgentIdentity,
    ApprovalInvalidError,
    ApprovalRequiredError,
    AuthorizationDeniedError,
    ExecutionContext,
    InvalidToolArgumentsError,
    ToolNotFoundError,
    ToolRegistry,
    ToolTimeoutError,
    authorize_and_execute_tool,
)
from archagenticrag.playground.multi_agent import (
    AgentRegistry,
    BudgetExceededError,
    CircularDelegationError,
    InvalidDelegationError,
    MultiAgentRunRequest,
    MultiAgentRunResponse,
    RecursiveDelegationError,
    UnauthorizedDelegationError,
    UnknownAgentError,
    run_multi_agent_workflow,
)
from archagenticrag.playground.providers import redact_secrets
from archagenticrag.playground.schemas import PlaygroundRequest, PlaygroundResponse, TraceEvent
from archagenticrag.playground.security import sanitize_error_detail
from archagenticrag.playground.store import ExecutionStatus, PlaygroundStateStore
from archagenticrag.playground.strategies import RunCancelledError, run_strategy

_LOGGER = logging.getLogger("archagenticrag.playground.agui")

TOOL_LIKE_STEPS = frozenset({"retrieve", "rerank", "graph_query", "graph_build"})


class AGUIEventType(StrEnum):
    """Official AG-UI wire event discriminator names."""

    RUN_STARTED = "RUN_STARTED"
    STEP_STARTED = "STEP_STARTED"
    STEP_FINISHED = "STEP_FINISHED"
    TEXT_MESSAGE_START = "TEXT_MESSAGE_START"
    TEXT_MESSAGE_CONTENT = "TEXT_MESSAGE_CONTENT"
    TEXT_MESSAGE_END = "TEXT_MESSAGE_END"
    TOOL_CALL_START = "TOOL_CALL_START"
    TOOL_CALL_ARGS = "TOOL_CALL_ARGS"
    TOOL_CALL_END = "TOOL_CALL_END"
    TOOL_CALL_RESULT = "TOOL_CALL_RESULT"
    STATE_SNAPSHOT = "STATE_SNAPSHOT"
    CUSTOM = "CUSTOM"
    RUN_FINISHED = "RUN_FINISHED"
    RUN_ERROR = "RUN_ERROR"


class _AGUIBaseEvent(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    type: AGUIEventType
    timestamp: int = Field(default_factory=lambda: int(time.time() * 1000))
    sequence: int | None = None


class RunStartedEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.RUN_STARTED] = AGUIEventType.RUN_STARTED
    thread_id: str = Field(alias="threadId")
    run_id: str = Field(alias="runId")


class StepStartedEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.STEP_STARTED] = AGUIEventType.STEP_STARTED
    step_name: str = Field(alias="stepName")


class StepFinishedEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.STEP_FINISHED] = AGUIEventType.STEP_FINISHED
    step_name: str = Field(alias="stepName")


class TextMessageStartEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.TEXT_MESSAGE_START] = AGUIEventType.TEXT_MESSAGE_START
    message_id: str = Field(alias="messageId")
    role: Literal["assistant", "user", "system", "tool"] = "assistant"


class TextMessageContentEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.TEXT_MESSAGE_CONTENT] = AGUIEventType.TEXT_MESSAGE_CONTENT
    message_id: str = Field(alias="messageId")
    delta: str = Field(min_length=1)


class TextMessageEndEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.TEXT_MESSAGE_END] = AGUIEventType.TEXT_MESSAGE_END
    message_id: str = Field(alias="messageId")


class ToolCallStartEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.TOOL_CALL_START] = AGUIEventType.TOOL_CALL_START
    tool_call_id: str = Field(alias="toolCallId")
    tool_call_name: str = Field(alias="toolCallName")
    parent_message_id: str | None = Field(default=None, alias="parentMessageId")


class ToolCallArgsEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.TOOL_CALL_ARGS] = AGUIEventType.TOOL_CALL_ARGS
    tool_call_id: str = Field(alias="toolCallId")
    delta: str


class ToolCallEndEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.TOOL_CALL_END] = AGUIEventType.TOOL_CALL_END
    tool_call_id: str = Field(alias="toolCallId")


class ToolCallResultEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.TOOL_CALL_RESULT] = AGUIEventType.TOOL_CALL_RESULT
    message_id: str = Field(alias="messageId")
    tool_call_id: str = Field(alias="toolCallId")
    content: str
    role: Literal["tool"] = "tool"


class StateSnapshotEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.STATE_SNAPSHOT] = AGUIEventType.STATE_SNAPSHOT
    snapshot: dict[str, Any]


class CustomEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.CUSTOM] = AGUIEventType.CUSTOM
    name: str
    value: Any = None


class RunFinishedEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.RUN_FINISHED] = AGUIEventType.RUN_FINISHED
    thread_id: str = Field(alias="threadId")
    run_id: str = Field(alias="runId")
    result: Any = None


class RunErrorEvent(_AGUIBaseEvent):
    type: Literal[AGUIEventType.RUN_ERROR] = AGUIEventType.RUN_ERROR
    message: str
    code: str | None = None


AGUIEvent = (
    RunStartedEvent
    | StepStartedEvent
    | StepFinishedEvent
    | TextMessageStartEvent
    | TextMessageContentEvent
    | TextMessageEndEvent
    | ToolCallStartEvent
    | ToolCallArgsEvent
    | ToolCallEndEvent
    | ToolCallResultEvent
    | StateSnapshotEvent
    | CustomEvent
    | RunFinishedEvent
    | RunErrorEvent
)


class StreamPlaygroundRequest(PlaygroundRequest):
    """Stream request extending ``PlaygroundRequest`` with AG-UI correlation metadata."""

    thread_id: str | None = Field(default=None, max_length=128)
    run_id: str | None = Field(default=None, max_length=128)
    idempotency_key: str | None = Field(default=None, max_length=128)


def _scrub_nested(val: Any, *, max_str: int = 1200) -> Any:
    if isinstance(val, str):
        return redact_secrets(val, max_len=max_str)
    if isinstance(val, list):
        return [_scrub_nested(item, max_str=max_str) for item in val]
    if isinstance(val, dict):
        return {k: _scrub_nested(v, max_str=max_str) for k, v in val.items()}
    return val


def sanitize_snapshot_payload(snapshot: dict[str, Any]) -> dict[str, Any]:
    cleaned_snapshot = dict(snapshot)
    if isinstance(cleaned_snapshot.get("error"), str):
        cleaned_snapshot["error"] = sanitize_error_detail(cleaned_snapshot["error"])
    if "warnings" in cleaned_snapshot:
        cleaned_snapshot["warnings"] = _scrub_nested(cleaned_snapshot["warnings"], max_str=500)
    if "trace" in cleaned_snapshot:
        cleaned_snapshot["trace"] = _scrub_nested(cleaned_snapshot["trace"], max_str=1200)
    return cleaned_snapshot


class AGUIEventEncoder:
    """Encodes typed AG-UI events as Server-Sent Events (``data: <json>\\n\\n``)."""

    @staticmethod
    def sanitize_event(event: AGUIEvent) -> AGUIEvent:
        if isinstance(event, RunErrorEvent):
            return event.model_copy(
                update={"message": sanitize_error_detail(event.message)}
            )
        if isinstance(event, ToolCallResultEvent):
            return event.model_copy(
                update={"content": redact_secrets(event.content, max_len=2000)}
            )
        if isinstance(event, CustomEvent):
            return event.model_copy(update={"value": _scrub_nested(event.value, max_str=1000)})
        if isinstance(event, StateSnapshotEvent):
            return event.model_copy(update={"snapshot": sanitize_snapshot_payload(event.snapshot)})
        return event

    def encode(self, event: AGUIEvent) -> str:
        safe = self.sanitize_event(event)
        payload = safe.model_dump_json(by_alias=True, exclude_none=True)
        return f"data: {payload}\n\n"


def _chunk_text_deltas(text: str, chunk_size: int = 80) -> list[str]:
    if not text:
        return []
    return [text[i : i + chunk_size] for i in range(0, len(text), chunk_size)]


def _trace_event_to_agui(
    trace_ev: TraceEvent,
    *,
    message_id: str,
    next_seq: Callable[[], int],
    step_counter: int,
) -> list[AGUIEvent]:
    """Convert one real backend ``TraceEvent`` into ordered AG-UI protocol events."""
    events: list[AGUIEvent] = []
    step_name = f"{trace_ev.node}:{trace_ev.step}"
    events.append(StepStartedEvent(stepName=step_name, sequence=next_seq()))

    if trace_ev.step in TOOL_LIKE_STEPS:
        tool_call_id = f"tc_{step_counter}_{trace_ev.step}"
        args_payload = {
            "node": trace_ev.node,
            "iteration": trace_ev.iteration,
            "decision": trace_ev.decision,
        }
        events.append(
            ToolCallStartEvent(
                toolCallId=tool_call_id,
                toolCallName=trace_ev.step,
                parentMessageId=message_id,
                sequence=next_seq(),
            )
        )
        events.append(
            ToolCallArgsEvent(
                toolCallId=tool_call_id,
                delta=json.dumps(args_payload, ensure_ascii=False),
                sequence=next_seq(),
            )
        )
        events.append(
            ToolCallEndEvent(toolCallId=tool_call_id, sequence=next_seq())
        )
        events.append(
            ToolCallResultEvent(
                messageId=f"{message_id}_tool_{step_counter}",
                toolCallId=tool_call_id,
                content=redact_secrets(trace_ev.detail, max_len=1200),
                sequence=next_seq(),
            )
        )

    events.append(
        CustomEvent(
            name="archagenticrag.trace_step",
            value=trace_ev.model_dump(mode="json"),
            sequence=next_seq(),
        )
    )
    events.append(StepFinishedEvent(stepName=step_name, sequence=next_seq()))
    return events


async def stream_playground_events(
    req: StreamPlaygroundRequest,
    *,
    is_disconnected: Callable[[], Awaitable[bool]] | None = None,
    runner: Callable[..., PlaygroundResponse] | None = None,
    max_stream_seconds: float | None = None,
    cancel_event: threading.Event | None = None,
    on_complete: Callable[[ExecutionStatus, int, Any, str | None, str | None, bool], None] | None = None,
) -> AsyncIterator[str]:
    """Stream real RAG execution progress as AG-UI SSE events.

    Disconnect policy: Client disconnects cancel the worker via ``stop_event``,
    transition execution state to ``CANCELLED``, and emit ``RUN_ERROR(CANCELLED)``
    (never ``RUN_FINISHED``). Idempotent replay is handled via ``stream_idempotent_replay_events``.
    """
    encoder = AGUIEventEncoder()
    thread_id = (req.thread_id or "").strip() or f"thread_{uuid.uuid4().hex[:12]}"
    run_id = (req.run_id or "").strip() or f"run_{uuid.uuid4().hex[:12]}"
    message_id = f"msg_{uuid.uuid4().hex[:12]}"

    seq = 0
    finalized = False

    def _notify_outcome(
        status: ExecutionStatus,
        http_status: int,
        payload: Any,
        error_code: str | None = None,
        error_detail: str | None = None,
        retryable: bool = False,
    ) -> None:
        nonlocal finalized
        if finalized or on_complete is None:
            return
        finalized = True
        on_complete(status, http_status, payload, error_code, error_detail, retryable)

    def next_seq() -> int:
        nonlocal seq
        seq += 1
        return seq

    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()
    stop_event = cancel_event if cancel_event is not None else threading.Event()
    terminal_emitted = False
    step_counter = 0

    timeout_budget = max_stream_seconds if max_stream_seconds is not None else min(
        max(req.timeout_s + 45.0, 90.0), 295.0
    )
    deadline = loop.time() + timeout_budget

    def _post(item: tuple[str, Any]) -> None:
        if loop.is_closed():
            return
        with suppress(RuntimeError):
            loop.call_soon_threadsafe(queue.put_nowait, item)

    def _on_trace(ev: TraceEvent) -> None:
        _post(("trace", ev))

    def _on_text_delta(delta: str) -> None:
        if delta:
            _post(("delta", delta))

    def _run_worker() -> None:
        active_runner = runner or run_strategy
        try:
            response = active_runner(
                req,
                on_trace_event=_on_trace,
                on_text_delta=_on_text_delta,
                cancel_event=stop_event,
            )
            _post(("result", response))
        except RunCancelledError:
            _post(("cancelled", None))
        except Exception as exc:
            _post(("exception", exc))

    worker_task: asyncio.Task[None] | None = None
    result_response: PlaygroundResponse | None = None
    failure_exc: BaseException | None = None
    cancelled = False
    text_started = False
    streamed_text_len = 0

    try:
        yield encoder.encode(
            RunStartedEvent(threadId=thread_id, runId=run_id, sequence=next_seq())
        )

        worker_task = asyncio.create_task(asyncio.to_thread(_run_worker))
        while True:
            if stop_event.is_set() or (is_disconnected is not None and await is_disconnected()):
                stop_event.set()
                cancelled = True
                break

            remaining = deadline - loop.time()
            if remaining <= 0:
                stop_event.set()
                failure_exc = TimeoutError("Streaming execution timed out.")
                break

            try:
                kind, payload = await asyncio.wait_for(
                    queue.get(), timeout=min(0.25, remaining)
                )
            except TimeoutError:
                continue

            if kind == "trace":
                step_counter += 1
                for agui_ev in _trace_event_to_agui(
                    payload,
                    message_id=message_id,
                    next_seq=next_seq,
                    step_counter=step_counter,
                ):
                    yield encoder.encode(agui_ev)
            elif kind == "delta":
                if not text_started:
                    text_started = True
                    yield encoder.encode(
                        TextMessageStartEvent(
                            messageId=message_id,
                            role="assistant",
                            sequence=next_seq(),
                        )
                    )
                streamed_text_len += len(payload)
                yield encoder.encode(
                    TextMessageContentEvent(
                        messageId=message_id, delta=payload, sequence=next_seq()
                    )
                )
            elif kind == "result":
                result_response = payload
                break
            elif kind == "cancelled":
                cancelled = True
                break
            elif kind == "exception":
                failure_exc = payload
                break

        # Drain any queued trace/delta items before emitting terminal events (only if not cancelled).
        if not cancelled:
            while not queue.empty():
                kind, payload = queue.get_nowait()
                if kind == "trace":
                    step_counter += 1
                    for agui_ev in _trace_event_to_agui(
                        payload,
                        message_id=message_id,
                        next_seq=next_seq,
                        step_counter=step_counter,
                    ):
                        yield encoder.encode(agui_ev)
                elif kind == "delta":
                    if not text_started:
                        text_started = True
                        yield encoder.encode(
                            TextMessageStartEvent(
                                messageId=message_id,
                                role="assistant",
                                sequence=next_seq(),
                            )
                        )
                    streamed_text_len += len(payload)
                    yield encoder.encode(
                        TextMessageContentEvent(
                            messageId=message_id, delta=payload, sequence=next_seq()
                        )
                    )

        if cancelled:
            if text_started:
                text_started = False
                yield encoder.encode(
                    TextMessageEndEvent(messageId=message_id, sequence=next_seq())
                )
            yield encoder.encode(
                CustomEvent(
                    name="archagenticrag.run_cancelled",
                    value={"threadId": thread_id, "runId": run_id, "reason": "cancelled"},
                    sequence=next_seq(),
                )
            )
            terminal_emitted = True
            _notify_outcome(
                ExecutionStatus.CANCELLED,
                499,
                {"detail": "Execution cancelled.", "code": "CANCELLED", "run_id": run_id},
                "CANCELLED",
                "Execution cancelled.",
                False,
            )
            yield encoder.encode(
                RunErrorEvent(
                    message="Execution cancelled.",
                    code="CANCELLED",
                    sequence=next_seq(),
                )
            )
            return

        if failure_exc is not None:
            if text_started:
                text_started = False
                yield encoder.encode(
                    TextMessageEndEvent(messageId=message_id, sequence=next_seq())
                )
            _LOGGER.warning(
                "AG-UI stream failed (%s): %s",
                type(failure_exc).__name__,
                redact_secrets(failure_exc),
            )
            code = "TIMEOUT" if isinstance(failure_exc, TimeoutError) else "EXECUTION_ERROR"
            msg = (
                "Execution timed out before completion."
                if code == "TIMEOUT"
                else sanitize_error_detail(failure_exc)
            )
            terminal_emitted = True
            _notify_outcome(
                ExecutionStatus.TIMED_OUT if code == "TIMEOUT" else ExecutionStatus.FAILED,
                504 if code == "TIMEOUT" else 500,
                {"detail": msg, "code": code, "run_id": run_id},
                code,
                msg,
                True,
            )
            yield encoder.encode(
                RunErrorEvent(message=msg, code=code, sequence=next_seq())
            )
            return

        if result_response is None:
            if text_started:
                text_started = False
                yield encoder.encode(
                    TextMessageEndEvent(messageId=message_id, sequence=next_seq())
                )
            terminal_emitted = True
            _notify_outcome(
                ExecutionStatus.FAILED,
                500,
                {"detail": "Execution ended without a valid result.", "code": "INCOMPLETE", "run_id": run_id},
                "INCOMPLETE",
                "Execution ended without a valid result.",
                True,
            )
            yield encoder.encode(
                RunErrorEvent(
                    message="Execution ended without a valid result.",
                    code="INCOMPLETE",
                    sequence=next_seq(),
                )
            )
            return

        if result_response.error is not None:
            if text_started:
                text_started = False
                yield encoder.encode(
                    TextMessageEndEvent(messageId=message_id, sequence=next_seq())
                )
            snap_payload = sanitize_snapshot_payload(result_response.model_dump(mode="json"))
            yield encoder.encode(
                StateSnapshotEvent(
                    snapshot=snap_payload,
                    sequence=next_seq(),
                )
            )
            err_msg = sanitize_error_detail(result_response.error)
            terminal_emitted = True
            _notify_outcome(
                ExecutionStatus.FAILED,
                400,
                {**snap_payload, "code": "STRATEGY_ERROR", "detail": err_msg},
                "STRATEGY_ERROR",
                err_msg,
                True,
            )
            yield encoder.encode(
                RunErrorEvent(
                    message=err_msg,
                    code="STRATEGY_ERROR",
                    sequence=next_seq(),
                )
            )
            return

        if result_response.answer:
            if streamed_text_len == 0:
                if not text_started:
                    text_started = True
                    yield encoder.encode(
                        TextMessageStartEvent(
                            messageId=message_id, role="assistant", sequence=next_seq()
                        )
                    )
                for delta in _chunk_text_deltas(result_response.answer):
                    if stop_event.is_set() or (
                        is_disconnected is not None and await is_disconnected()
                    ):
                        stop_event.set()
                        if text_started:
                            yield encoder.encode(
                                TextMessageEndEvent(messageId=message_id, sequence=next_seq())
                            )
                        terminal_emitted = True
                        _notify_outcome(
                            ExecutionStatus.CANCELLED,
                            499,
                            {"detail": "Execution cancelled during response delivery.", "code": "CANCELLED", "run_id": run_id},
                            "CANCELLED",
                            "Execution cancelled during response delivery.",
                            False,
                        )
                        yield encoder.encode(
                            RunErrorEvent(
                                message="Execution cancelled during response delivery.",
                                code="CANCELLED",
                                sequence=next_seq(),
                            )
                        )
                        return
                    yield encoder.encode(
                        TextMessageContentEvent(
                            messageId=message_id, delta=delta, sequence=next_seq()
                        )
                    )
            if text_started:
                yield encoder.encode(
                    TextMessageEndEvent(messageId=message_id, sequence=next_seq())
                )
        elif text_started:
            yield encoder.encode(
                TextMessageEndEvent(messageId=message_id, sequence=next_seq())
            )

        snapshot = sanitize_snapshot_payload(result_response.model_dump(mode="json"))
        yield encoder.encode(
            StateSnapshotEvent(snapshot=snapshot, sequence=next_seq())
        )
        terminal_emitted = True
        _notify_outcome(
            ExecutionStatus.COMPLETED,
            200,
            snapshot,
            None,
            None,
            False,
        )
        yield encoder.encode(
            RunFinishedEvent(
                threadId=thread_id,
                runId=run_id,
                result={
                    "strategy": result_response.strategy,
                    "latencyMs": result_response.total_latency_ms,
                },
                sequence=next_seq(),
            )
        )
    except asyncio.CancelledError:
        stop_event.set()
        _notify_outcome(
            ExecutionStatus.CANCELLED,
            499,
            {"detail": "Execution cancelled.", "code": "CANCELLED", "run_id": run_id},
            "CANCELLED",
            "Execution cancelled.",
            False,
        )
        if text_started:
            text_started = False
            with suppress(Exception):
                yield encoder.encode(
                    TextMessageEndEvent(messageId=message_id, sequence=next_seq())
                )
        if not terminal_emitted:
            terminal_emitted = True
            with suppress(Exception):
                yield encoder.encode(
                    RunErrorEvent(
                        message="Execution cancelled.",
                        code="CANCELLED",
                        sequence=next_seq(),
                    )
                )
        raise
    finally:
        stop_event.set()
        if worker_task is not None:
            with suppress(Exception):
                await asyncio.wait_for(worker_task, timeout=2.0)
        if not finalized:
            _notify_outcome(
                ExecutionStatus.CANCELLED,
                499,
                {"detail": "Execution cancelled.", "code": "CANCELLED", "run_id": run_id},
                "CANCELLED",
                "Execution cancelled.",
                False,
            )


async def stream_idempotent_replay_events(
    *,
    execution_id: str,
    status: ExecutionStatus,
    payload: dict[str, Any],
    thread_id: str | None = None,
) -> AsyncIterator[str]:
    """Replay a terminal execution outcome over AG-UI SSE without re-executing."""
    encoder = AGUIEventEncoder()
    tid = (thread_id or "").strip() or f"thread_{execution_id}"
    msg_id = f"msg_replay_{execution_id}"
    seq = 0

    def next_seq() -> int:
        nonlocal seq
        seq += 1
        return seq

    yield encoder.encode(RunStartedEvent(threadId=tid, runId=execution_id, sequence=next_seq()))
    yield encoder.encode(
        CustomEvent(
            name="archagenticrag.idempotent_replay",
            value={"executionId": execution_id, "status": status.value},
            sequence=next_seq(),
        )
    )
    if status == ExecutionStatus.COMPLETED:
        answer = payload.get("answer")
        if isinstance(answer, str) and answer:
            yield encoder.encode(TextMessageStartEvent(messageId=msg_id, role="assistant", sequence=next_seq()))
            for delta in _chunk_text_deltas(answer):
                yield encoder.encode(TextMessageContentEvent(messageId=msg_id, delta=delta, sequence=next_seq()))
            yield encoder.encode(TextMessageEndEvent(messageId=msg_id, sequence=next_seq()))
        yield encoder.encode(StateSnapshotEvent(snapshot=payload, sequence=next_seq()))
        yield encoder.encode(
            RunFinishedEvent(
                threadId=tid,
                runId=execution_id,
                result={"replayed": True, "executionId": execution_id},
                sequence=next_seq(),
            )
        )
        return

    if status == ExecutionStatus.APPROVAL_PENDING:
        waiting = payload.get("waiting_approval_tasks")
        waiting_approval = (
            waiting[0].get("approval")
            if isinstance(waiting, list) and waiting and isinstance(waiting[0], dict)
            else None
        )
        yield encoder.encode(
            CustomEvent(
                name="archagenticrag.approval_required",
                value=payload.get("approval") or waiting_approval or payload,
                sequence=next_seq(),
            )
        )
        yield encoder.encode(StateSnapshotEvent(snapshot=payload, sequence=next_seq()))
        yield encoder.encode(
            RunErrorEvent(
                message=str(payload.get("detail") or "Approval required."),
                code="APPROVAL_REQUIRED",
                sequence=next_seq(),
            )
        )
        return

    err_msg = sanitize_error_detail(payload.get("detail") or payload.get("error") or "Execution did not complete.")
    err_code = str(
        payload.get("code")
        or ("STRATEGY_ERROR" if payload.get("error") and status == ExecutionStatus.FAILED else status.value)
    )
    yield encoder.encode(StateSnapshotEvent(snapshot=payload, sequence=next_seq()))
    yield encoder.encode(RunErrorEvent(message=err_msg, code=err_code, sequence=next_seq()))


async def stream_controlled_tool_events(
    *,
    registry: ToolRegistry,
    store: PlaygroundStateStore,
    context: ExecutionContext,
    tool_id: str,
    arguments: dict[str, Any],
    approval_id: str | None = None,
    thread_id: str | None = None,
    on_complete: Callable[[ExecutionStatus, int, Any, str | None, str | None, bool], None] | None = None,
) -> AsyncIterator[str]:
    """Stream Phase 11.1 runtime authorization, approval gating, and controlled tool execution."""
    encoder = AGUIEventEncoder()
    eid = context.execution_id
    tid = (thread_id or "").strip() or f"thread_{eid}"
    msg_id = f"msg_tool_{eid}"
    tc_id = f"tc_{eid}"
    seq = 0

    def next_seq() -> int:
        nonlocal seq
        seq += 1
        return seq

    finalized = False

    def _finish(
        st: ExecutionStatus,
        http_status: int,
        payload: Any,
        err_code: str | None = None,
        err_detail: str | None = None,
        retryable: bool = False,
    ) -> None:
        nonlocal finalized
        if finalized:
            return
        finalized = True
        if on_complete is not None:
            on_complete(st, http_status, payload, err_code, err_detail, retryable)

    try:
        yield encoder.encode(RunStartedEvent(threadId=tid, runId=eid, sequence=next_seq()))
        yield encoder.encode(StepStartedEvent(stepName="authorization", sequence=next_seq()))
        yield encoder.encode(
            ToolCallStartEvent(
                toolCallId=tc_id,
                toolCallName=tool_id,
                parentMessageId=msg_id,
                sequence=next_seq(),
            )
        )
        yield encoder.encode(
            ToolCallArgsEvent(
                toolCallId=tc_id,
                delta=json.dumps({"tool_id": tool_id, "execution_id": eid}),
                sequence=next_seq(),
            )
        )

        try:
            output, meta = await asyncio.to_thread(
                authorize_and_execute_tool,
                registry=registry,
                store=store,
                context=context,
                tool_id=tool_id,
                arguments=arguments,
                approval_id=approval_id,
            )
        except asyncio.CancelledError:
            _finish(
                ExecutionStatus.CANCELLED,
                499,
                {"detail": "Execution cancelled.", "code": "CANCELLED", "execution_id": eid},
                "CANCELLED",
                "Execution cancelled.",
                False,
            )
            raise
        except ApprovalRequiredError as exc:
            err_msg = sanitize_error_detail(exc)
            pending_payload = {
                "status": "APPROVAL_PENDING",
                "execution_id": eid,
                "code": "APPROVAL_REQUIRED",
                "detail": err_msg,
                "approval": exc.approval,
            }
            yield encoder.encode(
                CustomEvent(
                    name="archagenticrag.approval_required",
                    value=exc.approval,
                    sequence=next_seq(),
                )
            )
            yield encoder.encode(ToolCallEndEvent(toolCallId=tc_id, sequence=next_seq()))
            yield encoder.encode(StepFinishedEvent(stepName="authorization", sequence=next_seq()))
            yield encoder.encode(StateSnapshotEvent(snapshot=pending_payload, sequence=next_seq()))
            _finish(ExecutionStatus.APPROVAL_PENDING, 409, pending_payload, "APPROVAL_REQUIRED", err_msg, False)
            yield encoder.encode(
                RunErrorEvent(
                    message=err_msg,
                    code="APPROVAL_REQUIRED",
                    sequence=next_seq(),
                )
            )
            return
        except (AuthorizationDeniedError, ApprovalInvalidError) as exc:
            code = "APPROVAL_INVALID" if isinstance(exc, ApprovalInvalidError) else "AUTHORIZATION_DENIED"
            msg = sanitize_error_detail(exc)
            err_payload = {"status": "FAILED", "execution_id": eid, "code": code, "detail": msg}
            yield encoder.encode(
                CustomEvent(
                    name="archagenticrag.authorization_denied",
                    value={"executionId": eid, "toolId": tool_id, "code": code},
                    sequence=next_seq(),
                )
            )
            yield encoder.encode(ToolCallEndEvent(toolCallId=tc_id, sequence=next_seq()))
            yield encoder.encode(StepFinishedEvent(stepName="authorization", sequence=next_seq()))
            yield encoder.encode(StateSnapshotEvent(snapshot=err_payload, sequence=next_seq()))
            _finish(ExecutionStatus.FAILED, 403, err_payload, code, msg, False)
            yield encoder.encode(RunErrorEvent(message=msg, code=code, sequence=next_seq()))
            return
        except (ToolNotFoundError, InvalidToolArgumentsError) as exc:
            code = "TOOL_NOT_FOUND" if isinstance(exc, ToolNotFoundError) else "INVALID_ARGUMENTS"
            http_code = 404 if isinstance(exc, ToolNotFoundError) else 400
            msg = sanitize_error_detail(exc)
            err_payload = {"status": "FAILED", "execution_id": eid, "code": code, "detail": msg}
            yield encoder.encode(ToolCallEndEvent(toolCallId=tc_id, sequence=next_seq()))
            yield encoder.encode(StepFinishedEvent(stepName="authorization", sequence=next_seq()))
            yield encoder.encode(StateSnapshotEvent(snapshot=err_payload, sequence=next_seq()))
            _finish(ExecutionStatus.FAILED, http_code, err_payload, code, msg, False)
            yield encoder.encode(RunErrorEvent(message=msg, code=code, sequence=next_seq()))
            return
        except ToolTimeoutError as exc:
            msg = sanitize_error_detail(exc)
            err_payload = {"status": "TIMED_OUT", "execution_id": eid, "code": "TIMEOUT", "detail": msg}
            yield encoder.encode(ToolCallEndEvent(toolCallId=tc_id, sequence=next_seq()))
            yield encoder.encode(StepFinishedEvent(stepName="authorization", sequence=next_seq()))
            yield encoder.encode(StateSnapshotEvent(snapshot=err_payload, sequence=next_seq()))
            _finish(ExecutionStatus.TIMED_OUT, 504, err_payload, "TIMEOUT", msg, True)
            yield encoder.encode(RunErrorEvent(message=msg, code="TIMEOUT", sequence=next_seq()))
            return
        except Exception as exc:
            msg = sanitize_error_detail(exc)
            err_payload = {"status": "FAILED", "execution_id": eid, "code": "TOOL_FAILED", "detail": msg}
            yield encoder.encode(ToolCallEndEvent(toolCallId=tc_id, sequence=next_seq()))
            yield encoder.encode(StepFinishedEvent(stepName="authorization", sequence=next_seq()))
            yield encoder.encode(StateSnapshotEvent(snapshot=err_payload, sequence=next_seq()))
            _finish(ExecutionStatus.FAILED, 500, err_payload, "TOOL_FAILED", msg, True)
            yield encoder.encode(RunErrorEvent(message=msg, code="TOOL_FAILED", sequence=next_seq()))
            return

        out_dict = output.model_dump(mode="json")
        yield encoder.encode(StepFinishedEvent(stepName="authorization", sequence=next_seq()))
        yield encoder.encode(ToolCallEndEvent(toolCallId=tc_id, sequence=next_seq()))
        yield encoder.encode(
            ToolCallResultEvent(
                messageId=f"{msg_id}_res",
                toolCallId=tc_id,
                content=json.dumps(out_dict, ensure_ascii=False),
                sequence=next_seq(),
            )
        )
        ok_payload = {
            "status": "completed",
            "execution_id": eid,
            "tool_id": tool_id,
            "output": out_dict,
            "meta": meta,
        }
        yield encoder.encode(StateSnapshotEvent(snapshot=ok_payload, sequence=next_seq()))
        _finish(ExecutionStatus.COMPLETED, 200, ok_payload, None, None, False)
        yield encoder.encode(
            RunFinishedEvent(
                threadId=tid,
                runId=eid,
                result={"toolId": tool_id, "executionId": eid, "auditEventId": meta.get("audit_event_id")},
                sequence=next_seq(),
            )
        )
    finally:
        if not finalized:
            _finish(
                ExecutionStatus.CANCELLED,
                499,
                {"detail": "Execution cancelled.", "code": "CANCELLED", "execution_id": eid},
                "CANCELLED",
                "Execution cancelled.",
                False,
            )


async def stream_multi_agent_events(
    req: MultiAgentRunRequest,
    *,
    caller_identity: AgentIdentity,
    store: PlaygroundStateStore,
    execution_id: str,
    agent_registry: AgentRegistry | None = None,
    tool_registry: ToolRegistry | None = None,
    header_approval_id: str | None = None,
    is_disconnected: Callable[[], Awaitable[bool]] | None = None,
    max_stream_seconds: float | None = None,
    cancel_event: threading.Event | None = None,
    on_complete: Callable[[ExecutionStatus, int, Any, str | None, str | None, bool], None] | None = None,
) -> AsyncIterator[str]:
    """Stream real Phase 12 multi-agent coordination, delegation, tool, and aggregation AG-UI events."""
    encoder = AGUIEventEncoder()
    tid = (req.thread_id or "").strip() or f"thread_{execution_id}"
    msg_id = f"msg_ma_{execution_id}"
    seq = 0
    finalized = False

    def next_seq() -> int:
        nonlocal seq
        seq += 1
        return seq

    def _finish(
        st: ExecutionStatus,
        http_status: int,
        payload: Any,
        err_code: str | None = None,
        err_detail: str | None = None,
        retryable: bool = False,
    ) -> None:
        nonlocal finalized
        if finalized:
            return
        finalized = True
        if on_complete is not None:
            on_complete(st, http_status, payload, err_code, err_detail, retryable)

    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()
    stop_event = cancel_event if cancel_event is not None else threading.Event()
    timeout_budget = (
        max_stream_seconds
        if max_stream_seconds is not None
        else min(max(req.budget.max_duration_s + 15.0, 45.0), 295.0)
    )
    deadline = loop.time() + timeout_budget

    def _post(item: tuple[str, Any]) -> None:
        if loop.is_closed():
            return
        with suppress(RuntimeError):
            loop.call_soon_threadsafe(queue.put_nowait, item)

    def _on_agent_event(ev: dict[str, Any]) -> None:
        _post(("agent_ev", ev))

    def _run_worker() -> None:
        try:
            res = run_multi_agent_workflow(
                req,
                caller_identity=caller_identity,
                store=store,
                execution_id=execution_id,
                agent_registry=agent_registry,
                tool_registry=tool_registry,
                header_approval_id=header_approval_id,
                cancel_event=stop_event,
                on_event=_on_agent_event,
            )
            _post(("result", res))
        except RunCancelledError:
            _post(("cancelled", None))
        except Exception as exc:
            _post(("exception", exc))

    worker_task: asyncio.Task[None] | None = None
    open_steps: set[str] = set()
    text_started = False
    terminal_emitted = False
    result_resp: MultiAgentRunResponse | None = None
    failure_exc: BaseException | None = None
    cancelled = False

    def _handle_agent_ev(ev: dict[str, Any]) -> list[AGUIEvent]:
        out: list[AGUIEvent] = []
        ev_name = str(ev.get("event") or "agent.progress")
        task_id = str(ev.get("taskId") or "coordinator")
        step_name = f"delegate:{task_id}"
        if ev_name == "delegation.started" and step_name not in open_steps:
            open_steps.add(step_name)
            out.append(StepStartedEvent(stepName=step_name, sequence=next_seq()))
        out.append(
            CustomEvent(
                name=f"archagenticrag.{ev_name}",
                value=ev,
                sequence=next_seq(),
            )
        )
        if ev_name == "agent.waiting_approval":
            out.append(
                CustomEvent(
                    name="archagenticrag.approval_required",
                    value=ev.get("approval") or ev,
                    sequence=next_seq(),
                )
            )
        if ev_name in {
            "delegation.completed",
            "agent.waiting_approval",
            "agent.failed",
            "agent.cancelled",
        } and step_name in open_steps:
            open_steps.discard(step_name)
            out.append(StepFinishedEvent(stepName=step_name, sequence=next_seq()))
        return out

    try:
        yield encoder.encode(RunStartedEvent(threadId=tid, runId=execution_id, sequence=next_seq()))
        worker_task = asyncio.create_task(asyncio.to_thread(_run_worker))

        while True:
            if stop_event.is_set() or (is_disconnected is not None and await is_disconnected()):
                stop_event.set()
                cancelled = True
                break

            remaining = deadline - loop.time()
            if remaining <= 0:
                stop_event.set()
                failure_exc = TimeoutError("Multi-agent streaming execution timed out.")
                break

            try:
                kind, payload = await asyncio.wait_for(queue.get(), timeout=min(0.25, remaining))
            except TimeoutError:
                continue

            if kind == "agent_ev":
                for agui_ev in _handle_agent_ev(payload):
                    yield encoder.encode(agui_ev)
            elif kind == "result":
                result_resp = payload
                break
            elif kind == "cancelled":
                cancelled = True
                break
            elif kind == "exception":
                failure_exc = payload
                break

        if not cancelled:
            while not queue.empty():
                kind, payload = queue.get_nowait()
                if kind == "agent_ev":
                    for agui_ev in _handle_agent_ev(payload):
                        yield encoder.encode(agui_ev)

        # Close any still-open delegation steps cleanly before terminal event
        for orphan_step in sorted(open_steps):
            yield encoder.encode(StepFinishedEvent(stepName=orphan_step, sequence=next_seq()))
        open_steps.clear()

        if cancelled:
            if worker_task is not None:
                with suppress(Exception):
                    await asyncio.wait_for(worker_task, timeout=2.0)
            ma_existing = store.get_multi_agent_execution(execution_id)
            existing_st = str(ma_existing["status"]) if ma_existing is not None else ""
            if existing_st == ExecutionStatus.COMPLETED.value:
                reconciled_st = ExecutionStatus.COMPLETED
                reconciled_code = None
                reconciled_msg = None
                reconciled_http = 200
            elif existing_st == ExecutionStatus.TIMED_OUT.value:
                reconciled_st = ExecutionStatus.TIMED_OUT
                reconciled_code = "TIMEOUT"
                reconciled_msg = "Multi-agent execution timed out."
                reconciled_http = 504
            elif existing_st == ExecutionStatus.FAILED.value:
                reconciled_st = ExecutionStatus.FAILED
                reconciled_code = str(ma_existing.get("error_code") or "FAILED")
                reconciled_msg = str(ma_existing.get("error_detail") or "Multi-agent execution failed.")
                reconciled_http = 200
            elif existing_st == ExecutionStatus.APPROVAL_PENDING.value:
                reconciled_st = ExecutionStatus.APPROVAL_PENDING
                reconciled_code = "APPROVAL_REQUIRED"
                reconciled_msg = "Approval required."
                reconciled_http = 409
            else:
                reconciled_st = ExecutionStatus.CANCELLED
                reconciled_code = "CANCELLED"
                reconciled_msg = "Multi-agent execution cancelled."
                reconciled_http = 499
            if reconciled_st == ExecutionStatus.CANCELLED:
                yield encoder.encode(
                    CustomEvent(
                        name="archagenticrag.agent.cancelled",
                        value={"executionId": execution_id, "reason": "cancelled"},
                        sequence=next_seq(),
                    )
                )
            terminal_emitted = True
            _finish(
                reconciled_st,
                reconciled_http,
                {
                    "detail": reconciled_msg or "Multi-agent execution finished.",
                    "code": reconciled_code,
                    "execution_id": execution_id,
                },
                reconciled_code,
                reconciled_msg,
                False,
            )
            if reconciled_st == ExecutionStatus.COMPLETED:
                yield encoder.encode(
                    RunFinishedEvent(
                        threadId=tid,
                        runId=execution_id,
                        result={"reconciled": True},
                        sequence=next_seq(),
                    )
                )
            else:
                yield encoder.encode(
                    RunErrorEvent(
                        message=reconciled_msg or "Multi-agent execution cancelled.",
                        code=reconciled_code or "CANCELLED",
                        sequence=next_seq(),
                    )
                )
            return

        if failure_exc is not None:
            is_to = isinstance(failure_exc, TimeoutError)
            is_denied = isinstance(failure_exc, (AuthorizationDeniedError, UnauthorizedDelegationError))
            is_not_found = isinstance(failure_exc, UnknownAgentError)
            is_bad = isinstance(
                failure_exc,
                (
                    CircularDelegationError,
                    RecursiveDelegationError,
                    InvalidDelegationError,
                    BudgetExceededError,
                ),
            )
            code = (
                "TIMEOUT"
                if is_to
                else "UNAUTHORIZED_DELEGATION"
                if is_denied
                else "UNKNOWN_AGENT"
                if is_not_found
                else "INVALID_DELEGATION"
                if is_bad
                else "EXECUTION_ERROR"
            )
            http_status = 504 if is_to else (403 if is_denied else (404 if is_not_found else (400 if is_bad else 500)))
            st = ExecutionStatus.TIMED_OUT if is_to else ExecutionStatus.FAILED
            msg = "Multi-agent execution timed out." if is_to else sanitize_error_detail(failure_exc)
            err_payload = {"detail": msg, "code": code, "execution_id": execution_id}
            yield encoder.encode(StateSnapshotEvent(snapshot=err_payload, sequence=next_seq()))
            terminal_emitted = True
            _finish(st, http_status, err_payload, code, msg, is_to or http_status == 500)
            yield encoder.encode(RunErrorEvent(message=msg, code=code, sequence=next_seq()))
            return

        if result_resp is None:
            msg = "Multi-agent workflow ended without result."
            err_payload = {"detail": msg, "code": "INCOMPLETE", "execution_id": execution_id}
            terminal_emitted = True
            _finish(ExecutionStatus.FAILED, 500, err_payload, "INCOMPLETE", msg, True)
            yield encoder.encode(RunErrorEvent(message=msg, code="INCOMPLETE", sequence=next_seq()))
            return

        # Emit balanced tool call lifecycle events post-workflow from validated task results
        # (only for tools that actually executed; approval-blocked tasks have tool_used=None).
        for task_res in result_resp.tasks:
            if task_res.tool_used:
                tc_id = f"tc_{execution_id}_{task_res.task_id}"
                yield encoder.encode(
                    ToolCallStartEvent(
                        toolCallId=tc_id,
                        toolCallName=task_res.tool_used,
                        parentMessageId=msg_id,
                        sequence=next_seq(),
                    )
                )
                yield encoder.encode(
                    ToolCallArgsEvent(
                        toolCallId=tc_id,
                        delta=json.dumps({"task_id": task_res.task_id, "agent_id": task_res.agent_id}),
                        sequence=next_seq(),
                    )
                )
                yield encoder.encode(ToolCallEndEvent(toolCallId=tc_id, sequence=next_seq()))
                tool_summary = (
                    task_res.untrusted_output.summary
                    if task_res.untrusted_output is not None
                    else (task_res.error_detail or task_res.status.value)
                )
                yield encoder.encode(
                    ToolCallResultEvent(
                        messageId=f"{msg_id}_{task_res.task_id}",
                        toolCallId=tc_id,
                        content=redact_secrets(tool_summary, max_len=1200),
                        sequence=next_seq(),
                    )
                )

        snap = sanitize_snapshot_payload(result_resp.model_dump(mode="json"))

        if result_resp.status == ExecutionStatus.APPROVAL_PENDING:
            yield encoder.encode(StateSnapshotEvent(snapshot=snap, sequence=next_seq()))
            terminal_emitted = True
            _finish(
                ExecutionStatus.APPROVAL_PENDING,
                409,
                snap,
                "APPROVAL_REQUIRED",
                result_resp.error or "Approval required.",
                False,
            )
            yield encoder.encode(
                RunErrorEvent(
                    message=sanitize_error_detail(result_resp.error or "Approval required."),
                    code="APPROVAL_REQUIRED",
                    sequence=next_seq(),
                )
            )
            return

        if result_resp.status != ExecutionStatus.COMPLETED:
            yield encoder.encode(StateSnapshotEvent(snapshot=snap, sequence=next_seq()))
            terminal_emitted = True
            is_to = result_resp.status == ExecutionStatus.TIMED_OUT
            is_can = result_resp.status == ExecutionStatus.CANCELLED
            code = "TIMEOUT" if is_to else ("CANCELLED" if is_can else "AGENT_FAILED")
            err_msg = sanitize_error_detail(result_resp.error or f"Workflow ended in {result_resp.status.value}.")
            _finish(
                result_resp.status,
                504 if is_to else (499 if is_can else 200),
                snap,
                code,
                err_msg,
                is_to,
            )
            yield encoder.encode(RunErrorEvent(message=err_msg, code=code, sequence=next_seq()))
            return

        if result_resp.answer:
            text_started = True
            yield encoder.encode(TextMessageStartEvent(messageId=msg_id, role="assistant", sequence=next_seq()))
            for delta in _chunk_text_deltas(result_resp.answer):
                if stop_event.is_set() or (is_disconnected is not None and await is_disconnected()):
                    stop_event.set()
                    text_started = False
                    yield encoder.encode(TextMessageEndEvent(messageId=msg_id, sequence=next_seq()))
                    terminal_emitted = True
                    _finish(
                        ExecutionStatus.CANCELLED,
                        499,
                        {"detail": "Cancelled during response delivery.", "code": "CANCELLED", "execution_id": execution_id},
                        "CANCELLED",
                        "Cancelled during response delivery.",
                        False,
                    )
                    yield encoder.encode(
                        RunErrorEvent(message="Cancelled during response delivery.", code="CANCELLED", sequence=next_seq())
                    )
                    return
                yield encoder.encode(TextMessageContentEvent(messageId=msg_id, delta=delta, sequence=next_seq()))
            text_started = False
            yield encoder.encode(TextMessageEndEvent(messageId=msg_id, sequence=next_seq()))

        yield encoder.encode(StateSnapshotEvent(snapshot=snap, sequence=next_seq()))
        terminal_emitted = True
        _finish(ExecutionStatus.COMPLETED, 200, snap, None, None, False)
        yield encoder.encode(
            RunFinishedEvent(
                threadId=tid,
                runId=execution_id,
                result={
                    "coordinatorAgentId": result_resp.coordinator_agent_id,
                    "completedTasks": result_resp.completed_tasks,
                    "totalLatencyMs": result_resp.total_latency_ms,
                },
                sequence=next_seq(),
            )
        )
    except asyncio.CancelledError:
        stop_event.set()
        if text_started:
            text_started = False
            with suppress(Exception):
                yield encoder.encode(TextMessageEndEvent(messageId=msg_id, sequence=next_seq()))
        if not terminal_emitted:
            terminal_emitted = True
            with suppress(Exception):
                yield encoder.encode(
                    RunErrorEvent(message="Multi-agent execution cancelled.", code="CANCELLED", sequence=next_seq())
                )
        raise
    finally:
        stop_event.set()
        if worker_task is not None:
            with suppress(Exception):
                await asyncio.wait_for(worker_task, timeout=2.0)
        if not finalized:
            ma_existing = store.get_multi_agent_execution(execution_id)
            existing_st = str(ma_existing["status"]) if ma_existing is not None else ""
            if existing_st == ExecutionStatus.COMPLETED.value:
                reconciled_st = ExecutionStatus.COMPLETED
                reconciled_code = None
                reconciled_msg = None
                reconciled_http = 200
            elif existing_st == ExecutionStatus.TIMED_OUT.value:
                reconciled_st = ExecutionStatus.TIMED_OUT
                reconciled_code = "TIMEOUT"
                reconciled_msg = "Multi-agent execution timed out."
                reconciled_http = 504
            elif existing_st == ExecutionStatus.FAILED.value:
                reconciled_st = ExecutionStatus.FAILED
                reconciled_code = str(ma_existing.get("error_code") or "FAILED")
                reconciled_msg = str(ma_existing.get("error_detail") or "Multi-agent execution failed.")
                reconciled_http = 200
            elif existing_st == ExecutionStatus.APPROVAL_PENDING.value:
                reconciled_st = ExecutionStatus.APPROVAL_PENDING
                reconciled_code = "APPROVAL_REQUIRED"
                reconciled_msg = "Approval required."
                reconciled_http = 409
            else:
                reconciled_st = ExecutionStatus.CANCELLED
                reconciled_code = "CANCELLED"
                reconciled_msg = "Multi-agent execution cancelled."
                reconciled_http = 499
            _finish(
                reconciled_st,
                reconciled_http,
                {
                    "detail": reconciled_msg or "Multi-agent execution finished.",
                    "code": reconciled_code,
                    "execution_id": execution_id,
                },
                reconciled_code,
                reconciled_msg,
                False,
            )
