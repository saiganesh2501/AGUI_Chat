# AG·UI Chat — a ChatGPT-style agent on the AG-UI protocol

A real, OpenAI-backed chat application built on the [AG-UI protocol](https://docs.ag-ui.com),
with **full-duplex WebSocket** communication between a **React + TypeScript** frontend and a
**FastAPI** backend. It replicates the core ChatGPT experience and exposes the underlying
protocol as a live, poppable **event stream**.

## Features

- **Streaming responses** with Markdown + fenced code blocks (copy button included).
- **Multi-turn memory** — the full conversation is sent each turn, so the agent remembers context.
- **Stop / Regenerate** — interrupt a generation, or re-run the last user message.
- **Model picker** — switch between OpenAI models per message.
- **Live tool calling** — the agent can call tools (`get_current_time`, `calculate`, `save_note`);
  you watch the call stream its arguments and return a result inline.
- **Human-in-the-loop interrupts** — for sensitive tools (e.g. `save_note`), the agent *pauses and
  asks permission*. You click **Allow** or **Don't allow**, and it proceeds accordingly.
- **Separate event-stream window** — click **⧉ Event stream** to pop the AG-UI event inspector into
  its own browser window, synced live via `BroadcastChannel`. An inline panel is also available.

---

## Architecture

```
┌──────────────────────────────┐    WebSocket  ws://localhost:8000/ws    ┌───────────────────────────┐
│  React + TypeScript (Vite)    │ ─────────────────────────────────────▶ │  FastAPI (Python)         │
│                               │   client → server:                      │                           │
│  • useChat() hook             │     run / stop / interrupt              │  • /ws endpoint           │
│  • conversation memory        │                                         │  • ChatAgent (OpenAI)     │
│  • markdown renderer          │ ◀───────────────────────────────────── │  • streaming tool loop    │
│  • EventStream (+ popout)     │   server → client: AG-UI events (JSON)  │  • interrupt via Future   │
└──────────────────────────────┘                                         └───────────────────────────┘
                                                                                      │
                                                                              OpenAI Chat Completions
                                                                                 (stream=True)
```

**Why WebSockets:** AG-UI is transport-agnostic, but this app needs the client to *answer the
agent mid-run* (permission prompts) and *stop* it. One socket carries agent→client events and
client→agent control messages simultaneously.

**The agent loop** (`backend/agent.py`): for each turn it streams an OpenAI completion, forwarding
tokens as `TEXT_MESSAGE_*` events and tool calls as `TOOL_CALL_*` events. If the model requests a
tool, the agent runs it and feeds the result back, repeating until a final answer is produced.
Sensitive tools block on an `asyncio.Future` that the server resolves from the client's
`interrupt` message — that is the human-in-the-loop checkpoint.

---

## Setup

### 0. Prerequisites
- Python 3.10+
- Node.js 18+
- An OpenAI API key

### 1. Backend (FastAPI)

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\Activate.ps1   |   macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt

# add your key:
cp .env.example .env        # then edit .env and paste your key
# or export it directly:  export OPENAI_API_KEY=sk-...

uvicorn main:app --reload --port 8000
```

Check `http://localhost:8000/healthz` → `{"ok": true, "hasKey": true}` confirms the key is loaded.

### 2. Frontend (React + Vite)

```bash
cd frontend
npm install
npm run dev
```

Open the printed URL (default `http://localhost:5173`). The status dot turns teal when connected.

> Point at a different backend with `VITE_WS_URL=ws://host:8000/ws npm run dev`.

---

## Providing the API key

The key lives **only on the backend**, never in the browser. Two ways:

1. **`.env` file** (recommended): `backend/.env` with `OPENAI_API_KEY=sk-...`. Loaded by
   `python-dotenv` at startup. Restart uvicorn after editing.
2. **Environment variable**: `export OPENAI_API_KEY=sk-...` before launching uvicorn.

If no key is set, the app still loads and tells you so via a `RUN_ERROR` event when you send a message.

---

## Things to try

| Try this                                   | What it demonstrates                                  |
|--------------------------------------------|-------------------------------------------------------|
| "Explain async/await with a code example"  | Streaming tokens + Markdown code block rendering      |
| "What time is it?"                         | A safe tool call (`get_current_time`) running inline  |
| "Calculate 19 * 23 + 7"                    | Tool args streaming fragment-by-fragment, then result |
| "Save a note titled Ideas: ship it"        | **Permission prompt** — Allow / Don't allow           |
| Ask a follow-up like "and multiply that by 2" | Multi-turn memory                                  |
| Click **■** mid-response                   | Stop generation                                       |
| Click **↻ Regenerate**                     | Re-run the last user message                          |
| Click **⧉ Event stream**                   | Pop the AG-UI event inspector into its own window     |

---

## File map

```
backend/
  events.py     — AG-UI event models (the protocol schema)
  tools.py      — tool schemas + local implementations (+ which need confirmation)
  agent.py      — OpenAI → AG-UI streaming agent with tool loop + interrupts
  main.py       — FastAPI WebSocket endpoint, control routing, camelCase serialization
  requirements.txt, .env.example
frontend/
  src/lib/agui-types.ts   — TS mirror of the protocol
  src/lib/markdown.tsx    — minimal markdown + code-block renderer
  src/hooks/useChat.ts    — WS client, memory, streaming reconstruction, interrupt state
  src/components/
    Turn.tsx        — chat turn, tool cards, interrupt prompt
    EventStream.tsx — the live event inspector (shared)
    EventWindow.tsx — the popped-out window page (?view=events)
  src/App.tsx       — shell: thread, composer, model picker, popout
```

---

## Notes & limitations

- This is a learning scaffold: CORS is wide open and there's no auth or rate-limiting. Don't deploy as-is.
- The Markdown renderer is intentionally minimal (no tables, no nested lists) to avoid a heavy dependency.
- Conversation memory is in-browser only; refreshing clears it. Swap in a store if you want persistence.
- The AG-UI event catalog evolves toward 1.0.0 — treat the live docs as authoritative if you extend this.
