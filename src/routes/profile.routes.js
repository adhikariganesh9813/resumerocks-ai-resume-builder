const express = require('express');
const profileController = require('../controllers/profile.controller');
const { requireAuth } = require('../middleware/auth.middleware');
const { rateLimit } = require('../middleware/rateLimit.middleware');

const router = express.Router();

// Files stay in memory: they are parsed once and discarded, never written to
// disk. multer is loaded on first use so that, if a deploy ever skipped
// installing it, only importing breaks — never the whole site.
let upload = null;
function getUpload() {
  if (!upload) {
    const multer = require('multer');
    upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
  }
  return upload;
}

// multer reports an oversized file as an error object; turn it into a message.
function acceptUpload(req, res, next) {
  let middleware;
  try {
    middleware = getUpload().single('file');
  } catch (err) {
    console.error('Upload support unavailable:', err.message);
    const e = new Error('Importing is temporarily unavailable.');
    e.status = 503;
    e.expose = true;
    return next(e);
  }
  middleware(req, res, (err) => {
    if (!err) return next();
    const e = new Error(
      err.code === 'LIMIT_FILE_SIZE' ? 'That file is larger than 10 MB.' : 'The upload could not be read.'
    );
    e.status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    next(e);
  });
}

router.get('/', requireAuth, profileController.getProfile);
router.put('/', requireAuth, profileController.saveProfile);
router.post(
  '/import',
  requireAuth,
  rateLimit({ windowMs: 60 * 60 * 1000, max: 15, message: 'Too many imports in the last hour. Try again later.' }),
  acceptUpload,
  profileController.importProfile
);

module.exports = router;
