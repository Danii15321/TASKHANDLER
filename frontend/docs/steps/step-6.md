# Phase 6 du frontend — Tâches

## Objectif

Lister, créer, consulter, modifier et supprimer ses tâches, sans qu'un texte saisi puisse jamais
s'exécuter comme du code, et sans qu'un écran en dise plus que l'API sur les tâches des autres.

**Résultat attendu :** une tâche intitulée `<img src=x onerror=alert(1)>` s'affiche telle quelle,
sans exécution.

## Étape 1 — Schémas des tâches

`src/api/schemas.ts` gagne `TaskCreate`, `TaskDayCreate`, `TaskUpdate`, `TaskRead`,
`TaskDayRead`, `TaskSummary` et `TaskPage`, avec les limites de l'API : titre de 200 caractères,
description de 5 000, de 1 à 31 jours, heure de début de 0 à 23, durée de 1 à 24 heures, jours du
2000-01-01 au 2100-12-31, pages de 20 tâches.

- **Listes fermées** : priorité et statut sont des `z.enum`. Une valeur inconnue renvoyée par
  l'API fait rejeter la réponse au lieu d'être affichée telle quelle.
- **Curseur vérifié** : `next_cursor` doit être du base64 URL-safe de 200 caractères au plus. Il
  n'est que renvoyé à l'API, encodé par `URLSearchParams` : il ne peut pas ajouter de paramètre.
- `TaskUpdate` reprend le `null` du contrat (forme Pydantic d'un champ facultatif), mais l'API le
  refuse : le frontend ne l'envoie jamais.

Le comparateur de `contract.test.ts` suit désormais les références `$ref` du contrat (objets
imbriqués) et compare les listes fermées (`enum`). Deux tests témoins prouvent qu'il détecte un
champ manquant dans un objet imbriqué et une valeur admise en trop.

## Étape 2 — La logique, séparée des écrans

`src/tasks/task-actions.ts` reçoit le gestionnaire de session (`Pick<SessionManager, "request">`)
et ne manipule jamais de jeton. Ses contrôles reprennent ceux de l'API, qui reste seule à faire foi :

| Champ | Contrôle local | Pourquoi |
|---|---|---|
| Titre | Nettoyé, non vide, 200 points de code, aucun caractère de contrôle | Mêmes règles que `clean_title` |
| Description | Fins de ligne ramenées à `\n`, non vide, 5 000 points de code ; seuls `\n` et tabulation permis | Un `\r\n` compterait deux caractères côté API |
| Jour | Date réelle `AAAA-MM-JJ` (le 30 février est refusé), dans les bornes | Aller-retour par `toISOString` en UTC |
| Créneau | Entiers ; début + durée ≤ 24 | Un créneau ne dépasse pas minuit |
| Jours | 1 à 31, sans doublon | La seconde occurrence est signalée |

- Les longueurs se comptent en **points de code** (`Array.from`), comme `len` en Python.
- La modification n'envoie **que les champs changés** ; sans changement, rien ne part (l'API
  refuserait un corps vide).
- **Identifiant vérifié avant toute requête** : seul un UUID construit un chemin d'API. Un segment
  comme `../users/me` donne « introuvable » sans appel réseau.

| Réponse | Message affiché |
|---|---|
| `404` | « Tâche introuvable. Elle a peut-être été supprimée. » |
| `409` | « Un de ces créneaux chevauche une autre de vos tâches. » |
| `422` | « Certaines informations ont été refusées. » |
| `429` | Délai exact tiré de `Retry-After`, sinon message générique |

> **Sécurité.** Une tâche absente et celle d'un autre utilisateur reçoivent le même `404` de l'API
> (OWASP API1) : l'écran, identique à celui d'un identifiant mal formé, n'en dit pas plus. Le `409`
> ne concerne que les tâches du demandeur et ne cite aucune autre tâche.

## Étape 3 — Afficher du texte, jamais du HTML

Titres et descriptions sont des données saisies par un utilisateur : React les insère comme du
**texte** (`{task.title}`), qu'il échappe. Aucun `dangerouslySetInnerHTML`, aucun rendu Markdown,
aucun lien rendu cliquable. Les retours à la ligne de la description sont conservés par CSS
(`white-space: pre-wrap`), et `overflow-wrap: anywhere` empêche une longue chaîne de déborder.

Le seul lien construit à partir de l'API est `/tasks/{id}`, où `id` est un UUID validé par zod.

## Étape 4 — Les écrans

| Adresse | Contenu |
|---|---|
| `/tasks` | Liste, 20 tâches par page, bouton « Afficher plus de tâches » |
| `/tasks/new` | Création : titre, description, priorité, de 1 à 31 jours |
| `/tasks/[taskId]` | Détail, modification, suppression confirmée |

