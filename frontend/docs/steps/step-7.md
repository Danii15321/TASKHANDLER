# Phase 7 du frontend — Grille hebdomadaire

## Objectif

Afficher la semaine telle que le projet la vise, une ligne par jour et une colonne par heure, et y
placer, déplacer, retirer ses tâches sans souris.

**Résultat attendu :** une semaine complète se planifie au clavier, et un conflit de créneau est
signalé sans corrompre l'affichage.

| Fichier de `src/planning/` | Rôle |
|---|---|
| `planning-week.ts` | Dates : lundi de la semaine, bornes, navigation |
| `planning-layout.ts` | Lignes et cases, déplacement au clavier (fonctions pures) |
| `planning-actions.ts` | Requêtes à l'API et traduction de leurs erreurs |
| `planning-screen.tsx` | État de l'écran, chargement, focus |
| `planning-grid.tsx`, `planning-filters.tsx` | Tableau ; filtres, qui servent aussi de légende |
| `place-panel.tsx`, `entry-panel.tsx` | Panneau d'une heure libre ; panneau d'une tâche |
| `planning-panel.tsx`, `slot-form.tsx`, `use-day-action.ts` | Briques communes aux deux panneaux |

Les champs jour, début et durée sortent du formulaire de création vers `src/tasks/slot-fields.tsx`.

## Étape 1 — Schémas

`PlanningEntry`, `PlanningResponse`, `TaskDaySlot` et `TaskDayStatusUpdate` rejoignent
`src/api/schemas.ts` et le test de contrat.

- **La description ne peut pas fuir dans la grille** : `strictObject` rejette une réponse qui en
  contiendrait une, au lieu de l'ignorer.
- Un créneau qui dépasse minuit, ou plus de 1 000 cases, font rejeter la réponse (OWASP API10).
- `loadPlanning` vérifie aussi que l'API répond **pour la période demandée** : sinon, des tâches
  s'afficheraient sous de mauvaises dates.

## Étape 2 — Les dates

Un jour est une chaîne `AAAA-MM-JJ`, calculée **en UTC** : une journée de 23 heures (passage à
l'heure d'été) ne décale rien. Seul « aujourd'hui » vient du fuseau local.

L'écran affiche une semaine, du lundi au dimanche. Une demande ne dépasse jamais 31 jours :
`loadPlanning` refuse sans requête une période plus longue, à l'envers ou hors des jours admis. La
première et la dernière semaine (2000 et 2100) sont rognées, et la navigation s'y arrête.

## Étape 3 — Disposer les cases

Deux tâches actives ne se chevauchent jamais, PostgreSQL l'interdit. Mais une tâche **annulée**
libère son créneau : une autre peut le reprendre. `buildRows` place les tâches actives sur la ligne
principale du jour, et ajoute une ligne pour les annulées recouvertes : rien n'est caché.

La largeur d'une tâche est un `colSpan`, jamais un attribut `style`, que la CSP refuse. Statut et
priorité ont un symbole et un nom accessible, pas seulement une couleur (WCAG 1.4.1).

## Étape 4 — Le clavier

Motif « grid » de l'ARIA Authoring Practices Guide : la grille n'est qu'**un** arrêt de tabulation,
au lieu de 168.

| Touche | Effet |
|---|---|
| Flèches | Case voisine ; une tâche longue se traverse en un appui |
| Origine, Fin | Bouts de la ligne ; avec Ctrl, bouts de la grille |
| Page précédente, Page suivante | Semaine voisine, même jour et même heure |
| Entrée | Ouvre la case |
| Échap | Ferme le panneau et rend le focus à la case |

- Alt+flèche reste au navigateur.
- Après une action, le focus arrive sur la case du résultat, même dans une autre semaine.
- Si une relecture fait disparaître la case active, le focus passe à la case du curseur.
- Pendant un envoi, les boutons portent `aria-disabled` : un bouton `disabled` perdrait le focus. Un
  verrou dans `useDayAction` empêche le double envoi.
- La règle ESLint qui refuse `role="grid"` sur un `<table>` est levée sur cette ligne, avec sa
  justification.

