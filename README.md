# Gestion Locative

Application web Node.js / Express / EJS / Prisma (MySQL) de gestion locative (biens immobiliers, contrats de bail, paiements et quittances PDF).

## Démarrage rapide

```bash
cp .env.example .env
npm install
npx prisma migrate dev --name init
npm run dev
```

## Comment utiliser les middlewares

Les middlewares de sécurité et de validation se trouvent dans `src/middlewares/` :

| Middleware | Fichier | Rôle |
| --- | --- | --- |
| `authenticate` | `src/middlewares/authenticate.js` | Vérifie la session active, recharge l'utilisateur depuis MySQL et définit `req.user = { id, role }`. Redirige vers `/auth/login` sinon. |
| `authorize(...roles)` | `src/middlewares/authorize.js` | Contrôle RBAC : renvoie une page d'erreur `403` si `req.user` est absent ou si son rôle ne figure pas dans `roles`. |
| `csrfProtection` | `src/middlewares/csrf.js` | Vérifie le jeton CSRF (`csrf-csrf` + `cookie-parser`) sur les requêtes mutantes et expose `res.locals.csrfToken` aux vues EJS. Exclut `/paiements/webhook`. |
| `validate(schemaZod, source, options)` | `src/middlewares/validate.js` | Valide `req[source]` (`"body"` par défaut) avec Zod, remplace `req.body` par les données nettoyées ou ré-affiche le formulaire (`400`) avec les erreurs. |
| `loginLimiter` / `generalLimiter` / `webhookLimiter` | `src/middlewares/rateLimit.js` | Limite les tentatives sur `POST /auth/login` (10 req / 15 min / IP), applique un plafond global souple (200 req / 15 min / IP) et limite les webhooks de paiement (100 req / 15 min / IP). |

### Exemple d'utilisation sur une route protégée

```js
const express = require('express');
const { z } = require('zod');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const { csrfProtection } = require('../middlewares/csrf');
const validate = require('../middlewares/validate');
const controller = require('../controllers/bienController');

const router = express.Router();

const schema = z.object({
  adresse: z.string().trim().min(3),
  ville: z.string().trim().min(2),
  type: z.string().trim().min(2),
  loyer: z.coerce.number().positive(),
});

router.post('/', authenticate, authorize('GESTIONNAIRE'), csrfProtection, validate(schema), controller.create);

module.exports = router;
```

### Bonnes pratiques avec les formulaires EJS et les webhooks

- **Formulaires HTML (`POST` / `method-override`)** : incluez systématiquement le jeton CSRF exposé par `res.locals.csrfToken` :
  ```html
  <input type="hidden" name="_csrf" value="<%= csrfToken %>">
  ```
- **Ré-affichage d'un formulaire en erreur** : passez `{ view: 'biens/form', title: '...' }` en 3e argument de `validate(schema, 'body', { view: 'biens/form' })` (ou définissez `res.locals.formView`) pour ré-afficher directement le formulaire avec `errors` et `values`.
- **Webhook de paiement (`/paiements/webhook`)** : traité avant les middlewares de session et CSRF, avec le corps JSON brut; authentifié par HMAC-SHA256 (`X-Signature`) sur `X-Timestamp` et le corps, avec une tolérance d'horodatage de cinq minutes. Le endpoint est limité à 100 requêtes / 15 min / IP. Une notification déjà traitée est idempotente; un montant différent marque le paiement `ECHEC` et est journalisé.
- **Quittances (`/quittances`)** : lors du passage à `PAYE`, une quittance PDF numérotée est enregistrée dans `storage/receipts/` et liée au paiement. Le téléchargement est limité au locataire, au propriétaire ou au gestionnaire concerné.
- **Journaux (`/audit`)** : journalise les connexions, paiements, webhooks, téléchargements et changements de contrat. La consultation est réservée au gestionnaire; les journaux sont en lecture seule.
- **Paiements (`/paiements`)** : chaque rôle voit les paiements des contrats de son propre périmètre; seule la création du paiement est réservée au locataire. Le formulaire `/paiements/nouveau` ne transmet que `leaseId` et protège le POST par CSRF; le montant vient du bail. La page de suivi s’actualise toutes les dix secondes tant qu’un paiement est `EN_ATTENTE`, sans script inline. L’historique propose le téléchargement des quittances disponibles.
- **Sécurité HTTP (`helmet`)** : configuré dans `src/app.js` avec une CSP stricte (`script-src 'self'`, `style-src 'self'`, aucun script/style inline) et suppression de l'en-tête `X-Powered-By`.
