import type { AnyPage } from '@cuaderno/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { createFolderAndOpen, createOrganicAndOpen, createPageAndOpen } from '../../app/actions';
import { useAppStore } from '../../app/store';
import { IconFolderPlus, IconOrbit, IconPlus } from '../../components/ui/icons';
import { db } from '../../lib/db';
import { childrenOf } from '../../lib/pages';

function detail(p: AnyPage, pages: AnyPage[]): string {
  const n = childrenOf(pages, p.id).length;
  if (p.kind === 'page' && p.folder) return n === 1 ? '1 nota' : `${n} notas`;
  const what = p.kind === 'organic' ? 'Cuaderno orgánico' : 'Página';
  return n ? `${what} · ${n} dentro` : what;
}

/** Contenido de una carpeta: las notas que tiene y botones para crear más dentro. */
export function FolderView({ id }: { id: string }) {
  const all = useLiveQuery(() => db.pages.toArray(), []);
  const openPage = useAppStore((s) => s.openPage);
  if (!all) return null;
  const items = childrenOf(all, id);
  return (
    <section className="folder" aria-label="Contenido de la carpeta">
      {items.length ? (
        <ul>
          {items.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => openPage(p.id)}>
                <span className="fi" aria-hidden="true">
                  {p.icon}
                </span>
                <span>
                  <b>{p.title || 'Sin título'}</b>
                  <small>{detail(p, all)}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">
          La carpeta está vacía. Arrastra notas hasta ella en la barra lateral o crea una aquí.
        </p>
      )}
      <div className="fnew">
        <button type="button" className="btn" onClick={() => void createPageAndOpen(id)}>
          <IconPlus />
          Página
        </button>
        <button type="button" className="btn" onClick={() => void createOrganicAndOpen(id)}>
          <IconOrbit />
          Cuaderno orgánico
        </button>
        <button type="button" className="btn" onClick={() => void createFolderAndOpen(id)}>
          <IconFolderPlus />
          Carpeta
        </button>
      </div>
    </section>
  );
}
