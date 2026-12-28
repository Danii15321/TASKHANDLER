// @vitest-environment jsdom
// Tests de l'écran de la grille dans un DOM simulé, face à une fausse API qui garde un état et
// refuse les chevauchements : chaque parcours se fait au clavier, sauf mention contraire.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { ApiError, type ApiErrorKind } from "@/api/errors";
import type { DayStatus, TaskCreate, TaskDayRead, TaskDaySlot, TaskRead } from "@/api/schemas";
import { PLANNING_MESSAGES } from "@/planning/planning-actions";
import {
  PLANNING_HIDDEN_MESSAGE,
  PLANNING_STALE_MESSAGE,
  PlanningScreen,
} from "@/planning/planning-screen";
import { TASK_MESSAGES } from "@/tasks/task-actions";

const { manager } = vi.hoisted(() => ({ manager: { request: vi.fn() } }));
vi.mock("@/session/browser-session", () => ({ getBrowserSessionManager: () => manager }));

// Requête reçue par la fausse API.
interface ApiCall {
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
  readonly schema: { parse: (value: unknown) => unknown };
}

const XSS_TITLE = "<img src=x onerror=alert(1)>";
const XSS_DESCRIPTION = "<script>alert(1)</script> [lien](javascript:alert(1))";
const REVISION = "00000000-0000-4000-8000-000000000001";
const SPORT = "00000000-0000-4000-8000-000000000002";
const CREATED = "00000000-0000-4000-8000-000000000003";
const MONDAY = "2026-12-28";
const TUESDAY = "2026-12-29";

// État de la fausse API : les tâches enregistrées, et les pannes demandées par un test.
let tasks: Map<string, TaskRead>;
let failures: { method: string; match: string; kind: ApiErrorKind }[];

// requires : voir `TaskDayRead`.
// assigns  : rien.
// ensures  : renvoie un jour planifié.
function planned(
  day: string,
  start: number,
  duration: number,
  status: DayStatus = "todo",
): TaskDayRead {
  return { day, start_hour: start, duration_hours: duration, status, completed_at: null };
}

// requires : `id` est un UUID.
// assigns  : ajoute la tâche à la fausse API.
// ensures  : la tâche apparaît dans la liste, le détail et la grille.
function addTask(id: string, title: string, days: TaskDayRead[], description = "Notes"): void {
  tasks.set(id, {
    id,
    title,
    description,
    priority: "medium",
    days,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  });
}

// requires : `day` est le jour à enregistrer pour la tâche `id`.
// assigns  : remplace ce jour dans la fausse API.
// ensures  : lève `conflict` sans rien changer si un créneau actif d'une autre tâche le recouvre,
//            comme la contrainte d'exclusion de PostgreSQL.
function store(id: string, day: TaskDayRead): TaskDayRead {
  const clash = [...tasks.values()].some(
    (other) =>
      other.id !== id &&
      day.status !== "cancelled" &&
      other.days.some(
        (slot) =>
          slot.day === day.day &&
          slot.status !== "cancelled" &&
          slot.start_hour < day.start_hour + day.duration_hours &&
          day.start_hour < slot.start_hour + slot.duration_hours,
      ),
  );
  if (clash) {
    throw new ApiError("conflict", { status: 409 });
  }
  const task = getTask(id);
  tasks.set(id, { ...task, days: [...task.days.filter((d) => d.day !== day.day), day] });
  return day;
}

// requires : rien.
// assigns  : rien.
// ensures  : renvoie la tâche ; lève `not_found` si elle n'existe pas.
function getTask(id: string): TaskRead {
  const task = tasks.get(id);
  if (task === undefined) {
    throw new ApiError("not_found", { status: 404 });
  }
  return task;
}

