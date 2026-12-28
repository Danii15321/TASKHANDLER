"use client";

import type { ReactNode } from "react";

import { DayStatusSchema, PrioritySchema } from "@/api/schemas";
import { Menu } from "@/components/menu";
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
// ensures  : affiche une case à cocher par priorité, qui porte la couleur employée dans la grille :
//            les filtres en sont aussi la légende. Les statuts sont dans un menu, dont le bouton
//            indique combien sont actifs : un filtre oublié ne cache jamais une tâche en silence.
export function PlanningFilterFields({
  filters,
  onChange,
}: {
  filters: PlanningFilters;
  onChange: (filters: PlanningFilters) => void;
}): ReactNode {
  const active = filters.statuses.length;
  return (
    <div className="planning-filters">
      <Menu label={active === 0 ? "Statuts" : `Statuts (${String(active)})`}>
        {() => (
          <fieldset>
            <legend>Statuts (aucun coché : tous)</legend>
            {DayStatusSchema.options.map((status) => (
              <label key={status} className="checkbox">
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
        )}
      </Menu>
      <fieldset className="chips">
        <legend className="visually-hidden">Priorités (aucune cochée : toutes)</legend>
        {[...PrioritySchema.options].reverse().map((priority) => (
          <label key={priority} className="chip">
            <input
              type="checkbox"
              className="visually-hidden"
              checked={filters.priorities.includes(priority)}
              onChange={() => {
                onChange({ ...filters, priorities: toggle(filters.priorities, priority) });
              }}
            />
            <span aria-hidden="true" className={`swatch priority-${priority}`}>
              {priority === "high" ? HIGH_PRIORITY_SYMBOL : null}
            </span>
            {PRIORITY_LABELS[priority]}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
