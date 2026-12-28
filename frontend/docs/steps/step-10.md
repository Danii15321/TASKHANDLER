# Phase 10 du frontend — Refonte de l'interface

## Objectif

Faire de la semaine l'écran principal, telle que le projet l'a décrite dès le départ : un grand
tableau visuel, les jours en lignes, les heures en colonnes, une case par heure, le titre seul
visible et la description au clic.

**Résultat attendu :** les 24 heures et les sept jours tiennent à l'écran, et une tâche se crée en
glissant sur ses heures. Aucune dépendance, police ni ressource externe n'est ajoutée.

| Fichier | Rôle |
|---|---|
| `src/app/globals.css` | Thème « Lumière du jour » : couleurs, tableau, volet, petits écrans |
| `src/components/menu.tsx` | Bouton qui ouvre un contenu : compte, statuts, « Aller à » |
| `src/components/home-actions.tsx` | Boutons de l'accueil, selon la session |
| `src/planning/planning-grid.tsx` | Tableau, sélection à la souris, trait de l'heure |
| `src/planning/planning-screen.tsx` | Barre de commandes, horloge, défilement, volet |
| `src/planning/place-panel.tsx` | Volet d'un créneau libre : nouvelle tâche ou tâche existante |

## Étape 1 — Le thème

Les couleurs sont des variables CSS. La priorité donne la couleur du bloc ; une tâche terminée ou
annulée perd la sienne, pour que le reste à faire ressorte.

- **La couleur ne porte jamais seule l'information** (WCAG 1.4.1) : `!` pour une priorité haute, un
  symbole et un titre barré pour le statut, le tout écrit dans le nom accessible.
- Contrastes calculés : 4,5:1 au moins pour tout texte, 3:1 pour les bords des champs.
- Chaque heure de l'en-tête porte **sa** part du dégradé du ciel. Un seul dégradé pour toute la barre
  se décalerait dès que les colonnes changent de largeur, et le contraste ne serait plus garanti.
- `font-family` ne cite que des polices du système : la CSP refuserait toute police distante.

## Étape 2 — Tout faire tenir à l'écran

- La hauteur d'une ligne se calcule sur celle de la fenêtre (`100dvh`), entre deux bornes.
- La police vient du système, et sa largeur varie : sous 85 rem, la barre peut passer sur deux lignes.
  La place de la seconde est toujours réservée.
- Les heures de 0 h à 6 h sont resserrées à 24 pixels, la plus petite cible admise (WCAG 2.5.8).
  Dès qu'une tâche commence la nuit, toutes les colonnes reprennent la même largeur.
- Une fenêtre plus étroite fait défiler le tableau dans son cadre, jamais la page (WCAG 1.4.10).
  Un téléphone s'ouvre sur 7 h, et non sur la nuit.

> **Piège.** Une largeur ou une position calculée tente d'écrire `style={{ … }}`. La CSP le refuse.
> Les largeurs viennent de `colSpan` et de classes. Le trait de l'heure est une ligne SVG : `x1` est
> un attribut de dessin, pas un style.

## Étape 3 — Créer depuis la grille

Un clic ouvre une heure ; glisser en ouvre plusieurs, et la durée est déjà remplie.

1. `pointerdown` retient l'heure de départ et écoute la fenêtre jusqu'au relâchement.
2. `pointerenter` étend la sélection si `isFreeRange` l'accepte : même jour, aucune tâche enjambée.
3. `pointerup` dans la grille ouvre le volet ; ailleurs, il abandonne (WCAG 2.5.2).

- **Une référence, pas seulement un état** : au relâchement, React peut ne pas avoir encore rendu le
  dernier mouvement. La référence contient toujours la bonne heure.
- Au doigt, glisser fait défiler : la sélection est réservée à la souris.
- **Le glissement n'est qu'un raccourci** (WCAG 2.5.7) : Entrée sur une case, puis le champ « Durée ».

`createTaskInSlot` passe par `validateTaskDraft`, comme le formulaire complet : une seconde porte
d'entrée ne doit pas avoir ses propres règles. La sélection n'est qu'une proposition ; un
chevauchement reste refusé par l'API (`409`), et la grille est alors relue.

## Étape 4 — Le volet

À partir de 64 rem, il s'ouvre à droite et la semaine reste visible. En dessous, il suit le tableau
au lieu de le recouvrir : l'élément qui a le focus n'est jamais caché (WCAG 2.4.11).

La description reste absente de la grille : elle est chargée à l'ouverture d'une tâche.

## Étape 5 — L'en-tête et l'arrivée

- La connexion mène à `/planning`. La destination reste **fixe dans le code** : jamais lue dans
  l'adresse, donc sans redirection ouverte.
- Les déconnexions rejoignent un menu « Compte ». Son contenu garde des rôles ordinaires : le rôle
  ARIA `menu` imposerait un clavier d'application à de simples liens.
- Le message d'une déconnexion non confirmée reste dans l'en-tête, hors du menu : celui-ci disparaît
  avec la session, et l'avertissement serait perdu.
- Un filtre actif se voit menu fermé : « Statuts (1) ».

## Étape 6 — Vérifier

```bash
pnpm run typecheck && pnpm run lint && pnpm run format:check
pnpm run test:coverage
pnpm run e2e        # arrêter `next dev` avant : ils partagent `.next`
pnpm audit
```

| Test | Ce qu'il prouve |
|---|---|
| `planning-screen.test.tsx` | Création, conflit, sélection bornée ou abandonnée, heure courante, minuit |
| `planning-logic.test.ts` | Plages libres, prochaine heure libre, période écrite sans répétition |
| `session-screens.test.tsx` | Menu du compte au clavier, liens selon la session |
| `e2e/planning.spec.ts` | Glisser trois heures crée trois cases ; la semaine tient à 1280 × 800 |
| `e2e/accessibility.spec.ts` | axe-core et 320 pixels, menus et volet ouverts compris |

Le test à 320 pixels a trouvé un vrai défaut : le menu « Aller à » dépassait de l'écran.

## Bonnes pratiques et sécurité

- [ ] Aucun attribut `style`, aucune ressource externe ; la CSP est inchangée
- [ ] Titres et descriptions toujours insérés comme du texte (OWASP ASVS 3.2.2)
- [ ] Description absente de la grille, chargée au clic
- [ ] Mêmes contrôles de saisie dans le volet et dans le formulaire complet
- [ ] Tout ce qui se fait à la souris se fait au clavier

## Erreurs fréquentes

- Recouvrir la grille avec le volet : le focus peut se retrouver caché dessous.
- Couper un titre au milieu d'une ligne : `line-clamp` coupe entre deux lignes.
- Mesurer une case avant la réponse de l'API : la semaine précédente est encore affichée.
