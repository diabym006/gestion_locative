const path = require('path');
const express = require('express');
const helmet = require('helmet');
const methodOverride = require('method-override');

const env = require('./config/env');

const authRouter = require('./routes/auth');
const biensRouter = require('./routes/biens');
const contratsRouter = require('./routes/contrats');
const paiementsRouter = require('./routes/paiements');
const quittancesRouter = require('./routes/quittances');

const app = express();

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

// ============================================================================
// TODO (Personne 1) : Configuration des sessions et de la protection CSRF
// ----------------------------------------------------------------------------
// Insérer ici dans l'ordre :
//   1. cookie-parser (ex: app.use(cookieParser()))
//   2. express-session + express-mysql-session (secret: env.SESSION_SECRET,
//      cookie httpOnly, sameSite: 'lax', secure: env.NODE_ENV === 'production')
//   3. csrf-csrf (doubleCsrf) — penser à traiter les routes webhook hors CSRF
//   4. Middleware exposant req.session.user et csrfToken dans res.locals
// ============================================================================

// Valeurs par défaut dans res.locals tant que les sessions/CSRF ne sont pas branchés
app.use((req, res, next) => {
  res.locals.user = (req.session && req.session.user) || null;
  res.locals.csrfToken = res.locals.csrfToken || null;
  next();
});

// Page d'accueil
app.get('/', (req, res) => {
  res.render('home', {
    title: 'Accueil — Gestion Locative',
  });
});

// Montage des routeurs applicatifs
app.use('/auth', authRouter);
app.use('/biens', biensRouter);
app.use('/contrats', contratsRouter);
app.use('/paiements', paiementsRouter);
app.use('/quittances', quittancesRouter);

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

  const message =
    statusCode >= 500
      ? 'Une erreur interne est survenue. Veuillez réessayer ultérieurement.'
      : err.publicMessage || 'La requête n’a pas pu être traitée.';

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
