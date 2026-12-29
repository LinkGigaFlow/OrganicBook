import { create } from 'zustand';
import { useAppStore } from '../../app/store';
import { toast } from '../../components/ui/toast-store';
import { platform } from '../../lib/platform';
import { apiFor } from '../../lib/sync/runtime';
import { useSyncStore } from '../../lib/sync/store';
import { uid } from '../../lib/text';
import { startNativeDictation, startServerDictation } from './engines';
import {
  type Dictation,
  type DictationHandlers,
  MSG,
  speechSupported,
  startDictation,
} from './speech';

/**
 * Motor de dictado según dónde corre la app:
 * - Android e iOS (Capacitor): reconocedor nativo del sistema.
 * - Navegador con Web Speech API (Chrome, Edge, Safari): reconocimiento continuo.
 * - Escritorio (Tauri) y navegadores sin Web Speech: grabar y transcribir con el servidor.
 */
function chooseEngine(lang: string, h: DictationHandlers): Dictation | null {
  const where = platform();
  if (where === 'android' || where === 'ios') return startNativeDictation(lang, h);
  if (speechSupported() && where === 'web') return startDictation(lang, h);
  if (useSyncStore.getState().session) {
    return startServerDictation(lang, h, async (audio, l) => {
      const api = apiFor();
      const id = uid();
      await api.uploadFile(id, audio);
      return api.transcribe(id, l);
    });
  }
  h.onError(where === 'desktop' ? MSG.desktopNeedsServer : MSG.unsupported, true);
  return null;
}

/** Dónde va el texto final: lo registra el editor de la página abierta. */
type Target = (text: string) => void;
let target: Target | null = null;
let session: Dictation | null = null;

type DictationState = {
  active: boolean;
  /** Texto provisional que se muestra en la burbuja. */
  interim: string;
};

export const useDictation = create<DictationState>()(() => ({ active: false, interim: '' }));

/** El editor activo recibe el texto dictado. Si se va (cambio de página), el dictado se detiene. */
export function registerDictationTarget(fn: Target): () => void {
  target = fn;
  return () => {
    if (target !== fn) return;
    target = null;
    stopDictation();
  };
}

export function startDictationNow(): boolean {
  if (session) return true;
  if (!target) {
    toast('Abre una página o una nota de texto para dictar en ella.');
    return false;
  }
  const lang = useAppStore.getState().settings.lang;
  useDictation.setState({ active: true, interim: '' });
  const handlers: DictationHandlers = {
    onInterim: (interim) => useDictation.setState({ interim }),
    onFinal: (text) => target?.(text),
    onError: (message) => toast(message),
    onEnd: () => {
      session = null;
      useDictation.setState({ active: false, interim: '' });
    },
  };
  session = chooseEngine(lang, handlers);
  if (!session) useDictation.setState({ active: false, interim: '' });
  return !!session;
}

export function stopDictation() {
  session?.stop();
  session = null;
  useDictation.setState({ active: false, interim: '' });
}

export function toggleDictation() {
  if (session) stopDictation();
  else startDictationNow();
}

/** Cambia el idioma; si se está dictando, reinicia la escucha en el idioma nuevo. */
export function setDictationLang(
  lang: ReturnType<typeof useAppStore.getState>['settings']['lang'],
) {
  useAppStore.getState().updateSettings({ lang });
  if (session) {
    stopDictation();
    startDictationNow();
  }
}
