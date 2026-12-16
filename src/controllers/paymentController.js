const { createHmac, timingSafeEqual } = require('crypto');
const env = require('../config/env');
const paymentModel = require('../models/payment');
const { PaymentError } = paymentModel;
const { flash } = require('../utils/format');
const mobileMoneySimulator = require('../services/mobileMoneySimulator');
const receiptService = require('../services/receipt');
const audit = require('../services/audit');

const PAYMENT_STATUSES = new Set(['PAYE', 'ECHEC']);
const WEBHOOK_MAX_AGE_MS = 5 * 60 * 1000;

function isValidWebhookSignature(timestamp, signature, rawBody) {
  if (
    typeof timestamp !== 'string' ||
    !/^\d{1,13}$/.test(timestamp) ||
    typeof signature !== 'string' ||
    !/^[\da-f]{64}$/i.test(signature) ||
    !Buffer.isBuffer(rawBody)
  ) {
    return false;
  }

  const expected = createHmac('sha256', env.WEBHOOK_SECRET)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest();
  const received = Buffer.from(signature, 'hex');
  return timingSafeEqual(expected, received);
}

function isTimestampRecent(timestamp) {
  const numericTimestamp = Number(timestamp);
  const timestampMs = numericTimestamp < 1e12 ? numericTimestamp * 1000 : numericTimestamp;
  return Number.isSafeInteger(timestampMs) && Math.abs(Date.now() - timestampMs) <= WEBHOOK_MAX_AGE_MS;
}

async function index(req, res) {
  const contrats = await paymentModel.listVisibleTo(req.user);
  const hasPendingPayment = contrats.some((contrat) =>
    contrat.payments.some((payment) => payment.statut === 'EN_ATTENTE')
  );
  return res.render('paiements/index', {
    title: 'Paiements — Gestion Locative',
    contrats,
    periodeCourante: paymentModel.currentPeriod(),
    canPay: req.user.role === 'LOCATAIRE',
    autoRefreshSeconds: hasPendingPayment ? 10 : null,
    message: flash(req.query),
  });
}

async function newPayment(req, res) {
  const rawLeaseId = req.query && req.query.leaseId;
  if (typeof rawLeaseId !== 'string' || !/^[1-9]\d{0,8}$/.test(rawLeaseId)) {
    return res.status(404).render('error', {
      title: 'Contrat introuvable',
      statusCode: 404,
      message: "Ce contrat n'existe pas ou vous n'y avez pas accès.",
    });
  }

  const contrats = await paymentModel.listVisibleTo(req.user);
  const contrat = contrats.find((item) => item.id === Number(rawLeaseId));
  if (!contrat || contrat.statut !== 'ACTIF') {
    return res.status(404).render('error', {
      title: 'Contrat introuvable',
      statusCode: 404,
      message: "Ce contrat n'existe pas ou vous n'y avez pas accès.",
    });
  }

  const pending = contrat.payments.some(
    (payment) => payment.periode === paymentModel.currentPeriod() && payment.statut === 'EN_ATTENTE'
  );
  return res.render('paiements/nouveau', {
    title: 'Nouveau paiement — Gestion Locative',
    contrat,
    periodeCourante: paymentModel.currentPeriod(),
    pending,
    autoRefreshSeconds: pending ? 10 : null,
  });
}

async function create(req, res) {
  const rawLeaseId = req.body && req.body.leaseId;
  if (typeof rawLeaseId !== 'string' || !/^[1-9]\d{0,8}$/.test(rawLeaseId)) {
    return res.status(400).render('error', {
      title: 'Demande de paiement invalide',
      statusCode: 400,
      message: 'Choisissez un contrat valide.',
    });
  }

  try {
    const payment = await paymentModel.createForTenant(req.user.id, Number(rawLeaseId));
    await audit.log(req, 'PAIEMENT_CREE', 'Payment', payment.id);
    await mobileMoneySimulator.initiate(payment);
    return res.redirect('/paiements?ok=paiement_initie');
  } catch (err) {
    if (!(err instanceof PaymentError)) throw err;
    return res.status(err.statusCode).render('error', {
      title: err.statusCode === 404 ? 'Contrat introuvable' : 'Paiement déjà en attente',
      statusCode: err.statusCode,
      message: err.message,
    });
  }
}

async function webhook(req, res) {
  const timestamp = req.get('X-Timestamp');
  const signature = req.get('X-Signature');
  const rawBody = req.body;

  if (!isValidWebhookSignature(timestamp, signature, rawBody)) {
    await audit.log(req, 'WEBHOOK_REJETE', 'Payment', null);
    return res.status(401).json({ error: 'Signature de notification invalide.' });
  }
  if (!isTimestampRecent(timestamp)) {
    await audit.log(req, 'WEBHOOK_REJETE', 'Payment', null);
    return res.status(401).json({ error: 'Horodatage de notification expiré.' });
  }

  let notification;
  try {
    notification = JSON.parse(rawBody.toString('utf8'));
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    await audit.log(req, 'WEBHOOK_REJETE', 'Payment', null);
    return res.status(400).json({ error: 'Notification de paiement invalide.' });
  }

  const { transactionId, montant, statut } = notification || {};
  if (
    typeof transactionId !== 'string' ||
    !transactionId ||
    typeof montant !== 'number' ||
    !Number.isFinite(montant) ||
    montant <= 0 ||
    !PAYMENT_STATUSES.has(statut)
  ) {
    await audit.log(req, 'WEBHOOK_REJETE', 'Payment', null);
    return res.status(400).json({ error: 'Notification de paiement invalide.' });
  }

  const payment = await paymentModel.findByTransactionId(transactionId);
  if (!payment) {
    await audit.log(req, 'WEBHOOK_REJETE', 'Payment', null);
    return res.status(404).json({ error: 'Transaction introuvable.' });
  }

  if (payment.statut !== 'EN_ATTENTE') {
    if (payment.statut === 'PAYE') {
      const receipt = await paymentModel.findOrCreateReceipt(payment.id);
      if (receipt) await receiptService.ensurePdf(receipt);
    }
    await audit.log(req, 'WEBHOOK_ACCEPTE', 'Payment', payment.id);
    return res.status(200).json({ ok: true });
  }

  if (Number(payment.montant) !== montant) {
    console.error(
      `[${new Date().toISOString()}] Montant webhook différent pour la transaction ${transactionId}: attendu ${payment.montant}, reçu ${montant}.`
    );
    await paymentModel.recordResult(payment, 'ECHEC');
    await audit.log(req, 'WEBHOOK_REJETE', 'Payment', payment.id);
    return res.status(200).json({ ok: true });
  }

  const result = await paymentModel.recordResult(payment, statut);
  if (statut === 'PAYE' && result.receipt) {
    await receiptService.ensurePdf(result.receipt);
  }
  await audit.log(req, 'WEBHOOK_ACCEPTE', 'Payment', payment.id);
  return res.status(200).json({ ok: true });
}

module.exports = { index, newPayment, create, webhook };
