"""
FastAPI WebSocket server for the ChatGPT-style AG-UI agent.

One WebSocket carries both directions:

  client -> server
    { "type": "run", "input": { ...RunAgentInput... } }   # start/continue a chat
    { "type": "stop" }                                      # stop current generation
    { "type": "interrupt", "approved": true|false }         # answer a permission ask

  server -> client
    Any AG-UI event as camelCase JSON.

Run:
    uvicorn main:app --reload --port 8000

Requires OPENAI_API_KEY in the environment (load via .env, see README).
"""
from __future__ import annotations

import asyncio
import contextlib
import os

from dotenv import load_dotenv
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from openai import AsyncOpenAI

from agent import ChatAgent, Steering, StopRun
from events import BaseEvent, CustomEvent, RunErrorEvent, RunAgentInput

load_dotenv()

app = FastAPI(title="AG-UI Chat Backend")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],          # demo only
    allow_methods=["*"],
    allow_headers=["*"],
)


def _camel(s: str) -> str:
    head, *rest = s.split("_")
    return head + "".join(p.capitalize() for p in rest)


def _to_camel(v):
    if isinstance(v, dict):
        return {_camel(k): _to_camel(val) for k, val in v.items()}
    if isinstance(v, list):
        return [_to_camel(i) for i in v]
    return v


def serialize(event: BaseEvent) -> dict:
    return _to_camel(event.model_dump(mode="json", exclude_none=True))


@app.get("/healthz")
async def healthz():
    return {"ok": True, "hasKey": bool(os.getenv("OPENAI_API_KEY"))}


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()

    api_key = os.getenv("OPENAI_API_KEY")
    if not api_key:
        await ws.send_json(serialize(RunErrorEvent(
            message="OPENAI_API_KEY is not set on the server. Add it to backend/.env and restart.",
            code="NO_API_KEY",
        )))

    client = AsyncOpenAI(api_key=api_key) if api_key else None
    steering = Steering()
    agent_task: asyncio.Task | None = None
    send_lock = asyncio.Lock()

    async def send_event(event: BaseEvent) -> None:
        async with send_lock:
            with contextlib.suppress(Exception):
                await ws.send_json(serialize(event))

    async def drive(run_input: RunAgentInput) -> None:
        agent = ChatAgent(client, steering)
        try:
            async for event in agent.run(run_input):
                await send_event(event)
        except StopRun:
            pass

    try:
        while True:
            msg = await ws.receive_json()
            kind = msg.get("type")

            if kind == "run":
                if client is None:
                    await send_event(RunErrorEvent(
                        message="No OpenAI API key configured on the server.",
                        code="NO_API_KEY"))
                    continue
                # cancel any in-flight run first
                if agent_task and not agent_task.done():
                    steering.cancelled = True
                    if steering.pending_interrupt and not steering.pending_interrupt.done():
                        steering.pending_interrupt.set_result(False)
                    with contextlib.suppress(Exception):
                        await agent_task
                steering = Steering()
                run_input = RunAgentInput(**msg["input"])
                agent_task = asyncio.create_task(drive(run_input))

            elif kind == "stop":
                steering.cancelled = True
                # if we're blocked on an interrupt, unblock it as a decline
                if steering.pending_interrupt and not steering.pending_interrupt.done():
                    steering.pending_interrupt.set_result(False)
                await send_event(CustomEvent(name="control.ack", value={"state": "stopping"}))

            elif kind == "interrupt":
                approved = bool(msg.get("approved", False))
                if steering.pending_interrupt and not steering.pending_interrupt.done():
                    steering.pending_interrupt.set_result(approved)
                await send_event(CustomEvent(name="control.ack",
                                             value={"state": "interrupt", "approved": approved}))

    except WebSocketDisconnect:
        if agent_task and not agent_task.done():
            steering.cancelled = True
            if steering.pending_interrupt and not steering.pending_interrupt.done():
                steering.pending_interrupt.set_result(False)
            with contextlib.suppress(Exception):
                await agent_task
