"use client";

import type { ReactNode } from "react";

import type { SessionEndReason } from "@/session/session-manager";
import { useSession } from "@/session/use-session";

// Confirmation affichée sur la page de connexion, selon la raison de la fin de session.
export const SESSION_END_MESSAGES: Readonly<Record<SessionEndReason, string>> = {
  account_deleted: "Votre compte et toutes ses données ont été supprimés.",
  password_changed:
    "Votre mot de passe a été changé et toutes vos sessions ont été fermées. Reconnectez-vous.",
};

// requires : rendu dans le navigateur, sur la page de connexion.
// assigns  : rien (composant sans effet de bord).
// ensures  : confirme une suppression de compte ou un changement de mot de passe fait dans cet
//            onglet ; n'affiche rien sinon. Aucune adresse n'est citée.
export function SessionEndNotice(): ReactNode {
  const { endReason } = useSession();
  return endReason === undefined ? null : (
    <p role="status" className="message success">
      {SESSION_END_MESSAGES[endReason]}
    </p>
  );
}
