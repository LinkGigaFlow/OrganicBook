import type { Note, OrganicPage } from '@cuaderno/shared';
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type { Center as CenterData } from '@cuaderno/shared';
import { IconBook, IconImage, IconPlay, IconPlus } from '../../components/ui/icons';
import { useFileUrl } from '../../lib/files';
import { texToHtml, useTexReady } from '../../lib/tex';
import { formatDuration } from '../voice/recorder';
import { CenterFrame } from './CenterFrame';
import { KIND_ICON, styleVars } from './look';
import {
  BOARD_STYLES,
  boardDims,
  canStack,
  cardCenter,
  centerEmpty,
  containRect,
  coverRect,
  dropTarget,
  firstMath,
  groupsOf,
  KIND_LABEL,
  linkPath,
  mdPreview,
  normalizeCenter,
  NOTE_COLORS,
  rotationOf,
} from './model';
import { StrokesThumb } from './StrokesThumb';

const WAVE = [6, 12, 18, 9, 15, 8, 20, 12, 7, 14, 10, 16];

/** Espera antes de arrastrar con el dedo (un deslizamiento rápido sigue desplazando la página). */
export const TOUCH_HOLD_MS = 240;
/** Movimiento mínimo (px) para empezar a arrastrar con mouse o lápiz. */
const MOUSE_SLOP = 6;
/** Movimiento (px) que cancela la espera táctil: el dedo está desplazando la página. */
const TOUCH_SLOP = 10;

type Props = {
  page: OrganicPage;
  /** Abre el lector en `index` (0 = centro, 1.. = notas). */
  onOpen: (index: number) => void;
  /** Abre un montón en modo cuaderno. */
  onOpenPile: (g: string) => void;
  onAdd: (anchor: DOMRect) => void;
  onDropImages: (files: File[]) => void;
  /** Suelta un montón o nota en una posición normalizada (0..1). */
  onMoveGroup: (g: string, x: number, y: number) => void;
  /** Suelta un montón o nota sobre otro: se apilan. */
  onStack: (moving: string, target: string) => void;
  /** Se soltó sobre algo con lo que no se puede juntar (una postal sobre otra nota). */
  onCannotStack: () => void;
};

type Drag = {
  g: string;
  pointer: number;
  touch: boolean;
  sx: number;
  sy: number;
  left: number;
  top: number;
  on: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  el: HTMLElement;
};
type DragView = { g: string; left: number; top: number; target: string | null; blocked?: boolean };

