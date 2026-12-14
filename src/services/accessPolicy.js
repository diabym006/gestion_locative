/**
 * Politique d'accès aux biens et aux contrats (anti-IDOR).
 *
 * Le rôle ne suffit pas : on vérifie aussi que la ressource appartient à l'utilisateur.
 * - Les fonctions *Scope renvoient une clause `where` Prisma : le filtre est appliqué
 *   DANS la requête SQL, jamais après coup en JavaScript.
 * - Les fonctions can* servent aux vues (afficher ou non un bouton) et aux contrôles
 *   ponctuels ; les droits restent toujours vérifiés côté serveur.
 * - Refus par défaut : un rôle inconnu ne voit rien.
 */

const AUCUN = { id: -1 }; // clause qui ne correspond à aucune ligne

/** Biens visibles : le gestionnaire voit ceux qu'il gère, le propriétaire les siens. */
function propertyScope(user) {
  if (!user) return AUCUN;
  switch (user.role) {
    case 'GESTIONNAIRE':
      return { managerId: user.id };
    case 'PROPRIETAIRE':
      return { ownerId: user.id };
    default:
      return AUCUN;
  }
}

/** Biens modifiables : uniquement ceux gérés par le gestionnaire connecté. */
function propertyEditScope(user) {
  return user && user.role === 'GESTIONNAIRE' ? { managerId: user.id } : AUCUN;
}

/** Contrats visibles : selon le bien (gestionnaire, propriétaire) ou le locataire. */
function leaseScope(user) {
  if (!user) return AUCUN;
  switch (user.role) {
    case 'GESTIONNAIRE':
      return { property: { managerId: user.id } };
    case 'PROPRIETAIRE':
      return { property: { ownerId: user.id } };
    case 'LOCATAIRE':
      return { tenantId: user.id };
    default:
      return AUCUN;
  }
}

/** Contrats modifiables : uniquement ceux des biens gérés par le gestionnaire connecté. */
function leaseEditScope(user) {
  return user && user.role === 'GESTIONNAIRE' ? { property: { managerId: user.id } } : AUCUN;
}

function canViewProperty(user, property) {
  if (!user || !property) return false;
  return (
    (user.role === 'GESTIONNAIRE' && property.managerId === user.id) ||
    (user.role === 'PROPRIETAIRE' && property.ownerId === user.id)
  );
}

function canEditProperty(user, property) {
  return Boolean(user && property && user.role === 'GESTIONNAIRE' && property.managerId === user.id);
}

function canViewLease(user, lease) {
  if (!user || !lease || !lease.property) return false;
  return (
    (user.role === 'LOCATAIRE' && lease.tenantId === user.id) ||
    canViewProperty(user, lease.property)
  );
}

function canEditLease(user, lease) {
  return Boolean(lease && canEditProperty(user, lease.property));
}

module.exports = {
  propertyScope,
  propertyEditScope,
  leaseScope,
  leaseEditScope,
  canViewProperty,
  canEditProperty,
  canViewLease,
  canEditLease,
};
