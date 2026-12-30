from __future__ import annotations

import time

from app.markdown import page_to_md
from app.sanitize import sanitize_doc, sanitize_inline
from app.security import create_token

from conftest import auth, page, signup

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
WEBM = b"\x1aE\xdf\xa3" + b"\x00" * 64


# ---------------------------------------------------------------- cuentas


def test_registro_login_y_renovacion(client):
    t = signup(client)
    assert t["user"]["email"] == "ana@ejemplo.cl"
    assert client.get("/pages", headers=auth(t)).status_code == 200

    r = client.post("/auth/login", json={"email": "ANA@ejemplo.cl", "password": "clave-segura"})
    assert r.status_code == 200
    r = client.post("/auth/login", json={"email": "ana@ejemplo.cl", "password": "otra-clave"})
    assert r.status_code == 401
    assert r.json()["detail"] == "Correo o contraseña incorrectos"

    r = client.post("/auth/refresh", json={"refresh": t["refresh"]})
    assert r.status_code == 200 and r.json()["access"]
    # Un token de acceso no sirve para renovar, ni uno de renovación para entrar.
    assert client.post("/auth/refresh", json={"refresh": t["access"]}).status_code == 401
    assert client.get("/pages", headers={"Authorization": f"Bearer {t['refresh']}"}).status_code == 401


def test_registro_valida_correo_contrasena_y_duplicados(client):
    assert client.post("/auth/register", json={"email": "no-es-correo", "password": "12345678"}).status_code == 422
    assert client.post("/auth/register", json={"email": "a@b.cl", "password": "corta"}).status_code == 422
    signup(client, "a@b.cl")
    r = client.post("/auth/register", json={"email": "A@b.cl", "password": "12345678"})
    assert r.status_code == 409


def test_sin_sesion_o_token_vencido(client, env):
    assert client.get("/pages").status_code == 401
    t = signup(client)
    from dataclasses import replace

    expired = create_token(t["user"]["id"], "access", replace(env["cfg"], access_minutes=-1))
    r = client.get("/pages", headers={"Authorization": f"Bearer {expired}"})
    assert r.status_code == 401
    assert r.json()["detail"] == "La sesión venció"


# ---------------------------------------------------------------- páginas


def test_crear_actualizar_y_conflicto_409(client):
    h = auth(signup(client))
    r = client.put("/pages/p1", json={"page": page(), "baseVersion": 0}, headers=h)
    assert r.status_code == 200 and r.json()["version"] == 1

    # Otro dispositivo actualiza sobre la versión 1 → versión 2.
    r = client.put("/pages/p1", json={"page": page(title="Desde el PC"), "baseVersion": 1}, headers=h)
    assert r.json()["version"] == 2

    # Un cambio basado en la versión 1 ya no aplica: 409 con la versión del servidor.
    r = client.put("/pages/p1", json={"page": page(title="Desde el celular"), "baseVersion": 1}, headers=h)
    assert r.status_code == 409
    body = r.json()
    assert body["version"] == 2
    assert body["page"]["title"] == "Desde el PC"
    assert body["detail"] == "La página cambió en otro dispositivo"


def test_pages_since_incluye_eliminadas(client):
    h = auth(signup(client))
    client.put("/pages/a", json={"page": page("a"), "baseVersion": 0}, headers=h)
    first = client.get("/pages", headers=h).json()
    assert [p["page"]["id"] for p in first["pages"]] == ["a"]
    cursor = first["now"]

    time.sleep(0.01)
    client.put("/pages/b", json={"page": page("b"), "baseVersion": 0}, headers=h)
    r = client.delete("/pages/a", headers=h)
    assert r.status_code == 200 and r.json()["version"] == 2

    changed = client.get("/pages", params={"since": cursor}, headers=h).json()["pages"]
    by_id = {p["page"]["id"]: p for p in changed}
    assert set(by_id) == {"a", "b"}
    assert by_id["a"]["page"]["deletedAt"]
    assert client.get("/pages", params={"since": "mal"}, headers=h).status_code == 422


