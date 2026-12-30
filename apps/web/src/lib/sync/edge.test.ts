/**
 * Casos borde de la sincronización (cola, 409, errores del servidor) y de los montones del
 * cuaderno orgánico.
 */
import type { AnyPage, Note, Page } from '@cuaderno/shared';
import {
  arrangeInCircle,
  createNote,
  dropTarget,
  freeSpot,
  moveGroup,
  stackOnto,
  takeOut,
} from '../../features/organic/model';
import { CuadernoDB } from '../db';
import { FileRepo } from '../files';
import { newOrganicPage, PageRepo } from '../pages';
import { ApiError, AuthError, type SyncApi } from './api';
import { SyncEngine } from './engine';
import { FakeServer } from './fakeServer';
import { mergePages } from './merge';

function device(api: SyncApi) {
  const d = new CuadernoDB(`edge-${Math.random()}`);
  return { d, repo: new PageRepo(d), files: new FileRepo(d), engine: new SyncEngine(d, api) };
}

describe('sincronización: casos borde', () => {
  it('una página creada y borrada antes de sincronizar sube como eliminada (no reaparece)', async () => {
    const server = new FakeServer();
    const pc = device(server.client());
    const p = await pc.repo.create(null, { title: 'Efímera' });
    await pc.repo.remove(p.id);
    await pc.engine.sync();
    expect(server.pages.get(p.id)?.page.deletedAt).toBeTruthy();
    const cel = device(server.client());
    await cel.engine.sync();
    expect((await cel.d.pages.get(p.id))?.deletedAt).toBeTruthy();
  });

  it('un archivo de la cola que ya no existe localmente no bloquea la cola', async () => {
    const server = new FakeServer();
    const pc = device(server.client());
    await pc.d.outbox.put({ key: 'file:fantasma', kind: 'file', ref: 'fantasma', at: 1 });
    expect(await pc.engine.sync()).toMatchObject({ state: 'ok' });
    expect(await pc.d.outbox.count()).toBe(0);
  });

  it('un archivo rechazado (413/415) se quita de la cola y se avisa; el resto sigue', async () => {
    const server = new FakeServer();
    const api = server.client();
    const rejected: string[] = [];
    const d = new CuadernoDB(`edge-${Math.random()}`);
    const engine = new SyncEngine(
      d,
      {
        ...api,
        uploadFile: async () => {
          throw new ApiError('El archivo supera 15 MB', 413);
        },
      },
      { onRejectedFile: (id) => rejected.push(id) },
    );
    const fileId = await new FileRepo(d).put(new Blob(['x'], { type: 'image/png' }));
    const p = await new PageRepo(d).create(null, { title: 'Con foto' });
    expect(await engine.sync()).toMatchObject({ state: 'ok' });
    expect(rejected).toEqual([fileId]);
    expect(server.pages.has(p.id)).toBe(true);
  });

  it('un error 500 del servidor deja la cola intacta para reintentar', async () => {
    const server = new FakeServer();
    const api = server.client();
    const d = new CuadernoDB(`edge-${Math.random()}`);
    const engine = new SyncEngine(d, {
      ...api,
      putPage: async () => {
        throw new ApiError('Error 500', 500);
      },
    });
    await new PageRepo(d).create(null);
    expect(await engine.sync()).toMatchObject({ state: 'error' });
    expect(await d.outbox.count()).toBe(1);
  });

  it('sesión vencida: estado "auth" y la cola se conserva', async () => {
    const d = new CuadernoDB(`edge-${Math.random()}`);
    const engine = new SyncEngine(d, {
      ...new FakeServer().client(),
      putPage: async () => {
        throw new AuthError('La sesión venció. Vuelve a entrar.');
      },
    });
    await new PageRepo(d).create(null);
    expect(await engine.sync()).toEqual({
      state: 'auth',
      message: 'La sesión venció. Vuelve a entrar.',
    });
    expect(await d.outbox.count()).toBe(1);
  });

  it('409 que se repite (el otro dispositivo sigue editando) no queda en un bucle', async () => {
    const server = new FakeServer();
    const pc = device(server.client());
    const p = await pc.repo.create(null, { title: 'A' });
    await pc.engine.sync();
    let calls = 0;
    const api = server.client();
    const d = pc.d;
    const engine = new SyncEngine(d, {
      ...api,
      putPage: async (page, base) => {
        calls++;
        // Antes de cada subida, "otro dispositivo" cambia la página en el servidor.
        const cur = server.pages.get(page.id);
        if (page.id === p.id && cur)
          server.putPage({ ...cur.page, title: `otro ${calls}` }, cur.version);
        return api.putPage(page, base);
      },
    });
    await pc.repo.update(p.id, { title: 'mío' });
    const status = await engine.sync();
    expect(calls).toBeLessThanOrEqual(3);
    expect(status.state).toBe('ok');
    // Una sola copia en conflicto por ronda; la página queda pendiente para la próxima.
    const titles = (await d.pages.toArray()).map((x) => x.title);
    expect(titles.filter((t) => t.includes('copia en conflicto'))).toHaveLength(1);
    expect(await d.outbox.get(`page:${p.id}`)).toBeTruthy();
  });

  it('pull con una página del servidor que este dispositivo no conocía la agrega tal cual', async () => {
    const server = new FakeServer();
    const remote = { ...newOrganicPage(null, { title: 'Del otro' }) } as AnyPage;
    server.putPage(remote, 0);
    const cel = device(server.client());
    await cel.engine.sync();
    expect((await cel.d.pages.get(remote.id))?.title).toBe('Del otro');
    expect(await cel.d.outbox.count()).toBe(0);
  });
});

