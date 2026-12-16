const session = require('express-session');

jest.mock('../src/models/user', () => ({
  findById: jest.fn(),
  findByEmail: jest.fn(),
  create: jest.fn(),
  recordFailedLogin: jest.fn(),
  resetFailedLogins: jest.fn(),
  updatePasswordHash: jest.fn(),
}));
jest.mock('../src/services/audit', () => ({
  log: jest.fn().mockResolvedValue(null),
  listRecent: jest.fn().mockResolvedValue([]),
}));

const userModel = require('../src/models/user');
const {
  SESSION_COOKIE_NAME,
  ABSOLUTE_MAX_AGE_MS,
  sessionCookieOptions,
  enforceAbsoluteSessionTimeout,
  revokeUserSessions,
} = require('../src/config/session');
const authenticate = require('../src/middlewares/authenticate');
const authController = require('../src/controllers/authController');
const PasswordHasher = require('../src/services/PasswordHasher');

function createMockRes() {
  const res = {
    statusCode: 200,
    locals: {},
    clearedCookies: [],
    redirectedTo: null,
    renderedView: null,
    clearCookie: jest.fn((name, opts) => {
      res.clearedCookies.push({ name, opts });
    }),
    redirect: jest.fn((url) => {
      res.redirectedTo = url;
      return res;
    }),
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

describe('Configuration des sessions', () => {
  test('utilise un nom de cookie personnalisé et les options de sécurité attendues', () => {
    expect(SESSION_COOKIE_NAME).toBe('gl_sid');
    expect(sessionCookieOptions.httpOnly).toBe(true);
    expect(sessionCookieOptions.sameSite).toBe('lax');
    expect(sessionCookieOptions.maxAge).toBe(30 * 60 * 1000);
    expect(ABSOLUTE_MAX_AGE_MS).toBe(8 * 60 * 60 * 1000);
  });

  test('enforceAbsoluteSessionTimeout détruit la session et supprime le cookie après 8h', () => {
    const req = {
      session: {
        userId: 7,
        role: 'LOCATAIRE',
        createdAt: Date.now() - ABSOLUTE_MAX_AGE_MS - 1000,
        destroy: jest.fn((cb) => cb(null)),
      },
    };
    const res = createMockRes();
    const next = jest.fn();

    enforceAbsoluteSessionTimeout(req, res, next);

    expect(req.session.destroy).toHaveBeenCalledTimes(1);
    expect(res.clearCookie).toHaveBeenCalledWith(
      SESSION_COOKIE_NAME,
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/' })
    );
    expect(next).toHaveBeenCalledWith();
  });

  test('enforceAbsoluteSessionTimeout laisse passer une session de moins de 8h', () => {
    const req = {
      session: {
        userId: 7,
        role: 'LOCATAIRE',
        createdAt: Date.now() - 60 * 60 * 1000,
        destroy: jest.fn(),
      },
    };
    const res = createMockRes();
    const next = jest.fn();

    enforceAbsoluteSessionTimeout(req, res, next);

    expect(req.session.destroy).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith();
  });

  test('revokeUserSessions supprime toutes les sessions de l’utilisateur dans un MemoryStore', async () => {
    const store = new session.MemoryStore();
    await new Promise((resolve) =>
      store.set('sid-1', { cookie: {}, userId: 42, role: 'LOCATAIRE' }, resolve)
    );
    await new Promise((resolve) =>
      store.set('sid-2', { cookie: {}, userId: 42, role: 'LOCATAIRE' }, resolve)
    );
    await new Promise((resolve) =>
      store.set('sid-3', { cookie: {}, userId: 99, role: 'PROPRIETAIRE' }, resolve)
    );

    const revokedCount = await revokeUserSessions(42, store);
    expect(revokedCount).toBe(2);

    const remaining = await new Promise((resolve, reject) =>
      store.all((err, sessions) => (err ? reject(err) : resolve(sessions)))
    );
    expect(Object.keys(remaining)).toEqual(['sid-3']);
  });

  test('revokeUserSessions cible exactement userId dans un store MySQL sans collision (ex: 1 vs 12)', async () => {
    const mockStore = {
      options: {
        schema: {
          tableName: 'sessions',
          columnNames: { session_id: 'session_id', data: 'data' },
        },
      },
      query: jest
        .fn()
        .mockResolvedValueOnce([
          [
            { session_id: 's1', data: JSON.stringify({ userId: 1, role: 'LOCATAIRE' }) },
            { session_id: 's12', data: JSON.stringify({ userId: 12, role: 'PROPRIETAIRE' }) },
          ],
        ])
        .mockResolvedValueOnce([{ affectedRows: 1 }]),
    };

    const revoked = await revokeUserSessions(1, mockStore);
    expect(revoked).toBe(1);
    expect(mockStore.query).toHaveBeenNthCalledWith(
      2,
      'DELETE FROM ?? WHERE ?? IN (?)',
      ['sessions', 'session_id', ['s1']]
    );
  });
});

describe('Middleware authenticate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('redirige vers /auth/login si aucune session valide n’est présente', async () => {
    const req = { session: {} };
    const res = createMockRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(res.redirectedTo).toBe('/auth/login');
    expect(next).not.toHaveBeenCalled();
  });

  test('détruit la session et redirige vers /auth/login si le compte n’existe plus en base', async () => {
    userModel.findById.mockResolvedValue(null);
    const req = {
      session: {
        userId: 123,
        role: 'LOCATAIRE',
        destroy: jest.fn((cb) => cb(null)),
      },
    };
    const res = createMockRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(userModel.findById).toHaveBeenCalledWith(123);
    expect(req.session.destroy).toHaveBeenCalled();
    expect(res.clearCookie).toHaveBeenCalledWith(SESSION_COOKIE_NAME, expect.any(Object));
    expect(res.redirectedTo).toBe('/auth/login');
    expect(req.user).toBeUndefined();
  });

  test('recharge l’utilisateur et place req.user = { id, role }', async () => {
    userModel.findById.mockResolvedValue({ id: 5, role: 'PROPRIETAIRE' });
    const req = { session: { userId: 5, role: 'LOCATAIRE' } };
    const res = createMockRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(req.user).toEqual({ id: 5, role: 'PROPRIETAIRE' });
    expect(res.locals.user).toEqual({ id: 5, role: 'PROPRIETAIRE' });
    expect(next).toHaveBeenCalledWith();
  });
});

