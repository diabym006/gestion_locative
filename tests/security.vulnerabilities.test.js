const request = require('supertest');
const { createHmac } = require('crypto');
const os = require('os');
const path = require('path');
const PasswordHasher = require('../src/services/PasswordHasher');

jest.mock('../src/models/prisma', () => require('./helpers/fakePrisma').prisma);
process.env.RECEIPTS_DIRECTORY = path.join(os.tmpdir(), `gestion-locative-sec-receipts-${process.pid}`);

jest.mock('../src/services/mobileMoneySimulator', () => ({
  initiate: jest.fn().mockResolvedValue(),
}));

jest.mock('pdfkit', () => {
  const { PassThrough } = require('stream');
  return jest.fn().mockImplementation(() => {
    const document = new PassThrough();
    document.fontSize = () => document;
    document.moveDown = () => document;
    document.text = () => document;
    const end = document.end.bind(document);
    document.end = () => {
      document.write('%PDF-1.4\ntest');
      end();
    };
    return document;
  });
});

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
    create: jest.fn(async ({ nom, email, passwordHash, role = 'LOCATAIRE' }) => {
      const id = fake.db.user.length + 1;
      const record = { id, nom, email, passwordHash, role };
      fake.db.user.push(record);
      return record;
    }),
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

async function csrfOf(agent, url = '/dashboard') {
  const page = await agent.get(url);
  return csrfFrom(page.text);
}

function sendPaidWebhook(transactionId, montant) {
  const timestamp = String(Date.now());
  const body = JSON.stringify({ transactionId, montant, statut: 'PAYE' });
  const signature = createHmac('sha256', env.WEBHOOK_SECRET)
    .update(`${timestamp}.`)
    .update(body)
    .digest('hex');

  return request(app)
    .post('/paiements/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Timestamp', timestamp)
    .set('X-Signature', signature)
    .send(body);
}

describe('Reproduction des vulnérabilités de sécurité', () => {
  beforeAll(async () => {
    const hasher = new PasswordHasher({ iterations: env.PBKDF2_ITERATIONS });
    mockHashes.valid = await hasher.hash(PASSWORD);
  });

  beforeEach(() => {
    fake.seed();
  });

  test('Faille 1 — POST /auth/register doit être limité en débit (429 après 10 requêtes)', async () => {
    const agent = request.agent(app);
    const registerPage = await agent.get('/auth/register');
    const csrf = csrfFrom(registerPage.text);

    let lastStatus = null;
    for (let i = 1; i <= 11; i++) {
      const res = await agent
        .post('/auth/register')
        .type('form')
        .send({
          _csrf: csrf,
          nom: `Utilisateur ${i}`,
          email: `dos-test-${i}@example.com`,
          password: PASSWORD,
        });
      lastStatus = res.status;
    }

    expect(lastStatus).toBe(429);
  });

  test('Faille 2 — Un locataire ne doit pas pouvoir payer deux fois la même période (409)', async () => {
    fake.db.payment = [];
    const locataire = await loginAs('loca@test.ml');
    const csrf1 = await csrfOf(locataire, '/paiements');

    const first = await locataire
      .post('/paiements')
      .type('form')
      .send({ _csrf: csrf1, leaseId: '1' });
    expect(first.status).toBe(302);

    const payment = fake.db.payment[fake.db.payment.length - 1];
    const wh = await sendPaidWebhook(payment.transactionId, Number(payment.montant));
    expect(wh.status).toBe(200);
    expect(payment.statut).toBe('PAYE');

    const csrf2 = await csrfOf(locataire, '/paiements');
    const second = await locataire
      .post('/paiements')
      .type('form')
      .send({ _csrf: csrf2, leaseId: '1' });

    expect(second.status).toBe(409);
  });

  test('Faille 3 — Un contrat TERMINE ne doit pas pouvoir être modifié via PUT /contrats/:id', async () => {
    const gestionnaire = await loginAs('gest1@test.ml');
    const csrfTerm = await csrfOf(gestionnaire, '/contrats/1');

    const termRes = await gestionnaire
      .post('/contrats/1/terminer')
      .type('form')
      .send({ _csrf: csrfTerm });
    expect(termRes.status).toBe(302);

    const leaseBefore = fake.db.lease.find((l) => l.id === 1);
    expect(leaseBefore.statut).toBe('TERMINE');
    const originalLoyer = Number(leaseBefore.loyer);

    const csrfEdit = await csrfOf(gestionnaire, '/contrats/1');
    const editRes = await gestionnaire
      .post('/contrats/1')
      .type('form')
      .send({
        _method: 'PUT',
        _csrf: csrfEdit,
        dateDebut: '2026-01-01',
        dateFin: '2026-12-31',
        loyer: '999999',
        caution: '999999',
      });

    expect(editRes.status).toBe(409);
    const leaseAfter = fake.db.lease.find((l) => l.id === 1);
    expect(Number(leaseAfter.loyer)).toBe(originalLoyer);
  });
});
