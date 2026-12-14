# Module biens et contrats

## Routes

| Méthode | Route | Rôles | Action |
| --- | --- | --- | --- |
| GET | `/biens` | Gestionnaire, propriétaire | Liste (recherche par ville et statut, tri, 10 par page) |
| GET | `/biens/nouveau` | Gestionnaire | Formulaire de création |
| POST | `/biens` | Gestionnaire | Création |
| GET | `/biens/:id` | Gestionnaire, propriétaire | Détail |
| GET | `/biens/:id/modifier` | Gestionnaire | Formulaire de modification |
| PUT | `/biens/:id` | Gestionnaire | Modification |
| GET | `/biens/:id/supprimer` | Gestionnaire | Page de confirmation |
| DELETE | `/biens/:id` | Gestionnaire | Suppression (refusée si le bien a des contrats) |
| GET | `/contrats` | Tous | Liste |
| GET | `/contrats/nouveau` | Gestionnaire | Formulaire de création |
| POST | `/contrats` | Gestionnaire | Création (le bien passe à LOUE) |
| GET | `/contrats/:id` | Tous | Détail |
| GET | `/contrats/:id/modifier` | Gestionnaire | Formulaire de modification |
| PUT | `/contrats/:id` | Gestionnaire | Modification des dates et montants |
| POST | `/contrats/:id/terminer` | Gestionnaire | Fin du contrat (le bien redevient LIBRE) |
| GET | `/contrats/:id/supprimer` | Gestionnaire | Page de confirmation |
| DELETE | `/contrats/:id` | Gestionnaire | Suppression (refusée si le contrat a des paiements) |

## Règles d'accès (`src/services/accessPolicy.js`)

| Ressource | Gestionnaire | Propriétaire | Locataire |
| --- | --- | --- | --- |
| Biens visibles | `managerId` = lui | `ownerId` = lui | aucun |
| Biens modifiables | `managerId` = lui | aucun | aucun |
| Contrats visibles | biens qu'il gère | ses biens | `tenantId` = lui |
| Contrats modifiables | biens qu'il gère | aucun | aucun |

- Le filtre est appliqué **dans la requête Prisma** (`where`), jamais après lecture.
- Ressource d'un autre utilisateur : **404** (on ne révèle pas qu'elle existe).
- Rôle non autorisé sur la route : **403** (middleware `authorize`).

## Sécurité

| Menace | Protection |
| --- | --- |
| IDOR (changer l'id dans l'URL) | Périmètre par rôle dans chaque requête, 404 sinon |
| Mass assignment | Schémas zod en liste blanche ; `managerId` vient de la session ; `ownerId` et `tenantId` revérifiés en base (rôle) ; le statut n'est jamais lu dans le formulaire |
| Injection (SQL, tri) | Requêtes Prisma paramétrées ; champ de tri en liste blanche ; page bornée |
| CSRF | Jeton `_csrf` dans chaque formulaire, vérifié aussi sur PUT et DELETE |
| XSS | Toutes les données affichées avec `<%= %>` (échappement) ; aucun script inline |
| Incohérence des données | Transactions : un bien ne peut avoir qu'un contrat actif ; suppression refusée si l'historique serait perdu |

## Tests

`tests/biens-contrats.test.js` (Supertest, base simulée en mémoire) : IDOR sur les biens et les
contrats, rôles, mass assignment, validation, CSRF, recherche, cycle de vie d'un contrat.
