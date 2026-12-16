# Sécurité logicielle — Modèle de menaces, vulnérabilités et corrections

Ce document répond à la grille d'évaluation du projet **Gestion Locative** :
1. **Modèle de menaces** (frontières de confiance claires, priorités justifiées)
2. **Vulnérabilités** (3 failles reproduites, preuve et vecteur CVSS v3.1)
3. **Corrections et tests** (cause racine traitée, tests rouges avant et verts après)

---

## 1. Modèle de menaces

### 1.1 Actifs critiques à protéger

| Actif | Sensibilité | Impact en cas de compromission |
| --- | --- | --- |
| Identifiants et sessions (`User`, `gl_sid`) | Critique | Usurpation d'identité (gestionnaire, propriétaire, locataire) |
| Secrets applicatifs (`SESSION_SECRET`, `WEBHOOK_SECRET`, `DATABASE_URL`) | Critique | Forge de sessions/cookies ou de webhooks de paiement |
| Transactions et statuts de paiement (`Payment`) | Élevée | Fraude financière, double facturation, quittances illégitimes |
| Contrats de bail et biens (`Lease`, `Property`) | Élevée | Altération des loyers/cautions, perte d'intégrité historique |
| Quittances PDF (`Receipt`, `storage/receipts/`) | Moyenne | Fuite de données personnelles (nom, adresse, loyer) |
| Journaux d'audit (`AuditLog`) | Moyenne | Perte de traçabilité lors d'un incident |

### 1.2 Acteurs et niveaux de confiance

- **Visiteur anonyme** (non authentifié) : accès aux pages publiques (`/`, `/auth/login`, `/auth/register`).
- **Locataire (`LOCATAIRE`)** : accès restreint à ses contrats, ses paiements et ses quittances.
- **Propriétaire (`PROPRIETAIRE`)** : accès en lecture seule à ses biens, contrats associés, paiements et quittances.
- **Gestionnaire (`GESTIONNAIRE`)** : création/modification/suppression des biens et contrats qu'il gère, lecture des journaux d'audit.
- **Service externe Mobile Money** : appelle `POST /paiements/webhook` sans session utilisateur, authentifié par HMAC-SHA256 (`X-Signature` + `X-Timestamp`).

### 1.3 Frontières de confiance (Trust Boundaries)

```mermaid
flowchart TD
    U["Navigateur utilisateur (Anonyme / Locataire / Propriétaire / Gestionnaire)"]
    MM["Opérateur Mobile Money (Webhook externe)"]

    subgraph TB1["Frontière 1 : Réseau public -> Serveur Express"]
        MW["Helmet CSP + Rate Limiting + Session + CSRF"]
        WH["POST /paiements/webhook (HMAC-SHA256 + Timestamp)"]
    end

    subgraph TB2["Frontière 2 : Authentification -> Contrôle d'accès (RBAC + Anti-IDOR)"]
        AUTH["authenticate + authorize(roles)"]
        POLICY["accessPolicy (propertyScope, leaseScope)"]
    end

    subgraph TB3["Frontière 3 : Application -> Persistance & Système de fichiers"]
        DB["MySQL via Prisma (requêtes paramétrées & transactions)"]
        FS["Disque local (storage/receipts/*.pdf)"]
    end

    U -->|"HTTPS / Cookies / Formulaires (_csrf)"| MW
    MM -->|"JSON brut + X-Timestamp + X-Signature"| WH
    MW --> AUTH
    AUTH --> POLICY
    POLICY --> DB
    WH --> DB
    POLICY --> FS
```

### 1.4 Analyse STRIDE et priorités justifiées

| Priorité | Catégorie STRIDE | Menace identifiée | Justification du niveau de priorité |
| --- | --- | --- | --- |
| **P0 — Critique** | **S**poofing / **T**ampering | Forge de webhook de paiement ou usurpation de session | Impact financier direct (validation frauduleuse de loyers) ou prise de contrôle complète de comptes |
| **P0 — Critique** | **E**levation of Privilege | IDOR sur biens, contrats, paiements ou quittances | Accès ou modification des données financières d'autres utilisateurs |
| **P1 — Élevée** | **T**ampering / Repudiation | Double paiement d'une période ou altération d'un contrat `TERMINE` | Corrompt l'intégrité comptable et l'historique des baux |
| **P1 — Élevée** | **D**enial of Service / **I**nformation Disclosure | Inscription sans rate-limit strict (PBKDF2 600k itérations) + énumération d'emails (`409` vs `302`) | Épuisement CPU facile sans authentification et fuite de la liste des comptes |
| **P2 — Moyenne** | **I**nformation Disclosure | Cache navigateur sur pages authentifiées / fuite de métadonnées | Exposition locale sur poste partagé après déconnexion |

---

## 2. Vulnérabilités reproduites (3 failles)

