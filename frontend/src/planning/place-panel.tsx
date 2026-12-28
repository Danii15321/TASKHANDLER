"use client";

import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";

import type { TaskSummary } from "@/api/schemas";
import { placeTask } from "@/planning/planning-actions";
import { PlanningPanel } from "@/planning/planning-panel";
import { SlotForm } from "@/planning/slot-form";
import { useDayAction, type DayActionDone } from "@/planning/use-day-action";
import { getBrowserSessionManager } from "@/session/browser-session";
import { loadTaskPage, taskErrorMessage } from "@/tasks/task-actions";
import { formatDay, formatHour } from "@/tasks/task-format";
import { appendPage } from "@/tasks/task-list";

// Tâches proposées, chargées page par page comme dans la liste.
interface Choices {
  readonly items: readonly TaskSummary[];
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly error: string | undefined;
}

// requires : `day` et `hour` désignent l'heure libre activée dans la grille.
// assigns  : charge les tâches ; place la tâche choisie à l'envoi.
// ensures  : affiche le choix d'une tâche et de son créneau ; une erreur garde toute la saisie.
export function PlacePanel({
  day,
  hour,
  onDone,
  onStale,
  onClose,
}: {
  day: string;
  hour: number;
  onDone: (result: DayActionDone) => void;
  onStale: () => void;
  onClose: () => void;
}): ReactNode {
  const selectId = useId();
  const [taskId, setTaskId] = useState("");
  const [choices, setChoices] = useState<Choices>({
    items: [],
    nextCursor: null,
    loading: true,
    error: undefined,
  });
  const { pending, error, run } = useDayAction(onDone, onStale);

  useEffect(() => {
    const controller = new AbortController();
    loadTaskPage(getBrowserSessionManager(), null, controller.signal).then(
      (page) => {
        if (!controller.signal.aborted) {
          setChoices({
            items: page.items,
            nextCursor: page.next_cursor,
            loading: false,
            error: undefined,
          });
        }
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) {
          setChoices((current) => ({
            ...current,
            loading: false,
            error: taskErrorMessage(failure),
          }));
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, []);

  // requires : `cursor` vient de la dernière page reçue.
  // assigns  : ajoute la page suivante aux choix.
  // ensures  : en cas d'échec, les choix déjà chargés et la sélection sont conservés.
  const loadMore = async (cursor: string): Promise<void> => {
    setChoices((current) => ({ ...current, loading: true, error: undefined }));
    try {
      const page = await loadTaskPage(getBrowserSessionManager(), cursor);
      setChoices((current) => ({
        items: appendPage(current.items, page.items),
        nextCursor: page.next_cursor,
        loading: false,
        error: undefined,
      }));
    } catch (failure) {
      setChoices((current) => ({ ...current, loading: false, error: taskErrorMessage(failure) }));
    }
  };

  const { items, nextCursor, loading } = choices;
  return (
    <PlanningPanel
      title={`Placer une tâche, ${formatDay(day)} à ${formatHour(hour)}`}
      onClose={onClose}
    >
      {choices.error === undefined ? null : (
        <p role="alert" className="message error">
          {choices.error}
        </p>
      )}
      {loading && items.length === 0 ? <p role="status">Chargement des tâches…</p> : null}
      {!loading && choices.error === undefined && items.length === 0 ? (
        <p>Aucune tâche à placer pour l’instant.</p>
      ) : null}
      {items.length === 0 ? null : (
        <SlotForm
          label="Placer une tâche"
          initial={{ day, startHour: String(hour), durationHours: "1" }}
          error={error?.slot === true ? error.message : undefined}
          pending={pending}
          submitLabel="Placer"
          onSubmit={(draft) => {
            run(() => placeTask(getBrowserSessionManager(), taskId, draft));
          }}
        >
          {error === null || error.slot === true ? null : (
            <p role="alert" className="message error">
              {error.message}
            </p>
          )}
          <div className="field">
            <label htmlFor={selectId}>Tâche</label>
            <select
              id={selectId}
              value={taskId}
              onChange={(event) => {
                setTaskId(event.target.value);
              }}
            >
              <option value="">Choisissez une tâche</option>
              {/* Titres insérés comme du texte ; la valeur est un UUID validé par zod. */}
              {items.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.title}
                </option>
              ))}
            </select>
          </div>
          {nextCursor === null ? null : (
            <button
              type="button"
              className="secondary"
              aria-disabled={loading}
              onClick={() => {
                if (!loading) {
                  void loadMore(nextCursor);
                }
              }}
            >
              {loading ? "Chargement…" : "Proposer plus de tâches"}
            </button>
          )}
        </SlotForm>
      )}
      <p>
        <Link href="/tasks/new">Créer une nouvelle tâche</Link>
      </p>
    </PlanningPanel>
  );
}
