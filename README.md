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
| `loginLimiter` / `generalLimiter` | `src/middlewares/rateLimit.js` | Limite les tentatives sur `POST /auth/login` (10 req / 15 min / IP) et applique un plafond global souple (`generalLimiter`, 200 req / 15 min / IP). |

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
- **Webhook de paiement (`/paiements/webhook`)** : exclu de la vérification CSRF par défaut (authentifié par signature HMAC avec `WEBHOOK_SECRET`). Pour ajouter d'autres exclusions, utilisez `createCsrfProtection({ excludedPaths: ['/paiements/webhook', '...'] })`.
- **Sécurité HTTP (`helmet`)** : configuré dans `src/app.js` avec une CSP stricte (`script-src 'self'`, `style-src 'self'`, aucun script/style inline) et suppression de l'en-tête `X-Powered-By`.
