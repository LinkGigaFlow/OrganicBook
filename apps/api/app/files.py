"""Reconoce el tipo real de un archivo por sus primeros bytes (no se confía en el nombre)."""

from __future__ import annotations

from typing import Literal

Family = Literal["image", "audio"]


def sniff_family(data: bytes) -> Family | None:
    head = data[:16]
    # Imágenes (sin SVG: puede llevar scripts).
    if head.startswith(b"\xff\xd8\xff"):
        return "image"  # JPEG
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image"
    if head[:6] in (b"GIF87a", b"GIF89a"):
        return "image"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image"
    if head[4:8] == b"ftyp" and head[8:12] in (b"heic", b"heix", b"mif1", b"avif"):
        return "image"
    # Audio.
    if head[:4] == b"\x1aE\xdf\xa3":
        return "audio"  # WebM / Matroska (Chrome, Firefox)
    if head[:4] == b"OggS":
        return "audio"
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return "audio"
    if head[:4] == b"fLaC":
        return "audio"
    if head[:3] == b"ID3" or (len(head) > 1 and head[0] == 0xFF and head[1] & 0xE0 == 0xE0):
        return "audio"  # MP3 / AAC (ADTS)
    if head[4:8] == b"ftyp":
        return "audio"  # MP4 / M4A (Safari graba en audio/mp4)
    return None
