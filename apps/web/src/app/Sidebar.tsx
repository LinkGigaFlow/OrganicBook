import type { AnyPage } from '@cuaderno/shared';
import { useState } from 'react';
import {
  IconCalendar,
  IconFolderPlus,
  IconOrbit,
  IconPlus,
  IconSearch,
  IconTodo,
} from '../components/ui/icons';
import { canMove, childrenOf, descendantsOf, isContainer, searchPages } from '../lib/pages';
import { createFolderAndOpen, createOrganicAndOpen, createPageAndOpen, movePage } from './actions';
import { JoinDialog } from './FolderDialogs';
import { SyncFooter } from '../features/sync/SyncFooter';
import { useAppStore } from './store';
import { useTreeDrag } from './useTreeDrag';

type RowProps = {
  page: AnyPage;
  depth: number;
  hasKids: boolean;
  current: boolean;
  /** Arrastre de filas (no en los resultados de búsqueda). */
  dnd?: ReturnType<typeof useTreeDrag>;
};

function Row({ page, depth, hasKids, current, dnd }: RowProps) {
  const expanded = useAppStore((s) => !!s.expanded[page.id]);
  const toggle = useAppStore((s) => s.toggleExpanded);
  const openPage = useAppStore((s) => s.openPage);
  const title = page.title || 'Sin título';
  const drag = dnd?.drag;
  const over = !!drag?.over && drag.over !== 'root' && drag.over.id === page.id;
  return (
    <div
      className={
        'row' +
        (current ? ' on' : '') +
        (drag?.id === page.id ? ' moving' : '') +
        (over ? ' into' : '')
      }
      style={{ '--d': depth } as React.CSSProperties}
      data-page-id={page.id}
    >
      <button
        type="button"
        className="tw"
        aria-label={expanded ? `Contraer ${title}` : `Expandir ${title}`}
        aria-expanded={hasKids ? expanded : undefined}
        style={hasKids ? undefined : { visibility: 'hidden' }}
        tabIndex={hasKids ? 0 : -1}
        onClick={() => toggle(page.id)}
      >
        {expanded ? '▼' : '▶'}
      </button>
      <button
        type="button"
        className="rl"
        aria-current={current ? 'page' : undefined}
        onPointerDown={dnd ? (e) => dnd.start(e, page.id) : undefined}
        onContextMenu={dnd ? (e) => e.preventDefault() : undefined}
        onClick={() => {
          if (!dnd?.wasDragged()) openPage(page.id);
        }}
      >
        <span aria-hidden="true">{page.icon}</span>
        <span className="tt">{title}</span>
      </button>
      <button
        type="button"
        className="add"
        aria-label={`Nueva subpágina en ${title}`}
        onClick={() => void createPageAndOpen(page.id)}
      >
        +
      </button>
    </div>
  );
}

function Tree({ pages, currentId }: { pages: AnyPage[]; currentId: string | null }) {
  const expanded = useAppStore((s) => s.expanded);
  /** Nota soltada sobre otra: se pregunta qué hacer. */
  const [join, setJoin] = useState<[string, string] | null>(null);
  const find = (id: string) => pages.find((p) => p.id === id);
  const dnd = useTreeDrag(
    (id, spot) => {
      if (spot === 'root') return canMove(pages, id, null);
      const target = find(spot.id);
      if (!target || id === spot.id) return false;
      if (isContainer(pages)(target)) return canMove(pages, id, target.id);
      return !descendantsOf(pages, id).some((d) => d.id === target.id);
    },
    (id, spot) => {
      if (spot === 'root') void movePage(id, null);
      else if (isContainer(pages)(find(spot.id)!)) void movePage(id, spot.id);
      else setJoin([id, spot.id]);
    },
  );
  const { drag } = dnd;
  const dragged = drag ? find(drag.id) : undefined;
  const [source, target] = join ? join.map(find) : [];
  const rows: React.ReactNode[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const p of childrenOf(pages, parentId)) {
      const kids = childrenOf(pages, p.id).length > 0;
      rows.push(
        <Row
          key={p.id}
          page={p}
          depth={depth}
          hasKids={kids}
          current={p.id === currentId}
          dnd={dnd}
        />,
      );
      if (kids && expanded[p.id]) walk(p.id, depth + 1);
    }
  };
  walk(null, 0);
  return (
    <>
      {rows}
      {dragged?.parentId ? (
        <div className={'toroot' + (drag?.over === 'root' ? ' into' : '')}>
          Suelta aquí para sacarla de la carpeta
        </div>
      ) : null}
      {drag && dragged ? (
        <div className="rowghost" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          {dragged.icon} {dragged.title || 'Sin título'}
        </div>
      ) : null}
      {source && target ? (
        <JoinDialog source={source} target={target} onClose={() => setJoin(null)} />
      ) : null}
    </>
  );
}

/** Menús fijos: el Diario (calendario) y las tareas diarias. */
function SpecialNav({ pages }: { pages: AnyPage[] }) {
  const view = useAppStore((s) => s.view);
  const openView = useAppStore((s) => s.openView);
  const dailies = pages.find((p) => p.kind === 'dailies');
  const tasks = dailies?.kind === 'dailies' ? dailies.tasks : [];
  const done = tasks.filter((t) => t.done).length;
  return (
    <nav className="special" aria-label="Secciones">
      <button
        type="button"
        className="newp"
        aria-current={view === 'diario' ? 'page' : undefined}
        onClick={() => openView('diario')}
      >
        <IconCalendar />
        Diario
      </button>
      <button
        type="button"
        className="newp"
        aria-current={view === 'dailies' ? 'page' : undefined}
        onClick={() => openView('dailies')}
      >
        <IconTodo />
        Tareas diarias
        {tasks.length ? (
          <span className="badge" aria-label={`${done} de ${tasks.length} hechas`}>
            {done}/{tasks.length}
          </span>
        ) : null}
      </button>
    </nav>
  );
}

export function Sidebar({ pages, currentId }: { pages: AnyPage[]; currentId: string | null }) {
  const query = useAppStore((s) => s.query);
  const setQuery = useAppStore((s) => s.setQuery);
  const results = query.trim() ? searchPages(pages, query) : null;

  return (
    <aside id="side" aria-label="Páginas">
      <div className="brand">
        <i aria-hidden="true">C</i>Cuaderno
      </div>
      <label className="search">
        <IconSearch />
        <input
          type="search"
          placeholder="Buscar en las notas"
          aria-label="Buscar"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <button type="button" className="newp" onClick={() => void createPageAndOpen(null)}>
        <IconPlus />
        Nueva página
      </button>
      <button type="button" className="newp" onClick={() => void createOrganicAndOpen(null)}>
        <IconOrbit />
        Nuevo cuaderno orgánico
      </button>
      <button type="button" className="newp" onClick={() => void createFolderAndOpen(null)}>
        <IconFolderPlus />
        Nueva carpeta
      </button>
      <SpecialNav pages={pages} />
      <div className="cap-l">{results ? 'Resultados' : 'Páginas'}</div>
      <nav id="tree" aria-label="Árbol de páginas">
        {results ? (
          results.length ? (
            results.map((p) => (
              <Row key={p.id} page={p} depth={0} hasKids={false} current={p.id === currentId} />
            ))
          ) : (
            <p className="empty">Sin resultados</p>
          )
        ) : (
          <Tree pages={pages} currentId={currentId} />
        )}
      </nav>
      <SyncFooter />
    </aside>
  );
}