def test_cada_usuario_ve_solo_lo_suyo(client):
    ana = auth(signup(client, "ana@x.cl"))
    beto = auth(signup(client, "beto@x.cl"))
    client.put("/pages/p1", json={"page": page(title="De Ana"), "baseVersion": 0}, headers=ana)
    assert client.get("/pages", headers=beto).json()["pages"] == []
    # El mismo id en otra cuenta es otra página.
    r = client.put("/pages/p1", json={"page": page(title="De Beto"), "baseVersion": 0}, headers=beto)
    assert r.status_code == 200 and r.json()["version"] == 1
    assert client.get("/pages/p1/export.md", headers=beto).text.startswith("# 📄 De Beto")
    assert client.delete("/pages/zz", headers=beto).status_code == 404


def test_valida_el_documento(client):
    h = auth(signup(client))
    assert client.put("/pages/p1", json={"page": page("otro"), "baseVersion": 0}, headers=h).status_code == 422
    assert client.put("/pages/p1", json={"page": page(kind="x"), "baseVersion": 0}, headers=h).status_code == 422
    bad = page(blocks=[{"id": "i", "type": "img", "fileId": "data:image/png;base64,AAA", "cap": "", "size": "l"}])
    r = client.put("/pages/p1", json={"page": bad, "baseVersion": 0}, headers=h)
    assert r.status_code == 422
    assert "base64" in r.json()["detail"]


def test_limpia_el_html_en_el_servidor(client):
    h = auth(signup(client))
    dirty = page(
        blocks=[
            {"id": "1", "type": "p", "html": 'Hola <b>mundo</b><script>alert(1)</script><img src=x onerror=alert(1)>'},
            {"id": "2", "type": "p", "html": '<a href="javascript:alert(1)">x</a> <a href="https://ok.cl">ok</a>'},
            {"id": "3", "type": "p", "html": '<span class="tex" data-tex="x^2" onclick="x">basura</span>'},
        ]
    )
    client.put("/pages/p1", json={"page": dirty, "baseVersion": 0}, headers=h)
    blocks = client.get("/pages", headers=h).json()["pages"][0]["page"]["blocks"]
    assert blocks[0]["html"] == "Hola <b>mundo</b>"
    assert blocks[1]["html"] == 'x <a href="https://ok.cl">ok</a>'
    assert blocks[2]["html"] == '<span class="tex" data-tex="x^2"></span>'


def test_html_del_cliente_no_cambia():
    """Lo que ya limpió el cliente pasa igual (si no, la sincronización daría vueltas)."""
    samples = [
        "Texto con <b>negrita</b>, <i>cursiva</i>, <code>a &lt; b</code> y <s>tachado</s>",
        'Enlace <a href="https://ejemplo.cl">aquí</a> y <u>subrayado</u><br>línea',
        'Fórmula <span class="tex" data-tex="\\frac{a}{b} &amp; c"></span> fin',
        "Espacio&nbsp;duro y &amp; &quot;comillas&quot;",
    ]
    for s in samples[:3]:
        assert sanitize_inline(s) == s
    assert sanitize_inline(samples[3]) == 'Espacio&nbsp;duro y &amp; "comillas"'
    doc = {"center": {"html": "<b>a</b><div>b</div>", "cap": "<i>c</i>"}, "notes": [{"cap": "<x>d</x>"}]}
    assert sanitize_doc(doc) == {"center": {"html": "<b>a</b><br>b", "cap": "<i>c</i>"}, "notes": [{"cap": "d"}]}


