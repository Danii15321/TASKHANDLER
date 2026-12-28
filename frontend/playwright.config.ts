// Configuration des tests de bout en bout. À lancer avec `pnpm run e2e` (voir `e2e/run.sh`).
import { join } from "node:path";

import { defineConfig, devices } from "@playwright/test";

import { API_ORIGIN, NEXT_PORT, requiredEnv, SITE_ORIGIN } from "./e2e/environment";

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  // Dans le dossier jetable de l'exécution : aucun artefact n'entre dans le dépôt.
  outputDir: join(requiredEnv("E2E_WORK_DIR"), "results"),
  reporter: "list",
  // Un seul test à la fois : les comptes et les limites de débit de l'API sont partagés.
  workers: 1,
  fullyParallel: false,
  // Aucun nouvel essai : un test qui ne passe qu'une fois sur deux est un défaut à corriger.
  retries: 0,
  forbidOnly: process.env["CI"] !== undefined,
  timeout: 60_000,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: SITE_ORIGIN,
    locale: "fr-FR",
    timezoneId: "Europe/Paris",
    // Traces, vidéos et captures contiendraient mots de passe, jetons et contenu des tâches.
    trace: "off",
    video: "off",
    screenshot: "off",
    launchOptions: {
      args: [`--ignore-certificate-errors-spki-list=${requiredEnv("E2E_TLS_SPKI")}`],
    },
  },
  webServer: [
    {
      // La vraie API. Les secrets viennent de `backend/.env`, que seul le backend lit ; seules
      // les adresses propres aux tests sont remplacées.
      command:
        "uv run --locked uvicorn app.main:create_app --factory --no-server-header " +
        `--no-proxy-headers --host 127.0.0.1 --port ${new URL(API_ORIGIN).port} ` +
        '--ssl-keyfile "$E2E_TLS_KEY" --ssl-certfile "$E2E_TLS_CERT"',
      cwd: "../backend",
      env: {
        TASKHANDLER_CORS_ALLOWED_ORIGINS: JSON.stringify([SITE_ORIGIN]),
        TASKHANDLER_FRONTEND_BASE_URL: SITE_ORIGIN,
        // Compteurs séparés : les limites restent celles de l'application, sans hériter des
        // essais d'une exécution précédente.
        TASKHANDLER_RATE_LIMIT_KEY_PREFIX: `rl:e2e:${requiredEnv("E2E_RUN_ID")}:`,
      },
      url: `${API_ORIGIN}/health/ready`,
      ignoreHTTPSErrors: true,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm run start --hostname 127.0.0.1 --port ${String(NEXT_PORT)}`,
      url: `http://127.0.0.1:${String(NEXT_PORT)}/login`,
      reuseExistingServer: false,
    },
    {
      command: "node e2e/tls-proxy.ts",
      port: Number(new URL(SITE_ORIGIN).port),
      reuseExistingServer: false,
    },
  ],
});
