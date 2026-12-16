const receiptModel = require('../models/receipt');
const receiptService = require('../services/receipt');
const audit = require('../services/audit');
const format = require('../utils/format');

async function index(req, res) {
  const quittances = await receiptModel.listVisibleTo(req.user);
  return res.render('quittances/index', {
    title: 'Quittances — Gestion Locative',
    quittances,
    format,
  });
}

function notFound(res) {
  return res.status(404).render('error', {
    title: 'Quittance introuvable',
    statusCode: 404,
    message: 'Cette quittance est introuvable ou vous n’y avez pas accès.',
  });
}

async function download(req, res, next) {
  if (!/^[1-9]\d{0,8}$/.test(String(req.params.id))) return notFound(res);

  const receiptId = Number(req.params.id);
  const receipt = await receiptModel.findByIdInScope(req.user, receiptId);
  if (!receipt) {
    return notFound(res);
  }

  try {
    const filePath = await receiptService.ensurePdf(receipt);
    await audit.log(req, 'QUITTANCE_TELECHARGEE', 'Receipt', receipt.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="quittance-${receipt.id}.pdf"`);
    return res.sendFile(filePath, (err) => {
      if (!err) return;
      if (res.headersSent) return next(err);
      if (err.status === 404) return notFound(res);
      return next(err);
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { index, download };