## Étape 5 — Modifier sans jamais mentir à l'écran

**Aucune mise à jour optimiste.** La grille est toujours une réponse de l'API, relue après chaque
écriture, et après la plupart des échecs : une requête sans réponse a pu aboutir.

| Situation | Comportement |
|---|---|
| `409` au placement ou au déplacement | « Rien n'a été modifié » ; saisie conservée, grille relue |
| `409` à la réactivation d'un jour annulé | Le créneau a été repris : message propre à ce cas |
| `409` au retrait | Dernier jour de la tâche ; le bouton n'est d'ailleurs pas proposé |
| `429`, session expirée | Aucune requête supplémentaire |
| Chargement en échec | L'ancienne grille reste, **sous ses propres dates**, avec « Réessayer » |
| Réponse lente, dépassée | Annulée et ignorée |

Le conflit précise que la tâche gênante est « peut-être masquée par un filtre » : sans cela, le
créneau semblerait libre.

> **Piège.** `PUT /tasks/{id}/days/{day}` **remplace** le créneau existant de ce jour. Placer une
> tâche déjà planifiée ce jour-là la déplacerait sans prévenir : la tâche est relue avant l'écriture,
> et ce cas est refusé. Une fenêtre infime subsiste entre la lecture et l'écriture ; elle ne
> concerne que deux actions simultanées du même utilisateur.

> **Compromis.** L'API n'a pas de déplacement atomique vers un autre jour. Le nouveau jour est créé
> **avant** le retrait de l'ancien : un échec au milieu laisse la tâche aux deux jours, ce qui est
> annoncé et réparable, mais ne la perd jamais. Le nouveau jour repart « à faire », comme le
> prévient le formulaire.

## Étape 6 — Sécurité

- La description se charge au clic, et s'affiche en texte brut comme en phase 6.
- Seuls un UUID et un jour vérifiés construisent un chemin ; les filtres sont des listes fermées.
- La semaine consultée ne figure pas dans l'adresse : ni l'historique ni le serveur Next.js ne la
  voient. En contrepartie, recharger la page revient à la semaine courante.
- Les tâches vivent en mémoire et disparaissent avec la session.

## Étape 7 — Tests

`planning-logic.test.ts` couvre dates, disposition, clavier et requêtes exactes.
`planning-screen.test.tsx` utilise une fausse API **qui garde un état et refuse les
chevauchements**, comme la contrainte en base : période de 31 jours acceptée et de 32 refusée,
placement au clavier, conflit sans changement d'aucune case, déplacement interrompu puis terminé,
réponse dépassée ignorée, double envoi.

## Vérification

```bash
pnpm run lint && pnpm run typecheck && pnpm run format:check && pnpm run test:coverage
pnpm audit
```

Dans Chrome, en mode développement, API et PostgreSQL réels, compte jetable supprimé ensuite :

| Vérification | Résultat |
|---|---|
| Tab, flèches, Entrée | Un arrêt de tabulation ; focus sur le titre du panneau |
| Placement sur un créneau occupé | `409` ; message affiché, grille et saisie intactes |
| Second essai à une heure libre | `200` ; annonce, focus sur la nouvelle case |
| Annulation, puis créneau repris | Deux lignes pour le jour, la tâche annulée barrée |
| Réactivation du jour annulé | `409` ; message propre, statut inchangé |
| Déplacement, retrait, Page suivante | Annoncés ; focus conservé dans la grille |
| Titre et description piégés | Texte brut, aucune balise créée |
| Largeur de 600 px | Le tableau défile seul ; colonne des jours fixe, focus jamais masqué |
| Déconnexion puis retour | Page de connexion, aucune tâche |
| Stockage, erreurs JavaScript | Stockage et cookies lisibles vides ; aucune erreur |

## Ce que cette phase ne fait pas

Pas de glisser-déposer : il exigerait une alternative au clavier (WCAG 2.5.7), déjà fournie par le
formulaire. L'essai avec un vrai lecteur d'écran et l'audit d'accessibilité relèvent de la phase 9.