/** Tablero: centro fijo, montones y notas alrededor, y líneas curvas hasta el centro. */
export function Board({
  page,
  onOpen,
  onOpenPile,
  onAdd,
  onDropImages,
  onMoveGroup,
  onStack,
  onCannotStack,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(0);
  const c = normalizeCenter(page.center);
  const centerImg = useFileUrl(c.fileId).url;
  const fondo = !!c.fileId && c.imgMode === 'fondo';
  const [over, setOver] = useState(false);
  const [view, setView] = useState<DragView | null>(null);
  const viewRef = useRef<DragView | null>(null);
  const drag = useRef<Drag | null>(null);
  /** Tras soltar un arrastre, el clic que sigue no abre la nota. */
  const justDragged = useRef(false);
  const stopDrag = useRef<() => void>(() => {});

  const show = (v: DragView | null) => {
    viewRef.current = v;
    setView(v);
  };

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // Mientras se arrastra con el dedo, la página no se desplaza.
    const noScroll = (e: TouchEvent) => {
      if (drag.current?.on) e.preventDefault();
    };
    el.addEventListener('touchmove', noScroll, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('touchmove', noScroll);
      stopDrag.current();
    };
  }, []);

  const D = boardDims(W || 800);
  const style = BOARD_STYLES[page.style.bg] ?? BOARD_STYLES.pizarra;

  // Fondo del tablero: el estilo elegido, salvo que la imagen del centro vaya de fondo.
  const boardStyle: CSSProperties = { ...styleVars(page), height: D.H };
  if (!fondo && style.img) {
    boardStyle.backgroundImage = style.img;
    boardStyle.backgroundSize = style.size ?? 'auto';
  }

  const groups = groupsOf(page.notes);
  // Centro (px) de cada grupo; el que se arrastra sigue al puntero.
  const centers = groups.map(({ g, notes }) =>
    view?.g === g
      ? ([view.left + D.nw / 2, view.top + D.nh / 2] as [number, number])
      : cardCenter(notes[0]!.x, notes[0]!.y, D),
  );

  /* ---------- arrastre libre ---------- */
  const startDrag = (d: Drag) => {
    d.on = true;
    try {
      d.el.setPointerCapture(d.pointer);
    } catch {
      /* el puntero ya no existe */
    }
    if (d.touch) navigator.vibrate?.(12);
    show({ g: d.g, left: d.left, top: d.top, target: null });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLElement>, g: string, i: number) => {
    if (e.button !== 0 || drag.current) return;
    const [x, y] = centers[i]!;
    const d: Drag = {
      g,
      pointer: e.pointerId,
      touch: e.pointerType === 'touch',
      sx: e.clientX,
      sy: e.clientY,
      left: x - D.nw / 2,
      top: y - D.nh / 2,
      on: false,
      timer: null,
      el: e.currentTarget,
    };
    drag.current = d;
    // Con el dedo: mantener presionado; con mouse o lápiz: arrastrar directo.
    if (d.touch) d.timer = setTimeout(() => drag.current === d && startDrag(d), TOUCH_HOLD_MS);

    const others = groups
      .map((gr, k) => ({ g: gr.g, center: centers[k]! }))
      .filter((o) => o.g !== g);

    const cleanup = () => {
      if (d.timer) clearTimeout(d.timer);
      if (drag.current === d) drag.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancelled);
    };
    const cancel = () => {
      cleanup();
      if (viewRef.current) show(null);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== d.pointer) return;
      const dx = ev.clientX - d.sx;
      const dy = ev.clientY - d.sy;
      if (!d.on) {
        if (d.touch) {
          // El dedo se movió antes de la espera: está desplazando la página.
          if (Math.hypot(dx, dy) > TOUCH_SLOP) cancel();
          return;
        }
        if (Math.hypot(dx, dy) < MOUSE_SLOP) return;
        startDrag(d);
      }
      ev.preventDefault();
      const left = Math.min(Math.max(d.left + dx, 4), D.W - D.nw - 4);
      const top = Math.min(Math.max(d.top + dy, 4), D.H - D.nh - 4);
      const at: [number, number] = [left + D.nw / 2, top + D.nh / 2];
      // Primero lo que se puede juntar: una postal puede estar encima de otra nota.
      const fits = others.filter((o) => canStack(page.notes, d.g, o.g));
      const target = dropTarget(at, fits, D.nw);
      show({ g: d.g, left, top, target, blocked: !target && !!dropTarget(at, others, D.nw) });
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== d.pointer) return;
      const was = d.on;
      cleanup();
      const v = viewRef.current;
      if (!was || !v) return;
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false), 0);
      if (v.target) onStack(d.g, v.target);
      else {
        onMoveGroup(d.g, (v.left + D.nw / 2) / D.W, (v.top + D.nh / 2) / D.H);
        if (v.blocked) onCannotStack();
      }
      show(null);
    };
    const cancelled = (ev: PointerEvent) => {
      if (ev.pointerId === d.pointer) cancel();
    };
    stopDrag.current = cleanup;
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancelled);
  };

  return (
    <div
      ref={box}
      className={'board' + (over ? ' over' : '') + (view ? ' dragging' : '')}
      style={boardStyle}
      data-testid="board"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
        if (!files.length) return;
        e.preventDefault();
        onDropImages(files);
      }}
    >
      {fondo && W ? (
        // La foto cubre el tablero; el dibujo y el texto van anclados a ella (se escalan juntos).
        <div className="obgframe" style={coverRect(c.h / 1000, D.W, D.H)} aria-hidden="true">
          <CenterFrame center={c} ink={page.style.ink} imgUrl={centerImg} dim={c.bgDim} />
        </div>
      ) : null}

      {W ? (
        <svg className="links" viewBox={`0 0 ${D.W} ${D.H}`} aria-hidden="true">
          {centers.map((p, i) => {
            const l = linkPath(p, D, i % 2 ? 0.16 : -0.16);
            return l ? (
              <g key={groups[i]!.g}>
                <path d={l.d} />
                <circle cx={l.end[0].toFixed(1)} cy={l.end[1].toFixed(1)} r="4.5" />
              </g>
            ) : null;
          })}
        </svg>
      ) : null}

      <Center c={c} ink={page.style.ink} D={D} centerImg={centerImg} onOpen={() => onOpen(0)} />

      {groups.map(({ g, notes }, i) => {
        const [x, y] = centers[i]!;
        const top = notes[0]!;
        const index = page.notes.indexOf(top);
        const pile = notes.length > 1;
        const postals = pile && top.kind === 'img';
        const open = () => (pile ? onOpenPile(g) : onOpen(index + 1));
        const title = top.title || KIND_LABEL[top.kind];
        return (
          <div
            key={g}
            className={
              'og' +
              (pile ? ' pile' : '') +
              (view?.g === g ? ' dragging' : '') +
              (view?.target === g ? ' drop' : '')
            }
            role="button"
            tabIndex={0}
            aria-label={
              pile
                ? `Montón de ${notes.length} ${postals ? 'postales' : 'notas'}: ${title}`
                : `${title}, nota ${index + 1}`
            }
            data-g={g}
            style={{ left: x - D.nw / 2, top: y - D.nh / 2, width: D.nw, height: D.nh }}
            onPointerDown={(e) => onPointerDown(e, g, i)}
            onContextMenu={(e) => e.preventDefault()}
            onClick={() => {
              if (!justDragged.current) open();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                open();
              }
            }}
          >
            {pile
              ? notes.slice(1, 3).map((n, k) => (
                  <span
                    key={n.id}
                    className={'layer' + (postals ? ' postal' : '')}
                    aria-hidden="true"
                    style={
                      {
                        '--nc': NOTE_COLORS[n.color] ?? NOTE_COLORS.amarillo,
                        '--lr': k ? '-6deg' : '5deg',
                        '--lx': k ? '-7px' : '7px',
                        '--ly': k ? '5px' : '3px',
                      } as CSSProperties
                    }
                  >
                    {postals ? <LayerPhoto fileId={n.fileId} /> : null}
                  </span>
                ))
              : null}
            <NoteFace note={top} number={pile ? null : index + 1} ink={page.style.ink} />
            {pile ? (
              <span className="pcount" aria-hidden="true">
                {postals ? <IconImage /> : <IconBook />}
                {notes.length}
              </span>
            ) : null}
          </div>
        );
      })}

      <button
        type="button"
        className="onew"
        aria-label="Añadir nota"
        onClick={(e) => onAdd(e.currentTarget.getBoundingClientRect())}
      >
        <IconPlus />
      </button>
    </div>
  );
}

