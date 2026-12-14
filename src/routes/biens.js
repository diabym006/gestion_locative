const express = require('express');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const validate = require('../middlewares/validate');
const controller = require('../controllers/propertyController');
const { propertySchema, propertyQuerySchema } = require('../validators/propertySchemas');
const format = require('../utils/format');

const router = express.Router();

// La protection CSRF est appliquée globalement dans app.js (PUT et DELETE compris).
const lecture = [authenticate, authorize('GESTIONNAIRE', 'PROPRIETAIRE')];
const gestion = [authenticate, authorize('GESTIONNAIRE')];

// Fonctions d'affichage (montants, dates, statuts) disponibles dans les vues.
router.use((req, res, next) => {
  res.locals.fmt = format;
  next();
});

// Ancien lien du menu gestionnaire : on redirige vers la liste.
router.get('/gestion', ...gestion, (req, res) => res.redirect('/biens'));

router.get('/', ...lecture, validate(propertyQuerySchema, 'query'), controller.index);

router.get('/nouveau', ...gestion, controller.prepareCreateForm, controller.newForm);
router.post(
  '/',
  ...gestion,
  controller.prepareCreateForm,
  validate(propertySchema, 'body', { view: 'biens/form', title: 'Nouveau bien — Gestion Locative' }),
  controller.create
);

router.get('/:id', ...lecture, controller.show);

router.get('/:id/modifier', ...gestion, controller.loadEditableProperty, controller.prepareEditForm, controller.edit);
router.put(
  '/:id',
  ...gestion,
  controller.loadEditableProperty,
  controller.prepareEditForm,
  validate(propertySchema, 'body', { view: 'biens/form', title: 'Modifier le bien — Gestion Locative' }),
  controller.update
);

// La page /supprimer ne fait qu'afficher la confirmation ; la suppression passe par DELETE.
router.get('/:id/supprimer', ...gestion, controller.loadEditableProperty, controller.confirmDelete);
router.delete('/:id', ...gestion, controller.loadEditableProperty, controller.destroy);

module.exports = router;
