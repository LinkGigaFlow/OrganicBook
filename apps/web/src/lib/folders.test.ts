import type { AnyPage, Block, Page } from '@cuaderno/shared';
import { createNote } from '../features/organic/model';
import { CuadernoDB } from './db';
import { canMerge, canMove, childrenOf, descendantsOf, isContainer, PageRepo } from './pages';

const P = (id: string, html: string): Block => ({ id, type: 'p', html });

describe('carpetas: mover y fusionar', () => {
  let d: CuadernoDB;
  let repo: PageRepo;
  const all = () => d.pages.toArray();
  const get = async (id: string) => (await d.pages.get(id)) as Page;

  beforeEach(() => {
    d = new CuadernoDB(`f-${Math.random()}`);
    repo = new PageRepo(d);
  });
  afterEach(async () => {
    d.close();
    await d.delete();
  });

  it('mueve una nota a una carpeta y de vuelta, y lo deja en cola para sincronizar', async () => {
    const f = await repo.create(null, { title: 'Carpeta', folder: true });
    const a = await repo.create(null, { title: 'A' });
    await d.outbox.clear();
    expect(await repo.move(a.id, f.id)).toBe(true);
    expect((await get(a.id)).version).toBe(2);
    expect(childrenOf(await all(), f.id).map((p) => p.id)).toEqual([a.id]);
    expect(await d.outbox.count()).toBe(1);
    expect(await repo.move(a.id, f.id)).toBe(false); // ya está ahí
    expect(await repo.move(a.id, null)).toBe(true);
    expect((await get(a.id)).parentId).toBeNull();
  });

  it('no mueve una carpeta dentro de sí misma ni de lo que contiene', async () => {
    const f = await repo.create(null, { folder: true });
    const g = await repo.create(f.id, { folder: true });
    expect(canMove(await all(), f.id, f.id)).toBe(false);
    expect(await repo.move(f.id, g.id)).toBe(false);
    expect(await repo.merge(f.id, g.id)).toBeNull();
    expect(isContainer(await all())(g)).toBe(true);
    expect(canMerge(f, g)).toBe(false);
  });

  it('una nota nunca queda escondida: madre eliminada o ciclo entre dispositivos', async () => {
    const a = await repo.create(null, { id: 'a' });
    await repo.create('a', { id: 'b' });
    await repo.create('b', { id: 'c' });
    await d.pages.update('a', { parentId: 'b' }); // A dentro de B y B dentro de A
    let pages = await all();
    expect(childrenOf(pages, null).map((p) => p.id)).toEqual(['a']);
    expect(descendantsOf(pages, 'a').map((p) => p.id)).toEqual(['b', 'c']);
    await d.pages.put({ ...a, parentId: null, deletedAt: a.createdAt });
    pages = await all();
    expect(childrenOf(pages, null).map((p) => p.id)).toEqual(['b']);
  });

  it('fusionar junta el contenido sin perder subpáginas ni enlaces', async () => {
    const dst = await repo.create(null, { title: 'Destino', blocks: [P('1', 'uno'), P('2', '')] });
    const src = await repo.create(null, { title: 'A < B', blocks: [P('3', 'tres')] });
    const kid = await repo.create(src.id, { title: 'Hija' });
    const ref = await repo.create(null, { blocks: [{ id: 'l', type: 'link', pageId: src.id }] });
    const org = await repo.createOrganic(null);
    const note = createNote(org, 'md', { blocks: [{ id: 'm', type: 'link', pageId: src.id }] });
    await repo.update(org.id, { notes: [note] });

    const changed = await repo.merge(src.id, dst.id);
    const ids = [dst.id, src.id, kid.id, ref.id, org.id].sort();
    expect(Object.keys(changed!).sort()).toEqual(ids);
    const blocks = (await get(dst.id)).blocks;
    expect(blocks.map((b) => [b.type, 'html' in b ? b.html : ''])).toEqual([
      ['p', 'uno'],
      ['h2', 'A &lt; B'],
      ['p', 'tres'],
    ]);
    expect((await get(src.id)).deletedAt).toBeTruthy();
    expect((await get(kid.id)).parentId).toBe(dst.id);
    expect((await get(ref.id)).blocks[0]).toMatchObject({ pageId: dst.id });
    const o = (await d.pages.get(org.id)) as Extract<AnyPage, { kind: 'organic' }>;
    expect(o.notes[0]!.blocks![0]).toMatchObject({ pageId: dst.id });
  });

  it('un cuaderno orgánico se puede guardar en una carpeta pero no fusionar', async () => {
    const a = await repo.create(null);
    const o = await repo.createOrganic(null);
    expect(await repo.merge(o.id, a.id)).toBeNull();
    expect(await repo.move(o.id, a.id)).toBe(true);
  });
});
