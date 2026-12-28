// Présentation des tâches : libellés en français, dates et créneaux lisibles.
//
// Ces fonctions ne produisent que du texte, que React insère comme tel : aucune ne construit de
// HTML.
import { HOURS_PER_DAY, type DayStatus, type Priority } from "@/api/schemas";

// Libellés des priorités, dans l'ordre du formulaire.
export const PRIORITY_LABELS: Readonly<Record<Priority, string>> = {
  low: "Basse",
  medium: "Moyenne",
  high: "Haute",
};

// Libellés des statuts d'un jour.
export const STATUS_LABELS: Readonly<Record<DayStatus, string>> = {
  todo: "À faire",
  in_progress: "En cours",
  done: "Terminé",
  cancelled: "Annulé",
};

// Jour complet, par exemple « mardi 1 décembre 2026 ». Le jour est une date sans heure : il est
// lu et affiché en UTC pour qu'aucun fuseau ne le décale d'une journée.
const DAY_FORMAT = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

// Horodatage dans le fuseau local de l'utilisateur, par exemple « 1 déc. 2026, 14:05 ».
const TIMESTAMP_FORMAT = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeStyle: "short",
});

// requires : `day` est un jour `AAAA-MM-JJ` validé par le schéma de l'API.
// assigns  : rien.
// ensures  : renvoie le jour en toutes lettres.
export function formatDay(day: string): string {
  return DAY_FORMAT.format(new Date(`${day}T00:00:00Z`));
}

// requires : `timestamp` est un horodatage ISO 8601 avec fuseau, validé par le schéma.
// assigns  : rien.
// ensures  : renvoie la date et l'heure dans le fuseau local.
export function formatTimestamp(timestamp: string): string {
  return TIMESTAMP_FORMAT.format(new Date(timestamp));
}

// requires : `hour` est un entier de 0 à 24.
// assigns  : rien.
// ensures  : renvoie l'heure au format `HH:00`.
export function formatHour(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

// requires : `startHour` de 0 à 23, `durationHours` de 1 à 24, sans dépasser minuit.
// assigns  : rien.
// ensures  : renvoie le créneau, par exemple « 08:00 – 10:00 ». La fin peut valoir `24:00`.
export function formatSlot(startHour: number, durationHours: number): string {
  return `${formatHour(startHour)} – ${formatHour(Math.min(startHour + durationHours, HOURS_PER_DAY))}`;
}

// requires : `durationHours` de 1 à 24.
// assigns  : rien.
// ensures  : renvoie la durée lisible, par exemple « 1 heure » ou « 3 heures ».
export function formatDuration(durationHours: number): string {
  return durationHours === 1 ? "1 heure" : `${String(durationHours)} heures`;
}

// requires : `now` est l'instant courant.
// assigns  : rien.
// ensures  : renvoie la date du jour dans le fuseau local, au format `AAAA-MM-JJ` d'un champ date.
export function localDay(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${String(now.getFullYear())}-${month}-${day}`;
}
