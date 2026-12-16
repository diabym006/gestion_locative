const path = require('path');
const express = require('express');
const helmet = require('helmet');
const methodOverride = require('method-override');

const env = require('./config/env');
const {
  sessionMiddleware,
  enforceAbsoluteSessionTimeout,
} = require('./config/session');
const { cookieParserMiddleware, csrfProtection } = require('./middlewares/csrf');
const { generalLimiter, webhookLimiter } = require('./middlewares/rateLimit');
const authenticate = require('./middlewares/authenticate');
const paymentController = require('./controllers/paymentController');

const authRouter = require('./routes/auth');
const biensRouter = require('./routes/biens');
const contratsRouter = require('./routes/contrats');
const paiementsRouter = require('./routes/paiements');
const quittancesRouter = require('./routes/quittances');
const auditRouter = require('./routes/audit');

const app = express();

app.disable('x-powered-by');

if (env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// Moteur de templates EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Sécurité HTTP avec Content Security Policy stricte (aucun script/style inline)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: env.NODE_ENV === 'production' ? [] : null,
      },
    },
  })
);

// Fichiers statiques (CSS, images, scripts externes servis depuis 'self')
app.use(express.static(path.join(__dirname, 'public')));

// Limitation générale du débit de requêtes par IP
app.use(generalLimiter);

// Le webhook est authentifié par signature et ne dépend ni de la session ni du CSRF.
app.post(
  '/paiements/webhook',
  webhookLimiter,
  express.raw({ type: 'application/json', limit: '10kb' }),
  paymentController.webhook
);

// Parsing des formulaires HTML avec limite de taille
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// Support des méthodes PUT / PATCH / DELETE depuis les formulaires HTML
app.use(methodOverride('_method'));
app.use(
  methodOverride((req) => {
    if (req.body && typeof req.body === 'object' && '_method' in req.body) {
      const method = req.body._method;
      delete req.body._method;
      return method;
    }
    return undefined;
  })
);

// Gestion des sessions (store MySQL via express-mysql-session, inactivité 30 min, max absolu 8 h)
app.use(sessionMiddleware);
app.use(enforceAbsoluteSessionTimeout);

// Cookies et protection CSRF (cookie-parser doit être monté après express-session)
app.use(cookieParserMiddleware);

// Expose l'utilisateur courant avant le middleware CSRF pour lier le jeton à la session
app.use((req, res, next) => {
  res.locals.user =
    req.session && req.session.userId
      ? { id: req.session.userId, role: req.session.role }
      : null;
  res.locals.csrfToken = null;
  next();
});

// Protection CSRF globale (exclut /paiements/webhook, expose res.locals.csrfToken)
app.use(csrfProtection);

// Page d'accueil
app.get('/', (req, res) => {
  res.render('home', {
    title: 'Accueil — Gestion Locative',
  });
});

// Tableau de bord protégé (liens adaptés au rôle)
app.get('/dashboard', authenticate, (req, res) => {
  res.render('dashboard', {
    title: 'Tableau de bord — Gestion Locative',
  });
});

// Montage des routeurs applicatifs
app.use('/auth', authRouter);
app.use('/biens', biensRouter);
app.use('/contrats', contratsRouter);
app.use('/paiements', paiementsRouter);
app.use('/quittances', quittancesRouter);
app.use('/audit', auditRouter);

// Gestionnaire 404 (route non trouvée)
app.use((req, res) => {
  res.status(404).render('error', {
    title: 'Page introuvable',
    statusCode: 404,
    message: 'La page demandée est introuvable.',
  });
});

// Middleware d'erreurs central (aucun détail technique exposé à l'utilisateur)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const rawStatus = err.statusCode || err.status;
  const statusCode = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;

  if (env.NODE_ENV !== 'test') {
    console.error(`[${new Date().toISOString()}] Erreur ${statusCode}:`, err.message);
  }

  let message;
  if (err.code === 'EBADCSRFTOKEN') {
    message = 'Requête refusée : jeton de sécurité CSRF invalide ou expiré.';
  } else if (statusCode >= 500) {
    message = 'Une erreur interne est survenue. Veuillez réessayer ultérieurement.';
  } else {
    message = err.publicMessage || 'La requête n’a pas pu être traitée.';
  }

  res.status(statusCode).render('error', {
    title: statusCode >= 500 ? 'Erreur serveur' : 'Erreur',
    statusCode,
    message,
  });
});

if (require.main === module) {
  app.listen(env.PORT, () => {
    console.log(`Serveur Gestion Locative démarré sur http://localhost:${env.PORT} (${env.NODE_ENV})`);
  });
}

module.exports = app;
