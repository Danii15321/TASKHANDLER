// Protections du navigateur sur le build de production : en-têtes, CSP, XSS et stockage.
import { createTask, expect, expectNoReadableSecret, logIn, test } from "./fixtures";

const PAGES = [
  "/",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/tasks",
  "/tasks/new",
  "/tasks/00000000-0000-4000-8000-000000000000",
  "/planning",
  "/account",
  "/page-inexistante",
];

// requires : le site répond.
// assigns  : rien.
// ensures  : chaque page, 404 comprise, porte tous les en-têtes et une CSP au nonce différent à
//            chaque requête, sans `unsafe-inline` ni `unsafe-eval`.
test("les en-têtes de sécurité sont présents sur chaque page", async ({ request }) => {
  const nonces = new Set<string>();
  for (const path of PAGES) {
    const response = await request.get(path);
    const headers = response.headers();
    const policy = headers["content-security-policy"] ?? "";
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1] ?? "";

    expect(policy, path).toContain("default-src 'none'");
    expect(policy, path).toContain("'strict-dynamic'");
    expect(policy, path).toContain("frame-ancestors 'none'");
    expect(policy, path).not.toContain("unsafe-");
    expect(await response.text(), path).toContain(nonce);
    nonces.add(nonce);

    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["referrer-policy"], path).toBe("no-referrer");
    expect(headers["permissions-policy"], path).toBeDefined();
    expect(headers["strict-transport-security"], path).toContain("max-age=");
    expect(headers["x-powered-by"], path).toBeUndefined();
  }
  expect(nonces.size).toBe(PAGES.length);
});

// requires : le compte d'Alice existe.
// assigns  : crée une tâche dont le titre et la description contiennent des charges XSS.
// ensures  : elles s'affichent comme du texte sur chaque écran ; aucun script ne s'exécute ; aucun
//            jeton n'est lisible par un script.
test("une charge XSS reste du texte sur chaque écran", async ({ openBrowser }) => {
  const title = '<img src=x onerror="document.title=1">';
  const description = "<script>document.title = 2</script>javascript:alert(1)";
  const context = await openBrowser();
  const page = await context.newPage();
  await logIn(page, "alice");
  await createTask(page, { title, description, hour: 18 });
  await expect(page.getByText(description)).toBeVisible();

  await page.getByRole("link", { name: "Mes tâches", exact: true }).click();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await page.getByRole("link", { name: "Ma semaine" }).click();
  await page.getByRole("button", { name: title }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();

  await expect(page.locator("img, main script")).toHaveCount(0);
  await expect(page).toHaveTitle(/TaskHandler/);
  await expectNoReadableSecret(context);
});

// requires : le site répond.
// assigns  : tente d'exécuter un script sans nonce dans la page.
// ensures  : la CSP le bloque : c'est la seconde barrière, si React laissait passer du HTML.
test("un script injecté sans nonce est bloqué", async ({ page }) => {
  await page.goto("/login");
  const executed = await page.evaluate(() => {
    const holder = document.createElement("div");
    holder.setAttribute("onclick", "document.title = 'injecté'");
    document.body.append(holder);
    holder.click();
    return document.title;
  });
  expect(executed).not.toBe("injecté");
});
