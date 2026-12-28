"use client";

import { useActionState, type ReactNode } from "react";

import { submitPasswordChange, type PasswordFormState } from "@/account/profile-actions";
import { NEW_PASSWORD_HINT } from "@/account/register-form";
import { TextField } from "@/components/text-field";
import { getBrowserSessionManager } from "@/session/browser-session";

// requires : `email` est l'adresse du compte connecté.
// assigns  : change le mot de passe à l'envoi ; l'API ferme alors toutes les sessions, et une
//            nouvelle est ouverte ici.
// ensures  : affiche le formulaire ; React vide les deux champs après chaque envoi, et l'état du
//            formulaire ne contient jamais de mot de passe.
export function PasswordChangeForm({ email }: { email: string }): ReactNode {
  const [state, formAction, pending] = useActionState(
    (_previous: PasswordFormState, formData: FormData): Promise<PasswordFormState> =>
      submitPasswordChange(getBrowserSessionManager(), email, formData),
    { status: "idle" },
  );
  const fields = state.status === "error" ? state.fields : {};

  return (
    <form action={formAction} noValidate aria-label="Changer mon mot de passe">
      {state.status === "error" ? (
        <p role="alert" className="message error">
          {state.message}
        </p>
      ) : null}
      {state.status === "success" ? (
        <p role="status" className="message success">
          {state.message}
        </p>
      ) : null}
      {/* Champ caché : il indique au gestionnaire de mots de passe quel compte mettre à jour. */}
      <input type="text" autoComplete="username" value={email} readOnly hidden />
      <TextField
        name="current_password"
        label="Mot de passe actuel"
        type="password"
        autoComplete="current-password"
        error={fields.current}
      />
      <TextField
        name="new_password"
        label="Nouveau mot de passe"
        type="password"
        autoComplete="new-password"
        hint={NEW_PASSWORD_HINT}
        error={fields.new}
      />
      <button type="submit" disabled={pending}>
        {pending ? "Enregistrement…" : "Changer mon mot de passe"}
      </button>
    </form>
  );
}
