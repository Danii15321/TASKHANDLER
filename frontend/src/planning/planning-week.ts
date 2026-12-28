// Calculs de dates de la grille.
//
// Un jour est une chaîne `AAAA-MM-JJ`, sans heure ni fuseau. Tous les calculs se font en UTC : le
// passage à l'heure d'été, qui donne des journées de 23 ou 25 heures, ne peut pas les décaler.
// Les chaînes `AAAA-MM-JJ` se comparent dans l'ordre chronologique.
import { FIRST_ALLOWED_DAY, LAST_ALLOWED_DAY } from "@/api/schemas";

// Période de jours consécutifs, bornes comprises.
export interface Period {
  readonly start: string;
  readonly end: string;
}

export const DAYS_PER_WEEK = 7;
const MILLISECONDS_PER_DAY = 86_400_000;

// Éléments de l'en-tête d'une ligne : « lundi », « 28 », « déc. ».
const WEEKDAY_FORMAT = new Intl.DateTimeFormat("fr-FR", { weekday: "long", timeZone: "UTC" });
const DAY_NUMBER_FORMAT = new Intl.DateTimeFormat("fr-FR", { day: "numeric", timeZone: "UTC" });
const SHORT_MONTH_FORMAT = new Intl.DateTimeFormat("fr-FR", { month: "short", timeZone: "UTC" });
// Bornes de la période affichée, par exemple « 28 décembre 2026 », ou « 28 décembre » quand
// l'année de l'autre borne suffit.
const DAY_MONTH_FORMAT = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const LONG_DATE_FORMAT = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" });

// requires : `day` est un jour `AAAA-MM-JJ` réel.
// assigns  : rien.
// ensures  : renvoie l'instant UTC du début de ce jour.
function utcDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

// requires : `day` est un jour réel ; `count` un entier, négatif pour reculer.
// assigns  : rien.
// ensures  : renvoie le jour situé `count` jours plus tard.
export function addDays(day: string, count: number): string {
  return new Date(utcDate(day).getTime() + count * MILLISECONDS_PER_DAY).toISOString().slice(0, 10);
}

// requires : `day` est un jour réel.
// assigns  : rien.
// ensures  : renvoie le lundi de sa semaine (semaine ISO 8601, du lundi au dimanche).
export function mondayOf(day: string): string {
  // `getUTCDay` compte à partir du dimanche (0) : le décalage le ramène au lundi.
  const sinceMonday = (utcDate(day).getUTCDay() + 6) % DAYS_PER_WEEK;
  return addDays(day, -sinceMonday);
}

// requires : `monday` est le lundi d'une semaine qui contient au moins un jour admis par l'API.
// assigns  : rien.
// ensures  : renvoie la semaine, rognée aux jours admis (2000 à 2100) : la première et la
//            dernière semaine sont incomplètes au lieu de provoquer un refus de l'API.
export function weekPeriod(monday: string): Period {
  const sunday = addDays(monday, DAYS_PER_WEEK - 1);
  return {
    start: monday < FIRST_ALLOWED_DAY ? FIRST_ALLOWED_DAY : monday,
    end: sunday > LAST_ALLOWED_DAY ? LAST_ALLOWED_DAY : sunday,
  };
}

// requires : `monday` est un lundi ; `offset` vaut -1 ou 1.
// assigns  : rien.
// ensures  : renvoie le lundi voisin, ou `undefined` si sa semaine ne contient aucun jour admis.
export function neighbourWeek(monday: string, offset: -1 | 1): string | undefined {
  const target = addDays(monday, offset * DAYS_PER_WEEK);
  const outside =
    addDays(target, DAYS_PER_WEEK - 1) < FIRST_ALLOWED_DAY || target > LAST_ALLOWED_DAY;
  return outside ? undefined : target;
}

// requires : les bornes sont des jours réels.
// assigns  : rien.
// ensures  : renvoie le nombre de jours de la période, bornes comprises ; zéro ou moins si la fin
//            précède le début.
export function periodLength(period: Period): number {
  const elapsed = utcDate(period.end).getTime() - utcDate(period.start).getTime();
  return elapsed / MILLISECONDS_PER_DAY + 1;
}

// requires : la période est dans l'ordre.
// assigns  : rien.
// ensures  : renvoie chaque jour de la période, dans l'ordre.
export function daysOf(period: Period): readonly string[] {
  return Array.from({ length: periodLength(period) }, (_, index) => addDays(period.start, index));
}

// Jour découpé pour l'en-tête d'une ligne, où le numéro est mis en valeur.
export interface DayParts {
  readonly weekday: string;
  readonly number: string;
  readonly month: string;
}

// requires : `day` est un jour réel.
// assigns  : rien.
// ensures  : renvoie le jour de la semaine, le numéro et le mois abrégé.
export function dayParts(day: string): DayParts {
  const date = utcDate(day);
  return {
    weekday: WEEKDAY_FORMAT.format(date),
    number: DAY_NUMBER_FORMAT.format(date),
    month: SHORT_MONTH_FORMAT.format(date),
  };
}

// requires : la période est dans l'ordre.
// assigns  : rien.
// ensures  : renvoie la période en toutes lettres, sans répéter le mois ni l'année communs aux
//            deux bornes : « Du 4 au 10 janvier 2027 ».
export function formatPeriod(period: Period): string {
  const start = utcDate(period.start);
  const end = LONG_DATE_FORMAT.format(utcDate(period.end));
  // Les chaînes `AAAA-MM-JJ` commencent par l'année, puis le mois.
  if (period.start.slice(0, 7) === period.end.slice(0, 7)) {
    return `Du ${DAY_NUMBER_FORMAT.format(start)} au ${end}`;
  }
  const sameYear = period.start.slice(0, 4) === period.end.slice(0, 4);
  return `Du ${(sameYear ? DAY_MONTH_FORMAT : LONG_DATE_FORMAT).format(start)} au ${end}`;
}
