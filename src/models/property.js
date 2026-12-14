const prisma = require('./prisma');

const USER_PUBLIC = { select: { id: true, email: true } };

/**
 * Liste paginée des biens. `scope` vient de accessPolicy (filtre par rôle),
 * `filters` de la recherche validée : tout passe dans la même clause where Prisma.
 */
async function list({ scope, filters = {}, orderBy, skip, take }) {
  const where = { AND: [scope, filters] };
  const [items, total] = await prisma.$transaction([
    prisma.property.findMany({
      where,
      orderBy,
      skip,
      take,
      include: { owner: USER_PUBLIC },
    }),
    prisma.property.count({ where }),
  ]);
  return { items, total };
}

/** Un bien, seulement s'il est dans le périmètre de l'utilisateur (sinon null -> 404). */
async function findInScope(id, scope) {
  return prisma.property.findFirst({
    where: { AND: [{ id }, scope] },
    include: {
      owner: USER_PUBLIC,
      manager: USER_PUBLIC,
      leases: {
        orderBy: { dateDebut: 'desc' },
        include: { tenant: USER_PUBLIC },
      },
    },
  });
}

async function create({ adresse, ville, type, loyer, ownerId, managerId }) {
  return prisma.property.create({
    data: { adresse, ville, type, loyer, ownerId, managerId, statut: 'LIBRE' },
  });
}

/** Mise à jour limitée aux champs du formulaire (le statut est géré par les contrats). */
async function update(id, { adresse, ville, type, loyer, ownerId }) {
  return prisma.property.update({
    where: { id },
    data: { adresse, ville, type, loyer, ownerId },
  });
}

async function countLeases(id) {
  return prisma.lease.count({ where: { propertyId: id } });
}

async function remove(id) {
  return prisma.property.delete({ where: { id } });
}

/** Propriétaires proposés dans le formulaire (et utilisés pour revérifier le choix). */
async function listOwners() {
  return prisma.user.findMany({
    where: { role: 'PROPRIETAIRE' },
    select: { id: true, email: true },
    orderBy: { email: 'asc' },
  });
}

async function isOwner(userId) {
  const user = await prisma.user.findFirst({
    where: { id: userId, role: 'PROPRIETAIRE' },
    select: { id: true },
  });
  return Boolean(user);
}

module.exports = {
  list,
  findInScope,
  create,
  update,
  countLeases,
  remove,
  listOwners,
  isOwner,
};
