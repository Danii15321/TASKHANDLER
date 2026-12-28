// Schémas des échanges avec l'API.
//
// Ces schémas zod sont l'unique description de l'API côté frontend : les types TypeScript en sont
// déduits (`z.infer`), et chaque réponse est validée à l'exécution avant usage. Une réponse de
// l'API est une donnée externe, traitée comme non fiable (OWASP API10).
//
// `contract.test.ts` compare chacun de ces schémas à `openapi.json`, la copie du contrat exportée
// par le backend : un champ renommé, ajouté ou retiré d'un côté fait échouer les tests.
import { z } from "zod";

// Préfixe versionné de toutes les routes métier de l'API.
export const API_PREFIX = "/api/v1";

// Un JWT : trois segments base64url séparés par des points. Borné, pour ne jamais conserver en
// mémoire une valeur démesurée renvoyée par erreur.
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

// Limites des mots de passe, identiques à l'API (`password_policy.py`).
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
// Longueur maximale d'une adresse e-mail (RFC 5321), identique à l'API.
export const EMAIL_MAX_LENGTH = 320;

// Format exact d'un jeton à usage unique reçu par e-mail : `secrets.token_urlsafe(32)`.
export const ONE_TIME_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const OneTimeTokenSchema = z.string().regex(ONE_TIME_TOKEN_PATTERN);

