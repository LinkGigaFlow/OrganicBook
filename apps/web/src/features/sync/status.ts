import type { SyncStatus } from '../../lib/sync/engine';

const ago = (at: number) => {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 10) return 'recién';
  if (s < 60) return `hace ${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `hace ${m} min` : `hace ${Math.round(m / 60)} h`;
};

const changes = (n: number) => (n === 1 ? '1 cambio pendiente' : `${n} cambios pendientes`);

/** Estado de la sincronización en palabras. */
export function statusText(s: SyncStatus, pending: number): string {
  switch (s.state) {
    case 'off':
      return 'Tus notas se guardan en este dispositivo';
    case 'syncing':
      return 'Sincronizando…';
    case 'ok':
      return pending
        ? `Sincronizado ${ago(s.at)} · ${changes(pending)}`
        : `Sincronizado ${ago(s.at)}`;
    case 'offline':
      return pending
        ? `Sin conexión · ${changes(pending)} se subirán al volver`
        : 'Sin conexión · se sincroniza al volver';
    case 'auth':
      return s.message;
    case 'error':
      return `No se pudo sincronizar: ${s.message}`;
  }
}
