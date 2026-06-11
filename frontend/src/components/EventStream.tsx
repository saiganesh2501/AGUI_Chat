import { useEffect, useRef } from "react";
import { AgUiEvent, categoryOf, EventType } from "../lib/agui-types";

const CATS = ["lifecycle", "text", "tool", "state", "reasoning", "custom", "raw"];

function detail(ev: AgUiEvent): string {
  switch (ev.type) {
    case EventType.RUN_STARTED:
    case EventType.RUN_FINISHED:
      return `${ev.threadId ?? ""} / ${ev.runId ?? ""}`;
    case EventType.RUN_ERROR:
      return ev.message ?? "";
    case EventType.STEP_STARTED:
    case EventType.STEP_FINISHED:
      return ev.stepName ?? "";
    case EventType.TEXT_MESSAGE_CONTENT:
      return JSON.stringify(ev.delta);
    case EventType.TOOL_CALL_START:
      return ev.toolCallName ?? "";
    case EventType.TOOL_CALL_ARGS:
      return String(ev.delta ?? "");
    case EventType.TOOL_CALL_RESULT:
      return ev.content ?? "";
    case EventType.STATE_SNAPSHOT:
      return JSON.stringify(ev.snapshot);
    case EventType.STATE_DELTA:
      return JSON.stringify(ev.delta);
    case EventType.CUSTOM:
      return `${ev.name}: ${JSON.stringify(ev.value)}`;
    case EventType.RAW:
      return `${ev.source}: ${JSON.stringify(ev.event)}`;
    default:
      return ev.messageId ?? "";
  }
}

function fmt(ts: number): string {
  const d = new Date(ts);
  return (
    d.toLocaleTimeString("en-US", { hour12: false }) +
    "." +
    String(d.getMilliseconds()).padStart(3, "0")
  );
}

export function EventStream({
  events,
  onClear,
  full = false,
}: {
  events: AgUiEvent[];
  onClear?: () => void;
  full?: boolean;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [events.length]);

  return (
    <>
      <div className="stream-head">
        Event stream
        {onClear && (
          <button
            className="btn ghost"
            style={{ marginLeft: "auto", padding: "3px 10px", fontSize: 11 }}
            onClick={onClear}
          >
            clear
          </button>
        )}
        <span className="count">{events.length}</span>
      </div>
      <div className="legend">
        {CATS.map((c) => (
          <span key={c}>
            <i style={{ background: `var(--c-${c})` }} />
            {c}
          </span>
        ))}
      </div>
      <div className="stream-list">
        {events.length === 0 && (
          <div className="empty">
            No events yet.
            <br />
            Send a message to watch the AG-UI protocol stream.
          </div>
        )}
        {events.map((ev, i) => {
          const cat = categoryOf(ev.type);
          return (
            <div className={`row cat-${cat} ${full ? "full" : ""}`} key={i}>
              <span className="t">{fmt(ev.timestamp)}</span>
              <span>
                <span className="nm">{ev.type}</span>{" "}
                <span className="dt">{detail(ev)}</span>
              </span>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
    </>
  );
}