def test_exportar_markdown(client):
    h = auth(signup(client))
    blocks = [
        {"id": "1", "type": "h2", "html": "Sección <i>dos</i>"},
        {"id": "2", "type": "p", "html": 'Área <span class="tex" data-tex="\\pi r^2"></span> y <b>más</b>'},
        {"id": "3", "type": "bullet", "html": "uno"},
        {"id": "4", "type": "num", "html": "a"},
        {"id": "5", "type": "num", "html": "b"},
        {"id": "6", "type": "todo", "html": "hecha", "checked": True},
        {"id": "7", "type": "math", "tex": "\\ce{H2O}"},
        {"id": "8", "type": "code", "html": "if (a &lt; b) {}"},
        {"id": "9", "type": "link", "pageId": "sub"},
        {"id": "10", "type": "img", "fileId": "f1", "cap": "Foto"},
    ]
    client.put("/pages/sub", json={"page": page("sub", title="Hija", blocks=[]), "baseVersion": 0}, headers=h)
    client.put("/pages/p1", json={"page": page(title="Notas", blocks=blocks), "baseVersion": 0}, headers=h)
    md = client.get("/pages/p1/export.md", headers=h).text
    assert md == (
        "# 📄 Notas\n\n## Sección *dos*\n\nÁrea $\\pi r^2$ y **más**\n\n- uno\n1. a\n2. b\n"
        "- [x] hecha\n\n$$\n\\ce{H2O}\n$$\n\n```\nif (a < b) {}\n```\n\n→ Hija\n\n![Foto](archivo:f1)\n"
    )
    assert page_to_md({"kind": "organic", "icon": "🌀", "title": "Viaje"}, lambda _: None) == "# 🌀 Viaje\n\n"


# ---------------------------------------------------------------- archivos


def test_subir_y_descargar_archivos(client, env):
    h = auth(signup(client))
    r = client.post("/files", data={"id": "foto1"}, files={"file": ("f.png", PNG, "image/png")}, headers=h)
    assert r.status_code == 201
    assert r.json() == {"fileId": "foto1", "size": len(PNG), "mime": "image/png"}
    # Reintento de la cola: no falla.
    r = client.post("/files", data={"id": "foto1"}, files={"file": ("f.png", PNG, "image/png")}, headers=h)
    assert r.status_code == 200
    r = client.get("/files/foto1", headers=h)
    assert r.status_code == 200 and r.content == PNG
    assert any(k.endswith("/foto1") for k in env["storage"].objects)

    otro = auth(signup(client, "otro@x.cl"))
    assert client.get("/files/foto1", headers=otro).status_code == 404


def test_valida_tamano_y_tipo(client):
    h = auth(signup(client))
    big = PNG + b"\x00" * (1024 * 1024)
    r = client.post("/files", data={"id": "g"}, files={"file": ("g.png", big, "image/png")}, headers=h)
    assert r.status_code == 413
    # El contenido no es una imagen aunque lo diga el nombre.
    r = client.post("/files", data={"id": "h"}, files={"file": ("h.png", b"<svg onload=x>", "image/png")}, headers=h)
    assert r.status_code == 415
    # Audio con etiqueta de imagen.
    r = client.post("/files", data={"id": "i"}, files={"file": ("i.png", WEBM, "image/png")}, headers=h)
    assert r.status_code == 415
    r = client.post("/files", data={"id": "../x"}, files={"file": ("x.png", PNG, "image/png")}, headers=h)
    assert r.status_code == 422


def test_transcribir_audio(client, env):
    h = auth(signup(client))
    client.post("/files", data={"id": "voz"}, files={"file": ("v.webm", WEBM, "audio/webm;codecs=opus")}, headers=h)
    r = client.post("/transcribe", json={"fileId": "voz", "lang": "es-CL"}, headers=h)
    assert r.status_code == 200
    assert r.json() == {"text": "hola desde el audio"}
    assert env["tx"].calls == [(len(WEBM), "es-CL")]
    client.post("/files", data={"id": "img"}, files={"file": ("i.png", PNG, "image/png")}, headers=h)
    assert client.post("/transcribe", json={"fileId": "img"}, headers=h).status_code == 415
    assert client.post("/transcribe", json={"fileId": "nada"}, headers=h).status_code == 404


def test_idioma_de_whisper():
    from app.transcribe import whisper_lang

    assert whisper_lang("es-CL") == "es"
    assert whisper_lang("en-US") == "en"
