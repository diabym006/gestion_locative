const express = require('express');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const auditController = require('../controllers/auditController');

const router = express.Router();

router.get('/', authenticate, authorize('GESTIONNAIRE'), auditController.index);

module.exports = router;
