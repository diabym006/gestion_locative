const fs = require('fs');
const path = require('path');
const format = require('../utils/format');

const RECEIPTS_DIRECTORY =
  process.env.RECEIPTS_DIRECTORY || path.join(process.cwd(), 'storage', 'receipts');

function receiptFilePath(receiptId) {
  if (!Number.isSafeInteger(receiptId) || receiptId <= 0) {
    throw new TypeError('Identifiant de quittance invalide.');
  }
  return path.join(RECEIPTS_DIRECTORY, `${receiptId}.pdf`);
}

function generatePdf(receipt) {
  const PDFDocument = require('pdfkit');
  const filePath = receiptFilePath(receipt.id);
  const { payment } = receipt;

  return fs.promises.mkdir(RECEIPTS_DIRECTORY, { recursive: true }).then(
    () =>
      new Promise((resolve, reject) => {
        const document = new PDFDocument({ margin: 50 });
        const output = fs.createWriteStream(filePath);
        output.once('finish', () => resolve(filePath));
        output.once('error', reject);
        document.once('error', reject);
        document.pipe(output);
        document.fontSize(20).text('Quittance de loyer', { align: 'center' });
        document.moveDown();
        document.fontSize(12);
        document.text(`Numéro : ${receipt.numero}`);
        document.text(`Locataire : ${payment.lease.tenant.nom || payment.lease.tenant.email}`);
        document.text(`Bien : ${payment.lease.property.adresse}, ${payment.lease.property.ville}`);
        document.text(`Période : ${payment.periode}`);
        document.text(`Montant payé : ${format.montant(payment.montant)}`);
        document.text(`Date du paiement : ${format.date(payment.paidAt)}`);
        document.end();
      })
  );
}

async function ensurePdf(receipt) {
  const filePath = receiptFilePath(receipt.id);
  try {
    await fs.promises.access(filePath, fs.constants.R_OK);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    await generatePdf(receipt);
  }
  return filePath;
}

module.exports = { generatePdf, ensurePdf, receiptFilePath };
