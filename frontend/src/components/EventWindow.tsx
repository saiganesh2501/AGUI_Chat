import { useEffect, useState } from "react";
import { AgUiEvent } from "../lib/agui-types";
import { EventStream } from "./EventStream";

// Rendered in the separate popped-out window (?view=events).
// It listens on the same BroadcastChannel the main app posts to.
export function EventWindow() {
  const [events, setEvents] = useState<AgUiEvent[]>([]);

  useEffect(() => {
    const channel = new BroadcastChannel("agui-events");
    channel.onmessage = (m) => setEvents((prev) => [...prev, m.data as AgUiEvent]);
    return () => channel.close();
  }, []);

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", background: "var(--bg-2)" }}>
      <EventStream events={events} onClear={() => setEvents([])} full />
    </div>
  );
}
