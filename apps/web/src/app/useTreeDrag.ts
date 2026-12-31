import { useEffect, useRef, useState } from 'react';

/** Espera (ms) antes de arrastrar con el dedo: un deslizamiento rápido desplaza la lista. */
const TOUCH_HOLD_MS = 300;
const MOUSE_SLOP = 6;
const TOUCH_SLOP = 10;
/** Distancia (px) al borde de la barra lateral en que la lista se desplaza sola. */
const EDGE = 44;

/** Destino de la fila arrastrada: otra fila, el nivel principal o ninguno. */
export type DropSpot = { id: string } | 'root' | null;
export type TreeDrag = { id: string; x: number; y: number; over: DropSpot };

type Session = {
  id: string;
  pointer: number;
  touch: boolean;
  sx: number;
  sy: number;
  on: boolean;
  timer: ReturnType<typeof setTimeout> | null;
};

/**
 * Arrastre de filas del árbol con mouse, lápiz o dedo (mantener presionado). `canDrop` decide
 * qué destinos valen y `onDrop` recibe el destino al soltar.
 */
export function useTreeDrag(
  canDrop: (id: string, spot: Exclude<DropSpot, null>) => boolean,
  onDrop: (id: string, spot: Exclude<DropSpot, null>) => void,
) {
  const [drag, setDrag] = useState<TreeDrag | null>(null);
  const session = useRef<Session | null>(null);
  const stop = useRef<() => void>(() => {});
  /** Tras soltar, el clic que sigue no abre la página. */
  const justDragged = useRef(false);

  useEffect(() => {
    // Mientras se arrastra con el dedo, la barra lateral no se desplaza por su cuenta.
    const noScroll = (e: TouchEvent) => {
      if (session.current?.on) e.preventDefault();
    };
    document.addEventListener('touchmove', noScroll, { passive: false });
    return () => {
      document.removeEventListener('touchmove', noScroll);
      stop.current();
    };
  }, []);

  const start = (e: React.PointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0 || session.current) return;
    const el = e.currentTarget;
    const s: Session = {
      id,
      pointer: e.pointerId,
      touch: e.pointerType === 'touch',
      sx: e.clientX,
      sy: e.clientY,
      on: false,
      timer: null,
    };
    session.current = s;
    let last: TreeDrag | null = null;

    const spotAt = (x: number, y: number): DropSpot => {
      const hit = document.elementFromPoint(x, y);
      const row = hit?.closest<HTMLElement>('#tree [data-page-id]')?.dataset.pageId;
      const spot: DropSpot = row ? { id: row } : hit?.closest('#tree .toroot') ? 'root' : null;
      return spot && canDrop(id, spot) ? spot : null;
    };
    const show = (x: number, y: number) => {
      last = { id, x, y, over: spotAt(x, y) };
      setDrag(last);
    };
    const begin = (x: number, y: number) => {
      s.on = true;
      try {
        el.setPointerCapture(s.pointer);
      } catch {
        /* el puntero ya no existe */
      }
      if (s.touch) navigator.vibrate?.(12);
      show(x, y);
    };
    const end = () => {
      if (s.timer) clearTimeout(s.timer);
      session.current = null;
      stop.current = () => {};
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', esc, true);
      setDrag(null);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== s.pointer) return;
      const dist = Math.hypot(ev.clientX - s.sx, ev.clientY - s.sy);
      if (!s.on) {
        if (s.touch) {
          if (dist > TOUCH_SLOP) end();
          return;
        }
        if (dist < MOUSE_SLOP) return;
        begin(ev.clientX, ev.clientY);
      }
      ev.preventDefault();
      const side = document.getElementById('side');
      if (side) {
        const b = side.getBoundingClientRect();
        if (ev.clientY < b.top + EDGE) side.scrollTop -= 12;
        else if (ev.clientY > b.bottom - EDGE) side.scrollTop += 12;
      }
      show(ev.clientX, ev.clientY);
    };
    const suppressClick = () => {
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false), 0);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== s.pointer) return;
      const was = s.on;
      const spot = last?.over ?? null;
      end();
      if (!was) return;
      suppressClick();
      if (spot) onDrop(id, spot);
    };
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId === s.pointer) end();
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !s.on) return;
      ev.stopPropagation();
      end();
      // El botón sigue presionado: al soltarlo no debe abrir la página.
      justDragged.current = true;
      window.addEventListener('pointerup', suppressClick, { once: true });
    };
    if (s.touch) {
      s.timer = setTimeout(() => session.current === s && begin(s.sx, s.sy), TOUCH_HOLD_MS);
    }
    stop.current = end;
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', esc, true);
  };

  return { drag, start, wasDragged: () => justDragged.current };
}
