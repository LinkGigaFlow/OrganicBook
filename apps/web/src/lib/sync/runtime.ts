import { useEffect } from 'react';
import { toast } from '../../components/ui/toast-store';
import { db } from '../db';
import { setRemoteFileFetcher } from '../files';
import { HttpApi } from './api';
import { SyncEngine } from './engine';
import { onLocalChange } from './outbox';
import { useSyncStore } from './store';

/** Cada cuánto se piden cambios al servidor (SPEC: al abrir la app y cada 60 s). */
export const PULL_EVERY_MS = 60_000;
/** Espera tras un cambio local antes de subirlo (agrupa varias teclas). */
const PUSH_DELAY_MS = 1500;

const sessionStore = {
  get: () => useSyncStore.getState().session,
  set: (s: Parameters<ReturnType<typeof useSyncStore.getState>['setSession']>[0]) =>
    useSyncStore.getState().setSession(s),
};

export function apiFor(server = useSyncStore.getState().server) {
  return new HttpApi(server, sessionStore);
}

let engine: SyncEngine | null = null;
let adopting: Promise<void> | null = null;
let engineServer = '';

/** Motor de sincronización para el servidor actual. */
export function getEngine(): SyncEngine {
  const server = useSyncStore.getState().server;
  if (!engine || engineServer !== server) {
    engineServer = server;
    engine = new SyncEngine(db, apiFor(server), {
      onRemotePage: (id, at) =>
        useSyncStore.setState((s) => ({ remoteRev: { ...s.remoteRev, [id]: at } })),
      onConflict: (title) =>
        toast(`«${title}» cambió en otro dispositivo al mismo tiempo: se guardó una copia.`),
      onRejectedFile: (_id, message) => toast(`Un archivo no se pudo subir: ${message}`),
    });
  }
  return engine;
}

const refreshPending = async () => {
  useSyncStore.setState({ pending: await db.outbox.count() });
};

/** Sincroniza ahora (si hay sesión) y actualiza el estado para la interfaz. */
export async function syncNow(): Promise<void> {
  // Mientras se prepara la cuenta recién abierta no se sincroniza en paralelo.
  if (adopting) await adopting;
  if (!useSyncStore.getState().session) return;
  useSyncStore.setState({ status: { state: 'syncing' } });
  const status = await getEngine().sync();
  const prev = useSyncStore.getState().status;
  useSyncStore.setState({
    status: status.state === 'offline' && 'at' in prev ? { state: 'offline', at: prev.at } : status,
  });
  await refreshPending();
}

/** Entrar o crear cuenta: guarda la sesión y prepara la primera sincronización. */
export async function signIn(kind: 'login' | 'register', email: string, password: string) {
  const session = await apiFor().auth(kind, email, password);
  let done = () => {};
  adopting = new Promise<void>((r) => (done = r));
  try {
    useSyncStore.getState().setSession(session);
    await getEngine().adopt();
  } finally {
    adopting = null;
    done();
  }
  await syncNow();
}

export function signOut() {
  useSyncStore.getState().setSession(null);
}

/** Programa la sincronización mientras la app está abierta. */
export function useSyncRuntime() {
  const session = useSyncStore((s) => s.session);
  const server = useSyncStore((s) => s.server);
  const loggedIn = !!session;

  useEffect(() => {
    void refreshPending();
    const offPending = onLocalChange(() => void refreshPending());
    if (!loggedIn) {
      setRemoteFileFetcher(null);
      return offPending;
    }
    // Archivos que vienen de otro dispositivo: se descargan al mostrarlos.
    setRemoteFileFetcher((id) => apiFor().downloadFile(id));

    let pushTimer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (pushTimer) clearTimeout(pushTimer);
      pushTimer = setTimeout(() => void syncNow(), PUSH_DELAY_MS);
    };
    const offChange = onLocalChange(soon);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncNow();
    };
    const every = setInterval(() => void syncNow(), PULL_EVERY_MS);
    window.addEventListener('online', soon);
    document.addEventListener('visibilitychange', onVisible);
    void syncNow();
    return () => {
      offPending();
      offChange();
      clearInterval(every);
      if (pushTimer) clearTimeout(pushTimer);
      window.removeEventListener('online', soon);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loggedIn, server]);
}
