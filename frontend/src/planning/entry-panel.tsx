"use client";

import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";

import {
  DayStatusSchema,
  type DayStatus,
  type PlanningEntry,
  type TaskDayRead,
  type TaskRead,
} from "@/api/schemas";
import { changeDayStatus, moveTaskDay, removeTaskDay } from "@/planning/planning-actions";
import { PlanningPanel } from "@/planning/planning-panel";
import { SlotForm } from "@/planning/slot-form";
import { useDayAction, type DayActionDone } from "@/planning/use-day-action";
import { getBrowserSessionManager } from "@/session/browser-session";
import { loadTask, taskErrorMessage } from "@/tasks/task-actions";
import { formatDay, formatSlot, PRIORITY_LABELS, STATUS_LABELS } from "@/tasks/task-format";

// État du chargement de la tâche ouverte.
type EntryState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "ready"; readonly task: TaskRead };

// Propriétés communes au panneau et à ses commandes.
interface PanelActions {
  readonly onDone: (result: DayActionDone) => void;
  readonly onStale: () => void;
}

// requires : `entry` est la case activée dans la grille.
// assigns  : charge la tâche complète, description comprise.
// ensures  : affiche la description, absente de la grille, et les commandes du jour. Une tâche
//            disparue entre-temps s'annonce « introuvable ».
export function EntryPanel({
  entry,
  onDone,
  onStale,
  onClose,
}: PanelActions & { entry: PlanningEntry; onClose: () => void }): ReactNode {
  const [state, setState] = useState<EntryState>({ status: "loading" });
  // Augmente à chaque relecture demandée : après un échec, la tâche a pu changer elle aussi.
  const [version, setVersion] = useState(0);
  const taskId = entry.task_id;

  useEffect(() => {
    const controller = new AbortController();
    loadTask(getBrowserSessionManager(), taskId, controller.signal).then(
      (task) => {
        if (!controller.signal.aborted) {
          setState({ status: "ready", task });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: "error", message: taskErrorMessage(error) });
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [taskId, version]);

  return (
    <PlanningPanel title={entry.title} onClose={onClose}>
      {state.status === "loading" ? <p role="status">Chargement de la tâche…</p> : null}
      {state.status === "error" ? (
        <p role="alert" className="message error">
          {state.message}
        </p>
      ) : null}
      {state.status === "ready" ? (
        <EntryDetail
          task={state.task}
          day={entry.day}
          onDone={onDone}
          onStale={() => {
            setVersion((current) => current + 1);
            onStale();
          }}
        />
      ) : null}
    </PlanningPanel>
  );
}

// requires : `task` vient d'une réponse validée de l'API ; `day` est le jour ouvert.
// assigns  : modifie le jour selon la commande choisie.
// ensures  : affiche la tâche comme du texte brut et, si le jour existe toujours, ses commandes.
//            Le message d'une action échouée reste affiché après la relecture de la tâche.
function EntryDetail({
  task,
  day,
  onDone,
  onStale,
}: PanelActions & { task: TaskRead; day: string }): ReactNode {
  const { pending, error, run } = useDayAction(onDone, onStale);
  const planned = task.days.find((candidate) => candidate.day === day);

  return (
    <>
      {error === null || error.slot === true ? null : (
        <p role="alert" className="message error">
          {error.message}
        </p>
      )}
      <dl className="task-facts">
        <dt>Créneau</dt>
        <dd>
          {formatDay(day)}
          {planned === undefined
            ? " (retiré)"
            : `, ${formatSlot(planned.start_hour, planned.duration_hours)}`}
        </dd>
        <dt>Priorité</dt>
        <dd>{PRIORITY_LABELS[task.priority]}</dd>
      </dl>
      <h3>Description</h3>
      {/* Texte brut échappé par React, comme dans le détail de la tâche. */}
      <p className="task-description">{task.description}</p>
      <p>
        <Link href={`/tasks/${task.id}`}>Ouvrir la tâche</Link>
      </p>
      {planned === undefined ? (
        <p>Cette tâche n’est plus planifiée ce jour-là.</p>
      ) : (
        <>
          <h3>Statut</h3>
          <StatusForm
            current={planned.status}
            pending={pending}
            onSubmit={(status) => {
              run(() =>
                changeDayStatus(
                  getBrowserSessionManager(),
                  { taskId: task.id, day },
                  planned,
                  status,
                ),
              );
            }}
          />
          <h3>Déplacer</h3>
          <SlotForm
            label="Déplacer la tâche"
            initial={{
              day,
              startHour: String(planned.start_hour),
              durationHours: String(planned.duration_hours),
            }}
            error={error?.slot === true ? error.message : undefined}
            pending={pending}
            submitLabel="Déplacer"
            onSubmit={(draft) => {
              run(() =>
                moveTaskDay(getBrowserSessionManager(), { taskId: task.id, day }, planned, draft),
              );
            }}
          >
            <p className="hint">
              Déplacée à un autre jour, la tâche y redevient « {STATUS_LABELS.todo.toLowerCase()} ».
            </p>
          </SlotForm>
          <h3>Retirer</h3>
          <RemoveControl
            planned={planned}
            onlyDay={task.days.length === 1}
            pending={pending}
            onRemove={() => {
              run(() =>
                removeTaskDay(
                  getBrowserSessionManager(),
                  { taskId: task.id, day },
                  planned.start_hour,
                ),
              );
            }}
          />
        </>
      )}
    </>
  );
}

// requires : `current` est le statut enregistré.
// assigns  : rien ; le choix est transmis à `onSubmit`.
// ensures  : affiche les statuts et un bouton d'enregistrement. Rien ne part au simple changement
//            de valeur : au clavier, parcourir la liste enverrait une écriture par option.
function StatusForm({
  current,
  pending,
  onSubmit,
}: {
  current: DayStatus;
  pending: boolean;
  onSubmit: (status: DayStatus) => void;
}): ReactNode {
  const id = useId();
  const [status, setStatus] = useState<DayStatus>(current);
  return (
    <form
      aria-label="Changer le statut"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(status);
      }}
    >
      <div className="field">
        <label htmlFor={id}>Statut ce jour-là</label>
        <select
          id={id}
          value={status}
          onChange={(event) => {
            // Une option injectée par l'outil de développement n'est jamais retenue.
            const parsed = DayStatusSchema.safeParse(event.target.value);
            if (parsed.success) {
              setStatus(parsed.data);
            }
          }}
        >
          {DayStatusSchema.options.map((option) => (
            <option key={option} value={option}>
              {STATUS_LABELS[option]}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" aria-disabled={pending}>
        Enregistrer le statut
      </button>
    </form>
  );
}

// requires : `planned` est le jour ouvert ; `onlyDay` est vrai si la tâche n'en a pas d'autre.
// assigns  : rien ; le retrait est transmis à `onRemove`.
// ensures  : affiche le bouton de retrait, ou l'explication quand l'API le refuserait.
function RemoveControl({
  planned,
  onlyDay,
  pending,
  onRemove,
}: {
  planned: TaskDayRead;
  onlyDay: boolean;
  pending: boolean;
  onRemove: () => void;
}): ReactNode {
  if (onlyDay) {
    return (
      <p className="hint">
        C’est le seul jour de cette tâche : déplacez-la, ou supprimez la tâche depuis son détail.
      </p>
    );
  }
  return (
    <button type="button" className="danger" aria-disabled={pending} onClick={onRemove}>
      Retirer du {formatDay(planned.day)}
    </button>
  );
}
