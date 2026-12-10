/**
 * Middleware d'autorisation basé sur les rôles (RBAC).
 * Refuse par défaut (403) si req.user est absent ou si son rôle n'est pas autorisé.
 * @param {...(string|string[])} roles Rôles autorisés (ex: 'PROPRIETAIRE', 'GESTIONNAIRE')
 */
function authorize(...roles) {
  const allowedRoles = new Set(roles.flat().map((r) => String(r).toUpperCase()));

  return (req, res, next) => {
    if (!req.user || !req.user.role) {
      return res.status(403).render('error', {
        title: 'Accès refusé',
        statusCode: 403,
        message: "Vous n'avez pas les permissions nécessaires pour accéder à cette ressource.",
      });
    }

    const userRole = String(req.user.role).toUpperCase();
    if (!allowedRoles.has(userRole)) {
      return res.status(403).render('error', {
        title: 'Accès refusé',
        statusCode: 403,
        message: "Vous n'avez pas les permissions nécessaires pour accéder à cette ressource.",
      });
    }

    return next();
  };
}

module.exports = authorize;
