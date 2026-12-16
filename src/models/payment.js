const prisma = require('./prisma');
const { randomUUID } = require('crypto');
const { leaseScope } = require('../services/accessPolicy');

class PaymentError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.name = 'PaymentError';
    this.statusCode = statusCode;
  }
}

function currentPeriod(date = new Date()) {
  return date.toISOString().slice(0, 7);
}

async function listVisibleTo(user) {
  return prisma.lease.findMany({
    where: leaseScope(user),
    orderBy: { dateDebut: 'desc' },
    include: {
      property: { select: { adresse: true, ville: true } },
      payments: { orderBy: { createdAt: 'desc' }, include: { receipt: true } },
    },
  });
}

async function createForTenant(tenantId, leaseId, now = new Date()) {
  const periode = currentPeriod(now);

  return prisma.$transaction(async (tx) => {
    // Serialize payment creation for the same lease, including concurrent requests.
    await tx.$queryRaw`SELECT id FROM Lease WHERE id = ${leaseId} AND tenantId = ${tenantId} FOR UPDATE`;

    const lease = await tx.lease.findFirst({
      where: { id: leaseId, tenantId, statut: 'ACTIF' },
    });
    if (!lease) {
      throw new PaymentError("Ce contrat n'existe pas ou vous n'y avez pas accès.", 404);
    }

    const existingPayment = await tx.payment.findFirst({
      where: {
        leaseId,
        periode,
        OR: [{ statut: 'EN_ATTENTE' }, { statut: 'PAYE' }],
      },
    });
    if (existingPayment) {
      const message =
        existingPayment.statut === 'PAYE'
          ? 'Un paiement a déjà été effectué pour ce contrat et cette période.'
          : 'Un paiement est déjà en attente pour ce contrat et cette période.';
      throw new PaymentError(message, 409);
    }

    return tx.payment.create({
      data: {
        leaseId,
        montant: lease.loyer,
        periode,
        statut: 'EN_ATTENTE',
        transactionId: randomUUID(),
      },
    });
  });
}

async function findByTransactionId(transactionId) {
  return prisma.payment.findFirst({ where: { transactionId } });
}

async function recordResult(payment, statut) {
  return prisma.$transaction(async (tx) => {
    const result = await tx.payment.updateMany({
      where: { id: payment.id, statut: 'EN_ATTENTE' },
      data: {
        statut,
        paidAt: statut === 'PAYE' ? new Date() : null,
      },
    });

    if (result.count !== 1 || statut !== 'PAYE') return result;

    const receipt = await ensureReceipt(tx, payment.id);
    return { ...result, receipt };
  });
}

async function ensureReceipt(tx, paymentId) {
  const payment = await tx.payment.findFirst({
    where: { id: paymentId, statut: 'PAYE' },
  });
  if (!payment) return null;

  return tx.receipt.upsert({
    where: { paymentId },
    create: {
      paymentId,
      numero: `Q-${new Date().getUTCFullYear()}-${randomUUID()}`,
    },
    update: {},
    include: { payment: { include: { lease: { include: { tenant: true, property: true } } } } },
  });
}

async function findOrCreateReceipt(paymentId) {
  return prisma.$transaction((tx) => ensureReceipt(tx, paymentId));
}

module.exports = {
  PaymentError,
  currentPeriod,
  listVisibleTo,
  createForTenant,
  findByTransactionId,
  recordResult,
  findOrCreateReceipt,
};
