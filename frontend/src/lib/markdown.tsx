// A small, safe-enough markdown renderer for chat content.
// Handles: fenced code blocks, inline code, bold, italics, headings, lists,
// links, and paragraphs. Not a full CommonMark implementation — intentionally
// minimal to avoid a heavy dependency in a demo.

import React from "react";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderInline(text: string): string {
  let t = escapeHtml(text);
  // inline code
  t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
  // bold then italics
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  // links [text](url)
  t = t.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );
  return t;
}

interface Block {
  type: "code" | "html";
  lang?: string;
  content: string;
}

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  const lines = src.split("\n");
  let i = 0;
  let para: string[] = [];
  let list: string[] = [];

  const flushPara = () => {
    if (para.length) {
      blocks.push({ type: "html", content: `<p>${renderInline(para.join(" "))}</p>` });
      para = [];
    }
  };
  const flushList = () => {
    if (list.length) {
      const items = list.map((li) => `<li>${renderInline(li)}</li>`).join("");
      blocks.push({ type: "html", content: `<ul>${items}</ul>` });
      list = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    // fenced code block
    const fence = line.match(/^```(\w+)?\s*$/);
    if (fence) {
      flushPara();
      flushList();
      const lang = fence[1] ?? "";
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      blocks.push({ type: "code", lang, content: buf.join("\n") });
      continue;
    }

    // heading
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      flushPara();
      flushList();
      const level = h[1].length;
      blocks.push({ type: "html", content: `<h${level}>${renderInline(h[2])}</h${level}>` });
      i++;
      continue;
    }

    // list item
    const li = line.match(/^[-*]\s+(.*)$/);
    if (li) {
      flushPara();
      list.push(li[1]);
      i++;
      continue;
    }

    // blank line ends paragraph/list
    if (line.trim() === "") {
      flushPara();
      flushList();
      i++;
      continue;
    }

    // normal text
    flushList();
    para.push(line);
    i++;
  }
  flushPara();
  flushList();
  return blocks;
}

export function Markdown({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  return (
    <div className="md">
      {blocks.map((b, idx) =>
        b.type === "code" ? (
          <CodeBlock key={idx} lang={b.lang} code={b.content} />
        ) : (
          <div key={idx} dangerouslySetInnerHTML={{ __html: b.content }} />
        )
      )}
    </div>
  );
}

function CodeBlock({ lang, code }: { lang?: string; code: string }) {
  const [copied, setCopied] = React.useState(false);
  const copy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="codeblock">
      <div className="codeblock-head">
        <span>{lang || "code"}</span>
        <button onClick={copy}>{copied ? "copied" : "copy"}</button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}
