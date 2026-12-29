import type { AnyPage } from '@cuaderno/shared';
import Dexie, { type EntityTable } from 'dexie';

/** Archivo binario (imagen o audio) referenciado por `fileId` desde los documentos. */
export type StoredFile = {
  id: string;
  blob: Blob;
  mime: string;
  size: number;
  createdAt: string;
};

/** Cambio local pendiente de subir al servidor (una entrada por página o archivo). */
export type OutboxEntry = {
  /** `page:<id>` o `file:<id>`: un mismo elemento no se repite en la cola. */
  key: string;
  kind: 'page' | 'file';
  ref: string;
  at: number;
};

/** Última versión conocida del servidor de una página (base para combinar cambios). */
export type RemoteState = { id: string; version: number; doc: AnyPage };

export type MetaEntry = { key: string; value: unknown };

/** Base local (IndexedDB). Local-first: la app escribe aquí y luego sincroniza. */
export class CuadernoDB extends Dexie {
  pages!: EntityTable<AnyPage, 'id'>;
  files!: EntityTable<StoredFile, 'id'>;
  outbox!: EntityTable<OutboxEntry, 'key'>;
  remote!: EntityTable<RemoteState, 'id'>;
  meta!: EntityTable<MetaEntry, 'key'>;

  constructor(name = 'cuaderno') {
    super(name);
    this.version(1).stores({
      pages: 'id, parentId, kind, updatedAt, deletedAt',
      files: 'id, createdAt',
    });
    // Fase 8: cola de sincronización.
    this.version(2).stores({
      outbox: 'key, kind, at',
      remote: 'id',
      meta: 'key',
    });
  }
}

export const db = new CuadernoDB();
