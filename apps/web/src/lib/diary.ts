/** Diario: fechas, nombres en español y la grilla del calendario (semanas de lunes a domingo). */

const pad = (n: number) => String(n).padStart(2, '0');

/** Fecha local `AAAA-MM-DD` (no UTC: a las 23:30 sigue siendo "hoy"). */
export const dayKey = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Id de la hoja de un día: igual en todos los dispositivos (se combinan al sincronizar). */
export const dayId = (key: string) => `dia-${key}`;

export const isDayKey = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** `AAAA-MM-DD` → fecha local a mediodía (evita saltos por cambio de horario). */
export function parseDay(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 12);
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Martes 29 de diciembre de 2026". */
export function dayTitle(key: string): string {
  const s = new Intl.DateTimeFormat('es', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(parseDay(key));
  return capital(s.replace(',', ''));
}

/** "Diciembre de 2026". */
export function monthTitle(year: number, month: number): string {
  return capital(
    new Intl.DateTimeFormat('es', { month: 'long', year: 'numeric' }).format(
      new Date(year, month, 1, 12),
    ),
  );
}

export const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

export type DayCell = { key: string; day: number; inMonth: boolean };

/** Semanas (de lunes a domingo) que cubren el mes; `month` va de 0 a 11. */
export function monthGrid(year: number, month: number): DayCell[][] {
  const first = new Date(year, month, 1, 12);
  const offset = (first.getDay() + 6) % 7; // lunes = 0
  const start = new Date(year, month, 1 - offset, 12);
  const weeks: DayCell[][] = [];
  const cur = new Date(start);
  do {
    const week: DayCell[] = [];
    for (let i = 0; i < 7; i++) {
      week.push({ key: dayKey(cur), day: cur.getDate(), inMonth: cur.getMonth() === month });
      cur.setDate(cur.getDate() + 1);
    }
    weeks.push(week);
  } while (cur.getMonth() === month);
  return weeks;
}

/** Mes anterior (-1) o siguiente (+1). */
export function shiftMonth(year: number, month: number, d: number): [number, number] {
  const m = month + d;
  return [year + Math.floor(m / 12), ((m % 12) + 12) % 12];
}
