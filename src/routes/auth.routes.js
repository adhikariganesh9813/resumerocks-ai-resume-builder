const express = require('express');
const authController = require('../controllers/auth.controller');
const { requireAuth } = require('../middleware/auth.middleware');

const router = express.Router();

router.post('/signup', authController.signup);
router.post('/login', authController.login);
router.get('/me', requireAuth, authController.me);
router.get('/providers', authController.providers);
router.get('/linkedin', authController.linkedinStart);
router.get('/linkedin/callback', authController.linkedinCallback);

module.exports = router;
