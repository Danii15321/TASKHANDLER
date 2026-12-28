// Appels directs à l'API et à Mailpit, pour préparer et nettoyer les comptes jetables.
import {
  API_ORIGIN,
  emailOf,
  MAILPIT_ORIGIN,
  password,
  SITE_ORIGIN,
  type AccountName,
} from "./environment";

// requires : `path` est un chemin de l'API ; `body` est sérialisable.
// assigns  : envoie une requête à l'API, comme le ferait le site.
// ensures  : renvoie la réponse, sans jamais suivre de redirection.
export function callApi(
  method: string,
  path: string,
  options: { readonly body?: unknown; readonly token?: string } = {},
): Promise<Response> {
  const headers = new Headers({ Origin: SITE_ORIGIN, "X-CSRF-Protection": "1" });
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (options.token !== undefined) {
    headers.set("Authorization", `Bearer ${options.token}`);
  }
  return fetch(`${API_ORIGIN}/api/v1${path}`, {
    method,
    headers,
    redirect: "error",
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

// requires : un e-mail vient d'être demandé pour `email`.
// assigns  : interroge Mailpit, dix secondes au plus.
// ensures  : renvoie le lien vers le site contenu dans le dernier message reçu.
export async function linkSentTo(email: string): Promise<string> {
  const query = encodeURIComponent(`to:"${email}"`);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const search = await fetch(`${MAILPIT_ORIGIN}/api/v1/search?query=${query}&limit=1`);
    const { messages } = (await search.json()) as { messages: { ID: string }[] };
    const [latest] = messages;
    if (latest !== undefined) {
      const message = await fetch(`${MAILPIT_ORIGIN}/api/v1/message/${latest.ID}`);
      const { Text } = (await message.json()) as { Text: string };
      const link = Text.split(/\s+/).find((word) => word.startsWith(`${SITE_ORIGIN}/`));
      if (link !== undefined) {
        return link;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Aucun e-mail reçu dans Mailpit.");
}

// requires : le compte `name` n'existe pas encore.
// assigns  : crée le compte et vérifie son adresse.
// ensures  : le compte peut se connecter ; lève une erreur sinon.
export async function createAccount(name: AccountName): Promise<void> {
  const email = emailOf(name);
  const registered = await callApi("POST", "/auth/register", {
    body: { email, password: password() },
  });
  const token = new URL(await linkSentTo(email)).hash.replace("#token=", "");
  const verified = await callApi("POST", "/auth/verify-email", { body: { token } });
  if (!registered.ok || !verified.ok) {
    throw new Error(`Compte ${name} : inscription ${String(registered.status)}.`);
  }
}

// requires : rien.
// assigns  : supprime le compte `name` et toutes ses données, s'il existe encore.
// ensures  : le compte n'existe plus ; lève une erreur si la suppression échoue.
export async function deleteAccount(name: AccountName): Promise<void> {
  const credentials = { email: emailOf(name), password: password() };
  const login = await callApi("POST", "/auth/login", { body: credentials });
  if (login.status === 401) {
    return;
  }
  const { access_token: token } = (await login.json()) as { access_token: string };
  const deleted = await callApi("DELETE", "/users/me", {
    token,
    body: { password: credentials.password },
  });
  if (!deleted.ok) {
    throw new Error(`Compte ${name} non supprimé : ${String(deleted.status)}.`);
  }
}
