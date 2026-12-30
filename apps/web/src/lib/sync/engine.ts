import type { AnyPage } from '@cuaderno/shared';
import type { CuadernoDB } from '../db';
import { flushPending } from '../flush';
import { uid } from '../text';
import { ApiError, AuthError, OfflineError, type SyncApi } from './api';
import { mergePages } from './merge';
import { enqueue } from './outbox';

export type SyncStatus =
  | { state: 'off' }
  | { state: 'syncing' }
  | { state: 'ok'; at: number }
  | { state: 'offline'; at?: number }
  | { state: 'auth'; message: string }
  | { state: 'error'; message: string };

export type SyncEvents = {
  /** Cambió en la base local una página que llegó del servidor (o se combinó). */
  onRemotePage?: (id: string, updatedAt: string) => void;
  /** Un conflicto se resolvió guardando una copia. */
  onConflict?: (title: string, copyId: string) => void;
  /** Un archivo fue rechazado por el servidor (tamaño o tipo). */
  onRejectedFile?: (id: string, message: string) => void;
};

/** Máximo de intentos por página en una misma ronda (409 repetidos). */
const MAX_ROUNDS = 3;

/**
 * Sincronización v1 (SPEC): la cola sube primero los archivos y después las páginas; ante un
 * 409 se combina con la versión del servidor; luego se piden los cambios con `?since=`.
 */
export class SyncEngine {
  private running: Promise<SyncStatus> | null = null;

  constructor(
    private readonly d: CuadernoDB,
    private readonly api: SyncApi,
    private readonly events: SyncEvents = {},
  ) {}

