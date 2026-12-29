# API de Cuaderno (FastAPI + faster-whisper).
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HOME=/models

WORKDIR /app

# Dependencias primero (capa en caché mientras no cambie pyproject.toml).
COPY pyproject.toml ./
RUN mkdir app && touch app/__init__.py \
    && pip install ".[whisper]" \
    && rm -rf app

COPY alembic.ini ./
COPY migrations ./migrations
COPY app ./app
RUN pip install --no-deps .

# Usuario sin privilegios.
RUN useradd --create-home cuaderno && mkdir -p /models && chown cuaderno /models
USER cuaderno

EXPOSE 8000
# Aplica las migraciones y arranca la API.
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]