// requires : `call` est une requête de l'écran.
// assigns  : modifie l'état de la fausse API selon la méthode.
// ensures  : renvoie la réponse brute, ou lève l'`ApiError` correspondante.
function handle(call: ApiCall): unknown {
  const failing = failures.findIndex(
    (failure) => failure.method === call.method && call.path.includes(failure.match),
  );
  if (failing !== -1) {
    const [failure] = failures.splice(failing, 1);
    throw new ApiError(failure?.kind ?? "unexpected");
  }
  const url = new URL(call.path, "https://api.example.invalid");
  const [, , , resource, id = "", , day = ""] = url.pathname.split("/");
  if (resource === "planning") {
    const start = url.searchParams.get("start") ?? "";
    const end = url.searchParams.get("end") ?? "";
    const statuses = url.searchParams.getAll("status");
    const entries = [...tasks.values()].flatMap((task) =>
      task.days
        .filter((slot) => slot.day >= start && slot.day <= end)
        .filter((slot) => statuses.length === 0 || statuses.includes(slot.status))
        .map((slot) => ({
          task_id: task.id,
          title: task.title,
          priority: task.priority,
          day: slot.day,
          start_hour: slot.start_hour,
          duration_hours: slot.duration_hours,
          status: slot.status,
        })),
    );
    return { start, end, entries };
  }
  if (id === "" && call.method === "POST") {
    const body = call.body as TaskCreate;
    const slots = body.days.map((slot) => ({
      ...planned(slot.day, slot.start_hour, slot.duration_hours),
    }));
    addTask(CREATED, body.title, [], body.description);
    try {
      for (const slot of slots) {
        store(CREATED, slot);
      }
    } catch (error) {
      // Comme l'API : une création en conflit n'enregistre rien.
      tasks.delete(CREATED);
      throw error;
    }
    return getTask(CREATED);
  }
  if (id === "") {
    const second = url.searchParams.has("cursor");
    const items = [...tasks.values()].map((task) => ({
      id: task.id,
      title: task.title,
      priority: task.priority,
      created_at: task.created_at,
      updated_at: task.updated_at,
    }));
    return second
      ? { items: items.slice(1), next_cursor: null }
      : { items: items.slice(0, 1), next_cursor: items.length > 1 ? "suite" : null };
  }
  const task = getTask(id);
  const existing = task.days.find((slot) => slot.day === day);
  switch (call.method) {
    case "PUT":
      return store(id, {
        ...(existing ?? { status: "todo", completed_at: null }),
        ...(call.body as TaskDaySlot),
        day,
      });
    case "PATCH":
      return store(id, { ...planned(day, 0, 1), ...existing, ...(call.body as object) });
    case "DELETE":
      tasks.set(id, { ...task, days: task.days.filter((slot) => slot.day !== day) });
      return undefined;
    default:
      return task;
  }
}

// requires : rien.
// assigns  : rien.
// ensures  : renvoie les écritures reçues par la fausse API, méthode et chemin.
function writes(): string[] {
  return manager.request.mock.calls
    .map((call) => call[0] as ApiCall)
    .filter((call) => call.method !== "GET")
    .map((call) => `${call.method} ${call.path.replace("/api/v1/tasks/", "")}`);
}

// requires : rien.
// assigns  : rien.
// ensures  : renvoie le nombre de lectures de la grille.
function gridReads(): number {
  return manager.request.mock.calls.filter((call) =>
    (call[0] as ApiCall).path.startsWith("/api/v1/planning"),
  ).length;
}

// requires : la grille est affichée.
// assigns  : rien.
// ensures  : renvoie le nom de chaque case, dans l'ordre : titre, jour, créneau, statut, priorité.
function cellNames(): (string | null)[] {
  return within(screen.getByRole("grid"))
    .getAllByRole("button")
    .map((cell) => cell.getAttribute("aria-label"));
}

// requires : rien.
// assigns  : monte l'écran en mode strict et attend la première grille.
// ensures  : renvoie l'utilisateur simulé.
async function openScreen(): Promise<ReturnType<typeof userEvent.setup>> {
  render(
    <StrictMode>
      <PlanningScreen />
    </StrictMode>,
  );
  await screen.findByRole("grid");
  return userEvent.setup();
}

// requires : rien.
// assigns  : rien.
// ensures  : renvoie le nom accessible de l'élément qui a le focus.
function focused(): string {
  const element = document.activeElement;
  return element?.getAttribute("aria-label") ?? element?.textContent ?? "";
}

// requires : la grille est affichée ; `user` est l'utilisateur simulé.
// assigns  : avance le focus avec Tab jusqu'à la grille.
// ensures  : échoue si la grille n'est pas atteinte en un nombre raisonnable d'appuis.
async function tabToGrid(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const grid = screen.getByRole("grid");
  for (let presses = 0; presses < 20 && !grid.contains(document.activeElement); presses += 1) {
    await user.tab();
  }
  expect(grid.contains(document.activeElement)).toBe(true);
}

