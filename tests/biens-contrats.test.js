const request = require('supertest');
const PasswordHasher = require('../src/services/PasswordHasher');

// Base simulée en mémoire : on teste les vrais modèles, contrôleurs et règles d'accès sans MySQL.
jest.mock('../src/models/prisma', () => require('./helpers/fakePrisma').prisma);

const mockHashes = {};
jest.mock('../src/models/user', () => {
  const fake = require('./helpers/fakePrisma');
  const byEmail = (email) => fake.db.user.find((u) => u.email === String(email).trim().toLowerCase());
  return {
    findByEmail: jest.fn(async (email) => {
      const u = byEmail(email);
      return u ? { ...u, passwordHash: mockHashes.valid, failedLogins: 0, lockedUntil: null } : null;
    }),
    findById: jest.fn(async (id) => {
      const u = fake.db.user.find((x) => x.id === id);
      return u ? { id: u.id, role: u.role } : null;
    }),
    create: jest.fn(),
    recordFailedLogin: jest.fn(async () => null),
    resetFailedLogins: jest.fn(async () => null),
    updatePasswordHash: jest.fn(async () => null),
  };
});

const fake = require('./helpers/fakePrisma');
const app = require('../src/app');
const env = require('../src/config/env');

const PASSWORD = 'MotDePasseDeTest2026!';

function csrfFrom(html) {
  const match = html.match(/name="_csrf"\s+value="([^"]+)"/);
  return match ? match[1] : null;
}

/** Connecte un utilisateur et renvoie un agent supertest qui garde la session. */
async function loginAs(email) {
  const agent = request.agent(app);
  const page = await agent.get('/auth/login');
  const res = await agent
    .post('/auth/login')
    .type('form')
    .send({ _csrf: csrfFrom(page.text), email, password: PASSWORD });
  expect(res.status).toBe(302);
  return agent;
}

/** Jeton CSRF de la session connectée (présent dans le formulaire de déconnexion du menu). */
async function csrfOf(agent) {
  const page = await agent.get('/dashboard');
  return csrfFrom(page.text);
}

const BIEN_VALIDE = { adresse: 'Rue D Badalabougou', ville: 'Bamako', type: 'Studio', loyer: '75000', ownerId: '3' };

