import { useCallback, useEffect, useRef, useState } from "react";
import {
  AgUiEvent, ChatTurn, ClientMessage, EventType, InterruptRequest,
  JsonPatchOp, RunAgentInput, ToolCallView,
} from "../lib/agui-types";

const WS_URL = import.meta.env.VITE_WS_URL ?? "ws://localhost:8000/ws";
export type ConnStatus = "connecting" | "open" | "closed";

// Broadcast events to the popout event-stream window (separate browser window).
const channel =
  typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("agui-events") : null;

export function useChat(model: string) {
  const wsRef = useRef<WebSocket | null>(null);
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [events, setEvents] = useState<AgUiEvent[]>([]);
  const [running, setRunning] = useState(false);
  const [interrupt, setInterrupt] = useState<InterruptRequest | null>(null);
  const [sharedState, setSharedState] = useState<Record<string, unknown>>({});

  // keep a ref of turns so runAgent can read latest history for memory
  const turnsRef = useRef<ChatTurn[]>([]);
  turnsRef.current = turns;
  const modelRef = useRef(model);
  modelRef.current = model;

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;
      setStatus("connecting");
      ws.onopen = () => setStatus("open");
      ws.onclose = () => {
        setStatus("closed");
        if (!closed) retry = setTimeout(connect, 1500);
      };
      ws.onerror = () => ws.close();
      ws.onmessage = (m) => handleEvent(JSON.parse(m.data) as AgUiEvent);
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  const handleEvent = useCallback((ev: AgUiEvent) => {
    setEvents((prev) => [...prev, ev]);
    channel?.postMessage(ev); // mirror to popout window

    switch (ev.type) {
      case EventType.RUN_STARTED:
        setRunning(true);
        break;
      case EventType.RUN_FINISHED:
      case EventType.RUN_ERROR:
        setRunning(false);
        setInterrupt(null);
        setTurns((t) => t.map((x) => ({ ...x, streaming: false })));
        if (ev.type === EventType.RUN_ERROR) {
          setTurns((t) => appendAssistantText(t, `⚠️ ${ev.message ?? "Error"}`, true));
        }
        break;

      case EventType.TEXT_MESSAGE_START:
        setTurns((t) => ensureStreamingAssistant(t, ev.messageId!));
        break;
      case EventType.TEXT_MESSAGE_CONTENT:
        setTurns((t) => appendToAssistant(t, ev.messageId!, (ev.delta as string) ?? ""));
        break;
      case EventType.TEXT_MESSAGE_END:
        setTurns((t) =>
          t.map((x) =>
            x.id === ev.messageId ? { ...x, streaming: false } : x
          )
        );
        break;

      case EventType.TOOL_CALL_START:
        setTurns((t) =>
          attachToolCall(t, {
            id: ev.toolCallId!,
            name: ev.toolCallName ?? "tool",
            args: "",
            status: "running",
          })
        );
        break;
      case EventType.TOOL_CALL_ARGS:
        setTurns((t) => updateToolCall(t, ev.toolCallId!, (tc) => ({
          ...tc, args: tc.args + ((ev.delta as string) ?? ""),
        })));
        break;
      case EventType.TOOL_CALL_RESULT:
        setTurns((t) => updateToolCall(t, ev.toolCallId!, (tc) => ({
          ...tc, result: ev.content, status: "done",
        })));
        break;

      case EventType.STATE_SNAPSHOT:
        setSharedState((ev.snapshot ?? {}) as Record<string, unknown>);
        break;
      case EventType.STATE_DELTA:
        setSharedState((s) => applyPatch(s, (ev.delta as JsonPatchOp[]) ?? []));
        break;

      case EventType.CUSTOM:
        if (ev.name === "interrupt.request") {
          const v = ev.value as InterruptRequest;
          setInterrupt(v);
          setTurns((t) => updateToolCall(t, v.toolCallId, (tc) => ({
            ...tc, status: "awaiting",
          })));
        }
        if (ev.name === "interrupt.resolved") {
          const v = ev.value as { toolCallId: string; approved: boolean };
          setInterrupt(null);
          setTurns((t) => updateToolCall(t, v.toolCallId, (tc) => ({
            ...tc, status: v.approved ? "approved" : "declined",
          })));
        }
        break;
    }
  }, []);

  const runAgent = useCallback(
    (userText: string) => {
      const userTurn: ChatTurn = {
        id: `u_${Date.now()}`,
        role: "user",
        content: userText,
        streaming: false,
        toolCalls: [],
      };
      const history = [...turnsRef.current, userTurn];
      setTurns(history);

      // Build memory: full prior conversation + new user message.
      const messages = history.map((t) => ({
        id: t.id,
        role: t.role,
        content: t.content,
      }));

      const input: RunAgentInput = {
        threadId: "thread_main",
        runId: `run_${Date.now()}`,
        messages,
        model: modelRef.current,
        state: {},
        tools: [],
        context: [],
        forwardedProps: {},
      };
      send({ type: "run", input });
    },
    [send]
  );

  const stop = useCallback(() => send({ type: "stop" }), [send]);

  const regenerate = useCallback(() => {
    // drop the last assistant turn and re-run from the last user message
    const t = turnsRef.current;
    const lastUserIdx = [...t].reverse().findIndex((x) => x.role === "user");
    if (lastUserIdx === -1) return;
    const idx = t.length - 1 - lastUserIdx;
    const trimmed = t.slice(0, idx + 1);
    setTurns(trimmed);
    const messages = trimmed.map((x) => ({ id: x.id, role: x.role, content: x.content }));
    send({
      type: "run",
      input: {
        threadId: "thread_main",
        runId: `run_${Date.now()}`,
        messages,
        model: modelRef.current,
        state: {},
        tools: [],
        context: [],
        forwardedProps: {},
      },
    });
  }, [send]);

  const answerInterrupt = useCallback(
    (approved: boolean) => send({ type: "interrupt", approved }),
    [send]
  );

  const newChat = useCallback(() => {
    setTurns([]);
    setSharedState({});
    setInterrupt(null);
  }, []);

  const clearEvents = useCallback(() => setEvents([]), []);

  return {
    status, turns, events, running, interrupt, sharedState,
    runAgent, stop, regenerate, answerInterrupt, newChat, clearEvents,
  };
}

