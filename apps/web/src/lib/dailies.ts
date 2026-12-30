import type { DailiesPage } from '@cuaderno/shared';

/** Id de las tareas diarias (una por cuenta, igual en todos los dispositivos). */
export const DAILIES_ID = 'tareas-diarias';

export const isResetTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/**
 * Último momento de reinicio que ya pasó: hoy a la hora elegida, o ayer si todavía no llega.
 * `null` si no hay hora elegida.
 */
export function lastBoundary(now: Date, resetAt: string | null): Date | null {
  if (!resetAt || !isResetTime(resetAt)) return null;
  const [h, m] = resetAt.split(':').map(Number);
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
  if (b > now) b.setDate(b.getDate() - 1);
  return b;
}

/** Próximo reinicio (para mostrarlo). */
export function nextBoundary(now: Date, resetAt: string | null): Date | null {
  const b = lastBoundary(now, resetAt);
  if (!b) return null;
  b.setDate(b.getDate() + 1);
  return b;
}

/** ¿Toca reiniciar? (pasó la hora elegida desde el último reinicio). */
export function needsReset(p: DailiesPage, now: Date): boolean {
  const b = lastBoundary(now, p.resetAt);
  return !!b && Date.parse(p.lastReset) < b.getTime();
}

/** Cambios de un reinicio: desmarca todo o vacía la lista, según la preferencia. */
export function resetPatch(
  p: DailiesPage,
  now: Date,
  mode: DailiesPage['resetMode'] = p.resetMode,
): Pick<DailiesPage, 'tasks' | 'lastReset'> {
  return {
    tasks: mode === 'clear' ? [] : p.tasks.map((t) => (t.done ? { ...t, done: false } : t)),
    lastReset: now.toISOString(),
  };
}

/** "Mañana a las 05:00" / "Hoy a las 23:00". */
export function describeNext(now: Date, resetAt: string | null): string {
  const n = nextBoundary(now, resetAt);
  if (!n) return '';
  const today = now.toDateString() === n.toDateString();
  return `${today ? 'Hoy' : 'Mañana'} a las ${resetAt}`;
}
