"use client";

// Champs communs aux formulaires de création et de modification d'une tâche.
//
// Champs contrôlés : la saisie vit dans l'état du formulaire et survit à un échec d'envoi.
// Aucun `maxLength` : le navigateur tronquerait en silence un texte collé trop long ; la limite
// est annoncée dans l'aide et vérifiée avant l'envoi.
import { useId, type ReactNode } from "react";

import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  PrioritySchema,
  type Priority,
} from "@/api/schemas";
import { PRIORITY_LABELS } from "@/tasks/task-format";

// Propriétés d'un champ texte contrôlé.
interface TextProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly error?: string | undefined;
}

// requires : `id` est l'identifiant du champ, qui a toujours une aide ; `error` son erreur.
// assigns  : rien.
// ensures  : renvoie les identifiants à annoncer par `aria-describedby` : l'aide, puis l'erreur.
function describedBy(id: string, error: string | undefined): string {
  return error === undefined ? `${id}-aide` : `${id}-aide ${id}-erreur`;
}

// requires : `id` est l'identifiant du champ ; `error` son éventuelle erreur.
// assigns  : rien (composant sans effet de bord).
// ensures  : affiche l'erreur du champ, reliée à lui par son identifiant.
function FieldError({ id, error }: { id: string; error: string | undefined }): ReactNode {
  return error === undefined ? null : (
    <p id={`${id}-erreur`} className="field-error">
      {error}
    </p>
  );
}

// requires : voir `TextProps`.
// assigns  : rien ; chaque frappe est transmise à `onChange`.
// ensures  : affiche le champ du titre, libellé, avec son aide et son erreur annoncées.
export function TitleField({ value, onChange, error }: TextProps): ReactNode {
  const id = useId();
  const hint = `${String(TASK_TITLE_MAX_LENGTH)} caractères au plus.`;
  return (
    <div className="field">
      <label htmlFor={id}>Titre</label>
      <p id={`${id}-aide`} className="hint">
        {hint}
      </p>
      <input
        id={id}
        name="title"
        type="text"
        autoComplete="off"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy(id, error)}
        required
      />
      <FieldError id={id} error={error} />
    </div>
  );
}

// requires : voir `TextProps`.
// assigns  : rien ; chaque frappe est transmise à `onChange`.
// ensures  : affiche la zone de description. L'aide précise que le texte est affiché tel quel :
//            ni HTML ni Markdown ne seront interprétés.
export function DescriptionField({ value, onChange, error }: TextProps): ReactNode {
  const id = useId();
  const hint =
    `${TASK_DESCRIPTION_MAX_LENGTH.toLocaleString("fr-FR")} caractères au plus. ` +
    "Le texte est affiché tel quel, sans mise en forme.";
  return (
    <div className="field">
      <label htmlFor={id}>Description</label>
      <p id={`${id}-aide`} className="hint">
        {hint}
      </p>
      <textarea
        id={id}
        name="description"
        rows={6}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy(id, error)}
        required
      />
      <FieldError id={id} error={error} />
    </div>
  );
}

// requires : `value` est la priorité choisie.
// assigns  : rien ; chaque choix est transmis à `onChange`.
// ensures  : affiche la liste des priorités ; une valeur hors liste n'est jamais transmise.
export function PriorityField({
  value,
  onChange,
}: {
  value: Priority;
  onChange: (value: Priority) => void;
}): ReactNode {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>Priorité</label>
      <select
        id={id}
        name="priority"
        value={value}
        onChange={(event) => {
          // La valeur d'un `<select>` peut être modifiée par l'outil de développement : elle est
          // revalidée plutôt que crue.
          const parsed = PrioritySchema.safeParse(event.target.value);
          if (parsed.success) {
            onChange(parsed.data);
          }
        }}
      >
        {PrioritySchema.options.map((priority) => (
          <option key={priority} value={priority}>
            {PRIORITY_LABELS[priority]}
          </option>
        ))}
      </select>
    </div>
  );
}
