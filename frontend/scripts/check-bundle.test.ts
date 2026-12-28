import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { findProblems, scanDirectory } from "./check-bundle";

const API = "https://api.taskhandler.localhost";

describe("findProblems", () => {
  // requires : rien.
  // assigns  : rien.
  // ensures  : chaque fuite plantée est trouvée, sans que sa valeur soit recopiée. Les exemples
  //            sont assemblés à l'exécution : écrits d'un bloc, ils alerteraient gitleaks.
  test.each([
    ["source map", "//# sourceMappingURL=app.js.map"],
    ["clé privée", ["-----BEGIN", "PRIVATE KEY-----"].join(" ")],
    ["JWT", `eyJ${"a".repeat(20)}.eyJ${"b".repeat(20)}.sig`],
    ["base de données", "postgresql+asyncpg://role@hote/base"],
    ["variable du backend", "TASKHANDLER_JWT_SECRET"],
    ["clé AWS", `AKIA${"A".repeat(16)}`],
    ["chemin local", "/home/quelqu-un/projet/src/app.ts"],
    ["réseau privé", "http://192.168.1.20/admin"],
    ["adresse interne", "https://admin.interne.exemple/api"],
    ["API de développement", "http://localhost:8000"],
    ["autre dépôt GitHub", "https://github.com/quelqu-un/projet-prive"],
  ])("trouve : %s", (_label, content) => {
    const problems = findProblems(`var a="${content}"`, API);

    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join()).not.toContain("aaaa");
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : l'API configurée et les adresses connues des bibliothèques sont admises.
  test("accepte le contenu normal", () => {
    expect(
      findProblems(
        `"${API}" "https://a" "http://n":0 "https://a@b" "http://www.w3.org/2000/svg" "https://react.dev/x"`,
        API,
      ),
    ).toEqual([]);
  });
});

describe("scanDirectory", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "bundle-"));
    mkdirSync(join(directory, "chunks"));
  });
  afterEach(() => {
    rmSync(directory, { recursive: true });
  });

  // requires : rien.
  // assigns  : écrit dans un dossier temporaire, supprimé après le test.
  // ensures  : les sous-dossiers sont parcourus, et chaque problème cite son fichier.
  test("parcourt les sous-dossiers", () => {
    writeFileSync(join(directory, "chunks", "app.js"), "ws://hote.interne");
    writeFileSync(join(directory, "chunks", "app.js.map"), "{}");

    expect(scanDirectory(directory, API).sort()).toEqual([
      "app.js : adresse inattendue : hote.interne",
      "app.js.map : source map publiée",
    ]);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un dossier sans script est une erreur, pas un succès.
  test("refuse un build absent", () => {
    expect(() => scanDirectory(directory, API)).toThrow(/pnpm run build/);
  });
});
