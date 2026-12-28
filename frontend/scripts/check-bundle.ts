// Recherche, dans les fichiers publics du build de production, ce qui ne doit jamais l'être :
// source maps, secrets, adresses internes et chemins de la machine de build.
//
// Usage : pnpm run check:bundle, après `pnpm run build`.
import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";

const PUBLIC_DIRECTORY = ".next/static";
// Fichiers texte livrés au navigateur ; tout autre fichier n'est jugé que sur son nom.
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([".js", ".css", ".json", ".txt", ".html"]);

// Adresses présentes dans le code des bibliothèques, examinées une à une. Aucune n'est appelée, et
// la CSP l'empêcherait de toute façon. Toute autre adresse fait échouer le contrôle.
const KNOWN_ADDRESSES: readonly RegExp[] = [
  // Espaces de noms XML (React) et liens vers la documentation dans les messages d'erreur.
  /^http:\/\/www\.w3\.org\//,
  /^https:\/\/(react\.dev|nextjs\.org)\//,
  // Identifiants de schémas (zod) et mention de licence (core-js, inclus par Next.js).
  /^https?:\/\/json-schema\.org\//,
  /^https:\/\/github\.com\/zloirock\/core-js(?![\w.-])/,
  // Hôtes factices d'une lettre : autotests de core-js et base d'URL de Next.js hors navigateur.
  /^https?:\/\/[a-z](?![\w.:-])/,
];

// Ce qui est cherché. Les libellés sont affichés ; les valeurs trouvées, jamais.
const FORBIDDEN: readonly (readonly [string, RegExp])[] = [
  ["référence à une source map", /sourceMappingURL=/],
  ["clé privée", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["jeton JWT", /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}/],
  ["secret du backend", /TASKHANDLER_[A-Z_]+|postgresql(\+asyncpg)?:\/\/|rediss?:\/\//],
  ["clé d'un service connu", /\b(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|sk_live_\w{10,})/],
  ["chemin de la machine de build", /\/(home|Users|root|github\/workspace)\/[\w.-]+\//],
  [
    "adresse d'un réseau privé",
    /\b(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/,
  ],
];

// requires : `content` est le contenu d'un fichier public ; `apiOrigin` l'origine configurée.
// assigns  : rien.
// ensures  : renvoie la liste des problèmes, sans jamais recopier une valeur qui serait un secret.
//            Seul l'hôte d'une adresse inattendue est cité, pour pouvoir la retrouver.
export function findProblems(content: string, apiOrigin: string): string[] {
  const problems = FORBIDDEN.filter(([, pattern]) => pattern.test(content)).map(([label]) => label);
  for (const { 0: address, 1: origin = "", 2: host = "", index } of content.matchAll(
    /((?:https?|wss?):\/\/([a-zA-Z0-9.-]+(?::\d+)?))/g,
  )) {
    // Le début du chemin distingue une adresse connue d'une autre page du même hôte.
    const start = content.slice(index, index + address.length + 40);
    if (origin !== apiOrigin && !KNOWN_ADDRESSES.some((known) => known.test(start))) {
      problems.push(`adresse inattendue : ${host}`);
    }
  }
  return [...new Set(problems)];
}

// requires : `directory` contient le build de production.
// assigns  : rien.
// ensures  : renvoie les problèmes de tous les fichiers publics, précédés de leur nom ; lève une
//            erreur si le dossier est vide, pour ne jamais conclure à tort que tout va bien.
export function scanDirectory(directory: string, apiOrigin: string): string[] {
  const files = readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) =>
    entry.isFile(),
  );
  if (!files.some((file) => extname(file.name) === ".js")) {
    throw new Error(`${directory} ne contient aucun script : lancez d'abord « pnpm run build ».`);
  }
  return files.flatMap((file) => {
    if (extname(file.name) === ".map") {
      return [`${file.name} : source map publiée`];
    }
    return TEXT_EXTENSIONS.has(extname(file.name))
      ? findProblems(readFileSync(join(file.parentPath, file.name), "utf8"), apiOrigin).map(
          (problem) => `${file.name} : ${problem}`,
        )
      : [];
  });
}

// Exécuté directement par Node.js, et non importé par les tests.
if (import.meta.main) {
  const apiOrigin = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";
  const problems = scanDirectory(PUBLIC_DIRECTORY, apiOrigin);
  process.stdout.write(
    problems.length === 0 ? "Aucun problème dans les fichiers publics.\n" : problems.join("\n"),
  );
  process.exitCode = problems.length === 0 ? 0 : 1;
}
