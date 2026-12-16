const express = require('express');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const paymentController = require('../controllers/paymentController');
const format = require('../utils/format');

const router = express.Router();

router.use((req, res, next) => {
  res.locals.fmt = format;
  next();
});

router.get('/nouveau', authenticate, authorize('LOCATAIRE'), paymentController.newPayment);
router.get('/', authenticate, authorize('LOCATAIRE', 'GESTIONNAIRE', 'PROPRIETAIRE'), paymentController.index);
router.post('/', authenticate, authorize('LOCATAIRE'), paymentController.create);

module.exports = router;
