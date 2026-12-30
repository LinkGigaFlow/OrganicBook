"""Exportación a Markdown (mismas reglas que el cliente: LaTeX como $...$ y $$...$$)."""

from __future__ import annotations

from collections.abc import Callable
from html import unescape
from html.parser import HTMLParser
from typing import Any

_MARKS = {"b": "**", "i": "*", "code": "`", "s": "~~"}


class _ToMd(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.links: list[str] = []
        self.in_tex = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = dict(attrs)
        if tag in _MARKS:
            self.out.append(_MARKS[tag])
        elif tag == "u":
            self.out.append("<u>")
        elif tag == "a":
            self.links.append(a.get("href") or "")
            self.out.append("[")
        elif tag == "br":
            self.out.append("<br>")
        elif tag == "span" and "tex" in (a.get("class") or "").split():
            self.out.append(f"${a.get('data-tex') or ''}$")
            self.in_tex += 1

    def handle_endtag(self, tag: str) -> None:
        if tag in _MARKS:
            self.out.append(_MARKS[tag])
        elif tag == "u":
            self.out.append("</u>")
        elif tag == "a":
            self.out.append(f"]({self.links.pop() if self.links else ''})")
        elif tag == "span" and self.in_tex:
            self.in_tex -= 1

    def handle_data(self, data: str) -> None:
        if not self.in_tex:
            self.out.append(data.replace("\xa0", " "))


def inline_md(html: str) -> str:
    p = _ToMd()
    p.feed(html or "")
    p.close()
    return "".join(p.out)


def _strip(html: str) -> str:
    import re

    return unescape(re.sub(r"<[^>]*>", "", html or "")).replace("\xa0", " ")


_LISTS = {"bullet", "num", "todo"}


def blocks_to_md(blocks: list[dict[str, Any]], title_of: Callable[[str], str | None]) -> str:
    out: list[str] = []
    n = 0
    prev_list = False
    for b in blocks:
        t = b.get("type")
        n = n + 1 if t == "num" else 0
        html = b.get("html", "")
        if t == "p":
            line = inline_md(html)
        elif t in ("h1", "h2", "h3"):
            line = "#" * int(t[1]) + " " + inline_md(html)
        elif t == "bullet":
            line = "- " + inline_md(html)
        elif t == "num":
            line = f"{n}. " + inline_md(html)
        elif t == "todo":
            line = f"- [{'x' if b.get('checked') else ' '}] " + inline_md(html)
        elif t == "quote":
            line = "> " + inline_md(html)
        elif t == "code":
            line = "```\n" + _strip(html) + "\n```"
        elif t == "divider":
            line = "---"
        elif t == "math":
            line = "$$\n" + b.get("tex", "") + "\n$$"
        elif t == "img":
            cap = _strip(b.get("cap", "")).replace("[", "").replace("]", "")
            line = f"![{cap}](archivo:{b.get('fileId', '')})"
        elif t == "draw":
            line = "*(dibujo a mano)*"
        elif t == "link":
            title = title_of(b.get("pageId", ""))
            line = "→ " + ("Página eliminada" if title is None else title or "Sin título")
        else:
            line = ""
        if t == "p" and not line.strip():
            prev_list = False
            continue
        is_list = t in _LISTS
        if out:
            out.append("\n" if is_list and prev_list else "\n\n")
        out.append(line)
        prev_list = is_list
    return "".join(out) + ("\n" if out else "")


def page_to_md(doc: dict[str, Any], title_of: Callable[[str], str | None]) -> str:
    head = f"# {doc.get('icon', '')} {doc.get('title') or 'Sin título'}\n\n"
    if doc.get("kind") == "dailies":
        lines = []
        for t in doc.get("tasks") or []:
            text = " ".join(str(t.get("text", "")).split())
            if text:
                lines.append(f"- [{'x' if t.get('done') else ' '}] {text}")
        return head + ("\n".join(lines) + "\n" if lines else "")
    if doc.get("kind") != "page":
        return head
    return head + blocks_to_md(doc.get("blocks") or [], title_of)
