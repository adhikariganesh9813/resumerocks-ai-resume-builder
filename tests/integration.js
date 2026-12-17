// End-to-end API test against a real MySQL/MariaDB database, with the AI
// provider and LinkedIn replaced by in-process fakes (no network, no cost).
//
//   DB_HOST=... DB_USER=... DB_PASSWORD=... DB_NAME=<empty test db> npm run test:integration
//
// Never point this at the production database: it creates and deletes users.
require('dotenv').config({ quiet: true });
const assert = require('node:assert/strict');
const PDFDocument = require('pdfkit');
const { Document, Packer, Paragraph } = require('docx');
const { linkedinZip } = require('./fixtures');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-secret';
process.env.DEEPSEEK_API_KEY = 'test-key';
process.env.DEEPSEEK_BASE_URL = 'https://fake-deepseek.test';
process.env.LINKEDIN_CLIENT_ID = 'cid';
process.env.LINKEDIN_CLIENT_SECRET = 'csecret';
delete process.env.APP_URL;

const realFetch = global.fetch;
const calls = { resume: 0, retries: 0, extract: 0, letter: 0, score: 0 };
let scoreMode = 'ok';
const linkedinMember = { sub: 'li-123', name: 'Lin Kedin', email: 'lin@example.com', email_verified: true };

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function between(text, start, end) {
  const a = text.indexOf(start);
  const b = text.indexOf(end, a + start.length);
  return text.slice(a + start.length, b).trim();
}

function fakeModel(system, user) {
  if (system.includes('You extract structured resume data')) {
    calls.extract += 1;
    const text = between(user, '=== TEXT ===', '=== END TEXT ===');
    return {
      personalInfo: { fullName: 'Pat Example', email: 'pat@example.com', linkedin: 'linkedin.com/in/patexample' },
      summary: 'Engineer who builds data tools.',
      skills: { programmingLanguages: ['Python', 'Rust'], frameworksTools: ['Airflow'] },
      experience: [
        { company: 'Acme Corp', title: 'Software Engineer', startDate: 'January 2022', endDate: 'Present', bullets: ['Built the billing service.'] },
        // Not in the text: must be dropped by grounding.
        { company: 'Google', title: 'Staff Engineer', bullets: ['Led everything.'] },
      ],
      education: [{ institution: 'State University', degree: 'B.S. Computer Science', endDate: '2021', completed: true }],
      languages: [{ name: 'Spanish', proficiency: 'Limited working proficiency' }],
      _sourceHadRust: /rust/i.test(text),
    };
  }

  if (system.includes('expert resume writer')) {
    const isRetry = user.includes('YOUR PREVIOUS ATTEMPT FAILED');
    if (isRetry) calls.retries += 1;
    else calls.resume += 1;
    const profile = JSON.parse(between(user, '=== CANDIDATE PROFILE (the only facts you may use) ===', '\n\n==='));
    const isMax = user.startsWith('MODE: MAX MATCH');
    // First Max attempt plays safe and copies everything, to exercise the retry.
    const lazy = isMax && !isRetry;
    const rewrite = (b) =>
      lazy ? b.text : isMax ? `Delivered analytics stakeholder outcomes by ${b.text.split(' ').slice(0, 2).join(' ').toLowerCase()} work` : b.text.replace(/^Responsible for writing/, 'Wrote');
    return {
      summary: lazy || !isMax ? profile.summary : 'Software Engineer \u2014 focused on SQL data pipelines and Python automation.',
      skills: isMax
        ? { categories: [{ name: 'Frameworks/Tools', items: ['Airflow', 'Kubernetes'] }, { name: 'Programming Languages', items: ['SQL', 'Python'] }] }
        : profile.skills,
      experience: profile.experience.map((e) => ({
        index: e.index,
        bullets: (isMax ? e.bullets.slice().reverse().slice(0, Math.max(2, Math.ceil(e.bullets.length / 2))) : e.bullets).map((b) => ({ from: b.from, text: rewrite(b) })),
      })),
      projects: profile.projects
        .map((p) => ({ index: p.index, include: !isMax || p.index === 1, technologies: p.technologies, bullets: p.bullets.map((b) => ({ from: b.from, text: rewrite(b) })) }))
        .reverse(),
      coursework: isMax ? ['Databases'] : profile.coursework,
      certifications: profile.certifications,
      keywordsUsed: ['SQL', 'Python'],
      keywordsMissing: ['Kubernetes'],
    };
  }

  if (system.includes('experienced recruiter screening')) {
    calls.score += 1;
    assert.ok(user.includes('=== JOB POSTING ===') && user.includes('=== RESUME TO SCORE ==='), 'score prompt has both parts');
    if (scoreMode === 'fail') throw new Error('score service down');
    if (scoreMode === 'garbage') return { skills: 'lots' };
    return { skills: 8, experience: 7.3, education: 12, keywords: 6, strengths: ['Python and SQL pipelines \u2014 match the core duties.'], gaps: ['No Kubernetes shown.'], verdict: 'Strong fit \u2013 add Kubernetes if you have it.' };
  }

  if (system.includes('cover letters')) {
    calls.letter += 1;
    assert.ok(user.includes('GAPS - DO NOT CLAIM'), 'cover letter receives the gaps list');
    return { companyName: 'DataCo', roleTitle: 'Data Engineer', greeting: 'Dear Hiring Manager,', paragraphs: ['One \u2014 with a long dash.', 'Two \u2013 and another.', 'Three.', 'Four.'], closing: 'Sincerely,' };
  }
  throw new Error('Unexpected prompt');
}

