import type { Block, OrganicPage } from '@cuaderno/shared';
import { useRef, useState } from 'react';
import { useAppStore } from '../../app/store';
import { createSubpage } from '../../app/actions';
import {
  IconImage,
  IconMic,
  IconPalette,
  IconPen,
  IconRing,
  IconSigma,
  IconText,
} from '../../components/ui/icons';
import { type AnchorRect, Popover } from '../../components/ui/Popover';
import { toast } from '../../components/ui/toast-store';
import { isImage, storeImage } from '../../lib/files';
import { openWhenMounted } from '../pages/editor/mathFocus';
import { Board } from './Board';
import { arrangeInCircle, createNote, moveGroup, type NewNoteKind, stackOnto } from './model';
import { Reader } from './Reader';
import { StyleDialog } from './StyleDialog';
import { useOrganicDoc } from './useOrganicDoc';

const NEW_NOTES: { k: NewNoteKind; label: string; icon: React.ReactNode }[] = [
  { k: 'md', label: 'Nota', icon: <IconText /> },
  { k: 'tex', label: 'LaTeX', icon: <IconSigma /> },
  { k: 'voice', label: 'Voz', icon: <IconMic /> },
  { k: 'draw', label: 'Lápiz', icon: <IconPen /> },
  { k: 'img', label: 'Imagen', icon: <IconImage /> },
];

type Props = {
  page: OrganicPage;
  getTitle: () => string;
  setTitle: (t: string) => void;
};

/** Cuaderno orgánico: tablero, barra propia y lector. */
export function OrganicView({ page, getTitle, setTitle }: Props) {
  const doc = useOrganicDoc(page);
  const [reader, setReaderIndex] = useState<number | null>(null);
  /** Montón abierto en modo cuaderno. */
  const [pile, setPile] = useState<string | null>(null);
  /** Abre el lector con todo el cuaderno (centro y notas). */
  const setReader = (i: number | null) => {
    setPile(null);
    setReaderIndex(i);
  };
  const [addMenu, setAddMenu] = useState<AnchorRect | null>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  const openPage = useAppStore((s) => s.openPage);

  /* ---------- imágenes ---------- */
  const fileInput = useRef<HTMLInputElement>(null);
  /** Qué hacer con las imágenes elegidas: crear notas o entregar el archivo a un editor. */
  const onPicked = useRef<((files: File[]) => void) | null>(null);

  const store = async (list: File[]) => {
    const ids: string[] = [];
    for (const f of list) {
      try {
        ids.push(await storeImage(f));
      } catch {
        toast('No se pudo leer esa imagen');
      }
    }
    return ids;
  };

  /** Crea notas de imagen y abre la primera en el lector. */
  const addImageNotes = async (list: File[]) => {
    const ids = await store(list.filter(isImage));
    if (!ids.length) return;
    const first = doc.current().notes.length + 1;
    doc.update((d) => {
      const notes = d.notes.slice();
      for (const fileId of ids) notes.push(createNote({ ...d, notes }, 'img', { fileId }));
      return { ...d, notes };
    });
    setReader(first);
  };

  const pickFiles = (multiple: boolean, then: (files: File[]) => void) => {
    const input = fileInput.current;
    if (!input) return;
    input.multiple = multiple;
    onPicked.current = then;
    input.click();
  };

  const pickImage = (done: (fileId: string) => void) =>
    pickFiles(false, (list) => {
      void store(list.filter(isImage).slice(0, 1)).then((ids) => ids[0] && done(ids[0]));
    });

  /* ---------- notas nuevas ---------- */
  const addNote = (k: NewNoteKind) => {
    setAddMenu(null);
    if (k === 'img') {
      pickFiles(true, (list) => void addImageNotes(list));
      return;
    }
    const d = doc.current();
    const note = createNote(d, k);
    if (k === 'tex') {
      const math = note.blocks?.[0] as Block | undefined;
      if (math) openWhenMounted(math.id);
    }
    doc.update((p) => ({ ...p, notes: [...p.notes, note] }));
    setReader(d.notes.length + 1);
  };

  const closeReader = () => {
    setReader(null);
    void doc.save();
  };

  return (
    <>
      <Board
        page={doc.doc}
        onOpen={setReader}
        onOpenPile={(g) => {
          setPile(g);
          setReaderIndex(0);
        }}
        onMoveGroup={(g, x, y) => doc.update((d) => ({ ...d, notes: moveGroup(d.notes, g, x, y) }))}
        onStack={(moving, target) => {
          doc.update((d) => ({ ...d, notes: stackOnto(d.notes, moving, target) }));
          const pile = doc.current().notes.filter((x) => x.g === target);
          toast(
            pile[0]?.kind === 'img'
              ? `Montón de ${pile.length} postales. Tócalo para verlas una a una.`
              : `Montón de ${pile.length} notas. Tócalo para hojearlo.`,
          );
        }}
        onCannotStack={() => toast('Las imágenes solo se juntan con otras imágenes')}
        onAdd={(r) => setAddMenu({ left: r.left, top: r.top, bottom: r.bottom })}
        onDropImages={(list) => void addImageNotes(list)}
      />

      {reader === null ? (
        <div className="otb" role="toolbar" aria-label="Agregar al cuaderno">
          {NEW_NOTES.map((it) => (
            <button key={it.k} type="button" onClick={() => addNote(it.k)}>
              {it.icon}
              <span>{it.label}</span>
            </button>
          ))}
          <button type="button" onClick={() => setStyleOpen(true)}>
            <IconPalette />
            <span>Estilo</span>
          </button>
        </div>
      ) : null}

      {addMenu ? (
        <Popover anchor={addMenu} label="Nueva nota" onClose={() => setAddMenu(null)}>
          <div className="lb">Nueva nota</div>
          {NEW_NOTES.map((it) => (
            <button key={it.k} type="button" role="menuitem" onClick={() => addNote(it.k)}>
              <span className="bi">{it.icon}</span>
              <span>
                <b>{it.k === 'tex' ? 'Nota LaTeX' : it.k === 'md' ? 'Nota' : it.label}</b>
              </span>
            </button>
          ))}
          <div className="lb">Tablero</div>
          <button
            type="button"
            role="menuitem"
            disabled={!doc.doc.notes.length}
            onClick={() => {
              setAddMenu(null);
              doc.update((d) => ({ ...d, notes: arrangeInCircle(d.notes) }));
            }}
          >
            <span className="bi">
              <IconRing />
            </span>
            <span>
              <b>Reacomodar en círculo</b>
            </span>
          </button>
        </Popover>
      ) : null}

      {reader !== null ? (
        <Reader
          doc={doc}
          pile={pile}
          onPile={setPile}
          index={reader}
          onIndex={setReaderIndex}
          onClose={closeReader}
          pickImage={pickImage}
          pageTitle={getTitle()}
          onPageTitle={setTitle}
          createSubpage={() => createSubpage(page.id)}
          openSubpage={(id) => {
            closeReader();
            openPage(id, { focusTitle: true });
          }}
        />
      ) : null}

      {styleOpen ? (
        <StyleDialog
          style={doc.doc.style}
          onChange={(style) => doc.update((d) => ({ ...d, style }))}
          onArrange={() => doc.update((d) => ({ ...d, notes: arrangeInCircle(d.notes) }))}
          onClose={() => setStyleOpen(false)}
        />
      ) : null}

      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        aria-label="Elegir imagen"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          e.target.value = '';
          const then = onPicked.current;
          onPicked.current = null;
          if (list.length && then) then(list);
        }}
      />
    </>
  );
}
