import type { Block, Center, Note, OrganicPage } from '@cuaderno/shared';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DrawCanvas } from '../../components/draw/DrawCanvas';
import { Seg } from '../../components/ui/Seg';
import { IconImage, IconMic, IconMove, IconUpload } from '../../components/ui/icons';
import { toast } from '../../components/ui/toast-store';
import { files, imageSize, useFileUrl } from '../../lib/files';
import { sanitizeInline } from '../../lib/html';
import { BlockEditor, type BlockEditorHandle } from '../pages/editor/BlockEditor';
import { formatDuration, MAX_AUDIO_BYTES, saveRecording, useRecorder } from '../voice/recorder';
import { type Dictation, startDictation, speechSupported } from '../voice/speech';
import { useAppStore } from '../../app/store';
import { apiFor, getEngine } from '../../lib/sync/runtime';
import { useSyncStore } from '../../lib/sync/store';
import { CenterFrame } from './CenterFrame';
import { textStyle } from './look';
import { CENTER_H, frameHeightFor, normalizeCenter, resizeFrame } from './model';

/** Pide una imagen al usuario, la reduce y la guarda; entrega su `fileId`. */
export type PickImage = (done: (fileId: string) => void) => void;

/* ------------------------------------------------------------------ */
/* Texto editable simple (centro, pies de imagen)                       */
/* ------------------------------------------------------------------ */

