import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Toast } from '../components/ui/Toast';
import { useAppearance } from '../features/settings/appearance';
import { useSyncRuntime } from '../lib/sync/runtime';
import { useSyncStore } from '../lib/sync/store';
import { VoiceBubble } from '../features/voice/VoiceBubble';
import { db } from '../lib/db';
import { recoverJournal } from '../lib/journal';
import { childrenOf, isAlive, pages as repo } from '../lib/pages';
import { PageView } from '../features/pages/PageView';
import { CalendarView } from '../features/diary/CalendarView';
import { DailiesView } from '../features/dailies/DailiesView';
import { useDailiesReset } from '../features/dailies/useDailiesReset';
import { Sidebar } from './Sidebar';
import { TopBar, ViewTop } from './TopBar';
import { newRootPage } from './actions';
import { useAppStore } from './store';

export function App() {
  const [seeded, setSeeded] = useState(false);
  const all = useLiveQuery(() => db.pages.toArray(), []);
  const currentId = useAppStore((s) => s.currentPageId);
  const view = useAppStore((s) => s.view);
  useAppearance();
  useSyncRuntime();
  useDailiesReset();
  const drawerOpen = useAppStore((s) => s.drawerOpen);
  const setDrawer = useAppStore((s) => s.setDrawer);

  useEffect(() => {
    void recoverJournal(
      async (id) => !!(await db.pages.get(id)),
      (id, patch) => repo.update(id, patch),
    )
      .catch(() => 0)
      .then(() => repo.seedIfEmpty())
      .then(() => repo.retireSampleDiary())
      .finally(() => setSeeded(true));
  }, []);

  const alive = (all ?? []).filter(isAlive);
  const current = alive.find((p) => p.id === currentId && p.kind !== 'dailies');
  const remoteAt = useSyncStore((s) => (currentId ? s.remoteRev[currentId] : undefined));
  // Se vuelve a abrir la página solo cuando la base local ya muestra la versión que llegó.
  // (Se actualiza durante el render: es estado derivado del anterior, sin efecto aparte.)
  const [shownAt, setShownAt] = useState<string | undefined>();
  if (remoteAt && current?.updatedAt === remoteAt && shownAt !== remoteAt) setShownAt(remoteAt);

  // Si la página guardada ya no existe, abre la primera (o crea una si no queda ninguna).
  useEffect(() => {
    if (!seeded || current || view !== 'page') return;
    let cancelled = false;
    void (async () => {
      const list = await db.pages.toArray();
      if (cancelled) return;
      if (list.some((p) => p.id === currentId && isAlive(p))) return; // aún cargando
      const first = childrenOf(list, null)[0];
      if (first) {
        useAppStore.getState().openPage(first.id);
        return;
      }
      const id = await newRootPage();
      if (!cancelled) useAppStore.getState().openPage(id);
    })();
    return () => {
      cancelled = true;
    };
  }, [seeded, current, currentId, view]);

  return (
    <div className={'app' + (drawerOpen ? ' drawer' : '')}>
      <Sidebar pages={alive} currentId={view === 'page' ? (current?.id ?? null) : null} />
      <div className="scrim" onClick={() => setDrawer(false)} aria-hidden="true" />
      <main>
        {/* Se espera a recuperar lo anotado al cerrar: el editor abre con lo último escrito. */}
        {seeded && view === 'diario' ? (
          <>
            <ViewTop title="Diario" icon="📅" />
            <CalendarView pages={alive} />
          </>
        ) : seeded && view === 'dailies' ? (
          <>
            <ViewTop title="Tareas diarias" icon="✅" />
            <DailiesView />
          </>
        ) : current && seeded ? (
          <>
            <TopBar pages={alive} page={current} />
            {/* Si la página cambió en otro dispositivo, se vuelve a abrir con lo nuevo. */}
            <PageView key={`${current.id}:${shownAt ?? ''}`} page={current} />
          </>
        ) : (
          <div className="loading" aria-busy="true" />
        )}
      </main>
      <VoiceBubble />
      <Toast />
    </div>
  );
}
