# Phase 8 du frontend — Compte et RGPD

## Objectif

Donner à l'utilisateur la maîtrise de son compte : voir son profil, changer son mot de passe,
récupérer ses données, tout supprimer.

**Résultat attendu :** après suppression du compte, plus aucune donnée ne subsiste dans l'onglet ni
dans les autres onglets ouverts.

| Fichier | Rôle |
|---|---|
| `src/account/profile-actions.ts` | Requêtes, contrôles locaux et traduction des erreurs |
| `src/account/account-screen.tsx` | Page « Mon compte » : profil et export |
| `src/account/password-change-form.tsx` | Changement de mot de passe |
| `src/account/account-deletion-form.tsx` | Suppression, en deux temps |
| `src/account/download.ts` | Enregistrement d'un fichier fabriqué dans le navigateur |
| `src/account/session-end-notice.tsx` | Confirmation affichée sur la page de connexion |
| `src/session/session-manager.ts` | `changePassword` et `deleteAccount` |

## Étape 1 — Schémas

`UserRead`, `AccountExport`, `PasswordChangeRequest` et `AccountDeletionRequest` rejoignent
`src/api/schemas.ts` et le test de contrat. `strictObject` rejette une réponse qui contiendrait une
empreinte de mot de passe ajoutée par erreur (OWASP API3).

## Étape 2 — Deux opérations dans le gestionnaire de session

Changer le mot de passe et supprimer le compte **ferment des sessions**. Ils vivent donc dans le
gestionnaire, seul à connaître le jeton, et non dans les écrans.

### `changePassword`

L'API coupe toutes les sessions, y compris celle qui fait la demande. L'ordre compte :

1. envoyer le changement ; un refus ne modifie rien et laisse la session ouverte ;
2. annuler le renouvellement programmé : l'ancien cookie est mort ;
3. se reconnecter avec le nouveau mot de passe, **sous le verrou des renouvellements** : la réponse
   tardive d'un autre onglet ne peut pas remplacer le nouveau cookie ;
4. si la reconnexion échoue, fermer la session partout avec la raison `password_changed`. Le mot de
   passe **a** changé : afficher un échec pousserait l'utilisateur à réessayer avec l'ancien.

Les autres onglets rejoignent la nouvelle session à leur requête suivante : `401`, puis
renouvellement avec le nouveau cookie. Les autres **appareils** sont déconnectés.

### `deleteAccount`

1. envoyer la suppression ; un refus laisse le compte et la session intacts ;
2. oublier le jeton et annoncer la déconnexion aux autres onglets : `RequireSession` démonte alors
   chaque page privée, et ses données avec elle ;
3. faire effacer le cookie. `HttpOnly` le rend invisible du code, et `DELETE /users/me` ne l'efface
   pas. Un renouvellement, forcément refusé, amène l'API à le faire. En cas de panne, ce cookie
   n'ouvre plus rien : la suppression reste une réussite.

La raison de la fin de session (`endReason`) vit **en mémoire**. Dans l'adresse
(`/login?supprime=1`), elle resterait dans l'historique, et n'importe quel lien pourrait afficher ce
message.

## Étape 3 — Réauthentification

Les deux formulaires exigent le mot de passe actuel : un jeton volé ou un poste laissé ouvert ne
suffit pas (OWASP API2).

- L'API répond `403`, et non `401`, si ce mot de passe est faux : la session, elle, est valide.
- Dire « mot de passe actuel incorrect » ne révèle rien ici : l'utilisateur est déjà connecté.
- Cinq essais par minute ; au-delà, le délai de `Retry-After` est affiché.
- Aucun mot de passe n'entre dans l'état d'un formulaire, et les champs sont vidés à chaque envoi.
- Un champ `username` caché indique au gestionnaire de mots de passe quel compte mettre à jour.

## Étape 4 — L'export

Un simple lien `<a href="…/export?token=…">` serait plus court, mais placerait le jeton dans
l'adresse, donc dans l'historique et les journaux des serveurs. À la place :

1. `GET /users/me/export` avec l'en-tête `Authorization`, réponse validée ;
2. un `Blob` et une adresse `blob:`, lisible par cette seule origine ;
3. un clic sur un lien `download`, puis `revokeObjectURL`.

Le nom du fichier est fixé par le code. L'export contient toutes les descriptions : il a ses propres
limites (50 millions de caractères, 60 secondes), passées à cette requête seulement. Les limites par
défaut du client ne changent pas.

L'export et la suppression restent proposés si le profil ne se charge pas : ce sont des droits (RGPD,
articles 15, 17 et 20).

## Étape 5 — La suppression

- Un premier bouton **ouvre** la confirmation. Le focus va sur « Annuler » : une validation
  machinale au clavier ne détruit rien.
- Mot de passe **et** case à cocher : un mot de passe rempli par le navigateur ne vaut pas accord.
- Le texte dit ce qui disparaît et rappelle de télécharger ses données avant.

## Étape 6 — Tests

| Risque | Fichier |
|---|---|
| Session restante dans un onglet, cookie non effacé, minuteur oublié | `session-manager.test.ts` |
| Mot de passe faux : rien n'est modifié | `session-manager.test.ts` |
| Reconnexion impossible après le changement | `session-manager.test.ts` |
| Suppression sans case cochée, double clic sur l'export | `account-settings.test.tsx` |
| Jeton dans l'adresse du téléchargement, `blob:` non libéré | `account-settings.test.tsx` |
| Adresse e-mail piégée affichée comme du HTML | `account-settings.test.tsx` |
| Deux onglets réels, retour arrière, cookie réel | `e2e/account.spec.ts` (phase 9) |

`user-event` garde sa propre copie de la valeur d'un champ quand React remet un formulaire à zéro :
appeler `user.clear()` avant de saisir de nouveau. Un vrai navigateur n'a pas ce défaut.

## Bonnes pratiques et normes

- **OWASP ASVS 5.0** : 14.2.1 (rien de sensible dans l'adresse), 14.3.1 (données effacées en fin de
  session), 14.3.3 (rien dans le stockage).
- **OWASP API Security 2023** : API2 (réauthentification), API3 (schémas stricts), API4 (limites).
- **RGPD** : accès (15), effacement (17), portabilité dans un format structuré (20).
- **WCAG 2.2** : 3.3.4 (prévention des erreurs), 3.3.8 (collage et gestionnaires de mots de passe
  autorisés), 4.1.3 (messages annoncés).

## Vérification

```bash
pnpm run lint && pnpm run typecheck && pnpm run test:coverage
```

À la main, avec un compte jetable : ouvrir deux onglets, supprimer le compte dans l'un, constater que
l'autre revient à la connexion, puis que « précédent » n'affiche rien.
