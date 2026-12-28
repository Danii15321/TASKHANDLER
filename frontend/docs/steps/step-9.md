# Phase 9 du frontend — Accessibilité, tests de bout en bout et audit

## Objectif

Vérifier l'application entière, telle qu'elle sera livrée, face à des référentiels.

**Résultat attendu :** chaque constat d'audit a une preuve : un test, une configuration ou une
décision écrite.

## Étape 1 — Deux dépendances de développement

| Paquet | Version | Rôle | Vérifié avant l'ajout |
|---|---|---|---|
| `@playwright/test` | 1.65.2 | Pilote un vrai Chromium | Microsoft, Apache-2.0, plus de 7 jours |
| `@axe-core/playwright` | 4.14.1 | Contrôle WCAG automatisé | Deque, MPL-2.0, plus de 7 jours |

Aucune n'entre dans l'application livrée, et aucune n'a de script d'installation. Le navigateur se
télécharge à part, explicitement : `pnpm exec playwright install --only-shell chromium`.

## Étape 2 — La vraie pile

`pnpm run e2e` lance `e2e/run.sh`, qui prépare puis efface tout ce qui est propre à l'exécution.

```text
Chromium ──HTTPS──> tls-proxy.ts :3443 ──> next start :3100   (build de production)
         └─HTTPS──> uvicorn :8100 ──> PostgreSQL, Redis, Mailpit
```

- **Build de production**, et non `next dev` : c'est le seul à appliquer la CSP stricte.
- **HTTPS partout** : le build refuse une API en HTTP, et un cookie `SameSite=Strict` ne passe pas
  d'un schéma à l'autre. Le certificat vit quelques minutes, dans un dossier temporaire.
- **Un seul certificat accepté**, désigné par l'empreinte de sa clé. Ignorer toutes les erreurs TLS
  cacherait un vrai défaut.
- **Limites de débit réelles**, avec un préfixe Redis propre à l'exécution. D'où trois comptes
  seulement : l'API n'accepte que cinq inscriptions par heure et par adresse.
- **Comptes jetables**, supprimés un par un par la route normale, même après un échec.
- **Ni trace, ni vidéo, ni capture** : elles contiendraient mots de passe et jetons.
- **Aucun nouvel essai** : un test instable est un défaut à corriger.

La fixture `openBrowser` surveille chaque navigateur. À la fin d'un test, une exception JavaScript,
une violation de la CSP ou une requête vers une autre origine que le site et l'API le fait échouer.

| Fichier | Ce qu'il prouve |
|---|---|
| `account.spec.ts` | Inscription, mot de passe, export, suppression ; rien ne subsiste dans deux onglets |
| `isolation.spec.ts` | Bob n'atteint pas la tâche d'Alice ; rien ne reste dans un onglet partagé |
| `security.spec.ts` | En-têtes et nonce unique sur 12 pages, XSS inerte, script sans nonce bloqué |
| `accessibility.spec.ts` | Aucun défaut axe-core, défilement à 320 px, focus visible et ordonné |

> **Piège.** Un contrôle toujours vert ne prouve rien. Chacun a été vérifié avec un défaut planté :
> libellé retiré, texte trop pâle, requête vers un tiers, CSP désactivée.

## Étape 3 — Le contenu du bundle

`pnpm run check:bundle` lit `.next/static`, public par nature. Il échoue sur une source map, une clé,
un JWT, une variable du backend, un chemin local ou une adresse réseau inconnue. Il nomme le
problème sans recopier la valeur : le journal de la CI ne doit pas devenir la fuite.

Les adresses admises viennent des bibliothèques (espaces de noms XML, documentation, licence de
core-js, schémas de zod). Elles ont été examinées une à une ; aucune n'est appelée.

## Étape 4 — Revue manuelle WCAG 2.2 AA

Un outil ne trouve qu'une partie des défauts. Points revus à la main ou sur capture :

| Critère | Constat |
|---|---|
| 1.4.1, contraste forcé | **Corrigé** : « aujourd'hui » n'était marqué que par une couleur de fond, retirée par le système ; il est aussi souligné |
| 1.4.10 Redistribution | Aucun défilement horizontal de page à 320 px ; la grille défile dans son cadre |
| 1.4.12 Espacement du texte | Accepté : un titre long est coupé dans sa case, comme sans espacement ; il est entier dans le nom accessible et le panneau |
| 2.1.1, 2.4.3, 2.4.7 | Tout se fait au clavier ; ordre et visibilité du focus testés |
| 2.5.7 Glissement | Depuis la phase 10, glisser choisit une durée ; un clic puis le champ « Durée » font de même |
| 3.3.4, 3.3.7, 3.3.8 | Suppressions confirmées ; collage et gestionnaires de mots de passe acceptés |
| 4.1.3 Messages d'état | `role="status"` et `role="alert"` |

