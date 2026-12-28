"use client";

// Tableau de la semaine : une ligne par jour, une colonne par heure.
//
// Motif « grid » de l'ARIA Authoring Practices Guide : le tableau n'occupe qu'un seul arrêt de
// tabulation, et les flèches déplacent le focus de case en case. Sans cela, il faudrait plus de
// 160 appuis sur Tab pour traverser une semaine vide.
//
// Les largeurs viennent de `colSpan`, jamais d'un attribut `style`, que la CSP refuse.
import type { KeyboardEvent, ReactNode, RefObject } from "react";

import { HOURS_PER_DAY, type DayStatus, type PlanningEntry } from "@/api/schemas";
import {
  locate,
  moveCursor,
  type Cursor,
  type GridCell,
  type GridRow,
} from "@/planning/planning-layout";
import { formatShortDay } from "@/planning/planning-week";
import {
  formatDay,
  formatHour,
  formatSlot,
  PRIORITY_LABELS,
  STATUS_LABELS,
} from "@/tasks/task-format";

const HOURS = Array.from({ length: HOURS_PER_DAY }, (_, hour) => hour);

// Symbole de chaque statut : l'information ne repose jamais sur la seule couleur (WCAG 1.4.1).
export const STATUS_SYMBOLS: Readonly<Record<DayStatus, string>> = {
  todo: "○",
  in_progress: "◐",
  done: "✓",
  cancelled: "✕",
};
// Symbole ajouté aux tâches de priorité haute.
export const HIGH_PRIORITY_SYMBOL = "!";

// Case activée par l'utilisateur.
export type OpenedCell =
  | { readonly kind: "empty"; readonly day: string; readonly hour: number }
  | { readonly kind: "entry"; readonly entry: PlanningEntry };

// requires : `entry` vient d'une réponse validée de l'API.
// assigns  : rien.
// ensures  : renvoie le nom complet de la case pour un lecteur d'écran.
function entryLabel(entry: PlanningEntry): string {
  return [
    entry.title,
    formatDay(entry.day),
    formatSlot(entry.start_hour, entry.duration_hours),
    STATUS_LABELS[entry.status].toLowerCase(),
    `priorité ${PRIORITY_LABELS[entry.priority].toLowerCase()}`,
  ].join(", ");
}

// requires : `rows` vient de `buildRows` ; `cursor` est la position au clavier ; `labelledBy`
//            l'identifiant du titre de la période.
// assigns  : rien ; les déplacements et les ouvertures sont transmis à l'appelant.
// ensures  : affiche la grille. Exactement une case porte `tabIndex={0}` : celle du curseur. Seul
//            le titre d'une tâche apparaît, comme du texte brut, jamais sa description.
export function PlanningGrid({
  gridRef,
  rows,
  cursor,
  today,
  busy,
  labelledBy,
  onMove,
  onOpen,
  onChangeWeek,
}: {
  gridRef: RefObject<HTMLTableElement | null>;
  rows: readonly GridRow[];
  cursor: Cursor;
  today: string;
  busy: boolean;
  labelledBy: string;
  onMove: (cursor: Cursor) => void;
  onOpen: (cell: OpenedCell, cursor: Cursor) => void;
  onChangeWeek: (offset: -1 | 1) => void;
}): ReactNode {
  const current = locate(rows, cursor);

  // requires : une touche est enfoncée alors que le focus est dans la grille.
  // assigns  : déplace le curseur ou change de semaine.
  // ensures  : seules les touches traitées perdent leur effet habituel. Une combinaison avec Alt
  //            ou Meta est laissée au navigateur (Alt+Gauche : page précédente).
  const handleKeyDown = (event: KeyboardEvent<HTMLTableElement>): void => {
    if (event.altKey || event.metaKey || event.shiftKey) {
      return;
    }
    if (!event.ctrlKey && (event.key === "PageUp" || event.key === "PageDown")) {
      event.preventDefault();
      onChangeWeek(event.key === "PageUp" ? -1 : 1);
      return;
    }
    const next = moveCursor(rows, cursor, event.key, event.ctrlKey);
    if (next !== undefined) {
      event.preventDefault();
      onMove(next);
    }
  };

  return (
    <div className="planning-scroll">
      <table
        ref={gridRef}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- `table` + `grid` est le motif de l'ARIA APG ; les flèches sont gérées ci-dessous
        role="grid"
        className="planning"
        aria-labelledby={labelledBy}
        aria-describedby="grille-aide"
        aria-busy={busy}
        onKeyDown={handleKeyDown}
      >
        <thead>
          <tr>
            <th scope="col" className="planning-corner">
              Jour
            </th>
            {HOURS.map((hour) => (
              <th key={hour} scope="col">
                {formatHour(hour)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.day}-${String(row.lane)}`}>
              {row.lane === 0 ? (
                <th
                  scope="row"
                  rowSpan={row.laneCount}
                  aria-current={row.day === today ? "date" : undefined}
                >
                  {formatShortDay(row.day)}
                </th>
              ) : null}
              {row.cells.map((cell) => (
                <PlanningCell
                  key={cell.hour}
                  row={row}
                  cell={cell}
                  focusable={current?.index === index && current.cell.hour === cell.hour}
                  onOpen={onOpen}
                />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// requires : `cell` appartient à `row` ; `focusable` est vrai pour la seule case du curseur.
// assigns  : rien ; l'ouverture est transmise à `onOpen`.
// ensures  : affiche une tâche, une heure libre où placer une tâche, ou, sur une ligne
//            supplémentaire, une case vide inerte.
function PlanningCell({
  row,
  cell,
  focusable,
  onOpen,
}: {
  row: GridRow;
  cell: GridCell;
  focusable: boolean;
  onOpen: (cell: OpenedCell, cursor: Cursor) => void;
}): ReactNode {
  const cursor: Cursor = { day: row.day, lane: row.lane, hour: cell.hour };
  const tabIndex = focusable ? 0 : -1;

  if (cell.kind === "empty") {
    return (
      <td role="gridcell">
        {row.lane === 0 ? (
          <button
            type="button"
            className="slot-free"
            tabIndex={tabIndex}
            aria-label={`Libre, ${formatDay(row.day)}, ${formatHour(cell.hour)} : placer une tâche`}
            onClick={() => {
              onOpen({ kind: "empty", day: row.day, hour: cell.hour }, cursor);
            }}
          />
        ) : null}
      </td>
    );
  }

  const { entry } = cell;
  return (
    <td role="gridcell" colSpan={cell.span}>
      {/* `status` et `priority` sont des listes fermées, vérifiées par zod : la classe CSS ne peut
          recevoir aucune autre valeur. Le titre est du texte, que React échappe. */}
      <button
        type="button"
        className={`slot-task ${entry.status} priority-${entry.priority}`}
        tabIndex={tabIndex}
        aria-label={entryLabel(entry)}
        title={entry.title}
        onClick={() => {
          onOpen({ kind: "entry", entry }, cursor);
        }}
      >
        <span className="slot-marks">
          {STATUS_SYMBOLS[entry.status]}
          {entry.priority === "high" ? ` ${HIGH_PRIORITY_SYMBOL}` : ""}
        </span>
        <span className="slot-title">{entry.title}</span>
      </button>
    </td>
  );
}
