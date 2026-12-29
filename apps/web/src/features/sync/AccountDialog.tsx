import { useState } from 'react';
import { Modal } from '../../components/ui/Modal';
import { ApiError, AuthError, OfflineError } from '../../lib/sync/api';
import { signIn, signOut, syncNow } from '../../lib/sync/runtime';
import { useSyncStore } from '../../lib/sync/store';
import { statusText } from './status';

/** Cuenta y sincronización: entrar, crear cuenta, estado y cerrar sesión. */
export function AccountDialog({ onClose }: { onClose: () => void }) {
  const session = useSyncStore((s) => s.session);
  const server = useSyncStore((s) => s.server);
  const setServer = useSyncStore((s) => s.setServer);
  const status = useSyncStore((s) => s.status);
  const pending = useSyncStore((s) => s.pending);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (kind: 'login' | 'register') => {
    setBusy(true);
    setError(null);
    try {
      await signIn(kind, email, password);
      setPassword('');
    } catch (e) {
      setError(
        e instanceof OfflineError
          ? `No se pudo conectar con ${server}. Revisa la dirección del servidor y tu conexión.`
          : e instanceof ApiError || e instanceof AuthError
            ? e.message
            : 'No se pudo entrar.',
      );
    } finally {
      setBusy(false);
    }
  };

  if (session) {
    return (
      <Modal title="Cuenta" onClose={onClose}>
        <p>
          Sincronizando como <b>{session.email}</b> con {server}.
        </p>
        <p role="status">{statusText(status, pending)}</p>
        <div className="acts">
          <button
            type="button"
            onClick={() => {
              signOut();
              onClose();
            }}
          >
            Cerrar sesión
          </button>
          <button
            type="button"
            className="pri"
            disabled={status.state === 'syncing'}
            onClick={() => void syncNow()}
          >
            Sincronizar ahora
          </button>
        </div>
        <p className="hint">
          Al cerrar sesión tus notas se quedan en este dispositivo; los cambios nuevos se suben al
          volver a entrar.
        </p>
      </Modal>
    );
  }

  return (
    <Modal title="Sincronizar entre dispositivos" onClose={onClose}>
      <form
        className="account"
        onSubmit={(e) => {
          e.preventDefault();
          void submit('login');
        }}
      >
        <p>
          Entra con tu cuenta para tener las mismas notas en el PC y el celular. Sin cuenta, todo
          sigue funcionando en este dispositivo.
        </p>
        <label className="field">
          <span>Correo</span>
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Contraseña</span>
          <input
            type="password"
            autoComplete="current-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <details>
          <summary>Servidor</summary>
          <label className="field">
            <span>Dirección de la API</span>
            <input
              type="url"
              value={server}
              onChange={(e) => setServer(e.target.value)}
              placeholder="http://localhost:8000"
            />
          </label>
        </details>
        {error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}
        <div className="acts">
          <button
            type="button"
            disabled={busy || !email || password.length < 8}
            onClick={() => void submit('register')}
          >
            Crear cuenta
          </button>
          <button type="submit" className="pri" disabled={busy || !email || !password}>
            Entrar
          </button>
        </div>
      </form>
    </Modal>
  );
}
