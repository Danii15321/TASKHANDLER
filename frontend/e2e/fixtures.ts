// Outils communs aux tests : navigateurs surveillés, connexion et création de tâche.
import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";

import { API_ORIGIN, emailOf, password, SITE_ORIGIN, type AccountName } from "./environment";

interface Fixtures {
  // Ouvre un navigateur neuf, comme un autre appareil : aucun cookie partagé.
  readonly openBrowser: () => Promise<BrowserContext>;
}

export const test = base.extend<Fixtures>({
  // requires : fourni par Playwright.
  // assigns  : ouvre des navigateurs pendant le test, puis les ferme.
  // ensures  : à la fin de **chaque** test, aucune page n'a déclenché d'erreur JavaScript, de
  //            violation de la CSP ni de requête vers une autre origine que le site et l'API.
  openBrowser: async ({ browser, contextOptions }, provide) => {
    const contexts: BrowserContext[] = [];
    const incidents: string[] = [];

    await provide(async () => {
      const context = await browser.newContext(contextOptions);
      contexts.push(context);
      context.on("request", (request) => {
        const url = new URL(request.url());
        if (![SITE_ORIGIN, API_ORIGIN].includes(url.origin) && url.protocol !== "blob:") {
          incidents.push(`requête vers ${url.origin}`);
        }
      });
      context.on("weberror", (error) => {
        incidents.push(`exception : ${error.error().message}`);
      });
      context.on("console", (message) => {
        // Chrome signale lui-même chaque réponse 4xx : ce sont des réponses attendues de l'API.
        if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
          incidents.push(`console : ${message.text()}`);
        }
      });
      return context;
    });

    for (const context of contexts) {
      await context.close();
    }
    expect(incidents).toEqual([]);
  },
});

export { expect };

// requires : le compte `name` existe ; `secret` est son mot de passe.
// assigns  : ouvre une session dans `page` avec le formulaire de connexion.
// ensures  : la semaine, écran d'arrivée, est affichée.
export async function logIn(page: Page, name: AccountName, secret = password()): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Adresse e-mail").fill(emailOf(name));
  await page.getByLabel("Mot de passe").fill(secret);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL("/planning");
  await expect(page.getByRole("grid")).toBeVisible();
}

// requires : `page` a une session.
// assigns  : ouvre le menu du compte.
// ensures  : ses commandes (compte, déconnexions) sont affichées.
export async function openAccountMenu(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Compte", exact: true }).click();
  await expect(page.getByRole("link", { name: "Mon compte" })).toBeVisible();
}

// requires : `page` a une session ; le créneau est libre.
// assigns  : crée une tâche aujourd'hui, à `hour`, pour une heure.
// ensures  : la page de la tâche est affichée ; renvoie son chemin.
export async function createTask(
  page: Page,
  task: { readonly title: string; readonly description: string; readonly hour: number },
): Promise<string> {
  await page.goto("/tasks/new");
  await page.getByLabel("Titre").fill(task.title);
  await page.getByLabel("Description").fill(task.description);
  await page.getByLabel("Début").selectOption(String(task.hour));
  await page.getByRole("button", { name: "Créer la tâche" }).click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: task.title })).toBeVisible();
  return new URL(page.url()).pathname;
}

// requires : `context` est un navigateur du test.
// assigns  : rien.
// ensures  : aucun jeton n'est lisible par un script : rien dans `localStorage`, `sessionStorage`
//            ni IndexedDB, et le seul cookie, s'il existe, est `HttpOnly`, `Secure` et `Strict`.
export async function expectNoReadableSecret(context: BrowserContext): Promise<void> {
  const state = await context.storageState({ indexedDB: true });
  expect(state.origins).toEqual([]);
  for (const cookie of state.cookies) {
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Strict" });
  }
  for (const page of context.pages()) {
    // `storageState` ne lit pas `sessionStorage` : on compte ses entrées depuis la page.
    expect(await page.evaluate("sessionStorage.length + localStorage.length")).toBe(0);
    expect(await page.evaluate("document.cookie")).toBe("");
  }
}
