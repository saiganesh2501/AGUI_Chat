// AG-UI event types (frontend mirror of backend/events.py), camelCase keys.

export enum EventType {
  RUN_STARTED = "RUN_STARTED",
  RUN_FINISHED = "RUN_FINISHED",
  RUN_ERROR = "RUN_ERROR",
  STEP_STARTED = "STEP_STARTED",
  STEP_FINISHED = "STEP_FINISHED",
  TEXT_MESSAGE_START = "TEXT_MESSAGE_START",
  TEXT_MESSAGE_CONTENT = "TEXT_MESSAGE_CONTENT",
  TEXT_MESSAGE_END = "TEXT_MESSAGE_END",
  TOOL_CALL_START = "TOOL_CALL_START",
  TOOL_CALL_ARGS = "TOOL_CALL_ARGS",
  TOOL_CALL_END = "TOOL_CALL_END",
  TOOL_CALL_RESULT = "TOOL_CALL_RESULT",
  STATE_SNAPSHOT = "STATE_SNAPSHOT",
  STATE_DELTA = "STATE_DELTA",
  MESSAGES_SNAPSHOT = "MESSAGES_SNAPSHOT",
  REASONING_START = "REASONING_START",
  REASONING_MESSAGE_START = "REASONING_MESSAGE_START",
  REASONING_MESSAGE_CONTENT = "REASONING_MESSAGE_CONTENT",
  REASONING_MESSAGE_END = "REASONING_MESSAGE_END",
  REASONING_END = "REASONING_END",
  CUSTOM = "CUSTOM",
  RAW = "RAW",
}

export interface JsonPatchOp {
  op: "add" | "remove" | "replace" | "move" | "copy" | "test";
  path: string;
  value?: unknown;
  from?: string;
}

export type AgUiEvent = {
  type: EventType;
  timestamp: number;
  threadId?: string;
  runId?: string;
  result?: unknown;
  message?: string;
  code?: string;
  stepName?: string;
  messageId?: string;
  role?: string;
  delta?: string | JsonPatchOp[];
  toolCallId?: string;
  toolCallName?: string;
  parentMessageId?: string;
  content?: string;
  snapshot?: Record<string, unknown>;
  name?: string;
  value?: unknown;
  event?: unknown;
  source?: string;
};

export type EventCategory =
  | "lifecycle" | "text" | "tool" | "state"
  | "reasoning" | "custom" | "raw";

export function categoryOf(type: EventType): EventCategory {
  if (type.startsWith("RUN") || type.startsWith("STEP")) return "lifecycle";
  if (type.startsWith("TEXT_MESSAGE")) return "text";
  if (type.startsWith("TOOL_CALL")) return "tool";
  if (type.startsWith("STATE") || type === EventType.MESSAGES_SNAPSHOT) return "state";
  if (type.startsWith("REASONING")) return "reasoning";
  if (type === EventType.CUSTOM) return "custom";
  return "raw";
}

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  streaming: boolean;
  toolCalls: ToolCallView[];
}

export interface ToolCallView {
  id: string;
  name: string;
  args: string;
  result?: string;
  status: "running" | "awaiting" | "approved" | "declined" | "done";
}

export interface InterruptRequest {
  toolCallId: string;
  tool: string;
  args: Record<string, unknown>;
  prompt: string;
}

export type ClientMessage =
  | { type: "run"; input: RunAgentInput }
  | { type: "stop" }
  | { type: "interrupt"; approved: boolean };

export interface RunAgentInput {
  threadId: string;
  runId: string;
  messages: { id: string; role: string; content: string }[];
  model: string;
  state: Record<string, unknown>;
  tools: unknown[];
  context: unknown[];
  forwardedProps: Record<string, unknown>;
}

export const MODELS = ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"] as const;
