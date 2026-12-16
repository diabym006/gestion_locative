const request = require('supertest');
const { createHmac } = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PasswordHasher = require('../src/services/PasswordHasher');

jest.mock('../src/models/prisma', () => require('./helpers/fakePrisma').prisma);
process.env.RECEIPTS_DIRECTORY = path.join(os.tmpdir(), `gestion-locative-receipts-${process.pid}`);
jest.mock('../src/services/mobileMoneySimulator', () => ({
  initiate: jest.fn().mockResolvedValue(),
}));
jest.mock('pdfkit', () => {
  const { PassThrough } = require('stream');
  return jest.fn().mockImplementation(() => {
    const document = new PassThrough();
    const lines = [];
    document.fontSize = () => document;
    document.moveDown = () => document;
    document.text = (text) => {
      lines.push(text);
      return document;
    };
    const end = document.end.bind(document);
    document.end = () => {
      document.write(`%PDF-1.4\n${lines.join('\n')}`);
      end();
    };
    return document;
  });
});

const mockHashes = {};
jest.mock('../src/models/user', () => {
  const fake = require('./helpers/fakePrisma');
  const byEmail = (email) => fake.db.user.find((user) => user.email === String(email).trim().toLowerCase());
  return {
    findByEmail: jest.fn(async (email) => {
      const user = byEmail(email);
      return user ? { ...user, passwordHash: mockHashes.valid, failedLogins: 0, lockedUntil: null } : null;
    }),
    findById: jest.fn(async (id) => {
      const user = fake.db.user.find((entry) => entry.id === id);
      return user ? { id: user.id, role: user.role } : null;
    }),
    create: jest.fn(),
    recordFailedLogin: jest.fn(async () => null),
    resetFailedLogins: jest.fn(async () => null),
    updatePasswordHash: jest.fn(async () => null),
  };
});

const fake = require('./helpers/fakePrisma');
const mobileMoneySimulator = require('../src/services/mobileMoneySimulator');
const app = require('../src/app');
const env = require('../src/config/env');
const paymentModel = require('../src/models/payment');
const receiptService = require('../src/services/receipt');

const PASSWORD = 'MotDePasseDeTest2026!';

function csrfFrom(html) {
  const match = html.match(/name="_csrf"\s+value="([^"]+)"/);
  return match ? match[1] : null;
}

async function loginAs(email) {
  const agent = request.agent(app);
  const page = await agent.get('/auth/login');
  const response = await agent
    .post('/auth/login')
    .type('form')
    .send({ _csrf: csrfFrom(page.text), email, password: PASSWORD });
  expect(response.status).toBe(302);
  return agent;
}

async function csrfOf(agent) {
  const page = await agent.get('/paiements');
  return csrfFrom(page.text);
}

function webhookRequest(payload, options = {}) {
  const timestamp = options.timestamp || String(Date.now());
  const body = JSON.stringify(payload);
  const signature =
    options.signature ||
    createHmac('sha256', env.WEBHOOK_SECRET).update(`${timestamp}.${body}`).digest('hex');

  return request(app)
    .post('/paiements/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Timestamp', timestamp)
    .set('X-Signature', signature)
    .send(body);
}