function Center({
  c,
  ink,
  D,
  centerImg,
  onOpen,
}: {
  c: CenterData;
  ink: string;
  D: ReturnType<typeof boardDims>;
  centerImg: string | null;
  onOpen: () => void;
}) {
  const fondo = !!c.fileId && c.imgMode === 'fondo';
  const ratio = c.h / 1000;
  let inner: ReactNode;
  let box = { w: D.cw, h: D.ch };
  let kind = 'sheet';

  if (fondo) {
    // La imagen está de fondo: el centro es solo un botón para abrirlo.
    kind = 'knob';
    box = { w: 34, h: 34 };
    inner = <span className="knob-dot" />;
  } else if (c.fileId) {
    // Postal: la foto con su borde blanco; el dibujo y el texto encima, en su lugar.
    kind = 'postal';
    const pad = 10;
    const r = containRect(ratio, D.cw - 2 * pad, D.ch * 1.35 - 2 * pad - 14);
    box = { w: r.width + 2 * pad, h: r.height + 2 * pad + 14 };
    inner = (
      <figure className="postcard">
        <CenterFrame center={c} ink={ink} imgUrl={centerImg} style={{ width: r.width }} />
      </figure>
    );
  } else if (centerEmpty(c)) {
    inner = (
      <div className="ctext">
        <span className="ph">Toca para escribir, dibujar o poner una imagen</span>
      </div>
    );
  } else {
    const r = containRect(ratio, D.cw, D.ch);
    inner = <CenterFrame center={c} ink={ink} imgUrl={null} style={{ width: r.width }} />;
  }

  const style: CSSProperties = {
    left: D.W / 2 - box.w / 2,
    top: D.H / 2 - box.h / 2,
    width: box.w,
    height: box.h,
  };
  return (
    <div
      className={`ocenter c-${kind}`}
      role="button"
      tabIndex={0}
      aria-label="Tema central"
      style={style}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      {inner}
    </div>
  );
}

