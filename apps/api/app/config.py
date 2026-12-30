"""Configuración por variables de entorno (con valores por defecto para desarrollo local)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field


def _list(value: str) -> list[str]:
    return [v.strip() for v in value.split(",") if v.strip()]


@dataclass(frozen=True)
class Settings:
    # Base de datos: PostgreSQL en docker-compose; SQLite si no se indica (pruebas y desarrollo).
    database_url: str = field(
        default_factory=lambda: os.environ.get("DATABASE_URL", "sqlite:///./cuaderno.db")
    )
    # JWT: en producción JWT_SECRET debe ser un secreto largo y aleatorio.
    jwt_secret: str = field(
        default_factory=lambda: os.environ.get("JWT_SECRET", "solo-para-desarrollo-local-cambiar-en-produccion")
    )
    access_minutes: int = field(
        default_factory=lambda: int(os.environ.get("ACCESS_TOKEN_MINUTES", "15"))
    )
    refresh_days: int = field(
        default_factory=lambda: int(os.environ.get("REFRESH_TOKEN_DAYS", "30"))
    )
    # Archivos: S3 compatible (MinIO). Sin S3_ENDPOINT se guardan en memoria (pruebas).
    s3_endpoint: str = field(default_factory=lambda: os.environ.get("S3_ENDPOINT", ""))
    # URL con la que el navegador llega a MinIO (para las URL firmadas).
    s3_public_endpoint: str = field(
        default_factory=lambda: os.environ.get("S3_PUBLIC_ENDPOINT", "")
    )
    s3_access_key: str = field(default_factory=lambda: os.environ.get("S3_ACCESS_KEY", ""))
    s3_secret_key: str = field(default_factory=lambda: os.environ.get("S3_SECRET_KEY", ""))
    s3_bucket: str = field(default_factory=lambda: os.environ.get("S3_BUCKET", "cuaderno"))
    s3_region: str = field(default_factory=lambda: os.environ.get("S3_REGION", "us-east-1"))
    max_upload_bytes: int = field(
        default_factory=lambda: int(os.environ.get("MAX_UPLOAD_BYTES", str(15 * 1024 * 1024)))
    )
    # Transcripción con faster-whisper (modelo y dispositivo).
    whisper_model: str = field(default_factory=lambda: os.environ.get("WHISPER_MODEL", "small"))
    whisper_device: str = field(default_factory=lambda: os.environ.get("WHISPER_DEVICE", "cpu"))
    whisper_compute: str = field(
        default_factory=lambda: os.environ.get("WHISPER_COMPUTE_TYPE", "int8")
    )
    cors_origins: list[str] = field(
        default_factory=lambda: _list(
            os.environ.get(
                "CORS_ORIGINS",
                # Navegador (dev y build) y apps nativas: Capacitor (Android https://localhost,
                # iOS capacitor://localhost) y Tauri (Windows http://tauri.localhost,
                # macOS/Linux tauri://localhost).
                "http://localhost:5173,http://localhost:4173,http://127.0.0.1:5173,"
                "https://localhost,capacitor://localhost,http://tauri.localhost,tauri://localhost",
            )
        )
    )


settings = Settings()