global.fetch = async (url, options = {}) => {
  const u = String(url);
  if (u.startsWith('https://fake-deepseek.test')) {
    const body = JSON.parse(options.body);
    const result = fakeModel(body.messages[0].content, body.messages[1].content);
    return json({ choices: [{ message: { content: JSON.stringify(result) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  }
  if (u === 'https://www.linkedin.com/oauth/v2/accessToken') {
    const form = new URLSearchParams(options.body.toString());
    if (form.get('code') !== 'good-code') return json({ error: 'invalid_grant' }, 400);
    assert.match(form.get('redirect_uri'), /\/api\/auth\/linkedin\/callback$/);
    return json({ access_token: 'li-token', expires_in: 3600 });
  }
  if (u === 'https://api.linkedin.com/v2/userinfo') return json(linkedinMember);
  return realFetch(url, options);
};

const app = require('../src/app');
const { ensureSchema, state } = require('../src/config/migrate');
const { query, pool } = require('../src/config/db');

let base;
async function call(method, path, { token, body, form, headers = {}, redirect = 'follow' } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    h['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await realFetch(base + path, { method, headers: h, body: payload, redirect });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : await res.arrayBuffer();
  return { status: res.status, data, headers: res.headers };
}

function pdfBuffer(lines) {
  return new Promise((resolve) => {
    const doc = new PDFDocument();
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    lines.forEach((l) => doc.text(l));
    doc.end();
  });
}

function fileForm(buffer, name, type) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type }), name);
  return form;
}

const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
  } catch (err) {
    results.push(['FAIL', name, err.message]);
  }
}

