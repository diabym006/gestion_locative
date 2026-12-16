const { z } = require('zod');
const env = require('../config/env');
const { clearSessionCookie } = require('../config/session');
const PasswordHasher = require('../services/PasswordHasher');
const userModel = require('../models/user');
const audit = require('../services/audit');

const passwordHasher = new PasswordHasher({ iterations: env.PBKDF2_ITERATIONS });

const INVALID_CREDENTIALS_MESSAGE = 'Email ou mot de passe incorrect.';

const registerSchema = z.object({
  nom: z
    .string({ error: 'Le nom est requis.' })
    .trim()
    .min(2, 'Le nom doit contenir au moins 2 caractères.')
    .max(191, 'Le nom ne doit pas dépasser 191 caractères.'),
  email: z
    .string({ error: "L'adresse email est requise." })
    .trim()
    .toLowerCase()
    .email('Veuillez saisir une adresse email valide.')
    .max(191, "L'adresse email ne doit pas dépasser 191 caractères."),
  password: z
    .string({ error: 'Le mot de passe est requis.' })
    .min(12, 'Le mot de passe doit contenir au moins 12 caractères.')
    .max(128, 'Le mot de passe ne doit pas dépasser 128 caractères.'),
});

const loginSchema = z.object({
  email: z
    .string({ error: "L'adresse email est requise." })
    .trim()
    .toLowerCase()
    .email('Veuillez saisir une adresse email valide.')
    .max(191, "L'adresse email ne doit pas dépasser 191 caractères."),
  password: z
    .string({ error: 'Le mot de passe est requis.' })
    .min(1, 'Le mot de passe est requis.')
    .max(128, 'Le mot de passe ne doit pas dépasser 128 caractères.'),
});

function establishSession(req, user) {
  return new Promise((resolve, reject) => {
    if (!req.session) {
      return resolve();
    }

    const populateAndSave = () => {
      req.session.userId = user.id;
      req.session.role = user.role;
      req.session.createdAt = Date.now();

      if (typeof req.session.save === 'function') {
        req.session.save((err) => (err ? reject(err) : resolve()));
      } else {
        resolve();
      }
    };

    if (typeof req.session.regenerate === 'function') {
      req.session.regenerate((err) => {
        if (err) {
          return reject(err);
        }
        return populateAndSave();
      });
    } else {
      populateAndSave();
    }
  });
}

function showRegister(req, res) {
  res.render('auth/register', {
    title: 'Inscription — Gestion Locative',
    errors: [],
    email: '',
  });
}

async function register(req, res, next) {
  try {
    const parsed = registerSchema.safeParse({
      nom: req.body?.nom,
      email: req.body?.email,
      password: req.body?.password,
    });

    const submittedEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';

    if (!parsed.success) {
      const errors = parsed.error.issues.map((issue) => issue.message);
      return res.status(400).render('auth/register', {
        title: 'Inscription — Gestion Locative',
        errors,
        nom: typeof req.body?.nom === 'string' ? req.body.nom.trim() : '',
        email: submittedEmail,
      });
    }

    const { nom, email, password } = parsed.data;

    const existing = await userModel.findByEmail(email);
    if (existing) {
      return res.status(409).render('auth/register', {
        title: 'Inscription — Gestion Locative',
        errors: ["Impossible de finaliser l'inscription avec cette adresse email."],
        nom,
        email,
      });
    }

    const passwordHash = await passwordHasher.hash(password);

    // Le rôle est toujours forcé côté serveur à LOCATAIRE (jamais lu depuis req.body)
    await userModel.create({
      nom,
      email,
      passwordHash,
      role: 'LOCATAIRE',
    });

    return res.redirect('/auth/login?registered=1');
  } catch (err) {
    if (err && err.code === 'P2002') {
      return res.status(409).render('auth/register', {
        title: 'Inscription — Gestion Locative',
        errors: ["Impossible de finaliser l'inscription avec cette adresse email."],
        nom: typeof req.body?.nom === 'string' ? req.body.nom.trim() : '',
        email: typeof req.body?.email === 'string' ? req.body.email.trim() : '',
      });
    }
    return next(err);
  }
}

function showLogin(req, res) {
  const registered = req.query?.registered === '1';
  res.render('auth/login', {
    title: 'Connexion — Gestion Locative',
    error: null,
    success: registered ? 'Compte créé avec succès. Vous pouvez vous connecter.' : null,
    email: '',
  });
}

async function login(req, res, next) {
  try {
    const parsed = loginSchema.safeParse({
      email: req.body?.email,
      password: req.body?.password,
    });

    const submittedEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';

    if (!parsed.success) {
      req.auditUserId = null;
      await audit.log(req, 'CONNEXION_ECHOUEE', 'User', null);
      return res.status(400).render('auth/login', {
        title: 'Connexion — Gestion Locative',
        error: INVALID_CREDENTIALS_MESSAGE,
        success: null,
        email: submittedEmail,
      });
    }

    const { email, password } = parsed.data;
    const user = await userModel.findByEmail(email);

    if (!user) {
      // Calcul factice pour éviter la fuite d'information par analyse temporelle
      await passwordHasher.verifyDummy(password);
      req.auditUserId = null;
      await audit.log(req, 'CONNEXION_ECHOUEE', 'User', null);
      return res.status(401).render('auth/login', {
        title: 'Connexion — Gestion Locative',
        error: INVALID_CREDENTIALS_MESSAGE,
        success: null,
        email,
      });
    }

    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      await passwordHasher.verifyDummy(password);
      req.auditUserId = user.id;
      await audit.log(req, 'CONNEXION_ECHOUEE', 'User', user.id);
      return res.status(423).render('auth/login', {
        title: 'Connexion — Gestion Locative',
        error:
          'Compte temporairement verrouillé suite à plusieurs tentatives échouées. Veuillez réessayer dans 15 minutes.',
        success: null,
        email,
      });
    }

    const isValid = await passwordHasher.verify(password, user.passwordHash);
    if (!isValid) {
      const updated = await userModel.recordFailedLogin(user.id);
      const isNowLocked = updated && updated.lockedUntil && updated.lockedUntil > new Date();
      req.auditUserId = user.id;
      await audit.log(req, 'CONNEXION_ECHOUEE', 'User', user.id);

      return res.status(isNowLocked ? 423 : 401).render('auth/login', {
        title: 'Connexion — Gestion Locative',
        error: isNowLocked
          ? 'Compte temporairement verrouillé pour 15 minutes suite à 5 tentatives échouées.'
          : INVALID_CREDENTIALS_MESSAGE,
        success: null,
        email,
      });
    }

    if (user.failedLogins > 0 || user.lockedUntil) {
      await userModel.resetFailedLogins(user.id);
    }

    if (passwordHasher.needsRehash(user.passwordHash)) {
      const upgradedHash = await passwordHasher.hash(password);
      await userModel.updatePasswordHash(user.id, upgradedHash);
    }

    await establishSession(req, user);
    req.auditUserId = user.id;
    await audit.log(req, 'CONNEXION_REUSSIE', 'User', user.id);

    return res.redirect('/dashboard');
  } catch (err) {
    return next(err);
  }
}

function logout(req, res, next) {
  if (!req.session || typeof req.session.destroy !== 'function') {
    clearSessionCookie(res);
    return res.redirect('/');
  }
  return req.session.destroy((err) => {
    clearSessionCookie(res);
    if (err) {
      return next(err);
    }
    return res.redirect('/');
  });
}

module.exports = {
  showRegister,
  register,
  showLogin,
  login,
  logout,
};
