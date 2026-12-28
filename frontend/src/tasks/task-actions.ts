// Logique des tâches, séparée des écrans pour être testée seule.
//
// Règles communes :
// - Tout passe par le gestionnaire de session : le jeton d'accès n'est jamais manipulé ici.
// - Les contrôles locaux reprennent les limites de l'API pour guider l'utilisateur ; l'API reste
//   la seule validation qui fait foi.
// - Une tâche inexistante et celle d'un autre utilisateur reçoivent le même `404` de l'API : le
//   message affiché est donc le même, « introuvable », sans rien supposer de plus.
// - Un conflit (`409`) ne concerne que les tâches de l'utilisateur lui-même : le message reste
//   général et ne cite aucune autre tâche.
import { z } from "zod";

import { ApiError, userMessage } from "@/api/errors";
import {
  API_PREFIX,
  FIRST_ALLOWED_DAY,
  HOURS_PER_DAY,
  LAST_ALLOWED_DAY,
  MAX_TASK_DAYS,
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_PAGE_SIZE,
  TASK_TITLE_MAX_LENGTH,
  TaskPageSchema,
  TaskReadSchema,
  type Priority,
  type TaskCreate,
  type TaskDayCreate,
  type TaskPage,
  type TaskRead,
  type TaskUpdate,
} from "@/api/schemas";
import type { SessionManager } from "@/session/session-manager";

// Seule capacité du gestionnaire de session utilisée ici : les requêtes authentifiées.
export type TaskSession = Pick<SessionManager, "request">;

// Messages affichés.
export const TASK_MESSAGES = {
  titleRequired: "Saisissez un titre.",
  titleTooLong: `Le titre doit contenir au plus ${String(TASK_TITLE_MAX_LENGTH)} caractères.`,
  titleControl: "Le titre contient des caractères invisibles non autorisés.",
  descriptionRequired: "Saisissez une description.",
  descriptionTooLong: `La description doit contenir au plus ${String(TASK_DESCRIPTION_MAX_LENGTH)} caractères.`,
  descriptionControl: "La description contient des caractères invisibles non autorisés.",
  daysCount: `Indiquez entre 1 et ${String(MAX_TASK_DAYS)} jours.`,
  dayInvalid: "Choisissez une date valide, entre 2000 et 2100.",
  dayRepeated: "Ce jour figure déjà plus haut dans la liste.",
  slotInvalid: "Choisissez une heure de début et une durée valides.",
  slotPastMidnight: "Ce créneau dépasse minuit : réduisez la durée ou avancez l’heure de début.",
  fixFields: "Corrigez les champs signalés.",
  slotConflict:
    "Un de ces créneaux chevauche une autre de vos tâches. Choisissez d’autres horaires.",
  refused: "Certaines informations ont été refusées. Vérifiez les champs et réessayez.",
  notFound: "Tâche introuvable. Elle a peut-être été supprimée.",
  unchanged: "Aucune modification à enregistrer.",
} as const;

// Saisie d'un jour dans le formulaire de création : des chaînes, telles que les champs les
// donnent. Les nombres ne sont produits qu'après validation.
export interface DayDraft {
  readonly day: string;
  readonly startHour: string;
  readonly durationHours: string;
}

// Saisie du formulaire de création.
export interface TaskDraft {
  readonly title: string;
  readonly description: string;
  readonly priority: Priority;
  readonly days: readonly DayDraft[];
}

// Saisie du formulaire de modification : les jours se gèrent dans la grille (`src/planning/`).
export type TaskEdit = Omit<TaskDraft, "days">;

// Erreurs rattachées aux champs. `dayRows[i]` concerne la ligne `i` des jours.
export interface TaskFieldErrors {
  readonly title?: string;
  readonly description?: string;
  readonly days?: string;
  readonly dayRows?: readonly (string | undefined)[];
}

// Résultat d'un envoi de formulaire.
export type TaskFormState =
  | { readonly status: "idle" }
  | { readonly status: "success"; readonly task: TaskRead }
  | { readonly status: "error"; readonly message: string; readonly fields: TaskFieldErrors };

export const INITIAL_TASK_FORM_STATE: TaskFormState = { status: "idle" };

// Résultat d'une suppression.
export type TaskDeleteResult =
  { readonly status: "deleted" } | { readonly status: "error"; readonly message: string };