describe('Paiements', () => {
  let locataire;
  let autreLocataire;
  let gestionnaire;
  let proprietaire;

  beforeAll(async () => {
    const hasher = new PasswordHasher({ iterations: env.PBKDF2_ITERATIONS });
    mockHashes.valid = await hasher.hash(PASSWORD);
    locataire = await loginAs('loca@test.ml');
    autreLocataire = await loginAs('locb@test.ml');
    gestionnaire = await loginAs('gest1@test.ml');
    proprietaire = await loginAs('proprioa@test.ml');
  });

  beforeEach(() => {
    fake.seed();
    mobileMoneySimulator.initiate.mockClear();
  });

  afterEach(async () => {
    await Promise.all(
      fake.db.receipt.map(async (receipt) => {
        try {
          await fs.promises.unlink(receiptService.receiptFilePath(receipt.id));
        } catch (err) {
          if (err.code !== 'ENOENT') throw err;
        }
      })
    );
    try {
      await fs.promises.rmdir(process.env.RECEIPTS_DIRECTORY);
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTEMPTY') throw err;
    }
  });

  test('affiche uniquement les contrats et paiements du locataire connecté', async () => {
    const own = await locataire.get('/paiements');
    expect(own.status).toBe(200);
    expect(own.text).toContain('Rue A ACI 2000');
    expect(own.text).toContain('transaction-passee');
    expect(own.text).toContain('/paiements/nouveau?leaseId=1');

    const other = await autreLocataire.get('/paiements');
    expect(other.status).toBe(200);
    expect(other.text).not.toContain('Rue A ACI 2000');
    expect(other.text).toContain('Aucun contrat');
  });

  test('affiche le formulaire CSRF et actualise le suivi des paiements en attente', async () => {
    fake.db.property[0].adresse = '<img src=x onerror=alert(1)>';
    const checkout = await locataire.get('/paiements/nouveau?leaseId=1');

    expect(checkout.status).toBe(200);
    expect(checkout.text).toContain('Montant à payer');
    expect(checkout.text).toContain('Payer');
    expect(checkout.text).toContain('<form method="POST" action="/paiements">');
    expect(checkout.text).toContain('name="_csrf"');
    expect(checkout.text).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(checkout.text).not.toContain('<img src=x');
    expect(checkout.text).not.toMatch(/<script\b/i);

    fake.db.payment[0].statut = 'EN_ATTENTE';
    const followup = await locataire.get('/paiements');
    expect(followup.status).toBe(200);
    expect(followup.text).toContain('http-equiv="refresh" content="10"');
    expect(followup.text).toContain('Son statut sera actualisé automatiquement');
  });

  test('permet au propriétaire et au gestionnaire de consulter leurs paiements', async () => {
    const managerPayments = await gestionnaire.get('/paiements');
    expect(managerPayments.status).toBe(200);
    expect(managerPayments.text).toContain('Rue A ACI 2000');
    expect(managerPayments.text).not.toContain('name="leaseId"');

    const ownerPayments = await proprietaire.get('/paiements');
    expect(ownerPayments.status).toBe(200);
    expect(ownerPayments.text).toContain('Rue A ACI 2000');
    expect(ownerPayments.text).not.toContain('name="leaseId"');
  });

  test('crée un paiement à partir du loyer en base et refuse un doublon en attente', async () => {
    fake.db.payment[0].periode = '2026-01';
    const csrf = await csrfOf(locataire);
    const response = await locataire
      .post('/paiements')
      .type('form')
      .send({ _csrf: csrf, leaseId: '1', montant: '1' });

    expect(response.status).toBe(302);
    expect(mobileMoneySimulator.initiate).toHaveBeenCalledTimes(1);
    const payment = fake.db.payment.find((item) => item.statut === 'EN_ATTENTE');
    expect(payment.montant).toBe(150000);
    expect(payment.periode).toBe(new Date().toISOString().slice(0, 7));
    expect(payment.transactionId).toMatch(/^[0-9a-f-]{36}$/i);

    const duplicate = await locataire
      .post('/paiements')
      .type('form')
      .send({ _csrf: csrf, leaseId: '1' });
    expect(duplicate.status).toBe(409);
    expect(fake.db.payment.filter((item) => item.statut === 'EN_ATTENTE')).toHaveLength(1);
    expect(mobileMoneySimulator.initiate).toHaveBeenCalledTimes(1);
    expect(fake.db.auditLog.some((entry) => entry.action === 'PAIEMENT_CREE')).toBe(true);
  });

  test('refuse un contrat appartenant à un autre locataire', async () => {
    const csrf = await csrfOf(autreLocataire);
    const response = await autreLocataire
      .post('/paiements')
      .type('form')
      .send({ _csrf: csrf, leaseId: '1' });

    expect(response.status).toBe(404);
    expect(fake.db.payment.filter((item) => item.statut === 'EN_ATTENTE')).toHaveLength(0);
    expect(mobileMoneySimulator.initiate).not.toHaveBeenCalled();
  });

  test('traite le webhook et met à jour le statut de la transaction', async () => {
    fake.db.payment[0].statut = 'EN_ATTENTE';
    const response = await webhookRequest({
      transactionId: 'transaction-passee',
      montant: 150000,
      statut: 'ECHEC',
    });

    expect(response.status).toBe(200);
    expect(fake.db.payment[0].statut).toBe('ECHEC');
  });

  test('rejette une signature falsifiée', async () => {
    const response = await webhookRequest(
      { transactionId: 'transaction-passee', montant: 150000, statut: 'PAYE' },
      { signature: '0'.repeat(64) }
    );
    const body = JSON.stringify({ transactionId: 'transaction-passee', montant: 150000, statut: 'PAYE' });
    const missingSignature = await request(app)
      .post('/paiements/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Timestamp', String(Date.now()))
      .send(body);

    expect(response.status).toBe(401);
    expect(missingSignature.status).toBe(401);
    expect(fake.db.payment[0].statut).toBe('PAYE');
    expect(fake.db.auditLog.filter((entry) => entry.action === 'WEBHOOK_REJETE')).toHaveLength(2);
  });

  test('rejette un horodatage de plus de cinq minutes', async () => {
    const response = await webhookRequest(
      { transactionId: 'transaction-passee', montant: 150000, statut: 'PAYE' },
      { timestamp: String(Date.now() - 6 * 60 * 1000) }
    );

    expect(response.status).toBe(401);
    expect(fake.db.payment[0].statut).toBe('PAYE');
  });

  test('ne traite qu’une fois une notification déjà reçue', async () => {
    fake.db.payment[0].statut = 'EN_ATTENTE';
    const recordResult = jest.spyOn(paymentModel, 'recordResult');
    const payload = {
      transactionId: 'transaction-passee',
      montant: 150000,
      statut: 'PAYE',
    };
    const timestamp = String(Date.now());

    const first = await webhookRequest(payload, { timestamp });
    const duplicate = await webhookRequest(payload, { timestamp });

    expect(first.status).toBe(200);
    expect(duplicate.status).toBe(200);
    expect(fake.db.payment[0].statut).toBe('PAYE');
    expect(recordResult).toHaveBeenCalledTimes(1);
    recordResult.mockRestore();
  });

  test('marque ECHEC et journalise un montant différent', async () => {
    fake.db.payment[0].statut = 'EN_ATTENTE';
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});

    const response = await webhookRequest({
      transactionId: 'transaction-passee',
      montant: 140000,
      statut: 'PAYE',
    });

    expect(response.status).toBe(200);
    expect(fake.db.payment[0].statut).toBe('ECHEC');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Montant webhook différent'));
    log.mockRestore();
  });

  test('génère et enregistre la quittance dès le passage à PAYE', async () => {
    fake.db.payment[0].statut = 'EN_ATTENTE';
    const response = await webhookRequest({
      transactionId: 'transaction-passee',
      montant: 150000,
      statut: 'PAYE',
    });

    expect(response.status).toBe(200);
    expect(fake.db.receipt).toHaveLength(1);
    const file = await fs.promises.readFile(receiptService.receiptFilePath(fake.db.receipt[0].id));
    expect(file.subarray(0, 4).toString()).toBe('%PDF');
    expect(file.toString()).toContain('Locataire : Locataire A');
    expect(file.toString()).toContain('Rue A ACI 2000, Bamako');
    expect(fake.db.auditLog.some((entry) => entry.action === 'WEBHOOK_ACCEPTE')).toBe(true);
  });

  test('liste les quittances payées et télécharge un PDF', async () => {
    fake.db.payment[0].statut = 'EN_ATTENTE';
    const paid = await webhookRequest({
      transactionId: 'transaction-passee',
      montant: 150000,
      statut: 'PAYE',
    });
    expect(paid.status).toBe(200);
    const receiptId = fake.db.receipt[0].id;

    const paymentHistory = await locataire.get('/paiements');
    expect(paymentHistory.status).toBe(200);
    expect(paymentHistory.text).toContain(`/quittances/${receiptId}/telecharger`);

    const list = await locataire.get('/quittances');
    expect(list.status).toBe(200);
    expect(list.text).toContain('Télécharger le PDF');
    expect(list.text).toContain(`/quittances/${receiptId}/telecharger`);

    const otherList = await autreLocataire.get('/quittances');
    expect(otherList.status).toBe(200);
    expect(otherList.text).not.toContain('Rue A ACI 2000');

    const inaccessible = await autreLocataire.get(`/quittances/${receiptId}/telecharger`);
    expect(inaccessible.status).toBe(404);

    const pdf = await locataire
      .get(`/quittances/${receiptId}/telecharger`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect(fake.db.receipt).toHaveLength(1);
    expect(fake.db.auditLog.some((entry) => entry.action === 'QUITTANCE_TELECHARGEE')).toBe(true);

    expect((await proprietaire.get(`/quittances/${receiptId}/telecharger`)).status).toBe(200);
    expect((await gestionnaire.get(`/quittances/${receiptId}/telecharger`)).status).toBe(200);
  });

  test('réserve la lecture des journaux aux gestionnaires', async () => {
    const forbidden = await locataire.get('/audit');
    expect(forbidden.status).toBe(403);

    fake.db.auditLog.push({
      id: 1,
      userId: 5,
      action: 'PAIEMENT_CREE',
      entite: 'Payment',
      entiteId: 1,
      ip: '127.0.0.1',
      createdAt: new Date(),
    });
    const response = await gestionnaire.get('/audit');
    expect(response.status).toBe(200);
    expect(response.text).toContain('PAIEMENT_CREE');
    expect((await gestionnaire.post('/audit')).status).toBe(403);
  });

  test('journalise les connexions réussies et échouées sans donnée secrète', async () => {
    const agent = request.agent(app);
    const page = await agent.get('/auth/login');
    const csrf = csrfFrom(page.text);

    const failed = await agent
      .post('/auth/login')
      .type('form')
      .send({ _csrf: csrf, email: 'absent@test.ml', password: 'NePasJournaliser-Secret1!' });
    expect(failed.status).toBe(401);

    const success = await agent
      .post('/auth/login')
      .type('form')
      .send({ _csrf: csrf, email: 'loca@test.ml', password: PASSWORD });
    expect(success.status).toBe(302);

    expect(fake.db.auditLog.map((entry) => entry.action)).toEqual([
      'CONNEXION_ECHOUEE',
      'CONNEXION_REUSSIE',
    ]);
    expect(JSON.stringify(fake.db.auditLog)).not.toContain('NePasJournaliser-Secret1!');
  });
});
