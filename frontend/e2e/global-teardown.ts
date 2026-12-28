import { deleteAccount } from "./api";

// requires : l'API répond encore (Playwright arrête les serveurs ensuite).
// assigns  : supprime les comptes jetables restants.
// ensures  : l'exécution ne laisse aucune donnée en base, même si un test a échoué. Seuls ces
//            comptes sont visés, un par un, par la route normale de l'API.
export default async function globalTeardown(): Promise<void> {
  await deleteAccount("alice");
  await deleteAccount("bob");
  await deleteAccount("carole");
}
