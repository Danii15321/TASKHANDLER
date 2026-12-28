// Isolation entre deux utilisateurs (OWASP API1), vérifiée depuis l'interface.
import { callApi } from "./api";
import { API_ORIGIN } from "./environment";
import { createTask, expect, logIn, openAccountMenu, test } from "./fixtures";

// requires : les comptes d'Alice et de Bob existent.
// assigns  : crée une tâche d'Alice ; tente de la lire, de la modifier et de la supprimer avec la
//            session de Bob.
// ensures  : Bob ne voit la tâche nulle part, son existence ne lui est pas révélée, et la tâche
//            d'Alice est intacte.
test("Bob ne peut ni voir, ni modifier, ni supprimer la tâche d'Alice", async ({ openBrowser }) => {
  const title = "Secret d'Alice";
  const alice = await (await openBrowser()).newPage();
  await logIn(alice, "alice");
  const taskPath = await createTask(alice, { title, description: "Pour Alice seule", hour: 9 });

  const bob = await (await openBrowser()).newPage();
  // Le jeton de Bob n'est lisible que sur le réseau de son propre navigateur : c'est ainsi que ce
  // test l'obtient pour rejouer, hors de l'interface, ce que ferait un attaquant.
  const bobRequest = bob.waitForRequest(
    (request) =>
      request.url().startsWith(`${API_ORIGIN}/api/v1/planning`) &&
      request.headers()["authorization"] !== undefined,
  );
  await logIn(bob, "bob");
  const token = ((await bobRequest).headers()["authorization"] ?? "").replace("Bearer ", "");
  await expect(bob.getByRole("button", { name: title })).toHaveCount(0);

  await bob.goto("/tasks");
  await expect(bob.getByRole("link", { name: "Nouvelle tâche" })).toBeVisible();
  await expect(bob.getByText("Chargement des tâches…")).toHaveCount(0);
  await expect(bob.getByText(title)).toHaveCount(0);

  // L'adresse exacte de la tâche d'Alice donne le même écran qu'une tâche qui n'existe pas.
  await bob.goto(taskPath);
  const message = bob.getByText("Tâche introuvable");
  await expect(message).toBeVisible();
  const forAlice = await message.textContent();
  await bob.goto("/tasks/00000000-0000-4000-8000-000000000000");
  await expect(message).toBeVisible();
  expect(await message.textContent()).toBe(forAlice);

  const attempts = await Promise.all([
    callApi("GET", taskPath, { token }),
    callApi("PATCH", taskPath, { token, body: { title: "Volée" } }),
    callApi("DELETE", taskPath, { token }),
  ]);
  expect(attempts.map((response) => response.status)).toEqual([404, 404, 404]);

  await alice.reload();
  await expect(alice.getByRole("heading", { name: title })).toBeVisible();
  await expect(alice.getByText("Pour Alice seule")).toBeVisible();
});

// requires : les comptes d'Alice et de Bob existent.
// assigns  : connecte Alice, puis Bob, dans le même onglet.
// ensures  : sur un ordinateur partagé, Bob ne retrouve rien d'Alice, y compris avec le bouton
//            « précédent » du navigateur.
test("rien d'Alice ne reste pour Bob dans le même onglet", async ({ openBrowser }) => {
  const title = "Rendez-vous d'Alice";
  const page = await (await openBrowser()).newPage();
  await logIn(page, "alice");
  await createTask(page, { title, description: "Confidentiel", hour: 14 });
  await openAccountMenu(page);
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page).toHaveURL("/login");
  await page.goBack();
  await expect(page).toHaveURL("/login");
  await expect(page.getByText(title)).toHaveCount(0);

  await logIn(page, "bob");
  expect(await page.content()).not.toContain(title);
  await page.getByRole("link", { name: "Mes tâches" }).click();
  await expect(page.getByRole("link", { name: "Nouvelle tâche" })).toBeVisible();
  await expect(page.getByText("Chargement des tâches…")).toHaveCount(0);
  expect(await page.content()).not.toContain(title);
  await page.goBack();
  await expect(page).toHaveURL("/planning");
  await expect(page.getByRole("grid")).toBeVisible();
  expect(await page.content()).not.toContain(title);
});
