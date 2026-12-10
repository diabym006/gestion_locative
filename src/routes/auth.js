const express = require('express');
const authController = require('../controllers/authController');
const { loginLimiter } = require('../middlewares/rateLimit');

const router = express.Router();

router.get('/register', authController.showRegister);
router.post('/register', authController.register);

router.get('/login', authController.showLogin);
router.post('/login', loginLimiter, authController.login);

router.post('/logout', authController.logout);

module.exports = router;