describe('Biens et contrats — contrôle d’accès, validation et IDOR', () => {
  const agents = {};

  beforeAll(async () => {
    const hasher = new PasswordHasher({ iterations: env.PBKDF2_ITERATIONS });
    mockHashes.valid = await hasher.hash(PASSWORD);
    // Une seule connexion par compte (le limiteur autorise 10 connexions / 15 min / IP).
    for (const nom of ['gest1', 'gest2', 'proprioa', 'loca', 'locb']) {
      agents[nom] = await loginAs(`${nom}@test.ml`);
    }
  });

  beforeEach(() => fake.seed());

  // ------------------------------------------------------------------ IDOR
  test('(1) le propriétaire A reçoit 404 sur le bien du propriétaire B', async () => {
    const autre = await agents.proprioa.get('/biens/2');
    expect(autre.status).toBe(404);
    expect(autre.text).not.toContain('Rue B Kati');

    const sien = await agents.proprioa.get('/biens/1');
    expect(sien.status).toBe(200);
    expect(sien.text).toContain('Rue A ACI 2000');
  });

  test('(2) un gestionnaire ne peut ni voir, ni modifier, ni supprimer le bien d’un autre gestionnaire', async () => {
    const agent = agents.gest2;
    const csrf = await csrfOf(agent);

    expect((await agent.get('/biens/1')).status).toBe(404);
    expect((await agent.get('/biens/1/modifier')).status).toBe(404);

    const put = await agent.post('/biens/1').type('form').send({ ...BIEN_VALIDE, _method: 'PUT', _csrf: csrf, adresse: 'Piratée' });
    expect(put.status).toBe(404);

    const del = await agent.post('/biens/1').type('form').send({ _method: 'DELETE', _csrf: csrf });
    expect(del.status).toBe(404);

    const bien = fake.db.property.find((p) => p.id === 1);
    expect(bien.adresse).toBe('Rue A ACI 2000');
  });

  test('(3) la liste est filtrée dans la requête : le propriétaire ne voit que ses biens', async () => {
    const res = await agents.proprioa.get('/biens');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Rue A ACI 2000');
    expect(res.text).toContain('Rue C Hamdallaye');
    expect(res.text).not.toContain('Rue B Kati');
  });

  test('(4) un locataire ne voit que son contrat (404 sur celui d’un autre)', async () => {
    expect((await agents.locb.get('/contrats/1')).status).toBe(404);
    expect((await agents.loca.get('/contrats/1')).status).toBe(200);

    const liste = await agents.locb.get('/contrats');
    expect(liste.status).toBe(200);
    expect(liste.text).not.toContain('Rue A ACI 2000');
  });

  // ------------------------------------------------------------------ Rôles
  test('(5) un locataire n’accède pas à la gestion des biens (403)', async () => {
    expect((await agents.loca.get('/biens')).status).toBe(403);
    expect((await agents.loca.get('/biens/nouveau')).status).toBe(403);
  });

  test('(6) un propriétaire ne peut pas modifier un bien, même le sien (403)', async () => {
    const agent = agents.proprioa;
    const csrf = await csrfOf(agent);
    const res = await agent.post('/biens/1').type('form').send({ ...BIEN_VALIDE, _method: 'PUT', _csrf: csrf });
    expect(res.status).toBe(403);
  });

  test('(7) un visiteur non connecté est redirigé vers la connexion', async () => {
    const res = await request(app).get('/biens');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/auth/login');
  });

  // ------------------------------------------------------- Mass assignment
  test('(8) managerId et statut envoyés dans le formulaire sont ignorés', async () => {
    const agent = agents.gest1;
    const csrf = await csrfOf(agent);
    const res = await agent
      .post('/biens')
      .type('form')
      .send({ ...BIEN_VALIDE, _csrf: csrf, managerId: '2', statut: 'LOUE', id: '99' });

    expect(res.status).toBe(302);
    const cree = fake.db.property.find((p) => p.adresse === 'Rue D Badalabougou');
    expect(cree.managerId).toBe(1);
    expect(cree.statut).toBe('LIBRE');
    expect(cree.id).not.toBe(99);
  });

  test('(9) le propriétaire choisi doit avoir le rôle PROPRIETAIRE', async () => {
    const agent = agents.gest1;
    const csrf = await csrfOf(agent);
    const res = await agent.post('/biens').type('form').send({ ...BIEN_VALIDE, _csrf: csrf, ownerId: '5' });
    expect(res.status).toBe(400);
    expect(fake.db.property.some((p) => p.adresse === 'Rue D Badalabougou')).toBe(false);
  });

  // ------------------------------------------------------------ Validation
  test('(10) un loyer nul ou négatif est refusé', async () => {
    const agent = agents.gest1;
    const csrf = await csrfOf(agent);
    const res = await agent.post('/biens').type('form').send({ ...BIEN_VALIDE, _csrf: csrf, loyer: '-10' });
    expect(res.status).toBe(400);
    expect(res.text).toContain('Le loyer doit être supérieur à 0.');
  });

  test('(11) un formulaire sans jeton CSRF est refusé (403)', async () => {
    const res = await agents.gest1.post('/biens').type('form').send(BIEN_VALIDE);
    expect(res.status).toBe(403);
  });

  // ------------------------------------------------- Recherche (D4)
  test('(12) un tri non autorisé ou une page négative sont ramenés aux valeurs par défaut', async () => {
    const res = await agents.gest1.get('/biens?sort=passwordHash&order=drop&page=-5');
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('passwordHash');
    expect(res.text).toContain('2 bien(s)');
  });

  test('(13) le filtre par ville et par statut fonctionne', async () => {
    const res = await agents.gest1.get('/biens?ville=bamako&statut=LIBRE');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Rue C Hamdallaye');
    expect(res.text).not.toContain('Rue A ACI 2000');
  });

  // ------------------------------------------------------------- Contrats
  test('(14) une date de fin antérieure à la date de début est refusée', async () => {
    const agent = agents.gest1;
    const csrf = await csrfOf(agent);
    const res = await agent.post('/contrats').type('form').send({
      _csrf: csrf, propertyId: '3', tenantId: '6',
      dateDebut: '2027-06-01', dateFin: '2027-01-01', loyer: '60000', caution: '120000',
    });
    expect(res.status).toBe(400);
    expect(res.text).toContain('La date de fin doit être postérieure à la date de début.');
    expect(fake.db.lease).toHaveLength(1);
  });

  test('(15) impossible de louer le bien d’un autre gestionnaire', async () => {
    const agent = agents.gest1;
    const csrf = await csrfOf(agent);
    const res = await agent.post('/contrats').type('form').send({
      _csrf: csrf, propertyId: '2', tenantId: '6',
      dateDebut: '2027-01-01', dateFin: '2027-12-31', loyer: '90000', caution: '180000',
    });
    expect(res.status).toBe(400);
    expect(fake.db.property.find((p) => p.id === 2).statut).toBe('LIBRE');
  });

  test('(16) créer un contrat loue le bien ; le terminer le libère', async () => {
    const agent = agents.gest1;
    let csrf = await csrfOf(agent);
    const res = await agent.post('/contrats').type('form').send({
      _csrf: csrf, propertyId: '3', tenantId: '6',
      dateDebut: '2027-01-01', dateFin: '2027-12-31', loyer: '60000', caution: '120000',
    });

    expect(res.status).toBe(302);
    expect(fake.db.property.find((p) => p.id === 3).statut).toBe('LOUE');

    const contrat = fake.db.lease.find((l) => l.propertyId === 3);
    csrf = await csrfOf(agent);
    const fin = await agent.post(`/contrats/${contrat.id}/terminer`).type('form').send({ _csrf: csrf });
    expect(fin.status).toBe(302);
    expect(fake.db.property.find((p) => p.id === 3).statut).toBe('LIBRE');
    expect(fake.db.lease.find((l) => l.id === contrat.id).statut).toBe('TERMINE');
  });

  test('journalise la modification d’un contrat', async () => {
    const agent = agents.gest1;
    const csrf = await csrfOf(agent);
    const response = await agent.post('/contrats/1').type('form').send({
      _method: 'PUT',
      _csrf: csrf,
      dateDebut: '2026-01-01',
      dateFin: '2026-12-31',
      loyer: '155000',
      caution: '300000',
    });

    expect(response.status).toBe(302);
    expect(fake.db.auditLog.some((entry) => entry.action === 'CONTRAT_MODIFIE' && entry.entiteId === 1)).toBe(true);
  });

  test('(17) un contrat qui a des paiements ne peut pas être supprimé (409)', async () => {
    const agent = agents.gest1;
    const csrf = await csrfOf(agent);
    const res = await agent.post('/contrats/1').type('form').send({ _method: 'DELETE', _csrf: csrf });
    expect(res.status).toBe(409);
    expect(fake.db.lease).toHaveLength(1);
  });

  test('(18) un bien qui a des contrats ne peut pas être supprimé (409)', async () => {
    const agent = agents.gest1;
    const csrf = await csrfOf(agent);
    const res = await agent.post('/biens/1').type('form').send({ _method: 'DELETE', _csrf: csrf });
    expect(res.status).toBe(409);
    expect(fake.db.property.some((p) => p.id === 1)).toBe(true);
  });
});
