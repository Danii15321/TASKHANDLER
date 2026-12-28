"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { useSession } from "@/session/use-session";

// requires : rendu dans la page d'accueil.
// assigns  : rien (composant sans effet de bord).
// ensures  : propose d'ouvrir la semaine avec une session, la connexion et l'inscription sinon.
export function HomeActions(): ReactNode {
  const { status } = useSession();
  return (
    <p className="actions">
      {status === "authenticated" ? (
        <Link href="/planning" className="button">
          Ouvrir ma semaine
        </Link>
      ) : (
        <>
          <Link href="/register" className="button">
            Créer un compte
          </Link>
          <Link href="/login" className="button secondary">
            Se connecter
          </Link>
        </>
      )}
    </p>
  );
}
