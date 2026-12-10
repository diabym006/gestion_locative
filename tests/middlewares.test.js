const http = require('node:http');
const { Socket } = require('node:net');
const express = require('express');
const { z } = require('zod');

const authorize = require('../src/middlewares/authorize');
const validate = require('../src/middlewares/validate');
const { cookieParserMiddleware, createCsrfProtection } = require('../src/middlewares/csrf');
const { loginLimiter } = require('../src/middlewares/rateLimit');
const app = require('../src/app');

function createMockRes() {
  const res = {
    statusCode: 200,
    locals: {},
    renderedView: null,
    status: jest.fn((code) => {
      res.statusCode = code;
      return res;
    }),
    render: jest.fn((view, data) => {
      res.renderedView = { view, data };
      return res;
    }),
  };
  return res;
}

function invokeApp(expressApp, method, url, { headers = {}, body = '', ip = '127.0.0.1' } = {}) {
  return new Promise((resolve) => {
    const socket = new Socket();
    Object.defineProperty(socket, 'remoteAddress', { value: ip, configurable: true });
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = {
      host: 'localhost:3000',
      ...headers,
    };
    if (body) {
      req.headers['content-length'] = String(Buffer.byteLength(body));
    }

    const res = new http.ServerResponse(req);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = (chunk, ...args) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      return origWrite(chunk, ...args);
    };
    res.end = (chunk, ...args) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: Buffer.concat(chunks).toString('utf8'),
      });
      return origEnd(chunk, ...args);
    };

    expressApp(req, res);
    if (body) req.push(body);
    req.push(null);
  });
}

describe('Middleware authorize', () => {
  test('refuse par défaut (403) si req.user est absent', () => {
    const middleware = authorize('GESTIONNAIRE');
    const req = {};
    const res = createMockRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.renderedView.view).toBe('error');
    expect(res.renderedView.data.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  test('refuse (403) si req.user.role n’est pas dans la liste autorisée', () => {
    const middleware = authorize('PROPRIETAIRE', 'GESTIONNAIRE');
    const req = { user: { id: 1, role: 'LOCATAIRE' } };
    const res = createMockRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.renderedView.view).toBe('error');
    expect(next).not.toHaveBeenCalled();
  });

  test('autorise l’accès si req.user.role est dans la liste', () => {
    const middleware = authorize('PROPRIETAIRE', 'GESTIONNAIRE');
    const req = { user: { id: 2, role: 'GESTIONNAIRE' } };
    const res = createMockRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });
});

describe('Middleware validate', () => {
  const schema = z.object({
    nom: z.string().trim().min(2, 'Le nom est trop court'),
    loyer: z.coerce.number().positive('Le loyer doit être positif'),
  });

  test('valide et remplace req.body par les données nettoyées', () => {
    const middleware = validate(schema);
    const req = { body: { nom: '  Studio Lyon  ', loyer: '750', champEnTrop: 'ignored' } };
    const res = createMockRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.body).toEqual({ nom: 'Studio Lyon', loyer: 750 });
  });

  test('ré-affiche le formulaire (400) avec les erreurs et sans exposer password', () => {
    const middleware = validate(schema, 'body', { view: 'auth/register', title: 'Test Form' });
    const req = { body: { nom: 'A', loyer: '-5', password: 'secret-password' } };
    const res = createMockRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.renderedView.view).toBe('auth/register');
    expect(res.renderedView.data.errors).toEqual([
      'Le nom est trop court',
      'Le loyer doit être positif',
    ]);
    expect(res.renderedView.data.values).toEqual({ nom: 'A', loyer: '-5' });
    expect(res.renderedView.data.values.password).toBeUndefined();
  });

  test('affiche views/error.ejs (400) si aucune vue de formulaire n’est configurée', () => {
    const middleware = validate(schema);
    const req = { body: { nom: 'A', loyer: '0' } };
    const res = createMockRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.renderedView.view).toBe('error');
    expect(res.renderedView.data.statusCode).toBe(400);
  });
});

describe('Middleware CSRF', () => {
  function buildTestApp() {
    const testApp = express();
    testApp.use(express.urlencoded({ extended: true }));
    testApp.use(cookieParserMiddleware);
    testApp.use(createCsrfProtection({ excludedPaths: ['/paiements/webhook'] }));

    testApp.get('/form', (req, res) => {
      res.status(200).json({ csrfToken: res.locals.csrfToken });
    });
    testApp.post('/submit', (req, res) => {
      res.status(200).json({ ok: true });
    });
    testApp.post('/paiements/webhook', (req, res) => {
      res.status(200).json({ webhook: true });
    });
    // eslint-disable-next-line no-unused-vars
    testApp.use((err, req, res, next) => {
      res.status(err.statusCode || 500).json({ code: err.code, message: err.message });
    });
    return testApp;
  }

  test('expose csrfToken en GET, rejette POST sans jeton, accepte POST avec jeton valide', async () => {
    const testApp = buildTestApp();

    const getRes = await invokeApp(testApp, 'GET', '/form');
    expect(getRes.status).toBe(200);
    const { csrfToken } = JSON.parse(getRes.body);
    expect(typeof csrfToken).toBe('string');
    expect(csrfToken.length).toBeGreaterThan(20);

    const setCookieHeader = getRes.headers['set-cookie'];
    expect(setCookieHeader).toBeDefined();
    const cookiePair = (Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader).split(';')[0];

    const badPost = await invokeApp(testApp, 'POST', '/submit', {
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'foo=bar',
    });
    expect(badPost.status).toBe(403);
    expect(JSON.parse(badPost.body).code).toBe('EBADCSRFTOKEN');

    const goodPost = await invokeApp(testApp, 'POST', '/submit', {
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: cookiePair,
      },
      body: `_csrf=${encodeURIComponent(csrfToken)}`,
    });
    expect(goodPost.status).toBe(200);
    expect(JSON.parse(goodPost.body).ok).toBe(true);
  });

  test('exclut /paiements/webhook de la vérification CSRF', async () => {
    const testApp = buildTestApp();

    const webhookRes = await invokeApp(testApp, 'POST', '/paiements/webhook', {
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'event=payment.succeeded',
    });
    expect(webhookRes.status).toBe(200);
    expect(JSON.parse(webhookRes.body).webhook).toBe(true);
  });
});

describe('Middleware rateLimit', () => {
  test('loginLimiter bloque au-delà de 10 requêtes par IP avec 429', async () => {
    const testApp = express();
    testApp.set('views', require('node:path').join(process.cwd(), 'src/views'));
    testApp.set('view engine', 'ejs');
    testApp.use((req, res, next) => {
      res.locals.user = null;
      res.locals.csrfToken = null;
      next();
    });
    testApp.post('/auth/login', loginLimiter, (req, res) => res.status(200).send('ok'));

    for (let i = 0; i < 10; i++) {
      const okRes = await invokeApp(testApp, 'POST', '/auth/login');
      expect(okRes.status).toBe(200);
    }

    const blockedRes = await invokeApp(testApp, 'POST', '/auth/login');
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.body).toContain('Trop de tentatives');
  });
});

describe('Helmet & sécurité HTTP sur src/app.js', () => {
  test('supprime X-Powered-By et applique une CSP stricte sans script inline', async () => {
    const res = await invokeApp(app, 'GET', '/');

    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();

    const csp = res.headers['content-security-policy'];
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-inline');
  });
});
