const express = require('express');
const generationController = require('../controllers/generation.controller');
const { requireAuth } = require('../middleware/auth.middleware');
const { rateLimit } = require('../middleware/rateLimit.middleware');

const router = express.Router();

router.use(requireAuth);

router.post(
  '/',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 40, message: 'Too many generations in the last hour. Try again later.' }),
  generationController.generate
);
router.get('/', generationController.list);
router.get('/:id', generationController.getOne);
router.delete('/:id', generationController.remove);
router.post(
  '/:id/score',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 40, message: 'Too many score checks in the last hour. Try again later.' }),
  generationController.rescore
);
// doc: resume | cover, format: pdf | docx
router.get('/:id/download/:doc/:format', generationController.download);

module.exports = router;