Toutes les preuves sont automatisées dans [`tests/security.vulnerabilities.test.js`](file:///c:/Users/diaby/Desktop/gestion-locative/tests/security.vulnerabilities.test.js).

### Faille 1 — Absence de rate-limiting sur `POST /auth/register` et coût CPU PBKDF2 avant vérification

- **Localisation** : [`src/routes/auth.js`](file:///c:/Users/diaby/Desktop/gestion-locative/src/routes/auth.js#L8), [`src/controllers/authController.js`](file:///c:/Users/diaby/Desktop/gestion-locative/src/controllers/authController.js#L102-L113)
- **Cause racine** :
  1. `POST /auth/register` n'utilise pas de limiteur strict (contrairement à `POST /auth/login` qui utilise `loginLimiter`), ne laissant que `generalLimiter` (200 req / 15 min).
  2. `register()` exécute `passwordHasher.hash(password)` (600 000 itérations PBKDF2-SHA256) *avant* même de vérifier si l'adresse email existe déjà en base.
- **Preuve de reproduction (test rouge avant correction)** :
  - Envoi de 11 requêtes `POST /auth/register` consécutives depuis la même IP : toutes passent (`302`) au lieu d'être bloquées (`429`).
  - Sortie Jest avant correction : `Expected: 429, Received: 302`.
- **Vecteur et Score CVSS v3.1** :
  - Vecteur : `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H`
  - Score : **7.5 (Élevée)** — Exploitable à distance sans authentification (`AV:N/PR:N`), provoquant une saturation CPU (PBKDF2 600k itérations) et un déni de service applicatif (`A:H`).

---

### Faille 2 — Double paiement possible pour une même période de loyer

- **Localisation** : [`src/models/payment.js`](file:///c:/Users/diaby/Desktop/gestion-locative/src/models/payment.js#L42-L47)
- **Cause racine** :
  - `createForTenant(tenantId, leaseId, now)` vérifie uniquement s'il existe un paiement avec `statut: 'EN_ATTENTE'` pour `(leaseId, periode)`, mais ignore les paiements déjà à l'état `PAYE`.
  - Un locataire (ou un double envoi réseau) peut donc initier et payer plusieurs fois le même mois pour le même bail.
- **Preuve de reproduction (test rouge avant correction)** :
  - Le locataire initie un paiement (`POST /paiements`), le webhook confirme `PAYE`, puis le locataire soumet à nouveau `POST /paiements` pour le même `leaseId` et la même période : la requête est acceptée (`302`) au lieu d'être refusée (`409`).
  - Sortie Jest avant correction : `Expected: 409, Received: 302`.
- **Vecteur et Score CVSS v3.1** :
  - Vecteur : `CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:H/A:N`
  - Score : **6.5 (Moyenne)** — Nécessite un compte locataire (`PR:L`), porte atteinte à l'intégrité financière et comptable (`I:H`) en créant des paiements et quittances en double.

---

### Faille 3 — Modification d'un contrat déjà terminé (`TERMINE`)

- **Localisation** : [`src/controllers/leaseController.js`](file:///c:/Users/diaby/Desktop/gestion-locative/src/controllers/leaseController.js#L23-L29), [`src/controllers/leaseController.js`](file:///c:/Users/diaby/Desktop/gestion-locative/src/controllers/leaseController.js#L107-L111)
- **Cause racine** :
  - `PUT /contrats/:id` s'appuie sur `loadEditableLease`, qui vérifie uniquement l'appartenance du bien au gestionnaire (`leaseEditScope`), sans vérifier que `lease.statut === 'ACTIF'`.
  - Il est donc possible de modifier le loyer, la caution et les dates d'un contrat déjà clôturé (`TERMINE`), altérant l'historique contractuel et financier.
- **Preuve de reproduction (test rouge avant correction)** :
  - Un gestionnaire termine le contrat 1 (`POST /contrats/1/terminer` -> `statut: 'TERMINE'`), puis envoie `POST /contrats/1` avec `_method=PUT` et `loyer=999999`. La modification est acceptée (`302`) et le loyer est modifié en base.
  - Sortie Jest avant correction : `Expected: 409, Received: 302`.
- **Vecteur et Score CVSS v3.1** :
  - Vecteur : `CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:H/A:N`
  - Score : **6.5 (Moyenne)** — Nécessite un compte gestionnaire (`PR:L`), permet l'altération a posteriori d'enregistrements contractuels clôturés (`I:H`).

---

## 3. Corrections appliquées et vérification

### Correctifs apportés

1. **Faille 1** :
   - Ajout d'un limiteur `registerLimiter` (10 requêtes / 15 min / IP) dans [`src/middlewares/rateLimit.js`](file:///c:/Users/diaby/Desktop/gestion-locative/src/middlewares/rateLimit.js) appliqué à `POST /auth/register` dans [`src/routes/auth.js`](file:///c:/Users/diaby/Desktop/gestion-locative/src/routes/auth.js).
   - Dans [`src/controllers/authController.js`](file:///c:/Users/diaby/Desktop/gestion-locative/src/controllers/authController.js), vérification de l'existence de l'email (`userModel.findByEmail`) *avant* d'exécuter `passwordHasher.hash(password)` (économie CPU).
2. **Faille 2** :
   - Dans [`src/models/payment.js`](file:///c:/Users/diaby/Desktop/gestion-locative/src/models/payment.js), `createForTenant` bloque la création si un paiement `EN_ATTENTE` **ou** `PAYE` existe déjà pour `(leaseId, periode)` (`statut: { in: ['EN_ATTENTE', 'PAYE'] }`).
3. **Faille 3** :
   - Dans [`src/controllers/leaseController.js`](file:///c:/Users/diaby/Desktop/gestion-locative/src/controllers/leaseController.js), `edit` et `update` refusent toute modification lorsque `req.lease.statut !== 'ACTIF'` avec un statut HTTP `409 Conflict`.

### Vérification (`npm test`)

- **Avant correction** (`npx jest tests/security.vulnerabilities.test.js`) : **3 tests échoués / 3** (tests rouges).
- **Après correction** (`npm test`) : **8 suites passées / 8, 69 tests passés / 69** (tests verts, incluant `tests/security.vulnerabilities.test.js` et toutes les suites existantes).
