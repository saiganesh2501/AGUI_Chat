import { useEffect, useRef, useState } from "react";
import { useChat } from "./hooks/useChat";
import { Turn } from "./components/Turn";
import { EventStream } from "./components/EventStream";
import { EventWindow } from "./components/EventWindow";
import { MODELS } from "./lib/agui-types";

export default function App() {
  // If opened as the popout window, render only the event stream.
  const isEventView = new URLSearchParams(window.location.search).get("view") === "events";
  if (isEventView) return <EventWindow />;
  return <ChatApp />;
}

function ChatApp() {
  const [model, setModel] = useState<string>(MODELS[0]);
  const {
    status, turns, events, running, interrupt,
    runAgent, stop, regenerate, answerInterrupt, newChat, clearEvents,
  } = useChat(model);

  const [text, setText] = useState("");
  const [showStream, setShowStream] = useState(true);
  const threadRef = useRef<HTMLDivElement>(null);
  const popoutRef = useRef<Window | null>(null);

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: "smooth" });
  }, [turns]);

  const submit = () => {
    const t = text.trim();
    if (!t || running || status !== "open") return;
    runAgent(t);
    setText("");
  };

  const openPopout = () => {
    // Open the event stream in a separate browser window.
    const w = window.open(
      `${window.location.pathname}?view=events`,
      "agui-events",
      "width=480,height=720"
    );
    popoutRef.current = w;
    setShowStream(false); // hide inline panel since it's now external
  };

  const canRegenerate = turns.some((t) => t.role === "assistant") && !running;

  return (
    <div className="app">
      <header className="topbar">
        <div className="logo">
          <span className="name">AG<b>·</b>UI Chat</span>
          <span className="tag">openai · websocket · ag-ui protocol</span>
        </div>
        <div className="grow" />
        <select className="select" value={model} onChange={(e) => setModel(e.target.value)}>
          {MODELS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <button className="btn ghost" onClick={newChat}>
          New chat
        </button>
        <button className="btn" onClick={openPopout}>
          ⧉ Event stream
        </button>
        <button
          className="btn ghost"
          onClick={() => setShowStream((s) => !s)}
          title="Toggle inline event panel"
        >
          {showStream ? "Hide panel" : "Show panel"}
        </button>
        <div className="conn">
          <span className={`dot ${status}`} />
          {status === "open" ? "connected" : status}
        </div>
      </header>

      <div className="body">
        <div className="chat-col">
          <div className="thread" ref={threadRef}>
            <div className="thread-inner">
              {turns.length === 0 && (
                <div className="empty" style={{ marginTop: 60 }}>
                  Start a conversation. Try “what time is it?”, “calculate 19*23”,
                  <br />
                  or “save a note titled Ideas” to see the permission prompt.
                </div>
              )}
              {turns.map((t) => (
                <Turn key={t.id} turn={t} interrupt={interrupt} onAnswer={answerInterrupt} />
              ))}
            </div>
          </div>

          <div className="composer-wrap">
            <div className="composer">
              {canRegenerate && (
                <div className="toolbar">
                  <button className="btn ghost regen" onClick={regenerate}>
                    ↻ Regenerate
                  </button>
                </div>
              )}
              <div className="composer-box">
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={
                    status === "open" ? "Message AG·UI Chat…" : "Connecting to server…"
                  }
                  rows={1}
                  onInput={(e) => {
                    const el = e.currentTarget;
                    el.style.height = "auto";
                    el.style.height = Math.min(el.scrollHeight, 200) + "px";
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      submit();
                    }
                  }}
                />
                {running ? (
                  <button className="send stop" onClick={stop} title="Stop">
                    ■
                  </button>
                ) : (
                  <button
                    className="send"
                    onClick={submit}
                    disabled={!text.trim() || status !== "open"}
                    title="Send"
                  >
                    ↑
                  </button>
                )}
              </div>
              <div className="composer-hint">
                <span>
                  <b>Enter</b> to send
                </span>
                <span>
                  <b>Shift+Enter</b> for newline
                </span>
                <span>
                  <b>■</b> stops generation
                </span>
              </div>
            </div>
          </div>
        </div>

        {showStream && (
          <aside className="stream-col">
            <EventStream events={events} onClear={clearEvents} />
          </aside>
        )}
      </div>
    </div>
  );
}
