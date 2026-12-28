// Tests de la logique des tâches : limites de saisie, corps envoyés et traduction des erreurs.
import { afterEach, describe, expect, test, vi, type Mock } from "vitest";

import { ApiError } from "@/api/errors";
import type { TaskRead } from "@/api/schemas";
import type { AuthenticatedRequest } from "@/session/session-manager";
import {
  checkDescription,
  checkTitle,
  deleteTask,
  isTaskId,
  loadTask,
  loadTaskPage,
  submitCreateTask,
  submitUpdateTask,
  TASK_MESSAGES,
  taskErrorMessage,
  validateTaskDraft,
  validateTaskEdit,
  type DayDraft,
  type TaskDraft,
  type TaskSession,
} from "@/tasks/task-actions";

const TASK_ID = "0b6f1c2e-8d4a-4f6b-9a1e-3c5d7e9f1a2b";
const OTHER_ID = "7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

// Tâche telle que l'API la renvoie.
const TASK: TaskRead = {
  id: TASK_ID,
  title: "Réviser le chapitre 3",
  description: "Relire les notes\npuis faire les exercices.",
  priority: "medium",
  days: [
    {
      day: "2026-12-02",
      start_hour: 8,
      duration_hours: 2,
      status: "todo",
      completed_at: null,
    },
  ],
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

const DAY: DayDraft = { day: "2026-12-02", startHour: "8", durationHours: "2" };
const DRAFT: TaskDraft = {
  title: "  Réviser le chapitre 3  ",
  description: "Relire les notes\r\npuis faire les exercices.",
  priority: "high",
  days: [DAY],
};

// Faux gestionnaire de session : `calls` reçoit chaque requête et fournit la réponse brute.
interface FakeSession extends TaskSession {
  readonly calls: Mock<(request: AuthenticatedRequest<unknown>) => Promise<unknown>>;
}

// requires : rien.
// assigns  : rien.
// ensures  : renvoie un faux gestionnaire dont chaque réponse passe par le schéma de la requête,
//            comme dans le vrai client : une réponse de test mal formée fait échouer le test.
function fakeSession(): FakeSession {
  const calls = vi.fn<(request: AuthenticatedRequest<unknown>) => Promise<unknown>>();
  return {
    calls,
    // requires : voir `SessionManager.request`.
    // assigns  : enregistre la requête dans `calls`.
    // ensures  : renvoie la réponse fournie par `calls`, validée par le schéma de la requête.
    request: async <T>(request: AuthenticatedRequest<T>): Promise<T> =>
      request.schema.parse(await calls(request)),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("limites de saisie", () => {
  // requires : rien.
  // assigns  : rien.
  // ensures  : le titre est nettoyé, obligatoire, borné en points de code et sans contrôle.
  test("le titre suit les règles de l'API", () => {
    expect(checkTitle("  Titre  ")).toEqual({ value: "Titre" });
    expect(checkTitle("   ").error).toBe(TASK_MESSAGES.titleRequired);
    // 200 émojis : 400 unités UTF-16, mais 200 caractères pour l'API.
    expect(checkTitle("😀".repeat(200)).error).toBeUndefined();
    expect(checkTitle("😀".repeat(201)).error).toBe(TASK_MESSAGES.titleTooLong);
    expect(checkTitle("a\u0000b").error).toBe(TASK_MESSAGES.titleControl);
    expect(checkTitle("a\nb").error).toBe(TASK_MESSAGES.titleControl);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : la description garde ses retours à la ligne, ramenés à `\n`, et refuse les autres
  //            caractères de contrôle.
  test("la description suit les règles de l'API", () => {
    expect(checkDescription(" a\r\nb\rc\td ")).toEqual({ value: "a\nb\nc\td" });
    expect(checkDescription("\n \n").error).toBe(TASK_MESSAGES.descriptionRequired);
    expect(checkDescription("x".repeat(5000)).error).toBeUndefined();
    expect(checkDescription("x".repeat(5001)).error).toBe(TASK_MESSAGES.descriptionTooLong);
    expect(checkDescription("a\u0007b").error).toBe(TASK_MESSAGES.descriptionControl);
    expect(checkDescription("a\u0000b").error).toBe(TASK_MESSAGES.descriptionControl);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : une saisie valide donne exactement le corps attendu par l'API.
  test("une saisie valide donne le corps de création", () => {
    expect(validateTaskDraft(DRAFT)).toEqual({
      body: {
        title: "Réviser le chapitre 3",
        description: "Relire les notes\npuis faire les exercices.",
        priority: "high",
        days: [{ day: "2026-12-02", start_hour: 8, duration_hours: 2 }],
      },
    });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : entre 1 et 31 jours.
  test("refuse aucun jour et plus de 31 jours", () => {
    expect(validateTaskDraft({ ...DRAFT, days: [] })).toEqual({
      fields: { days: TASK_MESSAGES.daysCount },
    });
    const many = Array.from({ length: 32 }, (_, index) => ({
      ...DAY,
      day: `2026-01-${String(index + 1).padStart(2, "0")}`,
    }));
    const result = validateTaskDraft({ ...DRAFT, days: many });
    expect("fields" in result && result.fields.days).toBe(TASK_MESSAGES.daysCount);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : chaque ligne fautive reçoit son propre message, à sa position.
  test.each([
    ["2026-02-30", "8", "2", TASK_MESSAGES.dayInvalid],
    ["1999-12-31", "8", "2", TASK_MESSAGES.dayInvalid],
    ["2101-01-01", "8", "2", TASK_MESSAGES.dayInvalid],
    ["02/12/2026", "8", "2", TASK_MESSAGES.dayInvalid],
    ["", "8", "2", TASK_MESSAGES.dayInvalid],
    ["2026-12-02", "24", "1", TASK_MESSAGES.slotInvalid],
    ["2026-12-02", "-1", "1", TASK_MESSAGES.slotInvalid],
    ["2026-12-02", "8", "0", TASK_MESSAGES.slotInvalid],
    ["2026-12-02", "8.5", "1", TASK_MESSAGES.slotInvalid],
    ["2026-12-02", "", "1", TASK_MESSAGES.slotInvalid],
    ["2026-12-02", "23", "2", TASK_MESSAGES.slotPastMidnight],
  ])("refuse le jour %s à %s h pendant %s h", (day, startHour, durationHours, message) => {
    const result = validateTaskDraft({ ...DRAFT, days: [DAY, { day, startHour, durationHours }] });

    expect(result).toEqual({ fields: { dayRows: [undefined, message] } });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : les bornes exactes sont admises : 2000-01-01, 2100-12-31, 23 h + 1 h, 0 h + 24 h.
  test("admet les bornes exactes", () => {
    const result = validateTaskDraft({
      ...DRAFT,
      days: [
        { day: "2000-01-01", startHour: "23", durationHours: "1" },
        { day: "2100-12-31", startHour: "0", durationHours: "24" },
        { day: "2024-02-29", startHour: "12", durationHours: "12" },
      ],
    });

    expect("body" in result).toBe(true);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un jour répété est signalé sur sa seconde occurrence seulement.
  test("signale un jour répété", () => {
    const result = validateTaskDraft({ ...DRAFT, days: [DAY, DAY] });

    expect(result).toEqual({ fields: { dayRows: [undefined, TASK_MESSAGES.dayRepeated] } });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : seul un UUID est un identifiant de tâche : aucun chemin ne peut être glissé.
  test.each([TASK_ID, TASK_ID.toUpperCase()])("accepte l'identifiant %s", (value) => {
    expect(isTaskId(value)).toBe(true);
  });
  test.each(["", "../users/me", `${TASK_ID}/days`, `${TASK_ID}?x=1`, "%2e%2e", "1"])(
    "refuse l'identifiant %s",
    (value) => {
      expect(isTaskId(value)).toBe(false);
    },
  );
});

describe("lecture", () => {
  // requires : rien.
  // assigns  : rien.
  // ensures  : la liste demande 20 tâches, puis la page suivante par son curseur encodé.
  test("demande la liste page par page", async () => {
    const session = fakeSession();
    session.calls.mockResolvedValue({ items: [], next_cursor: null });

    await loadTaskPage(session, null);
    await loadTaskPage(session, "abc_DEF-123");

    expect(session.calls.mock.calls[0]?.[0]).toMatchObject({
      method: "GET",
      path: "/api/v1/tasks?limit=20",
    });
    expect(session.calls.mock.calls[1]?.[0]).toMatchObject({
      path: "/api/v1/tasks?limit=20&cursor=abc_DEF-123",
    });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : le signal d'annulation est transmis à la requête.
  test("transmet le signal d'annulation", async () => {
    const session = fakeSession();
    session.calls
      .mockResolvedValueOnce(TASK)
      .mockResolvedValueOnce(TASK)
      .mockResolvedValueOnce({ items: [], next_cursor: null });
    const controller = new AbortController();

    await loadTask(session, TASK_ID, controller.signal);
    await loadTask(session, TASK_ID);
    await loadTaskPage(session, null, controller.signal);

    expect(session.calls.mock.calls[0]?.[0]).toMatchObject({
      method: "GET",
      path: `/api/v1/tasks/${TASK_ID}`,
      signal: controller.signal,
    });
    expect(session.calls.mock.calls[1]?.[0]).not.toHaveProperty("signal");
    expect(session.calls.mock.calls[2]?.[0]).toMatchObject({ signal: controller.signal });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un identifiant mal formé donne « introuvable » sans aucune requête.
  test("un identifiant mal formé ne part jamais vers l'API", async () => {
    const session = fakeSession();

    await expect(loadTask(session, "../users/me")).rejects.toMatchObject({ kind: "not_found" });
    expect(session.calls).not.toHaveBeenCalled();
  });
});

describe("création", () => {
  // requires : rien.
  // assigns  : rien.
  // ensures  : la tâche créée est renvoyée ; le corps envoyé est le corps validé.
  test("crée la tâche", async () => {
    const session = fakeSession();
    session.calls.mockResolvedValue(TASK);

    await expect(submitCreateTask(session, DRAFT)).resolves.toEqual({
      status: "success",
      task: TASK,
    });
    expect(session.calls.mock.calls[0]?.[0]).toMatchObject({
      method: "POST",
      path: "/api/v1/tasks",
      body: { title: "Réviser le chapitre 3", priority: "high" },
    });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : une saisie invalide ne provoque aucune requête.
  test("n'envoie rien si la saisie est invalide", async () => {
    const session = fakeSession();

    const result = await submitCreateTask(session, { ...DRAFT, title: "" });

    expect(result).toEqual({
      status: "error",
      message: TASK_MESSAGES.fixFields,
      fields: { title: TASK_MESSAGES.titleRequired },
    });
    expect(session.calls).not.toHaveBeenCalled();
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : chaque refus de l'API reçoit un message clair, sans détail technique.
  test.each([
    [new ApiError("conflict", { status: 409 }), TASK_MESSAGES.slotConflict],
    [new ApiError("validation", { status: 422 }), TASK_MESSAGES.refused],
    [
      new ApiError("rate_limited", { status: 429, retryAfterSeconds: 12 }),
      "Trop de requêtes. Réessayez dans 12 secondes.",
    ],
    [
      new ApiError("rate_limited", { status: 429 }),
      "Trop de tentatives. Patientez avant de réessayer.",
    ],
    [
      new ApiError("unavailable", { status: 503 }),
      "Le service est momentanément indisponible. Réessayez plus tard.",
    ],
    [new TypeError("détail interne"), "Une erreur inattendue est survenue."],
  ])("traduit l'échec %s", async (error, message) => {
    const session = fakeSession();
    session.calls.mockRejectedValue(error);

    await expect(submitCreateTask(session, DRAFT)).resolves.toEqual({
      status: "error",
      message,
      fields: {},
    });
  });
});

describe("modification", () => {
  // requires : rien.
  // assigns  : rien.
  // ensures  : seuls les champs changés partent ; rien ne part si rien ne change.
  test("n'envoie que les champs modifiés", () => {
    const same = { title: TASK.title, description: TASK.description, priority: TASK.priority };

    expect(validateTaskEdit(TASK, same)).toEqual({ unchanged: true });
    expect(validateTaskEdit(TASK, { ...same, title: ` ${TASK.title} ` })).toEqual({
      unchanged: true,
    });
    expect(validateTaskEdit(TASK, { ...same, priority: "low" })).toEqual({
      changes: { priority: "low" },
    });
    expect(validateTaskEdit(TASK, { ...same, title: "Nouveau", description: "Autre" })).toEqual({
      changes: { title: "Nouveau", description: "Autre" },
    });
    expect(validateTaskEdit(TASK, { ...same, description: " " })).toEqual({
      fields: { description: TASK_MESSAGES.descriptionRequired },
    });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : la modification vise la tâche affichée et renvoie la version à jour.
  test("modifie la tâche affichée", async () => {
    const session = fakeSession();
    const updated = { ...TASK, priority: "low" as const };
    session.calls.mockResolvedValue(updated);

    const result = await submitUpdateTask(session, TASK, {
      title: TASK.title,
      description: TASK.description,
      priority: "low",
    });

    expect(result).toEqual({ status: "success", task: updated });
    expect(session.calls.mock.calls[0]?.[0]).toMatchObject({
      method: "PATCH",
      path: `/api/v1/tasks/${TASK_ID}`,
      body: { priority: "low" },
    });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : aucune requête sans changement ou avec un champ invalide ; `404` → introuvable.
  test("signale l'absence de changement, un champ invalide et une tâche disparue", async () => {
    const session = fakeSession();
    const same = { title: TASK.title, description: TASK.description, priority: TASK.priority };

    await expect(submitUpdateTask(session, TASK, same)).resolves.toMatchObject({
      message: TASK_MESSAGES.unchanged,
    });
    await expect(submitUpdateTask(session, TASK, { ...same, title: "" })).resolves.toMatchObject({
      message: TASK_MESSAGES.fixFields,
      fields: { title: TASK_MESSAGES.titleRequired },
    });
    expect(session.calls).not.toHaveBeenCalled();

    session.calls.mockRejectedValue(new ApiError("not_found", { status: 404 }));
    await expect(
      submitUpdateTask(session, TASK, { ...same, priority: "high" }),
    ).resolves.toMatchObject({ message: TASK_MESSAGES.notFound });
  });
});

describe("suppression", () => {
  // requires : rien.
  // assigns  : rien.
  // ensures  : la suppression vise la bonne tâche ; `404` donne le message « introuvable ».
  test("supprime la tâche ou signale qu'elle est introuvable", async () => {
    const session = fakeSession();
    session.calls.mockResolvedValueOnce(undefined);

    await expect(deleteTask(session, TASK_ID)).resolves.toEqual({ status: "deleted" });
    expect(session.calls.mock.calls[0]?.[0]).toMatchObject({
      method: "DELETE",
      path: `/api/v1/tasks/${TASK_ID}`,
    });

    session.calls.mockRejectedValueOnce(new ApiError("not_found", { status: 404 }));
    await expect(deleteTask(session, OTHER_ID)).resolves.toEqual({
      status: "error",
      message: TASK_MESSAGES.notFound,
    });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un identifiant mal formé n'est jamais envoyé.
  test("n'envoie pas un identifiant mal formé", async () => {
    const session = fakeSession();

    await expect(deleteTask(session, "../auth/logout-all")).resolves.toEqual({
      status: "error",
      message: TASK_MESSAGES.notFound,
    });
    expect(session.calls).not.toHaveBeenCalled();
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : `taskErrorMessage` ne montre jamais le texte d'une exception.
  test("ne montre jamais le texte d'une exception", () => {
    expect(taskErrorMessage(new Error("SELECT * FROM tasks"))).not.toContain("SELECT");
  });
});
