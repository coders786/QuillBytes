"""app/ai/jsontools.py — deterministic JSON repair (feature code, not quota
machinery; ported verbatim from the old provider). These close truncated
JSON and trim to the last complete structure so a max-output-tokens cut
cannot destroy a whole extraction. Nothing here talks to any provider."""
from __future__ import annotations

from typing import List, Optional


def autoclose_truncated_json(s: str) -> str:
    """Deterministically close truncated JSON (EOF cut): closes open strings,
    brackets and braces in LIFO order. Last-resort repair."""
    stack: List[str] = []
    in_str = False
    esc = False
    for ch in s:
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in "{[":
            stack.append("}" if ch == "{" else "]")
        elif ch in "}]":
            if stack and stack[-1] == ch:
                stack.pop()
    out = s
    if in_str:
        out += '"'
    for closer in reversed(stack):
        out += closer
    return out


def trim_to_last_complete_json(s: str) -> Optional[str]:
    """Cut a truncated JSON document back to the last fully-closed structural
    value so autoclose_truncated_json can finish it. String-aware — braces
    inside string values never count as closes."""
    stack: List[str] = []
    in_str = False
    esc = False
    last_close = -1
    for i, ch in enumerate(s):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in "{[":
            stack.append("}" if ch == "{" else "]")
        elif ch in "}]":
            if stack and stack[-1] == ch:
                stack.pop()
                last_close = i
    if last_close <= 0:
        return None
    return s[: last_close + 1]
