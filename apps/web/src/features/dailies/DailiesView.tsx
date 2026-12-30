import type { DailiesPage, DailyTask } from '@cuaderno/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { Modal } from '../../components/ui/Modal';
import { Seg } from '../../components/ui/Seg';
import { IconClose, IconRefresh } from '../../components/ui/icons';
import { toast } from '../../components/ui/toast-store';
import { DAILIES_ID, describeNext, isResetTime, resetPatch } from '../../lib/dailies';
import { db } from '../../lib/db';
import { dayTitle, dayKey } from '../../lib/diary';
import { pages } from '../../lib/pages';
import { uid } from '../../lib/text';

const save = (patch: Partial<DailiesPage>) => pages.update(DAILIES_ID, patch);

/** Tareas diarias: lista con casillas que se reinicia cada día a la hora elegida. */
export function DailiesView() {
  const doc = useLiveQuery(() => db.pages.get(DAILIES_ID), []);
  useEffect(() => {
    void pages.ensureDailies();
  }, []);
  if (!doc || doc.kind !== 'dailies' || doc.deletedAt) {
    return <div className="loading" aria-busy="true" />;
  }
  return <Dailies doc={doc} />;
}

function Dailies({ doc }: { doc: DailiesPage }) {
  const [draft, setDraft] = useState('');
  const [confirm, setConfirm] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Cambios que se ven al instante, mientras se guardan (la casilla no espera a la base).
  // Mientras haya guardados pendientes manda la copia local; así marcar o agregar varias
  // tareas seguidas nunca parte de una lista vieja.
  const [local, setLocal] = useState<DailyTask[] | null>(null);
  const latest = useRef<DailyTask[] | null>(null);
  const pending = useRef(0);
  const tasks = local ?? doc.tasks;
  const done = tasks.filter((t) => t.done).length;
  const all = tasks.length > 0 && done === tasks.length;
  const now = new Date();

  const setTasks = (fn: (t: DailyTask[]) => DailyTask[]) => {
    const next = fn(latest.current ?? doc.tasks);
    latest.current = next;
    setLocal(next);
    pending.current++;
    void save({ tasks: next }).finally(() => {
      if (--pending.current === 0) {
        latest.current = null;
        setLocal(null);
      }
    });
  };
  const add = () => {
    const text = draft.trim();
    if (!text) return;
    setTasks((t) => [...t, { id: uid(), text, done: false }]);
    setDraft('');
    input.current?.focus();
  };
  const resetNow = () => {
    setConfirm(false);
    void save(resetPatch(doc, new Date()));
    toast(doc.resetMode === 'clear' ? 'Lista vaciada' : 'Tareas desmarcadas');
  };

  return (
    <section className="dailies" aria-label="Tareas diarias">
      <header className="dl-head">
        <h1>Tareas diarias</h1>
        <p className="dl-date">{dayTitle(dayKey(now))}</p>
        {tasks.length ? (
          <div className="dl-progress">
            <div
              className="bar"
              role="progressbar"
              aria-label="Tareas completadas"
              aria-valuemin={0}
              aria-valuemax={tasks.length}
              aria-valuenow={done}
            >
              <i style={{ width: `${(done / tasks.length) * 100}%` }} />
            </div>
            <span>
              {done} de {tasks.length}
            </span>
          </div>
        ) : null}
      </header>

      {!doc.resetAt ? (
        <div className="dl-banner" role="note">
          <b>Elige a qué hora se reinician tus tareas.</b> Cada día, a esa hora, la lista vuelve a
          empezar. Puedes cambiarla cuando quieras más abajo.
          <ResetTime key="none" value={null} />
        </div>
      ) : null}

      {all ? <p className="dl-done">¡Todo listo por hoy! 🎉</p> : null}

      <ul className="dl-list" aria-label="Tareas de hoy">
        {tasks.map((t, i) => (
          <li key={t.id} className={t.done ? 'done' : undefined}>
            <label className="dl-ck ck-hit">
              <input
                className="ck"
                type="checkbox"
                checked={t.done}
                aria-label={`Hecha: ${t.text}`}
                onChange={(e) =>
                  setTasks((list) =>
                    list.map((x) => (x.id === t.id ? { ...x, done: e.target.checked } : x)),
                  )
                }
              />
            </label>
            <TaskText
              key={t.text}
              text={t.text}
              index={i}
              onChange={(text) =>
                setTasks((list) => list.map((x) => (x.id === t.id ? { ...x, text } : x)))
              }
            />
            <button
              type="button"
              className="dl-del"
              aria-label={`Quitar la tarea ${t.text}`}
              onClick={() => setTasks((list) => list.filter((x) => x.id !== t.id))}
            >
              <IconClose />
            </button>
          </li>
        ))}
      </ul>

      <form
        className="dl-add"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          ref={input}
          type="text"
          value={draft}
          maxLength={300}
          placeholder={tasks.length ? 'Otra tarea…' : 'Ej.: estudiar, lavar la loza, lavar la ropa'}
          aria-label="Nueva tarea"
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" className="btn pri" disabled={!draft.trim()}>
          Agregar
        </button>
      </form>

      <div className="dl-settings">
        <h2>Reinicio diario</h2>
        <div className="dl-row">
          <span>Hora</span>
          <ResetTime key={doc.resetAt ?? ''} value={doc.resetAt} />
        </div>
        <div className="dl-row">
          <span>Al reiniciar</span>
          <Seg
            label="Qué hacer al reiniciar"
            value={doc.resetMode}
            options={[
              ['uncheck', 'Desmarcar tareas'],
              ['clear', 'Borrar la lista'],
            ]}
            onChange={(resetMode) => void save({ resetMode })}
          />
        </div>
        <p className="hint">
          {doc.resetAt
            ? `Próximo reinicio: ${describeNext(now, doc.resetAt).toLowerCase()}.`
            : 'Sin hora elegida, la lista solo se reinicia cuando tú lo pidas.'}
          {doc.resetMode === 'uncheck'
            ? ' Las tareas se mantienen y solo se quitan las marcas.'
            : ' La lista queda vacía para escribir la del día siguiente.'}
        </p>
        <button
          type="button"
          className="btn"
          disabled={!tasks.length}
          onClick={() => (doc.resetMode === 'clear' ? setConfirm(true) : resetNow())}
        >
          <IconRefresh />
          Reiniciar ahora
        </button>
      </div>

      {confirm ? (
        <Modal title="¿Borrar la lista?" onClose={() => setConfirm(false)}>
          <p>Se quitarán las {tasks.length} tareas de hoy. No se puede deshacer.</p>
          <div className="acts">
            <button type="button" data-autofocus onClick={() => setConfirm(false)}>
              Cancelar
            </button>
            <button type="button" className="del" onClick={resetNow}>
              Borrar
            </button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}

/** Hora del reinicio (`HH:MM`). Se guarda al terminar de elegirla. */
function ResetTime({ value }: { value: string | null }) {
  const [v, setV] = useState(value ?? '');
  const saved = useRef(value ?? '');
  const commit = (next: string) => {
    if (next === saved.current || (next && !isResetTime(next))) return;
    saved.current = next;
    // Al elegir la hora por primera vez, lo de hoy no se reinicia de inmediato.
    void save(
      value
        ? { resetAt: next || null }
        : { resetAt: next || null, lastReset: new Date().toISOString() },
    );
    if (!value && next) toast(`Tus tareas se reiniciarán cada día a las ${next}`);
  };
  return (
    <input
      type="time"
      className="dl-time"
      value={v}
      aria-label="Hora del reinicio diario"
      onChange={(e) => {
        setV(e.target.value);
        // En el celular el selector entrega la hora completa de una vez.
        if (isResetTime(e.target.value)) commit(e.target.value);
      }}
      onBlur={() => commit(v)}
    />
  );
}

/** Texto de una tarea, editable en su lugar. */
function TaskText({
  text,
  index,
  onChange,
}: {
  text: string;
  index: number;
  onChange: (t: string) => void;
}) {
  const [v, setV] = useState(text);
  const commit = () => {
    const t = v.trim();
    if (!t) setV(text);
    else if (t !== text) onChange(t);
  };
  return (
    <input
      type="text"
      className="dl-text"
      value={v}
      maxLength={300}
      aria-label={`Tarea ${index + 1}`}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setV(text);
          e.currentTarget.blur();
        }
      }}
    />
  );
}
