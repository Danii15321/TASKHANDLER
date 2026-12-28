// Disposition de la grille et déplacement au clavier, sans React : des fonctions pures, testées
// seules.
//
// Une ligne par jour, une colonne par heure. L'API garantit que deux tâches actives ne se
// chevauchent jamais, mais une tâche annulée libère son créneau : elle peut donc en recouvrir une
// autre. Un jour reçoit alors des lignes supplémentaires, pour que rien ne soit caché.
import { HOURS_PER_DAY, type PlanningEntry } from "@/api/schemas";

// Première heure proposée pour une nouvelle tâche, un autre jour qu'aujourd'hui.
const MORNING_HOUR = 8;

// Case de la grille : une heure libre, ou une tâche qui s'étend sur `span` heures.
export type GridCell =
  | { readonly kind: "empty"; readonly hour: number; readonly span: 1 }
  | {
      readonly kind: "entry";
      readonly hour: number;
      readonly span: number;
      readonly entry: PlanningEntry;
    };

// Ligne du tableau. `lane` vaut 0 pour la ligne principale du jour.
export interface GridRow {
  readonly day: string;
  readonly lane: number;
  readonly laneCount: number;
  readonly cells: readonly GridCell[];
}

// Position au clavier. `hour` est l'heure visée : elle peut tomber au milieu d'une tâche longue.
export interface Cursor {
  readonly day: string;
  readonly lane: number;
  readonly hour: number;
}

// requires : `a` et `b` sont deux cases du même jour.
// assigns  : rien.
// ensures  : vrai si leurs créneaux se chevauchent ; deux créneaux bord à bord ne se chevauchent
//            pas, comme en base.
function overlaps(a: PlanningEntry, b: PlanningEntry): boolean {
  return (
    a.start_hour < b.start_hour + b.duration_hours && b.start_hour < a.start_hour + a.duration_hours
  );
}

// requires : `entries` appartiennent toutes au même jour.
// assigns  : rien.
// ensures  : répartit les tâches en lignes sans chevauchement. Les tâches actives sont placées
//            d'abord : elles occupent la ligne principale, les annulées passent dessous.
function assignLanes(entries: readonly PlanningEntry[]): readonly (readonly PlanningEntry[])[] {
  const ordered = [
    ...entries.filter((entry) => entry.status !== "cancelled"),
    ...entries.filter((entry) => entry.status === "cancelled"),
  ];
  const lanes: PlanningEntry[][] = [[]];
  for (const entry of ordered) {
    const free = lanes.find((lane) => !lane.some((other) => overlaps(entry, other)));
    if (free === undefined) {
      lanes.push([entry]);
    } else {
      free.push(entry);
    }
  }
  return lanes;
}

// requires : les tâches de `lane` ne se chevauchent pas et ne dépassent pas minuit.
// assigns  : rien.
// ensures  : renvoie les cases de la ligne, de 0 h à 24 h ; la somme des largeurs vaut 24.
function buildCells(lane: readonly PlanningEntry[]): readonly GridCell[] {
  const cells: GridCell[] = [];
  let hour = 0;
  while (hour < HOURS_PER_DAY) {
    const start = hour;
    const entry = lane.find((candidate) => candidate.start_hour === start);
    if (entry === undefined) {
      cells.push({ kind: "empty", hour, span: 1 });
      hour += 1;
    } else {
      cells.push({ kind: "entry", hour, span: entry.duration_hours, entry });
      hour += entry.duration_hours;
    }
  }
  return cells;
}

// requires : `days` est la liste ordonnée des jours affichés ; `entries` vient d'une réponse
//            validée de l'API.
// assigns  : rien.
// ensures  : renvoie les lignes de la grille ; chaque jour en a au moins une, même vide.
export function buildRows(
  days: readonly string[],
  entries: readonly PlanningEntry[],
): readonly GridRow[] {
  return days.flatMap((day) => {
    const lanes = assignLanes(entries.filter((entry) => entry.day === day));
    return lanes.map((lane, index) => ({
      day,
      lane: index,
      laneCount: lanes.length,
      cells: buildCells(lane),
    }));
  });
}

// requires : `rows` vient de `buildRows` ; `from` et `to` sont deux heures de `day`, affiché.
// assigns  : rien.
// ensures  : vrai si toutes les heures de `from` à `to`, comprises et dans un sens ou l'autre,
//            sont libres sur la ligne principale : une sélection n'enjambe jamais une tâche.
export function isFreeRange(
  rows: readonly GridRow[],
  day: string,
  from: number,
  to: number,
): boolean {
  const first = Math.min(from, to);
  const last = Math.max(from, to);
  return rows
    .filter((row) => row.day === day && row.lane === 0)
    .every((row) =>
      row.cells.every(
        (cell) => cell.kind === "empty" || cell.hour > last || cell.hour + cell.span <= first,
      ),
    );
}

