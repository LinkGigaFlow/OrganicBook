# App web de Cuaderno: se compila y se sirve con nginx.
# Se construye desde la raíz del repositorio (usa los workspaces de npm).
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspaces --include-workspace-root --ignore-scripts
COPY packages/shared packages/shared
COPY apps/web apps/web
# Dirección de la API que usará el navegador (se puede cambiar en la app, en "Cuenta").
ARG VITE_API_URL=http://localhost:8000
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build -w apps/web

FROM nginx:1.27-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 80
