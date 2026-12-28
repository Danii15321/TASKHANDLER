// La semaine à la souris, dans un vrai navigateur : jsdom ne calcule ni largeur ni position.
import type { Locator, Page } from "@playwright/test";

import { createTask, expect, logIn, test } from "./fixtures";

// requires : `cell` est affichée.
// assigns  : rien.
// ensures  : renvoie le centre de la case, en pixels.
async function centerOf(cell: Locator): Promise<{ readonly x: number; readonly y: number }> {
  const box = await cell.boundingBox();
  if (box === null) {
    throw new Error("case invisible");
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

// requires : le compte de Bob existe et n'a aucune tâche le vendredi de la semaine prochaine.
// assigns  : crée une tâche de trois heures, puis la supprime.
// ensures  : glisser sur trois heures libres crée une tâche de cette durée ; elle occupe trois
//            cases, montre son titre seul, et sa description n'apparaît qu'au clic.
test("glisser sur trois heures crée une tâche de trois heures", async ({ openBrowser }) => {
  const title = "Atelier du vendredi";
  const page = await (await openBrowser()).newPage();
  await logIn(page, "bob");
  await page.getByRole("button", { name: "Semaine suivante" }).click();
  // La semaine courante reste affichée jusqu'à la réponse : mesurer avant viserait ses cases.
  await expect(page.getByRole("rowheader", { name: /aujourd’hui/ })).toHaveCount(0);
  const first = page.getByRole("button", { name: /^Libre, vendredi .* 14:00/ });
  const last = page.getByRole("button", { name: /^Libre, vendredi .* 16:00/ });
  await expect(first).toBeVisible();
  const hourWidth = (await first.boundingBox())?.width ?? 0;

  const from = await centerOf(first);
  const to = await centerOf(last);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  const form = page.getByRole("form", { name: "Créer une tâche" });
  await expect(form.getByLabel("Début")).toHaveValue("14");
  await expect(form.getByLabel("Durée")).toHaveValue("3");
  await form.getByLabel("Titre").fill(title);
  await form.getByLabel("Description").fill("Prendre les clés");
  await form.getByRole("button", { name: "Créer la tâche" }).click();

  const block = page.getByRole("button", {
    name: new RegExp(`^${title}, vendredi .* 14:00 – 17:00`),
  });
  await expect(block).toBeFocused();
  // Trois cases, aux marges du bloc près.
  const width = (await block.boundingBox())?.width ?? 0;
  expect(Math.abs(width / hourWidth - 3)).toBeLessThan(0.2);
  await expect(page.getByText("Prendre les clés")).toHaveCount(0);

  await block.click();
  await expect(page.getByText("Prendre les clés")).toBeVisible();
  await page.getByRole("link", { name: "Ouvrir la tâche" }).click();
  await page.getByRole("button", { name: "Supprimer" }).click();
  await page.getByRole("button", { name: "Confirmer la suppression" }).click();
  await expect(page).toHaveURL("/tasks");
});

// requires : `page` affiche la semaine.
// assigns  : rien.
// ensures  : renvoie la position du bas du tableau, en pixels depuis le haut de la fenêtre.
async function gridBottom(page: Page): Promise<number> {
  return page
    .locator(".planning-scroll")
    .evaluate((element) => element.getBoundingClientRect().bottom);
}

// requires : le compte de Bob existe.
// assigns  : crée une tâche de nuit, supprimée avec le compte en fin d'exécution.
// ensures  : à 1 280 pixels, les 24 heures sont visibles sans défilement, ni de la page ni du
//            tableau, et la semaine entière tient dans la hauteur de la fenêtre. À 1 024 pixels,
//            la barre passe sur deux lignes : les sept jours tiennent encore en hauteur.
test("la semaine entière tient à l'écran", async ({ openBrowser }) => {
  const page = await (await openBrowser()).newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await logIn(page, "bob");
  const overflow = await page
    .locator(".planning-scroll")
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(await gridBottom(page)).toBeLessThanOrEqual(800);

  await page.setViewportSize({ width: 1024, height: 768 });
  expect(await gridBottom(page)).toBeLessThanOrEqual(768);

  // Une tâche de nuit élargit ces heures : elle doit être visible sans défiler, même à l'étroit.
  await createTask(page, { title: "Éclipse", description: "Vers le sud", hour: 1 });
  await page.setViewportSize({ width: 800, height: 800 });
  await page.getByRole("link", { name: "Ma semaine" }).click();
  await expect(page.getByRole("button", { name: /^Éclipse/ })).toBeInViewport({ ratio: 1 });
});
