"""Almacenamiento de archivos: S3 compatible (MinIO) o en memoria para las pruebas."""

from __future__ import annotations

from typing import Protocol


class Storage(Protocol):
    def put(self, key: str, data: bytes, mime: str) -> None: ...
    def get(self, key: str) -> bytes: ...
    def signed_url(self, key: str, seconds: int = 300) -> str: ...


class MemoryStorage:
    """Para pruebas y desarrollo sin MinIO."""

    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, str]] = {}

    def put(self, key: str, data: bytes, mime: str) -> None:
        self.objects[key] = (data, mime)

    def get(self, key: str) -> bytes:
        return self.objects[key][0]

    def signed_url(self, key: str, seconds: int = 300) -> str:
        return f"memory://{key}?expires={seconds}"


class S3Storage:
    """MinIO u otro servicio S3. Las URL firmadas usan la dirección pública (la del navegador)."""

    def __init__(
        self,
        endpoint: str,
        public_endpoint: str,
        access_key: str,
        secret_key: str,
        bucket: str,
        region: str,
    ) -> None:
        import boto3
        from botocore.config import Config

        cfg = Config(signature_version="s3v4", s3={"addressing_style": "path"})
        common = {
            "aws_access_key_id": access_key,
            "aws_secret_access_key": secret_key,
            "region_name": region,
            "config": cfg,
        }
        self.client = boto3.client("s3", endpoint_url=endpoint, **common)
        self.public = boto3.client("s3", endpoint_url=public_endpoint or endpoint, **common)
        self.bucket = bucket

    def ensure_bucket(self) -> None:
        names = {b["Name"] for b in self.client.list_buckets().get("Buckets", [])}
        if self.bucket not in names:
            self.client.create_bucket(Bucket=self.bucket)

    def put(self, key: str, data: bytes, mime: str) -> None:
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=mime)

    def get(self, key: str) -> bytes:
        return self.client.get_object(Bucket=self.bucket, Key=key)["Body"].read()

    def signed_url(self, key: str, seconds: int = 300) -> str:
        return self.public.generate_presigned_url(
            "get_object", Params={"Bucket": self.bucket, "Key": key}, ExpiresIn=seconds
        )