describe('combinar: casos borde', () => {
  const base = {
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
      { id: 'c', type: 'p', html: 'c' },
    ],
  } as Page;
  const ids = (p: AnyPage) => (p as Page).blocks.map((b) => b.id);

  it('los dos borran el mismo bloque: se borra sin conflicto', () => {
    const local = { ...base, blocks: base.blocks.filter((b) => b.id !== 'b') } as Page;
    const r = mergePages(base, local, { ...local });
    expect(r.conflict).toBe(false);
    expect(ids(r.doc)).toEqual(['a', 'c']);
  });

  it('los dos agregan bloques distintos: quedan ambos, cada uno en su lugar', () => {
    const local = {
      ...base,
      blocks: [
        ...base.blocks.slice(0, 1),
        { id: 'L', type: 'p', html: 'L' },
        ...base.blocks.slice(1),
      ],
    } as Page;
    const server = { ...base, blocks: [...base.blocks, { id: 'S', type: 'p', html: 'S' }] } as Page;
    const r = mergePages(base, local, server);
    expect(r.conflict).toBe(false);
    expect(ids(r.doc)).toEqual(['a', 'L', 'b', 'c', 'S']);
  });

  it('solo un lado reordena: se respeta el nuevo orden', () => {
    const local = { ...base, blocks: [base.blocks[2]!, base.blocks[0]!, base.blocks[1]!] } as Page;
    const server = {
      ...base,
      blocks: base.blocks.map((b) => (b.id === 'a' ? { ...b, html: 'A!' } : b)),
    } as Page;
    const r = mergePages(base, local, server);
    expect(ids(r.doc)).toEqual(['c', 'a', 'b']);
    expect((r.doc as Page).blocks[1]).toMatchObject({ html: 'A!' });
  });

  it('borrar la página en un lado y editarla en el otro: conflicto, gana la más reciente', () => {
    const local = {
      ...base,
      deletedAt: '2026-01-03T00:00:00.000Z',
      updatedAt: '2026-01-03T00:00:00.000Z',
    } as Page;
    const server = { ...base, title: 'Editada', updatedAt: '2026-01-02T00:00:00.000Z' } as Page;
    const r = mergePages(base, local, server);
    expect(r.conflict).toBe(true);
    expect(r.doc.deletedAt).toBeTruthy();
    expect(r.loser?.title).toBe('Editada');
  });

  it('sin versión base (nunca sincronizada aquí) y distinta: conflicto, nada se pierde', () => {
    const r = mergePages(
      undefined,
      { ...base, title: 'L', updatedAt: '2026-01-02T00:00:00.000Z' },
      { ...base, title: 'S' },
    );
    expect(r.conflict).toBe(true);
    expect([r.doc.title, r.loser?.title].sort()).toEqual(['L', 'S']);
  });

  it('la versión combinada siempre es mayor que las dos', () => {
    const r = mergePages(base, { ...base, version: 7 }, { ...base, version: 3, title: 'x' });
    expect(r.doc.version).toBe(8);
  });
});

describe('montones: casos borde', () => {
  const mk = (n: number): Note[] => {
    let notes: Note[] = [];
    const p = newOrganicPage(null);
    for (let i = 0; i < n; i++) notes = [...notes, createNote({ ...p, notes }, 'md')];
    return notes;
  };

  it('sacar del montón una nota suelta no cambia nada importante (sigue suelta)', () => {
    const [a] = mk(1);
    const out = takeOut([a!], a!.id);
    expect(out[0]!.g).toBe(a!.id);
  });

  it('reacomodar sin notas no falla', () => {
    expect(arrangeInCircle([])).toEqual([]);
  });

  it('apilar sobre un grupo que no existe no pierde notas', () => {
    const notes = mk(2);
    expect(stackOnto(notes, notes[0]!.g, 'no-existe')).toBe(notes);
  });

  it('las posiciones siempre quedan entre 0 y 1', () => {
    const notes = mk(1);
    const [n] = moveGroup(notes, notes[0]!.g, -3, 9);
    expect([n!.x, n!.y]).toEqual([0, 1]);
  });

  it('sin otras tarjetas no hay destino para apilar', () => {
    expect(dropTarget([10, 10], [], 100)).toBeNull();
  });

  it('con el anillo lleno, la nota nueva igual queda dentro del tablero', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ g: `g${i}`, x: 0.5, y: 0.5 }));
    const crowded = [...many, ...mk(24)];
    const [x, y] = freeSpot(crowded);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThanOrEqual(1);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(1);
  });
});
