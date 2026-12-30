import type { AnyPage, Center, DailiesPage } from '@cuaderno/shared';
import { describe, expect, it } from 'vitest';
import {
  centerEmpty,
  containRect,
  coverRect,
  defaultCenter,
  frameHeightFor,
  normalizeCenter,
  resizeFrame,
} from '../features/organic/model';
import { describeNext, lastBoundary, needsReset, resetPatch } from './dailies';
import { dayId, dayKey, dayTitle, isDayKey, monthGrid, monthTitle, shiftMonth } from './diary';
import { mergePages } from './sync/merge';

describe('Diario: calendario', () => {
  it('claves y títulos de día en hora local', () => {
    expect(dayKey(new Date(2026, 11, 29, 23, 59))).toBe('2026-12-29');
    expect(dayId('2026-12-29')).toBe('dia-2026-12-29');
    expect(isDayKey('2026-1-5')).toBe(false);
    expect(dayTitle('2026-12-29')).toBe('Martes 29 de diciembre de 2026');
    expect(monthTitle(2026, 11)).toBe('Diciembre de 2026');
  });

  it('la grilla empieza en lunes y trae semanas completas', () => {
    const g = monthGrid(2026, 11);
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(g[0]![0]).toMatchObject({ key: '2026-11-30', inMonth: false });
    expect(g[0]![1]).toMatchObject({ key: '2026-12-01', day: 1, inMonth: true });
    expect(g.flat().filter((c) => c.inMonth)).toHaveLength(31);
    // Febrero de 2027 empieza en lunes: sin días del mes anterior.
    expect(monthGrid(2027, 1)[0]![0]).toMatchObject({ key: '2027-02-01', inMonth: true });
  });

  it('cambiar de mes cruza los años', () => {
    expect(shiftMonth(2026, 11, 1)).toEqual([2027, 0]);
    expect(shiftMonth(2027, 0, -1)).toEqual([2026, 11]);
  });
});

const dailies = (over: Partial<DailiesPage> = {}): DailiesPage =>
  ({
    id: 'tareas-diarias',
    kind: 'dailies',
    title: 'Tareas diarias',
    icon: '✅',
    parentId: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    version: 1,
    tasks: [
      { id: 'a', text: 'Estudiar', done: true },
      { id: 'b', text: 'Lavar la loza', done: false },
    ],
    resetAt: '05:00',
    resetMode: 'uncheck',
    lastReset: new Date(2026, 11, 29, 6, 0).toISOString(),
    ...over,
  }) as DailiesPage;

describe('Tareas diarias: reinicio', () => {
  it('sin hora elegida nunca se reinicia', () => {
    expect(lastBoundary(new Date(), null)).toBeNull();
    expect(needsReset(dailies({ resetAt: null }), new Date(2027, 0, 5))).toBe(false);
  });

  it('se reinicia una sola vez al pasar la hora', () => {
    const p = dailies();
    expect(needsReset(p, new Date(2026, 11, 29, 23, 0))).toBe(false);
    expect(needsReset(p, new Date(2026, 11, 30, 4, 59))).toBe(false);
    const now = new Date(2026, 11, 30, 5, 0);
    expect(needsReset(p, now)).toBe(true);
    const after = { ...p, ...resetPatch(p, now) };
    expect(needsReset(after, new Date(2026, 11, 30, 12, 0))).toBe(false);
    // Varios días sin abrir la app: un solo reinicio.
    expect(needsReset(p, new Date(2027, 0, 9, 8, 0))).toBe(true);
  });

  it('desmarcar mantiene las tareas; borrar vacía la lista', () => {
    const now = new Date(2026, 11, 30, 5, 0);
    expect(resetPatch(dailies(), now).tasks.map((t) => t.done)).toEqual([false, false]);
    expect(resetPatch(dailies({ resetMode: 'clear' }), now).tasks).toEqual([]);
  });

  it('describe el próximo reinicio', () => {
    expect(describeNext(new Date(2026, 11, 29, 3, 0), '05:00')).toBe('Hoy a las 05:00');
    expect(describeNext(new Date(2026, 11, 29, 6, 0), '05:00')).toBe('Mañana a las 05:00');
  });

  it('sincronizar: las tareas se combinan por id, sin copia en conflicto', () => {
    const base = dailies();
    const local = dailies({
      updatedAt: '2026-12-29T10:00:00.000Z',
      tasks: [...base.tasks, { id: 'c', text: 'Lavar la ropa', done: false }],
    });
    const server = dailies({
      updatedAt: '2026-12-29T11:00:00.000Z',
      version: 2,
      tasks: [base.tasks[0]!, { ...base.tasks[1]!, done: true }],
    });
    const r = mergePages(base as AnyPage, local as AnyPage, server as AnyPage);
    expect(r.conflict).toBe(false);
    const doc = r.doc as DailiesPage;
    expect(doc.tasks.map((t) => [t.id, t.done])).toEqual([
      ['a', true],
      ['b', true],
      ['c', false],
    ]);
  });
});

describe('Centro unificado', () => {
  it('convierte los centros antiguos sin perder nada', () => {
    const img = normalizeCenter({
      mode: 'image',
      fileId: 'f',
      cap: 'Chiloé',
      html: '',
      strokes: [],
    } as unknown as Center);
    expect(img).toMatchObject({ fileId: 'f', html: 'Chiloé', ty: 0.86, imgMode: 'postal' });
    const draw = normalizeCenter({
      mode: 'draw',
      html: 'x',
      strokes: [{ t: 'pen', c: '#000', w: 3, pts: [[1, 2, 0.5]] }],
      bgFileId: 'g',
      bgScope: 'tablero',
    } as unknown as Center);
    expect(draw).toMatchObject({ html: '', fileId: 'g', imgMode: 'fondo' });
    expect(draw.strokes).toHaveLength(1);
    expect(draw.mode).toBeUndefined();
    expect(normalizeCenter(draw)).toBe(draw);
  });

  it('el centro vacío se reconoce', () => {
    expect(centerEmpty(defaultCenter())).toBe(true);
    expect(centerEmpty({ ...defaultCenter(), html: '<p>&nbsp;</p>' })).toBe(true);
    expect(centerEmpty({ ...defaultCenter(), html: 'Hola' })).toBe(false);
  });

  it('los trazos siguen a la foto al cambiar la proporción', () => {
    const c: Center = {
      ...defaultCenter(),
      h: 700,
      strokes: [{ t: 'pen', c: '#000', w: 3, pts: [[500, 350, 1]] }],
    } as Center;
    const r = resizeFrame(c, frameHeightFor(1200, 800));
    expect(r.h).toBe(667);
    expect(r.strokes[0]!.pts[0]![1]).toBeCloseTo(333.5, 0);
    expect(frameHeightFor(100, 10000)).toBe(1800);
  });

  it('postal cabe entera; de fondo cubre todo el tablero', () => {
    expect(containRect(0.5, 400, 400)).toEqual({ left: 0, top: 100, width: 400, height: 200 });
    const cov = coverRect(0.5, 400, 400);
    expect(cov.width).toBe(800);
    expect(cov.left).toBe(-200);
  });
});
