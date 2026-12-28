"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import type { TaskSummary } from "@/api/schemas";
import { getBrowserSessionManager } from "@/session/browser-session";
import { loadTaskPage, taskErrorMessage } from "@/tasks/task-actions";
import { formatTimestamp, PRIORITY_LABELS } from "@/tasks/task-format";

// État de la liste. Les tâches ne vivent qu'en mémoire, dans ce composant : il est démonté dès
// que la session disparaît, et elles avec lui.
interface ListState {
  readonly items: readonly TaskSummary[];
  // Curseur de la page suivante, `null` après la dernière page.
  readonly nextCursor: string | null;
  readonly loading: boolean;
  // Vrai dès que la première page est arrivée.
  readonly loaded: boolean;
  readonly error: string | undefined;
}

const INITIAL_LIST_STATE: ListState = {
  items: [],
  nextCursor: null,
  loading: true,
  loaded: false,
  error: undefined,
};

// requires : `current` est la liste affichée ; `incoming` une page reçue ensuite.
// assigns  : rien.
// ensures  : renvoie la liste complétée, sans doublon : une tâche créée entre deux pages ne
//            s'affiche pas deux fois.
export function appendPage(
  current: readonly TaskSummary[],
  incoming: readonly TaskSummary[],
): readonly TaskSummary[] {
  const known = new Set(current.map((task) => task.id));
  return [...current, ...incoming.filter((task) => !known.has(task.id))];
}

// requires : rendu dans le navigateur, avec une session active.
// assigns  : charge les tâches depuis l'API, page par page.
// ensures  : affiche les tâches, chaque titre comme du texte brut, avec un bouton pour charger
//            la page suivante tant qu'il en reste.
export function TaskList(): ReactNode {
  const [state, setState] = useState<ListState>(INITIAL_LIST_STATE);

  useEffect(() => {
    // Interrompue au démontage : une réponse tardive n'écrit jamais dans un composant disparu
    // (le mode strict monte deux fois le composant en développement).
    const controller = new AbortController();
    loadTaskPage(getBrowserSessionManager(), null, controller.signal).then(
      (page) => {
        // Réponse arrivée après l'annulation : ignorée, comme une erreur.
        if (controller.signal.aborted) {
          return;
        }
        setState({
          items: page.items,
          nextCursor: page.next_cursor,
          loading: false,
          loaded: true,
          error: undefined,
        });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ ...INITIAL_LIST_STATE, loading: false, error: taskErrorMessage(error) });
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, []);

  // requires : `cursor` vient de la dernière page reçue.
  // assigns  : charge la page suivante et l'ajoute à la liste.
  // ensures  : en cas d'échec, la liste déjà affichée est conservée et l'erreur annoncée.
  const loadMore = async (cursor: string): Promise<void> => {
    setState((current) => ({ ...current, loading: true, error: undefined }));
    try {
      const page = await loadTaskPage(getBrowserSessionManager(), cursor);
      setState((current) => ({
        ...current,
        items: appendPage(current.items, page.items),
        nextCursor: page.next_cursor,
        loading: false,
      }));
    } catch (error) {
      setState((current) => ({ ...current, loading: false, error: taskErrorMessage(error) }));
    }
  };

  const { items, nextCursor, loading, loaded, error } = state;
  return (
    <div aria-busy={loading}>
      <p>
        <Link href="/tasks/new" className="button">
          Nouvelle tâche
        </Link>
      </p>
      {error === undefined ? null : (
        <p role="alert" className="message error">
          {error}
        </p>
      )}
      {!loaded && loading ? <p role="status">Chargement des tâches…</p> : null}
      {loaded && items.length === 0 ? <p>Aucune tâche pour l’instant.</p> : null}
      {items.length === 0 ? null : (
        <ul className="task-list">
          {items.map((task) => (
            <li key={task.id}>
              {/* Même couleur que dans la semaine ; la priorité est aussi écrite dessous. */}
              <span aria-hidden="true" className={`swatch priority-${task.priority}`} />
              {/* Titre inséré comme du texte : React l'échappe, aucune balise n'est interprétée.
                  L'identifiant, un UUID validé, est la seule donnée de l'API dans le lien. */}
              <Link href={`/tasks/${task.id}`} className="task-title">
                {task.title}
              </Link>
              <span className="task-meta">
                Priorité {PRIORITY_LABELS[task.priority].toLowerCase()} · créée le{" "}
                {formatTimestamp(task.created_at)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {nextCursor === null ? null : (
        <button
          type="button"
          className="secondary"
          disabled={loading}
          onClick={() => {
            void loadMore(nextCursor);
          }}
        >
          {loading ? "Chargement…" : "Afficher plus de tâches"}
        </button>
      )}
    </div>
  );
}
