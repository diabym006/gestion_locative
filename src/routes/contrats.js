const express = require('express');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const validate = require('../middlewares/validate');
const controller = require('../controllers/leaseController');
const { leaseCreateSchema, leaseUpdateSchema } = require('../validators/leaseSchemas');
const format = require('../utils/format');

const router = express.Router();

// La protection CSRF est appliquée globalement dans app.js (PUT et DELETE compris).
const lecture = [authenticate, authorize('GESTIONNAIRE', 'PROPRIETAIRE', 'LOCATAIRE')];
const gestion = [authenticate, authorize('GESTIONNAIRE')];

router.use((req, res, next) => {
  res.locals.fmt = format;
  next();
});

router.get('/', ...lecture, controller.index);

router.get('/nouveau', ...gestion, controller.prepareCreateForm, controller.newForm);
router.post(
  '/',
  ...gestion,
  controller.prepareCreateForm,
  validate(leaseCreateSchema, 'body', { view: 'contrats/form', title: 'Nouveau contrat — Gestion Locative' }),
  controller.create
);

router.get('/:id', ...lecture, controller.show);

router.get('/:id/modifier', ...gestion, controller.loadEditableLease, controller.prepareEditForm, controller.edit);
router.put(
  '/:id',
  ...gestion,
  controller.loadEditableLease,
  controller.prepareEditForm,
  validate(leaseUpdateSchema, 'body', { view: 'contrats/form', title: 'Modifier le contrat — Gestion Locative' }),
  controller.update
);

router.post('/:id/terminer', ...gestion, controller.loadEditableLease, controller.terminate);

router.get('/:id/supprimer', ...gestion, controller.loadEditableLease, controller.confirmDelete);
router.delete('/:id', ...gestion, controller.loadEditableLease, controller.destroy);

module.exports = router;
