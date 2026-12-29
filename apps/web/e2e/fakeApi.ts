import type { BrowserContext, Route } from '@playwright/test';
import { FakeServer } from '../src/lib/sync/fakeServer';

export const API = 'http://api.cuaderno.test';

/** Separa un cuerpo multipart/form-data (lo justo para `id` y `file`). */
function parseMultipart(body: Buffer, contentType: string) {
  const boundary = '--' + /boundary=(.+)$/.exec(contentType)![1];
  const parts: Record<string, { data: Buffer; type?: string }> = {};
  const raw = body.toString('latin1');
  for (const chunk of raw.split(boundary).slice(1, -1)) {
    const [head, ...rest] = chunk.split('\r\n\r\n');
    const name = /name="([^"]+)"/.exec(head!)?.[1];
    const type = /Content-Type: ([^\r\n]+)/i.exec(head!)?.[1];
    const data = rest.join('\r\n\r\n').replace(/\r\n$/, '');
    if (name) parts[name] = { data: Buffer.from(data, 'latin1'), type };
  }
  return parts;
}

/**
 * API en memoria compartida por varios contextos del navegador (PC y celular), con la misma
 * semántica que la API real: cuentas, PUT con baseVersion → 409, GET ?since=, archivos y
 * transcripción.
 */
export class FakeApi {
  private users = new Map<string, { password: string; server: FakeServer }>();
  offline = new Set<BrowserContext>();

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(body),
    });
  }

  async attach(ctx: BrowserContext) {
    await ctx.addInitScript((api) => {
      if (!localStorage.getItem('cuaderno-sync')) {
        localStorage.setItem(
          'cuaderno-sync',
          JSON.stringify({ state: { server: api, session: null }, version: 0 }),
        );
      }
    }, API);
    await ctx.route(`${API}/**`, (route) => this.handle(ctx, route));
  }

  private async handle(ctx: BrowserContext, route: Route) {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': '*',
        },
      });
    }
    if (this.offline.has(ctx)) return route.abort('internetdisconnected');
    const url = new URL(req.url());
    const path = url.pathname;

    if (path === '/auth/register' || path === '/auth/login') {
      const { email, password } = req.postDataJSON() as { email: string; password: string };
      const u = this.users.get(email);
      if (path === '/auth/register') {
        if (u) return this.json(route, 409, { detail: 'Ya existe una cuenta con ese correo' });
        this.users.set(email, { password, server: new FakeServer() });
      } else if (!u || u.password !== password) {
        return this.json(route, 401, { detail: 'Correo o contraseña incorrectos' });
      }
      return this.json(route, path.endsWith('register') ? 201 : 200, {
        access: `tok:${email}`,
        refresh: `ref:${email}`,
        user: { id: email, email },
      });
    }

    const email = /^Bearer tok:(.+)$/.exec(req.headers()['authorization'] ?? '')?.[1];
    const user = email ? this.users.get(email) : undefined;
    if (!user) return this.json(route, 401, { detail: 'Falta iniciar sesión' });
    const s = user.server;

    if (path === '/pages' && req.method() === 'GET') {
      return this.json(route, 200, s.getPages(url.searchParams.get('since') ?? undefined));
    }
    const put = /^\/pages\/([^/]+)$/.exec(path);
    if (put && req.method() === 'PUT') {
      const { page, baseVersion } = req.postDataJSON();
      const r = s.putPage(page, baseVersion);
      if (r.ok) return this.json(route, 200, { version: r.version });
      return this.json(route, 409, {
        detail: 'La página cambió en otro dispositivo',
        ...r.conflict,
      });
    }
    if (path === '/files' && req.method() === 'POST') {
      const parts = parseMultipart(req.postDataBuffer()!, req.headers()['content-type']!);
      const id = parts.id!.data.toString();
      const file = parts.file!;
      s.files.set(id, new Blob([new Uint8Array(file.data)], { type: file.type }));
      return this.json(route, 201, { fileId: id });
    }
    const file = /^\/files\/([^/]+)$/.exec(path);
    if (file) {
      const blob = s.files.get(file[1]!);
      if (!blob) return this.json(route, 404, { detail: 'No existe ese archivo' });
      return route.fulfill({
        status: 200,
        contentType: blob.type,
        headers: { 'access-control-allow-origin': '*' },
        body: Buffer.from(await blob.arrayBuffer()),
      });
    }
    if (path === '/transcribe') {
      const { fileId } = req.postDataJSON() as { fileId: string };
      if (!s.files.has(fileId)) return this.json(route, 404, { detail: 'No existe ese audio' });
      return this.json(route, 200, { text: 'Hola, esto lo dijo el audio' });
    }
    return this.json(route, 404, { detail: 'No encontrado' });
  }
}
