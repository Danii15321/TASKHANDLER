// Valeurs partagées par la configuration de Playwright, la préparation et les tests.

// Le site et l'API, tous deux en HTTPS sur des ports réservés aux tests de bout en bout : ils ne
// gênent pas un site de développement déjà lancé sur 3000 et 8000.
export const SITE_ORIGIN = "https://localhost:3443";
export const API_ORIGIN = "https://localhost:8100";
// Port de `next start`, atteint uniquement à travers le relais TLS.
export const NEXT_PORT = 3100;
// Mailpit garde les e-mails envoyés par l'API de développement.
export const MAILPIT_ORIGIN = "http://127.0.0.1:58025";

// requires : `e2e/run.sh` a défini la variable `name`.
// assigns  : rien.
// ensures  : renvoie sa valeur ; lève une erreur qui cite son nom, jamais sa valeur.
export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} manque : lancez les tests avec « pnpm run e2e ».`);
  }
  return value;
}

// Comptes jetables de l'exécution. Quatre au plus : l'API limite à cinq inscriptions par heure et
// par adresse IP, et cette limite n'est pas relevée pour les tests.
export type AccountName = "alice" | "bob" | "carole";

// requires : `name` désigne un compte jetable.
// assigns  : rien.
// ensures  : renvoie son adresse, propre à cette exécution. `exemple.org` ne reçoit rien : Mailpit
//            intercepte tous les messages.
export function emailOf(name: AccountName): string {
  return `e2e-${name}-${requiredEnv("E2E_RUN_ID")}@exemple.org`;
}

// requires : `e2e/run.sh` a généré le mot de passe de l'exécution.
// assigns  : rien.
// ensures  : renvoie ce mot de passe.
export function password(): string {
  return requiredEnv("E2E_PASSWORD");
}
