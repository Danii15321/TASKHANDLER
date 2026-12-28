import type { Metadata } from "next";
import type { ReactNode } from "react";

import { RequireSession } from "@/session/require-session";
import { TaskList } from "@/tasks/task-list";

export const metadata: Metadata = { title: "Mes tâches — TaskHandler" };

// requires : rien.
// assigns  : rien (composant serveur sans effet de bord).
// ensures  : affiche le titre de la page ; la liste, chargée dans le navigateur, n'apparaît
//            qu'avec une session active. Le serveur ne voit jamais aucune tâche.
export default function Page(): ReactNode {
  return (
    <main>
      <h1>Mes tâches</h1>
      <RequireSession>
        <TaskList />
      </RequireSession>
    </main>
  );
}
