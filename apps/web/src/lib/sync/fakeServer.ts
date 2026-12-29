import type { AnyPage } from '@cuaderno/shared';
import { OfflineError, type PutResult, type RemotePage, type SyncApi } from './api';

/**
 * Servidor en memoria con la misma semántica que la API real (PUT con `baseVersion` → 409,
 * `GET /pages?since=` con la hora del servidor). Solo para pruebas.
 */
export class FakeServer {
  pages = new Map<string, { page: AnyPage; version: number; at: number }>();
  files = new Map<string, Blob>();
  private clock = 1_700_000_000_000;
  offline = false;
  puts = 0;

  private tick() {
    this.clock += 1000;
    return this.clock;
  }

  getPages(since?: string): { pages: RemotePage[]; now: string } {
    const after = since ? Date.parse(since) : -Infinity;
    const pages = [...this.pages.values()]
      .filter((p) => p.at > after)
      .sort((a, b) => a.at - b.at)
      .map((p) => ({ page: structuredClone(p.page), version: p.version }));
    return { pages, now: new Date(this.tick()).toISOString() };
  }

  putPage(page: AnyPage, baseVersion: number): PutResult {
    this.puts++;
    const cur = this.pages.get(page.id);
    if (cur && cur.version !== baseVersion) {
      return { ok: false, conflict: { page: structuredClone(cur.page), version: cur.version } };
    }
    const version = (cur?.version ?? 0) + 1;
    this.pages.set(page.id, { page: structuredClone(page), version, at: this.tick() });
    return { ok: true, version };
  }

  /** Cliente para un dispositivo (comparte este servidor). */
  client(): SyncApi {
    const check = () => {
      if (this.offline) throw new OfflineError();
    };
    return {
      getPages: async (since) => (check(), this.getPages(since)),
      putPage: async (page, base) => (check(), this.putPage(page, base)),
      uploadFile: async (id, blob) => {
        check();
        this.files.set(id, blob);
      },
      downloadFile: async (id) => (check(), this.files.get(id)),
      transcribe: async () => (check(), 'texto transcrito'),
    };
  }
}
