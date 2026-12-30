"""API de Cuaderno: cuentas (JWT), sincronización de páginas, archivos y transcripción."""


import json
import logging
import re
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, RedirectResponse, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import Settings, settings as default_settings
from .db import Database
from .files import sniff_family
from .markdown import page_to_md
from .models import FileRow, PageRow, User, utcnow
from .sanitize import sanitize_doc
from .security import TokenError, create_token, hash_password, read_token, verify_password
from .storage import MemoryStorage, S3Storage, Storage
from .transcribe import Transcriber, WhisperTranscriber

ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_DOC_BYTES = 5 * 1024 * 1024


# ---------------------------------------------------------------------------
# Esquemas
# ---------------------------------------------------------------------------


class Credentials(BaseModel):
    email: str = Field(max_length=320)
    password: str = Field(max_length=200)


class RefreshIn(BaseModel):
    refresh: str


class PageIn(BaseModel):
    page: dict[str, Any]
    # Versión del servidor sobre la que se hizo el cambio (0 = página nueva).
    baseVersion: int = Field(ge=0)


class TranscribeIn(BaseModel):
    fileId: str
    lang: str = "es-CL"


def iso(dt: datetime) -> str:
    if dt.tzinfo is None:  # SQLite devuelve fechas sin zona
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).isoformat().replace("+00:00", "Z")


