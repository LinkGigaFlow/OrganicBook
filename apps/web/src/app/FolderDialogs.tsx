import type { AnyPage } from '@cuaderno/shared';
import { Modal } from '../components/ui/Modal';
import { IconFolder, IconFolderPlus, IconMerge, IconSubpage } from '../components/ui/icons';
import { ancestryOf, canMerge, isContainer, movePlaces } from '../lib/pages';
import { groupInFolder, mergeAndOpen, movePage, moveToNewFolder } from './actions';

const name = (p: AnyPage) => p.title || 'Sin título';

/** Al soltar una nota sobre otra: juntarlas en una carpeta, fusionarlas o anidarlas. */
export function JoinDialog({
  source,
  target,
  onClose,
}: {
  source: AnyPage;
  target: AnyPage;
  onClose: () => void;
}) {
  const run = (fn: () => Promise<unknown>) => () => {
    onClose();
    void fn();
  };
  return (
    <Modal title="¿Qué hacer con estas dos notas?" onClose={onClose}>
      <div className="choices">
        <button
          type="button"
          data-autofocus
          onClick={run(() => groupInFolder(source.id, target.id))}
        >
          <IconFolderPlus />
          <span>
            <b>Crear una carpeta con las dos</b>
            <small>
              «{name(source)}» y «{name(target)}» quedan juntas en una carpeta nueva.
            </small>
          </span>
        </button>
        {canMerge(source, target) ? (
          <button type="button" onClick={run(() => mergeAndOpen(source.id, target.id))}>
            <IconMerge />
            <span>
              <b>Fusionarlas en una sola nota</b>
              <small>
                El contenido de «{name(source)}» pasa al final de «{name(target)}» y deja de ser una
                nota aparte.
              </small>
            </span>
          </button>
        ) : null}
        <button type="button" onClick={run(() => movePage(source.id, target.id))}>
          <IconSubpage />
          <span>
            <b>Guardar dentro de «{name(target)}»</b>
            <small>Queda como subpágina.</small>
          </span>
        </button>
      </div>
      <div className="acts">
        <button type="button" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </Modal>
  );
}

/** "Mover a una carpeta…": la misma acción que arrastrar, desde el menú de la página. */
export function MoveDialog({
  pages,
  page,
  onClose,
}: {
  pages: AnyPage[];
  page: AnyPage;
  onClose: () => void;
}) {
  const places = movePlaces(pages, page.id).filter(isContainer(pages));
  const run = (fn: () => Promise<unknown>) => () => {
    onClose();
    void fn();
  };
  return (
    <Modal title={`Mover «${name(page)}»`} onClose={onClose}>
      <div className="choices">
        <button type="button" onClick={run(() => moveToNewFolder(page.id))}>
          <IconFolderPlus />
          <span>
            <b>Carpeta nueva</b>
          </span>
        </button>
        {page.parentId ? (
          <button type="button" onClick={run(() => movePage(page.id, null))}>
            <IconSubpage />
            <span>
              <b>Sin carpeta</b>
              <small>Queda en el nivel principal.</small>
            </span>
          </button>
        ) : null}
        {places.map((p) => {
          const path = ancestryOf(pages, p.id).slice(0, -1).map(name).join(' / ');
          return (
            <button key={p.id} type="button" onClick={run(() => movePage(page.id, p.id))}>
              {p.kind === 'page' && p.folder ? <IconFolder /> : <i aria-hidden="true">{p.icon}</i>}
              <span>
                <b>{name(p)}</b>
                {path ? <small>{path}</small> : null}
              </span>
            </button>
          );
        })}
      </div>
      <div className="acts">
        <button type="button" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </Modal>
  );
}
