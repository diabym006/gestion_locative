const prisma = require('./prisma');

const USER_PUBLIC = { select: { id: true, email: true } };

/** Erreur métier affichée telle quelle à l'utilisateur (message sans détail technique). */
class LeaseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LeaseError';
  }
}

async function list(scope) {
  return prisma.lease.findMany({
    where: scope,
    orderBy: [{ statut: 'asc' }, { dateDebut: 'desc' }],
    include: {
      property: { select: { id: true, adresse: true, ville: true, ownerId: true, managerId: true } },
      tenant: USER_PUBLIC,
    },
  });
}

/** Un contrat, seulement s'il est dans le périmètre de l'utilisateur (sinon null -> 404). */
async function findInScope(id, scope) {
  return prisma.lease.findFirst({
    where: { AND: [{ id }, scope] },
    include: {
      property: { include: { owner: USER_PUBLIC } },
      tenant: USER_PUBLIC,
    },
  });
}

/**
 * Crée un contrat et passe le bien à LOUE, dans une seule transaction.
 * Le bien doit être géré par ce gestionnaire ET encore LIBRE : la mise à jour
 * conditionnelle (updateMany) empêche deux contrats actifs sur le même bien,
 * même si deux personnes valident en même temps.
 */
async function createForManager(managerId, { propertyId, tenantId, dateDebut, dateFin, loyer, caution }) {
  return prisma.$transaction(async (tx) => {
    const tenant = await tx.user.findFirst({ where: { id: tenantId, role: 'LOCATAIRE' }, select: { id: true } });
    if (!tenant) {
      throw new LeaseError('Le locataire choisi est invalide.');
    }

    const reserved = await tx.property.updateMany({
      where: { id: propertyId, managerId, statut: 'LIBRE' },
      data: { statut: 'LOUE' },
    });
    if (reserved.count !== 1) {
      throw new LeaseError("Ce bien n'est pas disponible (déjà loué ou non géré par vous).");
    }

    return tx.lease.create({
      data: { propertyId, tenantId, dateDebut, dateFin, loyer, caution, statut: 'ACTIF' },
    });
  });
}

/** Modifie les dates et montants d'un contrat (le bien et le locataire ne changent pas). */
async function update(id, { dateDebut, dateFin, loyer, caution }) {
  return prisma.lease.update({
    where: { id },
    data: { dateDebut, dateFin, loyer, caution },
  });
}

/** Termine un contrat actif et libère le bien. */
async function terminate(lease) {
  return prisma.$transaction(async (tx) => {
    const done = await tx.lease.updateMany({
      where: { id: lease.id, statut: 'ACTIF' },
      data: { statut: 'TERMINE' },
    });
    if (done.count !== 1) {
      throw new LeaseError('Ce contrat est déjà terminé.');
    }
    await tx.property.update({ where: { id: lease.propertyId }, data: { statut: 'LIBRE' } });
  });
}

/**
 * Supprime un contrat qui n'a aucun paiement (sinon on perdrait l'historique financier :
 * il faut alors le terminer). Libère le bien si le contrat était actif.
 */
async function remove(lease) {
  return prisma.$transaction(async (tx) => {
    const payments = await tx.payment.count({ where: { leaseId: lease.id } });
    if (payments > 0) {
      throw new LeaseError('Ce contrat a des paiements : terminez-le au lieu de le supprimer.');
    }
    await tx.lease.delete({ where: { id: lease.id } });
    if (lease.statut === 'ACTIF') {
      await tx.property.update({ where: { id: lease.propertyId }, data: { statut: 'LIBRE' } });
    }
  });
}

/** Biens que ce gestionnaire peut louer : les siens, encore LIBRES. */
async function listAvailableProperties(managerId) {
  return prisma.property.findMany({
    where: { managerId, statut: 'LIBRE' },
    select: { id: true, adresse: true, ville: true, loyer: true },
    orderBy: { adresse: 'asc' },
  });
}

async function listTenants() {
  return prisma.user.findMany({
    where: { role: 'LOCATAIRE' },
    select: { id: true, email: true },
    orderBy: { email: 'asc' },
  });
}

module.exports = {
  LeaseError,
  list,
  findInScope,
  createForManager,
  update,
  terminate,
  remove,
  listAvailableProperties,
  listTenants,
};
