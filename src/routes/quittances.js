const express = require('express');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const receiptController = require('../controllers/receiptController');

const router = express.Router();
const access = [authenticate, authorize('LOCATAIRE', 'GESTIONNAIRE', 'PROPRIETAIRE')];

router.get('/', ...access, receiptController.index);
router.get('/:id/telecharger', ...access, receiptController.download);

module.exports = router;
