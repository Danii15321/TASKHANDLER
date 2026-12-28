// Logique de la grille, séparée des écrans pour être testée seule.
//
// Règles communes :
// - Tout passe par le gestionnaire de session : le jeton d'accès n'est jamais manipulé ici.
// - Rien n'est modifié à l'écran avant la réponse de l'API : la grille est toujours relue après
//   une écriture. C'est l'API, et sa contrainte en base, qui décide des chevauchements.
// - Un conflit (`409`) ne concerne que les tâches de l'utilisateur lui-même.
import { z } from "zod";

import { ApiError } from "@/api/errors";
import {
  API_PREFIX,
  MAX_PLANNING_DAYS,
  PlanningResponseSchema,
  TaskReadSchema,
  TaskDayReadSchema,
  type DayStatus,
  type PlanningEntry,
  type Priority,
  type TaskDaySlot,
  type TaskDayStatusUpdate,
} from "@/api/schemas";
import { periodLength, type Period } from "@/planning/planning-week";
import {
  checkDayRow,
  isAllowedDay,
  isNotFound,
  isTaskId,
  loadTask,
  taskErrorMessage,
  TASK_MESSAGES,
  taskPath,
  validateTaskDraft,
  type DayDraft,
  type TaskDraft,
  type TaskFieldErrors,
  type TaskSession,
} from "@/tasks/task-actions";
import { formatDay, formatSlot, STATUS_LABELS } from "@/tasks/task-format";

// Messages affichés.
export const PLANNING_MESSAGES = {
  tooMany: "La semaine contient trop d’éléments à afficher. Réduisez-la avec les filtres.",
  chooseTask: "Choisissez une tâche.",
  conflict:
    "Ce créneau chevauche une autre de vos tâches, peut-être masquée par un filtre. " +
    "Rien n’a été modifié : choisissez un autre horaire.",
  reactivateConflict:
    "Le créneau a été repris par une autre de vos tâches : le statut n’a pas été modifié. " +
    "Déplacez d’abord l’une des deux.",
  alreadyPlanned:
    "Cette tâche est déjà planifiée ce jour-là, et n’y occupe qu’un seul créneau. " +
    "Ouvrez-la dans la grille pour la déplacer.",
  lastDay: "Une tâche doit garder au moins un jour : déplacez-la, ou supprimez la tâche.",
  moveIncomplete:
    "La tâche est placée au nouveau jour, mais le retrait de l’ancien n’a pas pu être confirmé. " +
    "Si elle apparaît encore aux deux, retirez l’ancien.",
  unchangedSlot: "La tâche occupe déjà ce créneau.",
  unchangedStatus: "La tâche a déjà ce statut.",
} as const;

// Filtres de la grille. Une liste vide ne filtre rien.
export interface PlanningFilters {
  readonly statuses: readonly DayStatus[];
  readonly priorities: readonly Priority[];
}

// Résultat d'une action sur un jour.
export type DayActionResult =
  | {
      readonly status: "done";
      // Annonce à afficher, et position où ramener l'utilisateur.
      readonly message: string;
      readonly day: string;
      readonly hour: number;
    }
  | {
      readonly status: "error";
      readonly message: string;
      // Vrai si l'erreur vient de la saisie du créneau : elle se rattache à ses champs.
      readonly slot?: boolean;
      // Erreurs de chaque champ, à la création d'une tâche.
      readonly fields?: TaskFieldErrors;
      // Vrai si la grille affichée peut être dépassée et doit être relue.
      readonly stale: boolean;
    };

// requires : `session` est le gestionnaire de l'onglet ; les bornes sont des jours réels.
// assigns  : envoie `GET /planning` si la période est admise.
// ensures  : renvoie les cases de la période. Lève `ApiError("validation")` sans aucune requête si
//            la période est à l'envers, dépasse 31 jours ou sort des jours admis ;
//            `ApiError("invalid_response")` si l'API répond pour une autre période, ce qui
//            placerait des tâches sous de mauvaises dates ; `ApiError` pour tout autre échec.
export async function loadPlanning(
  session: TaskSession,
  period: Period,
  filters: PlanningFilters,
  signal?: AbortSignal,
): Promise<readonly PlanningEntry[]> {
  if (!isAllowedDay(period.start) || !isAllowedDay(period.end)) {
    throw new ApiError("validation");
  }
  const length = periodLength(period);
  if (length < 1 || length > MAX_PLANNING_DAYS) {
    throw new ApiError("validation");
  }

  // `URLSearchParams` encode chaque valeur ; un filtre multiple répète son paramètre.
  const query = new URLSearchParams({ start: period.start, end: period.end });
  for (const status of filters.statuses) {
    query.append("status", status);
  }
  for (const priority of filters.priorities) {
    query.append("priority", priority);
  }
  const planning = await session.request({
    method: "GET",
    path: `${API_PREFIX}/planning?${query.toString()}`,
    schema: PlanningResponseSchema,
    ...(signal === undefined ? {} : { signal }),
  });

  const samePeriod = planning.start === period.start && planning.end === period.end;
  const inside = planning.entries.every(
    (entry) => entry.day >= period.start && entry.day <= period.end,
  );
  if (!samePeriod || !inside) {
    throw new ApiError("invalid_response");
  }
  return planning.entries;
}