**Choix validé : l'identifiant dans le chemin (`/tasks/[taskId]`).** Favoris et « Précédent »
fonctionnent ; en contrepartie, le serveur Next.js voit l'UUID au chargement complet d'une page.
Il ne fait que le relayer au composant client : il ne charge ni n'affiche aucune donnée de tâche,
et le titre de l'onglet reste fixe (« Tâche — TaskHandler »).

- Les tâches ne vivent qu'**en mémoire**, dans le composant qui les affiche : `RequireSession` le
  démonte dès que la session disparaît, et elles avec lui.
- Chaque chargement est **annulé au démontage** (`AbortController`) : une réponse tardive, ou celle
  d'une autre tâche, n'est jamais affichée.
- **Formulaires contrôlés** : la saisie survit à un échec (un `409` ne fait rien perdre). Les
  erreurs d'une ligne de jour sont rattachées à sa clé, pas à sa position : retirer une autre
  ligne ne les déplace pas.
- **Aucun `maxLength`** : un texte collé trop long serait tronqué en silence ; la limite est
  annoncée dans l'aide et vérifiée avant l'envoi.
- Les `<select>` (priorité) revalident leur valeur : une option injectée par l'outil de
  développement n'est jamais retenue.
- **Suppression en deux temps** : « Supprimer » affiche une confirmation dont le bouton
  « Annuler » reçoit le focus, pour qu'une validation au clavier ne détruise rien par mégarde.
  Après la suppression, retour à la liste.
- **Focus maîtrisé** : il revient sur « Modifier » après l'enregistrement, sur « Supprimer » après
  une annulation, sur « Ajouter un jour » quand la ligne qui le portait est retirée.

## Étape 5 — Tests

`task-actions.test.ts` passe chaque réponse simulée par le **schéma réel** de la requête : une
donnée de test mal formée fait échouer le test, comme le ferait une réponse invalide de l'API.

`task-screens.test.tsx` (DOM simulé, mode strict) prouve notamment :

- titre et description piégés affichés comme du texte : aucun `img`, `script` ni `b` créé, aucun
  lien hormis le retour à la liste ;
- pagination par curseur sans doublon, liste conservée si la page suivante échoue ;
- même écran, octet pour octet, pour un `404` et pour un identifiant mal formé, qui n'appelle pas
  l'API ;
- création avec le corps exact, 31 jours au plus, conflit `409` annoncé sans perte de saisie ;
- modification limitée au champ changé ; suppression seulement après confirmation.

## Correctifs de sécurité hors phase

De nouveaux avis font échouer `pnpm audit` et pip-audit, donc la CI, sans que le code change. Les
trois paquets concernés sont des outils de développement, absents de la production :

| Paquet | Tiré par | Correctif | Adopté |
|---|---|---|---|
| cross-spawn 7.0.x (GHSA-ghv9-86vm-4v8m, critique, Windows) | ESLint | 7.1.2 | 01/12/2026 |
| minimatch 11.0.9 (GHSA-3924-r96c-gp9w, basse) | ESLint | 11.0.20 | 28/12/2026 |
| filelock 4.2.9 (30 avis, backend) | pre-commit, pip-audit | 4.3.3 | 28/12/2026 |

cross-spawn 7.1.2, trop récent le 01/12, a demandé une exception **ciblée** dans
`minimumReleaseAgeExclude`, après relecture du diff. Elle a été **retirée le 28/12/2026** : la
version a dépassé le délai de 7 jours, et les deux autres correctifs le respectent d'emblée.

## Vérification

```bash
pnpm run lint && pnpm run typecheck && pnpm run format:check && pnpm run test:coverage
pnpm audit
```

Dans Chrome, API réelle, deux comptes jetables vérifiés par Mailpit puis supprimés :

| Vérification | Résultat |
|---|---|
| Tâche au titre et à la description piégés | Texte affiché tel quel ; aucune balise créée, aucun `alert` |
| Même créneau que la tâche d'un autre compte | Accepté : les conflits ne concernent que ses propres tâches |
| Créneau qui chevauche sa propre tâche | Message de conflit ; titre et description conservés |
| Adresse de la tâche de l'autre compte | `404` de l'API → « Tâche introuvable » |
| `/tasks/..%2F..%2Fusers%2Fme` | Même écran ; aucune requête de tâche envoyée |
| 22 tâches | 20, puis 22 après « Afficher plus », sans doublon |
| Modification de la priorité | Enregistrée, annoncée, focus rendu à « Modifier » |
| Suppression | Focus sur « Annuler » ; après confirmation, `204` et retour à la liste |
| Déconnexion puis « Précédent » | Retour à la connexion, aucune tâche affichée |
| Console, stockage | Aucune erreur (CSP comprise) ; `localStorage`, `sessionStorage`, `document.cookie` vides |

## Ce que cette phase ne fait pas

Pas de placement, de déplacement ni de statut par jour : c'est la grille (phase 7).