// Format d'un identifiant de tâche : un UUID. Vérifié avant de construire le moindre chemin.
const TASK_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Jour au format ISO 8601 `AAAA-MM-JJ`.
const ISO_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
// Caractères de contrôle Unicode (catégorie `Cc`), octet NUL compris : refusés par l'API.
const CONTROL_CHARACTERS = /\p{Cc}/u;
// Mêmes caractères, sauf le retour à la ligne et la tabulation, permis dans une description.
const DESCRIPTION_FORBIDDEN_CONTROLS = /[^\P{Cc}\n\t]/u;

// requires : `value` est une chaîne quelconque.
// assigns  : rien.
// ensures  : renvoie le nombre de points de code, comme `len` en Python côté API : un émoji
//            compte pour un caractère, et non pour les deux unités UTF-16 de `.length`.
function codePointLength(value: string): number {
  return Array.from(value).length;
}

// requires : `value` est une valeur quelconque, par exemple un segment d'adresse.
// assigns  : rien.
// ensures  : vrai si `value` a exactement la forme d'un identifiant de tâche.
export function isTaskId(value: string): boolean {
  return TASK_ID_PATTERN.test(value);
}

// requires : `taskId` a passé `isTaskId`.
// assigns  : rien.
// ensures  : renvoie le chemin de la tâche dans l'API. `encodeURIComponent` est redondant après
//            la vérification du format, mais garantit qu'aucun caractère ne change de route.
export function taskPath(taskId: string): string {
  return `${API_PREFIX}/tasks/${encodeURIComponent(taskId)}`;
}

// requires : `raw` est la saisie brute du titre.
// assigns  : rien.
// ensures  : renvoie le titre tel qu'il sera envoyé (sans espaces autour), et son éventuelle
//            erreur.
export function checkTitle(raw: string): { readonly value: string; readonly error?: string } {
  const value = raw.trim();
  if (value === "") {
    return { value, error: TASK_MESSAGES.titleRequired };
  }
  if (codePointLength(value) > TASK_TITLE_MAX_LENGTH) {
    return { value, error: TASK_MESSAGES.titleTooLong };
  }
  if (CONTROL_CHARACTERS.test(value)) {
    return { value, error: TASK_MESSAGES.titleControl };
  }
  return { value };
}

// requires : `raw` est la saisie brute de la description.
// assigns  : rien.
// ensures  : renvoie la description telle qu'elle sera envoyée et son éventuelle erreur. Les fins
//            de ligne sont ramenées à `\n` : un `\r\n` compterait deux caractères côté API.
export function checkDescription(raw: string): { readonly value: string; readonly error?: string } {
  const value = raw.replace(/\r\n?/g, "\n").trim();
  if (value === "") {
    return { value, error: TASK_MESSAGES.descriptionRequired };
  }
  if (codePointLength(value) > TASK_DESCRIPTION_MAX_LENGTH) {
    return { value, error: TASK_MESSAGES.descriptionTooLong };
  }
  if (DESCRIPTION_FORBIDDEN_CONTROLS.test(value)) {
    return { value, error: TASK_MESSAGES.descriptionControl };
  }
  return { value };
}

// requires : `value` est la saisie brute d'un jour.
// assigns  : rien.
// ensures  : vrai si `value` est une date réelle au format `AAAA-MM-JJ`, dans les bornes de
//            l'API. Le 30 février, par exemple, est refusé.
export function isAllowedDay(value: string): boolean {
  if (!ISO_DAY_PATTERN.test(value)) {
    return false;
  }
  // Lecture en UTC : le fuseau local ne peut pas décaler la date contrôlée. Une date impossible
  // est soit invalide, soit reportée au mois suivant : l'aller-retour la démasque.
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    return false;
  }
  // Les chaînes `AAAA-MM-JJ` se comparent dans l'ordre chronologique.
  return value >= FIRST_ALLOWED_DAY && value <= LAST_ALLOWED_DAY;
}

// requires : `value` est la saisie brute d'un nombre entier.
// assigns  : rien.
// ensures  : renvoie l'entier s'il est écrit en chiffres et compris entre `min` et `max` ;
//            `undefined` sinon.
function boundedInt(value: string, min: number, max: number): number | undefined {
  if (!/^\d{1,2}$/.test(value)) {
    return undefined;
  }
  const parsed = Number(value);
  return parsed >= min && parsed <= max ? parsed : undefined;
}

