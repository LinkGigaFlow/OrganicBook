import type { AnyPage, Page } from '@cuaderno/shared';
import { CuadernoDB } from '../db';
import { FileRepo } from '../files';
import { PageRepo } from '../pages';
import { SyncEngine } from './engine';
import { FakeServer } from './fakeServer';
import { deepEqual, mergePages } from './merge';

/** Un dispositivo: su base local, su repositorio y su motor, contra el mismo servidor. */
function device(server: FakeServer, events: ConstructorParameters<typeof SyncEngine>[2] = {}) {
  const d = new CuadernoDB(`sync-${Math.random()}`);
  return {
    d,
    repo: new PageRepo(d),
    files: new FileRepo(d),
    engine: new SyncEngine(d, server.client(), events),
    page: async (id: string) => (await d.pages.get(id)) as Page,
  };
}

const html = (p: Page) => p.blocks.map((b) => ('html' in b ? b.html : b.type));

describe('sincronización entre dispositivos', () => {
  let server: FakeServer;
  beforeEach(() => {
    server = new FakeServer();
  });

  it('editar en el PC y ver el cambio en el celular', async () => {
    const pc = device(server);
    const cel = device(server);
    const p = await pc.repo.create(null, { title: 'Compras' });
    expect(await pc.d.outbox.count()).toBe(1);
    expect(await pc.engine.sync()).toMatchObject({ state: 'ok' });
    expect(await pc.d.outbox.count()).toBe(0);

    await cel.engine.sync();
    expect((await cel.page(p.id)).title).toBe('Compras');

    await pc.repo.update(p.id, { title: 'Compras del sábado' });
    await pc.engine.sync();
    await cel.engine.sync();
    expect((await cel.page(p.id)).title).toBe('Compras del sábado');
  });

  it('editar sin red y que se sincronice al volver', async () => {
    const pc = device(server);
    const p = await pc.repo.create(null, { title: 'Viaje' });
    server.offline = true;
    await pc.repo.update(p.id, { title: 'Viaje al sur' });
    expect(await pc.engine.sync()).toEqual({ state: 'offline' });
    expect(await pc.d.outbox.count()).toBe(1);
    server.offline = false;
    expect(await pc.engine.sync()).toMatchObject({ state: 'ok' });
    expect(server.pages.get(p.id)!.page.title).toBe('Viaje al sur');
    expect(await pc.d.outbox.count()).toBe(0);
  });

  it('409 con bloques distintos: se combinan por id', async () => {
    const pc = device(server);
    const cel = device(server);
    const p = await pc.repo.create(null, {
      title: 'Lista',
      blocks: [
        { id: 'a', type: 'p', html: 'uno' },
        { id: 'b', type: 'p', html: 'dos' },
      ],
    });
    await pc.engine.sync();
    await cel.engine.sync();

    // Cada uno cambia un bloque distinto sin ver el cambio del otro.
    const pcPage = await pc.page(p.id);
    await pc.repo.update(p.id, {
      blocks: pcPage.blocks.map((b) => (b.id === 'a' ? { ...b, html: 'UNO (PC)' } : b)),
    });
    const celPage = await cel.page(p.id);
    await cel.repo.update(p.id, {
      blocks: [
        ...celPage.blocks.map((b) => (b.id === 'b' ? { ...b, html: 'DOS (cel)' } : b)),
        { id: 'c', type: 'p', html: 'tres (cel)' },
      ],
    });
    await pc.engine.sync();
    await cel.engine.sync(); // 409 → combina y sube
    await pc.engine.sync();

    for (const dev of [pc, cel]) {
      expect(html(await dev.page(p.id))).toEqual(['UNO (PC)', 'DOS (cel)', 'tres (cel)']);
    }
    expect(server.pages.get(p.id)!.version).toBe(3);
  });

  it('409 con el mismo bloque: gana la más reciente y la otra queda como copia en conflicto', async () => {
    const conflicts: string[] = [];
    const pc = device(server);
    const cel = device(server, { onConflict: (t) => conflicts.push(t) });
    const p = await pc.repo.create(null, {
      title: 'Nota',
      blocks: [{ id: 'a', type: 'p', html: 'original' }],
    });
    await pc.engine.sync();
    await cel.engine.sync();

    await pc.repo.update(p.id, { blocks: [{ id: 'a', type: 'p', html: 'versión PC' }] });
    await new Promise((r) => setTimeout(r, 5));
    await cel.repo.update(p.id, { blocks: [{ id: 'a', type: 'p', html: 'versión celular' }] });
    await pc.engine.sync();
    await cel.engine.sync();
    await pc.engine.sync();

    // La del celular es más reciente: gana; la del PC queda como copia.
    expect(html(await pc.page(p.id))).toEqual(['versión celular']);
    const all = await pc.d.pages.toArray();
    const copy = all.find((x) => x.title === 'Nota (copia en conflicto)') as Page;
    expect(copy).toBeTruthy();
    expect(html(copy)).toEqual(['versión PC']);
    expect(conflicts).toEqual(['Nota']);
  });

  it('los archivos suben antes que las páginas y se descargan en el otro dispositivo', async () => {
    const order: string[] = [];
    const api = server.client();
    const pc = device(server);
    const engine = new SyncEngine(pc.d, {
      ...api,
      uploadFile: async (id, b) => (order.push(`file:${id}`), api.uploadFile(id, b)),
      putPage: async (p, v) => (order.push(`page:${p.id}`), api.putPage(p, v)),
    });
    const fileId = await pc.files.put(new Blob(['x'], { type: 'image/png' }));
    const p = await pc.repo.create(null, {
      blocks: [{ id: 'i', type: 'img', fileId, cap: '', size: 'l' }],
    });
    await engine.sync();
    expect(order).toEqual([`file:${fileId}`, `page:${p.id}`]);
    expect(server.files.has(fileId)).toBe(true);
  });

  it('las páginas eliminadas también se sincronizan', async () => {
    const pc = device(server);
    const cel = device(server);
    const p = await pc.repo.create(null, { title: 'Borrar' });
    const child = await pc.repo.create(p.id, { title: 'Hija' });
    await pc.engine.sync();
    await cel.engine.sync();
    await pc.repo.remove(p.id);
    await pc.engine.sync();
    await cel.engine.sync();
    expect((await cel.page(p.id)).deletedAt).toBeTruthy();
    expect((await cel.page(child.id)).deletedAt).toBeTruthy();
  });

  it('al entrar a una cuenta con notas, las páginas de ejemplo sin tocar no se suben', async () => {
    const pc = device(server);
    await pc.repo.create(null, { title: 'Mía' });
    await pc.engine.sync();

    const cel = device(server);
    await cel.repo.seedIfEmpty();
    const seeds = await cel.d.pages.count();
    expect(seeds).toBeGreaterThan(0);
    await cel.engine.adopt();
    await cel.engine.sync();
    const titles = (await cel.d.pages.toArray()).map((x) => x.title);
    expect(titles).toEqual(['Mía']);
    expect(server.pages.size).toBe(1);
  });

  it('una ronda a la vez', async () => {
    const pc = device(server);
    await pc.repo.create(null);
    const [a, b] = [pc.engine.sync(), pc.engine.sync()];
    expect(a).toBe(b);
    await a;
    expect(server.puts).toBe(1);
  });
});

