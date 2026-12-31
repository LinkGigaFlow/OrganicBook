import { flushPending } from '../lib/flush';
import { toast } from '../components/ui/toast-store';
import { childrenOf, pages } from '../lib/pages';
import { db } from '../lib/db';
import { useSyncStore } from '../lib/sync/store';
import { useAppStore } from './store';

/** Crea una página (o subpágina), la abre y deja el foco en su título. */
export async function createPageAndOpen(parentId: string | null): Promise<string> {
  // Suelta el foco del botón pulsado: si se escribe antes de que el título reciba el foco,
  // un espacio no debe volver a pulsar el botón y crear otra página.
  (document.activeElement as HTMLElement | null)?.blur?.();
  await flushPending();
  const p = await pages.create(parentId);
  if (parentId) useAppStore.getState().toggleExpanded(parentId, true);
  useAppStore.getState().openPage(p.id, { focusTitle: true });
  return p.id;
}

/** Crea un cuaderno orgánico, lo abre y deja el foco en su título. */
export async function createOrganicAndOpen(parentId: string | null): Promise<string> {
  (document.activeElement as HTMLElement | null)?.blur?.();
  await flushPending();
  const p = await pages.createOrganic(parentId);
  if (parentId) useAppStore.getState().toggleExpanded(parentId, true);
  useAppStore.getState().openPage(p.id, { focusTitle: true });
  return p.id;
}

/** Crea una carpeta, la abre y deja el foco en su nombre. */
export async function createFolderAndOpen(parentId: string | null): Promise<string> {
  (document.activeElement as HTMLElement | null)?.blur?.();
  await flushPending();
  const p = await pages.create(parentId, { folder: true, icon: '📁', blocks: [] });
  if (parentId) useAppStore.getState().toggleExpanded(parentId, true);
  useAppStore.getState().toggleExpanded(p.id, true);
  useAppStore.getState().openPage(p.id, { focusTitle: true });
  return p.id;
}

/** Mueve una página a una carpeta (o al nivel principal) y avisa. */
export async function movePage(id: string, parentId: string | null): Promise<void> {
  await flushPending();
  if (!(await pages.move(id, parentId))) return;
  if (parentId) useAppStore.getState().toggleExpanded(parentId, true);
  const to = parentId ? await db.pages.get(parentId) : undefined;
  toast(to ? `Movida a «${to.title || 'Sin título'}»` : 'Movida al nivel principal');
}

/** Carpeta nueva, donde estaba la página, con la página dentro. */
export async function moveToNewFolder(id: string): Promise<void> {
  const cur = await db.pages.get(id);
  const folder = await createFolderAndOpen(cur?.parentId ?? null);
  await pages.move(id, folder);
}

/** Junta dos páginas en una carpeta nueva, donde estaba la de destino. */
export async function groupInFolder(id: string, targetId: string): Promise<void> {
  const target = await db.pages.get(targetId);
  const folder = await createFolderAndOpen(target?.parentId ?? null);
  // La de destino primero: si la otra estaba dentro de ella, después sale a la carpeta.
  await pages.move(targetId, folder);
  await pages.move(id, folder);
}

/** Fusiona una nota al final de otra y abre el resultado. */
export async function mergeAndOpen(id: string, targetId: string): Promise<void> {
  await flushPending();
  const changed = await pages.merge(id, targetId);
  if (!changed) return;
  // Si alguna estaba abierta, su editor se vuelve a montar con el contenido nuevo.
  useSyncStore.setState((s) => ({ remoteRev: { ...s.remoteRev, ...changed } }));
  useAppStore.getState().openPage(targetId);
  toast('Notas fusionadas');
}

/** Abre (o crea) la hoja del Diario de un día. */
export async function openDayPage(key: string): Promise<void> {
  await flushPending();
  const id = await pages.openDay(key);
  useAppStore.getState().openPage(id);
}

/** Crea una subpágina sin abrirla (para el bloque "Subpágina"). */
export async function createSubpage(parentId: string): Promise<string> {
  const p = await pages.create(parentId);
  useAppStore.getState().toggleExpanded(parentId, true);
  return p.id;
}

export async function duplicateAndOpen(id: string): Promise<void> {
  await flushPending();
  const copy = await pages.duplicate(id);
  if (copy) useAppStore.getState().openPage(copy.id);
}

/** Elimina la página y sus subpáginas, y abre la madre o la primera página que quede. */
export async function deleteAndNavigate(id: string): Promise<void> {
  await flushPending();
  const target = await db.pages.get(id);
  const removed = new Set(await pages.remove(id));
  // Al eliminar la hoja de un día se vuelve al calendario.
  if (target?.kind === 'page' && target.day) {
    useAppStore.getState().openView('diario');
    return;
  }
  const all = await db.pages.toArray();
  const parent = target?.parentId
    ? all.find((p) => p.id === target.parentId && !p.deletedAt)
    : undefined;
  let next = parent?.id ?? childrenOf(all, null).find((p) => !removed.has(p.id))?.id;
  if (!next) next = await newRootPage();
  useAppStore.getState().openPage(next);
}

/** Página que se está creando porque no quedaba ninguna. */
let creating: Promise<string> | null = null;

/**
 * Crea una página raíz cuando no queda ninguna. Si ya se está creando (al eliminar la última,
 * la app y la acción de eliminar lo notan a la vez) devuelve la misma: nunca crea dos.
 */
export function newRootPage(): Promise<string> {
  creating ??= pages
    .create(null)
    .then((p) => p.id)
    .finally(() => (creating = null));
  return creating;
}