// requires : `rows` vient de `buildRows` ; `from` est le moment à partir duquel chercher.
// assigns  : rien.
// ensures  : renvoie la première heure libre à partir de `from`, puis de 8 h les jours suivants ;
//            `undefined` si tout est pris. Sert de proposition : l'API reste seule juge.
export function firstFreeSlot(
  rows: readonly GridRow[],
  from: { readonly day: string; readonly hour: number },
): Cursor | undefined {
  for (const row of rows) {
    if (row.lane !== 0 || row.day < from.day) {
      continue;
    }
    const earliest = row.day === from.day ? from.hour : MORNING_HOUR;
    const free = row.cells.find((cell) => cell.kind === "empty" && cell.hour >= earliest);
    if (free !== undefined) {
      return { day: row.day, lane: 0, hour: free.hour };
    }
  }
  return undefined;
}

// requires : `row` est une ligne de `buildRows`.
// assigns  : rien.
// ensures  : renvoie les cases où le curseur peut s'arrêter : toutes sur la ligne principale,
//            seulement les tâches sur une ligne supplémentaire (une heure vide n'y est pas
//            forcément libre). La liste n'est jamais vide.
function stops(row: GridRow): readonly GridCell[] {
  return row.lane === 0 ? row.cells : row.cells.filter((cell) => cell.kind === "entry");
}

// requires : `row` est une ligne de `buildRows` ; `hour` de 0 à 23.
// assigns  : rien.
// ensures  : renvoie l'arrêt qui couvre `hour`, ou à défaut le plus proche.
function stopAt(row: GridRow, hour: number): GridCell | undefined {
  // requires : `cell` est un arrêt de la ligne.
  // assigns  : rien.
  // ensures  : renvoie le nombre d'heures qui séparent `cell` de `hour`, zéro si elle la couvre.
  const distance = (cell: GridCell): number =>
    Math.max(cell.hour - hour, hour - (cell.hour + cell.span - 1), 0);
  return [...stops(row)].sort((a, b) => distance(a) - distance(b))[0];
}

// requires : `cursor` vient d'un état peut-être antérieur aux lignes affichées.
// assigns  : rien.
// ensures  : renvoie le rang de la ligne et la case désignées. Si la ligne n'existe plus, se
//            replie sur la ligne principale du jour, puis sur la première : une case reste
//            toujours atteignable au clavier. `undefined` seulement sans aucune ligne.
export function locate(
  rows: readonly GridRow[],
  cursor: Cursor,
): { readonly index: number; readonly cell: GridCell } | undefined {
  const exact = rows.findIndex((row) => row.day === cursor.day && row.lane === cursor.lane);
  const sameDay = rows.findIndex((row) => row.day === cursor.day);
  const index = exact !== -1 ? exact : Math.max(sameDay, 0);
  const row = rows[index];
  const cell = row === undefined ? undefined : stopAt(row, cursor.hour);
  return cell === undefined ? undefined : { index, cell };
}

// requires : `key` est le nom d'une touche (`KeyboardEvent.key`) ; `ctrl` l'état de Ctrl.
// assigns  : rien.
// ensures  : renvoie la nouvelle position, bornée à la grille ; `undefined` si la touche ne
//            déplace pas le curseur. Flèches : case voisine ; Origine et Fin : bouts de la ligne ;
//            Ctrl+Origine et Ctrl+Fin : bouts de la grille.
export function moveCursor(
  rows: readonly GridRow[],
  cursor: Cursor,
  key: string,
  ctrl: boolean,
): Cursor | undefined {
  const current = locate(rows, cursor);
  if (current === undefined) {
    return undefined;
  }

  // requires : `index` est un rang quelconque ; `hour` l'heure visée.
  // assigns  : rien.
  // ensures  : renvoie la position sur la ligne la plus proche de `index`.
  const onRow = (index: number, hour: number): Cursor | undefined => {
    const row = rows[Math.min(Math.max(index, 0), rows.length - 1)];
    return row === undefined ? undefined : { day: row.day, lane: row.lane, hour };
  };

  const row = rows[current.index];
  const cells = row === undefined ? [] : stops(row);
  const position = cells.findIndex((cell) => cell.hour === current.cell.hour);

  switch (key) {
    case "ArrowLeft":
      return onRow(current.index, (cells[position - 1] ?? current.cell).hour);
    case "ArrowRight":
      return onRow(current.index, (cells[position + 1] ?? current.cell).hour);
    case "ArrowUp":
      return onRow(current.index - 1, cursor.hour);
    case "ArrowDown":
      return onRow(current.index + 1, cursor.hour);
    case "Home":
      return onRow(ctrl ? 0 : current.index, 0);
    case "End":
      return onRow(ctrl ? rows.length - 1 : current.index, HOURS_PER_DAY - 1);
    default:
      return undefined;
  }
}
