// Tests de la logique de la grille : dates, disposition, clavier et actions envoyées à l'API.
import { describe, expect, test, vi, type Mock } from "vitest";

import { ApiError } from "@/api/errors";
import type { PlanningEntry, TaskDayRead, TaskRead } from "@/api/schemas";
import {
  changeDayStatus,
  loadPlanning,
  moveTaskDay,
  placeTask,
  PLANNING_MESSAGES,
  planningErrorMessage,
  removeTaskDay,
} from "@/planning/planning-actions";
import {
  buildRows,
  firstFreeSlot,
  isFreeRange,
  locate,
  moveCursor,
  type Cursor,
} from "@/planning/planning-layout";
import {
  addDays,
  daysOf,
  formatPeriod,
  mondayOf,
  neighbourWeek,
  periodLength,
  weekPeriod,
} from "@/planning/planning-week";
import type { AuthenticatedRequest } from "@/session/session-manager";
import { TASK_MESSAGES, type TaskSession } from "@/tasks/task-actions";

const TASK_ID = "0b6f1c2e-8d4a-4f6b-9a1e-3c5d7e9f1a2b";
const MONDAY = "2026-12-28";
const TUESDAY = "2026-12-29";
const WEEK = { start: MONDAY, end: "2027-01-03" };
const NO_FILTER = { statuses: [], priorities: [] };
const ENTRY = { taskId: TASK_ID, day: MONDAY };
const SLOT = { start_hour: 8, duration_hours: 2 };

// requires : `overrides` remplace des champs de la case type.
// assigns  : rien.
// ensures  : renvoie une case telle que l'API la renvoie.
function entry(overrides: Partial<PlanningEntry> = {}): PlanningEntry {
  return {
    task_id: TASK_ID,
    title: "Réviser",
    priority: "medium",
    day: MONDAY,
    start_hour: 8,
    duration_hours: 2,
    status: "todo",
    ...overrides,
  };
}

// requires : `day` est un jour réel.
// assigns  : rien.
// ensures  : renvoie un jour de tâche tel que l'API le renvoie.
function plannedDay(day: string): TaskDayRead {
  return { day, ...SLOT, status: "todo", completed_at: null };
}

// requires : `days` sont les jours de la tâche.
// assigns  : rien.
// ensures  : renvoie une tâche complète telle que l'API la renvoie.
function task(...days: string[]): TaskRead {
  return {
    id: TASK_ID,
    title: "Réviser",
    description: "Notes",
    priority: "medium",
    days: days.map(plannedDay),
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  };
}

// Faux gestionnaire de session : `calls` reçoit chaque requête et fournit la réponse brute.
interface FakeSession extends TaskSession {
  readonly calls: Mock<(request: AuthenticatedRequest<unknown>) => Promise<unknown>>;
}

// requires : rien.
// assigns  : rien.
// ensures  : renvoie un faux gestionnaire dont chaque réponse passe par le schéma de la requête.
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

// requires : `session` a reçu des requêtes.
// assigns  : rien.
// ensures  : renvoie leurs méthodes, chemins relatifs à la tâche et corps, dans l'ordre.
function sent(session: FakeSession): unknown[] {
  return session.calls.mock.calls.map(([request]) => {
    const path = request.path.replace(`/api/v1/tasks/${TASK_ID}`, "");
    return request.body === undefined
      ? [request.method, path]
      : [request.method, path, request.body];
  });
}

