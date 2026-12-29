# Cuaderno

App de notas local-first. Especificación: [docs/SPEC.md](docs/SPEC.md).

## Requisitos

- Node.js 20.19+ (probado con 26 LTS)
- Python 3.11+

## Primeros pasos

```sh
npm install
npm run setup:api                          # crea apps/api/.venv e instala FastAPI + pytest
npx -w @cuaderno/web playwright install chromium   # solo para pruebas e2e
```

## Scripts (desde la raíz)

| Script              | Qué hace                                           |
| ------------------- | -------------------------------------------------- |
| `npm run dev`       | App web en http://localhost:5173                   |
| `npm run dev:api`   | API en http://localhost:8000 (uvicorn con recarga) |
| `npm test`          | Comprueba los tipos de `packages/shared` + Vitest  |
| `npm run test:api`  | pytest de la API                                   |
| `npm run test:e2e`  | Playwright en 1366×900 y 390×844 con touch         |
| `npm run test:all`  | Todo lo anterior                                   |
| `npm run build`     | Comprueba tipos y genera `apps/web/dist`           |
| `npm run typecheck` | `tsc` en todos los paquetes                        |
| `npm run lint`      | ESLint                                             |
| `npm run format`    | Prettier (`format:check` para solo verificar)      |

## Todo en local con Docker (sincronización y transcripción)

```sh
docker compose up --build
```

| Servicio   | Dirección                                        |
| ---------- | ------------------------------------------------ |
| App web    | http://localhost:8080                            |
| API        | http://localhost:8000 (documentación en `/docs`) |
| MinIO      | http://localhost:9001 (usuario `cuaderno`)       |
| PostgreSQL | `localhost:5432` (usuario y base `cuaderno`)     |

- En la app, el pie de la barra lateral («Sincronizar») abre la cuenta. Sin cuenta todo sigue
  funcionando solo en el dispositivo.
- Para el celular en la misma red: en la cuenta, «Servidor» = `http://<IP-del-PC>:8000`, y
  levanta la pila con `S3_PUBLIC_ENDPOINT=http://<IP-del-PC>:9000` y
  `CORS_ORIGINS=http://<IP-del-PC>:8080`.
- Whisper descarga el modelo (`WHISPER_MODEL`, por defecto `small`) la primera vez que transcribe.
- MinIO se compila desde su código oficial (`docker/minio`): ya no publica imágenes en Docker Hub.
- Prueba de humo contra la pila: `apps/api/.venv/Scripts/python apps/api/scripts/smoke.py audio.wav`.
- pytest contra PostgreSQL: `TEST_DATABASE_URL=postgresql+psycopg://cuaderno:cuaderno@localhost:5432/cuaderno_test npm run test:api`.

## Apps nativas

Android e iOS con Capacitor y escritorio (Windows, macOS, Linux) con Tauri: compilar, permisos
y cómo verificarlas en [docs/APPS.md](docs/APPS.md).

```sh
npm run app:android   # APK de depuración
npm run app:desktop   # instaladores de escritorio
```

## Estructura

```text
apps/web         React + TS + Vite + Tailwind + Zustand + Dexie
apps/api         FastAPI + SQLAlchemy + Alembic + MinIO (S3) + faster-whisper
packages/shared  Tipos del modelo de datos (@cuaderno/shared)
docker           Imágenes auxiliares (MinIO)
```
