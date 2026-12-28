"use client";

import { useRouter } from "next/navigation";
import { startTransition, useActionState, useRef, useState, type ReactNode } from "react";

import { MAX_TASK_DAYS, type Priority } from "@/api/schemas";
import { getBrowserSessionManager } from "@/session/browser-session";
import {
  INITIAL_TASK_FORM_STATE,
  submitCreateTask,
  type DayDraft,
  type TaskFormState,
} from "@/tasks/task-actions";
import { SlotFields, slotErrorId } from "@/tasks/slot-fields";
import { DescriptionField, PriorityField, TitleField } from "@/tasks/task-fields";
import { localDay } from "@/tasks/task-format";
import { TaskFormMessage } from "@/tasks/task-form-message";

// Ligne de jour du formulaire : la saisie, plus une clé stable pour React.
interface DayRow extends DayDraft {
  readonly key: number;
}

// Résultat d'un envoi, avec les clés des lignes envoyées : une erreur de ligne reste attachée à
// la bonne ligne même si l'utilisateur en retire une autre ensuite.
interface SubmitOutcome {
  readonly result: TaskFormState;
  readonly rowKeys: readonly number[];
}

// Contenu d'un envoi : la saisie complète au moment du clic.
interface SubmitInput {
  readonly title: string;
  readonly description: string;
  readonly priority: Priority;
  readonly rows: readonly DayRow[];
}

// Créneau proposé pour une nouvelle ligne : 9 h, une heure.
const DEFAULT_START_HOUR = "9";
const DEFAULT_DURATION = "1";

// requires : `key` est une clé encore jamais utilisée.
// assigns  : rien.
// ensures  : renvoie une ligne pour aujourd'hui, dans le fuseau local, au créneau par défaut.
function newRow(key: number): DayRow {
  return {
    key,
    day: localDay(new Date()),
    startHour: DEFAULT_START_HOUR,
    durationHours: DEFAULT_DURATION,
  };
}

// requires : rendu dans le navigateur, avec une session active.
// assigns  : crée la tâche à l'envoi, puis ouvre son détail.
// ensures  : affiche le formulaire de création ; la saisie est conservée après un échec, et
//            chaque erreur est annoncée à côté du champ ou de la ligne concernés.
export function NewTaskForm(): ReactNode {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [rows, setRows] = useState<readonly DayRow[]>(() => [newRow(0)]);
  const nextKey = useRef(1);
  const addButton = useRef<HTMLButtonElement>(null);

  const [outcome, submit, pending] = useActionState(
    async (_previous: SubmitOutcome, input: SubmitInput): Promise<SubmitOutcome> => {
      const result = await submitCreateTask(getBrowserSessionManager(), {
        title: input.title,
        description: input.description,
        priority: input.priority,
        days: input.rows,
      });
      if (result.status === "success") {
        // L'identifiant vient d'une réponse validée (UUID) : le chemin ne peut pas être détourné.
        router.push(`/tasks/${result.task.id}`);
      }
      return { result, rowKeys: input.rows.map((row) => row.key) };
    },
    { result: INITIAL_TASK_FORM_STATE, rowKeys: [] },
  );

  const fields = outcome.result.status === "error" ? outcome.result.fields : {};
  // Erreur de chaque ligne, retrouvée par sa clé.
  const rowErrors = new Map<number, string>();
  outcome.rowKeys.forEach((key, index) => {
    const error = fields.dayRows?.[index];
    if (error !== undefined) {
      rowErrors.set(key, error);
    }
  });

  // requires : `key` désigne une ligne affichée ; `change` les champs modifiés.
  // assigns  : met à jour la ligne dans l'état du formulaire.
  // ensures  : les autres lignes sont inchangées.
  const updateRow = (key: number, change: Partial<DayDraft>): void => {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(() => {
          submit({ title, description, priority, rows });
        });
      }}
    >
      <TaskFormMessage state={outcome.result} />
      <TitleField value={title} onChange={setTitle} error={fields.title} />
      <DescriptionField value={description} onChange={setDescription} error={fields.description} />
      <PriorityField value={priority} onChange={setPriority} />

      <fieldset className="days">
        <legend>
          Jours ({rows.length} sur {MAX_TASK_DAYS} au plus)
        </legend>
        {fields.days === undefined ? null : (
          <p role="alert" className="field-error">
            {fields.days}
          </p>
        )}
        {rows.map((row, index) => (
          <DayRowFields
            key={row.key}
            row={row}
            position={index + 1}
            error={rowErrors.get(row.key)}
            canRemove={rows.length > 1}
            onChange={(change) => {
              updateRow(row.key, change);
            }}
            onRemove={() => {
              setRows((current) => current.filter((other) => other.key !== row.key));
              // Le bouton cliqué disparaît : le focus revient sur « Ajouter un jour » au lieu
              // d'être perdu en haut de la page.
              addButton.current?.focus();
            }}
          />
        ))}
        <button
          ref={addButton}
          type="button"
          className="secondary"
          disabled={rows.length >= MAX_TASK_DAYS}
          onClick={() => {
            const key = nextKey.current;
            nextKey.current += 1;
            setRows((current) => [...current, newRow(key)]);
          }}
        >
          Ajouter un jour
        </button>
      </fieldset>

      <button type="submit" disabled={pending}>
        {pending ? "Création…" : "Créer la tâche"}
      </button>
    </form>
  );
}

// requires : `row` est une ligne du formulaire, `position` son rang à partir de 1.
// assigns  : rien ; chaque modification est transmise à `onChange`, le retrait à `onRemove`.
// ensures  : affiche le jour, l'heure de début et la durée d'une ligne, regroupés et libellés,
//            avec l'erreur de la ligne annoncée par chacun des trois champs.
function DayRowFields(props: {
  row: DayRow;
  position: number;
  error: string | undefined;
  canRemove: boolean;
  onChange: (change: Partial<DayDraft>) => void;
  onRemove: () => void;
}): ReactNode {
  const { row, position, error } = props;
  const base = `jour-${String(row.key)}`;

  return (
    <fieldset className="day-row">
      <legend>Jour {position}</legend>
      <SlotFields idBase={base} value={row} error={error} onChange={props.onChange} />
      <button
        type="button"
        className="secondary"
        disabled={!props.canRemove}
        onClick={props.onRemove}
      >
        Retirer le jour {position}
      </button>
      {error === undefined ? null : (
        <p id={slotErrorId(base)} className="field-error">
          {error}
        </p>
      )}
    </fieldset>
  );
}
