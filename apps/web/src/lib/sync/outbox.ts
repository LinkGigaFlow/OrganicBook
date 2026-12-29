import type { CuadernoDB } from '../db';

/** Avisos de cambios locales (la sincronización se programa al recibirlos). */
const listeners = new Set<() => void>();

export function onLocalChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Agrega páginas o archivos a la cola de pendientes (sin repetir). Los cambios que llegan del
 * servidor no pasan por aquí: los escribe directo el motor de sincronización.
 */
export async function enqueue(d: CuadernoDB, kind: 'page' | 'file', ids: string[]) {
  if (!ids.length) return;
  const at = Date.now();
  await d.outbox.bulkPut(ids.map((ref) => ({ key: `${kind}:${ref}`, kind, ref, at })));
  listeners.forEach((l) => l());
}
