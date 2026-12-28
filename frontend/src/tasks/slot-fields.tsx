"use client";

// Champs d'un créneau (jour, heure de début, durée), communs à la création d'une tâche et à la
// grille de la semaine.
import type { ReactNode } from "react";

import { FIRST_ALLOWED_DAY, HOURS_PER_DAY, LAST_ALLOWED_DAY } from "@/api/schemas";
import type { DayDraft } from "@/tasks/task-actions";
import { formatDuration, formatHour } from "@/tasks/task-format";

// Heures de début (0 à 23) et durées (1 à 24) proposées.
const START_HOURS = Array.from({ length: HOURS_PER_DAY }, (_, hour) => hour);
const DURATIONS = Array.from({ length: HOURS_PER_DAY }, (_, index) => index + 1);

// requires : `idBase` est le préfixe d'identifiant donné à `SlotFields`.
// assigns  : rien.
// ensures  : renvoie l'identifiant du paragraphe d'erreur que les trois champs annoncent.
export function slotErrorId(idBase: string): string {
  return `${idBase}-erreur`;
}

// requires : `idBase` est unique dans la page ; si `error` est définie, l'appelant l'affiche dans
//            un élément d'identifiant `slotErrorId(idBase)`.
// assigns  : rien ; chaque modification est transmise à `onChange`.
// ensures  : affiche les trois champs libellés, chacun relié à l'erreur du créneau.
export function SlotFields({
  idBase,
  value,
  error,
  onChange,
}: {
  idBase: string;
  value: DayDraft;
  error: string | undefined;
  onChange: (change: Partial<DayDraft>) => void;
}): ReactNode {
  const describedBy = error === undefined ? undefined : slotErrorId(idBase);
  return (
    <>
      <div className="field">
        <label htmlFor={`${idBase}-date`}>Date</label>
        <input
          id={`${idBase}-date`}
          type="date"
          min={FIRST_ALLOWED_DAY}
          max={LAST_ALLOWED_DAY}
          value={value.day}
          onChange={(event) => {
            onChange({ day: event.target.value });
          }}
          aria-invalid={error !== undefined}
          aria-describedby={describedBy}
        />
      </div>
      <div className="field">
        <label htmlFor={`${idBase}-debut`}>Début</label>
        <select
          id={`${idBase}-debut`}
          value={value.startHour}
          onChange={(event) => {
            onChange({ startHour: event.target.value });
          }}
          aria-invalid={error !== undefined}
          aria-describedby={describedBy}
        >
          {START_HOURS.map((hour) => (
            <option key={hour} value={String(hour)}>
              {formatHour(hour)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${idBase}-duree`}>Durée</label>
        <select
          id={`${idBase}-duree`}
          value={value.durationHours}
          onChange={(event) => {
            onChange({ durationHours: event.target.value });
          }}
          aria-invalid={error !== undefined}
          aria-describedby={describedBy}
        >
          {DURATIONS.map((duration) => (
            <option key={duration} value={String(duration)}>
              {formatDuration(duration)}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}
