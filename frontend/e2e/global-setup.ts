import { createAccount } from "./api";

// requires : l'API et Mailpit répondent (Playwright a démarré les serveurs).
// assigns  : crée les comptes d'Alice et de Bob.
// ensures  : les deux comptes peuvent se connecter. Celui de Carole est créé par l'interface,
//            dans `account.spec.ts`.
export default async function globalSetup(): Promise<void> {
  await createAccount("alice");
  await createAccount("bob");
}
