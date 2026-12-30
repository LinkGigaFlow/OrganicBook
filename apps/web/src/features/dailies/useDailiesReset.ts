import { useEffect } from 'react';
import { DAILIES_ID, needsReset, resetPatch } from '../../lib/dailies';
import { db } from '../../lib/db';
import { pages } from '../../lib/pages';

/** Revisa si toca el reinicio diario: al abrir, cada minuto y al volver a la app. */
export async function checkDailiesReset(now = new Date()): Promise<boolean> {
  const p = await db.pages.get(DAILIES_ID);
  if (!p || p.kind !== 'dailies' || p.deletedAt || !needsReset(p, now)) return false;
  await pages.update(DAILIES_ID, resetPatch(p, now));
  return true;
}

export function useDailiesReset() {
  useEffect(() => {
    const check = () => void checkDailiesReset();
    check();
    const t = setInterval(check, 60_000);
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
}