// requires : `row` est une ligne de jour saisie.
// assigns  : rien.
// ensures  : renvoie le jour prêt à l'envoi, ou le message d'erreur de la ligne.
export function checkDayRow(row: DayDraft): TaskDayCreate | string {
  if (!isAllowedDay(row.day)) {
    return TASK_MESSAGES.dayInvalid;
  }
  const start = boundedInt(row.startHour, 0, HOURS_PER_DAY - 1);
  const duration = boundedInt(row.durationHours, 1, HOURS_PER_DAY);
  if (start === undefined || duration === undefined) {
    return TASK_MESSAGES.slotInvalid;
  }
  if (start + duration > HOURS_PER_DAY) {
    return TASK_MESSAGES.slotPastMidnight;
  }
  return { day: row.day, start_hour: start, duration_hours: duration };
}

// requires : `draft` est la saisie du formulaire de création.
// assigns  : rien.
// ensures  : renvoie le corps de `POST /tasks` si la saisie respecte les limites de l'API ;
//            sinon les erreurs de chaque champ.
export function validateTaskDraft(
  draft: TaskDraft,
): { readonly body: TaskCreate } | { readonly fields: TaskFieldErrors } {
  const title = checkTitle(draft.title);
  const description = checkDescription(draft.description);
  const countError =
    draft.days.length < 1 || draft.days.length > MAX_TASK_DAYS
      ? TASK_MESSAGES.daysCount
      : undefined;

  const days: TaskDayCreate[] = [];
  const seen = new Set<string>();
  const dayRows = draft.days.map((row): string | undefined => {
    const checked = checkDayRow(row);
    if (typeof checked === "string") {
      return checked;
    }
    // L'API refuse deux fois le même jour : la seconde occurrence est signalée.
    if (seen.has(checked.day)) {
      return TASK_MESSAGES.dayRepeated;
    }
    seen.add(checked.day);
    days.push(checked);
    return undefined;
  });

  const fields: TaskFieldErrors = {
    ...(title.error === undefined ? {} : { title: title.error }),
    ...(description.error === undefined ? {} : { description: description.error }),
    ...(countError === undefined ? {} : { days: countError }),
    ...(dayRows.some((error) => error !== undefined) ? { dayRows } : {}),
  };
  if (Object.keys(fields).length > 0) {
    return { fields };
  }
  return {
    body: { title: title.value, description: description.value, priority: draft.priority, days },
  };
}

// requires : `error` est une valeur levée par un appel à l'API.
// assigns  : rien.
// ensures  : renvoie le message à afficher : introuvable, conflit de créneau, saisie refusée,
//            délai précis pour une limite atteinte, ou message générique de la catégorie.
export function taskErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return userMessage(error);
  }
  switch (error.kind) {
    case "not_found":
      return TASK_MESSAGES.notFound;
    case "conflict":
      return TASK_MESSAGES.slotConflict;
    case "validation":
      return TASK_MESSAGES.refused;
    case "rate_limited":
      return error.retryAfterSeconds === undefined
        ? userMessage(error)
        : `Trop de requêtes. Réessayez dans ${String(error.retryAfterSeconds)} secondes.`;
    default:
      return userMessage(error);
  }
}

// requires : `error` a été levée par un appel à l'API.
// assigns  : rien.
// ensures  : vrai si `error` signale une tâche introuvable (absente, ou appartenant à un autre).
export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.kind === "not_found";
}

