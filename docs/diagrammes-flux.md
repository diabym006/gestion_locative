# Diagrammes de flux — Gestion Locative

Ce document présente les diagrammes de flux (flux de données et de contrôle) de l'application **Gestion Locative**, ainsi que les flux corrigés pour les 3 vulnérabilités traitées.

---

## 1. Flux global des requêtes et frontières de confiance

```mermaid
flowchart LR
    Client["Navigateur utilisateur"]
    Op["Opérateur Mobile Money"]

    subgraph F1["Frontière 1 : Entrée HTTP"]
        H["Helmet (CSP, HSTS, X-Frame-Options)"]
        RL["generalLimiter / loginLimiter / registerLimiter / webhookLimiter"]
        S["Session MySQL (gl_sid, httpOnly, sameSite=lax)"]
        C["CSRF (csrf-csrf + cookie gl_csrf)"]
        WH["Vérification Webhook (HMAC-SHA256 + X-Timestamp <= 5 min)"]
    end

    subgraph F2["Frontière 2 : Métier & Autorisation"]
        Auth["authenticate (recharge User en base)"]
        RBAC["authorize(roles)"]
        Val["validate(Zod)"]
        Pol["accessPolicy (anti-IDOR : propertyScope, leaseScope)"]
    end

    subgraph F3["Frontière 3 : Données & Fichiers"]
        DB[("MySQL via Prisma")]
        FS[("storage/receipts/*.pdf")]
        Audit[("AuditLog")]
    end

    Client --> H --> RL --> S --> C --> Auth --> RBAC --> Val --> Pol --> DB
    Pol --> FS
    Auth --> Audit
    Op --> H --> RL --> WH --> DB
    WH --> FS
    WH --> Audit
```

---

## 2. Flux d'inscription (`POST /auth/register`) — Faille 1 corrigée

```mermaid
flowchart TD
    A["POST /auth/register"] --> B{"registerLimiter\n(<= 10 req / 15 min / IP) ?"}
    B -- "Non" --> B1["HTTP 429 Trop de tentatives\n(Bloqué avant tout traitement)"]
    B -- "Oui" --> C{"Validation Zod\n(nom, email, password >= 12) ?"}
    C -- "Invalide" --> C1["HTTP 400 Ré-affichage formulaire"]
    C -- "Valide" --> D{"userModel.findByEmail(email)\nexiste déjà ?"}
    D -- "Oui" --> D1["HTTP 409 Erreur\n(Aucun calcul PBKDF2 exécuté)"]
    D -- "Non" --> E["PBKDF2-SHA256 (600 000 itérations)"]
    E --> F["userModel.create (role = LOCATAIRE forcé)"]
    F --> G["HTTP 302 -> /auth/login?registered=1"]
```

---

## 3. Flux de paiement et webhook (`POST /paiements` & `POST /paiements/webhook`) — Faille 2 corrigée

```mermaid
sequenceDiagram
    actor L as Locataire
    participant App as Express (paymentController)
    participant DB as Prisma / MySQL
    participant MM as Simulateur Mobile Money

    L->>App: POST /paiements (leaseId, _csrf)
    App->>App: authenticate + authorize('LOCATAIRE') + CSRF
    App->>DB: Transaction FOR UPDATE sur Lease(id, tenantId, ACTIF)
    DB-->>App: Vérifie Payment(leaseId, periode) IN ('EN_ATTENTE', 'PAYE')
    alt Paiement déjà EN_ATTENTE ou PAYE
        App-->>L: HTTP 409 Conflict (Double paiement bloqué)
    else Aucun paiement actif/payé pour la période
        App->>DB: Crée Payment(statut='EN_ATTENTE', montant=lease.loyer)
        App->>MM: initiate(payment)
        App-->>L: HTTP 302 -> /paiements?ok=paiement_initie
        MM->>App: POST /paiements/webhook (X-Timestamp, X-Signature, JSON brut)
        App->>App: Vérifie HMAC-SHA256 + timestamp <= 5 min + montant exact
        App->>DB: Met à jour Payment -> PAYE + génère Receipt PDF
        App-->>MM: HTTP 200 { ok: true }
    end
```

---

## 4. Flux de modification d'un contrat (`PUT /contrats/:id`) — Faille 3 corrigée

```mermaid
flowchart TD
    A["POST /contrats/:id (_method=PUT, _csrf)"] --> B["authenticate + authorize('GESTIONNAIRE') + CSRF"]
    B --> C{"loadEditableLease\n(leaseEditScope : bien géré par req.user)"}
    C -- "Non trouvé / hors périmètre" --> C1["HTTP 404 Contrat introuvable"]
    C -- "Trouvé" --> D{"validate(leaseUpdateSchema)\n(dates, loyer, caution)"}
    D -- "Invalide" --> D1["HTTP 400 Ré-affichage formulaire"]
    D -- "Valide" --> E{"req.lease.statut === 'ACTIF' ?"}
    E -- "Non (TERMINE)" --> E1["HTTP 409 Conflict\nUn contrat terminé ne peut pas être modifié"]
    E -- "Oui" --> F["leaseModel.update + audit.log('CONTRAT_MODIFIE')"]
    F --> G["HTTP 302 -> /contrats/:id?ok=contrat_modifie"]
```
