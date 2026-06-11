import { ChatTurn, InterruptRequest, ToolCallView } from "../lib/agui-types";
import { Markdown } from "../lib/markdown";

export function Turn({
  turn,
  interrupt,
  onAnswer,
}: {
  turn: ChatTurn;
  interrupt: InterruptRequest | null;
  onAnswer: (approved: boolean) => void;
}) {
  const isUser = turn.role === "user";
  return (
    <div className={`turn ${turn.role}`}>
      <div className="avatar">{isUser ? "You" : "AI"}</div>
      <div className="body-col">
        <div className="who">{isUser ? "You" : "Assistant"}</div>
        <div className="content">
          {isUser ? (
            <div className="md">
              <p style={{ whiteSpace: "pre-wrap" }}>{turn.content}</p>
            </div>
          ) : (
            <>
              {turn.toolCalls.map((tc) => (
                <ToolCard key={tc.id} tc={tc} />
              ))}
              {interrupt && turn.toolCalls.some((tc) => tc.id === interrupt.toolCallId) && (
                <InterruptPrompt req={interrupt} onAnswer={onAnswer} />
              )}
              {turn.content && <Markdown text={turn.content} />}
              {turn.streaming && !turn.content && turn.toolCalls.length === 0 && (
                <span className="cursor" />
              )}
              {turn.streaming && turn.content && <span className="cursor" />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ToolCard({ tc }: { tc: ToolCallView }) {
  return (
    <div className="toolcard">
      <div className="toolcard-head">
        <span className="tname">{tc.name}()</span>
        <span className={`badge ${tc.status}`}>{tc.status}</span>
      </div>
      {tc.args && <pre>args: {tc.args}</pre>}
      {tc.result && <pre className="result">result: {tc.result}</pre>}
    </div>
  );
}

function InterruptPrompt({
  req,
  onAnswer,
}: {
  req: InterruptRequest;
  onAnswer: (approved: boolean) => void;
}) {
  return (
    <div className="interrupt">
      <div className="q">{req.prompt}</div>
      <div className="meta">
        {req.tool}({JSON.stringify(req.args)})
      </div>
      <div className="actions">
        <button className="allow" onClick={() => onAnswer(true)}>
          Allow
        </button>
        <button className="deny" onClick={() => onAnswer(false)}>
          Don't allow
        </button>
      </div>
    </div>
  );
}
