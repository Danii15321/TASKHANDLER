// Vie complète d'un compte depuis l'interface : inscription, mot de passe, export, suppression.
import { readFile } from "node:fs/promises";

import { linkSentTo } from "./api";
import { emailOf, password } from "./environment";
import {
  createTask,
  expect,
  expectNoReadableSecret,
  logIn,
  openAccountMenu,
  test,
} from "./fixtures";

const NEW_PASSWORD_SUFFIX = "-nouveau";

// requires : le compte de Carole n'existe pas.
// assigns  : crée ce compte, le modifie, puis le supprime.
// ensures  : après suppression, plus aucune donnée ne subsiste dans l'onglet ni dans l'autre
//            onglet ouvert, et le compte ne peut plus se connecter (critère de fin de la phase 8).
test("inscription, mot de passe, export et suppression", async ({ openBrowser }) => {
  const context = await openBrowser();
  const page = await context.newPage();
  const email = emailOf("carole");
  const newPassword = password() + NEW_PASSWORD_SUFFIX;
  const title = "Dossier médical de Carole";

  await test.step("inscription et lien reçu par e-mail", async () => {
    await page.goto("/register");
    await page.getByLabel("Adresse e-mail").fill(email);
    await page.getByLabel("Mot de passe").fill(password());
    await page.getByRole("button", { name: "Créer mon compte" }).click();
    await expect(page.getByRole("status")).toContainText("un e-mail vient d’y être envoyé");

    await page.goto(await linkSentTo(email));
    await expect(page.getByText("Votre adresse est vérifiée")).toBeVisible();
    // Le jeton à usage unique a disparu de l'adresse, donc aussi de l'historique.
    expect(page.url()).not.toContain("token");
  });

  await test.step("connexion et création d'une tâche", async () => {
    await logIn(page, "carole");
    await createTask(page, { title, description: "Contenu privé", hour: 9 });
    await expectNoReadableSecret(context);
  });

  const other = await context.newPage();
  await test.step("changement de mot de passe, les deux onglets restent connectés", async () => {
    await other.goto("/tasks");
    await expect(other.getByRole("link", { name: title })).toBeVisible();

    await openAccountMenu(page);
    await page.getByRole("link", { name: "Mon compte" }).click();
    await expect(page.getByText(email)).toBeVisible();
    await page.getByLabel("Mot de passe actuel").fill("mauvais mot de passe");
    await page.getByLabel("Nouveau mot de passe").fill(newPassword);
    await page.getByRole("button", { name: "Changer mon mot de passe" }).click();
    await expect(page.getByText("Mot de passe actuel incorrect.")).toBeVisible();

    await page.getByLabel("Mot de passe actuel").fill(password());
    await page.getByLabel("Nouveau mot de passe").fill(newPassword);
    await page.getByRole("button", { name: "Changer mon mot de passe" }).click();
    await expect(page.getByText("Votre mot de passe a été changé")).toBeVisible();

    await other.getByRole("link", { name: title }).click();
    await expect(other.getByText("Contenu privé")).toBeVisible();
  });

  await test.step("export sans jeton dans l'adresse", async () => {
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Télécharger mes données" }).click();
    const file = await download;
    expect(file.url()).toMatch(/^blob:/);
    expect(file.suggestedFilename()).toMatch(/^taskhandler-export-\d{4}-\d{2}-\d{2}\.json$/);
    const content = await readFile(await file.path(), "utf8");
    expect(JSON.parse(content)).toMatchObject({
      account: { email },
      tasks: [{ title, description: "Contenu privé" }],
    });
    // Ni jeton ni empreinte dans le fichier remis à l'utilisateur.
    expect(content).not.toMatch(/token|hash|argon2|eyJ/i);
  });

  await test.step("suppression : rien ne subsiste, dans aucun onglet", async () => {
    await page.getByRole("button", { name: "Supprimer mon compte" }).click();
    const confirmation = page.getByRole("form", { name: "Confirmer la suppression du compte" });
    await confirmation.getByLabel("Mot de passe").fill(newPassword);
    await confirmation.getByRole("button", { name: "Supprimer définitivement mon compte" }).click();
    await expect(confirmation.getByText("Cochez la case")).toBeVisible();

    await confirmation.getByLabel("Mot de passe").fill(newPassword);
    await confirmation.getByRole("checkbox").check();
    await confirmation.getByRole("button", { name: "Supprimer définitivement mon compte" }).click();

    await expect(page).toHaveURL("/login");
    await expect(page.getByText("Votre compte et toutes ses données")).toBeVisible();
    await expect(other).toHaveURL("/login");
    for (const tab of [page, other]) {
      const html = await tab.content();
      expect(html).not.toContain(email);
      expect(html).not.toContain(title);
      expect(html).not.toContain("Contenu privé");
    }
    await expect.poll(async () => (await context.cookies()).length).toBe(0);
    await expectNoReadableSecret(context);
  });

  await test.step("ni retour arrière ni connexion ne ramènent le compte", async () => {
    await other.goBack();
    await expect(other).toHaveURL("/login");
    await expect(other.getByText("Contenu privé")).toHaveCount(0);

    await page.getByLabel("Adresse e-mail").fill(email);
    await page.getByLabel("Mot de passe").fill(newPassword);
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page.getByText("Identifiants invalides.")).toBeVisible();
  });
});
