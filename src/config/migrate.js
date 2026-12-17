// Small, idempotent schema upgrades applied at startup.
//
// Each step checks information_schema first and only alters what is missing,
// so it is safe on every restart and on a database where the matching SQL file
// in db/migrations/ was already run by hand. A failure is logged, never fatal:
// the app keeps serving, and only the feature that needs the change turns off.

const { query } = require('./db');

const state = { linkedinReady: false, sectionsReady: false, ran: false };

async function columnInfo(table, column) {
  const rows = await query(
    `SELECT IS_NULLABLE AS nullable, DATA_TYPE AS type FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  return rows[0] || null;
}

async function step(name, fn) {
  try {
    await fn();
    return true;
  } catch (err) {
    console.error(`Migration "${name}" failed:`, err.message);
    return false;
  }
}

async function ensureSchema() {
  // 001 — education.completed (db/migrations/001_education_completed.sql)
  await step('education.completed', async () => {
    if (!(await columnInfo('education', 'completed'))) {
      await query('ALTER TABLE education ADD COLUMN completed TINYINT(1) NOT NULL DEFAULT 0 AFTER end_date');
    }
  });

  // 002 — Sign in with LinkedIn (db/migrations/002_linkedin_login.sql)
  const passwordOptional = await step('users.password_hash nullable', async () => {
    const col = await columnInfo('users', 'password_hash');
    if (col && col.nullable === 'NO') {
      await query('ALTER TABLE users MODIFY password_hash VARCHAR(255) NULL');
    }
  });
  const linkedinColumn = await step('users.linkedin_sub', async () => {
    if (!(await columnInfo('users', 'linkedin_sub'))) {
      await query('ALTER TABLE users ADD COLUMN linkedin_sub VARCHAR(100) NULL UNIQUE AFTER password_hash');
    }
  });

  state.linkedinReady = passwordOptional && linkedinColumn;

  // 003 - resumes for every background (db/migrations/003_flexible_sections.sql)
  const fs = require('fs');
  const path = require('path');
  const sql = fs.readFileSync(path.join(__dirname, '../../db/migrations/003_flexible_sections.sql'), 'utf8');
  const createTables = sql
    .split(';')
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter((s) => /^CREATE TABLE/i.test(s));

  const freeCategories = await step('skills.category free text', async () => {
    const col = await columnInfo('skills', 'category');
    if (col && col.type === 'enum') await query('ALTER TABLE skills MODIFY category VARCHAR(100) NOT NULL');
  });
  const skillsTitle = await step('profiles.skills_title', async () => {
    if (!(await columnInfo('profiles', 'skills_title'))) {
      await query('ALTER TABLE profiles ADD COLUMN skills_title VARCHAR(50) NULL AFTER summary');
    }
  });
  const website = await step('profiles.website_url', async () => {
    if (!(await columnInfo('profiles', 'website_url'))) {
      await query('ALTER TABLE profiles ADD COLUMN website_url VARCHAR(255) NULL AFTER github_url');
    }
  });
  const tables = await step('leadership, awards and research tables', async () => {
    for (const statement of createTables) await query(statement);
  });

  state.sectionsReady = freeCategories && skillsTitle && website && tables;
  state.ran = true;
}

module.exports = { ensureSchema, state };
