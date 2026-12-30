import { journal, recoverJournal, settleJournal } from './journal';

beforeEach(() => localStorage.clear());

describe('bitácora al cerrar la pestaña', () => {
  it('aplica lo que no alcanzó a guardarse y luego la vacía', async () => {
    journal('p1', { title: 'Nuevo' });
    journal('p1', { blocks: [] });
    const applied: [string, unknown][] = [];
    const n = await recoverJournal(
      async () => true,
      async (id, patch) => void applied.push([id, patch]),
    );
    expect(n).toBe(1);
    expect(applied).toEqual([['p1', { title: 'Nuevo', blocks: [] }]]);
    expect(localStorage.getItem('cuaderno-journal')).toBeNull();
  });

  it('un guardado que empezó después de anotar deja el campo al día', async () => {
    journal('p1', { title: 'A', blocks: [] });
    settleJournal('p1', ['title'], Date.now() + 1);
    const seen: unknown[] = [];
    await recoverJournal(
      async () => true,
      async (_id, p) => void seen.push(p),
    );
    expect(seen).toEqual([{ blocks: [] }]);
  });

  it('un guardado anterior a lo anotado no lo borra', async () => {
    const before = Date.now() - 1000;
    journal('p1', { title: 'A' });
    settleJournal('p1', ['title'], before);
    const seen: unknown[] = [];
    await recoverJournal(
      async () => true,
      async (_id, p) => void seen.push(p),
    );
    expect(seen).toEqual([{ title: 'A' }]);
  });

  it('ignora páginas que ya no existen y datos dañados', async () => {
    journal('borrada', { title: 'x' });
    expect(
      await recoverJournal(
        async () => false,
        async () => {},
      ),
    ).toBe(0);
    localStorage.setItem('cuaderno-journal', '{no es json');
    expect(
      await recoverJournal(
        async () => true,
        async () => {},
      ),
    ).toBe(0);
  });
});
