const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query } = require('../config/db');

const SALT_ROUNDS = 10;

function signToken(user) {
  return jwt.sign({ userId: user.id, email: user.email }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
}

function emailTakenError() {
  const err = new Error('An account with that email already exists.');
  err.status = 409;
  return err;
}

async function signup(email, password) {
  // Stored lowercase and trimmed so " Test@X.com " can't become a second
  // account alongside "test@x.com".
  const normalizedEmail = String(email).trim().toLowerCase();

  const existing = await query('SELECT id FROM users WHERE email = ?', [normalizedEmail]);
  if (existing.length > 0) throw emailTakenError();

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  let result;
  try {
    result = await query('INSERT INTO users (email, password_hash) VALUES (?, ?)', [
      normalizedEmail,
      passwordHash,
    ]);
  } catch (err) {
    // Two simultaneous signups can both clear the check above before either
    // inserts. The UNIQUE index on users.email is what actually prevents the
    // duplicate; catching its error here just turns a confusing 500 into the
    // same "email already taken" message the user would otherwise have seen.
    if (err.code === 'ER_DUP_ENTRY') throw emailTakenError();
    throw err;
  }

  const user = { id: result.insertId, email: normalizedEmail };

  // Every user gets exactly one profile row (1:1), created up front so the
  // profile page always has a row to update rather than special-casing "first save".
  await query('INSERT INTO profiles (user_id) VALUES (?)', [user.id]);

  return { token: signToken(user), user };
}

async function login(email, password) {
  const normalizedEmail = String(email).trim().toLowerCase();

  const rows = await query('SELECT id, email, password_hash FROM users WHERE email = ?', [
    normalizedEmail,
  ]);

  // Same generic message whether the email is unknown or the password is wrong,
  // so the response can't be used to discover which emails have accounts.
  const invalid = new Error('Incorrect email or password.');
  invalid.status = 401;

  if (rows.length === 0) throw invalid;

  // Accounts created with LinkedIn have no password to check.
  if (!rows[0].password_hash) {
    const err = new Error('This account uses LinkedIn to sign in. Use "Continue with LinkedIn".');
    err.status = 401;
    throw err;
  }

  const matches = await bcrypt.compare(password, rows[0].password_hash);
  if (!matches) throw invalid;

  const user = { id: rows[0].id, email: rows[0].email };
  return { token: signToken(user), user };
}

// Signs in (or signs up) a LinkedIn member.
//
// Matched by LinkedIn's member id first. Otherwise an existing account with the
// same email is linked — but only when LinkedIn says that email is verified,
// or anyone could claim an account by putting its email on a LinkedIn profile.
// New accounts get their name and email pre-filled on the profile.
async function loginWithLinkedIn(member) {
  let rows = await query('SELECT id, email FROM users WHERE linkedin_sub = ?', [member.sub]);
  let isNew = false;

  if (rows.length === 0 && member.email && member.emailVerified) {
    rows = await query('SELECT id, email FROM users WHERE email = ?', [member.email]);
    if (rows.length) {
      await query('UPDATE users SET linkedin_sub = ? WHERE id = ?', [member.sub, rows[0].id]);
    }
  }

  if (rows.length === 0) {
    if (!member.email) {
      const err = new Error('LinkedIn did not share an email address, so an account could not be created.');
      err.status = 400;
      throw err;
    }
    try {
      const result = await query('INSERT INTO users (email, password_hash, linkedin_sub) VALUES (?, NULL, ?)', [
        member.email,
        member.sub,
      ]);
      rows = [{ id: result.insertId, email: member.email }];
      await query('INSERT INTO profiles (user_id, full_name, contact_email) VALUES (?, ?, ?)', [
        result.insertId,
        member.name || null,
        member.email,
      ]);
      isNew = true;
    } catch (err) {
      // Same email registered with a password, but LinkedIn has not verified it.
      if (err.code === 'ER_DUP_ENTRY') {
        const e = new Error('An account with this email already exists. Sign in with your password.');
        e.status = 409;
        throw e;
      }
      throw err;
    }
  } else {
    // Fill the name and email on an existing profile only where they are empty.
    await query(
      `UPDATE profiles SET full_name = COALESCE(NULLIF(full_name, ''), ?),
         contact_email = COALESCE(NULLIF(contact_email, ''), ?) WHERE user_id = ?`,
      [member.name || null, member.email || null, rows[0].id]
    );
  }

  const user = { id: rows[0].id, email: rows[0].email };
  return { token: signToken(user), user, isNew };
}

module.exports = { signup, login, loginWithLinkedIn };
