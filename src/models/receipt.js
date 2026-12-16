const prisma = require('./prisma');
const { leaseScope } = require('../services/accessPolicy');

const PAYMENT_DETAILS = {
  lease: {
    include: {
      tenant: { select: { id: true, nom: true, email: true } },
      property: { select: { adresse: true, ville: true } },
    },
  },
};

async function listVisibleTo(user) {
  return prisma.receipt.findMany({
    where: { payment: { statut: 'PAYE', lease: leaseScope(user) } },
    orderBy: { createdAt: 'desc' },
    include: { payment: { include: PAYMENT_DETAILS } },
  });
}

async function findByIdInScope(user, receiptId) {
  return prisma.receipt.findFirst({
    where: {
      id: receiptId,
      payment: { statut: 'PAYE', lease: leaseScope(user) },
    },
    include: { payment: { include: PAYMENT_DETAILS } },
  });
}

module.exports = { listVisibleTo, findByIdInScope };