**Non fait :** l'essai avec un vrai lecteur d'écran (NVDA, VoiceOver ou Orca). Il demande une
personne qui écoute, et aucun outil ne le remplace.

## Étape 5 — OWASP ASVS 5.0, côté client (niveau 2 visé)

| Exigence | Preuve |
|---|---|
| 3.2.2 Texte rendu comme du texte | React ; ESLint interdit `innerHTML` ; `security.spec.ts` |
| 3.3.1, 3.3.2, 3.3.4 Cookie | `__Secure-`, `Strict`, `HttpOnly` : `expectNoReadableSecret` |
| 3.3.3 Préfixe `__Host-` | **Écart accepté** : il impose `Path=/`, donc l'envoi du jeton à toutes les routes. `Path=/api/v1/auth/refresh` réduit davantage l'exposition ; le cookie n'a pas de `Domain` |
| 3.4.1 à 3.4.6 En-têtes | `security-headers.ts`, `content-security-policy.ts`, `security.spec.ts` |
| 3.5.1 à 3.5.3 CSRF | En-tête exigé, origine vérifiée par l'API, aucun `GET` à effet de bord |
| 3.5.4 Hôtes séparés | Site et API sur deux origines |
| 3.5.5 Messages entre onglets | `BroadcastChannel`, même origine, message validé par zod |
| 3.7.1, 3.7.2 Redirections | Destinations fixes dans le code, jamais lues dans l'adresse |
| 14.2.1 Adresse sans donnée sensible | Jeton en fragment, effacé ; export par `blob:` ; `account.spec.ts` |
| 14.3.1 Effacement en fin de session | `account.spec.ts`, `isolation.spec.ts` |
| 14.3.2 Pas de cache | `cache: "no-store"` et `Cache-Control: no-store` de l'API |
| 14.3.3 Stockage du navigateur vide | `expectNoReadableSecret` |

Niveau 3, non visé : rapport de violations CSP (3.4.7), préchargement HSTS (3.7.4).

**Trusted Types : refusés pour l'instant.** Avec `require-trusted-types-for 'script'`, le chargeur de
Turbopack (Next.js 16.4.6) est bloqué dès la première navigation : il affecte `script.src` sans
politique. Une politique par défaut acceptant tout n'apporterait rien. À réévaluer à chaque version
majeure de Next.js. La défense reste la CSP à nonce et l'interdiction du HTML brut.

## Étape 6 — Scan OWASP ZAP

Scan **actif** du build de production, hors connexion (l'API a eu son propre scan, en phase 10 du
backend). L'image est épinglée par empreinte, la même que pour l'API.

```bash
export NEXT_PUBLIC_API_BASE_URL=https://localhost:8100
pnpm run build && pnpm run start --hostname 127.0.0.1 --port 3100
docker run --rm --network host -v "$PWD/zap:/zap/wrk:rw" \
  ghcr.io/zaproxy/zaproxy@sha256:<empreinte> \
  zap-full-scan.py -t http://127.0.0.1:3100 -m 2 -T 12 -J report.json
```

> **Piège.** Le premier essai n'a rien scanné : le site n'avait pas démarré. Vérifiez que le rapport
> cite bien vos pages avant de croire à l'absence de défaut.

Résultat : 23 adresses, 140 règles passées, 0 échec, 2 avertissements.

| Constat | Décision |
|---|---|
| `worker-src` non défini (10055) | **Corrigé**, test d'abord : `worker-src 'none'` |
| `Cross-Origin-Embedder-Policy` absent (90004) | Accepté : il ne protège que les pages qui veulent l'isolation d'origine (`SharedArrayBuffer`), inutile ici |

## Étape 7 — Intégration continue

La tâche `frontend-e2e` rejoue toute la suite à chaque push, avec des secrets jetables. Après le
premier passage vert, ajoutez-la aux vérifications obligatoires de `main`, comme en phase 2.

## Vérification

```bash
docker compose --env-file .env.compose up --detach --wait   # depuis backend/
pnpm run lint && pnpm run typecheck && pnpm run test:coverage
pnpm run e2e
```

Arrêtez `next dev` avant `pnpm run e2e` : les deux partagent le dossier `.next`.