describe('combinar páginas', () => {
  const base: AnyPage = {
    id: 'p',
    parentId: null,
    title: 'T',
    icon: '📄',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    version: 1,
    kind: 'page',
    blocks: [
      { id: 'a', type: 'p', html: 'a' },
      { id: 'b', type: 'p', html: 'b' },
    ],
  };
  const at = (s: string) => `2026-01-0${s}T00:00:00.000Z`;

  it('título en un lado y bloques en el otro', () => {
    const local = { ...base, title: 'Nuevo', updatedAt: at('2') } as Page;
    const server = {
      ...base,
      updatedAt: at('3'),
      blocks: [base.blocks[0]!, { id: 'b', type: 'p', html: 'B!' }],
    } as Page;
    const r = mergePages(base, local, server);
    expect(r.conflict).toBe(false);
    expect(r.doc.title).toBe('Nuevo');
    expect((r.doc as Page).blocks).toEqual([base.blocks[0], { id: 'b', type: 'p', html: 'B!' }]);
  });

  it('borrado en un lado y sin cambios en el otro: se borra', () => {
    const local = { ...base, blocks: [base.blocks[1]!] } as Page;
    const r = mergePages(base, local, { ...base } as Page);
    expect((r.doc as Page).blocks.map((b) => b.id)).toEqual(['b']);
  });

  it('borrado en un lado y editado en el otro: conflicto', () => {
    const local = { ...base, updatedAt: at('2'), blocks: [base.blocks[1]!] } as Page;
    const server = {
      ...base,
      updatedAt: at('3'),
      blocks: [{ id: 'a', type: 'p', html: 'cambio' }, base.blocks[1]!],
    } as Page;
    const r = mergePages(base, local, server);
    expect(r.conflict).toBe(true);
    expect(r.doc.updatedAt).toBe(at('3'));
    expect(r.loser?.updatedAt).toBe(at('2'));
  });

  it('notas del cuaderno orgánico: mover en un lado y cambiar el título en el otro', () => {
    const note = {
      id: 'n',
      kind: 'md',
      title: 'A',
      color: 'rosa',
      x: 0.2,
      y: 0.2,
      g: 'n',
      createdAt: at('1'),
    };
    const ob = {
      ...base,
      kind: 'organic',
      center: {
        mode: 'text',
        html: '',
        strokes: [],
        h: 620,
        imgMode: 'postal',
        cap: '',
        bgScope: 'hoja',
        bgDim: 0.25,
      },
      style: { bg: 'pizarra', ink: '#ffb43f', font: 'mano' },
      notes: [note],
    } as unknown as AnyPage;
    const local = { ...ob, notes: [{ ...note, x: 0.8 }] } as AnyPage;
    const server = { ...ob, notes: [{ ...note, title: 'B' }] } as AnyPage;
    const r = mergePages(ob, local, server);
    expect(r.conflict).toBe(false);
    expect((r.doc as unknown as { notes: unknown[] }).notes).toEqual([
      { ...note, x: 0.8, title: 'B' },
    ]);
  });

  it('igualdad sin importar el orden de las claves (jsonb)', () => {
    expect(deepEqual({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 })).toBe(
      true,
    );
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(true);
    expect(deepEqual([1], { 0: 1 })).toBe(false);
  });
});
