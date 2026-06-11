"""
The chat agent: OpenAI -> AG-UI events.

Responsibilities:
  - Stream the model's tokens as TEXT_MESSAGE_* events.
  - Run an agentic tool-calling loop: when the model asks for a tool, emit
    TOOL_CALL_* events, execute the tool, feed the result back, and continue
    until the model produces a final answer.
  - For "sensitive" tools (see tools.REQUIRES_CONFIRMATION), pause and emit a
    CUSTOM "interrupt.request" event, then WAIT for the client's decision via
    an asyncio future before proceeding. This is the human-in-the-loop part.
  - Stay interruptible: a shared Steering object lets the client stop a run.

The agent has no knowledge of WebSockets. It only yields events and awaits
futures the server resolves. That keeps the protocol logic transport-agnostic.
"""
from __future__ import annotations

import asyncio
import json
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncGenerator, Optional

from events import (
    BaseEvent, EventType,
    RunStartedEvent, RunFinishedEvent, RunErrorEvent,
    StepStartedEvent, StepFinishedEvent,
    TextMessageStartEvent, TextMessageContentEvent, TextMessageEndEvent,
    ToolCallStartEvent, ToolCallArgsEvent, ToolCallEndEvent, ToolCallResultEvent,
    StateSnapshotEvent, StateDeltaEvent,
    CustomEvent, RawEvent,
    RunAgentInput,
)
from tools import TOOL_SCHEMAS, REQUIRES_CONFIRMATION, run_tool

MAX_TOOL_ROUNDS = 5
SYSTEM_PROMPT = (
    "You are a helpful, concise assistant in a ChatGPT-style app. "
    "Use the provided tools when they help. Format answers in Markdown, "
    "including fenced code blocks with language hints when sharing code."
)


class StopRun(Exception):
    pass


@dataclass
class Steering:
    """Shared control surface the server mutates from inbound messages."""
    cancelled: bool = False
    # interrupt resolution: when the agent asks permission, the server sets
    # this future's result to True/False from the client's response.
    pending_interrupt: Optional[asyncio.Future] = None

    def gate(self) -> None:
        if self.cancelled:
            raise StopRun()


