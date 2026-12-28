import type { Metadata } from "next";
import type { ReactNode } from "react";

import { PlanningScreen } from "@/planning/planning-screen";
import { RequireSession } from "@/session/require-session";

export const metadata: Metadata = { title: "Ma semaine — TaskHandler" };

// requires : rien.
// assigns  : rien (composant serveur sans effet de bord).
// ensures  : affiche le titre de la page ; la grille, chargée dans le navigateur, n'apparaît
//            qu'avec une session active. Le serveur ne voit ni tâche ni période consultée.
export default function Page(): ReactNode {
  return (
    <main className="planning-page">
      {/* Lu par les lecteurs d'écran ; à l'écran, les dates de la semaine tiennent lieu de titre. */}
      <h1 className="visually-hidden">Ma semaine</h1>
      <RequireSession>
        <PlanningScreen />
      </RequireSession>
    </main>
  );
}
