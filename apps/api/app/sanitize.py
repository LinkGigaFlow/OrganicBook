"""Limpieza del HTML en línea de los documentos, con la misma lista del cliente.

Etiquetas permitidas: b, i, code, s, u, a (solo http/https), br y span.tex (con data-tex).
Todo lo demás se quita conservando el texto.
"""

from __future__ import annotations

import re
from html import escape
from html.parser import HTMLParser
from typing import Any

_SIMPLE = {"b": "b", "strong": "b", "i": "i", "em": "i", "code": "code", "s": "s", "del": "s",
           "strike": "s", "u": "u"}
_DROP_CONTENT = {"script", "style", "template", "iframe", "object", "noscript"}
# Bloques: entre uno y otro queda un salto de línea (como en el cliente).
_BLOCKS = {"div", "p", "li"}


class _Cleaner(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.stack: list[str | None] = []
        self.skip = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in _DROP_CONTENT:
            self.skip += 1
            return
        if self.skip:
            return
        a = dict(attrs)
        if tag in _SIMPLE:
            t = _SIMPLE[tag]
            self.out.append(f"<{t}>")
            self.stack.append(t)
        elif tag == "a" and (a.get("href") or "").lower().startswith(("http://", "https://")):
            self.out.append(f'<a href="{escape(a["href"] or "", quote=True)}">')
            self.stack.append("a")
        elif tag == "span" and "tex" in (a.get("class") or "").split():
            tex = escape(a.get("data-tex") or "", quote=True)
            self.out.append(f'<span class="tex" data-tex="{tex}"></span>')
            # El contenido de la fórmula se dibuja en el cliente: se descarta.
            self.skip += 1
            self.stack.append("#tex")
        elif tag == "br":
            self.out.append("<br>")
        else:
            if tag in _BLOCKS and self.out:
                self.out.append("<br>")
            self.stack.append(None)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "br" and not self.skip:
            self.out.append("<br>")
        elif tag == "span":
            self.handle_starttag(tag, attrs)
            self.handle_endtag(tag)

    def handle_endtag(self, tag: str) -> None:
        if tag in _DROP_CONTENT:
            self.skip = max(0, self.skip - 1)
            return
        if tag == "br":
            return
        # Cierra la última etiqueta abierta que corresponda.
        for i in range(len(self.stack) - 1, -1, -1):
            t = self.stack[i]
            mapped = _SIMPLE.get(tag, tag)
            if t == "#tex" and tag == "span":
                self.stack.pop(i)
                self.skip = max(0, self.skip - 1)
                return
            if t == mapped or (t is None and tag not in _SIMPLE and tag != "a"):
                self.stack.pop(i)
                if t:
                    self.out.append(f"</{t}>")
                return

    def handle_data(self, data: str) -> None:
        if not self.skip:
            # Igual que el navegador: el espacio duro se escribe como &nbsp;.
            self.out.append(escape(data, quote=False).replace("\xa0", "&nbsp;"))

    def result(self) -> str:
        # Cierra lo que haya quedado abierto.
        for t in reversed(self.stack):
            if t and t != "#tex":
                self.out.append(f"</{t}>")
        # Une etiquetas vecinas iguales (<b>a</b><b>b</b> → <b>ab</b>), como el cliente.
        return re.sub(r"</(b|i|s|u|code)><\1>", "", "".join(self.out))


def sanitize_inline(html: str) -> str:
    if not html:
        return ""
    p = _Cleaner()
    p.feed(html)
    p.close()
    return p.result()


_HTML_KEYS = {"html", "cap"}


def sanitize_doc(value: Any) -> Any:
    """Limpia todos los campos `html` y `cap` de un documento (bloques, centro y notas)."""
    if isinstance(value, dict):
        return {
            k: sanitize_inline(v) if k in _HTML_KEYS and isinstance(v, str) else sanitize_doc(v)
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [sanitize_doc(v) for v in value]
    return value
