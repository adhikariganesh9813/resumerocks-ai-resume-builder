const profileService = require('../services/profile.service');
const importService = require('../services/import.service');

async function getProfile(req, res, next) {
  try {
    const profile = await profileService.getProfile(req.user.userId);
    res.json(profile);
  } catch (err) {
    next(err);
  }
}

async function saveProfile(req, res, next) {
  try {
    const profile = await profileService.saveProfile(req.user.userId, req.body);
    res.json(profile);
  } catch (err) {
    next(err);
  }
}

// Returns a profile built from an upload or pasted text. Does not save: the
// page merges it into the form for the user to review first.
async function importProfile(req, res, next) {
  try {
    const result = req.file
      ? await importService.fromFile(req.file)
      : await importService.fromText(req.body && req.body.text);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

module.exports = { getProfile, saveProfile, importProfile };
