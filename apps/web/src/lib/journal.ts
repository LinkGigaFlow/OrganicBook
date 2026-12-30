import type { AnyPage } from '@cuaderno/shared';

/**
 * Bitácora de cambios sin guardar al cerrar la pestaña.
 *
 * Los guardados en IndexedDB son asíncronos: si la pestaña se cierra o se recarga justo después
 * de escribir (dentro de la espera de guardado), el navegador corta la escritura y se pierde lo
 * último. Por eso, al ocultar o cerrar la página, lo pendiente se anota de forma síncrona en
 * localStorage y se aplica la próxima vez que se abre la app (solo si es más nuevo que lo guardado).
 */
const KEY = 'cuaderno-journal';

export type PagePatch = Partial<Omit<AnyPage, 'id' | 'kind'>> & Record<string, unknown>;
type Journal = Record<string, { at: number; patch: PagePatch }>;

function read(): Journal {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Journal;
  } catch {
    return {};
  }
}

/** Anota (de forma síncrona) un cambio pendiente de una página. */
export function journal(pageId: string, patch: PagePatch) {
  try {
    const j = read();
    const prev = j[pageId]?.patch ?? {};
    j[pageId] = { at: Date.now(), patch: { ...prev, ...patch } };
    localStorage.setItem(KEY, JSON.stringify(j));
  } catch {
    /* sin espacio o localStorage bloqueado: se intenta igual con IndexedDB */
  }
}

/** Funciones síncronas que anotan lo pendiente al cerrar u ocultar la página. */
const savers = new Set<() => void>();

export function onUnloadSave(fn: () => void): () => void {
  savers.add(fn);
  return () => savers.delete(fn);
}

function saveAll() {
  savers.forEach((fn) => {
    try {
      fn();
    } catch {
      /* que un editor falle no impide anotar los demás */
    }
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', saveAll);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveAll();
  });
}

/**
 * Un guardado que empezó después de anotar un campo lo dejó al día (lleva lo mismo o algo más
 * nuevo): se borra de la bitácora. Si el guardado no alcanzó a terminar, el campo sigue anotado.
 */
export function settleJournal(pageId: string, keys: string[], startedAt: number) {
  try {
    const j = read();
    const e = j[pageId];
    if (!e || e.at > startedAt) return;
    keys.forEach((k) => delete e.patch[k]);
    if (Object.keys(e.patch).length) j[pageId] = e;
    else delete j[pageId];
    localStorage.setItem(KEY, JSON.stringify(j));
  } catch {
    /* localStorage no disponible */
  }
}

/** Aplica lo anotado que no alcanzó a guardarse antes de cerrar. Devuelve cuántas páginas. */
export async function recoverJournal(
  exists: (id: string) => Promise<boolean>,
  apply: (id: string, patch: PagePatch) => Promise<void>,
): Promise<number> {
  const j = read();
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nada que limpiar */
  }
  let applied = 0;
  for (const [id, { patch }] of Object.entries(j)) {
    if (!Object.keys(patch).length || !(await exists(id))) continue; // ya no existe
    await apply(id, patch);
    applied++;
  }
  return applied;
}
