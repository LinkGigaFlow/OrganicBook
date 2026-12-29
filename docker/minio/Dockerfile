# MinIO compilado desde su código oficial (github.com/minio/minio).
# Desde fines de 2025 MinIO ya no publica imágenes gratuitas en Docker Hub.
FROM golang:1.25-alpine AS build
ARG MINIO_VERSION=latest
ENV CGO_ENABLED=0
RUN go install github.com/minio/minio@${MINIO_VERSION}

FROM alpine:3.22
RUN adduser -D -u 1000 minio && mkdir /data && chown minio /data
COPY --from=build /go/bin/minio /usr/local/bin/minio
USER minio
EXPOSE 9000 9001
ENTRYPOINT ["minio"]
CMD ["server", "/data", "--console-address", ":9001"]
