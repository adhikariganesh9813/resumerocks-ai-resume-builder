const crypto = require('crypto');
const authService = require('../services/auth.service');
const linkedin = require('../services/linkedin.service');
const migrations = require('../config/migrate');

const STATE_COOKIE = 'resumerocks_li_state';

function validateCredentials(email, password) {
  if (!email || !password) {
    const err = new Error('Email and password are required.');
    err.status = 400;
    throw err;
  }
  if (String(password).length < 8) {
    const err = new Error('Password must be at least 8 characters.');
    err.status = 400;
    throw err;
  }
}

async function signup(req, res, next) {
  try {
    const { email, password } = req.body;
    validateCredentials(email, password);
    const result = await authService.signup(email, password);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      const err = new Error('Email and password are required.');
      err.status = 400;
      throw err;
    }
    const result = await authService.login(email, password);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

function me(req, res) {
  res.json({ user: { id: req.user.userId, email: req.user.email } });
}

// Tells the homepage which sign-in buttons to show.
function providers(req, res) {
  res.json({ linkedin: linkedin.isConfigured() && migrations.state.linkedinReady });
}

function readCookie(req, name) {
  const match = (req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : '';
}

function stateCookie(req, value, maxAge) {
  const secure = (req.headers['x-forwarded-proto'] || req.protocol) === 'https' ? '; Secure' : '';
  return `${STATE_COOKIE}=${value}; Path=/api/auth/linkedin; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function backToHome(res, message) {
  res.redirect(`/?auth_error=${encodeURIComponent(message)}`);
}

// Step 1: send the browser to LinkedIn's consent screen. The random state is
// kept in a short-lived cookie and must come back unchanged (CSRF protection).
function linkedinStart(req, res) {
  if (!linkedin.isConfigured() || !migrations.state.linkedinReady) {
    return backToHome(res, 'Sign in with LinkedIn is not available right now.');
  }
  const state = crypto.randomBytes(24).toString('hex');
  res.setHeader('Set-Cookie', stateCookie(req, state, 600));
  res.redirect(linkedin.authorizeUrl({ state, redirect: linkedin.redirectUri(req) }));
}

// Step 2: LinkedIn sends the browser back here with a one-time code.
async function linkedinCallback(req, res) {
  const expected = readCookie(req, STATE_COOKIE);
  res.setHeader('Set-Cookie', stateCookie(req, '', 0));

  if (req.query.error) {
    return backToHome(res, req.query.error === 'user_cancelled_login' || req.query.error === 'user_cancelled_authorize'
      ? 'LinkedIn sign-in was cancelled.'
      : 'LinkedIn sign-in did not complete.');
  }
  const { code, state } = req.query;
  if (!code || !state || !expected || state !== expected) {
    return backToHome(res, 'LinkedIn sign-in expired. Please try again.');
  }

  try {
    const member = await linkedin.memberFromCode({ code: String(code), redirect: linkedin.redirectUri(req) });
    const { token, isNew } = await authService.loginWithLinkedIn(member);
    // The token travels in the URL fragment, which browsers never send to a
    // server, so it stays out of access logs and Referer headers.
    res.redirect(`/auth-callback.html#token=${encodeURIComponent(token)}${isNew ? '&new=1' : ''}`);
  } catch (err) {
    console.error('LinkedIn sign-in failed:', err.message);
    backToHome(res, err.status && err.status < 500 ? err.message : 'LinkedIn sign-in failed. Please try again.');
  }
}

module.exports = { signup, login, me, providers, linkedinStart, linkedinCallback };