(async () => {
  // Fresh tables for the test users.
  await query("DELETE FROM users WHERE email LIKE '%@example.com'");

  // Simulate a database created from the OLD schema, to prove the migration.
  const old = await query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='linkedin_sub'");
  if (old.length) await query('ALTER TABLE users DROP COLUMN linkedin_sub');
  await query('ALTER TABLE users MODIFY password_hash VARCHAR(255) NOT NULL');

  const server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;

  await step('providers: LinkedIn hidden before migration', async () => {
    const r = await call('GET', '/api/auth/providers');
    assert.equal(r.data.linkedin, false);
  });

  await step('startup migration upgrades the old schema (twice, idempotent)', async () => {
    await ensureSchema();
    await ensureSchema();
    assert.equal(state.linkedinReady, true);
    const cols = await query("SELECT COLUMN_NAME, IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='users'");
    assert.ok(cols.find((c) => c.COLUMN_NAME === 'linkedin_sub'));
    assert.equal(cols.find((c) => c.COLUMN_NAME === 'password_hash').IS_NULLABLE, 'YES');
    assert.equal((await call('GET', '/api/auth/providers')).data.linkedin, true);
  });

  let token;
  await step('signup / login / me', async () => {
    const s = await call('POST', '/api/auth/signup', { body: { email: 'pw@example.com', password: 'password123' } });
    assert.equal(s.status, 201);
    const l = await call('POST', '/api/auth/login', { body: { email: 'PW@example.com', password: 'password123' } });
    assert.equal(l.status, 200);
    token = l.data.token;
    assert.equal((await call('GET', '/api/auth/me', { token })).data.user.email, 'pw@example.com');
    assert.equal((await call('POST', '/api/auth/login', { body: { email: 'pw@example.com', password: 'wrong-pass' } })).status, 401);
  });

  let liToken;
  await step('LinkedIn: start redirects to LinkedIn with state cookie', async () => {
    const r = await call('GET', '/api/auth/linkedin', { redirect: 'manual', headers: { 'X-Forwarded-Proto': 'https' } });
    assert.equal(r.status, 302);
    const loc = new URL(r.headers.get('location'));
    assert.equal(loc.origin + loc.pathname, 'https://www.linkedin.com/oauth/v2/authorization');
    assert.equal(loc.searchParams.get('scope'), 'openid profile email');
    assert.match(loc.searchParams.get('redirect_uri'), /^https:\/\/127\.0\.0\.1:\d+\/api\/auth\/linkedin\/callback$/);
    const cookie = r.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    const stateValue = loc.searchParams.get('state');
    assert.ok(cookie.includes(stateValue));

    // Wrong state is rejected.
    const bad = await call('GET', `/api/auth/linkedin/callback?code=good-code&state=nope`, {
      redirect: 'manual',
      headers: { Cookie: `resumerocks_li_state=${stateValue}` },
    });
    assert.match(bad.headers.get('location'), /auth_error=/);

    // Correct state creates the account and pre-fills the profile.
    const ok = await call('GET', `/api/auth/linkedin/callback?code=good-code&state=${stateValue}`, {
      redirect: 'manual',
      headers: { Cookie: `resumerocks_li_state=${stateValue}` },
    });
    const target = ok.headers.get('location');
    assert.match(target, /^\/auth-callback\.html#token=.+&new=1$/);
    liToken = decodeURIComponent(target.match(/token=([^&]+)/)[1]);
    const profile = await call('GET', '/api/profile', { token: liToken });
    assert.equal(profile.data.personalInfo.fullName, 'Lin Kedin');
    assert.equal(profile.data.personalInfo.email, 'lin@example.com');
  });

  await step('LinkedIn: second sign-in finds the same account; cancel and bad code handled', async () => {
    const start = await call('GET', '/api/auth/linkedin', { redirect: 'manual' });
    const s = new URL(start.headers.get('location')).searchParams.get('state');
    const again = await call('GET', `/api/auth/linkedin/callback?code=good-code&state=${s}`, {
      redirect: 'manual',
      headers: { Cookie: `resumerocks_li_state=${s}` },
    });
    assert.doesNotMatch(again.headers.get('location'), /new=1/);
    const users = await query("SELECT id FROM users WHERE email = 'lin@example.com'");
    assert.equal(users.length, 1);

    const cancel = await call('GET', '/api/auth/linkedin/callback?error=user_cancelled_login', { redirect: 'manual' });
    assert.match(decodeURIComponent(cancel.headers.get('location')), /cancelled/);

    const start2 = await call('GET', '/api/auth/linkedin', { redirect: 'manual' });
    const s2 = new URL(start2.headers.get('location')).searchParams.get('state');
    const badCode = await call('GET', `/api/auth/linkedin/callback?code=bad&state=${s2}`, {
      redirect: 'manual',
      headers: { Cookie: `resumerocks_li_state=${s2}` },
    });
    assert.match(decodeURIComponent(badCode.headers.get('location')), /LinkedIn sign-in failed/);
  });

  await step('LinkedIn-only account cannot use password login (clear message)', async () => {
    const r = await call('POST', '/api/auth/login', { body: { email: 'lin@example.com', password: 'whatever1' } });
    assert.equal(r.status, 401);
    assert.match(r.data.error, /LinkedIn/);
  });

  await step('LinkedIn verified email links to an existing password account; unverified does not', async () => {
    const signInAs = async (member) => {
      Object.assign(linkedinMember, member);
      const start = await call('GET', '/api/auth/linkedin', { redirect: 'manual' });
      const s = new URL(start.headers.get('location')).searchParams.get('state');
      return (await call('GET', `/api/auth/linkedin/callback?code=good-code&state=${s}`, {
        redirect: 'manual',
        headers: { Cookie: `resumerocks_li_state=${s}` },
      })).headers.get('location');
    };
    const unverified = await signInAs({ sub: 'li-999', email: 'pw@example.com', email_verified: false, name: 'X' });
    assert.match(decodeURIComponent(unverified), /already exists/);
    const verified = await signInAs({ sub: 'li-456', email: 'pw@example.com', email_verified: true, name: 'P W' });
    assert.match(verified, /^\/auth-callback\.html#token=/);
    const rows = await query("SELECT linkedin_sub FROM users WHERE email='pw@example.com'");
    assert.equal(rows[0].linkedin_sub, 'li-456');
  });

  await step('profile save sanitizes input', async () => {
    const r = await call('PUT', '/api/profile', {
      token,
      body: {
        personalInfo: { fullName: '  Jane   Doe ', email: 'jane@example.com', phone: '9'.repeat(70) },
        summary: 'Software Engineer with 2 years of experience in C# and SQL Server.',
        skills: { categories: [{ name: 'Programming Languages', items: ['Python', 'SQL', 'python'] }, { name: 'Frameworks/Tools', items: ['Airflow', 'Git'] }] },
        education: [{ institution: '', degree: '' }, { institution: 'Texas Tech University', degree: 'M.S. CS', endDate: 'December 2026', completed: true }],
        experience: [
          { company: 'Acme', title: 'Software Engineer', startDate: 'Sep 2023', endDate: 'Aug 2025', bullets: ['Responsible for writing SQL reports for finance.', 'Built FedEx integration cutting manual work by 60%.', 'Organised team events.', 'Tuned SQL Server queries, reducing run time by 35%.'] },
          { company: '', title: '', bullets: [] },
        ],
        projects: [{ name: 'Focus App', technologies: ['Python'], bullets: ['Desktop focus timer.'] }, { name: 'Warehouse ETL', technologies: ['Python', 'SQL'], bullets: ['ETL from CSV to MySQL.'] }],
        coursework: ['Databases', 'Statistics'],
        certifications: [{ name: 'IBM Data Engineering', issuer: 'Coursera' }],
        languages: [{ name: 'Japanese', proficiency: 'Business' }],
      },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.personalInfo.fullName, 'Jane Doe');
    assert.equal(r.data.personalInfo.phone.length, 50);
    assert.equal(r.data.education.length, 1);
    assert.equal(r.data.experience.length, 1);
    assert.deepEqual(r.data.skills.categories[0].items, ['Python', 'SQL']);
  });

  await step('import: LinkedIn data archive (.zip)', async () => {
    const r = await call('POST', '/api/profile/import', { token, form: fileForm(linkedinZip(), 'Basic_LinkedInDataExport.zip', 'application/zip') });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.source, 'linkedin_zip');
    assert.equal(r.data.counts.experience, 2);
    assert.equal(r.data.profile.personalInfo.fullName, 'Jane Doe');
  });

  await step('import: LinkedIn profile PDF (AI extraction, grounded)', async () => {
    const pdf = await pdfBuffer(['Contact', 'www.linkedin.com/in/patexample (LinkedIn)', 'Top Skills', 'Python', 'Airflow', 'Pat Example', 'Engineer who builds data tools.', 'Experience', 'Acme Corp', 'Software Engineer', 'January 2022 - Present', 'Built the billing service.', 'Education', 'State University', 'B.S. Computer Science', 'Languages: Spanish', 'Page 1 of 1']);
    const r = await call('POST', '/api/profile/import', { token, form: fileForm(pdf, 'Profile.pdf', 'application/pdf') });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.source, 'linkedin_pdf');
    assert.deepEqual(r.data.profile.experience.map((e) => e.company), ['Acme Corp'], 'Google dropped by grounding');
    assert.deepEqual(r.data.profile.skills.categories[0].items, ['Python'], 'Rust dropped by grounding');
    assert.equal(r.data.profile.languages[0].proficiency, 'Intermediate');
    // The import never saves.
    const saved = await call('GET', '/api/profile', { token });
    assert.equal(saved.data.personalInfo.fullName, 'Jane Doe');
  });

  await step('import: resume .docx and pasted text', async () => {
    const doc = new Document({ sections: [{ children: ['Pat Example', 'Software Engineer at Acme Corp, January 2022 - Present', 'Built the billing service.', 'Skills: Python, Airflow', 'State University — B.S. Computer Science'].map((t) => new Paragraph(t)) }] });
    const buf = await Packer.toBuffer(doc);
    const r = await call('POST', '/api/profile/import', { token, form: fileForm(buf, 'resume.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.source, 'resume_docx');
    const t = await call('POST', '/api/profile/import', { token, body: { text: 'Pat Example. Software Engineer at Acme Corp since January 2022. Built the billing service. Python, Airflow. State University B.S. Computer Science.' } });
    assert.equal(t.status, 200);
    assert.equal(t.data.source, 'text');
  });

  await step('import: rejects bad input with clear messages', async () => {
    const tooShort = await call('POST', '/api/profile/import', { token, body: { text: 'hi' } });
    assert.equal(tooShort.status, 400);
    const png = await call('POST', '/api/profile/import', { token, form: fileForm(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), 'photo.png', 'image/png') });
    assert.equal(png.status, 415);
    const big = await call('POST', '/api/profile/import', { token, form: fileForm(Buffer.alloc(11 * 1024 * 1024, 1), 'big.pdf', 'application/pdf') });
    assert.equal(big.status, 413);
    const blankPdf = await call('POST', '/api/profile/import', { token, form: fileForm(await pdfBuffer(['']), 'scan.pdf', 'application/pdf') });
    assert.equal(blankPdf.status, 422);
    assert.match(blankPdf.data.error, /scanned/);
    const otherZip = new (require('adm-zip'))();
    otherZip.addFile('a.txt', Buffer.from('x'));
    const z = await call('POST', '/api/profile/import', { token, form: fileForm(otherZip.toBuffer(), 'a.zip', 'application/zip') });
    assert.equal(z.status, 400);
    assert.match(z.data.error, /LinkedIn data export/);
    const anon = await call('POST', '/api/profile/import', { body: { text: 'x'.repeat(100) } });
    assert.equal(anon.status, 401);
  });

  const JD = 'Data Engineer at DataCo. Build ETL pipelines in Python and SQL, orchestrate with Airflow, deploy on Kubernetes. Work with stakeholders on analytics.';
  let basicId;
  let maxId;
  await step('generate: Basic Match polishes without tailoring', async () => {
    const r = await call('POST', '/api/generate', { token, body: { jobDescription: JD, resumeType: 'basic_match' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    basicId = r.data.id;
    const exp = r.data.resume.experience[0];
    assert.equal(exp.bullets.length, 4, 'all bullets kept');
    assert.equal(exp.bullets[0], 'Wrote SQL reports for finance.');
    assert.equal(exp.sources, undefined, 'bookkeeping stripped');
    assert.equal(r.data.resume.projects.length, 2);
    assert.deepEqual(r.data.resume.skills.categories[1].items, ['Airflow', 'Git']);
    assert.deepEqual(r.data.resume.keywordsUsed, []);
  });

  await step('generate: Max Match tailors, re-ranks, trims, retries a lazy first attempt', async () => {
    const before = calls.retries;
    const r = await call('POST', '/api/generate', { token, body: { jobDescription: JD, resumeType: 'max_match' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    maxId = r.data.id;
    assert.equal(calls.retries, before + 1, 'lazy copy triggered exactly one retry');
    const exp = r.data.resume.experience[0];
    assert.equal(exp.bullets.length, 2, 'trimmed to the minimum');
    assert.match(exp.bullets[0], /^Delivered analytics stakeholder outcomes by tuned sql/, 'most relevant (last) bullet first');
    assert.deepEqual(r.data.resume.projects.map((p) => p.name), ['Warehouse ETL']);
    assert.deepEqual(r.data.resume.skills.categories[0].items, ['SQL', 'Python']);
    assert.deepEqual(r.data.resume.skills.categories[1].items, ['Airflow']);
    assert.deepEqual(r.data.resume.coursework, ['Databases']);
    assert.match(r.data.resume.summary, /SQL data pipelines/);
    assert.ok(r.data.html.includes('Delivered analytics stakeholder outcomes'));
  });

  await step('generate: rejects retired and invalid types', async () => {
    for (const t of ['natural', 'ultra_match', 'nope']) {
      const r = await call('POST', '/api/generate', { token, body: { jobDescription: JD, resumeType: t } });
      assert.equal(r.status, 400);
    }
  });

  await step('generation list, fetch, and all 4 downloads', async () => {
    const list = await call('GET', '/api/generate', { token });
    assert.deepEqual(list.data.slice(0, 2).map((g) => g.id), [maxId, basicId]);
    for (const id of [basicId, maxId]) {
      for (const path of ['resume/pdf', 'resume/docx', 'cover/pdf', 'cover/docx']) {
        const d = await call('GET', `/api/generate/${id}/download/${path}`, { token });
        assert.equal(d.status, 200, path);
        const head = Buffer.from(d.data).slice(0, 4).toString('latin1');
        assert.ok(path.endsWith('pdf') ? head === '%PDF' : head.startsWith('PK'), `${path} format`);
      }
    }
    const other = await call('GET', `/api/generate/${maxId}`, { token: liToken });
    assert.equal(other.status, 404, 'another user cannot read it');
  });

  await step('match score: computed, stored, listed, clean', async () => {
    const g = await call('GET', `/api/generate/${basicId}`, { token });
    const r = g.data.matchReport;
    // experience 7.3 rounds to 7.5, education 12 clamps to 10:
    // 8*.35 + 7.5*.35 + 10*.1 + 6*.2 = 7.625 -> 7.6
    assert.deepEqual(r.breakdown, { skills: 8, experience: 7.5, education: 10, keywords: 6 });
    assert.equal(r.overall, 7.6);
    assert.equal(r.label, 'Strong match');
    assert.equal(g.data.matchScore, 7.6);
    assert.ok(!/[\u2013\u2014]/.test(JSON.stringify(r)), 'no long dashes in the report');
    const list = await call('GET', '/api/generate', { token });
    assert.equal(list.data.find((x) => x.id === basicId).matchScore, 7.6);
    assert.ok(!('matchReport' in g.data.resume), 'report kept out of the resume object');
  });

  await step('match score: failure never blocks generation; can score again', async () => {
    const jd = 'Data Engineer at DataCo. Python, SQL, Airflow, Kubernetes. Build pipelines and dashboards for analysts.';
    for (const mode of ['fail', 'garbage']) {
      scoreMode = mode;
      const g = await call('POST', '/api/generate', { token, body: { jobDescription: jd, resumeType: 'basic_match' } });
      assert.equal(g.status, 201, `${mode}: still generated`);
      assert.equal(g.data.matchReport, null, `${mode}: no report`);
      const read = await call('GET', `/api/generate/${g.data.id}`, { token });
      assert.equal(read.data.matchScore, null);
      scoreMode = 'ok';
      assert.equal((await call('POST', `/api/generate/${g.data.id}/score`, { token, body: { jobDescription: 'short' } })).status, 400);
      assert.equal((await call('POST', `/api/generate/${g.data.id}/score`, { token: liToken, body: { jobDescription: jd } })).status, 404, 'other user');
      const again = await call('POST', `/api/generate/${g.data.id}/score`, { token, body: { jobDescription: jd } });
      assert.equal(again.status, 200);
      assert.equal(again.data.matchReport.overall, 7.6);
      const after = await call('GET', `/api/generate/${g.data.id}`, { token });
      assert.equal(after.data.matchScore, 7.6);
      assert.ok(after.data.coverLetter && after.data.resume.summary, 'documents untouched by re-scoring');
      await call('DELETE', `/api/generate/${g.data.id}`, { token });
    }
  });

  await step('generated resume and cover letter contain no long dashes', async () => {
    for (const id of [basicId, maxId]) {
      const g = await call('GET', `/api/generate/${id}`, { token });
      assert.ok(!/[\u2012-\u2015]/.test(JSON.stringify(g.data)), `generation ${id} has a long dash`);
    }
    const g = await call('GET', `/api/generate/${maxId}`, { token });
    assert.ok(g.data.coverLetter.paragraphs[0].startsWith('One, with a long dash'), g.data.coverLetter.paragraphs[0]);
    // Saved before this rule existed: still shown without long dashes.
    const r = await query("SELECT id FROM profiles WHERE user_id = (SELECT id FROM users WHERE email='pw@example.com')");
    const legacy = { personalInfo: { fullName: 'Jane Doe' }, summary: 'Engineer \u2014 builds data tools.', skills: { categories: [] }, education: [], certifications: [], coursework: [], experience: [{ company: 'Acme', title: 'Engineer', startDate: 'Jan 2020', endDate: 'Present', bullets: ['Cut costs \u2014 by 20%.'] }], projects: [], languages: [], coverLetter: { greeting: 'Dear Hiring Manager,', paragraphs: ['I build tools \u2013 fast.'], closing: 'Sincerely,' } };
    const ins = await query("INSERT INTO generations (user_id, profile_id, resume_type, generated_json) VALUES ((SELECT id FROM users WHERE email='pw@example.com'), ?, 'max_match', ?)", [r[0].id, JSON.stringify(legacy)]);
    const old = await call('GET', `/api/generate/${ins.insertId}`, { token });
    assert.ok(!/[\u2012-\u2015]/.test(JSON.stringify(old.data)), 'older saved generation still has a long dash');
    for (const path of ['resume/pdf', 'cover/docx']) {
      assert.equal((await call('GET', `/api/generate/${ins.insertId}/download/${path}`, { token })).status, 200, path);
    }
  });

  await step('delete a generation: owner only', async () => {
    assert.equal((await call('DELETE', `/api/generate/${basicId}`, { token: liToken })).status, 404, 'other user cannot delete');
    assert.equal((await call('DELETE', `/api/generate/${basicId}`, { token })).status, 204);
    assert.equal((await call('GET', `/api/generate/${basicId}`, { token })).status, 404);
    assert.equal((await call('DELETE', `/api/generate/${basicId}`, { token })).status, 404, 'already gone');
  });

  await step('older generations (natural) still readable', async () => {
    const r = await query("SELECT id FROM profiles WHERE user_id = (SELECT id FROM users WHERE email='pw@example.com')");
    const ins = await query("INSERT INTO generations (user_id, profile_id, resume_type, generated_json) VALUES ((SELECT id FROM users WHERE email='pw@example.com'), ?, 'natural', ?)", [r[0].id, JSON.stringify({ personalInfo: { fullName: 'Jane Doe' }, summary: 's', skills: { categories: [] }, education: [], certifications: [], coursework: [], experience: [], projects: [], languages: [] })]);
    const g = await call('GET', `/api/generate/${ins.insertId}`, { token });
    assert.equal(g.status, 200);
    assert.equal(g.data.resumeType, 'natural');
  });

  await step('non-technical profile: custom skills, optional sections, website, end to end', async () => {
    const s1 = await call('POST', '/api/auth/signup', { body: { email: 'nurse@example.com', password: 'password123' } });
    const t = s1.data.token;
    const profile = {
      personalInfo: { fullName: 'Nina Nurse', email: 'nina@example.com', website: 'ninanurse.com' },
      summary: 'Nursing student focused on patient care.',
      skills: { title: 'Skills', categories: [{ name: 'Clinical Skills', items: ['Triage', 'Wound care'] }, { name: 'Medical Software', items: ['Epic'] }] },
      education: [{ institution: 'TTUHSC', degree: 'BSN', startDate: 'Aug 2023', endDate: 'May 2027', completed: false }],
      experience: [{ company: 'UMC Health', title: 'Patient Care Tech', startDate: 'Jun 2025', endDate: 'Present', bullets: ['Supported nurses on a 30-bed unit.'] }],
      leadership: [{ organization: 'Student Nurses Association', role: 'President', startDate: 'Aug 2024', endDate: 'Present', bullets: ['Organized monthly health fairs.'] }],
      awards: [{ name: "Dean's List", issuer: 'TTUHSC', date: '2024' }],
      research: [{ title: 'Sleep and recovery in post-op patients', venue: 'TTUHSC Research Day poster', date: 'Apr 2025', bullets: ['Collected survey data from 60 patients.'] }],
    };
    const saved = await call('PUT', '/api/profile', { token: t, body: profile });
    assert.equal(saved.status, 200);
    const back = (await call('GET', '/api/profile', { token: t })).data;
    assert.equal(back.personalInfo.website, 'ninanurse.com');
    assert.equal(back.skills.title, 'Skills');
    assert.deepEqual(back.skills.categories.map((c) => c.name), ['Clinical Skills', 'Medical Software']);
    assert.equal(back.leadership[0].bullets[0], 'Organized monthly health fairs.');
    assert.equal(back.awards[0].date, '2024');
    assert.equal(back.research[0].venue, 'TTUHSC Research Day poster');

    const g = await call('POST', '/api/generate', { token: t, body: { jobDescription: JD, resumeType: 'basic_match' } });
    assert.equal(g.status, 201, JSON.stringify(g.data).slice(0, 300));
    const r = g.data.resume;
    assert.deepEqual(r.skills.categories.map((c) => c.name), ['Clinical Skills', 'Medical Software']);
    assert.equal(r.leadership[0].organization, 'Student Nurses Association');
    assert.equal(r.awards[0].name, "Dean's List");
    assert.equal(r.research[0].title, 'Sleep and recovery in post-op patients');
    assert.equal(r.personalInfo.website, 'ninanurse.com');

    const view = await call('GET', `/api/generate/${g.data.id}`, { token: t });
    const html = view.data.html || '';
    for (const text of ['>Skills<', 'Clinical Skills', 'Leadership &amp; Activities', 'Awards &amp; Honors', 'Research &amp; Publications', 'Portfolio:']) {
      assert.ok(html.includes(text), `resume HTML missing ${text}`);
    }
    assert.ok(!html.includes('Technical Skills'), 'non-technical resume says Technical Skills');
    assert.ok(html.indexOf('Education') < html.indexOf('Professional Experience'), 'student resume leads with education');
    for (const path of ['resume/pdf', 'resume/docx', 'cover/pdf', 'cover/docx']) {
      assert.equal((await call('GET', `/api/generate/${g.data.id}/download/${path}`, { token: t })).status, 200, path);
    }
  });

  await step('import rate limit returns 429', async () => {
    let status = 200;
    for (let i = 0; i < 20 && status !== 429; i += 1) {
      status = (await call('POST', '/api/profile/import', { token: liToken, body: { text: 'Pat Example. Software Engineer at Acme Corp since January 2022. Built the billing service. Python.' } })).status;
    }
    assert.equal(status, 429);
  });

  await step('static pages served', async () => {
    for (const p of ['/', '/dashboard.html', '/profile.html', '/result.html', '/auth-callback.html', '/js/auth-callback.js', '/api/ping']) {
      assert.equal((await call('GET', p)).status, 200, p);
    }
  });

  server.close();
  await query("DELETE FROM users WHERE email LIKE '%@example.com'");
  await pool.end();

  results.forEach(([s, n, e]) => console.log(`${s}  ${n}${e ? `\n      ${e}` : ''}`));
  const failed = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