// requires : `error` a été levée par `loadPlanning`.
// assigns  : rien.
// ensures  : renvoie le message à afficher. La période étant toujours valide, un `422` signifie
//            que la semaine contient trop de cases.
export function planningErrorMessage(error: unknown): string {
  return error instanceof ApiError && error.kind === "validation"
    ? PLANNING_MESSAGES.tooMany
    : taskErrorMessage(error);
}

// requires : `error` a été levée par une action ; `conflict` est le message d'un `409`.
// assigns  : rien.
// ensures  : renvoie l'échec à afficher. La grille est à relire dans tous les cas (même un délai
//            dépassé a pu aboutir côté API), sauf si l'API limite le débit ou refuse la session :
//            une requête de plus ne ferait qu'aggraver la situation.
function failure(error: unknown, conflict: string): DayActionResult {
  const kind = error instanceof ApiError ? error.kind : undefined;
  return {
    status: "error",
    message: kind === "conflict" ? conflict : taskErrorMessage(error),
    stale: kind !== "rate_limited" && kind !== "unauthorized",
  };
}

// requires : `message` décrit une saisie refusée avant tout envoi.
// assigns  : rien.
// ensures  : renvoie l'échec, rattaché aux champs du créneau si `slot` est vrai.
function rejected(message: string, slot: boolean): DayActionResult {
  return { status: "error", message, slot, stale: false };
}

// requires : `taskId` a passé `isTaskId` et `day` a passé `isAllowedDay`.
// assigns  : rien.
// ensures  : renvoie le chemin du jour de la tâche dans l'API.
function dayPath(taskId: string, day: string): string {
  return `${taskPath(taskId)}/days/${encodeURIComponent(day)}`;
}

// requires : voir `dayPath` ; `slot` est validé.
// assigns  : envoie `PUT /tasks/{id}/days/{day}`.
// ensures  : le créneau est enregistré ; lève `ApiError` sinon.
async function putDay(
  session: TaskSession,
  taskId: string,
  day: string,
  slot: TaskDaySlot,
): Promise<void> {
  await session.request({
    method: "PUT",
    path: dayPath(taskId, day),
    schema: TaskDayReadSchema,
    body: slot,
  });
}

// requires : voir `dayPath`.
// assigns  : envoie `DELETE /tasks/{id}/days/{day}`.
// ensures  : le jour est retiré ; lève `ApiError` sinon.
async function deleteDay(session: TaskSession, taskId: string, day: string): Promise<void> {
  await session.request({
    method: "DELETE",
    path: dayPath(taskId, day),
    schema: z.undefined(),
  });
}

// requires : `taskId` vient d'une liste de choix, `draft` d'un formulaire : aucun n'est sûr.
// assigns  : ajoute un jour à la tâche.
// ensures  : renvoie `done`, ou l'erreur à afficher. `PUT` remplacerait sans prévenir le créneau
//            d'un jour existant : la tâche est donc relue d'abord, et un jour déjà planifié est
//            refusé au lieu d'être écrasé.
export async function placeTask(
  session: TaskSession,
  taskId: string,
  draft: DayDraft,
): Promise<DayActionResult> {
  if (!isTaskId(taskId)) {
    return rejected(PLANNING_MESSAGES.chooseTask, false);
  }
  const checked = checkDayRow(draft);
  if (typeof checked === "string") {
    return rejected(checked, true);
  }
  const { day, ...slot } = checked;
  try {
    const task = await loadTask(session, taskId);
    if (task.days.some((planned) => planned.day === day)) {
      return { status: "error", message: PLANNING_MESSAGES.alreadyPlanned, stale: true };
    }
    await putDay(session, taskId, day, slot);
  } catch (error) {
    return failure(error, PLANNING_MESSAGES.conflict);
  }
  return {
    status: "done",
    message: `Tâche placée le ${formatDay(day)}, ${formatSlot(slot.start_hour, slot.duration_hours)}.`,
    day,
    hour: slot.start_hour,
  };
}