  /** Una ronda completa. Si ya hay una en curso, devuelve esa. */
  sync(): Promise<SyncStatus> {
    this.running ??= this.round().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async round(): Promise<SyncStatus> {
    try {
      await flushPending();
      await this.pushFiles();
      await this.pushPages();
      await this.pull();
      // Lo que se editó mientras tanto sale en la próxima ronda.
      return { state: 'ok', at: Date.now() };
    } catch (e) {
      if (e instanceof OfflineError) return { state: 'offline' };
      if (e instanceof AuthError) return { state: 'auth', message: e.message };
      return { state: 'error', message: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Cambios pendientes (para la interfaz). */
  pending(): Promise<number> {
    return this.d.outbox.count();
  }

  /** Primero los archivos: las páginas que los usan llegan después y ya los encuentran. */
  private async pushFiles() {
    const entries = await this.d.outbox.where('kind').equals('file').sortBy('at');
    for (const e of entries) {
      const f = await this.d.files.get(e.ref);
      if (f) {
        try {
          await this.api.uploadFile(e.ref, f.blob);
        } catch (err) {
          // Rechazado por el servidor (tamaño o tipo): se quita de la cola y se avisa.
          if (!(err instanceof ApiError) || err.status >= 500) throw err;
          this.events.onRejectedFile?.(e.ref, err.message);
        }
      }
      await this.d.outbox.delete(e.key);
    }
  }

  private async pushPages() {
    // También sube lo que se agregue durante la ronda (p. ej. una copia en conflicto).
    const seen = new Set<string>();
    for (;;) {
      const entries = (await this.d.outbox.where('kind').equals('page').sortBy('at')).filter(
        (e) => !seen.has(e.key),
      );
      if (!entries.length) break;
      for (const e of entries) {
        seen.add(e.key);
        // Tras un choque que dejó una copia, se sube lo combinado una vez más pero sin volver
        // a combinar: así una página que otro dispositivo sigue editando no deja varias copias.
        let merge = true;
        for (let round = 0; round < MAX_ROUNDS; round++) {
          const r = await this.pushPage(e.ref, merge);
          if (r === 'done') break;
          if (r === 'conflict') {
            if (!merge) break;
            merge = false;
          }
        }
      }
    }
  }

  /** Sube una página: 'done' si quedó al día, 'retry' si se combinó y hay que reintentar,
   * 'conflict' si chocó y se guardó una copia. */
  private async pushPage(id: string, merge = true): Promise<'done' | 'retry' | 'conflict'> {
    const key = `page:${id}`;
    const local = await this.d.pages.get(id);
    if (!local) {
      await this.d.outbox.delete(key);
      return 'done';
    }
    const remote = await this.d.remote.get(id);
    const res = await this.api.putPage(local, remote?.version ?? 0);
    if (res.ok) {
      await this.d.transaction('rw', this.d.pages, this.d.outbox, this.d.remote, async () => {
        await this.d.remote.put({ id, version: res.version, doc: local });
        // Si se editó mientras subía, queda en la cola para la próxima ronda.
        const now = await this.d.pages.get(id);
        if (now && now.updatedAt === local.updatedAt && now.version === local.version) {
          await this.d.outbox.delete(key);
        }
      });
      return 'done';
    }

    // 409: el servidor tiene una versión más nueva. Se combina y se vuelve a intentar.
    if (!merge) return 'conflict'; // queda en la cola para la próxima ronda
    const server = res.conflict;
    let copy: AnyPage | null = null;
    await this.d.transaction('rw', this.d.pages, this.d.remote, this.d.outbox, async () => {
      // Se combina con lo último que hay en el dispositivo (pudo seguir editándose).
      const latest = (await this.d.pages.get(id)) ?? local;
      const merged = mergePages(remote?.doc, latest, server.page);
      if (merged.conflict && merged.loser) {
        copy = {
          ...merged.loser,
          id: uid(),
          title: `${merged.loser.title || 'Sin título'} (copia en conflicto)`,
          version: 1,
        } as AnyPage;
        await this.d.pages.add(copy);
      }
      await this.d.pages.put(merged.doc);
      await this.d.remote.put({ id, version: server.version, doc: server.page });
    });
    if (copy) {
      await enqueue(this.d, 'page', [(copy as AnyPage).id]);
      this.events.onConflict?.(local.title || 'Sin título', (copy as AnyPage).id);
    }
    const after = await this.d.pages.get(id);
    this.events.onRemotePage?.(id, after?.updatedAt ?? '');
    return copy ? 'conflict' : 'retry';
  }

  /** Cambios del servidor desde la última vez (incluidas las páginas eliminadas). */
  private async pull() {
    const cursor = (await this.d.meta.get('cursor'))?.value as string | undefined;
    const res = await this.api.getPages(cursor);
    const changed: [string, string][] = [];
    for (const r of res.pages) {
      const id = r.page.id;
      const remote = await this.d.remote.get(id);
      if (remote && remote.version >= r.version) continue; // ya lo tenemos (p. ej. lo subimos)
      // Con cambios locales pendientes, la próxima subida dará 409 y se combinará.
      if (await this.d.outbox.get(`page:${id}`)) continue;
      await this.d.transaction('rw', this.d.pages, this.d.remote, async () => {
        await this.d.pages.put(r.page);
        await this.d.remote.put({ id, version: r.version, doc: r.page });
      });
      changed.push([id, r.page.updatedAt]);
    }
    await this.d.meta.put({ key: 'cursor', value: res.now });
    changed.forEach(([id, at]) => this.events.onRemotePage?.(id, at));
  }

  /**
   * Al entrar a una cuenta: si ya tiene notas, se quitan las páginas de ejemplo que nunca se
   * tocaron; todo lo demás de este dispositivo se sube.
   */
  async adopt(): Promise<void> {
    await this.d.meta.delete('cursor');
    await this.d.remote.clear();
    const first = await this.api.getPages();
    const seedIds = ((await this.d.meta.get('seedIds'))?.value as string[] | undefined) ?? [];
    if (first.pages.length && seedIds.length) {
      const untouched = (await this.d.pages.bulkGet(seedIds)).filter(
        (p): p is AnyPage => !!p && p.version === 1,
      );
      const ids = untouched.map((p) => p.id);
      await this.d.pages.bulkDelete(ids);
      await this.d.outbox.bulkDelete(ids.map((id) => `page:${id}`));
    }
    await this.d.meta.delete('seedIds');
    const pages = await this.d.pages.toCollection().primaryKeys();
    const fileIds = await this.d.files.toCollection().primaryKeys();
    await enqueue(this.d, 'file', fileIds as string[]);
    await enqueue(this.d, 'page', pages as string[]);
  }

  /** Se asegura de que un archivo esté en el servidor (p. ej. antes de transcribirlo). */
  async ensureUploaded(fileId: string): Promise<void> {
    const f = await this.d.files.get(fileId);
    if (!f) return;
    await this.api.uploadFile(fileId, f.blob);
    await this.d.outbox.delete(`file:${fileId}`);
  }
}
