"use client";

import { useActionState, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { submitAccountDeletion, type DeletionFormState } from "@/account/profile-actions";
import { TextField } from "@/components/text-field";
import { getBrowserSessionManager } from "@/session/browser-session";

// requires : rendu avec une session active.
// assigns  : ouvre ou referme la confirmation.
// ensures  : un premier bouton ne supprime rien : il ouvre le formulaire de confirmation.
export function AccountDeletionForm(): ReactNode {
  const [open, setOpen] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);
  // Vrai quand la confirmation vient d'être annulée : le focus revient sur le bouton d'ouverture.
  const returnFocus = useRef(false);

  useEffect(() => {
    if (!open && returnFocus.current) {
      returnFocus.current = false;
      openButton.current?.focus();
    }
  }, [open]);

  return (
    <>
      <p>
        Votre compte, vos tâches et votre planning seront effacés définitivement. Pensez à
        télécharger vos données avant.
      </p>
      {open ? (
        <ConfirmationForm
          onCancel={() => {
            returnFocus.current = true;
            setOpen(false);
          }}
        />
      ) : (
        <button
          ref={openButton}
          type="button"
          className="danger"
          onClick={() => {
            setOpen(true);
          }}
        >
          Supprimer mon compte
        </button>
      )}
    </>
  );
}

// requires : l'utilisateur a demandé la suppression ; `onCancel` referme la confirmation.
// assigns  : supprime le compte à l'envoi ; la session disparaît, et cette page avec elle.
// ensures  : exige le mot de passe **et** une case cochée. Le focus va sur « Annuler », pour
//            qu'une validation machinale au clavier ne détruise rien.
function ConfirmationForm({ onCancel }: { onCancel: () => void }): ReactNode {
  const checkboxId = useId();
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [state, formAction, pending] = useActionState(
    (_previous: DeletionFormState, formData: FormData): Promise<DeletionFormState> =>
      submitAccountDeletion(getBrowserSessionManager(), formData),
    { status: "idle" },
  );
  const fields = state.status === "error" ? state.fields : {};

  useEffect(() => {
    cancelButton.current?.focus();
  }, []);

  return (
    <form
      action={formAction}
      noValidate
      className="confirmation"
      aria-label="Confirmer la suppression du compte"
    >
      {state.status === "error" ? (
        <p role="alert" className="message error">
          {state.message}
        </p>
      ) : null}
      <button
        ref={cancelButton}
        type="button"
        className="secondary"
        disabled={pending}
        onClick={onCancel}
      >
        Annuler
      </button>
      <TextField
        name="password"
        label="Mot de passe"
        type="password"
        autoComplete="current-password"
        error={fields.password}
      />
      <div className="field">
        <label htmlFor={checkboxId} className="checkbox">
          <input
            id={checkboxId}
            type="checkbox"
            name="confirmation"
            aria-invalid={fields.confirmation !== undefined}
            aria-describedby={
              fields.confirmation === undefined ? undefined : `${checkboxId}-erreur`
            }
          />{" "}
          Je comprends que cette suppression est définitive.
        </label>
        {fields.confirmation === undefined ? null : (
          <p id={`${checkboxId}-erreur`} className="field-error">
            {fields.confirmation}
          </p>
        )}
      </div>
      <button type="submit" className="danger" disabled={pending}>
        {pending ? "Suppression…" : "Supprimer définitivement mon compte"}
      </button>
    </form>
  );
}
