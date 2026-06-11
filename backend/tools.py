"""
Tools the chat agent can call (OpenAI function-calling schema + local impls).

Three tools, chosen to demonstrate different things:

  - get_current_time : trivial, safe, runs immediately.
  - calculate        : shows streamed args + a computed result.
  - save_note        : a "sensitive" action. The agent must ASK the user for
                       permission before running it (human-in-the-loop interrupt).

`TOOL_SCHEMAS` is sent to OpenAI. `requires_confirmation` marks which tools
pause for a yes/no before executing.
"""
from __future__ import annotations

import ast
import datetime
import operator
from typing import Any

TOOL_SCHEMAS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "get_current_time",
            "description": "Get the current date and time. Use when the user asks what time or day it is.",
            "parameters": {
                "type": "object",
                "properties": {
                    "timezone": {
                        "type": "string",
                        "description": "IANA timezone name, e.g. 'UTC' or 'America/New_York'. Defaults to UTC.",
                    }
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "calculate",
            "description": "Evaluate a basic arithmetic expression (+, -, *, /, parentheses, exponent).",
            "parameters": {
                "type": "object",
                "properties": {
                    "expression": {
                        "type": "string",
                        "description": "The arithmetic expression to evaluate, e.g. '2 * (3 + 4)'.",
                    }
                },
                "required": ["expression"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "save_note",
            "description": "Save a note to the user's notebook. This modifies stored data.",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "Short title for the note."},
                    "body": {"type": "string", "description": "The note contents."},
                },
                "required": ["title", "body"],
            },
        },
    },
]

# Tools that must get explicit user approval before running.
REQUIRES_CONFIRMATION = {"save_note","tool_call"}

# In-memory "notebook" so save_note has somewhere to write.
_NOTEBOOK: list[dict[str, str]] = []


# ---- safe arithmetic eval ----
_ALLOWED_OPS = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
    ast.Div: operator.truediv, ast.Pow: operator.pow, ast.USub: operator.neg,
    ast.Mod: operator.mod,
}


def _safe_eval(node: ast.AST) -> float:
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _ALLOWED_OPS:
        return _ALLOWED_OPS[type(node.op)](_safe_eval(node.left), _safe_eval(node.right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in _ALLOWED_OPS:
        return _ALLOWED_OPS[type(node.op)](_safe_eval(node.operand))
    raise ValueError("Unsupported expression")


def run_tool(name: str, args: dict[str, Any]) -> str:
    """Execute a tool locally and return a string result."""
    if name == "get_current_time":
        tz = args.get("timezone", "UTC")
        now = datetime.datetime.now(datetime.timezone.utc)
        return f"The current UTC time is {now.strftime('%Y-%m-%d %H:%M:%S')} (requested tz: {tz})."

    if name == "calculate":
        expr = str(args.get("expression", ""))
        try:
            tree = ast.parse(expr, mode="eval")
            value = _safe_eval(tree.body)
            return f"{expr} = {value}"
        except Exception as exc:
            return f"Could not evaluate '{expr}': {exc}"

    if name == "save_note":
        note = {"title": str(args.get("title", "Untitled")),
                "body": str(args.get("body", ""))}
        _NOTEBOOK.append(note)
        return f"Saved note '{note['title']}'. Notebook now has {len(_NOTEBOOK)} note(s)."

    return f"Unknown tool: {name}"