beforeEach(() => {
  // Seule la date est figée : les minuteries restent réelles pour l'utilisateur simulé.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 28, 12) });
  tasks = new Map();
  failures = [];
  addTask(REVISION, "Réviser", [planned(MONDAY, 8, 2)], "Relire les notes");
  addTask(SPORT, "Sport", [planned(TUESDAY, 18, 1), planned("2027-01-05", 18, 1)]);
  // Chaque réponse passe par le schéma réel de la requête, comme dans le vrai client.
  manager.request.mockImplementation((call: ApiCall) =>
    Promise.resolve().then(() => call.schema.parse(handle(call))),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("affichage", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une ligne par jour, une colonne par heure ; le jour courant est signalé, et une
  //            tâche s'étend sur sa durée.
  test("affiche la semaine courante", async () => {
    await openScreen();

    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      "Du 28 décembre 2026 au 3 janvier 2027",
    );
    const days = screen.getAllByRole("rowheader");
    expect(days).toHaveLength(7);
    expect(days[0]?.getAttribute("aria-current")).toBe("date");
    expect(screen.getAllByRole("columnheader")).toHaveLength(25);
    const cell = screen.getByRole("button", {
      name: "Réviser, lundi 28 décembre 2026, 08:00 – 10:00, à faire, priorité moyenne",
    });
    expect(cell.closest("td")?.colSpan).toBe(2);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : la grille ne contient jamais la description, chargée seulement à l'ouverture ;
  //            titre et description piégés s'affichent comme du texte.
  test("ne charge la description qu'au clic, comme du texte", async () => {
    addTask(REVISION, XSS_TITLE, [planned(MONDAY, 8, 2)], XSS_DESCRIPTION);
    const user = await openScreen();
    expect(document.body.textContent).toContain(XSS_TITLE);
    expect(document.body.textContent).not.toContain(XSS_DESCRIPTION);
    expect(manager.request.mock.calls.every((c) => !(c[0] as ApiCall).path.includes("tasks"))).toBe(
      true,
    );

    await user.click(screen.getByRole("button", { name: /onerror/ }));

    expect(await screen.findByText(XSS_DESCRIPTION)).toBeDefined();
    expect(document.querySelector("img, script")).toBeNull();
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      `/tasks/${REVISION}`,
    ]);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une tâche annulée et celle qui a repris son créneau sont toutes deux visibles.
  test("montre une tâche annulée recouverte", async () => {
    addTask(SPORT, "Sport", [planned(MONDAY, 9, 1, "cancelled")]);
    await openScreen();

    expect(screen.getByRole("button", { name: /^Sport.*annulé/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /^Réviser/ })).toBeDefined();
    expect(screen.getAllByRole("rowheader")[0]).toHaveProperty("rowSpan", 2);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : un premier chargement en échec propose de réessayer, puis affiche la grille.
  test("permet de réessayer", async () => {
    // Deux pannes : le mode strict monte l'écran deux fois.
    failures = [
      { method: "GET", match: "planning", kind: "unavailable" },
      { method: "GET", match: "planning", kind: "unavailable" },
    ];
    render(
      <StrictMode>
        <PlanningScreen />
      </StrictMode>,
    );
    const user = userEvent.setup();

    expect((await screen.findByRole("alert")).textContent).toContain("momentanément indisponible");
    expect(screen.queryByRole("grid")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(await screen.findByRole("grid")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("navigation", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : la grille n'a qu'un arrêt de tabulation ; les flèches y déplacent le focus.
  test("se parcourt aux flèches avec un seul arrêt de tabulation", async () => {
    const user = await openScreen();
    const grid = screen.getByRole("grid");
    expect(grid.querySelectorAll('button[tabindex="0"]')).toHaveLength(1);

    await tabToGrid(user);
    // Le curseur part de 9 h, couverte par « Réviser » (8 h à 10 h).
    expect(focused()).toMatch(/^Réviser/);
    await user.keyboard("{ArrowRight}");
    expect(focused()).toBe("Libre, lundi 28 décembre 2026, 10:00 : placer une tâche");
    await user.keyboard("{ArrowDown}");
    expect(focused()).toBe("Libre, mardi 29 décembre 2026, 10:00 : placer une tâche");
    await user.keyboard("{Control>}{End}{/Control}");
    expect(focused()).toBe("Libre, dimanche 3 janvier 2027, 23:00 : placer une tâche");
    expect(grid.querySelectorAll('button[tabindex="0"]')).toHaveLength(1);

    // Alt+flèche appartient au navigateur, et une lettre n'a aucun effet.
    await user.keyboard("{Alt>}{ArrowLeft}{/Alt}x");
    expect(focused()).toContain("23:00");
    await user.tab();
    expect(grid.contains(document.activeElement)).toBe(false);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : Page suivante et Page précédente changent de semaine ; le focus reste dans la
  //            grille, sur le même jour de la semaine et la même heure.
  test("change de semaine au clavier sans perdre le focus", async () => {
    const user = await openScreen();
    await tabToGrid(user);

    await user.keyboard("{PageDown}");
    await screen.findByRole("heading", { name: "Du 4 au 10 janvier 2027" });
    await waitFor(() => {
      expect(focused()).toBe("Libre, lundi 4 janvier 2027, 09:00 : placer une tâche");
    });

    await user.keyboard("{PageUp}");
    await screen.findByRole("heading", { name: "Du 28 décembre 2026 au 3 janvier 2027" });
    await waitFor(() => {
      expect(focused()).toMatch(/^Réviser/);
    });
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une date hors bornes n'envoie rien ; la dernière semaine admise est rognée et
  //            désactive « Semaine suivante ».
  test("borne la navigation aux jours admis", async () => {
    const user = await openScreen();
    await user.click(screen.getByRole("button", { name: "Aller à" }));
    const date = screen.getByLabelText("Semaine du");
    const show = screen.getByRole("button", { name: "Afficher" });
    const reads = gridReads();

    fireEvent.change(date, { target: { value: "2101-01-01" } });
    await user.click(show);
    expect(screen.getByRole("alert").textContent).toBe(TASK_MESSAGES.dayInvalid);
    expect(gridReads()).toBe(reads);

    fireEvent.change(date, { target: { value: "2100-12-31" } });
    await user.click(show);
    await screen.findByRole("heading", { name: "Du 27 au 31 décembre 2100" });
    expect(screen.getAllByRole("rowheader")).toHaveLength(5);
    // Le menu s'est refermé ; le focus, sinon perdu avec lui, est dans la grille.
    expect(screen.queryByLabelText("Semaine du")).toBeNull();
    expect(screen.getByRole("grid").contains(document.activeElement)).toBe(true);
    expect(screen.getByRole("button", { name: "Semaine suivante" })).toHaveProperty(
      "disabled",
      true,
    );

    await user.click(screen.getByRole("button", { name: "Semaine précédente" }));
    await screen.findByRole("heading", { name: /^Du 20 au 26 décembre 2100/ });
    await user.click(screen.getByRole("button", { name: "Semaine suivante" }));
    await screen.findByRole("heading", { name: /^Du 27 au 31 décembre 2100/ });
    await user.click(screen.getByRole("button", { name: "Aujourd’hui" }));
    await screen.findByRole("heading", { name: /^Du 28 décembre 2026/ });
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : si la semaine suivante échoue, l'ancienne reste affichée sous ses propres dates,
  //            signalée comme dépassée.
  test("garde les bonnes dates quand un chargement échoue", async () => {
    const user = await openScreen();
    failures = [{ method: "GET", match: "planning", kind: "network" }];

    await user.click(screen.getByRole("button", { name: "Semaine suivante" }));

    expect((await screen.findByRole("alert")).textContent).toContain(PLANNING_STALE_MESSAGE);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toContain("28 décembre 2026");
    expect(screen.getByRole("button", { name: /^Réviser/ })).toBeDefined();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une réponse lente, arrivée après une demande plus récente, est ignorée.
  test("ignore la réponse d'une demande dépassée", async () => {
    const user = await openScreen();
    let release: (() => void) | undefined;
    manager.request.mockImplementationOnce(async (call: ApiCall) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return call.schema.parse(handle(call));
    });

    await user.click(screen.getByRole("button", { name: "Semaine suivante" }));
    await user.click(screen.getByRole("button", { name: "Semaine suivante" }));
    await screen.findByRole("heading", { name: /^Du 11 au 17 janvier 2027/ });
    release?.();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByRole("heading", { level: 2 }).textContent).toContain(
      "11 au 17 janvier 2027",
    );
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : cocher puis décocher un filtre relit la grille avec, puis sans ce filtre.
  test("filtre par statut et par priorité", async () => {
    const user = await openScreen();

    await user.click(screen.getByRole("button", { name: "Statuts" }));
    await user.click(screen.getByRole("checkbox", { name: "Terminé" }));
    // Menu fermé, le bouton rappelle qu'un filtre est actif.
    expect(screen.getByRole("button", { name: "Statuts (1)" })).toBeDefined();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /^Réviser/ })).toBeNull();
    });
    await user.click(screen.getByRole("checkbox", { name: "Haute" }));
    await waitFor(() => {
      expect((manager.request.mock.lastCall?.[0] as ApiCall).path).toContain(
        "&status=done&priority=high",
      );
    });
    // Cocher une priorité a refermé le menu des statuts.
    expect(screen.queryByRole("checkbox", { name: "Terminé" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Statuts (1)" }));
    await user.click(screen.getByRole("checkbox", { name: "Terminé" }));
    expect(await screen.findByRole("button", { name: /^Réviser/ })).toBeDefined();
  });
});

describe("placer une tâche", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : tout le parcours se fait au clavier : ouvrir une heure libre, choisir une tâche,
  //            l'envoyer ; la grille est relue, le résultat annoncé et le focus rendu à la case.
  test("se fait entièrement au clavier", async () => {
    const user = await openScreen();
    await tabToGrid(user);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(focused()).toBe("Placer une tâche, mardi 29 décembre 2026 à 09:00");

    await user.tab();
    await user.tab();
    expect(focused()).toBe("Tâche existante");
    await user.keyboard("{Enter}");
    const choice = await screen.findByLabelText("Tâche");
    choice.focus();
    await user.selectOptions(choice, "Réviser");
    screen.getByLabelText("Durée").focus();
    await user.selectOptions(screen.getByLabelText("Durée"), "3 heures");
    await user.tab();
    expect(focused()).toBe("Placer");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(focused()).toBe(
        "Réviser, mardi 29 décembre 2026, 09:00 – 12:00, à faire, priorité moyenne",
      );
    });
    expect(screen.getByRole("status").textContent).toBe(
      "Tâche placée le mardi 29 décembre 2026, 09:00 – 12:00.",
    );
    expect(writes()).toEqual([`PUT ${REVISION}/days/${TUESDAY}`]);
    expect(screen.queryByRole("form", { name: "Placer une tâche" })).toBeNull();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : un conflit est annoncé sans rien changer à la grille ni perdre la saisie ; la
  //            grille est relue, et un second essai à une heure libre aboutit.
  test("annonce un conflit sans corrompre la grille", async () => {
    const user = await openScreen();
    const before = cellNames();
    const reads = gridReads();
    await user.click(screen.getByRole("button", { name: /^Libre, mardi 29.*17:00/ }));
    await user.click(screen.getByRole("button", { name: "Tâche existante" }));
    await user.selectOptions(await screen.findByLabelText("Tâche"), "Réviser");
    await user.selectOptions(screen.getByLabelText("Durée"), "2 heures");
    await user.click(screen.getByRole("button", { name: "Placer" }));

    expect((await screen.findByRole("alert")).textContent).toBe(PLANNING_MESSAGES.conflict);
    await waitFor(() => {
      expect(gridReads()).toBe(reads + 1);
      expect(screen.getByRole("grid").getAttribute("aria-busy")).toBe("false");
    });
    expect(cellNames()).toEqual(before);
    expect(screen.getByLabelText("Durée")).toHaveProperty("value", "2");

    await user.selectOptions(screen.getByLabelText("Durée"), "1 heure");
    await user.click(screen.getByRole("button", { name: "Placer" }));
    expect(await screen.findByRole("button", { name: /^Réviser, mardi/ })).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : sans tâche choisie ou avec un créneau après minuit, rien ne part ; l'erreur de
  //            créneau est reliée à ses champs.
  test("signale une saisie invalide", async () => {
    const user = await openScreen();
    await user.click(screen.getByRole("button", { name: /^Libre, mardi 29.*23:00/ }));
    await user.click(screen.getByRole("button", { name: "Tâche existante" }));
    await screen.findByLabelText("Tâche");
    await user.click(screen.getByRole("button", { name: "Placer" }));
    expect((await screen.findByRole("alert")).textContent).toBe(PLANNING_MESSAGES.chooseTask);

    await user.selectOptions(screen.getByLabelText("Tâche"), "Réviser");
    await user.selectOptions(screen.getByLabelText("Durée"), "2 heures");
    await user.click(screen.getByRole("button", { name: "Placer" }));
    const alert = await screen.findByText(TASK_MESSAGES.slotPastMidnight);
    expect(screen.getByLabelText("Durée").getAttribute("aria-describedby")).toBe(alert.id);
    expect(writes()).toEqual([]);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : les tâches se chargent page par page ; l'échec d'une page garde les précédentes.
  test("propose plus de tâches", async () => {
    const user = await openScreen();
    await user.click(screen.getByRole("button", { name: /^Libre, mardi 29.*07:00/ }));
    await user.click(screen.getByRole("button", { name: "Tâche existante" }));
    const more = await screen.findByRole("button", { name: "Proposer plus de tâches" });
    failures = [{ method: "GET", match: "cursor", kind: "timeout" }];
    await user.click(more);
    expect((await screen.findByRole("alert")).textContent).toContain("trop de temps");
    expect(screen.getByRole("option", { name: "Réviser" })).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Proposer plus de tâches" }));
    expect(await screen.findByRole("option", { name: "Sport" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Proposer plus de tâches" })).toBeNull();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : sans tâche, le panneau renvoie vers la création ; un échec de chargement est
  //            annoncé. Échap referme et rend le focus à la case.
  test("gère l'absence de tâche et la fermeture", async () => {
    tasks.clear();
    const user = await openScreen();
    await tabToGrid(user);
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Tâche existante" }));
    expect(await screen.findByText("Aucune tâche à placer pour l’instant.")).toBeDefined();
    expect(screen.getByRole("link").getAttribute("href")).toBe("/tasks/new");
    await user.keyboard("{Escape}");
    expect(focused()).toBe("Libre, lundi 28 décembre 2026, 09:00 : placer une tâche");

    failures = Array.from({ length: 2 }, () => ({
      method: "GET",
      match: "/tasks",
      kind: "network" as const,
    }));
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Tâche existante" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Connexion impossible");
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : avec un filtre actif, l'annonce prévient que la tâche placée peut être masquée.
  test("prévient qu'un filtre peut masquer le résultat", async () => {
    const user = await openScreen();
    await user.click(screen.getByRole("button", { name: "Statuts" }));
    await user.click(screen.getByRole("checkbox", { name: "Terminé" }));
    await user.click(screen.getByRole("button", { name: /^Libre, mardi 29.*07:00/ }));
    await user.click(screen.getByRole("button", { name: "Tâche existante" }));
    await user.selectOptions(await screen.findByLabelText("Tâche"), "Réviser");
    await user.click(screen.getByRole("button", { name: "Placer" }));

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(PLANNING_HIDDEN_MESSAGE);
    });
  });
});

describe("créer une tâche depuis la grille", () => {
  // requires : `name` désigne une heure libre affichée.
  // assigns  : rien.
  // ensures  : renvoie la case.
  function free(name: RegExp): HTMLElement {
    return screen.getByRole("button", { name });
  }

  // requires : les cases sont affichées ; `target` est l'endroit où le bouton est relâché.
  // assigns  : simule un glissement à la souris (ou au doigt) de `from` jusqu'à `over`.
  // ensures  : les événements sont ceux du navigateur, dans l'ordre.
  function dragOver(
    from: HTMLElement,
    over: readonly HTMLElement[],
    target: HTMLElement,
    pointerType = "mouse",
  ): void {
    fireEvent.pointerDown(from, { button: 0, pointerType });
    for (const cell of over) {
      // React déduit `pointerenter` de `pointerover`.
      fireEvent.pointerOver(cell, { pointerType });
    }
    fireEvent.pointerUp(target, { pointerType });
  }

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : activer une heure libre propose une nouvelle tâche sur ce créneau ; créée, elle
  //            apparaît dans la grille avec le focus, et une seule écriture est partie.
  test("crée la tâche sur l'heure choisie", async () => {
    const user = await openScreen();
    await user.click(free(/^Libre, mardi 29.*14:00/));
    await user.type(screen.getByLabelText("Titre"), "Dentiste");
    await user.type(screen.getByLabelText("Description"), "Apporter la carte");
    await user.selectOptions(screen.getByLabelText("Priorité"), "Haute");
    await user.click(screen.getByRole("button", { name: "Créer la tâche" }));

    await waitFor(() => {
      expect(focused()).toMatch(/^Dentiste, mardi 29 décembre 2026, 14:00 – 15:00/);
    });
    expect(screen.getByRole("status").textContent).toBe(
      "Tâche créée le mardi 29 décembre 2026, 14:00 – 15:00.",
    );
    const posts = manager.request.mock.calls
      .map((call) => call[0] as ApiCall)
      .filter((call) => call.method === "POST");
    expect(posts.map((call) => call.body)).toEqual([
      {
        title: "Dentiste",
        description: "Apporter la carte",
        priority: "high",
        days: [{ day: TUESDAY, start_hour: 14, duration_hours: 1 }],
      },
    ]);
    // La description reste absente de la grille.
    expect(document.body.textContent).not.toContain("Apporter la carte");
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une saisie vide n'envoie rien et signale chaque champ ; un conflit garde la saisie
  //            et relit la grille.
  test("signale une saisie incomplète, puis un conflit", async () => {
    const user = await openScreen();
    await user.click(free(/^Libre, mardi 29.*17:00/));
    await user.click(screen.getByRole("button", { name: "Créer la tâche" }));
    expect((await screen.findByRole("alert")).textContent).toBe(TASK_MESSAGES.fixFields);
    expect(screen.getByLabelText("Titre").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText("Description").getAttribute("aria-invalid")).toBe("true");
    expect(writes()).toEqual([]);

    const reads = gridReads();
    await user.type(screen.getByLabelText("Titre"), "Piscine");
    await user.type(screen.getByLabelText("Description"), "Avec Zoé");
    await user.selectOptions(screen.getByLabelText("Durée"), "2 heures");
    await user.click(screen.getByRole("button", { name: "Créer la tâche" }));
    expect((await screen.findByText(PLANNING_MESSAGES.conflict)).getAttribute("role")).toBe(
      "alert",
    );
    await waitFor(() => {
      expect(gridReads()).toBe(reads + 1);
    });
    expect(screen.getByLabelText("Titre")).toHaveProperty("value", "Piscine");
    expect(screen.queryByRole("button", { name: /^Piscine/ })).toBeNull();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : glisser vers la gauche ou la droite ouvre le créneau couvert, qui reste marqué.
  test("prend la durée de la sélection à la souris", async () => {
    await openScreen();
    const cells = ["15", "14", "13"].map((hour) =>
      free(new RegExp(`^Libre, mardi 29.*${hour}:00`)),
    ) as [HTMLElement, HTMLElement, HTMLElement];
    dragOver(cells[0], cells.slice(1), cells[2]);

    expect(screen.getByLabelText("Début")).toHaveProperty("value", "13");
    expect(screen.getByLabelText("Durée")).toHaveProperty("value", "3");
    expect(cells.every((cell) => cell.classList.contains("selected"))).toBe(true);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : la sélection n'enjambe pas une tâche et ne change pas de jour ; relâchée hors de la
  //            grille, interrompue ou faite au doigt, elle n'ouvre rien.
  test("borne et abandonne la sélection", async () => {
    await openScreen();
    const before = free(/^Libre, lundi 28.*07:00/);
    dragOver(before, [free(/^Libre, lundi 28.*10:00/)], before);
    dragOver(before, [free(/^Libre, mardi 29.*08:00/)], before);
    const start = free(/^Libre, mardi 29.*13:00/);
    const end = free(/^Libre, mardi 29.*14:00/);
    dragOver(start, [end], document.body);
    dragOver(start, [end], end, "touch");
    fireEvent.pointerDown(start, { button: 0, pointerType: "mouse" });
    fireEvent.pointerOver(end, { pointerType: "mouse" });
    expect(end.classList.contains("selected")).toBe(true);
    fireEvent.pointerCancel(window);

    expect(end.classList.contains("selected")).toBe(false);
    expect(screen.queryByRole("form", { name: "Créer une tâche" })).toBeNull();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : « Nouvelle tâche » propose la prochaine heure libre d'aujourd'hui ; dans une
  //            semaine passée, la case du curseur.
  test("propose la prochaine heure libre", async () => {
    addTask(SPORT, "Sport", [planned(MONDAY, 12, 2)]);
    const user = await openScreen();
    await user.click(screen.getByRole("button", { name: "Nouvelle tâche" }));
    expect(focused()).toBe("Placer une tâche, lundi 28 décembre 2026 à 14:00");

    await user.click(screen.getByRole("button", { name: "Fermer" }));
    await user.click(screen.getByRole("button", { name: "Semaine précédente" }));
    await screen.findByRole("heading", { name: "Du 21 au 27 décembre 2026" });
    await user.click(screen.getByRole("button", { name: "Nouvelle tâche" }));
    expect(focused()).toBe("Placer une tâche, lundi 21 décembre 2026 à 14:00");
  });
});

describe("heure courante", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : la colonne de l'heure est signalée et le trait n'est dessiné que sur aujourd'hui,
  //            y compris au milieu d'une tâche.
  test("est signalée dans la grille", async () => {
    addTask(SPORT, "Sport", [planned(MONDAY, 11, 3)]);
    await openScreen();

    const current = screen
      .getAllByRole("columnheader")
      .filter((header) => header.getAttribute("aria-current") === "time");
    expect(current.map((header) => header.textContent)).toEqual(["12 h"]);
    const lines = document.querySelectorAll("svg.now-line");
    expect(lines).toHaveLength(1);
    // 12 h, une heure après le début d'une tâche de trois heures.
    expect(lines[0]?.getAttribute("viewBox")).toBe("0 0 180 1");
    expect(lines[0]?.querySelector("line")?.getAttribute("x1")).toBe("60");
    expect(document.querySelector("[style]")).toBeNull();
  });

  // requires : rien.
  // assigns  : avance l'horloge simulée au-delà de minuit.
  // ensures  : un onglet laissé ouvert change de jour courant tout seul.
  test("suit l'horloge après minuit", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date(2026, 11, 28, 23, 59, 50));
    render(<PlanningScreen />);
    await vi.waitFor(() => {
      expect(screen.getAllByRole("rowheader")[0]?.getAttribute("aria-current")).toBe("date");
    });
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    const days = screen.getAllByRole("rowheader");
    expect(days[0]?.getAttribute("aria-current")).toBeNull();
    expect(days[1]?.getAttribute("aria-current")).toBe("date");
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une tâche de nuit rend leur largeur aux heures de nuit, pour rester lisible.
  test("élargit la nuit quand elle est occupée", async () => {
    addTask(SPORT, "Sport", [planned(TUESDAY, 3, 1)]);
    await openScreen();
    expect(screen.getByRole("grid").className).toBe("planning night-open");
  });
});

describe("modifier un jour", () => {
  // requires : `title` désigne une tâche affichée.
  // assigns  : ouvre le panneau de la tâche.
  // ensures  : renvoie l'utilisateur simulé, une fois les commandes affichées.
  async function openEntry(title: RegExp): Promise<ReturnType<typeof userEvent.setup>> {
    const user = await openScreen();
    await user.click(screen.getByRole("button", { name: title }));
    await screen.findByRole("form", { name: "Déplacer la tâche" });
    return user;
  }

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : la tâche déplacée dans une autre semaine y est affichée, avec le focus.
  test("déplace vers une autre semaine et la montre", async () => {
    const user = await openEntry(/^Réviser/);
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2027-01-06" } });
    await user.click(screen.getByRole("button", { name: "Déplacer" }));

    await screen.findByRole("heading", { name: /^Du 4 au 10 janvier 2027/ });
    await waitFor(() => {
      expect(focused()).toMatch(/^Réviser, mercredi 6 janvier 2027, 08:00/);
    });
    expect(writes()).toEqual([
      `PUT ${REVISION}/days/2027-01-06`,
      `DELETE ${REVISION}/days/${MONDAY}`,
    ]);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : un déplacement interrompu est signalé ; la tâche apparaît aux deux jours et
  //            l'ancien peut être retiré depuis le même panneau.
  test("signale un déplacement interrompu et permet de le finir", async () => {
    const user = await openEntry(/^Réviser/);
    // Seul jour de la tâche : le retrait n'est pas proposé.
    expect(screen.queryByRole("button", { name: /^Retirer/ })).toBeNull();
    failures = [{ method: "DELETE", match: MONDAY, kind: "network" }];
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: TUESDAY } });
    await user.click(screen.getByRole("button", { name: "Déplacer" }));

    expect((await screen.findByRole("alert")).textContent).toBe(PLANNING_MESSAGES.moveIncomplete);
    expect(await screen.findByRole("button", { name: /^Réviser, mardi/ })).toBeDefined();
    await user.click(await screen.findByRole("button", { name: /^Retirer du lundi/ }));

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /^Réviser, lundi/ })).toBeNull();
    });
    expect(screen.getByRole("button", { name: /^Réviser, mardi/ })).toBeDefined();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : choisir un statut n'envoie rien ; l'enregistrer met la grille à jour. Une valeur
  //            hors liste n'est jamais retenue.
  test("change le statut du jour", async () => {
    const user = await openEntry(/^Réviser/);
    const status = screen.getByLabelText("Statut ce jour-là");
    fireEvent.change(status, { target: { value: "archived" } });
    expect(status).toHaveProperty("value", "todo");
    await user.selectOptions(status, "Terminé");
    expect(writes()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Enregistrer le statut" }));

    expect(await screen.findByRole("button", { name: /^Réviser.*terminé/ })).toBeDefined();
    expect(writes()).toEqual([`PATCH ${REVISION}/days/${MONDAY}`]);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : réactiver un jour dont le créneau a été repris échoue sans rien changer.
  test("refuse de réactiver un créneau repris", async () => {
    addTask(SPORT, "Sport", [planned(MONDAY, 9, 1, "cancelled")]);
    const user = await openEntry(/^Sport/);
    await user.selectOptions(screen.getByLabelText("Statut ce jour-là"), "À faire");
    await user.click(screen.getByRole("button", { name: "Enregistrer le statut" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      PLANNING_MESSAGES.reactivateConflict,
    );
    expect(screen.getByRole("button", { name: /^Sport.*annulé/ })).toBeDefined();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : un créneau invalide est signalé près des champs, sans requête.
  test("signale un créneau invalide", async () => {
    const user = await openEntry(/^Réviser/);
    await user.selectOptions(screen.getByLabelText("Début"), "23:00");
    await user.click(screen.getByRole("button", { name: "Déplacer" }));

    const form = screen.getByRole("form", { name: "Déplacer la tâche" });
    expect((await within(form).findByRole("alert")).textContent).toBe(
      TASK_MESSAGES.slotPastMidnight,
    );
    expect(writes()).toEqual([]);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : deux envois rapprochés ne produisent qu'une écriture.
  test("n'envoie qu'une écriture pour un double envoi", async () => {
    await openEntry(/^Réviser/);
    fireEvent.change(screen.getByLabelText("Statut ce jour-là"), { target: { value: "done" } });
    const form = screen.getByRole("form", { name: "Changer le statut" });
    fireEvent.submit(form);
    fireEvent.submit(form);

    await screen.findByRole("button", { name: /^Réviser.*terminé/ });
    expect(writes()).toHaveLength(1);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une tâche supprimée ailleurs s'annonce « introuvable » ; un jour retiré ailleurs
  //            n'offre plus aucune commande.
  test("gère une tâche ou un jour disparus", async () => {
    const user = await openScreen();
    addTask(REVISION, "Réviser", [planned(TUESDAY, 8, 1)]);
    await user.click(screen.getByRole("button", { name: /^Réviser/ }));
    expect(await screen.findByText("Cette tâche n’est plus planifiée ce jour-là.")).toBeDefined();
    expect(screen.queryByRole("form", { name: "Déplacer la tâche" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Fermer" }));

    tasks.delete(REVISION);
    await user.click(screen.getByRole("button", { name: /^Réviser/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(TASK_MESSAGES.notFound);
  });
});
