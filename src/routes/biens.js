const express = require('express');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');

const router = express.Router();

// TODO : Implémenter les routes de gestion des biens immobiliers (CRUD /biens)
router.get('/gestion', authenticate, authorize('GESTIONNAIRE'), (req, res) => {
  res.status(200).render('dashboard', {
    title: 'Gestion des biens — Gestion Locative',
  });
});

module.exports = router;
