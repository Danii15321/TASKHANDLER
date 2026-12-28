import type { Metadata } from "next";
import type { ReactNode } from "react";

import { RequireSession } from "@/session/require-session";
import { NewTaskForm } from "@/tasks/new-task-form";

export const metadata: Metadata = { title: "Nouvelle tâche — TaskHandler" };

// requires : rien.
// assigns  : rien (composant serveur sans effet de bord).
// ensures  : affiche le formulaire de création, réservé aux visiteurs connectés.
export default function Page(): ReactNode {
  return (
    <main>
      <h1>Nouvelle tâche</h1>
      <RequireSession>
        <NewTaskForm />
      </RequireSession>
    </main>
  );
}
