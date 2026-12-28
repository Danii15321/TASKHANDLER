"use client";

import { useRef, useState } from "react";

import type { DayActionResult } from "@/planning/planning-actions";

// Action réussie, transmise à la grille.
export type DayActionDone = Extract<DayActionResult, { status: "done" }>;
// Échec affiché dans le panneau.
export type DayActionError = Extract<DayActionResult, { status: "error" }>;

// requires : `onDone` traite une réussite ; `onStale` relit la grille.
// assigns  : garde l'action en cours et la dernière erreur, en mémoire.
// ensures  : renvoie de quoi lancer une action. Une seule s'exécute à la fois : un double clic
//            n'envoie pas deux écritures. Les boutons ne sont pas désactivés pour autant : un
//            bouton désactivé perd le focus, et l'utilisateur au clavier sa place.
export function useDayAction(
  onDone: (result: DayActionDone) => void,
  onStale: () => void,
): {
  readonly pending: boolean;
  readonly error: DayActionError | null;
  readonly run: (action: () => Promise<DayActionResult>) => void;
} {
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<DayActionError | null>(null);

  // requires : `action` ne lève jamais : elle traduit ses erreurs en `DayActionResult`.
  // assigns  : exécute l'action ; met à jour l'état.
  // ensures  : appelle `onDone` ou affiche l'erreur, et relit la grille si elle est dépassée.
  const execute = async (action: () => Promise<DayActionResult>): Promise<void> => {
    if (running.current) {
      return;
    }
    running.current = true;
    setPending(true);
    setError(null);
    const result = await action();
    running.current = false;
    setPending(false);
    if (result.status === "done") {
      onDone(result);
      return;
    }
    setError(result);
    if (result.stale) {
      onStale();
    }
  };

  return {
    pending,
    error,
    run: (action) => {
      void execute(action);
    },
  };
}
