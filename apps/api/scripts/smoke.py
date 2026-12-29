"""Prueba de humo contra la pila de docker-compose (API, PostgreSQL, MinIO y Whisper).

Uso: python scripts/smoke.py [audio.wav]   (API en http://localhost:8000)
"""

from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request
import uuid

API = "http://localhost:8000"


def call(method: str, path: str, body=None, token: str | None = None, raw: bytes | None = None,
         ctype: str = "application/json", follow: bool = True):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(API + path, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", ctype)
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=600) as r:
            return r.status, r.read(), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)


def multipart(fields: dict[str, str], file: tuple[str, bytes, str]) -> tuple[bytes, str]:
    b = uuid.uuid4().hex
    out = b""
    for k, v in fields.items():
        out += f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
    name, data, mime = file
    out += (
        f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
        f"Content-Type: {mime}\r\n\r\n"
    ).encode() + data + b"\r\n" + f"--{b}--\r\n".encode()
    return out, f"multipart/form-data; boundary={b}"


def ok(cond: bool, msg: str) -> None:
    print(("✔ " if cond else "✘ ") + msg)
    if not cond:
        sys.exit(1)


def main() -> None:
    email = f"humo-{uuid.uuid4().hex[:8]}@ejemplo.cl"
    s, b, _ = call("POST", "/auth/register", {"email": email, "password": "clave-segura"})
    ok(s == 201, f"cuenta creada ({s})")
    tok = json.loads(b)["access"]

    page = {"id": "humo1", "parentId": None, "title": "Humo", "icon": "📄",
            "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z",
            "version": 1, "kind": "page", "blocks": [{"id": "b", "type": "p", "html": "<b>hola</b>"}]}
    s, b, _ = call("PUT", "/pages/humo1", {"page": page, "baseVersion": 0}, tok)
    ok(s == 200 and json.loads(b)["version"] == 1, "página guardada en PostgreSQL (jsonb)")
    s, b, _ = call("PUT", "/pages/humo1", {"page": page, "baseVersion": 0}, tok)
    ok(s == 409, "versión vieja → 409")

    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 128
    body, ct = multipart({"id": "foto-humo"}, ("f.png", png, "image/png"))
    s, b, _ = call("POST", "/files", raw=body, ctype=ct, token=tok)
    ok(s == 201, f"imagen subida a MinIO ({s})")
    s, b, _ = call("GET", "/files/foto-humo?redirect=0", token=tok)
    url = json.loads(b)["url"]
    ok(s == 200 and "X-Amz-Signature" in url, "URL firmada de MinIO")
    with urllib.request.urlopen(url, timeout=30) as r:
        ok(r.read() == png, "descarga con la URL firmada (mismo contenido)")

    if len(sys.argv) > 1:
        audio = open(sys.argv[1], "rb").read()
        body, ct = multipart({"id": "voz-humo"}, ("voz.wav", audio, "audio/wav"))
        s, b, _ = call("POST", "/files", raw=body, ctype=ct, token=tok)
        ok(s == 201, "audio subido")
        t0 = time.time()
        s, b, _ = call("POST", "/transcribe", {"fileId": "voz-humo", "lang": "es-MX"}, tok)
        text = json.loads(b).get("text", "") if s == 200 else b.decode()
        ok(s == 200 and len(text) > 10, f"transcripción con Whisper en {time.time() - t0:.0f} s: «{text}»")

    s, b, _ = call("GET", "/pages/humo1/export.md", token=tok)
    ok(s == 200 and b.decode().startswith("# 📄 Humo"), "exportación a Markdown")
    print("Todo bien.")


if __name__ == "__main__":
    main()
