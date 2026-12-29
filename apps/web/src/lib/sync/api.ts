import type { AnyPage } from '@cuaderno/shared';

export type Tokens = { access: string; refresh: string };
export type Session = Tokens & { email: string; userId: string };

export type RemotePage = { page: AnyPage; version: number; updatedAt?: string };
export type PutResult = { ok: true; version: number } | { ok: false; conflict: RemotePage };

/** Sin conexión o el servidor no responde: se reintenta más tarde. */
export class OfflineError extends Error {
  constructor() {
    super('Sin conexión con el servidor');
  }
}
/** La sesión venció y no se pudo renovar: hay que volver a entrar. */
export class AuthError extends Error {}
/** El servidor rechazó la petición (con su mensaje). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Lo que la sincronización necesita del servidor (se reemplaza en las pruebas). */
export interface SyncApi {
  getPages(since?: string): Promise<{ pages: RemotePage[]; now: string }>;
  putPage(page: AnyPage, baseVersion: number): Promise<PutResult>;
  uploadFile(id: string, blob: Blob): Promise<void>;
  downloadFile(id: string): Promise<Blob | undefined>;
  transcribe(fileId: string, lang: string): Promise<string>;
}

type Store = {
  get: () => Session | null;
  set: (s: Session | null) => void;
};

const message = async (r: Response) => {
  try {
    const body = (await r.json()) as { detail?: unknown };
    return typeof body.detail === 'string' ? body.detail : `Error ${r.status}`;
  } catch {
    return `Error ${r.status}`;
  }
};

/** Cliente HTTP de la API con renovación automática del token de acceso. */
export class HttpApi implements SyncApi {
  constructor(
    private readonly base: string,
    private readonly session: Store,
  ) {}

  private url(path: string) {
    return this.base.replace(/\/+$/, '') + path;
  }

  private async raw(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetch(this.url(path), init);
    } catch {
      throw new OfflineError();
    }
  }

  /** Petición con sesión: si el token venció, lo renueva una vez y reintenta. */
  private async call(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
    const s = this.session.get();
    if (!s) throw new AuthError('Inicia sesión para sincronizar');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${s.access}`);
    const r = await this.raw(path, { ...init, headers });
    if (r.status === 401 && retry) {
      await this.refresh();
      return this.call(path, init, false);
    }
    if (r.status === 401) {
      this.session.set(null);
      throw new AuthError(await message(r));
    }
    return r;
  }

  private async refresh() {
    const s = this.session.get();
    if (!s) throw new AuthError('Inicia sesión para sincronizar');
    const r = await this.raw('/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: s.refresh }),
    });
    if (!r.ok) {
      this.session.set(null);
      throw new AuthError('La sesión venció. Vuelve a entrar.');
    }
    const t = (await r.json()) as Tokens;
    this.session.set({ ...s, access: t.access, refresh: t.refresh });
  }

  /** Entrar o crear cuenta. Devuelve la sesión (no la guarda). */
  async auth(kind: 'login' | 'register', email: string, password: string): Promise<Session> {
    const r = await this.raw(`/auth/${kind}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!r.ok) throw new ApiError(await message(r), r.status);
    const t = (await r.json()) as Tokens & { user: { id: string; email: string } };
    return { access: t.access, refresh: t.refresh, email: t.user.email, userId: t.user.id };
  }

  async getPages(since?: string) {
    const q = since ? `?since=${encodeURIComponent(since)}` : '';
    const r = await this.call(`/pages${q}`);
    if (!r.ok) throw new ApiError(await message(r), r.status);
    return (await r.json()) as { pages: RemotePage[]; now: string };
  }

  async putPage(page: AnyPage, baseVersion: number): Promise<PutResult> {
    const r = await this.call(`/pages/${encodeURIComponent(page.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page, baseVersion }),
    });
    if (r.status === 409) return { ok: false, conflict: (await r.json()) as RemotePage };
    if (!r.ok) throw new ApiError(await message(r), r.status);
    const body = (await r.json()) as { version: number };
    return { ok: true, version: body.version };
  }

  async uploadFile(id: string, blob: Blob) {
    const form = new FormData();
    form.append('id', id);
    form.append('file', blob, id);
    const r = await this.call('/files', { method: 'POST', body: form });
    if (!r.ok) throw new ApiError(await message(r), r.status);
  }

  async downloadFile(id: string) {
    const r = await this.call(`/files/${encodeURIComponent(id)}`);
    if (r.status === 404) return undefined;
    if (!r.ok) throw new ApiError(await message(r), r.status);
    return r.blob();
  }

  async transcribe(fileId: string, lang: string) {
    const r = await this.call('/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileId, lang }),
    });
    if (!r.ok) throw new ApiError(await message(r), r.status);
    return ((await r.json()) as { text: string }).text;
  }
}
