const rateLimit = require('express-rate-limit');

/**
 * Limiteur strict pour POST /auth/login : 10 requêtes par fenêtre de 15 minutes par IP.
 */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).render('error', {
      title: 'Trop de tentatives',
      statusCode: 429,
      message: 'Trop de tentatives de connexion depuis cette adresse IP. Veuillez réessayer dans 15 minutes.',
    });
  },
});

/**
 * Limiteur général plus souple pour protéger l'ensemble de l'application contre les abus.
 */
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).render('error', {
      title: 'Trop de requêtes',
      statusCode: 429,
      message: 'Vous avez effectué trop de requêtes. Veuillez patienter quelques instants.',
    });
  },
});

module.exports = {
  loginLimiter,
  generalLimiter,
};
