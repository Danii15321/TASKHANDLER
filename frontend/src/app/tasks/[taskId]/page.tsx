import type { Metadata } from "next";
import type { ReactNode } from "react";

import { RequireSession } from "@/session/require-session";
import { TaskDetail } from "@/tasks/task-detail";

// Titre fixe : le serveur ne connaît pas la tâche, et son titre n'a pas à figurer dans
// l'historique ou les onglets d'un tiers qui regarderait l'écran.
export const metadata: Metadata = { title: "Tâche — TaskHandler" };

// requires : `params` contient le segment `[taskId]` de l'adresse, non fiable.
// assigns  : rien (composant serveur sans effet de bord).
// ensures  : transmet l'identifiant au détail, chargé dans le navigateur. Le serveur ne fait
//            que relayer ce segment opaque : il ne charge ni n'affiche aucune donnée de tâche, et
//            le format de l'identifiant est vérifié avant toute requête à l'API.
export default async function Page({
  params,
}: {
  params: Promise<{ taskId: string }>;
}): Promise<ReactNode> {
  const { taskId } = await params;
  return (
    <main>
      <h1>Détail de la tâche</h1>
      <RequireSession>
        <TaskDetail taskId={taskId} />
      </RequireSession>
    </main>
  );
}