def parse_since(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as e:
        raise HTTPException(422, "Fecha inválida en since") from e
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


# ---------------------------------------------------------------------------
# Aplicación
# ---------------------------------------------------------------------------


def create_app(
    db: Database | None = None,
    storage: Storage | None = None,
    transcriber: Transcriber | None = None,
    cfg: Settings = default_settings,
) -> FastAPI:
    if len(cfg.jwt_secret.encode()) < 32:
        logging.getLogger("cuaderno").warning(
            "JWT_SECRET es muy corto (menos de 32 bytes): usa uno largo y aleatorio"
        )
    app = FastAPI(title="Cuaderno API", version="1.0.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    database = db or Database(cfg.database_url)
    if storage is None:
        if cfg.s3_endpoint:
            s3 = S3Storage(
                cfg.s3_endpoint,
                cfg.s3_public_endpoint,
                cfg.s3_access_key,
                cfg.s3_secret_key,
                cfg.s3_bucket,
                cfg.s3_region,
            )
            s3.ensure_bucket()
            storage = s3
        else:
            storage = MemoryStorage()
    store: Storage = storage
    tx: Transcriber = transcriber or WhisperTranscriber(
        cfg.whisper_model, cfg.whisper_device, cfg.whisper_compute
    )
    bearer = HTTPBearer(auto_error=False)

    def session() -> Iterator[Session]:
        yield from database.session()

    Db = Annotated[Session, Depends(session)]

    def current_user(
        db: Db,
        creds: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    ) -> User:
        if creds is None:
            raise HTTPException(401, "Falta iniciar sesión")
        try:
            uid = read_token(creds.credentials, "access", cfg)
        except TokenError as e:
            raise HTTPException(401, str(e)) from e
        user = db.get(User, uid)
        if user is None:
            raise HTTPException(401, "La cuenta ya no existe")
        return user

    Me = Annotated[User, Depends(current_user)]

    def tokens(user: User) -> dict[str, Any]:
        return {
            "access": create_token(user.id, "access", cfg),
            "refresh": create_token(user.id, "refresh", cfg),
            "user": {"id": user.id, "email": user.email},
        }

    # ----------------------------------------------------------------- salud

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "app": "Cuaderno"}

    # ---------------------------------------------------------------- cuentas

    @app.post("/auth/register", status_code=201)
    def register(body: Credentials, db: Db) -> dict[str, Any]:
        email = body.email.strip().lower()
        if not EMAIL_RE.match(email):
            raise HTTPException(422, "Correo inválido")
        if len(body.password) < 8:
            raise HTTPException(422, "La contraseña debe tener al menos 8 caracteres")
        user = User(id=str(uuid.uuid4()), email=email, password_hash=hash_password(body.password))
        db.add(user)
        try:
            db.commit()
        except IntegrityError as e:
            db.rollback()
            raise HTTPException(409, "Ya existe una cuenta con ese correo") from e
        return tokens(user)

    @app.post("/auth/login")
    def login(body: Credentials, db: Db) -> dict[str, Any]:
        email = body.email.strip().lower()
        user = db.scalar(select(User).where(User.email == email))
        if user is None or not verify_password(body.password, user.password_hash):
            raise HTTPException(401, "Correo o contraseña incorrectos")
        return tokens(user)

    @app.post("/auth/refresh")
    def refresh(body: RefreshIn, db: Db) -> dict[str, Any]:
        try:
            uid = read_token(body.refresh, "refresh", cfg)
        except TokenError as e:
            raise HTTPException(401, str(e)) from e
        user = db.get(User, uid)
        if user is None:
            raise HTTPException(401, "La cuenta ya no existe")
        return tokens(user)

    # ---------------------------------------------------------------- páginas

    def page_out(row: PageRow) -> dict[str, Any]:
        return {"page": row.doc, "version": row.version, "updatedAt": iso(row.updated_at)}

    @app.get("/pages")
    def list_pages(
        me: Me, db: Db, since: Annotated[str | None, Query()] = None
    ) -> dict[str, Any]:
        """Páginas cambiadas desde `since` (hora del servidor), incluidas las eliminadas."""
        now = utcnow()
        q = select(PageRow).where(PageRow.user_id == me.id)
        after = parse_since(since)
        if after is not None:
            q = q.where(PageRow.updated_at > after)
        rows = db.scalars(q.order_by(PageRow.updated_at)).all()
        return {"pages": [page_out(r) for r in rows], "now": iso(now)}

    @app.put("/pages/{page_id}")
    def put_page(page_id: str, body: PageIn, me: Me, db: Db) -> Any:
        doc = body.page
        if not ID_RE.match(page_id) or doc.get("id") != page_id:
            raise HTTPException(422, "El id de la página no coincide")
        if doc.get("kind") not in ("page", "organic", "dailies"):
            raise HTTPException(422, "Tipo de página desconocido")
        raw = json.dumps(doc, ensure_ascii=False)
        if len(raw.encode()) > MAX_DOC_BYTES:
            raise HTTPException(413, "La página es demasiado grande")
        if re.search(r"data:(image|audio)/", raw):
            raise HTTPException(422, "Las imágenes y audios van como archivos (fileId), no en base64")
        clean = sanitize_doc(doc)

        q = select(PageRow).where(PageRow.user_id == me.id, PageRow.id == page_id)
        if db.bind is not None and db.bind.dialect.name == "postgresql":
            q = q.with_for_update()
        row = db.scalar(q)
        now = utcnow()
        deleted = parse_since(clean.get("deletedAt")) if clean.get("deletedAt") else None
        if row is None:
            row = PageRow(
                user_id=me.id,
                id=page_id,
                kind=clean["kind"],
                version=1,
                doc=clean,
                updated_at=now,
                deleted_at=deleted,
            )
            db.add(row)
        else:
            if row.version != body.baseVersion:
                # El servidor tiene una versión más nueva: el cliente debe combinar.
                return JSONResponse(
                    status_code=409,
                    content={"detail": "La página cambió en otro dispositivo", **page_out(row)},
                )
            row.doc = clean
            row.kind = clean["kind"]
            row.version += 1
            row.updated_at = now
            row.deleted_at = deleted
        db.commit()
        return {"version": row.version, "updatedAt": iso(row.updated_at)}

    @app.delete("/pages/{page_id}")
    def delete_page(page_id: str, me: Me, db: Db) -> dict[str, Any]:
        row = db.get(PageRow, (me.id, page_id))
        if row is None:
            raise HTTPException(404, "No existe esa página")
        now = utcnow()
        row.doc = {**row.doc, "deletedAt": iso(now)}
        row.deleted_at = now
        row.version += 1
        row.updated_at = now
        db.commit()
        return {"version": row.version, "updatedAt": iso(now)}

    @app.get("/pages/{page_id}/export.md", response_class=PlainTextResponse)
    def export_md(page_id: str, me: Me, db: Db) -> PlainTextResponse:
        row = db.get(PageRow, (me.id, page_id))
        if row is None or row.deleted_at is not None:
            raise HTTPException(404, "No existe esa página")
        titles = {
            r.id: r.doc.get("title", "")
            for r in db.scalars(
                select(PageRow).where(PageRow.user_id == me.id, PageRow.deleted_at.is_(None))
            )
        }
        md = page_to_md(row.doc, titles.get)
        return PlainTextResponse(md, media_type="text/markdown; charset=utf-8")

    # --------------------------------------------------------------- archivos

    @app.post("/files", status_code=201)
    async def upload(
        me: Me,
        db: Db,
        file: Annotated[UploadFile, File()],
        id: Annotated[str | None, Form()] = None,
    ) -> Any:
        file_id = id or uuid.uuid4().hex[:12]
        if not ID_RE.match(file_id):
            raise HTTPException(422, "fileId inválido")
        data = await file.read(cfg.max_upload_bytes + 1)
        if len(data) > cfg.max_upload_bytes:
            raise HTTPException(413, "El archivo supera 15 MB")
        if not data:
            raise HTTPException(422, "El archivo está vacío")
        declared = (file.content_type or "").split(";")[0].strip().lower()
        family = sniff_family(data)
        # Algunos navegadores etiquetan las grabaciones como video/webm o video/mp4.
        declared_family = "audio" if declared in ("video/webm", "video/mp4") else declared.split("/")[0]
        if family is None or declared_family != family:
            raise HTTPException(415, "Solo se aceptan imágenes y audios")
        existing = db.get(FileRow, (me.id, file_id))
        if existing is not None:
            # Subir dos veces el mismo archivo (reintento de la cola) no es un error.
            return JSONResponse(
                status_code=200,
                content={"fileId": file_id, "size": existing.size, "mime": existing.mime},
            )
        key = f"u/{me.id}/{file_id}"
        store.put(key, data, declared)
        db.add(FileRow(user_id=me.id, id=file_id, key=key, mime=declared, size=len(data)))
        db.commit()
        return {"fileId": file_id, "size": len(data), "mime": declared}

    @app.get("/files/{file_id}")
    def download(file_id: str, me: Me, db: Db, request: Request) -> Response:
        row = db.get(FileRow, (me.id, file_id))
        if row is None:
            raise HTTPException(404, "No existe ese archivo")
        if isinstance(store, MemoryStorage):
            # Sin MinIO (desarrollo): se entrega directo.
            return Response(store.get(row.key), media_type=row.mime)
        url = store.signed_url(row.key, 300)
        if request.query_params.get("redirect") == "0":
            return JSONResponse({"url": url, "mime": row.mime})
        return RedirectResponse(url, status_code=307)

    # ------------------------------------------------------------ transcripción

    @app.post("/transcribe")
    def transcribe(body: TranscribeIn, me: Me, db: Db) -> dict[str, str]:
        row = db.get(FileRow, (me.id, body.fileId))
        if row is None:
            raise HTTPException(404, "No existe ese audio; sincroniza primero")
        if not row.mime.startswith("audio/") and row.mime not in ("video/webm", "video/mp4"):
            raise HTTPException(415, "Ese archivo no es un audio")
        try:
            text = tx.transcribe(store.get(row.key), body.lang)
        except RuntimeError as e:
            raise HTTPException(503, f"La transcripción no está disponible: {e}") from e
        except Exception as e:  # audio dañado o formato que no se puede leer
            raise HTTPException(422, "No se pudo leer ese audio para transcribirlo") from e
        return {"text": text}

    return app


def _default_app() -> FastAPI:
    return create_app()


# `uvicorn app.main:app` (el contenedor) usa la configuración por variables de entorno.
app = _default_app()
