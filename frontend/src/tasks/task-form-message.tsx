import type { ReactNode } from "react";

import type { TaskFormState } from "@/tasks/task-actions";

// requires : `state` est l'état d'un formulaire de tâche.
// assigns  : rien (composant sans effet de bord).
// ensures  : annonce l'erreur générale aux lecteurs d'écran (`role="alert"`) ; n'affiche rien
//            sinon, la réussite étant signalée par l'écran suivant.
export function TaskFormMessage({ state }: { state: TaskFormState }): ReactNode {
  return state.status === "error" ? (
    <p role="alert" className="message error">
      {state.message}
    </p>
  ) : null;
}
