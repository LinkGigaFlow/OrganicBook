import type { AnyPage } from '@cuaderno/shared';

/**
 * Combinación de una página tras un 409 (SPEC, sincronización v1):
 * - Se compara contra la última versión que este dispositivo recibió del servidor (`base`).
 * - Bloques y notas se combinan por `id`, campo por campo: si cada lado cambió cosas distintas,
 *   se juntan ambos cambios.
 * - Si los dos cambiaron lo mismo de forma distinta, gana la versión más reciente y la otra se
 *   guarda como "copia en conflicto".
 */

/** Igualdad profunda sin importar el orden de las claves (PostgreSQL jsonb las reordena). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a as object).filter(
    (k) => (a as Record<string, unknown>)[k] !== undefined,
  );
  const kb = Object.keys(b as object).filter(
    (k) => (b as Record<string, unknown>)[k] !== undefined,
  );
  if (ka.length !== kb.length) return false;
  return ka.every((k) =>
    deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  );
}

class Conflict extends Error {}

/** Combinación de tres versiones de un valor: si solo un lado cambió, gana ese cambio. */
function merge3<T>(
  base: T | undefined,
  local: T | undefined,
  server: T | undefined,
): T | undefined {
  if (deepEqual(local, server)) return local;
  if (deepEqual(local, base)) return server;
  if (deepEqual(server, base)) return local;
  throw new Conflict();
}

type Obj = Record<string, unknown>;

/** Combina un objeto clave por clave. */
function mergeObject(base: Obj | undefined, local: Obj, server: Obj): Obj {
  const keys = new Set([...Object.keys(local), ...Object.keys(server)]);
  const out: Obj = {};
  for (const k of keys) {
    const v = merge3(base?.[k], local[k], server[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

type Item = { id: string } & Obj;

/**
 * Combina listas por `id`. Lo agregado en un lado se conserva; lo borrado en un lado se borra
 * si el otro no lo cambió. El orden es el del servidor, con lo nuevo del dispositivo en su lugar.
 */
function mergeList(base: Item[] | undefined, local: Item[], server: Item[]): Item[] {
  const byId = (xs: Item[] | undefined) => new Map((xs ?? []).map((x) => [x.id, x]));
  const b = byId(base);
  const l = byId(local);
  const s = byId(server);
  const merged = new Map<string, Item>();
  for (const id of new Set([...l.keys(), ...s.keys(), ...b.keys()])) {
    const bi = b.get(id);
    const li = l.get(id);
    const si = s.get(id);
    let v: Item | undefined;
    if (li && si) v = mergeObject(bi, li, si) as Item;
    else v = merge3(bi, li, si); // borrado en un lado
    if (v) merged.set(id, v);
  }
  // Orden: el del servidor; lo que no está en el servidor va después de su vecino local.
  const order = server.map((x) => x.id).filter((id) => merged.has(id));
  local.forEach((x, i) => {
    if (!merged.has(x.id) || order.includes(x.id)) return;
    const prev = local
      .slice(0, i)
      .reverse()
      .find((p) => order.includes(p.id));
    order.splice(prev ? order.indexOf(prev.id) + 1 : 0, 0, x.id);
  });
  // El orden de los bloques también es un cambio: si solo un lado reordenó, se respeta.
  const baseOrder = (base ?? []).map((x) => x.id);
  const localOrder = local.map((x) => x.id).filter((id) => merged.has(id));
  const serverOrder = server.map((x) => x.id).filter((id) => merged.has(id));
  const finalOrder =
    deepEqual(
      serverOrder,
      baseOrder.filter((id) => merged.has(id)),
    ) &&
    !deepEqual(localOrder, serverOrder) &&
    localOrder.length === order.length
      ? localOrder
      : order;
  return finalOrder.map((id) => merged.get(id)!);
}

export type MergeResult = {
  doc: AnyPage;
  /** Hubo un choque: `doc` es la versión más reciente y `loser`, la otra. */
  conflict: boolean;
  loser?: AnyPage;
};

const FIELDS = ['title', 'icon', 'parentId', 'deletedAt'] as const;

export function mergePages(
  base: AnyPage | undefined,
  local: AnyPage,
  server: AnyPage,
): MergeResult {
  try {
    if (!base || local.kind !== server.kind) throw new Conflict();
    // Borrar la página en un lado y editarla en el otro es un choque (no se pierde la edición).
    const deletedIn = (side: AnyPage) => !base.deletedAt && !!side.deletedAt;
    const meta = new Set(['updatedAt', 'version', 'deletedAt']);
    const content = (p: AnyPage) =>
      Object.fromEntries(Object.entries(p).filter(([k]) => !meta.has(k)));
    const edited = (side: AnyPage) => !deepEqual(content(side), content(base));
    if ((deletedIn(local) && edited(server)) || (deletedIn(server) && edited(local))) {
      throw new Conflict();
    }
    const out: Obj = { ...server };
    for (const f of FIELDS) {
      const v = merge3(base[f], local[f], server[f]);
      if (v === undefined) delete out[f];
      else out[f] = v;
    }
    if (local.kind === 'page' && server.kind === 'page' && base.kind === 'page') {
      out.blocks = mergeList(
        base.blocks as unknown as Item[],
        local.blocks as unknown as Item[],
        server.blocks as unknown as Item[],
      );
    } else if (local.kind === 'organic' && server.kind === 'organic' && base.kind === 'organic') {
      out.center = mergeObject(base.center as Obj, local.center as Obj, server.center as Obj);
      out.style = mergeObject(base.style as Obj, local.style as Obj, server.style as Obj);
      out.notes = mergeList(
        base.notes as unknown as Item[],
        local.notes as unknown as Item[],
        server.notes as unknown as Item[],
      );
    } else if (local.kind === 'dailies' && server.kind === 'dailies' && base.kind === 'dailies') {
      // Tareas: por id (marcar en un dispositivo y agregar en otro no choca).
      out.tasks = mergeList(
        base.tasks as unknown as Item[],
        local.tasks as unknown as Item[],
        server.tasks as unknown as Item[],
      );
      out.resetAt = merge3(base.resetAt, local.resetAt, server.resetAt);
      out.resetMode = merge3(base.resetMode, local.resetMode, server.resetMode);
      // El reinicio más reciente vale para los dos.
      out.lastReset = local.lastReset > server.lastReset ? local.lastReset : server.lastReset;
    }
    out.updatedAt = local.updatedAt > server.updatedAt ? local.updatedAt : server.updatedAt;
    out.version = Math.max(local.version, server.version) + 1;
    return { doc: out as AnyPage, conflict: false };
  } catch (e) {
    if (!(e instanceof Conflict)) throw e;
    const localWins = local.updatedAt >= server.updatedAt;
    const winner = localWins ? local : server;
    // Las tareas diarias son una lista de todos los días: gana la más reciente, sin copias.
    if (winner.kind === 'dailies') {
      return {
        doc: { ...winner, version: Math.max(local.version, server.version) + 1 } as AnyPage,
        conflict: false,
      };
    }
    return {
      doc: { ...winner, version: Math.max(local.version, server.version) + 1 } as AnyPage,
      conflict: true,
      loser: localWins ? server : local,
    };
  }
}
