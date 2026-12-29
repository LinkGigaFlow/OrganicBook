"""Contraseñas (scrypt) y tokens JWT de acceso y renovación."""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
from datetime import UTC, datetime, timedelta
from typing import Literal

import jwt

from .config import Settings

TokenType = Literal["access", "refresh"]

# Parámetros de scrypt (OWASP): N=2^15, r=8, p=1.
_N, _R, _P = 2**15, 8, 1


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.scrypt(
        password.encode(), salt=salt, n=_N, r=_R, p=_P, maxmem=64 * 1024 * 1024
    )
    return "scrypt${}${}".format(
        base64.b64encode(salt).decode(), base64.b64encode(digest).decode()
    )


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, salt_b64, digest_b64 = stored.split("$")
    except ValueError:
        return False
    if scheme != "scrypt":
        return False
    salt = base64.b64decode(salt_b64)
    expected = base64.b64decode(digest_b64)
    digest = hashlib.scrypt(
        password.encode(), salt=salt, n=_N, r=_R, p=_P, maxmem=64 * 1024 * 1024
    )
    return hmac.compare_digest(digest, expected)


def create_token(user_id: str, kind: TokenType, s: Settings) -> str:
    now = datetime.now(UTC)
    life = timedelta(minutes=s.access_minutes) if kind == "access" else timedelta(days=s.refresh_days)
    payload = {"sub": user_id, "type": kind, "iat": now, "exp": now + life}
    return jwt.encode(payload, s.jwt_secret, algorithm="HS256")


class TokenError(Exception):
    pass


def read_token(token: str, kind: TokenType, s: Settings) -> str:
    """Devuelve el id de usuario del token, o lanza TokenError."""
    try:
        data = jwt.decode(token, s.jwt_secret, algorithms=["HS256"])
    except jwt.ExpiredSignatureError as e:
        raise TokenError("La sesión venció") from e
    except jwt.PyJWTError as e:
        raise TokenError("Token inválido") from e
    if data.get("type") != kind or not isinstance(data.get("sub"), str):
        raise TokenError("Token inválido")
    return data["sub"]
