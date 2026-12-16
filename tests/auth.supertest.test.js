const express = require('express');
const request = require('supertest');
const ejs = require('ejs');
const path = require('node:path');

const PasswordHasher = require('../src/services/PasswordHasher');
jest.mock('../src/services/audit', () => ({
  log: jest.fn().mockResolvedValue(null),
  listRecent: jest.fn().mockResolvedValue([]),
}));

// Base d'utilisateurs simulée en mémoire pour tester tout le flux Express + session + CSRF sans MySQL live
const mockUsers = new Map();

jest.mock('../src/models/user', () => ({
  findByEmail: jest.fn(async (email) => {
    const key = String(email).trim().toLowerCase();
    const u = mockUsers.get(key);
    return u ? { ...u } : null;
  }),
  findById: jest.fn(async (id) => {
    for (const u of mockUsers.values()) {
      if (u.id === id) {
        return { id: u.id, role: u.role };
      }
    }
    return null;
  }),
  create: jest.fn(async ({ email, passwordHash, role = 'LOCATAIRE' }) => {
    const key = String(email).trim().toLowerCase();
    const id = mockUsers.size + 1;
    const record = {
      id,
      email: key,
      passwordHash,
      role,
      failedLogins: 0,
      lockedUntil: null,
      createdAt: new Date(),
    };
    mockUsers.set(key, record);
    return { id: record.id, email: record.email, role: record.role, createdAt: record.createdAt };
  }),
  recordFailedLogin: jest.fn(async (userId) => {
    for (const u of mockUsers.values()) {
      if (u.id === userId) {
        const now = new Date();
        const lockExpired = u.lockedUntil && u.lockedUntil <= now;
        u.failedLogins = lockExpired ? 1 : u.failedLogins + 1;
        u.lockedUntil = u.failedLogins >= 5 ? new Date(now.getTime() + 15 * 60 * 1000) : null;
        return { id: u.id, failedLogins: u.failedLogins, lockedUntil: u.lockedUntil };
      }
    }
    return null;
  }),
  resetFailedLogins: jest.fn(async (userId) => {
    for (const u of mockUsers.values()) {
      if (u.id === userId) {
        u.failedLogins = 0;
        u.lockedUntil = null;
        return { id: u.id, failedLogins: 0, lockedUntil: null };
      }
    }
    return null;
  }),
  updatePasswordHash: jest.fn(async () => ({ id: 1 })),
}));

const app = require('../src/app');
const { SESSION_COOKIE_NAME, sessionMiddleware, sessionStore } = require('../src/config/session');
const env = require('../src/config/env');

function extractCsrfToken(html) {
  const match = html.match(/name="_csrf"\s+value="([^"]*)"/);
  return match ? match[1] : null;
}

function extractSessionIdFromSetCookie(setCookieHeaders) {
  if (!setCookieHeaders) return null;
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  const sidCookie = list.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!sidCookie) return null;
  const rawVal = decodeURIComponent(sidCookie.split(';')[0].split('=')[1]);
  // express-session préfixe les cookies signés par "s:<sid>.<signature>"
  const withoutPrefix = rawVal.startsWith('s:') ? rawVal.slice(2) : rawVal;
  return withoutPrefix.split('.')[0];
}

