// @vitest-environment jsdom
// Tests des écrans de tâches dans un DOM simulé : affichage comme texte brut, pagination,
// création, modification, suppression confirmée et réponses « introuvable ».
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, type ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { ApiError } from "@/api/errors";
import type { TaskRead, TaskSummary } from "@/api/schemas";
import { NewTaskForm } from "@/tasks/new-task-form";
import { TASK_MESSAGES } from "@/tasks/task-actions";
import { TaskDetail, TASK_SAVED_MESSAGE } from "@/tasks/task-detail";
import { TaskList } from "@/tasks/task-list";

const { router, manager } = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() },
  manager: { request: vi.fn() },
}));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/session/browser-session", () => ({ getBrowserSessionManager: () => manager }));

// Charges d'injection classiques : elles doivent s'afficher telles quelles, sans s'exécuter.
const XSS_TITLE = "<img src=x onerror=alert(1)>";
const XSS_DESCRIPTION =
  '<script>alert("description")</script>\n<b>gras</b> [lien](javascript:alert(1))';

const TASK_ID = "0b6f1c2e-8d4a-4f6b-9a1e-3c5d7e9f1a2b";

// requires : `overrides` remplace des champs de la tâche type.
// assigns  : rien.
// ensures  : renvoie une tâche telle que l'API la renvoie.
function task(overrides: Partial<TaskRead> = {}): TaskRead {
  return {
    id: TASK_ID,
    title: "Réviser le chapitre 3",
    description: "Relire les notes\npuis faire les exercices.",
    priority: "medium",
    days: [
      { day: "2026-12-01", start_hour: 8, duration_hours: 2, status: "todo", completed_at: null },
    ],
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

// requires : `index` est un entier de 0 à 4095.
// assigns  : rien.
// ensures  : renvoie un élément de liste dont l'identifiant dépend de `index`.
function summary(index: number, title = `Tâche ${String(index)}`): TaskSummary {
  const suffix = index.toString(16).padStart(12, "0");
  return {
    id: `00000000-0000-4000-8000-${suffix}`,
    title,
    priority: "low",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  };
}

// requires : `ui` est un écran à tester.
// assigns  : monte l'écran dans le DOM simulé.
// ensures  : rend l'écran en mode strict, comme `next dev`, et renvoie l'utilisateur simulé.
function renderStrict(ui: ReactNode): ReturnType<typeof userEvent.setup> {
  render(<StrictMode>{ui}</StrictMode>);
  return userEvent.setup();
}

// requires : `elements` contient au moins `index + 1` éléments.
// assigns  : rien.
// ensures  : renvoie l'élément de rang `index` ; échoue clairement s'il manque.
function nth(elements: readonly HTMLElement[], index: number): HTMLElement {
  const element = elements[index];
  if (element === undefined) {
    throw new Error(`élément ${String(index)} absent`);
  }
  return element;
}

// requires : rien.
// assigns  : rien.
// ensures  : renvoie les requêtes envoyées hors lectures (`GET`).
function writes(): { method: string; path: string; body?: unknown }[] {
  return manager.request.mock.calls
    .map((call) => call[0] as { method: string; path: string; body?: unknown })
    .filter((request) => request.method !== "GET");
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("liste des tâches", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : un titre piégé s'affiche comme du texte : aucune image, aucun script créé.
  test("affiche un titre piégé comme du texte", async () => {
    manager.request.mockResolvedValue({ items: [summary(1, XSS_TITLE)], next_cursor: null });
    renderStrict(<TaskList />);

    const link = await screen.findByRole("link", { name: XSS_TITLE });
    expect(link.textContent).toBe(XSS_TITLE);
    expect(link.getAttribute("href")).toBe("/tasks/00000000-0000-4000-8000-000000000001");
    expect(document.querySelector("img, script")).toBeNull();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : « Afficher plus » demande la page suivante par son curseur et l'ajoute, sans
  //            doublon ; le bouton disparaît après la dernière page.
  test("charge les pages suivantes par curseur", async () => {
    // La page suivante reprend une tâche déjà affichée : elle ne doit pas apparaître deux fois.
    manager.request.mockImplementation((request: { path: string }) =>
      Promise.resolve(
        request.path.includes("cursor")
          ? { items: [summary(2), summary(3)], next_cursor: null }
          : { items: [summary(1), summary(2)], next_cursor: "curseur_2" },
      ),
    );
    const user = renderStrict(<TaskList />);

    await user.click(await screen.findByRole("button", { name: "Afficher plus de tâches" }));

    await waitFor(() => {
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
    });
    expect(screen.queryByRole("button", { name: "Afficher plus de tâches" })).toBeNull();
    const last = manager.request.mock.lastCall?.[0] as { path: string };
    expect(last.path).toBe("/api/v1/tasks?limit=20&cursor=curseur_2");
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une liste vide le dit ; un échec est annoncé sans détail technique.
  test("annonce une liste vide ou un échec", async () => {
    manager.request.mockResolvedValue({ items: [], next_cursor: null });
    renderStrict(<TaskList />);
    expect(await screen.findByText("Aucune tâche pour l’instant.")).toBeDefined();
    cleanup();

    manager.request.mockRejectedValue(new ApiError("unavailable", { status: 503 }));
    renderStrict(<TaskList />);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Le service est momentanément indisponible. Réessayez plus tard.",
    );
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : l'échec d'une page suivante garde la liste affichée.
  test("garde la liste quand la page suivante échoue", async () => {
    manager.request.mockImplementation((request: { path: string }) =>
      request.path.includes("cursor")
        ? Promise.reject(new ApiError("network"))
        : Promise.resolve({ items: [summary(1)], next_cursor: "suite" }),
    );
    const user = renderStrict(<TaskList />);

    await user.click(await screen.findByRole("button", { name: "Afficher plus de tâches" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Connexion impossible");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });
});

describe("détail d'une tâche", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : titre et description piégés s'affichent comme du texte, retours à la ligne
  //            compris ; rien n'est interprété comme HTML ou Markdown.
  test("affiche titre et description piégés comme du texte", async () => {
    manager.request.mockResolvedValue(task({ title: XSS_TITLE, description: XSS_DESCRIPTION }));
    renderStrict(<TaskDetail taskId={TASK_ID} />);

    const heading = await screen.findByRole("heading", { level: 2 });
    expect(heading.textContent).toBe(XSS_TITLE);
    expect(document.querySelector(".task-description")?.textContent).toBe(XSS_DESCRIPTION);
    expect(document.querySelector("img, script, b")).toBeNull();
    // Le seul lien de la page est le retour à la liste : le Markdown n'a créé aucun lien.
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/tasks",
    ]);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : les jours sont présentés dans un tableau à en-têtes.
  test("présente les jours dans un tableau", async () => {
    manager.request.mockResolvedValue(task());
    renderStrict(<TaskDetail taskId={TASK_ID} />);

    const table = await screen.findByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Jour", "Créneau", "Statut"]);
    expect(within(table).getByText("mardi 1 décembre 2026")).toBeDefined();
    expect(within(table).getByText("08:00 – 10:00")).toBeDefined();
    expect(within(table).getByText("À faire")).toBeDefined();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une tâche sans jour l'annonce au lieu d'un tableau vide.
  test("annonce une tâche sans jour", async () => {
    manager.request.mockResolvedValue(task({ days: [] }));
    renderStrict(<TaskDetail taskId={TASK_ID} />);

    expect(await screen.findByText("Aucun jour planifié.")).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une tâche d'un autre utilisateur (404) et un identifiant mal formé donnent
  //            exactement le même écran ; le second ne provoque aucune requête.
  test("affiche le même écran pour une tâche absente et un identifiant mal formé", async () => {
    manager.request.mockRejectedValue(new ApiError("not_found", { status: 404 }));
    renderStrict(<TaskDetail taskId={TASK_ID} />);
    await screen.findByRole("alert");
    const missing = document.body.textContent;
    cleanup();
    manager.request.mockClear();

    renderStrict(<TaskDetail taskId="../users/me" />);
    await screen.findByRole("alert");

    expect(document.body.textContent).toBe(missing);
    expect(screen.getByRole("alert").textContent).toBe(TASK_MESSAGES.notFound);
    expect(manager.request).not.toHaveBeenCalled();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une autre erreur est annoncée par son message générique.
  test("annonce une panne sans détail", async () => {
    manager.request.mockRejectedValue(new ApiError("timeout"));
    renderStrict(<TaskDetail taskId={TASK_ID} />);

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Le serveur met trop de temps à répondre. Réessayez.",
    );
  });
});

describe("modification", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : seul le champ changé part ; l'écran se met à jour, l'annonce et rend le focus.
  test("enregistre seulement le champ modifié", async () => {
    manager.request
      .mockResolvedValueOnce(task())
      .mockResolvedValueOnce(task())
      .mockResolvedValueOnce(task({ title: "Nouveau titre" }));
    const user = renderStrict(<TaskDetail taskId={TASK_ID} />);

    await user.click(await screen.findByRole("button", { name: "Modifier" }));
    const title = screen.getByLabelText("Titre");
    expect(title.hasAttribute("maxlength")).toBe(false);
    await user.clear(title);
    await user.type(title, "Nouveau titre");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));

    expect((await screen.findByRole("status")).textContent).toBe(TASK_SAVED_MESSAGE);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Nouveau titre");
    expect(writes()).toEqual([
      expect.objectContaining({
        method: "PATCH",
        path: `/api/v1/tasks/${TASK_ID}`,
        body: { title: "Nouveau titre" },
      }),
    ]);
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe("Modifier");
    });
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une priorité hors liste, injectée dans le `<select>`, n'est jamais retenue.
  test("ignore une priorité hors liste", async () => {
    manager.request.mockResolvedValue(task());
    const user = renderStrict(<TaskDetail taskId={TASK_ID} />);

    await user.click(await screen.findByRole("button", { name: "Modifier" }));
    const priority = screen.getByLabelText("Priorité");
    fireEvent.change(priority, { target: { value: "urgent" } });

    expect(priority).toHaveProperty("value", "medium");
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : sans changement, rien ne part ; « Annuler » referme le formulaire.
  test("n'envoie rien sans changement et sait annuler", async () => {
    manager.request.mockResolvedValue(task());
    const user = renderStrict(<TaskDetail taskId={TASK_ID} />);

    await user.click(await screen.findByRole("button", { name: "Modifier" }));
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect((await screen.findByRole("alert")).textContent).toBe(TASK_MESSAGES.unchanged);

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(await screen.findByRole("button", { name: "Modifier" })).toBeDefined();
    expect(writes()).toEqual([]);
  });
});

describe("suppression", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : le premier clic ne supprime rien et place le focus sur « Annuler » ; annuler
  //            rend le focus à « Supprimer », toujours sans requête.
  test("demande une confirmation et sait annuler", async () => {
    manager.request.mockResolvedValue(task());
    const user = renderStrict(<TaskDetail taskId={TASK_ID} />);

    await user.click(await screen.findByRole("button", { name: "Supprimer" }));
    const group = screen.getByRole("group");
    expect(group.textContent).toContain("irréversible");
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe("Annuler");
    });

    await user.click(within(group).getByRole("button", { name: "Annuler" }));
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe("Supprimer");
    });
    expect(writes()).toEqual([]);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : la confirmation supprime la tâche puis ramène à la liste.
  test("supprime après confirmation", async () => {
    manager.request.mockImplementation((request: { method: string }) =>
      Promise.resolve(request.method === "GET" ? task() : undefined),
    );
    const user = renderStrict(<TaskDetail taskId={TASK_ID} />);

    await user.click(await screen.findByRole("button", { name: "Supprimer" }));
    await user.click(screen.getByRole("button", { name: "Confirmer la suppression" }));

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith("/tasks");
    });
    expect(writes()).toEqual([
      expect.objectContaining({ method: "DELETE", path: `/api/v1/tasks/${TASK_ID}` }),
    ]);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : une tâche déjà supprimée ailleurs donne « introuvable », sans redirection.
  test("signale une tâche déjà supprimée", async () => {
    manager.request.mockImplementation((request: { method: string }) =>
      request.method === "GET"
        ? Promise.resolve(task())
        : Promise.reject(new ApiError("not_found", { status: 404 })),
    );
    const user = renderStrict(<TaskDetail taskId={TASK_ID} />);

    await user.click(await screen.findByRole("button", { name: "Supprimer" }));
    await user.click(screen.getByRole("button", { name: "Confirmer la suppression" }));

    expect((await screen.findByRole("alert")).textContent).toBe(TASK_MESSAGES.notFound);
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe("création", () => {
  // requires : `user` pilote l'écran.
  // assigns  : remplit le titre et la description.
  // ensures  : le formulaire est prêt à l'envoi.
  async function fillText(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.type(screen.getByLabelText("Titre"), "Préparer l'exposé");
    await user.click(screen.getByLabelText("Description"));
    await user.paste("Plan\nDiapositives");
  }

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : la tâche part avec ses jours, puis son détail s'ouvre.
  test("crée une tâche avec ses jours", async () => {
    manager.request.mockResolvedValue(task());
    const user = renderStrict(<NewTaskForm />);

    await fillText(user);
    expect(screen.getByLabelText("Description").hasAttribute("maxlength")).toBe(false);
    await user.selectOptions(screen.getByLabelText("Priorité"), "Haute");
    await user.clear(screen.getByLabelText("Date"));
    await user.type(screen.getByLabelText("Date"), "2026-12-03");
    await user.selectOptions(screen.getByLabelText("Début"), "14:00");
    await user.selectOptions(screen.getByLabelText("Durée"), "3 heures");
    await user.click(screen.getByRole("button", { name: "Créer la tâche" }));

    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(`/tasks/${TASK_ID}`);
    });
    expect(writes()).toEqual([
      expect.objectContaining({
        method: "POST",
        path: "/api/v1/tasks",
        body: {
          title: "Préparer l'exposé",
          description: "Plan\nDiapositives",
          priority: "high",
          days: [{ day: "2026-12-03", start_hour: 14, duration_hours: 3 }],
        },
      }),
    ]);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : au plus 31 lignes ; la dernière ligne ne peut pas être retirée.
  test("borne le nombre de jours entre 1 et 31", async () => {
    const user = renderStrict(<NewTaskForm />);

    expect(screen.getByRole("button", { name: "Retirer le jour 1" })).toHaveProperty(
      "disabled",
      true,
    );
    const add = screen.getByRole("button", { name: "Ajouter un jour" });
    for (let count = 1; count < 31; count += 1) {
      await user.click(add);
    }
    expect(screen.getAllByLabelText("Date")).toHaveLength(31);
    expect(add).toHaveProperty("disabled", true);
    // Trente clics en mode strict dépassent le délai par défaut sous mesure de couverture.
  }, 30_000);

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : un conflit de créneau (409) est annoncé et la saisie reste intacte.
  test("annonce un conflit de créneau et garde la saisie", async () => {
    manager.request.mockRejectedValue(new ApiError("conflict", { status: 409 }));
    const user = renderStrict(<NewTaskForm />);

    await fillText(user);
    await user.click(screen.getByRole("button", { name: "Créer la tâche" }));

    expect((await screen.findByRole("alert")).textContent).toBe(TASK_MESSAGES.slotConflict);
    expect(screen.getByLabelText("Titre")).toHaveProperty("value", "Préparer l'exposé");
    expect(screen.getByLabelText("Description")).toHaveProperty("value", "Plan\nDiapositives");
    expect(router.push).not.toHaveBeenCalled();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : sans titre ni description, rien ne part ; l'erreur d'une ligne reste sur cette
  //            ligne quand une autre ligne est retirée, et le focus ne se perd pas.
  test("signale les champs fautifs sur la bonne ligne", async () => {
    const user = renderStrict(<NewTaskForm />);

    await user.click(screen.getByRole("button", { name: "Ajouter un jour" }));
    await user.click(screen.getByRole("button", { name: "Ajouter un jour" }));
    const dates = screen.getAllByLabelText("Date");
    await user.clear(nth(dates, 2));
    await user.type(nth(dates, 2), "2026-12-09");
    await user.click(screen.getByRole("button", { name: "Créer la tâche" }));

    expect((await screen.findByRole("alert")).textContent).toBe(TASK_MESSAGES.fixFields);
    expect(screen.getByLabelText("Titre").getAttribute("aria-invalid")).toBe("true");
    // Les lignes 1 et 2 portent la même date (aujourd'hui) : la seconde est signalée.
    expect(screen.getAllByText(TASK_MESSAGES.dayRepeated)).toHaveLength(1);
    const second = nth(screen.getAllByRole("group", { name: /^Jour \d+$/ }), 1);
    expect(within(second).getByText(TASK_MESSAGES.dayRepeated)).toBeDefined();

    // Retirer la première ligne : l'erreur suit la ligne qui la porte, devenue « Jour 1 ».
    await user.click(screen.getByRole("button", { name: "Retirer le jour 1" }));
    const first = nth(screen.getAllByRole("group", { name: /^Jour \d+$/ }), 0);
    expect(within(first).getByText(TASK_MESSAGES.dayRepeated)).toBeDefined();
    expect(document.activeElement?.textContent).toBe("Ajouter un jour");
    expect(writes()).toEqual([]);
  });
});