describe("semaines", () => {
  // requires : rien.
  // assigns  : rien.
  // ensures  : la semaine commence le lundi, dimanche compris, y compris à cheval sur deux années.
  test.each([
    [MONDAY, MONDAY],
    ["2027-01-03", MONDAY],
    ["2027-01-04", "2027-01-04"],
    // Dimanche du passage à l'heure d'été en Europe : une journée de 23 heures.
    ["2026-03-29", "2026-03-23"],
  ])("le lundi de la semaine du %s est le %s", (day, monday) => {
    expect(mondayOf(day)).toBe(monday);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : une semaine compte sept jours consécutifs, sans saut au changement d'heure.
  test("énumère sept jours", () => {
    expect(daysOf(weekPeriod("2026-03-23"))).toEqual([
      "2026-03-23",
      "2026-03-24",
      "2026-03-25",
      "2026-03-26",
      "2026-03-27",
      "2026-03-28",
      "2026-03-29",
    ]);
    expect(formatPeriod(WEEK)).toBe("Du 28 décembre 2026 au 3 janvier 2027");
    // Le mois et l'année communs aux deux bornes ne sont écrits qu'une fois.
    expect(formatPeriod({ start: "2027-01-04", end: "2027-01-10" })).toBe(
      "Du 4 au 10 janvier 2027",
    );
    expect(formatPeriod({ start: "2027-06-28", end: "2027-07-04" })).toBe(
      "Du 28 juin au 4 juillet 2027",
    );
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : la première et la dernière semaine sont rognées aux jours admis, et la navigation
  //            s'arrête là.
  test("s'arrête aux jours admis par l'API", () => {
    const first = mondayOf("2000-01-01");
    const last = mondayOf("2100-12-31");

    expect(weekPeriod(first)).toEqual({ start: "2000-01-01", end: "2000-01-02" });
    expect(weekPeriod(last)).toEqual({ start: "2100-12-27", end: "2100-12-31" });
    expect(neighbourWeek(first, -1)).toBeUndefined();
    expect(neighbourWeek(last, 1)).toBeUndefined();
    expect(neighbourWeek(first, 1)).toBe("2000-01-03");
    expect(neighbourWeek(last, -1)).toBe("2100-12-20");
  });
});

describe("disposition", () => {
  // requires : rien.
  // assigns  : rien.
  // ensures  : chaque ligne couvre exactement 24 heures, une tâche occupant sa durée.
  test("place une tâche sur sa durée", () => {
    const rows = buildRows([MONDAY, TUESDAY], [entry(), entry({ start_hour: 22 })]);

    expect(rows.map((row) => [row.day, row.lane, row.laneCount])).toEqual([
      [MONDAY, 0, 1],
      [TUESDAY, 0, 1],
    ]);
    for (const row of rows) {
      expect(row.cells.reduce((total, cell) => total + cell.span, 0)).toBe(24);
    }
    expect(rows[0]?.cells.filter((cell) => cell.kind === "entry").map((cell) => cell.hour)).toEqual(
      [8, 22],
    );
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : une tâche annulée recouverte passe sur une ligne supplémentaire, même si l'API la
  //            donne en premier ; bord à bord, elle reste sur la ligne principale.
  test("met une tâche annulée recouverte sur une autre ligne", () => {
    const cancelled = entry({ title: "Annulée", status: "cancelled", start_hour: 9 });
    const active = entry({ title: "Active" });
    const touching = entry({ title: "Bord à bord", status: "cancelled", start_hour: 10 });
    const titles = buildRows([MONDAY], [cancelled, active, touching]).map((row) =>
      row.cells.flatMap((cell) => (cell.kind === "entry" ? [cell.entry.title] : [])),
    );

    expect(titles).toEqual([["Active", "Bord à bord"], ["Annulée"]]);
  });
});

describe("créneaux libres", () => {
  const rows = buildRows(
    [MONDAY, TUESDAY],
    [entry({ start_hour: 10, duration_hours: 2 }), entry({ start_hour: 23, duration_hours: 1 })],
  );

  // requires : rien.
  // assigns  : rien.
  // ensures  : une plage est libre dans les deux sens et bord à bord, jamais à travers une tâche.
  test.each([
    [8, 9, true],
    [13, 12, true],
    [9, 10, false],
    [13, 11, false],
    [9, 12, false],
  ])("de %i h à %i h : %s", (from, to, expected) => {
    expect(isFreeRange(rows, MONDAY, from, to)).toBe(expected);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : propose l'heure visée, la suivante si elle est prise, puis 8 h le lendemain ; rien
  //            si aucun jour affiché n'est à venir.
  test("propose la prochaine heure libre", () => {
    expect(firstFreeSlot(rows, { day: MONDAY, hour: 9 })).toEqual({
      day: MONDAY,
      lane: 0,
      hour: 9,
    });
    expect(firstFreeSlot(rows, { day: MONDAY, hour: 10 })?.hour).toBe(12);
    expect(firstFreeSlot(rows, { day: MONDAY, hour: 23 })).toEqual({
      day: TUESDAY,
      lane: 0,
      hour: 8,
    });
    expect(firstFreeSlot(rows, { day: "2027-01-10", hour: 9 })).toBeUndefined();
  });
});

describe("clavier", () => {
  const rows = buildRows(
    [MONDAY, TUESDAY],
    [
      entry(),
      entry({ status: "cancelled", start_hour: 9 }),
      entry({ day: TUESDAY, start_hour: 0, duration_hours: 24 }),
    ],
  );
  const start: Cursor = { day: MONDAY, lane: 0, hour: 7 };

  // requires : `keys` sont des noms de touches, préfixés par `^` avec Ctrl.
  // assigns  : rien.
  // ensures  : renvoie la position obtenue après chaque touche, à partir de `start`.
  function press(...keys: string[]): Cursor {
    return keys.reduce<Cursor>(
      (cursor, key) =>
        moveCursor(rows, cursor, key.replace("^", ""), key.startsWith("^")) ?? cursor,
      start,
    );
  }

  // requires : rien.
  // assigns  : rien.
  // ensures  : les flèches traversent une tâche longue en un seul appui, dans les deux sens.
  test("traverse une tâche en un appui", () => {
    expect(press("ArrowRight").hour).toBe(8);
    expect(press("ArrowRight", "ArrowRight").hour).toBe(10);
    expect(press("ArrowRight", "ArrowRight", "ArrowLeft").hour).toBe(8);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : les déplacements verticaux gardent l'heure et passent par chaque ligne ; aucune
  //            touche ne sort de la grille.
  test("reste dans la grille", () => {
    expect(press("ArrowDown")).toEqual({ day: MONDAY, lane: 1, hour: 7 });
    expect(press("ArrowDown", "ArrowDown", "ArrowDown")).toEqual({
      day: TUESDAY,
      lane: 0,
      hour: 7,
    });
    expect(press("ArrowUp")).toEqual(start);
    expect(press("Home", "ArrowLeft").hour).toBe(0);
    expect(press("End", "ArrowRight").hour).toBe(23);
    expect(press("^End")).toEqual({ day: TUESDAY, lane: 0, hour: 23 });
    expect(press("^End", "^Home")).toEqual({ day: MONDAY, lane: 0, hour: 0 });
    expect(moveCursor(rows, start, "a", false)).toBeUndefined();
    expect(moveCursor([], start, "ArrowDown", false)).toBeUndefined();
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : sur une ligne supplémentaire, seul l'arrêt utile est atteint ; une ligne disparue
  //            ramène à la ligne principale du jour, un jour absent à la première.
  test("désigne toujours une case existante", () => {
    expect(locate(rows, { day: MONDAY, lane: 1, hour: 20 })?.cell.hour).toBe(9);
    expect(locate(rows, { day: TUESDAY, lane: 4, hour: 5 })).toMatchObject({
      index: 2,
      cell: { hour: 0, span: 24 },
    });
    expect(locate(rows, { day: "2030-01-01", lane: 0, hour: 5 })).toMatchObject({
      index: 0,
      cell: { hour: 5 },
    });
  });
});

describe("chargement de la grille", () => {
  // requires : rien.
  // assigns  : rien.
  // ensures  : la période et chaque filtre partent dans l'adresse, sous le nom attendu.
  test("envoie la période et les filtres", async () => {
    const session = fakeSession();
    session.calls.mockResolvedValue({ ...WEEK, entries: [entry()] });

    const entries = await loadPlanning(session, WEEK, {
      statuses: ["todo", "done"],
      priorities: ["high"],
    });

    expect(entries).toEqual([entry()]);
    expect(session.calls.mock.lastCall?.[0]).toMatchObject({
      method: "GET",
      path: "/api/v1/planning?start=2026-12-28&end=2027-01-03&status=todo&status=done&priority=high",
    });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : 31 jours passent, 32 non ; une période à l'envers ou hors bornes est refusée sans
  //            aucune requête.
  test("borne la période à 31 jours", async () => {
    const session = fakeSession();
    const longest = { start: "2026-12-01", end: "2026-12-31" };
    expect(periodLength(longest)).toBe(31);
    session.calls.mockResolvedValue({ ...longest, entries: [] });
    await expect(loadPlanning(session, longest, NO_FILTER)).resolves.toEqual([]);
    session.calls.mockClear();

    for (const period of [
      { start: "2026-12-01", end: addDays(longest.end, 1) },
      { start: TUESDAY, end: MONDAY },
      { start: "1999-12-31", end: "2000-01-02" },
      { start: "2100-12-31", end: "2101-01-01" },
    ]) {
      await expect(loadPlanning(session, period, NO_FILTER)).rejects.toMatchObject({
        kind: "validation",
      });
    }
    expect(session.calls).not.toHaveBeenCalled();
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : une réponse pour une autre période, un jour hors période, une description
  //            inattendue ou un créneau qui dépasse minuit font rejeter la grille entière.
  test.each([
    ["une autre période", { start: TUESDAY, end: WEEK.end, entries: [] }],
    ["un jour hors période", { ...WEEK, entries: [entry({ day: "2026-12-27" })] }],
    ["une description", { ...WEEK, entries: [{ ...entry(), description: "secret" }] }],
    [
      "un créneau après minuit",
      { ...WEEK, entries: [entry({ start_hour: 23, duration_hours: 2 })] },
    ],
  ])("rejette %s", async (_case, response) => {
    const session = fakeSession();
    session.calls.mockResolvedValue(response);

    await expect(loadPlanning(session, WEEK, NO_FILTER)).rejects.toThrow();
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un `422` conseille de filtrer ; les autres erreurs gardent leur message.
  test("traduit une semaine trop chargée", () => {
    expect(planningErrorMessage(new ApiError("validation"))).toBe(PLANNING_MESSAGES.tooMany);
    expect(planningErrorMessage(new ApiError("network"))).toContain("Connexion impossible");
  });
});

describe("placement", () => {
  const draft = { day: TUESDAY, startHour: "9", durationHours: "1" };

  // requires : rien.
  // assigns  : rien.
  // ensures  : la tâche est relue, puis le jour ajouté avec son créneau exact.
  test("ajoute un jour à la tâche", async () => {
    const session = fakeSession();
    session.calls.mockResolvedValueOnce(task(MONDAY)).mockResolvedValueOnce(plannedDay(TUESDAY));

    expect(await placeTask(session, TASK_ID, draft)).toEqual({
      status: "done",
      message: "Tâche placée le mardi 29 décembre 2026, 09:00 – 10:00.",
      day: TUESDAY,
      hour: 9,
    });
    expect(sent(session)).toEqual([
      ["GET", ""],
      ["PUT", `/days/${TUESDAY}`, { start_hour: 9, duration_hours: 1 }],
    ]);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un jour déjà planifié n'est jamais écrasé : aucune écriture ne part.
  test("refuse d'écraser un créneau existant", async () => {
    const session = fakeSession();
    session.calls.mockResolvedValue(task(TUESDAY));

    expect(await placeTask(session, TASK_ID, draft)).toMatchObject({
      status: "error",
      message: PLANNING_MESSAGES.alreadyPlanned,
    });
    expect(sent(session)).toEqual([["GET", ""]]);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : une tâche non choisie, un identifiant détourné ou un créneau invalide n'envoient
  //            aucune requête ; seule l'erreur de créneau se rattache à ses champs.
  test("refuse une saisie invalide sans requête", async () => {
    const session = fakeSession();

    for (const id of ["", "../users/me"]) {
      expect(await placeTask(session, id, draft)).toMatchObject({
        message: PLANNING_MESSAGES.chooseTask,
        slot: false,
      });
    }
    expect(
      await placeTask(session, TASK_ID, { ...draft, startHour: "23", durationHours: "2" }),
    ).toMatchObject({ message: TASK_MESSAGES.slotPastMidnight, slot: true });
    expect(session.calls).not.toHaveBeenCalled();
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un conflit a son message et fait relire la grille ; une limite de débit ou une
  //            session expirée n'ajoute aucune requête.
  test.each([
    ["conflict", PLANNING_MESSAGES.conflict, true],
    ["not_found", TASK_MESSAGES.notFound, true],
    ["rate_limited", "Trop de tentatives. Patientez avant de réessayer.", false],
    ["unauthorized", "Votre session a expiré. Reconnectez-vous.", false],
  ] as const)("traduit l'erreur %s", async (kind, message, stale) => {
    const session = fakeSession();
    session.calls.mockResolvedValueOnce(task(MONDAY)).mockRejectedValueOnce(new ApiError(kind));

    expect(await placeTask(session, TASK_ID, draft)).toEqual({ status: "error", message, stale });
  });
});

describe("déplacement", () => {
  // requires : rien.
  // assigns  : rien.
  // ensures  : dans la même journée, une seule écriture remplace le créneau.
  test("change l'heure en une écriture", async () => {
    const session = fakeSession();
    session.calls.mockResolvedValue(plannedDay(MONDAY));

    const result = await moveTaskDay(session, ENTRY, SLOT, {
      day: MONDAY,
      startHour: "10",
      durationHours: "2",
    });

    expect(result).toMatchObject({ status: "done", day: MONDAY, hour: 10 });
    expect(sent(session)).toEqual([
      ["PUT", `/days/${MONDAY}`, { start_hour: 10, duration_hours: 2 }],
    ]);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : vers un autre jour, le nouveau est créé avant le retrait de l'ancien.
  test("crée le nouveau jour avant de retirer l'ancien", async () => {
    const session = fakeSession();
    session.calls
      .mockResolvedValueOnce(task(MONDAY))
      .mockResolvedValueOnce(plannedDay(TUESDAY))
      .mockResolvedValueOnce(undefined);

    const result = await moveTaskDay(session, ENTRY, SLOT, {
      day: TUESDAY,
      startHour: "8",
      durationHours: "2",
    });

    expect(result).toMatchObject({ status: "done", day: TUESDAY });
    expect(sent(session)).toEqual([
      ["GET", ""],
      ["PUT", `/days/${TUESDAY}`, SLOT],
      ["DELETE", `/days/${MONDAY}`],
    ]);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un conflit au nouveau jour laisse l'ancien intact : aucun retrait ne part.
  test("ne retire rien après un conflit", async () => {
    const session = fakeSession();
    session.calls
      .mockResolvedValueOnce(task(MONDAY))
      .mockRejectedValueOnce(new ApiError("conflict"));

    const result = await moveTaskDay(session, ENTRY, SLOT, {
      day: TUESDAY,
      startHour: "8",
      durationHours: "2",
    });

    expect(result).toEqual({ status: "error", message: PLANNING_MESSAGES.conflict, stale: true });
    expect(sent(session)).not.toContainEqual(["DELETE", `/days/${MONDAY}`]);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un retrait non confirmé est signalé ; un ancien jour déjà disparu est une réussite.
  test.each([
    ["network", { status: "error", message: PLANNING_MESSAGES.moveIncomplete, stale: true }],
    ["not_found", { status: "done" }],
  ] as const)("gère un retrait en échec (%s)", async (kind, expected) => {
    const session = fakeSession();
    session.calls
      .mockResolvedValueOnce(task(MONDAY))
      .mockResolvedValueOnce(plannedDay(TUESDAY))
      .mockRejectedValueOnce(new ApiError(kind));

    const draft = { day: TUESDAY, startHour: "8", durationHours: "2" };
    expect(await moveTaskDay(session, ENTRY, SLOT, draft)).toMatchObject(expected);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un créneau inchangé ou invalide n'envoie rien ; un jour déjà occupé par la même
  //            tâche n'est pas écrasé.
  test("refuse un déplacement sans objet", async () => {
    const session = fakeSession();
    const same = { day: MONDAY, startHour: "8", durationHours: "2" };

    expect(await moveTaskDay(session, ENTRY, SLOT, same)).toMatchObject({
      message: PLANNING_MESSAGES.unchangedSlot,
    });
    expect(await moveTaskDay(session, ENTRY, SLOT, { ...same, day: "2026-02-30" })).toMatchObject({
      message: TASK_MESSAGES.dayInvalid,
      slot: true,
    });
    expect(session.calls).not.toHaveBeenCalled();

    session.calls.mockResolvedValue(task(MONDAY, TUESDAY));
    expect(await moveTaskDay(session, ENTRY, SLOT, { ...same, day: TUESDAY })).toMatchObject({
      message: PLANNING_MESSAGES.alreadyPlanned,
    });
    expect(sent(session)).toEqual([["GET", ""]]);
  });
});

describe("statut et retrait", () => {
  const current = { start_hour: 8, status: "cancelled" } as const;

  // requires : rien.
  // assigns  : rien.
  // ensures  : seul le statut part, jamais `completed_at` ; un statut inchangé n'envoie rien.
  test("n'envoie que le statut", async () => {
    const session = fakeSession();
    session.calls.mockResolvedValue(plannedDay(MONDAY));

    expect(await changeDayStatus(session, ENTRY, current, "cancelled")).toMatchObject({
      message: PLANNING_MESSAGES.unchangedStatus,
    });
    expect(await changeDayStatus(session, ENTRY, current, "in_progress")).toMatchObject({
      status: "done",
      message: "Statut enregistré : en cours.",
    });
    expect(sent(session)).toEqual([["PATCH", `/days/${MONDAY}`, { status: "in_progress" }]]);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : le `409` de chaque action a son propre sens : créneau repris, ou dernier jour.
  test("distingue les conflits", async () => {
    const session = fakeSession();
    session.calls.mockRejectedValue(new ApiError("conflict"));

    expect(await changeDayStatus(session, ENTRY, current, "todo")).toMatchObject({
      message: PLANNING_MESSAGES.reactivateConflict,
    });
    expect(await removeTaskDay(session, ENTRY, 8)).toMatchObject({
      message: PLANNING_MESSAGES.lastDay,
    });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : le retrait vise le jour ouvert et lui seul.
  test("retire un seul jour", async () => {
    const session = fakeSession();
    session.calls.mockResolvedValue(undefined);

    expect(await removeTaskDay(session, ENTRY, 8)).toEqual({
      status: "done",
      message: "Tâche retirée du lundi 28 décembre 2026.",
      day: MONDAY,
      hour: 8,
    });
    expect(sent(session)).toEqual([["DELETE", `/days/${MONDAY}`]]);
  });
});
