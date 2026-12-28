"use client";

import { useEffect, useState, type ReactNode } from "react";

import { commonMessage } from "@/account/actions";
import { AccountDeletionForm } from "@/account/account-deletion-form";
import { downloadJson } from "@/account/download";
import { PasswordChangeForm } from "@/account/password-change-form";
import { ACCOUNT_MESSAGES, loadExport, loadProfile } from "@/account/profile-actions";
import type { UserRead } from "@/api/schemas";
import { getBrowserSessionManager } from "@/session/browser-session";
import { formatTimestamp, localDay } from "@/tasks/task-format";

// État du chargement du profil. Il ne vit qu'en mémoire : il est démonté avec la session.
type ProfileState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "ready"; readonly profile: UserRead };

// requires : rendu dans le navigateur, avec une session active.
// assigns  : charge le profil depuis l'API.
// ensures  : affiche le profil, le changement de mot de passe, l'export et la suppression. Ces
//            deux derniers, des droits de l'utilisateur, restent offerts si le profil échoue.
export function AccountScreen(): ReactNode {
  const [state, setState] = useState<ProfileState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    loadProfile(getBrowserSessionManager(), controller.signal).then(
      (profile) => {
        if (!controller.signal.aborted) {
          setState({ status: "ready", profile });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: "error", message: commonMessage(error) });
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, []);

  return (
    <div className="account">
      <section aria-labelledby="compte-profil">
        <h2 id="compte-profil">Profil</h2>
        {state.status === "loading" ? <p role="status">Chargement du profil…</p> : null}
        {state.status === "error" ? (
          <p role="alert" className="message error">
            {state.message}
          </p>
        ) : null}
        {state.status === "ready" ? <Profile profile={state.profile} /> : null}
      </section>
      {/* L'adresse du profil est nécessaire pour rouvrir la session après le changement. */}
      {state.status === "ready" ? (
        <section aria-labelledby="compte-mot-de-passe">
          <h2 id="compte-mot-de-passe">Mot de passe</h2>
          <PasswordChangeForm email={state.profile.email} />
        </section>
      ) : null}
      <section aria-labelledby="compte-donnees">
        <h2 id="compte-donnees">Mes données</h2>
        <ExportControl />
      </section>
      <section aria-labelledby="compte-suppression">
        <h2 id="compte-suppression">Supprimer mon compte</h2>
        <AccountDeletionForm />
      </section>
    </div>
  );
}

// requires : `profile` vient d'une réponse validée de l'API.
// assigns  : rien (composant sans effet de bord).
// ensures  : affiche l'adresse, comme du texte brut, et les dates du compte.
function Profile({ profile }: { profile: UserRead }): ReactNode {
  return (
    <dl className="task-facts">
      <dt>Adresse e-mail</dt>
      <dd className="account-email">{profile.email}</dd>
      <dt>Adresse vérifiée le</dt>
      <dd>
        {profile.email_verified_at === null
          ? "Pas encore vérifiée"
          : formatTimestamp(profile.email_verified_at)}
      </dd>
      <dt>Compte créé le</dt>
      <dd>{formatTimestamp(profile.created_at)}</dd>
    </dl>
  );
}

// État de l'export.
type ExportState =
  | { readonly step: "idle" }
  | { readonly step: "running" }
  | { readonly step: "done" }
  | { readonly step: "error"; readonly message: string };

// requires : rendu avec une session active.
// assigns  : demande l'export à l'API et l'enregistre dans un fichier, à la demande.
// ensures  : télécharge toutes les données du compte ; le contenu n'est ni affiché ni conservé
//            par la page. Un échec, dont la limite de cinq exports par heure, est annoncé.
function ExportControl(): ReactNode {
  const [state, setState] = useState<ExportState>({ step: "idle" });

  // requires : aucun export n'est en cours.
  // assigns  : voir `ExportControl`.
  // ensures  : ne lève jamais : tout échec devient un message.
  const run = async (): Promise<void> => {
    setState({ step: "running" });
    try {
      const data = await loadExport(getBrowserSessionManager());
      downloadJson(data, `taskhandler-export-${localDay(new Date())}.json`);
      setState({ step: "done" });
    } catch (error) {
      setState({ step: "error", message: commonMessage(error) });
    }
  };

  return (
    <>
      <p>
        Téléchargez un fichier JSON contenant votre profil, vos tâches et vos sessions. Il contient
        des données personnelles : gardez-le en lieu sûr.
      </p>
      <button
        type="button"
        aria-disabled={state.step === "running"}
        onClick={() => {
          if (state.step !== "running") {
            void run();
          }
        }}
      >
        {state.step === "running" ? "Préparation…" : "Télécharger mes données"}
      </button>
      {state.step === "done" ? (
        <p role="status" className="message success">
          {ACCOUNT_MESSAGES.exported}
        </p>
      ) : null}
      {state.step === "error" ? (
        <p role="alert" className="message error">
          {state.message}
        </p>
      ) : null}
    </>
  );
}
