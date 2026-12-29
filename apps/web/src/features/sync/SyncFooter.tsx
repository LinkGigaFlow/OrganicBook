import { useEffect, useState } from 'react';
import { useSyncStore } from '../../lib/sync/store';
import { AccountDialog } from './AccountDialog';
import { statusText } from './status';

/** Pie de la barra lateral: estado de la sincronización; al tocarlo, la cuenta. */
export function SyncFooter() {
  const session = useSyncStore((s) => s.session);
  const status = useSyncStore((s) => s.status);
  const pending = useSyncStore((s) => s.pending);
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);

  // "Sincronizado hace X" se actualiza solo.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  const dot =
    status.state === 'ok'
      ? 'ok'
      : status.state === 'offline' || status.state === 'syncing'
        ? 'wait'
        : status.state === 'off'
          ? 'off'
          : 'bad';

  return (
    <>
      <button
        type="button"
        className="side-foot sync"
        aria-label={`${session ? 'Cuenta' : 'Sincronizar'}: ${statusText(status, pending)}`}
        onClick={() => setOpen(true)}
      >
        <i className={`dot ${dot}`} aria-hidden="true" />
        <span>
          <b>{session ? session.email : 'Sincronizar'}</b>
          <small>{statusText(status, pending)}</small>
        </span>
      </button>
      {open ? <AccountDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
