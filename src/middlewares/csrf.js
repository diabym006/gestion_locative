const cookieParser = require('cookie-parser');
const { doubleCsrf } = require('csrf-csrf');
const env = require('../config/env');

const DEFAULT_EXCLUDED_PATHS = ['/paiements/webhook'];

function normalizePath(req) {
  const raw = req.originalUrl || req.url || '';
  return raw.split('?')[0];
}

function getCsrfTokenFromBodyOrHeader(req) {
  if (req.body && typeof req.body._csrf === 'string') {
    return req.body._csrf;
  }
  return req.headers['x-csrf-token'];
}

/**
 * Construit le middleware de protection CSRF basé sur cookie-parser et csrf-csrf.
 * @param {{ excludedPaths?: string[] }} [options]
 */
function createCsrfProtection(options = {}) {
  const excludedPaths = new Set(options.excludedPaths || DEFAULT_EXCLUDED_PATHS);
  const isProd = env.NODE_ENV === 'production';

  const { doubleCsrfProtection, generateCsrfToken, invalidCsrfTokenError } = doubleCsrf({
    getSecret: () => env.SESSION_SECRET,
    getSessionIdentifier: (req) =>
      req.session && req.session.userId ? String(req.session.userId) : 'anonymous',
    cookieName: isProd ? '__Host-psifi.x-csrf-token' : 'gl_csrf',
    cookieOptions: {
      sameSite: 'lax',
      path: '/',
      secure: isProd,
      httpOnly: true,
    },
    getCsrfTokenFromRequest: getCsrfTokenFromBodyOrHeader,
    errorConfig: {
      statusCode: 403,
      message: 'Jeton CSRF invalide ou manquant.',
      code: 'EBADCSRFTOKEN',
    },
    skipCsrfProtection: (req) => excludedPaths.has(normalizePath(req)),
  });

  /**
   * Middleware combinant la vérification CSRF (sauf méthodes sûres et routes exclues)
   * et l'exposition de res.locals.csrfToken pour les vues EJS.
   */
  function csrfMiddleware(req, res, next) {
    if (excludedPaths.has(normalizePath(req))) {
      res.locals.csrfToken = null;
      return next();
    }

    return doubleCsrfProtection(req, res, (err) => {
      if (err) {
        return next(err);
      }
      res.locals.csrfToken = generateCsrfToken(req, res);
      return next();
    });
  }

  csrfMiddleware.invalidCsrfTokenError = invalidCsrfTokenError;
  return csrfMiddleware;
}

const cookieParserMiddleware = cookieParser();
const csrfProtection = createCsrfProtection();

module.exports = {
  cookieParserMiddleware,
  csrfProtection,
  createCsrfProtection,
};