// requires : `session` est le gestionnaire de l'onglet ; `cursor` vient de la page précédente,
//            ou vaut `null` pour la première.
// assigns  : envoie `GET /tasks`.
// ensures  : renvoie une page validée ; lève `ApiError` en cas d'échec.
export function loadTaskPage(
  session: TaskSession,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<TaskPage> {
  // `URLSearchParams` encode chaque valeur : le curseur ne peut pas ajouter de paramètre.
  const query = new URLSearchParams({ limit: String(TASK_PAGE_SIZE) });
  if (cursor !== null) {
    query.set("cursor", cursor);
  }
  return session.request({
    method: "GET",
    path: `${API_PREFIX}/tasks?${query.toString()}`,
    schema: TaskPageSchema,
    ...(signal === undefined ? {} : { signal }),
  });
}

// requires : `session` est le gestionnaire de l'onglet ; `taskId` vient de l'adresse de la page.
// assigns  : envoie `GET /tasks/{id}` si l'identifiant a la bonne forme.
// ensures  : renvoie la tâche validée ; lève `ApiError("not_found")` sans aucune requête si
//            l'identifiant est mal formé, et `ApiError` pour tout échec de l'API.
export async function loadTask(
  session: TaskSession,
  taskId: string,
  signal?: AbortSignal,
): Promise<TaskRead> {
  if (!isTaskId(taskId)) {
    throw new ApiError("not_found");
  }
  return session.request({
    method: "GET",
    path: taskPath(taskId),
    schema: TaskReadSchema,
    ...(signal === undefined ? {} : { signal }),
  });
}

// requires : `session` est le gestionnaire de l'onglet ; `draft` la saisie du formulaire.
// assigns  : crée la tâche si la saisie est valide.
// ensures  : renvoie `success` avec la tâche créée, ou une erreur rattachée aux champs, au
//            créneau en conflit, à une limite atteinte ou à une panne.
export async function submitCreateTask(
  session: TaskSession,
  draft: TaskDraft,
): Promise<TaskFormState> {
  const checked = validateTaskDraft(draft);
  if ("fields" in checked) {
    return { status: "error", message: TASK_MESSAGES.fixFields, fields: checked.fields };
  }
  try {
    const task = await session.request({
      method: "POST",
      path: `${API_PREFIX}/tasks`,
      schema: TaskReadSchema,
      body: checked.body,
    });
    return { status: "success", task };
  } catch (error) {
    return { status: "error", message: taskErrorMessage(error), fields: {} };
  }
}

// requires : `original` est la tâche affichée ; `edit` la saisie du formulaire de modification.
// assigns  : rien.
// ensures  : renvoie le corps de `PATCH`, limité aux champs réellement changés ; `unchanged` si
//            rien ne change (l'API refuserait un corps vide) ; sinon les erreurs des champs.
export function validateTaskEdit(
  original: TaskRead,
  edit: TaskEdit,
):
  | { readonly changes: TaskUpdate }
  | { readonly unchanged: true }
  | { readonly fields: TaskFieldErrors } {
  const title = checkTitle(edit.title);
  const description = checkDescription(edit.description);
  const fields: TaskFieldErrors = {
    ...(title.error === undefined ? {} : { title: title.error }),
    ...(description.error === undefined ? {} : { description: description.error }),
  };
  if (Object.keys(fields).length > 0) {
    return { fields };
  }
  const changes: TaskUpdate = {
    ...(title.value === original.title ? {} : { title: title.value }),
    ...(description.value === original.description ? {} : { description: description.value }),
    ...(edit.priority === original.priority ? {} : { priority: edit.priority }),
  };
  return Object.keys(changes).length === 0 ? { unchanged: true } : { changes };
}

// requires : `session` est le gestionnaire de l'onglet ; `original` la tâche affichée, dont
//            l'identifiant vient d'une réponse validée de l'API.
// assigns  : modifie la tâche si la saisie est valide et change quelque chose.
// ensures  : renvoie `success` avec la tâche à jour, ou une erreur (champs, aucune modification,
//            tâche introuvable, limite, panne).
export async function submitUpdateTask(
  session: TaskSession,
  original: TaskRead,
  edit: TaskEdit,
): Promise<TaskFormState> {
  const checked = validateTaskEdit(original, edit);
  if ("fields" in checked) {
    return { status: "error", message: TASK_MESSAGES.fixFields, fields: checked.fields };
  }
  if ("unchanged" in checked) {
    return { status: "error", message: TASK_MESSAGES.unchanged, fields: {} };
  }
  try {
    const task = await session.request({
      method: "PATCH",
      path: taskPath(original.id),
      schema: TaskReadSchema,
      body: checked.changes,
    });
    return { status: "success", task };
  } catch (error) {
    return { status: "error", message: taskErrorMessage(error), fields: {} };
  }
}

// requires : `session` est le gestionnaire de l'onglet ; `taskId` l'identifiant d'une tâche
//            affichée, venu d'une réponse validée de l'API.
// assigns  : supprime la tâche et tous ses jours.
// ensures  : renvoie `deleted`, ou une erreur dont le message ne révèle rien de plus que
//            « introuvable » si l'API répond `404`.
export async function deleteTask(session: TaskSession, taskId: string): Promise<TaskDeleteResult> {
  if (!isTaskId(taskId)) {
    return { status: "error", message: TASK_MESSAGES.notFound };
  }
  try {
    await session.request({ method: "DELETE", path: taskPath(taskId), schema: z.undefined() });
    return { status: "deleted" };
  } catch (error) {
    return { status: "error", message: taskErrorMessage(error) };
  }
}
