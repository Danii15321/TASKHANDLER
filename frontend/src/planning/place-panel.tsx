"use client";

import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";

import type { Priority, TaskSummary } from "@/api/schemas";
import { createTaskInSlot, placeTask } from "@/planning/planning-actions";
import type { FreeSlot } from "@/planning/planning-grid";
import { PlanningPanel } from "@/planning/planning-panel";
import { SlotForm } from "@/planning/slot-form";
import { useDayAction, type DayActionDone } from "@/planning/use-day-action";
import { getBrowserSessionManager } from "@/session/browser-session";
import { loadTaskPage, taskErrorMessage, type DayDraft } from "@/tasks/task-actions";
import { DescriptionField, PriorityField, TitleField } from "@/tasks/task-fields";
import { formatDay, formatHour } from "@/tasks/task-format";
import { appendPage } from "@/tasks/task-list";

// Tâches proposées, chargées page par page comme dans la liste.
interface Choices {
  readonly items: readonly TaskSummary[];
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly error: string | undefined;
}

// Suites d'une action, traitées par l'écran de la grille.
interface PanelActions {
  readonly onDone: (result: DayActionDone) => void;
  readonly onStale: () => void;
}

// requires : `slot` est le créneau libre sélectionné dans la grille.
// assigns  : rien.
// ensures  : renvoie la valeur de départ des champs du créneau.
function slotDraft(slot: FreeSlot): DayDraft {
  return {
    day: slot.day,
    startHour: String(slot.hour),
    durationHours: String(slot.duration),
  };
}

// requires : `slot` est le créneau libre activé dans la grille.
// assigns  : crée ou place une tâche, selon le choix, à l'envoi.
// ensures  : propose d'abord de créer une tâche sur ce créneau, puis d'y placer une tâche
//            existante ; ces dernières ne sont chargées que si on les demande.
export function PlacePanel({
  slot,
  onDone,
  onStale,
  onClose,
}: PanelActions & { slot: FreeSlot; onClose: () => void }): ReactNode {
  const [existing, setExisting] = useState(false);
  return (
    <PlanningPanel
      title={`Placer une tâche, ${formatDay(slot.day)} à ${formatHour(slot.hour)}`}
      onClose={onClose}
    >
      <div role="group" aria-label="Tâche à placer" className="choice">
        <button
          type="button"
          className="secondary"
          aria-pressed={!existing}
          onClick={() => {
            setExisting(false);
          }}
        >
          Nouvelle tâche
        </button>
        <button
          type="button"
          className="secondary"
          aria-pressed={existing}
          onClick={() => {
            setExisting(true);
          }}
        >
          Tâche existante
        </button>
      </div>
      {existing ? (
        <ExistingTask slot={slot} onDone={onDone} onStale={onStale} />
      ) : (
        <NewTask slot={slot} onDone={onDone} onStale={onStale} />
      )}
      <p>
        <Link href="/tasks/new">Créer une tâche sur plusieurs jours</Link>
      </p>
    </PlanningPanel>
  );
}

// requires : `slot` est le créneau libre activé dans la grille.
// assigns  : crée la tâche, avec ce seul jour, à l'envoi.
// ensures  : affiche le titre, la description, la priorité et le créneau ; une erreur garde toute
//            la saisie.
function NewTask({ slot, onDone, onStale }: PanelActions & { slot: FreeSlot }): ReactNode {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const { pending, error, run } = useDayAction(onDone, onStale);
  const fields = error?.fields ?? {};

  return (
    <>
      {error === null ? null : (
        <p role="alert" className="message error">
          {error.message}
        </p>
      )}
      <SlotForm
        label="Créer une tâche"
        initial={slotDraft(slot)}
        error={fields.dayRows?.[0]}
        pending={pending}
        submitLabel="Créer la tâche"
        onSubmit={(draft) => {
          run(() =>
            createTaskInSlot(getBrowserSessionManager(), { title, description, priority }, draft),
          );
        }}
      >
        <TitleField value={title} onChange={setTitle} error={fields.title} />
        <DescriptionField
          value={description}
          onChange={setDescription}
          error={fields.description}
        />
        <PriorityField value={priority} onChange={setPriority} />
      </SlotForm>
    </>
  );
}

// requires : `slot` est le créneau libre activé dans la grille.
// assigns  : charge les tâches ; place la tâche choisie à l'envoi.
// ensures  : affiche le choix d'une tâche et de son créneau ; une erreur garde toute la saisie.
function ExistingTask({ slot, onDone, onStale }: PanelActions & { slot: FreeSlot }): ReactNode {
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
    <>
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
          initial={slotDraft(slot)}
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
    </>
  );
}
