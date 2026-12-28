// Contrôle automatisé de l'accessibilité (WCAG 2.2 AA) avec axe-core, sur chaque écran.
//
// Un outil ne détecte qu'une partie des défauts : la revue manuelle est décrite dans
// `docs/steps/step-9.md`.
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { createTask, expect, logIn, openAccountMenu, test } from "./fixtures";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

// requires : `page` affiche l'écran à contrôler, chargement terminé.
// assigns  : exécute axe-core dans la page ; change sa largeur, puis la rétablit.
// ensures  : aucun défaut détecté, et pas de défilement horizontal de la page à 320 pixels de
//            large (1.4.10) ; la grille, un tableau, peut défiler dans son propre cadre.
async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  // Uniquement la règle et l'élément : le rapport complet recopierait le contenu de la page.
  expect(
    violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
    page.url(),
  ).toEqual([]);

  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `défilement horizontal : ${page.url()}`).toBeLessThanOrEqual(0);
  if (viewport !== null) {
    await page.setViewportSize(viewport);
  }
}

// requires : le site répond.
// assigns  : envoie des formulaires vides, refusés sans appel à l'API.
// ensures  : chaque page publique est conforme, au repos puis avec ses messages d'erreur.
test("pages publiques", async ({ openBrowser }) => {
  const page = await (await openBrowser()).newPage();
  for (const path of ["/", "/login", "/register", "/forgot-password", "/verify-email", "/404"]) {
    await page.goto(path);
    await expect(page.getByRole("link", { name: "Connexion" })).toBeVisible();
    await expectAccessible(page);
  }
  for (const path of ["/login", "/register", "/forgot-password"]) {
    await page.goto(path);
    await page.locator("form button[type=submit]").click();
    await expect(page.locator("form").getByRole("alert")).toBeVisible();
    await expectAccessible(page);
  }
  await page.goto(`/reset-password#token=${"A".repeat(43)}`);
  await expect(page.getByLabel("Nouveau mot de passe")).toBeVisible();
  await expectAccessible(page);
});

// requires : le compte d'Alice existe.
// assigns  : crée une tâche.
// ensures  : chaque écran privé est conforme, panneaux et confirmations ouverts compris.
test("pages privées", async ({ openBrowser }) => {
  const title = "Tâche accessible";
  const page = await (await openBrowser()).newPage();
  await logIn(page, "alice");
  await createTask(page, { title, description: "Texte", hour: 21 });
  await expectAccessible(page);
  await page.getByRole("button", { name: "Modifier" }).click();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Annuler" }).click();
  await page.getByRole("button", { name: "Supprimer" }).click();
  await expectAccessible(page);

  await page.getByRole("link", { name: "Mes tâches", exact: true }).click();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await expectAccessible(page);

  await page.goto("/tasks/new");
  await page.getByRole("button", { name: "Créer la tâche" }).click();
  await expect(page.locator("form").getByRole("alert").first()).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("link", { name: "Ma semaine" }).click();
  await expect(page.getByRole("grid")).toBeVisible();
  for (const menu of ["Statuts", "Aller à"]) {
    await page.getByRole("button", { name: menu }).click();
    await expectAccessible(page);
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: title }).click();
  await expect(page.getByRole("form", { name: "Changer le statut" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Fermer" }).click();
  await page
    .getByRole("button", { name: /^Libre/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Créer la tâche" }).click();
  await expect(page.getByRole("form", { name: "Créer une tâche" })).toBeVisible();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Tâche existante" }).click();
  await expect(page.getByRole("form", { name: "Placer une tâche" })).toBeVisible();
  await expectAccessible(page);

  await openAccountMenu(page);
  await expectAccessible(page);
  await page.getByRole("link", { name: "Mon compte" }).click();
  await expect(page.getByLabel("Mot de passe actuel")).toBeVisible();
  await page.getByRole("button", { name: "Changer mon mot de passe" }).click();
  await page.getByRole("button", { name: "Supprimer mon compte" }).click();
  await page.getByRole("button", { name: "Supprimer définitivement mon compte" }).click();
  await expect(page.getByText("Cochez la case")).toBeVisible();
  await expectAccessible(page);
});

// requires : le site répond.
// assigns  : rien.
// ensures  : au clavier seul, chaque arrêt de tabulation de la connexion a un focus visible
//            (2.4.7) et l'ordre suit celui de la lecture (2.4.3).
test("le focus est visible et suit l'ordre de lecture", async ({ openBrowser }) => {
  const page = await (await openBrowser()).newPage();
  await page.goto("/login");
  await expect(page.getByRole("link", { name: "Connexion" })).toBeVisible();

  const stops: string[] = [];
  for (let index = 0; index < 8; index += 1) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const element = document.activeElement;
      const style = element === null ? null : getComputedStyle(element);
      return {
        name: element?.getAttribute("name") ?? element?.textContent ?? "",
        outline: style === null ? "0px" : style.outlineWidth,
      };
    });
    expect(Number.parseFloat(stop.outline), stop.name).toBeGreaterThanOrEqual(2);
    stops.push(stop.name);
  }
  expect(stops).toEqual([
    "TaskHandler",
    "Connexion",
    "Créer un compte",
    "email",
    "password",
    "Se connecter",
    "Mot de passe oublié ?",
    "Créer un compte",
  ]);
});
