"use client";

// Tableau de la semaine : une ligne par jour, une colonne par heure.
//
// Motif « grid » de l'ARIA Authoring Practices Guide : le tableau n'occupe qu'un seul arrêt de
// tabulation, et les flèches déplacent le focus de case en case. Sans cela, il faudrait plus de
// 160 appuis sur Tab pour traverser une semaine vide.
//
// Les largeurs viennent de `colSpan` et de classes, jamais d'un attribut `style`, que la CSP
// refuse. Le trait de l'heure est un dessin SVG, placé par ses propres attributs.
import { useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";

import { HOURS_PER_DAY, type DayStatus, type PlanningEntry } from "@/api/schemas";
import {
  isFreeRange,
  locate,
  moveCursor,
  type Cursor,
  type GridCell,
  type GridRow,
} from "@/planning/planning-layout";
import { dayParts } from "@/planning/planning-week";
import {
  formatDay,
  formatHour,
  formatSlot,
  PRIORITY_LABELS,
  STATUS_LABELS,
} from "@/tasks/task-format";

// Fin de la nuit. Avant cette heure, les colonnes sont resserrées tant qu'elles sont vides, pour
// que la journée entière tienne à l'écran.
export const NIGHT_END = 7;
// Classe du tableau quand une tâche occupe la nuit.
export const NIGHT_OPEN_CLASS = "night-open";
const MINUTES_PER_HOUR = 60;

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

// Heures libres sélectionnées : une seule au clic ou au clavier, plusieurs en glissant.
export interface FreeSlot {
  readonly kind: "empty";
  readonly day: string;
  readonly hour: number;
  readonly duration: number;
}

// Case activée par l'utilisateur.
export type OpenedCell = FreeSlot | { readonly kind: "entry"; readonly entry: PlanningEntry };

// Moment présent, dans le fuseau local de l'utilisateur.
export interface Now {
  readonly day: string;
  // Minutes écoulées depuis minuit.
  readonly minutes: number;
}

// requires : `day` est un jour ; `from` et `to` deux heures, dans un ordre quelconque.
// assigns  : rien.
// ensures  : renvoie le créneau qui couvre les deux heures.
function freeSlot(day: string, from: number, to: number): FreeSlot {
  return { kind: "empty", day, hour: Math.min(from, to), duration: Math.abs(to - from) + 1 };
}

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

// requires : `rows` vient de `buildRows` ; `cursor` est la position au clavier ; `opened` la
//            case dont le panneau est ouvert ; `labelledBy` l'identifiant du titre de la période.
// assigns  : suit la sélection à la souris ; les déplacements et les ouvertures sont transmis à
//            l'appelant.
// ensures  : affiche la grille. Exactement une case porte `tabIndex={0}` : celle du curseur. Seul
//            le titre d'une tâche apparaît, comme du texte brut, jamais sa description.
export function PlanningGrid({
  gridRef,
  rows,
  cursor,
  now,
  opened,
  busy,
  labelledBy,
  onMove,
  onOpen,
  onChangeWeek,
}: {
  gridRef: RefObject<HTMLTableElement | null>;
  rows: readonly GridRow[];
  cursor: Cursor;
  now: Now;
  opened: OpenedCell | null;
  busy: boolean;
  labelledBy: string;
  onMove: (cursor: Cursor) => void;
  onOpen: (cell: OpenedCell, cursor: Cursor) => void;
  onChangeWeek: (offset: -1 | 1) => void;
}): ReactNode {
  const current = locate(rows, cursor);
  // Sélection en cours. La référence suit chaque mouvement sans attendre un rendu : au relâchement
  // du bouton, elle contient toujours la dernière heure survolée.
  const drag = useRef<{ day: string; from: number; to: number } | null>(null);
  const [preview, setPreview] = useState<FreeSlot | null>(null);
  const marked = preview ?? opened;
  const nightInUse = rows.some((row) =>
    row.cells.some((cell) => cell.kind === "entry" && cell.hour < NIGHT_END),
  );

  // requires : le bouton principal de la souris est enfoncé sur l'heure libre `hour` de `day`.
  // assigns  : commence une sélection ; écoute la fenêtre jusqu'au relâchement.
  // ensures  : relâcher sur une autre heure ouvre le créneau entier ; relâcher hors de la grille
  //            abandonne (WCAG 2.5.2). Sur la même heure, le clic habituel prend le relais.
  const startDrag = (day: string, hour: number): void => {
    drag.current = { day, from: hour, to: hour };
    const listeners = new AbortController();
    const { signal } = listeners;
    // requires : `open` indique si la sélection doit aboutir.
    // assigns  : termine la sélection et retire les écouteurs.
    // ensures  : ouvre le créneau s'il couvre plusieurs heures.
    const finish = (open: boolean): void => {
      const selection = drag.current;
      drag.current = null;
      listeners.abort();
      setPreview(null);
      if (open && selection !== null && selection.from !== selection.to) {
        const slot = freeSlot(selection.day, selection.from, selection.to);
        onOpen(slot, { day: slot.day, lane: 0, hour: slot.hour });
      }
    };
    window.addEventListener(
      "pointerup",
      (event) => {
        finish(event.target instanceof Node && gridRef.current?.contains(event.target) === true);
      },
      { signal },
    );
    window.addEventListener(
      "pointercancel",
      () => {
        finish(false);
      },
      { signal },
    );
  };

  // requires : le pointeur entre dans l'heure libre `hour` de `day`.
  // assigns  : étend ou réduit la sélection en cours, s'il y en a une.
  // ensures  : la sélection reste dans son jour et n'enjambe aucune tâche.
  const extendDrag = (day: string, hour: number): void => {
    const selection = drag.current;
    if (selection?.day === day && isFreeRange(rows, day, selection.from, hour)) {
      drag.current = { ...selection, to: hour };
      setPreview(freeSlot(day, selection.from, hour));
    }
  };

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
        className={nightInUse ? `planning ${NIGHT_OPEN_CLASS}` : "planning"}
        aria-labelledby={labelledBy}
        aria-describedby="grille-aide"
        aria-busy={busy}
        onKeyDown={handleKeyDown}
      >
        <colgroup>
          <col className="day-column" />
          {HOURS.map((hour) => (
            <col key={hour} className={hour < NIGHT_END ? "night-column" : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="planning-corner">
              Jour
            </th>
            {HOURS.map((hour) => (
              <th
                key={hour}
                scope="col"
                aria-current={
                  hour === Math.floor(now.minutes / MINUTES_PER_HOUR) ? "time" : undefined
                }
              >
                {hour} h
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={`${row.day}-${String(row.lane)}`}
              className={row.day === now.day ? "today" : undefined}
            >
              {row.lane === 0 ? (
                <DayHeader day={row.day} laneCount={row.laneCount} today={row.day === now.day} />
              ) : null}
              {row.cells.map((cell) => (
                <PlanningCell
                  key={cell.hour}
                  row={row}
                  cell={cell}
                  focusable={current?.index === index && current.cell.hour === cell.hour}
                  marked={marked}
                  minutes={row.day === now.day ? now.minutes : undefined}
                  onDragStart={startDrag}
                  onDragOver={extendDrag}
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

// requires : `day` est un jour affiché ; `laneCount` son nombre de lignes.
// assigns  : rien (composant sans effet de bord).
// ensures  : affiche l'en-tête de la ligne ; le jour courant est écrit en toutes lettres, et pas
//            seulement coloré.
function DayHeader({
  day,
  laneCount,
  today,
}: {
  day: string;
  laneCount: number;
  today: boolean;
}): ReactNode {
  const { weekday, number, month } = dayParts(day);
  return (
    <th scope="row" rowSpan={laneCount} aria-current={today ? "date" : undefined}>
      <span className="day-name">{weekday}</span> <span className="day-number">{number}</span>{" "}
      <span className="day-month">{today ? "aujourd’hui" : month}</span>
    </th>
  );
}

// requires : `minutes` est l'heure courante, comprise dans la case qui commence à `hour` et dure
//            `span` heures.
// assigns  : rien (composant sans effet de bord).
// ensures  : dessine le trait de l'heure courante, décoratif : la colonne porte déjà
//            `aria-current`. Un attribut SVG n'est pas un style : la CSP reste stricte.
function NowLine({
  minutes,
  hour,
  span,
}: {
  minutes: number;
  hour: number;
  span: number;
}): ReactNode {
  const x = minutes - hour * MINUTES_PER_HOUR;
  return (
    <svg
      className="now-line"
      viewBox={`0 0 ${String(span * MINUTES_PER_HOUR)} 1`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <line x1={x} x2={x} y1="0" y2="1" />
      <line x1={x} x2={x} y1="0" y2="0" className="now-dot" />
    </svg>
  );
}

// requires : `cell` appartient à `row` ; `focusable` est vrai pour la seule case du curseur ;
//            `marked` est la sélection ou la case ouverte ; `minutes` l'heure courante, si `row`
//            est aujourd'hui.
// assigns  : rien ; l'ouverture est transmise à `onOpen`, la sélection à `onDragStart` et
//            `onDragOver`.
// ensures  : affiche une tâche, une heure libre où placer une tâche, ou, sur une ligne
//            supplémentaire, une case vide inerte.
function PlanningCell({
  row,
  cell,
  focusable,
  marked,
  minutes,
  onDragStart,
  onDragOver,
  onOpen,
}: {
  row: GridRow;
  cell: GridCell;
  focusable: boolean;
  marked: OpenedCell | null;
  minutes: number | undefined;
  onDragStart: (day: string, hour: number) => void;
  onDragOver: (day: string, hour: number) => void;
  onOpen: (cell: OpenedCell, cursor: Cursor) => void;
}): ReactNode {
  const cursor: Cursor = { day: row.day, lane: row.lane, hour: cell.hour };
  const tabIndex = focusable ? 0 : -1;
  const start = cell.hour * MINUTES_PER_HOUR;
  // Une seule fois par jour, sur la ligne principale.
  const nowLine =
    minutes !== undefined &&
    row.lane === 0 &&
    minutes >= start &&
    minutes < start + cell.span * MINUTES_PER_HOUR ? (
      <NowLine minutes={minutes} hour={cell.hour} span={cell.span} />
    ) : null;

  if (cell.kind === "empty") {
    const selected =
      marked?.kind === "empty" &&
      row.lane === 0 &&
      marked.day === row.day &&
      cell.hour >= marked.hour &&
      cell.hour < marked.hour + marked.duration;
    return (
      <td role="gridcell" className={cell.hour < NIGHT_END ? "night" : undefined}>
        {nowLine}
        {row.lane === 0 ? (
          <button
            type="button"
            className={selected ? "slot-free selected" : "slot-free"}
            tabIndex={tabIndex}
            aria-label={`Libre, ${formatDay(row.day)}, ${formatHour(cell.hour)} : placer une tâche`}
            onPointerDown={(event) => {
              // À la souris seulement : au doigt, glisser fait défiler la grille.
              if (event.pointerType === "mouse" && event.button === 0) {
                onDragStart(row.day, cell.hour);
              }
            }}
            onPointerEnter={() => {
              onDragOver(row.day, cell.hour);
            }}
            onClick={() => {
              onOpen(freeSlot(row.day, cell.hour, cell.hour), cursor);
            }}
          />
        ) : null}
      </td>
    );
  }

  const { entry } = cell;
  const isOpened =
    marked?.kind === "entry" &&
    marked.entry.task_id === entry.task_id &&
    marked.entry.day === entry.day;
  return (
    <td role="gridcell" colSpan={cell.span}>
      {nowLine}
      {/* `status` et `priority` sont des listes fermées, vérifiées par zod : la classe CSS ne peut
          recevoir aucune autre valeur. Le titre est du texte, que React échappe. */}
      <button
        type="button"
        className={[
          "slot-task",
          entry.status,
          `priority-${entry.priority}`,
          ...(cell.span === 1 ? ["short"] : []),
          ...(isOpened ? ["opened"] : []),
        ].join(" ")}
        tabIndex={tabIndex}
        aria-label={entryLabel(entry)}
        title={entry.title}
        onClick={() => {
          onOpen({ kind: "entry", entry }, cursor);
        }}
      >
        <span className="slot-title">{entry.title}</span>
        <span className="slot-marks">
          {entry.priority === "high" ? `${HIGH_PRIORITY_SYMBOL} ` : ""}
          {entry.status === "todo" ? "" : `${STATUS_SYMBOLS[entry.status]} `}
          {/* Sur une seule case, la place va au titre ; la durée se lit à la largeur. */}
          {cell.span === 1 ? "" : `${String(entry.duration_hours)} h`}
        </span>
      </button>
    </td>
  );
}
