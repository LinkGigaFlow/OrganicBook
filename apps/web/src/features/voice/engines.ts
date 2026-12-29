import { SpeechRecognition as NativeSpeech } from '@capacitor-community/speech-recognition';
import { type ActiveRecording, RecorderError, startRecording } from './recorder';
import { type Dictation, type DictationHandlers, MSG } from './speech';

/**
 * Dictado nativo en las apps de Android e iOS (Capacitor): las vistas web de los celulares no
 * traen Web Speech API, así que se usa el reconocedor del sistema (SpeechRecognizer en Android,
 * SFSpeechRecognizer en iOS). Pide el permiso de micrófono y de reconocimiento la primera vez.
 */
export function startNativeDictation(lang: string, h: DictationHandlers): Dictation {
  let stopped = false;
  let last = '';
  let restarts = 0;
  const handles: { remove: () => Promise<void> }[] = [];

  const finish = () => {
    if (stopped) return;
    stopped = true;
    h.onInterim('');
    void Promise.all(handles.map((x) => x.remove()));
    h.onEnd();
  };

  /** Lo provisional pasa a final cuando el sistema corta la escucha (pausa al hablar). */
  const commit = () => {
    const t = last.trim();
    last = '';
    h.onInterim('');
    if (t) h.onFinal(t);
  };

  const listen = async () => {
    await NativeSpeech.start({ language: lang, partialResults: true, popup: false, maxResults: 1 });
  };

  void (async () => {
    try {
      const { available } = await NativeSpeech.available();
      if (!available) {
        h.onError('Este dispositivo no tiene reconocimiento de voz disponible.', true);
        return finish();
      }
      const perm = await NativeSpeech.requestPermissions();
      if (perm.speechRecognition !== 'granted') {
        h.onError(MSG.blocked, true);
        return finish();
      }
      handles.push(
        await NativeSpeech.addListener('partialResults', (d) => {
          restarts = 0;
          last = d.matches?.[0] ?? '';
          h.onInterim(last);
        }),
        await NativeSpeech.addListener('listeningState', (d) => {
          if (d.status !== 'stopped') return;
          commit();
          // Escucha continua: el sistema corta tras un silencio y se vuelve a empezar.
          if (!stopped && restarts++ < 20) void listen().catch(() => finish());
          else finish();
        }),
      );
      if (!stopped) await listen();
    } catch (e) {
      h.onError(e instanceof Error ? e.message : MSG.failed, true);
      finish();
    }
  })();

  return {
    stop: () => {
      if (stopped) return;
      commit();
      stopped = true;
      void NativeSpeech.stop().catch(() => {});
      void Promise.all(handles.map((x) => x.remove()));
      h.onEnd();
    },
  };
}

/**
 * Dictado con el servidor (Whisper) donde no hay reconocimiento en el sistema: la app de
 * escritorio (WebView2, WKWebView y WebKitGTK no traen Web Speech API) o navegadores sin él.
 * Graba mientras está activo y, al detener, sube el audio y escribe la transcripción.
 */
export function startServerDictation(
  lang: string,
  h: DictationHandlers,
  transcribe: (audio: Blob, lang: string) => Promise<string>,
): Dictation {
  let rec: ActiveRecording | null = null;
  let stopped = false;
  h.onInterim('Grabando… el texto aparece al detener');

  void startRecording()
    .then((r) => {
      rec = r;
      if (stopped) void finishRecording();
    })
    .catch((e: unknown) => {
      h.onError(e instanceof RecorderError ? e.message : MSG.failed, true);
      stopped = true;
      h.onInterim('');
      h.onEnd();
    });

  const finishRecording = async () => {
    if (!rec) return;
    const r = rec;
    rec = null;
    h.onInterim('Transcribiendo…');
    try {
      const out = await r.stop();
      const text = out.blob.size ? await transcribe(out.blob, lang) : '';
      if (text.trim()) h.onFinal(text.trim());
      else h.onError('No se reconoció texto en la grabación.', false);
    } catch (e) {
      h.onError(e instanceof Error ? e.message : 'No se pudo transcribir.', false);
    } finally {
      h.onInterim('');
      h.onEnd();
    }
  };

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (rec) void finishRecording();
    },
  };
}
