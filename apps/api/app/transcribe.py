"""Transcripción de audio con faster-whisper (el modelo se carga la primera vez que se usa)."""

from __future__ import annotations

import os
import tempfile
import threading
from typing import Protocol


class Transcriber(Protocol):
    def transcribe(self, audio: bytes, lang: str) -> str: ...


def whisper_lang(lang: str) -> str:
    """'es-CL' → 'es' (Whisper usa códigos de dos letras)."""
    return (lang or "es").split("-")[0].lower()


class WhisperTranscriber:
    def __init__(self, model: str, device: str, compute_type: str) -> None:
        self.model_name = model
        self.device = device
        self.compute_type = compute_type
        self._model = None
        self._lock = threading.Lock()

    def _load(self):
        with self._lock:
            if self._model is None:
                try:
                    from faster_whisper import WhisperModel
                except ImportError as e:  # pragma: no cover - depende de la instalación
                    raise RuntimeError(
                        "faster-whisper no está instalado (pip install '.[whisper]')"
                    ) from e
                self._model = WhisperModel(
                    self.model_name, device=self.device, compute_type=self.compute_type
                )
        return self._model

    def transcribe(self, audio: bytes, lang: str) -> str:
        model = self._load()
        samples = decode_audio(audio)
        segments, _info = model.transcribe(
            samples, language=whisper_lang(lang), vad_filter=True, beam_size=5
        )
        return " ".join(s.text.strip() for s in segments).strip()


def decode_audio(data: bytes, rate: int = 16000):
    """Audio (webm/opus, mp4, ogg, wav, mp3…) → muestras float32 mono a 16 kHz.

    Se decodifica aquí con PyAV (en vez de dejárselo a faster-whisper) porque las versiones
    nuevas de PyAV ya no aceptan una opción que faster-whisper 1.2 usa al abrir archivos.
    """
    import av
    import numpy as np

    fd, path = tempfile.mkstemp(suffix=".audio")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        chunks = []
        with av.open(path, mode="r") as container:
            stream = next(s for s in container.streams if s.type == "audio")
            resampler = av.AudioResampler(format="s16", layout="mono", rate=rate)
            for frame in container.decode(stream):
                for out in resampler.resample(frame):
                    chunks.append(out.to_ndarray().reshape(-1))
            for out in resampler.resample(None):
                chunks.append(out.to_ndarray().reshape(-1))
        if not chunks:
            return np.zeros(0, dtype=np.float32)
        return np.concatenate(chunks).astype(np.float32) / 32768.0
    finally:
        os.unlink(path)