// ---------- pure helpers ----------
function ensureStreamingAssistant(turns: ChatTurn[], id: string): ChatTurn[] {
  if (turns.some((t) => t.id === id)) return turns;
  return [...turns, { id, role: "assistant", content: "", streaming: true, toolCalls: [] }];
}
function appendToAssistant(turns: ChatTurn[], id: string, delta: string): ChatTurn[] {
  return turns.map((t) => (t.id === id ? { ...t, content: t.content + delta } : t));
}
function appendAssistantText(turns: ChatTurn[], text: string, done: boolean): ChatTurn[] {
  const id = `a_${Date.now()}`;
  return [...turns, { id, role: "assistant", content: text, streaming: !done, toolCalls: [] }];
}
function attachToolCall(turns: ChatTurn[], tc: ToolCallView): ChatTurn[] {
  // attach to the last assistant turn, creating one if needed
  let list = turns;
  const lastAssistant = [...list].reverse().find((t) => t.role === "assistant" && t.streaming);
  if (!lastAssistant) {
    const id = `a_${Date.now()}`;
    list = [...list, { id, role: "assistant", content: "", streaming: true, toolCalls: [] }];
  }
  return list.map((t, i) =>
    i === list.length - 1 || (lastAssistant && t.id === lastAssistant.id)
      ? { ...t, toolCalls: [...t.toolCalls.filter((x) => x.id !== tc.id), tc] }
      : t
  );
}
function updateToolCall(
  turns: ChatTurn[],
  id: string,
  fn: (tc: ToolCallView) => ToolCallView
): ChatTurn[] {
  return turns.map((t) => ({
    ...t,
    toolCalls: t.toolCalls.map((tc) => (tc.id === id ? fn(tc) : tc)),
  }));
}

// minimal RFC 6902 JSON Patch
function applyPatch<T>(doc: T, ops: JsonPatchOp[]): T {
  const next = structuredClone(doc) as any;
  for (const op of ops) {
    const parts = op.path.split("/").slice(1);
    let target = next;
    for (let i = 0; i < parts.length - 1; i++) target = target[parts[i]];
    const key = parts[parts.length - 1];
    if (op.op === "add" || op.op === "replace") target[key] = op.value;
    else if (op.op === "remove") delete target[key];
  }
  return next;
}
