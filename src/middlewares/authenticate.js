const userModel = require('../models/user');
const { clearSessionCookie } = require('../config/session');

function destroyInvalidSession(req, res, callback) {
  clearSessionCookie(res);
  if (req.session && typeof req.session.destroy === 'function') {
    return req.session.destroy(() => callback());
  }
  return callback();
}

/**
 * Middleware d'authentification :
 * - Vérifie la présence d'une session valide (sinon redirection vers /auth/login)
 * - Recharge l'utilisateur depuis la base (refuse si le compte n'existe plus)
 * - Place req.user = { id, role }
 */
async function authenticate(req, res, next) {
  try {
    if (!req.session || !Number.isInteger(req.session.userId) || req.session.userId <= 0) {
      return res.redirect('/auth/login');
    }

    const user = await userModel.findById(req.session.userId);
    if (!user) {
      return destroyInvalidSession(req, res, () => res.redirect('/auth/login'));
    }

    req.user = { id: user.id, role: user.role };
    req.session.role = user.role;
    res.locals.user = req.user;

    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = authenticate;
