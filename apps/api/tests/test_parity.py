"""El servidor limpia el HTML y exporta Markdown igual que el cliente (parity.json)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.markdown import page_to_md
from app.sanitize import sanitize_inline

CASES = json.loads(
    (Path(__file__).resolve().parents[3] / "packages/shared/fixtures/parity.json").read_text(
        encoding="utf-8"
    )
)


@pytest.mark.parametrize("case", CASES["sanitize"], ids=lambda c: c["in"][:40] or "vacío")
def test_limpieza_igual_que_el_cliente(case):
    assert sanitize_inline(case["in"]) == case["out"]


@pytest.mark.parametrize("case", CASES["markdown"], ids=lambda c: c["name"])
def test_markdown_igual_que_el_cliente(case):
    titles = case.get("titles", {})
    assert page_to_md(case["page"], titles.get) == case["out"]
