import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { Session } from './api';
import type { SyncStatus } from './engine';

/** Servidor por defecto (docker-compose lo expone en el puerto 8000). */
export const DEFAULT_SERVER =
  (import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:8000';

type SyncState = {
  server: string;
  session: Session | null;
  status: SyncStatus;
  pending: number;
  /** Por página, `updatedAt` del último cambio llegado del servidor (para volver a abrirla). */
  remoteRev: Record<string, string>;
  setServer: (url: string) => void;
  setSession: (s: Session | null) => void;
};

export const useSyncStore = create<SyncState>()(
  persist(
    (set) => ({
      server: DEFAULT_SERVER,
      session: null,
      status: { state: 'off' },
      pending: 0,
      remoteRev: {},
      setServer: (server) => set({ server: server.trim().replace(/\/+$/, '') }),
      setSession: (session) =>
        set(session ? { session } : { session: null, status: { state: 'off' } }),
    }),
    {
      name: 'cuaderno-sync',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ server: s.server, session: s.session }),
    },
  ),
);
