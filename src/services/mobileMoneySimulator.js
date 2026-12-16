const http = require('http');
const { createHmac } = require('crypto');
const env = require('../config/env');

const WEBHOOK_DELAY_MS = 3000;

function sendWebhook(payment) {
  const payload = {
    transactionId: payment.transactionId,
    montant: Number(payment.montant),
    statut: 'PAYE',
  };
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const signature = createHmac('sha256', env.WEBHOOK_SECRET)
    .update(`${timestamp}.${body}`)
    .digest('hex');

  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: '127.0.0.1',
        port: env.PORT,
        path: '/paiements/webhook',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'X-Timestamp': timestamp,
          'X-Signature': signature,
        },
      },
      (response) => {
        response.resume();
        response.on('end', () => {
          if (response.statusCode >= 200 && response.statusCode < 300) {
            resolve();
          } else {
            reject(new Error(`Le webhook de paiement a répondu avec le statut HTTP ${response.statusCode}.`));
          }
        });
      }
    );

    request.setTimeout(5000, () => {
      request.destroy(new Error('Délai dépassé lors de l’envoi du webhook de paiement.'));
    });
    request.on('error', reject);
    request.end(body);
  });
}

function initiate(payment) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      sendWebhook(payment).then(resolve, reject);
    }, WEBHOOK_DELAY_MS);
  });
}

module.exports = { initiate };
