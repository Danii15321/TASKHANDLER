"use client";

import { useId, useState, type ReactNode } from "react";

import type { DayDraft } from "@/tasks/task-actions";
import { SlotFields, slotErrorId } from "@/tasks/slot-fields";

// requires : `initial` est le créneau proposé ; `error` l'erreur du dernier envoi, s'il porte sur
//            le créneau.
// assigns  : rien ; la saisie est transmise à `onSubmit`.
// ensures  : affiche le jour, l'heure de début et la durée. La saisie vit ici : elle survit à un
//            refus de l'API, et à la relecture de la grille qui le suit.
export function SlotForm({
  label,
  initial,
  error,
  pending,
  submitLabel,
  onSubmit,
  children,
}: {
  label: string;
  initial: DayDraft;
  error: string | undefined;
  pending: boolean;
  submitLabel: string;
  onSubmit: (draft: DayDraft) => void;
  children?: ReactNode;
}): ReactNode {
  const idBase = useId();
  const [draft, setDraft] = useState<DayDraft>(initial);
  return (
    <form
      noValidate
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(draft);
      }}
    >
      {children}
      <div className="slot-row">
        <SlotFields
          idBase={idBase}
          value={draft}
          error={error}
          onChange={(change) => {
            setDraft((current) => ({ ...current, ...change }));
          }}
        />
      </div>
      {error === undefined ? null : (
        <p id={slotErrorId(idBase)} role="alert" className="field-error">
          {error}
        </p>
      )}
      <button type="submit" aria-disabled={pending}>
        {pending ? "Enregistrement…" : submitLabel}
      </button>
    </form>
  );
}
