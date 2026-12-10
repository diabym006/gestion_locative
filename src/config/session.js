const session = require('express-session');
const MySQLStoreFactory = require('express-mysql-session');
const env = require('./env');

const MySQLStore = MySQLStoreFactory(session);

const SESSION_COOKIE_NAME = 'gl_sid';
const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
const ABSOLUTE_MAX_AGE_MS = 8 * 60 * 60 * 1000; // 8 heures

const sessionCookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.NODE_ENV === 'production',
  path: '/',
  maxAge: INACTIVITY_TIMEOUT_MS,
};

function buildMySQLStoreOptions(databaseUrl) {
  const parsed = new URL(databaseUrl);
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 3306,
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: parsed.pathname.replace(/^\//, ''),
    clearExpired: true,
    checkExpirationInterval: 15 * 60 * 1000,
    expiration: INACTIVITY_TIMEOUT_MS,
    createDatabaseTable: true,
  };
}

const sessionStore =
  env.NODE_ENV === 'test'
    ? new session.MemoryStore()
    : new MySQLStore(buildMySQLStoreOptions(env.DATABASE_URL));

const sessionMiddleware = session({
  name: SESSION_COOKIE_NAME,
  secret: env.SESSION_SECRET,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: sessionCookieOptions,
});

/**
 * Supprime le cookie de session côté client avec les mêmes attributs que lors de sa création.
 * @param {import('express').Response} res
 */
function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: sessionCookieOptions.httpOnly,
    sameSite: sessionCookieOptions.sameSite,
    secure: sessionCookieOptions.secure,
    path: sessionCookieOptions.path,
  });
}

/**
 * Vérifie à chaque requête que la session n'a pas dépassé la durée absolue maximale de 8 heures.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function enforceAbsoluteSessionTimeout(req, res, next) {
  if (!req.session || !req.session.userId) {
    return next();
  }

  if (typeof req.session.createdAt !== 'number') {
    req.session.createdAt = Date.now();
    return next();
  }

  if (Date.now() - req.session.createdAt > ABSOLUTE_MAX_AGE_MS) {
    return req.session.destroy((err) => {
      clearSessionCookie(res);
      if (err) {
        return next(err);
      }
      return next();
    });
  }

  return next();
}

function storeAllAsync(store) {
  return new Promise((resolve, reject) => {
    store.all((err, sessions) => (err ? reject(err) : resolve(sessions || {})));
  });
}

function storeDestroyAsync(store, sid) {
  return new Promise((resolve, reject) => {
    store.destroy(sid, (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * Révoque toutes les sessions actives d'un utilisateur dans le store (ex. après changement de mot de passe).
 * @param {number} userId
 * @param {object} [store]
 * @returns {Promise<number>} Nombre de sessions supprimées
 */
async function revokeUserSessions(userId, store = sessionStore) {
  if (!Number.isInteger(userId) || userId <= 0) {
    return 0;
  }

  if (typeof store.query === 'function' && store.options && store.options.schema) {
    const tableName = store.options.schema.tableName;
    const colId = store.options.schema.columnNames.session_id;
    const colData = store.options.schema.columnNames.data;

    const [rows] = await store.query('SELECT ??, ?? FROM ?? WHERE ?? LIKE ?', [
      colId,
      colData,
      tableName,
      colData,
      `%"userId":${userId}%`,
    ]);

    const idsToDelete = [];
    for (const row of rows) {
      try {
        const data = typeof row[colData] === 'string' ? JSON.parse(row[colData]) : row[colData];
        if (data && data.userId === userId) {
          idsToDelete.push(row[colId]);
        }
      } catch {
        // Ignore les entrées JSON invalides
      }
    }

    if (idsToDelete.length > 0) {
      await store.query('DELETE FROM ?? WHERE ?? IN (?)', [tableName, colId, idsToDelete]);
    }
    return idsToDelete.length;
  }

  const allSessions = await storeAllAsync(store);
  const matchingIds = Object.entries(allSessions)
    .filter(([, data]) => data && data.userId === userId)
    .map(([sid]) => sid);

  await Promise.all(matchingIds.map((sid) => storeDestroyAsync(store, sid)));
  return matchingIds.length;
}

module.exports = {
  SESSION_COOKIE_NAME,
  INACTIVITY_TIMEOUT_MS,
  ABSOLUTE_MAX_AGE_MS,
  sessionCookieOptions,
  sessionStore,
  sessionMiddleware,
  clearSessionCookie,
  enforceAbsoluteSessionTimeout,
  revokeUserSessions,
};