function Editable({
  html,
  onChange,
  className,
  placeholder,
  label,
  style,
}: {
  html: string;
  onChange: (html: string) => void;
  className: string;
  placeholder: string;
  label: string;
  style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Solo se escribe desde el modelo al montar o si cambia desde fuera (no mueve el cursor).
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el && el.innerHTML !== html) el.innerHTML = html;
  }, [html]);
  return (
    <div
      ref={ref}
      className={className}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={label}
      aria-multiline="true"
      data-ph={placeholder}
      style={style}
      onInput={(e) => {
        const el = e.currentTarget;
        if (el.innerHTML === '<br>') el.innerHTML = '';
        onChange(sanitizeInline(el.innerHTML));
      }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Centro                                                              */
/* ------------------------------------------------------------------ */

type CenterTab = 'image' | 'draw' | 'text';

/**
 * Editor del centro: un solo panel con tres partes que se combinan. Imagen (postal o fondo de
 * todo el tablero), lápiz encima de la imagen y un recuadro de texto sin fondo que se puede
 * mover. Todo usa el mismo marco, así que queda en el mismo lugar al cambiar cómo se muestra.
 */
export function CenterEditor({
  page,
  onChange,
  pickImage,
}: {
  page: OrganicPage;
  onChange: (patch: Partial<Center>) => void;
  pickImage: PickImage;
}) {
  const c = normalizeCenter(page.center);
  const img = useFileUrl(c.fileId).url;
  const [tab, setTab] = useState<CenterTab>(() =>
    c.fileId ? 'image' : c.strokes.length && !c.html ? 'draw' : 'text',
  );
  // Si el centro venía en el formato anterior, se guarda ya convertido.
  const legacy = c !== page.center;
  useEffect(() => {
    if (legacy)
      onChange({ ...c, mode: undefined, cap: undefined, bgFileId: undefined, bgScope: undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legacy]);

  const choose = () =>
    pickImage((fileId) => {
      void imageSize(fileId).then((size) => {
        const h = size ? frameHeightFor(size.w, size.h) : c.h;
        onChange({ fileId, ...resizeFrame(c, h) });
      });
    });

  return (
    <div className="center-ed">
      <Seg
        className="rmode"
        label="Qué editar del centro"
        value={tab}
        options={[
          ['image', 'Imagen'],
          ['draw', 'Lápiz'],
          ['text', 'Texto'],
        ]}
        onChange={setTab}
      />

      {tab === 'image' ? (
        <>
          <CenterFrame center={c} ink={page.style.ink} imgUrl={img} className="cprev" />
          <div className="bgpanel">
            <div className="rrow">
              <button type="button" className="btn" onClick={choose}>
                <IconImage />
                {c.fileId ? 'Cambiar imagen' : 'Elegir imagen'}
              </button>
              {c.fileId ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => onChange({ fileId: undefined, ...resizeFrame(c, CENTER_H) })}
                >
                  Quitar imagen
                </button>
              ) : null}
            </div>
            {c.fileId ? (
              <div className="rrow">
                <Seg
                  label="Cómo se muestra la imagen"
                  value={c.imgMode}
                  options={[
                    ['postal', 'Postal en el centro'],
                    ['fondo', 'Todo el tablero'],
                  ]}
                  onChange={(imgMode) => onChange({ imgMode })}
                />
                {c.imgMode === 'fondo' ? (
                  <label>
                    Oscurecer
                    <input
                      type="range"
                      min={0}
                      max={75}
                      value={Math.round(c.bgDim * 100)}
                      aria-label="Oscurecer imagen"
                      onChange={(e) => onChange({ bgDim: Number(e.target.value) / 100 })}
                    />
                  </label>
                ) : null}
              </div>
            ) : (
              <p className="hint">
                La imagen es opcional. Encima puedes dibujar con el lápiz y escribir un texto.
              </p>
            )}
          </div>
        </>
      ) : tab === 'draw' ? (
        <div className="odraw">
          <DrawCanvas
            strokes={c.strokes}
            h={c.h}
            background={img ? `url("${img}")` : undefined}
            fixedHeight={!!c.fileId}
            onStrokes={(strokes) => onChange({ strokes })}
            onHeight={(h) => onChange({ h })}
          />
        </div>
      ) : (
        <CenterTextEditor c={c} ink={page.style.ink} img={img} onChange={onChange} />
      )}
    </div>
  );
}

/** Texto del centro: se escribe en su lugar sobre el marco y se mueve arrastrando el asa. */
function CenterTextEditor({
  c,
  ink,
  img,
  onChange,
}: {
  c: Center;
  ink: string;
  img: string | null;
  onChange: (patch: Partial<Center>) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ tx: number; ty: number } | null>(null);
  const shown = { ...c, ...(pos ?? {}) };

  const startMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const el = frame.current?.querySelector('.cframe');
    if (!el) return;
    e.preventDefault();
    const btn = e.currentTarget;
    btn.setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect();
    const at = (ev: PointerEvent | React.PointerEvent) => ({
      tx: Math.min(Math.max((ev.clientX - r.left) / r.width, 0.06), 0.94),
      ty: Math.min(Math.max((ev.clientY - r.top) / r.height, 0.06), 0.94),
    });
    let last = at(e);
    setPos(last);
    const move = (ev: PointerEvent) => {
      last = at(ev);
      setPos(last);
    };
    const up = () => {
      btn.removeEventListener('pointermove', move);
      btn.removeEventListener('pointerup', up);
      btn.removeEventListener('pointercancel', up);
      setPos(null);
      onChange(last);
    };
    btn.addEventListener('pointermove', move);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
  };

  const nudge = (dx: number, dy: number) =>
    onChange({
      tx: Math.min(Math.max((c.tx ?? 0.5) + dx, 0.06), 0.94),
      ty: Math.min(Math.max((c.ty ?? 0.5) + dy, 0.06), 0.94),
    });

  return (
    <>
      <div ref={frame}>
        <CenterFrame
          center={shown}
          ink={ink}
          imgUrl={img}
          className="cprev editing"
          text={
            <div className="ctxt-ed" style={textStyle(shown)}>
              <button
                type="button"
                className="tmove"
                aria-label="Mover el texto (flechas para ajustar)"
                title="Arrastra para mover el texto"
                onPointerDown={startMove}
                onKeyDown={(e) => {
                  const step = 0.02;
                  const d: Record<string, [number, number]> = {
                    ArrowLeft: [-step, 0],
                    ArrowRight: [step, 0],
                    ArrowUp: [0, -step],
                    ArrowDown: [0, step],
                  };
                  const v = d[e.key];
                  if (!v) return;
                  e.preventDefault();
                  nudge(v[0], v[1]);
                }}
              >
                <IconMove />
              </button>
              <Editable
                className="ctxt"
                html={c.html}
                label="Texto del centro"
                placeholder="Escribe aquí"
                onChange={(html) => onChange({ html })}
              />
            </div>
          }
        />
      </div>
      <div className="bgpanel">
        <div className="rrow">
          <Seg
            label="Tamaño del texto"
            value={c.ts ?? 'm'}
            options={[
              ['s', 'Pequeño'],
              ['m', 'Mediano'],
              ['l', 'Grande'],
            ]}
            onChange={(ts) => onChange({ ts })}
          />
          <button type="button" className="btn" onClick={() => onChange({ tx: 0.5, ty: 0.5 })}>
            Centrar
          </button>
        </div>
        <p className="hint">
          El texto no tiene fondo: muévelo con el asa para que no tape lo importante de la imagen.
        </p>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Imagen                                                              */
/* ------------------------------------------------------------------ */

export function ImageEditor({
  fileId,
  cap,
  capPlaceholder,
  pickImage,
  onFile,
  onCap,
  extra,
}: {
  fileId: string | undefined;
  cap: string;
  capPlaceholder: string;
  pickImage: PickImage;
  onFile: (fileId: string) => void;
  onCap: (cap: string) => void;
  extra?: React.ReactNode;
}) {
  const { url, missing } = useFileUrl(fileId);
  if (!fileId) {
    return (
      <button type="button" className="pickimg" onClick={() => pickImage(onFile)}>
        <IconImage />
        <span>Elegir una imagen</span>
      </button>
    );
  }
  return (
    <>
      <div className="rpostal">
        <div className="rimg">
          {url ? (
            <img src={url} alt="" />
          ) : missing ? (
            <div className="img-missing">Imagen no disponible en este dispositivo</div>
          ) : null}
        </div>
        <Editable
          className="rcap"
          html={cap}
          label="Descripción de la imagen"
          placeholder={capPlaceholder}
          onChange={onCap}
        />
      </div>
      <div className="rrow">
        {extra}
        <button type="button" className="btn" onClick={() => pickImage(onFile)}>
          Cambiar imagen
        </button>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Nota a lápiz                                                        */
/* ------------------------------------------------------------------ */

export function DrawNoteEditor({
  note,
  onChange,
}: {
  note: Note;
  onChange: (patch: Partial<Note>) => void;
}) {
  return (
    <div className="odraw">
      <DrawCanvas
        strokes={note.strokes ?? []}
        h={note.h ?? 640}
        onStrokes={(strokes) => onChange({ strokes })}
        onHeight={(h) => onChange({ h })}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Nota Markdown: el mismo editor de bloques de las páginas             */
/* ------------------------------------------------------------------ */

export function MdNoteEditor({
  note,
  onBlocks,
  createSubpage,
  openSubpage,
}: {
  note: Note;
  onBlocks: (blocks: Block[]) => void;
  createSubpage: () => Promise<string>;
  openSubpage: (id: string) => void;
}) {
  // Bloques iniciales leídos una sola vez: después manda el editor.
  const [initial] = useState(() => note.blocks ?? []);
  const editor = useRef<BlockEditorHandle>(null);
  // Nota vacía (recién creada): se empieza a escribir de inmediato.
  useEffect(() => {
    const empty = initial.every((b) => b.type === 'p' && !b.html);
    if (empty) editor.current?.focusStart();
  }, [initial]);
  return (
    <div className="mdnote">
      <BlockEditor
        ref={editor}
        initialBlocks={initial}
        onSave={onBlocks}
        onUnload={onBlocks}
        createSubpage={createSubpage}
        openSubpage={openSubpage}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Nota de voz                                                         */
/* ------------------------------------------------------------------ */

/** Duración de un audio (0 si el navegador no la conoce). */
function audioDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const a = new Audio();
    const done = (d: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(d) ? d : 0);
    };
    a.onloadedmetadata = () => done(a.duration);
    a.onerror = () => done(0);
    a.src = url;
  });
}

export function VoiceEditor({
  note,
  onChange,
}: {
  note: Note;
  onChange: (patch: Partial<Note> | ((n: Note) => Partial<Note>)) => void;
}) {
  const lang = useAppStore((s) => s.settings.lang);
  const { state, start, stop } = useRecorder((m) => toast(m));
  const { url } = useFileUrl(note.audioFileId);
  const upload = useRef<HTMLInputElement>(null);
  const transcribing = useRef<Dictation | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const recording = state.status === 'recording';
  const session = useSyncStore((s) => s.session);
  const [serverBusy, setServerBusy] = useState(false);

  /** Transcribe el audio en el servidor (faster-whisper) y lo deja en la transcripción. */
  const transcribeOnServer = async () => {
    const fileId = note.audioFileId;
    if (!fileId) return;
    setServerBusy(true);
    try {
      await getEngine().ensureUploaded(fileId);
      const text = await apiFor().transcribe(fileId, lang);
      if (!text) toast('No se reconoció texto en el audio');
      else {
        onChange({ text });
        if (textRef.current) textRef.current.value = text;
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se pudo transcribir');
    } finally {
      setServerBusy(false);
    }
  };

  // La transcripción en vivo agrega texto al final mientras se graba.
  useEffect(() => () => transcribing.current?.stop(), []);
  useEffect(() => {
    const el = textRef.current;
    if (el && document.activeElement !== el && el.value !== (note.text ?? '')) {
      el.value = note.text ?? '';
    }
  }, [note.text]);

  const toggle = async () => {
    if (recording) {
      transcribing.current?.stop();
      transcribing.current = null;
      const rec = await stop();
      if (!rec) return;
      const audioFileId = await saveRecording(rec);
      onChange({ audioFileId, dur: rec.dur });
      return;
    }
    await start();
    if (!speechSupported()) return;
    transcribing.current = startDictation(lang, {
      onInterim: () => {},
      onFinal: (t) => onChange((n) => ({ text: n.text ? `${n.text} ${t}` : t })),
      onError: (m, fatal) => fatal && toast(m),
      onEnd: () => {
        transcribing.current = null;
      },
    });
  };

  const onUpload = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_AUDIO_BYTES) {
      toast('El audio supera 15 MB');
      return;
    }
    if (!file.type.startsWith('audio/')) {
      toast('Ese archivo no es un audio');
      return;
    }
    const dur = await audioDuration(file);
    const audioFileId = await files.put(file);
    onChange({ audioFileId, dur });
  };

  const status =
    state.status === 'recording'
      ? `Grabando ${formatDuration(state.elapsed)} · toca para detener`
      : state.status === 'starting'
        ? 'Abriendo el micrófono…'
        : note.audioFileId
          ? 'Toca para grabar de nuevo (reemplaza el audio)'
          : speechSupported()
            ? 'Toca para grabar; se transcribe mientras hablas'
            : 'Toca para grabar (la transcripción se escribe a mano en este navegador)';

  return (
    <div className="voice-ed">
      <button
        type="button"
        className={'vrec' + (recording ? ' on' : '')}
        aria-label={recording ? 'Detener grabación' : 'Grabar'}
        aria-pressed={recording}
        onClick={() => void toggle()}
      >
        <IconMic />
      </button>
      <div className="vstat2" aria-live="polite">
        {status}
      </div>
      {note.audioFileId && url ? (
        <audio className="raudio" controls src={url} aria-label="Audio de la nota" />
      ) : null}
      <div className="rrow">
        <button type="button" className="btn" onClick={() => upload.current?.click()}>
          <IconUpload />
          Subir audio
        </button>
        {note.audioFileId ? (
          <button
            type="button"
            className="btn"
            onClick={() => onChange({ audioFileId: undefined, dur: 0 })}
          >
            Quitar audio
          </button>
        ) : null}
        <input
          ref={upload}
          type="file"
          accept="audio/*"
          hidden
          aria-label="Archivo de audio"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            void onUpload(f);
          }}
        />
      </div>
      {session && note.audioFileId ? (
        <div className="rrow">
          <button
            type="button"
            className="btn"
            disabled={serverBusy}
            onClick={() => void transcribeOnServer()}
          >
            {serverBusy ? 'Transcribiendo…' : 'Transcribir con el servidor'}
          </button>
        </div>
      ) : null}
      <div className="vlab">Transcripción</div>
      <textarea
        ref={textRef}
        className="vtext"
        aria-label="Transcripción"
        placeholder="La transcripción aparece aquí; también puedes escribirla."
        defaultValue={note.text ?? ''}
        onChange={(e) => onChange({ text: e.target.value })}
      />
    </div>
  );
}
