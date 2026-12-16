const audit = require('../services/audit');

async function index(req, res) {
  const evenements = await audit.listRecent();
  return res.render('audit/index', {
    title: 'Journaux d’audit — Gestion Locative',
    evenements,
  });
}

module.exports = { index };