// Corps de `POST /auth/register`. La politique complète (mots de passe courants, ressemblance
// avec l'adresse) reste vérifiée par l'API, seule à faire foi.
export const RegisterRequestSchema = z.strictObject({
  email: z.string().min(1).max(EMAIL_MAX_LENGTH),
  password: z.string().max(PASSWORD_MAX_LENGTH),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

// Réponse uniforme `202` de l'inscription et du mot de passe oublié, adresse connue ou non.
export const AcceptedResponseSchema = z.strictObject({ status: z.literal("accepted") });

// Corps de `POST /auth/verify-email`.
export const VerifyEmailRequestSchema = z.strictObject({ token: OneTimeTokenSchema });

// Corps de `POST /auth/password/forgot`.
export const ForgotPasswordRequestSchema = z.strictObject({
  email: z.string().min(1).max(EMAIL_MAX_LENGTH),
});

// Corps de `POST /auth/password/reset`.
export const ResetPasswordRequestSchema = z.strictObject({
  token: OneTimeTokenSchema,
  new_password: z.string().max(PASSWORD_MAX_LENGTH),
});

// Corps de `POST /auth/login`, aux limites de l'API.
export const LoginRequestSchema = z.strictObject({
  email: z.string().min(1).max(EMAIL_MAX_LENGTH),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

// Corps de `POST /users/me/password` : le mot de passe actuel est la réauthentification.
export const PasswordChangeRequestSchema = z.strictObject({
  current_password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  new_password: z.string().max(PASSWORD_MAX_LENGTH),
});

// Corps de `DELETE /users/me`.
export const AccountDeletionRequestSchema = z.strictObject({
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

// Réponse de la connexion et du renouvellement. `strictObject` : un champ inattendu (par exemple
// un jeton de renouvellement réapparu dans le corps) fait rejeter la réponse entière.
export const TokenResponseSchema = z.strictObject({
  access_token: z.string().max(4096).regex(JWT_PATTERN),
  token_type: z.literal("bearer"),
  // Quinze minutes côté API ; la borne haute protège d'une valeur aberrante.
  expires_in: z.int().positive().max(3600),
});
export type TokenResponse = z.infer<typeof TokenResponseSchema>;

// Erreur au format RFC 9457. `looseObject`, comme le contrat : la RFC autorise des champs
// d'extension. Seul `request_id` sert ; le détail brut n'est jamais affiché à l'utilisateur.
export const ProblemSchema = z.looseObject({
  type: z.string(),
  title: z.string(),
  status: z.int(),
  detail: z.string().optional(),
  request_id: z.string().max(64),
  errors: z
    .array(
      z.looseObject({
        loc: z.array(z.union([z.string(), z.int()])).optional(),
        message: z.string().optional(),
        type: z.string().optional(),
      }),
    )
    .optional(),
});
export type Problem = z.infer<typeof ProblemSchema>;

// --- Tâches -------------------------------------------------------------------------------------

// Limites des tâches, identiques à l'API (`app/modules/tasks/models.py` et `schemas.py`).
export const TASK_TITLE_MAX_LENGTH = 200;
export const TASK_DESCRIPTION_MAX_LENGTH = 5000;
// Au plus 31 jours par création, comme la période maximale de la grille.
export const MAX_TASK_DAYS = 31;
export const HOURS_PER_DAY = 24;
// Jours admis par l'API, bornes comprises.
export const FIRST_ALLOWED_DAY = "2000-01-01";
export const LAST_ALLOWED_DAY = "2100-12-31";
// Taille d'une page de la liste : l'API en accepte 100 au plus.
export const TASK_PAGE_SIZE = 20;
const TASK_PAGE_MAX_SIZE = 100;
// Curseur de pagination : base64 URL-safe sans remplissage, 200 caractères au plus côté API.
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;

// Priorité d'une tâche et statut d'un jour. Des listes fermées : une valeur inconnue renvoyée par
// l'API fait rejeter la réponse, au lieu d'être affichée telle quelle.
export const PrioritySchema = z.enum(["low", "medium", "high"]);
export type Priority = z.infer<typeof PrioritySchema>;
export const DayStatusSchema = z.enum(["todo", "in_progress", "done", "cancelled"]);
export type DayStatus = z.infer<typeof DayStatusSchema>;

// Heure de début (0 à 23) et durée (1 à 24 heures), en heures entières.
const StartHourSchema = z
  .int()
  .min(0)
  .max(HOURS_PER_DAY - 1);
const DurationHoursSchema = z.int().min(1).max(HOURS_PER_DAY);
// Jour au format ISO 8601 `AAAA-MM-JJ`.
const DaySchema = z.iso.date();
// Horodatage avec fuseau horaire, comme l'API les écrit.
const TimestampSchema = z.iso.datetime({ offset: true });

// Jour d'une tâche, donné à sa création.
export const TaskDayCreateSchema = z.strictObject({
  day: DaySchema,
  start_hour: StartHourSchema,
  duration_hours: DurationHoursSchema,
});
export type TaskDayCreate = z.infer<typeof TaskDayCreateSchema>;

// Corps de `POST /tasks`. Les règles fines (titre non vide, caractères de contrôle, créneau qui
// dépasse minuit, jours répétés) sont guidées par le formulaire et vérifiées par l'API.
export const TaskCreateSchema = z.strictObject({
  title: z.string().max(TASK_TITLE_MAX_LENGTH),
  description: z.string().max(TASK_DESCRIPTION_MAX_LENGTH),
  priority: PrioritySchema.default("medium"),
  days: z.array(TaskDayCreateSchema).min(1).max(MAX_TASK_DAYS),
});
export type TaskCreate = z.input<typeof TaskCreateSchema>;

// Corps de `PATCH /tasks/{id}` : seuls les champs présents sont modifiés. Le contrat admet `null`
// (forme Pydantic d'un champ facultatif), mais l'API le refuse : le frontend ne l'envoie jamais.
export const TaskUpdateSchema = z.strictObject({
  title: z.string().max(TASK_TITLE_MAX_LENGTH).nullable().optional(),
  description: z.string().max(TASK_DESCRIPTION_MAX_LENGTH).nullable().optional(),
  priority: PrioritySchema.nullable().optional(),
});
export type TaskUpdate = z.input<typeof TaskUpdateSchema>;

// Jour d'une tâche, tel que l'API le renvoie.
export const TaskDayReadSchema = z.strictObject({
  day: DaySchema,
  start_hour: StartHourSchema,
  duration_hours: DurationHoursSchema,
  status: DayStatusSchema,
  completed_at: TimestampSchema.nullable(),
});
export type TaskDayRead = z.infer<typeof TaskDayReadSchema>;

// Tâche complète, description et jours compris. Aucun `user_id` : c'est le demandeur. Titre et
// description sont du texte saisi par un utilisateur : ils ne sont jamais interprétés comme HTML.
export const TaskReadSchema = z.strictObject({
  id: z.uuid(),
  title: z.string().max(TASK_TITLE_MAX_LENGTH),
  description: z.string().max(TASK_DESCRIPTION_MAX_LENGTH),
  priority: PrioritySchema,
  days: z.array(TaskDayReadSchema),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type TaskRead = z.infer<typeof TaskReadSchema>;

// Élément de la liste : sans description ni jours.
export const TaskSummarySchema = z.strictObject({
  id: z.uuid(),
  title: z.string().max(TASK_TITLE_MAX_LENGTH),
  priority: PrioritySchema,
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type TaskSummary = z.infer<typeof TaskSummarySchema>;

// Une page de la liste ; `next_cursor` vaut `null` sur la dernière. Le curseur est opaque : il
// n'est que renvoyé tel quel à l'API, après vérification de son format.
export const TaskPageSchema = z.strictObject({
  items: z.array(TaskSummarySchema).max(TASK_PAGE_MAX_SIZE),
  next_cursor: z.string().regex(CURSOR_PATTERN).nullable(),
});
export type TaskPage = z.infer<typeof TaskPageSchema>;

// --- Grille -------------------------------------------------------------------------------------

// Période maximale d'une demande de grille, bornes comprises (`MAX_DAYS_PER_REQUEST` côté API).
export const MAX_PLANNING_DAYS = 31;
// Nombre maximal de cases renvoyées : au-delà, l'API répond `422`.
export const MAX_PLANNING_ENTRIES = 1000;

// Corps de `PUT /tasks/{id}/days/{day}` : le jour est dans le chemin.
export const TaskDaySlotSchema = z.strictObject({
  start_hour: StartHourSchema,
  duration_hours: DurationHoursSchema,
});
export type TaskDaySlot = z.infer<typeof TaskDaySlotSchema>;

// Corps de `PATCH /tasks/{id}/days/{day}` : le statut seul. `completed_at` est fixé par l'API.
export const TaskDayStatusUpdateSchema = z.strictObject({ status: DayStatusSchema });
export type TaskDayStatusUpdate = z.infer<typeof TaskDayStatusUpdateSchema>;

// Case de la grille : titre et position. `strictObject` : si l'API se mettait à renvoyer la
// description, la réponse serait rejetée au lieu de l'exposer dans la grille.
export const PlanningEntrySchema = z
  .strictObject({
    task_id: z.uuid(),
    title: z.string().max(TASK_TITLE_MAX_LENGTH),
    priority: PrioritySchema,
    day: DaySchema,
    start_hour: StartHourSchema,
    duration_hours: DurationHoursSchema,
    status: DayStatusSchema,
  })
  // Un créneau qui dépasserait minuit déborderait du tableau : la réponse est rejetée.
  .refine((entry) => entry.start_hour + entry.duration_hours <= HOURS_PER_DAY);
export type PlanningEntry = z.infer<typeof PlanningEntrySchema>;

// Contenu de la grille pour une période.
export const PlanningResponseSchema = z.strictObject({
  start: DaySchema,
  end: DaySchema,
  entries: z.array(PlanningEntrySchema).max(MAX_PLANNING_ENTRIES),
});
export type PlanningResponse = z.infer<typeof PlanningResponseSchema>;

// --- Compte -------------------------------------------------------------------------------------

// Vue publique du compte. `strictObject` : une empreinte de mot de passe qui apparaîtrait par
// erreur ferait rejeter la réponse.
export const UserReadSchema = z.strictObject({
  id: z.uuid(),
  email: z.string().min(1).max(EMAIL_MAX_LENGTH),
  email_verified_at: TimestampSchema.nullable(),
  created_at: TimestampSchema,
});
export type UserRead = z.infer<typeof UserReadSchema>;

// Export des données personnelles (RGPD, articles 15 et 20). Les tâches y ont la même forme que
// dans `GET /tasks/{id}` ; les sessions n'y portent que des dates, jamais de jeton.
export const AccountExportSchema = z.strictObject({
  exported_at: TimestampSchema,
  account: UserReadSchema,
  tasks: z.array(TaskReadSchema),
  sessions: z.array(
    z.strictObject({
      created_at: TimestampSchema,
      expires_at: TimestampSchema,
      revoked_at: TimestampSchema.nullable(),
      revocation_reason: z.string().nullable(),
    }),
  ),
});
export type AccountExport = z.infer<typeof AccountExportSchema>;
