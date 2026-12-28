// Relais TLS devant `next start`, pour servir le build de production en HTTPS pendant les tests.
//
// En production, ce rôle revient au proxy inverse (nginx). Ici, une trentaine de lignes de
// Node.js évitent une dépendance ou un conteneur de plus. Il n'écoute que sur cette machine.
import { readFileSync } from "node:fs";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer } from "node:https";

import { NEXT_PORT, requiredEnv, SITE_ORIGIN } from "./environment.ts";

// requires : `incoming` est une requête reçue en HTTPS ; `outgoing` sa réponse.
// assigns  : envoie la requête à `next start`, puis écrit la réponse.
// ensures  : relaie méthode, chemin, en-têtes et corps sans les modifier : les tests observent
//            exactement les en-têtes de sécurité produits par Next.js. `502` s'il est arrêté.
function relay(incoming: IncomingMessage, outgoing: ServerResponse): void {
  const upstream = request(
    {
      host: "127.0.0.1",
      port: NEXT_PORT,
      method: incoming.method,
      path: incoming.url,
      headers: incoming.headers,
    },
    (response) => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(outgoing);
    },
  );
  upstream.on("error", () => {
    if (!outgoing.headersSent) {
      outgoing.writeHead(502);
    }
    outgoing.end();
  });
  incoming.pipe(upstream);
}

createServer(
  {
    key: readFileSync(requiredEnv("E2E_TLS_KEY")),
    cert: readFileSync(requiredEnv("E2E_TLS_CERT")),
  },
  relay,
).listen(Number(new URL(SITE_ORIGIN).port), "127.0.0.1");
