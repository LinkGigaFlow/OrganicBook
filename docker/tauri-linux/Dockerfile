# Compila la app de escritorio para Linux (.deb y AppImage) desde Windows o macOS.
#   docker build -f docker/tauri-linux/Dockerfile -o out/linux .
# Los paquetes quedan en out/linux. Dependencias según la guía oficial de Tauri 2 para Debian.
FROM node:22-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends \
      libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev \
      libxdo-dev build-essential curl wget file patchelf \
    && rm -rf /var/lib/apt/lists/*
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
ENV PATH="/root/.cargo/bin:${PATH}"
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY . .
WORKDIR /src/apps/web
# AppImage necesita FUSE en tiempo de ejecución, no al empaquetar: APPIMAGE_EXTRACT_AND_RUN evita pedirlo.
ENV APPIMAGE_EXTRACT_AND_RUN=1
RUN npx tauri build --bundles deb,appimage

FROM scratch
# Solo los paquetes: las carpetas de trabajo traen enlaces simbólicos que Windows no acepta.
COPY --from=build /src/apps/web/src-tauri/target/release/bundle/deb/*.deb /
COPY --from=build /src/apps/web/src-tauri/target/release/bundle/appimage/*.AppImage /
