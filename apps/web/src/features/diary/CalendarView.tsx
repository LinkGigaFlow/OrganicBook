import type { AnyPage, Page } from '@cuaderno/shared';
import { useEffect, useState } from 'react';
import { IconLeft, IconRight } from '../../components/ui/icons';
import { openDayPage } from '../../app/actions';
import { dayKey, dayTitle, monthGrid, monthTitle, shiftMonth, WEEKDAYS } from '../../lib/diary';
import { diaryDays } from '../../lib/pages';
import { strip } from '../../lib/text';

/** Primera línea con texto de la hoja (para la vista previa en el calendario). */
function preview(p: Page): string {
  for (const b of p.blocks) {
    if ('html' in b) {
      const t = strip(b.html).trim();
      if (t) return t;
    }
    if (b.type === 'img') return '🖼 Imagen';
    if (b.type === 'draw' && b.strokes.length) return '✏️ Dibujo';
    if (b.type === 'math' && b.tex.trim()) return '∑ Fórmula';
  }
  return '';
}

/** Diario: calendario del mes; al tocar un día se abre su hoja. */
export function CalendarView({ pages }: { pages: AnyPage[] }) {
  const [today, setToday] = useState(() => dayKey(new Date()));
  const [[year, month], setMonth] = useState<[number, number]>(() => {
    const d = new Date();
    return [d.getFullYear(), d.getMonth()];
  });
  // A medianoche "hoy" cambia aunque la app siga abierta.
  useEffect(() => {
    const t = setInterval(() => setToday(dayKey(new Date())), 60_000);
    return () => clearInterval(t);
  }, []);

  const days = diaryDays(pages);
  const weeks = monthGrid(year, month);
  const go = (d: number) => setMonth(shiftMonth(year, month, d));
  const inMonth = weeks.flat().filter((c) => c.inMonth && days.has(c.key)).length;

  return (
    <section className="cal" aria-label="Diario">
      <header className="cal-head">
        <h1>{monthTitle(year, month)}</h1>
        <span className="cal-count">
          {inMonth
            ? `${inMonth} ${inMonth === 1 ? 'día escrito' : 'días escritos'}`
            : 'Sin entradas'}
        </span>
        <div className="cal-nav">
          <button type="button" className="btn" aria-label="Mes anterior" onClick={() => go(-1)}>
            <IconLeft />
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const d = new Date();
              setMonth([d.getFullYear(), d.getMonth()]);
            }}
          >
            Hoy
          </button>
          <button type="button" className="btn" aria-label="Mes siguiente" onClick={() => go(1)}>
            <IconRight />
          </button>
        </div>
      </header>

      <div className="cal-grid" role="grid" aria-label={monthTitle(year, month)}>
        <div className="cal-row wd" role="row">
          {WEEKDAYS.map((w) => (
            <span key={w} role="columnheader">
              {w}
            </span>
          ))}
        </div>
        {weeks.map((week) => (
          <div className="cal-row" role="row" key={week[0]!.key}>
            {week.map((c) => {
              const page = days.get(c.key);
              const text = page ? preview(page) : '';
              return (
                <button
                  key={c.key}
                  type="button"
                  role="gridcell"
                  className={
                    'cal-day' +
                    (c.inMonth ? '' : ' out') +
                    (c.key === today ? ' today' : '') +
                    (page ? ' has' : '')
                  }
                  aria-label={`${dayTitle(c.key)}${page ? ', con entrada' : ''}`}
                  aria-current={c.key === today ? 'date' : undefined}
                  onClick={() => void openDayPage(c.key)}
                >
                  <span className="n">{c.day}</span>
                  {page ? (
                    <span className="pv">
                      <i aria-hidden="true" />
                      <span>{text}</span>
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <p className="hint cal-hint">
        Toca un día para abrir su hoja: texto, listas, imágenes, dibujos y voz.
      </p>
    </section>
  );
}