describe('Tests d’intégration Supertest — Auth, CSRF, Sessions, RBAC & Vues', () => {
  const VALID_PASSWORD = 'MotDePasseSuperRobuste2026!';
  let validHash;

  beforeAll(async () => {
    const hasher = new PasswordHasher({ iterations: env.PBKDF2_ITERATIONS });
    validHash = await hasher.hash(VALID_PASSWORD);
  });

  beforeEach(() => {
    mockUsers.clear();
    mockUsers.set('locataire@example.com', {
      id: 1,
      email: 'locataire@example.com',
      passwordHash: validHash,
      role: 'LOCATAIRE',
      failedLogins: 0,
      lockedUntil: null,
    });
    mockUsers.set('gestionnaire@example.com', {
      id: 2,
      email: 'gestionnaire@example.com',
      passwordHash: validHash,
      role: 'GESTIONNAIRE',
      failedLogins: 0,
      lockedUntil: null,
    });
    mockUsers.set('locktest@example.com', {
      id: 3,
      email: 'locktest@example.com',
      passwordHash: validHash,
      role: 'LOCATAIRE',
      failedLogins: 0,
      lockedUntil: null,
    });
  });

  test('(1) un POST /auth/login sans jeton CSRF est refusé (403)', async () => {
    const res = await request(app)
      .post('/auth/login')
      .type('form')
      .send({ email: 'locataire@example.com', password: VALID_PASSWORD });

    expect(res.status).toBe(403);
    expect(res.text).toContain('CSRF');
  });

  test('(2) l’identifiant de session change après la connexion', async () => {
    // App wrapper simulant une session déjà initialisée avant connexion (fixation de session)
    const wrapper = express();
    wrapper.use(sessionMiddleware);
    wrapper.get('/_test/init-session', (req, res) => {
      req.session.preLogin = true;
      req.session.save(() => res.json({ sid: req.session.id }));
    });
    wrapper.use(app);

    const agent = request.agent(wrapper);

    const seedRes = await agent.get('/_test/init-session');
    expect(seedRes.status).toBe(200);
    const oldSid = seedRes.body.sid;
    expect(typeof oldSid).toBe('string');

    const loginPage = await agent.get('/auth/login');
    expect(loginPage.status).toBe(200);
    const csrfToken = extractCsrfToken(loginPage.text);
    expect(csrfToken).toBeTruthy();

    const loginRes = await agent
      .post('/auth/login')
      .type('form')
      .send({ _csrf: csrfToken, email: 'locataire@example.com', password: VALID_PASSWORD });

    expect(loginRes.status).toBe(302);
    expect(loginRes.headers.location).toBe('/dashboard');

    const newSid = extractSessionIdFromSetCookie(loginRes.headers['set-cookie']);
    expect(newSid).toBeTruthy();
    expect(newSid).not.toBe(oldSid);

    const oldSessionData = await new Promise((resolve) =>
      sessionStore.get(oldSid, (err, data) => resolve(err ? null : data))
    );
    const newSessionData = await new Promise((resolve) =>
      sessionStore.get(newSid, (err, data) => resolve(err ? null : data))
    );
    expect(oldSessionData).toBeFalsy();
    expect(newSessionData).toMatchObject({ userId: 1, role: 'LOCATAIRE' });
  });

  test('(3) le compte est verrouillé après 5 échecs de connexion', async () => {
    const agent = request.agent(app);

    const loginPage = await agent.get('/auth/login');
    const csrfToken = extractCsrfToken(loginPage.text);
    expect(csrfToken).toBeTruthy();

    for (let i = 1; i <= 4; i++) {
      const res = await agent
        .post('/auth/login')
        .type('form')
        .send({ _csrf: csrfToken, email: 'locktest@example.com', password: 'MauvaisMotDePasse!' });
      expect(res.status).toBe(401);
      expect(res.text).toContain('Email ou mot de passe incorrect.');
    }

    const fifthRes = await agent
      .post('/auth/login')
      .type('form')
      .send({ _csrf: csrfToken, email: 'locktest@example.com', password: 'MauvaisMotDePasse!' });
    expect(fifthRes.status).toBe(423);
    expect(fifthRes.text).toContain('verrouillé');

    const user = mockUsers.get('locktest@example.com');
    expect(user.failedLogins).toBe(5);
    expect(user.lockedUntil).toBeInstanceOf(Date);
    expect(user.lockedUntil.getTime()).toBeGreaterThan(Date.now());

    // Même avec le bon mot de passe, le compte reste bloqué pendant le verrouillage
    const sixthRes = await agent
      .post('/auth/login')
      .type('form')
      .send({ _csrf: csrfToken, email: 'locktest@example.com', password: VALID_PASSWORD });
    expect(sixthRes.status).toBe(423);
  });

  test('(4) une route protégée redirige vers /auth/login sans session', async () => {
    const res = await request(app).get('/dashboard');

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/auth/login');
  });

  test('(5) un LOCATAIRE reçoit 403 sur une route réservée au GESTIONNAIRE', async () => {
    const agent = request.agent(app);

    const loginPage = await agent.get('/auth/login');
    const csrfToken = extractCsrfToken(loginPage.text);

    const loginRes = await agent
      .post('/auth/login')
      .type('form')
      .send({ _csrf: csrfToken, email: 'locataire@example.com', password: VALID_PASSWORD });
    expect(loginRes.status).toBe(302);

    const dashRes = await agent.get('/dashboard');
    expect(dashRes.status).toBe(200);
    expect(dashRes.text).toContain('Mon contrat de bail');
    expect(dashRes.text).not.toContain('/biens/gestion');

    const forbiddenRes = await agent.get('/biens/gestion');
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.text).toContain('403');
  });

  test('les vues échappent les données affichées et incluent le champ _csrf', async () => {
    const xssPayload = '<script>alert("xss")</script>@example.com';

    const agent = request.agent(app);
    const registerPage = await agent.get('/auth/register');
    const csrfToken = extractCsrfToken(registerPage.text);
    expect(csrfToken).toBeTruthy();

    const registerRes = await agent
      .post('/auth/register')
      .type('form')
      .send({ _csrf: csrfToken, email: xssPayload, password: 'court' });

    expect(registerRes.status).toBe(400);
    expect(registerRes.text).not.toContain('<script>alert("xss")</script>');
    expect(registerRes.text).toContain('&lt;script&gt;alert(&#34;xss&#34;)&lt;/script&gt;');
    expect(extractCsrfToken(registerRes.text)).toBeTruthy();

    // Vérifie que dashboard.ejs affiche des liens distincts selon le rôle
    const viewsDir = path.join(process.cwd(), 'src/views');
    const managerHtml = await ejs.renderFile(path.join(viewsDir, 'dashboard.ejs'), {
      title: 'Dashboard',
      user: { id: 2, role: 'GESTIONNAIRE' },
      csrfToken: 'tok',
    });
    const ownerHtml = await ejs.renderFile(path.join(viewsDir, 'dashboard.ejs'), {
      title: 'Dashboard',
      user: { id: 3, role: 'PROPRIETAIRE' },
      csrfToken: 'tok',
    });

    expect(managerHtml).toContain('/biens/gestion');
    expect(ownerHtml).toContain('/biens');
    expect(ownerHtml).not.toContain('/biens/gestion');
  });
});