describe('Contrôleur auth : régénération à la connexion et déconnexion', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('login régénère la session et stocke uniquement userId, role et createdAt', async () => {
    const hasher = new PasswordHasher();
    const passwordHash = await hasher.hash('MotDePasseValide123!');
    userModel.findByEmail.mockResolvedValue({
      id: 10,
      email: 'alice@example.com',
      passwordHash,
      role: 'LOCATAIRE',
      failedLogins: 0,
      lockedUntil: null,
    });

    const regeneratedSession = {
      save: jest.fn((cb) => cb(null)),
    };
    const req = {
      body: { email: 'alice@example.com', password: 'MotDePasseValide123!' },
      session: {
        regenerate: jest.fn((cb) => {
          req.session = regeneratedSession;
          cb(null);
        }),
      },
    };
    const res = createMockRes();
    const next = jest.fn();

    await authController.login(req, res, next);

    expect(req.session).toBe(regeneratedSession);
    expect(req.session.userId).toBe(10);
    expect(req.session.role).toBe('LOCATAIRE');
    expect(typeof req.session.createdAt).toBe('number');
    expect(req.session.email).toBeUndefined();
    expect(req.session.passwordHash).toBeUndefined();
    expect(req.session.user).toBeUndefined();
    expect(res.redirectedTo).toBe('/dashboard');
  });

  test('logout détruit la session et supprime le cookie', () => {
    const req = {
      session: {
        destroy: jest.fn((cb) => cb(null)),
      },
    };
    const res = createMockRes();
    const next = jest.fn();

    authController.logout(req, res, next);

    expect(req.session.destroy).toHaveBeenCalledTimes(1);
    expect(res.clearCookie).toHaveBeenCalledWith(
      SESSION_COOKIE_NAME,
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/' })
    );
    expect(res.redirectedTo).toBe('/');
  });
});
