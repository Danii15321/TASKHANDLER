import type { Metadata } from "next";
import type { ReactNode } from "react";

import { LoginForm } from "@/account/login-form";
import { SessionEndNotice } from "@/account/session-end-notice";

export const metadata: Metadata = { title: "Connexion — TaskHandler" };

// requires : rien.
// assigns  : rien (composant serveur sans effet de bord).
// ensures  : affiche la raison de la fin de session, s'il y en a une, et le formulaire.
export default function Page(): ReactNode {
  return (
    <main>
      <h1>Connexion</h1>
      <SessionEndNotice />
      <LoginForm />
    </main>
  );
}
