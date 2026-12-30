"""Cada prueba usa una base SQLite nueva creada con la migración de Alembic."""

from __future__ import annotations

import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import Database
from app.main import create_app
from app.storage import MemoryStorage

API_DIR = Path(__file__).resolve().parent.parent


class FakeTranscriber:
    def __init__(self) -> None:
        self.calls: list[tuple[int, str]] = []

    def transcribe(self, audio: bytes, lang: str) -> str:
        self.calls.append((len(audio), lang))
        return "hola desde el audio"


def migrate(url: str) -> None:
    cfg = Config(str(API_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(API_DIR / "migrations"))
    old = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = url
    try:
        command.upgrade(cfg, "head")
    finally:
        if old is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = old


@pytest.fixture
def env(tmp_path: Path) -> Iterator[dict]:
    # Con TEST_DATABASE_URL se prueba contra PostgreSQL (docker compose).
    url = os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{tmp_path / 't.db'}"
    migrate(url)
    db = Database(url)
    storage = MemoryStorage()
    tx = FakeTranscriber()
    cfg = Settings(jwt_secret="secreto-de-prueba-de-32-bytes-o-mas", max_upload_bytes=1024 * 1024)
    app = create_app(db=db, storage=storage, transcriber=tx, cfg=cfg)
    with TestClient(app) as client:
        yield {"client": client, "storage": storage, "tx": tx, "db": db, "cfg": cfg}
    if os.environ.get("TEST_DATABASE_URL"):
        from app.models import Base

        with db.engine.begin() as c:
            for t in reversed(Base.metadata.sorted_tables):
                c.execute(t.delete())
    db.engine.dispose()


@pytest.fixture
def client(env) -> TestClient:
    return env["client"]


def signup(client: TestClient, email: str = "ana@ejemplo.cl", password: str = "clave-segura") -> dict:
    r = client.post("/auth/register", json={"email": email, "password": password})
    assert r.status_code == 201, r.text
    return r.json()


def auth(tokens: dict) -> dict[str, str]:
    return {"Authorization": f"Bearer {tokens['access']}"}


def page(id: str = "p1", title: str = "Hola", blocks: list | None = None, **extra) -> dict:
    return {
        "id": id,
        "parentId": None,
        "title": title,
        "icon": "📄",
        "createdAt": "2026-01-01T00:00:00.000Z",
        "updatedAt": "2026-01-01T00:00:00.000Z",
        "version": 1,
        "kind": "page",
        "blocks": blocks if blocks is not None else [{"id": "b1", "type": "p", "html": "texto"}],
        **extra,
    }