class ChatAgent:
    def __init__(self, client, steering: Steering):
        self.client = client          # AsyncOpenAI
        self.steering = steering

    async def run(self, run_input: RunAgentInput) -> AsyncGenerator[BaseEvent, None]:
        s = self.steering
        thread_id, run_id = run_input.thread_id, run_input.run_id

        # Build the OpenAI message list from the AG-UI conversation history.
        messages: list[dict[str, Any]] = [{"role": "system", "content": SYSTEM_PROMPT}]
        for m in run_input.messages:
            role = m.role if hasattr(m, "role") else m["role"]
            content = m.content if hasattr(m, "content") else m["content"]
            messages.append({"role": role, "content": content})

        try:
            yield RunStartedEvent(thread_id=thread_id, run_id=run_id)
            yield StateSnapshotEvent(snapshot={
                "status": "thinking", "model": run_input.model,
                "toolRounds": 0, "tokens": 0,
            })

            total_tokens = 0
            for round_idx in range(MAX_TOOL_ROUNDS):
                s.gate()
                # Each round: stream one model response. It may be text, tool
                # calls, or both. We collect tool calls as they stream.
                async for ev, meta in self._stream_one_turn(
                    messages, run_input.model, run_id
                ):
                    if ev is not None:
                        if ev.type == EventType.TEXT_MESSAGE_CONTENT:
                            total_tokens += 1
                            if total_tokens % 5 == 0:
                                yield StateDeltaEvent(delta=[
                                    {"op": "replace", "path": "/tokens", "value": total_tokens}
                                ])
                        yield ev

                tool_calls = meta["tool_calls"]
                assistant_text = meta["text"]

                # Record the assistant turn (text + any tool calls) in history.
                assistant_msg: dict[str, Any] = {"role": "assistant",
                                                  "content": assistant_text or None}
                if tool_calls:
                    assistant_msg["tool_calls"] = [
                        {
                            "id": tc["id"],
                            "type": "function",
                            "function": {"name": tc["name"], "arguments": tc["args"]},
                        }
                        for tc in tool_calls
                    ]
                messages.append(assistant_msg)

                if not tool_calls:
                    break  # final answer produced

                yield StateDeltaEvent(delta=[
                    {"op": "replace", "path": "/toolRounds", "value": round_idx + 1}
                ])

                # Execute each tool call (with interrupt for sensitive ones).
                for tc in tool_calls:
                    s.gate()
                    try:
                        parsed_args = json.loads(tc["args"] or "{}")
                    except json.JSONDecodeError:
                        parsed_args = {}

                    # ----- human-in-the-loop interrupt -----
                    if tc["name"] in REQUIRES_CONFIRMATION:
                        # Ask the user for permission: yield the request event,
                        # set up a future, and wait for the server to resolve it.
                        loop = asyncio.get_event_loop()
                        fut: asyncio.Future = loop.create_future()
                        s.pending_interrupt = fut
                        yield CustomEvent(name="interrupt.request", value={
                            "toolCallId": tc["id"],
                            "tool": tc["name"],
                            "args": parsed_args,
                            "prompt": f"The assistant wants to run \"{tc['name']}\". Allow it?",
                        })
                        try:
                            approved = await asyncio.wait_for(fut, timeout=300)
                        except (asyncio.TimeoutError, asyncio.CancelledError):
                            approved = False
                        finally:
                            s.pending_interrupt = None

                        yield CustomEvent(name="interrupt.resolved", value={
                            "toolCallId": tc["id"], "approved": approved,
                        })
                        if not approved:
                            result = f"User declined to run {tc['name']}."
                            yield ToolCallResultEvent(
                                tool_call_id=tc["id"],
                                message_id=f"m_{uuid.uuid4().hex[:8]}",
                                content=result,
                            )
                            messages.append({
                                "role": "tool", "tool_call_id": tc["id"], "content": result,
                            })
                            continue

                    # ----- run the tool -----
                    yield StepStartedEvent(step_name=f"tool:{tc['name']}")
                    result = run_tool(tc["name"], parsed_args)
                    # forward raw tool telemetry as a RAW event
                    yield RawEvent(source="tool-runtime", event={
                        "tool": tc["name"], "ok": True,
                    })
                    yield ToolCallResultEvent(
                        tool_call_id=tc["id"],
                        message_id=f"m_{uuid.uuid4().hex[:8]}",
                        content=result,
                    )
                    yield StepFinishedEvent(step_name=f"tool:{tc['name']}")
                    messages.append({
                        "role": "tool", "tool_call_id": tc["id"], "content": result,
                    })

            yield StateDeltaEvent(delta=[
                {"op": "replace", "path": "/status", "value": "done"},
                {"op": "replace", "path": "/tokens", "value": total_tokens},
            ])
            yield RunFinishedEvent(thread_id=thread_id, run_id=run_id)

        except StopRun:
            yield CustomEvent(name="ui.toast", value={
                "level": "warning", "message": "Generation stopped."})
            yield RunErrorEvent(message="Run cancelled by user.", code="CANCELLED")
        except Exception as exc:  # surface API/key errors to the UI
            yield RunErrorEvent(message=str(exc), code="AGENT_ERROR")

    async def _stream_one_turn(self, messages, model, run_id):
        """
        Stream a single OpenAI completion. Yields (event, meta) tuples where
        event is an AG-UI event to forward (or None) and meta accumulates the
        final text + tool calls once the stream ends.

        Yields a terminal (None, meta) at the end with the collected results.
        """
        s = self.steering
        msg_id = f"m_{uuid.uuid4().hex[:8]}"
        text_started = False
        text_buf = ""
        # tool calls keyed by index as they stream in fragments
        tool_acc: dict[int, dict[str, str]] = {}
        tool_started: set[int] = set()

        stream = await self.client.chat.completions.create(
            model=model,
            messages=messages,
            tools=TOOL_SCHEMAS,
            stream=True,
        )

        async for chunk in stream:
            s.gate()
            delta = chunk.choices[0].delta

            # --- text tokens ---
            if delta.content:
                if not text_started:
                    text_started = True
                    yield TextMessageStartEvent(message_id=msg_id, role="assistant"), None
                text_buf += delta.content
                yield TextMessageContentEvent(message_id=msg_id, delta=delta.content), None

            # --- tool call fragments ---
            if delta.tool_calls:
                for tcd in delta.tool_calls:
                    idx = tcd.index
                    if idx not in tool_acc:
                        tool_acc[idx] = {"id": tcd.id or f"tc_{uuid.uuid4().hex[:8]}",
                                         "name": "", "args": ""}
                    if tcd.id:
                        tool_acc[idx]["id"] = tcd.id
                    if tcd.function and tcd.function.name:
                        tool_acc[idx]["name"] += tcd.function.name
                        if idx not in tool_started:
                            tool_started.add(idx)
                            yield ToolCallStartEvent(
                                tool_call_id=tool_acc[idx]["id"],
                                tool_call_name=tool_acc[idx]["name"],
                                parent_message_id=msg_id,
                            ), None
                    if tcd.function and tcd.function.arguments:
                        tool_acc[idx]["args"] += tcd.function.arguments
                        yield ToolCallArgsEvent(
                            tool_call_id=tool_acc[idx]["id"],
                            delta=tcd.function.arguments,
                        ), None

        # close out any open streams
        if text_started:
            yield TextMessageEndEvent(message_id=msg_id), None
        for idx in tool_started:
            yield ToolCallEndEvent(tool_call_id=tool_acc[idx]["id"]), None

        meta = {
            "text": text_buf,
            "tool_calls": [tool_acc[i] for i in sorted(tool_acc.keys())],
        }
        yield None, meta
