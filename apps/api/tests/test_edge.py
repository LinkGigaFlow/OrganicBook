"""Casos borde de la API: tokens, versiones, tamaños, tipos y aislamiento entre cuentas."""

from __future__ import annotations

from dataclasses import replace

import jwt

from app.security import create_token
from conftest import auth, page, signup

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
WEBM = b"\x1aE\xdf\xa3" + b"\x00" * 64


def put(client, h, doc, base):
    return client.put(f"/pages/{doc['id']}", json={"page": doc, "baseVersion": base}, headers=h)


# ---------------------------------------------------------------- cuentas y tokens


def test_correo_sin_importar_mayusculas_ni_espacios(client):
    signup(client, "  Ana@Ejemplo.CL ")
    r = client.post("/auth/login", json={"email": "ana@ejemplo.cl", "password": "clave-segura"})
    assert r.status_code == 200
    assert r.json()["user"]["email"] == "ana@ejemplo.cl"


def test_contrasena_demasiado_larga_o_vacia(client):
    r = client.post("/auth/register", json={"email": "a@b.cl", "password": "x" * 201})
    assert r.status_code == 422
    r = client.post("/auth/login", json={"email": "a@b.cl", "password": ""})
    assert r.status_code == 401


def test_tokens_alterados_o_de_otro_secreto(client, env):
    t = signup(client)
    bad = t["access"][:-3] + ("aaa" if not t["access"].endswith("aaa") else "bbb")
    assert client.get("/pages", headers={"Authorization": f"Bearer {bad}"}).status_code == 401
    other = create_token(t["user"]["id"], "access", replace(env["cfg"], jwt_secret="otro-secreto-distinto-de-32-bytes-o-mas"))
    assert client.get("/pages", headers={"Authorization": f"Bearer {other}"}).status_code == 401
    # Algoritmo "none" (sin firma): rechazado.
    unsigned = jwt.encode({"sub": t["user"]["id"], "type": "access"}, key=None, algorithm="none")
    assert client.get("/pages", headers={"Authorization": f"Bearer {unsigned}"}).status_code == 401
    assert client.get("/pages", headers={"Authorization": "Basic abc"}).status_code == 401


def test_token_de_una_cuenta_que_ya_no_existe(client, env):
    ghost = create_token("no-existe", "access", env["cfg"])
    r = client.get("/pages", headers={"Authorization": f"Bearer {ghost}"})
    assert r.status_code == 401


# ---------------------------------------------------------------- páginas y versiones


def test_base_mayor_que_la_del_servidor_es_conflicto(client):
    h = auth(signup(client))
    put(client, h, page(), 0)
    r = put(client, h, page(title="futuro"), 99)
    assert r.status_code == 409


def test_pagina_nueva_con_base_distinta_de_cero_se_crea(client):
    """El dispositivo creía conocerla (p. ej. la base se borró): no se pierde."""
    h = auth(signup(client))
    r = put(client, h, page(), 4)
    assert r.status_code == 200 and r.json()["version"] == 1


def test_restaurar_una_pagina_eliminada(client):
    h = auth(signup(client))
    put(client, h, page(), 0)
    v = client.delete("/pages/p1", headers=h).json()["version"]
    r = put(client, h, page(title="De vuelta"), v)
    assert r.status_code == 200
    got = client.get("/pages", headers=h).json()["pages"][0]
    assert got["page"].get("deletedAt") is None
    assert client.get("/pages/p1/export.md", headers=h).status_code == 200


def test_eliminada_no_se_exporta(client):
    h = auth(signup(client))
    put(client, h, page(), 0)
    client.delete("/pages/p1", headers=h)
    assert client.get("/pages/p1/export.md", headers=h).status_code == 404


def test_since_en_el_futuro_y_con_zona_horaria(client):
    h = auth(signup(client))
    put(client, h, page(), 0)
    assert client.get("/pages", params={"since": "2999-01-01T00:00:00Z"}, headers=h).json()["pages"] == []
    r = client.get("/pages", params={"since": "2000-01-01T00:00:00-03:00"}, headers=h)
    assert len(r.json()["pages"]) == 1


def test_ids_raros_se_rechazan(client):
    h = auth(signup(client))
    for bad in ["con espacio", "a" * 65, "..%2Fx", "ñandú"]:
        doc = page(bad)
        r = client.put(f"/pages/{bad}", json={"page": doc, "baseVersion": 0}, headers=h)
        assert r.status_code in (404, 422), bad


def test_documento_demasiado_grande(client):
    h = auth(signup(client))
    big = page(blocks=[{"id": "b", "type": "p", "html": "x" * (6 * 1024 * 1024)}])
    assert put(client, h, big, 0).status_code == 413


def test_base64_escondido_en_un_pie_de_imagen_o_nota(client):
    h = auth(signup(client))
    doc = {
        **page("o1"),
        "kind": "organic",
        "notes": [{"id": "n", "kind": "img", "cap": "data:image/png;base64,AAAA"}],
    }
    assert put(client, h, doc, 0).status_code == 422


def test_html_peligroso_en_notas_organicas_tambien_se_limpia(client):
    h = auth(signup(client))
    doc = {
        **page("o2"),
        "kind": "organic",
        "center": {"mode": "text", "html": "<img src=x onerror=alert(1)>Tema"},
        "notes": [{"id": "n", "kind": "md", "blocks": [{"id": "b", "type": "p", "html": "<script>x</script>ok"}]}],
    }
    put(client, h, doc, 0)
    got = client.get("/pages", headers=h).json()["pages"][0]["page"]
    assert got["center"]["html"] == "Tema"
    assert got["notes"][0]["blocks"][0]["html"] == "ok"


