"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { Priority, TaskRead } from "@/api/schemas";
import { getBrowserSessionManager } from "@/session/browser-session";
import {
  deleteTask,
  INITIAL_TASK_FORM_STATE,
  isNotFound,
  loadTask,
  submitUpdateTask,
  TASK_MESSAGES,
  taskErrorMessage,
  type TaskEdit,
  type TaskFormState,
} from "@/tasks/task-actions";
import { DescriptionField, PriorityField, TitleField } from "@/tasks/task-fields";
import {
  formatDay,
  formatSlot,
  formatTimestamp,
  PRIORITY_LABELS,
  STATUS_LABELS,
} from "@/tasks/task-format";
import { TaskFormMessage } from "@/tasks/task-form-message";

// Page de la liste, où l'on revient après une suppression.
export const TASK_LIST_PATH = "/tasks";
// Annonce faite après une modification enregistrée.
export const TASK_SAVED_MESSAGE = "Modifications enregistrées.";

// État du chargement de la tâche.
type DetailState =
  | { readonly status: "loading" }
  | { readonly status: "not_found" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "ready"; readonly task: TaskRead };

// requires : rendu dans le navigateur, avec une session active ; `taskId` vient de l'adresse.
// assigns  : charge la tâche depuis l'API.
// ensures  : affiche la tâche, ou « introuvable » si elle n'existe pas ou appartient à un autre
//            utilisateur (l'API répond `404` dans les deux cas, et l'écran ne distingue rien de
//            plus). Un identifiant mal formé ne provoque aucune requête.
export function TaskDetail({ taskId }: { taskId: string }): ReactNode {
  const [state, setState] = useState<DetailState>({ status: "loading" });

  useEffect(() => {
    // Interrompue au démontage, ou si l'adresse change de tâche.
    const controller = new AbortController();
    loadTask(getBrowserSessionManager(), taskId, controller.signal).then(
      (task) => {
        // Réponse arrivée après l'annulation (autre tâche, démontage) : ignorée.
        if (!controller.signal.aborted) {
          setState({ status: "ready", task });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState(
            isNotFound(error)
              ? { status: "not_found" }
              : { status: "error", message: taskErrorMessage(error) },
          );
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [taskId]);

  switch (state.status) {
    case "loading":
      return <p role="status">Chargement de la tâche…</p>;
    case "not_found":
      return <NotFoundMessage />;
    case "error":
      return (
        <p role="alert" className="message error">
          {state.message}
        </p>
      );
    case "ready":
      return (
        <TaskView
          task={state.task}
          onChanged={(task) => {
            setState({ status: "ready", task });
          }}
        />
      );
  }
}

// requires : rien.
// assigns  : rien (composant sans effet de bord).
// ensures  : affiche le message « introuvable » unique et un lien vers la liste.
function NotFoundMessage(): ReactNode {
  return (
    <>
      <p role="alert" className="message error">
        {TASK_MESSAGES.notFound}
      </p>
      <p>
        <Link href={TASK_LIST_PATH}>Retour à mes tâches</Link>
      </p>
    </>
  );
}

// requires : `task` vient d'une réponse validée de l'API.
// assigns  : rien ; une modification enregistrée est transmise à `onChanged`.
// ensures  : affiche la tâche, titre et description comme du texte brut, avec ses jours, et
//            les commandes de modification et de suppression.
function TaskView({
  task,
  onChanged,
}: {
  task: TaskRead;
  onChanged: (task: TaskRead) => void;
}): ReactNode {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  // Vrai quand le formulaire vient de se fermer : le focus doit revenir sur « Modifier ».
  const returnFocus = useRef(false);

  useEffect(() => {
    if (!editing && returnFocus.current) {
      returnFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing]);

  if (editing) {
    return (
      <TaskEditForm
        task={task}
        onSaved={(updated) => {
          onChanged(updated);
          setSaved(true);
          returnFocus.current = true;
          setEditing(false);
        }}
        onCancel={() => {
          returnFocus.current = true;
          setEditing(false);
        }}
      />
    );
  }

  return (
    <article className="task-detail">
      <p>
        <Link href={TASK_LIST_PATH}>Retour à mes tâches</Link>
      </p>
      {saved ? (
        <p role="status" className="message success">
          {TASK_SAVED_MESSAGE}
        </p>
      ) : null}
      {/* Titre et description sont insérés comme du texte : React les échappe. Aucun rendu
          HTML ni Markdown, aucun lien rendu cliquable. */}
      <h2 className="task-title">{task.title}</h2>
      <dl className="task-facts">
        <dt>Priorité</dt>
        <dd>{PRIORITY_LABELS[task.priority]}</dd>
        <dt>Créée le</dt>
        <dd>{formatTimestamp(task.created_at)}</dd>
        <dt>Modifiée le</dt>
        <dd>{formatTimestamp(task.updated_at)}</dd>
      </dl>
      <h3>Description</h3>
      <p className="task-description">{task.description}</p>
      <h3>Jours</h3>
      <DaysTable task={task} />
      <div className="actions">
        <button
          ref={editButton}
          type="button"
          onClick={() => {
            setSaved(false);
            setEditing(true);
          }}
        >
          Modifier
        </button>
        <DeleteControl task={task} />
      </div>
    </article>
  );
}

// requires : `task` vient d'une réponse validée de l'API.
// assigns  : rien (composant sans effet de bord).
// ensures  : affiche les jours de la tâche dans un tableau à en-têtes, lisible par un lecteur
//            d'écran ; un message s'il n'y en a aucun.
function DaysTable({ task }: { task: TaskRead }): ReactNode {
  if (task.days.length === 0) {
    return <p>Aucun jour planifié.</p>;
  }
  return (
    <table className="task-days">
      <thead>
        <tr>
          <th scope="col">Jour</th>
          <th scope="col">Créneau</th>
          <th scope="col">Statut</th>
        </tr>
      </thead>
      <tbody>
        {task.days.map((day) => (
          <tr key={day.day}>
            <td>{formatDay(day.day)}</td>
            <td>{formatSlot(day.start_hour, day.duration_hours)}</td>
            <td>{STATUS_LABELS[day.status]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// requires : `task` vient d'une réponse validée de l'API.
// assigns  : modifie la tâche à l'envoi ; transmet le résultat à `onSaved`.
// ensures  : affiche le formulaire prérempli ; seuls les champs changés sont envoyés, et la
//            saisie est conservée après un échec.
function TaskEditForm({
  task,
  onSaved,
  onCancel,
}: {
  task: TaskRead;
  onSaved: (task: TaskRead) => void;
  onCancel: () => void;
}): ReactNode {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [priority, setPriority] = useState<Priority>(task.priority);

  const [state, submit, pending] = useActionState(
    async (_previous: TaskFormState, edit: TaskEdit): Promise<TaskFormState> => {
      const result = await submitUpdateTask(getBrowserSessionManager(), task, edit);
      if (result.status === "success") {
        onSaved(result.task);
      }
      return result;
    },
    INITIAL_TASK_FORM_STATE,
  );
  const fields = state.status === "error" ? state.fields : {};

  return (
    <form
      noValidate
      aria-label="Modifier la tâche"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(() => {
          submit({ title, description, priority });
        });
      }}
    >
      <TaskFormMessage state={state} />
      <TitleField value={title} onChange={setTitle} error={fields.title} />
      <DescriptionField value={description} onChange={setDescription} error={fields.description} />
      <PriorityField value={priority} onChange={setPriority} />
      <p className="hint">
        Les jours se modifient depuis la <Link href="/planning">grille de la semaine</Link>.
      </p>
      <div className="actions">
        <button type="submit" disabled={pending}>
          {pending ? "Enregistrement…" : "Enregistrer"}
        </button>
        <button type="button" className="secondary" disabled={pending} onClick={onCancel}>
          Annuler
        </button>
      </div>
    </form>
  );
}

// État de la suppression.
type DeleteState =
  | { readonly step: "idle" }
  | { readonly step: "confirming" }
  | { readonly step: "deleting" }
  | { readonly step: "error"; readonly message: string };

// requires : `task` vient d'une réponse validée de l'API.
// assigns  : supprime la tâche après confirmation explicite, puis revient à la liste.
// ensures  : un premier clic ne supprime rien : il demande une confirmation, dont le bouton
//            « Annuler » reçoit le focus pour qu'une validation au clavier ne détruise rien par
//            mégarde. Un échec est annoncé et la tâche reste affichée.
function DeleteControl({ task }: { task: TaskRead }): ReactNode {
  const router = useRouter();
  const [state, setState] = useState<DeleteState>({ step: "idle" });
  const cancelButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  // Vrai quand la confirmation vient d'être annulée : le focus doit revenir sur « Supprimer ».
  const returnFocus = useRef(false);
  const confirming = state.step === "confirming" || state.step === "deleting";

  useEffect(() => {
    if (state.step === "confirming") {
      cancelButton.current?.focus();
    } else if (state.step === "idle" && returnFocus.current) {
      returnFocus.current = false;
      deleteButton.current?.focus();
    }
  }, [state.step]);

  // requires : la confirmation est affichée.
  // assigns  : envoie `DELETE /tasks/{id}`.
  // ensures  : revient à la liste après suppression ; affiche l'erreur sinon.
  const confirm = async (): Promise<void> => {
    setState({ step: "deleting" });
    const result = await deleteTask(getBrowserSessionManager(), task.id);
    if (result.status === "deleted") {
      router.replace(TASK_LIST_PATH);
      return;
    }
    setState({ step: "error", message: result.message });
  };

  if (!confirming) {
    return (
      <>
        <button
          ref={deleteButton}
          type="button"
          className="danger"
          onClick={() => {
            setState({ step: "confirming" });
          }}
        >
          Supprimer
        </button>
        {state.step === "error" ? (
          <p role="alert" className="message error">
            {state.message}
          </p>
        ) : null}
      </>
    );
  }

  return (
    <div role="group" aria-labelledby="confirmation-suppression" className="confirmation">
      <p id="confirmation-suppression">
        Supprimer définitivement cette tâche et tous ses jours ? Cette action est irréversible.
      </p>
      <div className="actions">
        <button
          type="button"
          className="danger"
          disabled={state.step === "deleting"}
          onClick={() => {
            void confirm();
          }}
        >
          {state.step === "deleting" ? "Suppression…" : "Confirmer la suppression"}
        </button>
        <button
          ref={cancelButton}
          type="button"
          className="secondary"
          disabled={state.step === "deleting"}
          onClick={() => {
            // Le focus reviendra sur le bouton qui a ouvert la confirmation.
            returnFocus.current = true;
            setState({ step: "idle" });
          }}
        >
          Annuler
        </button>
      </div>
    </div>
  );
}