// requires : `entry` est la case ouverte ; `current` son créneau actuel ; `draft` la saisie.
// assigns  : modifie le créneau du jour, ou place la tâche au nouveau jour puis retire l'ancien.
// ensures  : renvoie `done`, ou l'erreur à afficher. L'API n'a pas de déplacement en une seule
//            opération : le nouveau jour est créé **avant** le retrait de l'ancien. Un échec entre
//            les deux laisse la tâche aux deux jours, ce qui est signalé, mais ne la perd jamais.
export async function moveTaskDay(
  session: TaskSession,
  entry: { readonly taskId: string; readonly day: string },
  current: TaskDaySlot,
  draft: DayDraft,
): Promise<DayActionResult> {
  const checked = checkDayRow(draft);
  if (typeof checked === "string") {
    return rejected(checked, true);
  }
  const { day, ...slot } = checked;
  const sameDay = day === entry.day;
  if (
    sameDay &&
    slot.start_hour === current.start_hour &&
    slot.duration_hours === current.duration_hours
  ) {
    return rejected(PLANNING_MESSAGES.unchangedSlot, false);
  }

  try {
    if (!sameDay) {
      // Même précaution que `placeTask` : ne pas écraser un créneau existant ce jour-là.
      const task = await loadTask(session, entry.taskId);
      if (task.days.some((planned) => planned.day === day)) {
        return { status: "error", message: PLANNING_MESSAGES.alreadyPlanned, stale: true };
      }
    }
    await putDay(session, entry.taskId, day, slot);
  } catch (error) {
    return failure(error, PLANNING_MESSAGES.conflict);
  }

  if (!sameDay) {
    try {
      await deleteDay(session, entry.taskId, entry.day);
    } catch (error) {
      // `404` : l'ancien jour a déjà disparu (autre onglet). Le résultat est celui voulu.
      if (!isNotFound(error)) {
        return { status: "error", message: PLANNING_MESSAGES.moveIncomplete, stale: true };
      }
    }
  }
  return {
    status: "done",
    message: `Tâche déplacée au ${formatDay(day)}, ${formatSlot(slot.start_hour, slot.duration_hours)}.`,
    day,
    hour: slot.start_hour,
  };
}

// requires : `entry` est la case ouverte et `current` son jour actuel ; `status` un statut connu.
// assigns  : change le statut du jour ; l'API date elle-même la réalisation.
// ensures  : renvoie `done`, ou l'erreur à afficher. Réactiver un jour annulé échoue (`409`) si son
//            créneau a été repris entre-temps.
export async function changeDayStatus(
  session: TaskSession,
  entry: { readonly taskId: string; readonly day: string },
  current: { readonly start_hour: number; readonly status: DayStatus },
  status: DayStatus,
): Promise<DayActionResult> {
  if (status === current.status) {
    return rejected(PLANNING_MESSAGES.unchangedStatus, false);
  }
  const body: TaskDayStatusUpdate = { status };
  try {
    await session.request({
      method: "PATCH",
      path: dayPath(entry.taskId, entry.day),
      schema: TaskDayReadSchema,
      body,
    });
  } catch (error) {
    return failure(error, PLANNING_MESSAGES.reactivateConflict);
  }
  return {
    status: "done",
    message: `Statut enregistré : ${STATUS_LABELS[status].toLowerCase()}.`,
    day: entry.day,
    hour: current.start_hour,
  };
}

// requires : `entry` est la case ouverte ; `hour` son heure de début.
// assigns  : retire ce jour de la tâche, qui garde ses autres jours.
// ensures  : renvoie `done`, ou l'erreur à afficher ; l'API refuse (`409`) de retirer le dernier
//            jour d'une tâche.
export async function removeTaskDay(
  session: TaskSession,
  entry: { readonly taskId: string; readonly day: string },
  hour: number,
): Promise<DayActionResult> {
  try {
    await deleteDay(session, entry.taskId, entry.day);
  } catch (error) {
    return failure(error, PLANNING_MESSAGES.lastDay);
  }
  return {
    status: "done",
    message: `Tâche retirée du ${formatDay(entry.day)}.`,
    day: entry.day,
    hour,
  };
}

// requires : `session` est le gestionnaire de l'onglet ; `draft` la saisie du panneau, avec le seul
//            créneau `slot`.
// assigns  : envoie `POST /tasks` si la saisie est valide.
// ensures  : renvoie la réussite et la position de la tâche dans la grille, ou l'échec. Une saisie
//            refusée n'envoie rien et porte l'erreur de chaque champ. Les contrôles sont ceux du
//            formulaire complet : une tâche créée ici n'échappe à aucune limite.
export async function createTaskInSlot(
  session: TaskSession,
  draft: Omit<TaskDraft, "days">,
  slot: DayDraft,
): Promise<DayActionResult> {
  const checked = validateTaskDraft({ ...draft, days: [slot] });
  if ("fields" in checked) {
    return {
      status: "error",
      message: TASK_MESSAGES.fixFields,
      fields: checked.fields,
      stale: false,
    };
  }
  try {
    await session.request({
      method: "POST",
      path: `${API_PREFIX}/tasks`,
      schema: TaskReadSchema,
      body: checked.body,
    });
  } catch (error) {
    return failure(error, PLANNING_MESSAGES.conflict);
  }
  // Saisie déjà validée : ces conversions ne peuvent pas échouer.
  const hour = Number(slot.startHour);
  return {
    status: "done",
    message: `Tâche créée le ${formatDay(slot.day)}, ${formatSlot(hour, Number(slot.durationHours))}.`,
    day: slot.day,
    hour,
  };
}
