import type { Metadata } from "next";
import type { ReactNode } from "react";

import { AccountScreen } from "@/account/account-screen";
import { RequireSession } from "@/session/require-session";

export const metadata: Metadata = { title: "Mon compte — TaskHandler" };

// requires : rien.
// assigns  : rien (composant serveur sans effet de bord).
// ensures  : affiche le titre de la page ; le compte, chargé dans le navigateur, n'apparaît
//            qu'avec une session active. Le serveur ne voit jamais l'adresse de l'utilisateur.
export default function Page(): ReactNode {
  return (
    <main>
      <h1>Mon compte</h1>
      <RequireSession>
        <AccountScreen />
      </RequireSession>
    </main>
  );
}
