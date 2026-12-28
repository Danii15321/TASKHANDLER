"use client";

import type { ReactNode } from "react";

import { DayStatusSchema, PrioritySchema } from "@/api/schemas";
import type { PlanningFilters } from "@/planning/planning-actions";
import { HIGH_PRIORITY_SYMBOL, STATUS_SYMBOLS } from "@/planning/planning-grid";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/tasks/task-format";

// requires : `selected` est la sélection actuelle ; `value` la valeur cochée ou décochée.
// assigns  : rien.
// ensures  : renvoie une nouvelle sélection où `value` a changé d'état.
function toggle<T>(selected: readonly T[], value: T): readonly T[] {
  return selected.includes(value)
    ? selected.filter((other) => other !== value)
    : [...selected, value];
}

// requires : `filters` est la sélection demandée.
// assigns  : rien ; chaque changement est transmis à `onChange`.
// ensures  : affiche une case à cocher par statut et par priorité, avec le symbole employé dans la
//            grille : les filtres en sont aussi la légende.
export function PlanningFilterFields({
  filters,
  onChange,
}: {
  filters: PlanningFilters;
  onChange: (filters: PlanningFilters) => void;
}): ReactNode {
  return (
    <div className="planning-filters">
      <fieldset>
        <legend>Statuts (aucun coché : tous)</legend>
        {DayStatusSchema.options.map((status) => (
          <label key={status}>
            <input
              type="checkbox"
              checked={filters.statuses.includes(status)}
              onChange={() => {
                onChange({ ...filters, statuses: toggle(filters.statuses, status) });
              }}
            />{" "}
            <span aria-hidden="true">{STATUS_SYMBOLS[status]}</span> {STATUS_LABELS[status]}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Priorités (aucune cochée : toutes)</legend>
        {PrioritySchema.options.map((priority) => (
          <label key={priority}>
            <input
              type="checkbox"
              checked={filters.priorities.includes(priority)}
              onChange={() => {
                onChange({ ...filters, priorities: toggle(filters.priorities, priority) });
              }}
            />{" "}
            {priority === "high" ? <span aria-hidden="true">{HIGH_PRIORITY_SYMBOL} </span> : null}
            {PRIORITY_LABELS[priority]}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