def test_campos_que_no_son_texto_no_rompen_la_limpieza(client):
    h = auth(signup(client))
    doc = page(blocks=[{"id": "b", "type": "p", "html": None}, {"id": "c", "type": "p", "html": 5}])
    assert put(client, h, doc, 0).status_code == 200


# ---------------------------------------------------------------- archivos


def test_archivo_vacio_y_justo_en_el_limite(client, env):
    h = auth(signup(client))
    r = client.post("/files", data={"id": "v"}, files={"file": ("v.png", b"", "image/png")}, headers=h)
    assert r.status_code == 422
    exact = PNG + b"\x00" * (env["cfg"].max_upload_bytes - len(PNG))
    r = client.post("/files", data={"id": "e"}, files={"file": ("e.png", exact, "image/png")}, headers=h)
    assert r.status_code == 201


def test_mismo_file_id_en_dos_cuentas_son_archivos_distintos(client, env):
    ana = auth(signup(client, "ana@x.cl"))
    beto = auth(signup(client, "beto@x.cl"))
    client.post("/files", data={"id": "foto"}, files={"file": ("a.png", PNG, "image/png")}, headers=ana)
    other = PNG + b"beto"
    r = client.post("/files", data={"id": "foto"}, files={"file": ("b.png", other, "image/png")}, headers=beto)
    assert r.status_code == 201
    assert client.get("/files/foto", headers=ana).content == PNG
    assert client.get("/files/foto", headers=beto).content == other


def test_grabacion_de_safari_y_chrome_etiquetada_como_video(client):
    h = auth(signup(client))
    r = client.post("/files", data={"id": "rec"}, files={"file": ("r.webm", WEBM, "video/webm")}, headers=h)
    assert r.status_code == 201
    assert client.post("/transcribe", json={"fileId": "rec"}, headers=h).status_code == 200


def test_sin_archivo_en_el_formulario(client):
    h = auth(signup(client))
    assert client.post("/files", data={"id": "x"}, headers=h).status_code == 422


# ---------------------------------------------------------------- transcripción


def test_transcripcion_no_disponible_o_audio_danado(client, env):
    h = auth(signup(client))
    client.post("/files", data={"id": "a"}, files={"file": ("a.webm", WEBM, "audio/webm")}, headers=h)

    def no_whisper(audio, lang):
        raise RuntimeError("faster-whisper no está instalado")

    env["tx"].transcribe = no_whisper
    r = client.post("/transcribe", json={"fileId": "a"}, headers=h)
    assert r.status_code == 503
    assert "no está disponible" in r.json()["detail"]

    def broken(audio, lang):
        raise ValueError("no se pudo decodificar")

    env["tx"].transcribe = broken
    r = client.post("/transcribe", json={"fileId": "a"}, headers=h)
    assert r.status_code == 422
    assert r.json()["detail"] == "No se pudo leer ese audio para transcribirlo"


def test_avisa_si_el_secreto_jwt_es_corto(env, caplog):
    from app.main import create_app

    with caplog.at_level("WARNING", logger="cuaderno"):
        create_app(env["db"], env["storage"], env["tx"], replace(env["cfg"], jwt_secret="corto"))
    assert "JWT_SECRET es muy corto" in caplog.text


def test_tareas_diarias_y_paginas_de_dia_se_sincronizan(client):
    h = auth(signup(client))
    dl = {
        **page("tareas-diarias"),
        "kind": "dailies",
        "tasks": [{"id": "t", "text": "<b>Estudiar</b>", "done": True}],
        "resetAt": "05:00",
        "resetMode": "uncheck",
        "lastReset": "2026-12-29T08:00:00.000Z",
    }
    assert put(client, h, dl, 0).status_code == 200
    day = {**page("dia-2026-12-29"), "day": "2026-12-29"}
    assert put(client, h, day, 0).status_code == 200
    got = {p["page"]["id"]: p["page"] for p in client.get("/pages", headers=h).json()["pages"]}
    # El texto de las tareas es texto plano: se guarda tal cual y el cliente lo muestra como texto.
    assert got["tareas-diarias"]["tasks"][0] == {"id": "t", "text": "<b>Estudiar</b>", "done": True}
    assert got["tareas-diarias"]["resetAt"] == "05:00"
    assert got["dia-2026-12-29"]["day"] == "2026-12-29"
    r = client.get("/pages/tareas-diarias/export.md", headers=h)
    assert r.text == "# 📄 Sin título\n\n- [x] <b>Estudiar</b>\n" or "- [x] <b>Estudiar</b>" in r.text


def test_centro_nuevo_se_limpia(client):
    h = auth(signup(client))
    doc = {
        **page("o3"),
        "kind": "organic",
        "center": {"html": "<img src=x onerror=alert(1)>Viaje", "tx": 0.5, "ty": 0.2, "strokes": [], "h": 700,
                   "fileId": "f1", "imgMode": "fondo", "bgDim": 0.3},
    }
    assert put(client, h, doc, 0).status_code == 200
    got = client.get("/pages", headers=h).json()["pages"][0]["page"]
    assert got["center"]["html"] == "Viaje"
    assert got["center"]["imgMode"] == "fondo"