/** Foto de una postal que asoma detrás de su montón. */
function LayerPhoto({ fileId }: { fileId: string | undefined }) {
  const { url } = useFileUrl(fileId);
  return url ? <img src={url} alt="" draggable={false} /> : null;
}

/** Cara de una tarjeta: encabezado y vista previa según el tipo. */
function NoteFace({ note: n, number, ink }: { note: Note; number: number | null; ink: string }) {
  const ready = useTexReady();
  const img = useFileUrl(n.kind === 'img' ? n.fileId : undefined).url;
  const title = n.title || KIND_LABEL[n.kind];
  let preview: ReactNode;

  if (n.kind === 'md') {
    const text = mdPreview(n.blocks);
    const math = firstMath(n.blocks);
    preview = (
      <>
        {math ? (
          <div
            className="pmath"
            data-ready={ready}
            dangerouslySetInnerHTML={{ __html: texToHtml(math.tex, true) }}
          />
        ) : null}
        {text || !math ? <p className="ptext">{text || <i>Vacía</i>}</p> : null}
      </>
    );
  } else if (n.kind === 'voice') {
    preview = (
      <>
        <div className="pvoice">
          <IconPlay />
          <i aria-hidden="true">
            {WAVE.map((h, k) => (
              <b key={k} style={{ height: h }} />
            ))}
          </i>
          <span>{n.audioFileId ? formatDuration(n.dur ?? 0) : 'Sin audio'}</span>
        </div>
        {n.text ? <p className="ptext">{n.text.slice(0, 200)}</p> : null}
      </>
    );
  } else if (n.kind === 'draw') {
    preview = (
      <div className="thumb">
        <StrokesThumb strokes={n.strokes ?? []} ink={ink} />
      </div>
    );
  } else {
    // Imagen: como una postal (foto con borde blanco y el título escrito abajo).
    return (
      <div
        className="onote k-img"
        data-note={n.id}
        style={{ '--r': `${rotationOf(n.id)}deg` } as CSSProperties}
      >
        <div className="thumb">{img ? <img src={img} alt="" draggable={false} /> : null}</div>
        <div className="pcap">
          <b>{n.title || (n.cap ? n.cap.replace(/<[^>]*>/g, '') : '') || 'Postal'}</b>
          {number ? <span className="onum">{number}</span> : null}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`onote k-${n.kind}`}
      data-note={n.id}
      style={
        {
          '--nc': NOTE_COLORS[n.color] ?? NOTE_COLORS.amarillo,
          '--r': `${rotationOf(n.id)}deg`,
        } as CSSProperties
      }
    >
      <div className="ohead">
        {KIND_ICON[n.kind]}
        <b>{title}</b>
        {number ? <span className="onum">{number}</span> : null}
      </div>
      {preview}
    </div>
  );
}
