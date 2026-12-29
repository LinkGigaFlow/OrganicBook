import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (d: unknown) => void;
const native = vi.hoisted(() => {
  const listeners: Record<string, Listener> = {};
  return {
    listeners,
    available: vi.fn(async () => ({ available: true })),
    requestPermissions: vi.fn(async () => ({ speechRecognition: 'granted' })),
    start: vi.fn(async () => ({})),
    stop: vi.fn(async () => {}),
    addListener: vi.fn(async (name: string, fn: Listener) => {
      listeners[name] = fn;
      return { remove: async () => void delete listeners[name] };
    }),
  };
});
vi.mock('@capacitor-community/speech-recognition', () => ({ SpeechRecognition: native }));

const recorder = vi.hoisted(() => ({ startRecording: vi.fn() }));
vi.mock('./recorder', async (orig) => ({
  ...(await orig<typeof import('./recorder')>()),
  startRecording: recorder.startRecording,
}));

import { startNativeDictation, startServerDictation } from './engines';
import { MSG } from './speech';

const handlers = () => ({
  onInterim: vi.fn(),
  onFinal: vi.fn(),
  onError: vi.fn(),
  onEnd: vi.fn(),
});
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('dictado nativo (Android e iOS)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    native.available.mockResolvedValue({ available: true });
    native.requestPermissions.mockResolvedValue({ speechRecognition: 'granted' });
  });

  it('pide el permiso, escucha en el idioma elegido y muestra lo provisional', async () => {
    const h = handlers();
    const d = startNativeDictation('es-CL', h);
    await flush();
    expect(native.requestPermissions).toHaveBeenCalled();
    expect(native.start).toHaveBeenCalledWith({
      language: 'es-CL',
      partialResults: true,
      popup: false,
      maxResults: 1,
    });
    native.listeners.partialResults!({ matches: ['hola qué tal'] });
    expect(h.onInterim).toHaveBeenLastCalledWith('hola qué tal');
    // El sistema corta tras una pausa: lo provisional pasa a final y vuelve a escuchar.
    native.listeners.listeningState!({ status: 'stopped' });
    await flush();
    expect(h.onFinal).toHaveBeenCalledWith('hola qué tal');
    expect(native.start).toHaveBeenCalledTimes(2);
    d.stop();
    expect(native.stop).toHaveBeenCalled();
    expect(h.onEnd).toHaveBeenCalledTimes(1);
  });

  it('al detener, lo provisional se escribe', async () => {
    const h = handlers();
    const d = startNativeDictation('es-MX', h);
    await flush();
    native.listeners.partialResults!({ matches: ['última frase'] });
    d.stop();
    expect(h.onFinal).toHaveBeenCalledWith('última frase');
  });

  it('permiso negado: mensaje claro y se detiene', async () => {
    native.requestPermissions.mockResolvedValue({ speechRecognition: 'denied' });
    const h = handlers();
    startNativeDictation('es-CL', h);
    await flush();
    await flush();
    expect(h.onError).toHaveBeenCalledWith(MSG.blocked, true);
    expect(h.onEnd).toHaveBeenCalled();
    expect(native.start).not.toHaveBeenCalled();
  });

  it('sin reconocedor en el dispositivo', async () => {
    native.available.mockResolvedValue({ available: false });
    const h = handlers();
    startNativeDictation('es-CL', h);
    await flush();
    expect(h.onError).toHaveBeenCalledWith(expect.stringContaining('reconocimiento de voz'), true);
  });
});

describe('dictado con el servidor (escritorio)', () => {
  afterEach(() => vi.clearAllMocks());

  it('graba, y al detener escribe lo que transcribe el servidor', async () => {
    const blob = new Blob(['audio'], { type: 'audio/webm' });
    recorder.startRecording.mockResolvedValue({
      startedAt: 0,
      stop: vi.fn(async () => ({ blob, mime: 'audio/webm', dur: 2 })),
      cancel: vi.fn(),
    });
    const transcribe = vi.fn(async () => 'texto de Whisper');
    const h = handlers();
    const d = startServerDictation('es-CL', h, transcribe);
    expect(h.onInterim).toHaveBeenCalledWith('Grabando… el texto aparece al detener');
    await flush();
    d.stop();
    await flush();
    await flush();
    expect(transcribe).toHaveBeenCalledWith(blob, 'es-CL');
    expect(h.onFinal).toHaveBeenCalledWith('texto de Whisper');
    expect(h.onEnd).toHaveBeenCalledTimes(1);
  });

  it('micrófono bloqueado: avisa y termina', async () => {
    const { RecorderError } = await import('./recorder');
    recorder.startRecording.mockRejectedValue(new RecorderError(MSG.blocked, 'blocked'));
    const h = handlers();
    startServerDictation('es-CL', h, vi.fn());
    await flush();
    expect(h.onError).toHaveBeenCalledWith(MSG.blocked, true);
    expect(h.onEnd).toHaveBeenCalled();
  });
});
