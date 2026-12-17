// Unit tests for the logic that needs no database or network.
// Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');

const { _internal } = require('../src/services/generation.service');
const { sanitizeProfile, normalizeProficiency } = require('../src/services/profileShape');
const { parseLinkedInExport, parseCsv, toBullets, formatDate } = require('../src/services/linkedinExport.service');
const { groundInSource } = require('../src/services/import.service');
const resumePrompt = require('../src/prompts/resume.prompt');
const coverLetterPrompt = require('../src/prompts/coverLetter.prompt');
const { noLongDashes, noLongDashesDeep } = require('../src/services/dashes');
const layout = require('../src/services/resumeLayout');
const { renderResumeHtml } = require('../src/services/resumeRender.service');
const { linkedinZip } = require('./fixtures');

const { normalizeAiOutput, checkedBullets, inventedNumbers, inventedTech, stripLabel, techTerms } = _internal;

const profile = sanitizeProfile({
  personalInfo: { fullName: 'Jane Doe', email: 'jane@example.com' },
  summary: 'Software Engineer with 2 years of experience building ERP features in C# and SQL Server.',
  skills: {
    categories: [
      { name: 'Programming Languages', items: ['Python', 'SQL', 'C#'] },
      { name: 'Frameworks/Tools', items: ['Git', 'Tableau', 'Airflow', 'SQL Server'] },
    ],
  },
  coursework: ['Databases', 'Operating Systems', 'Statistics'],
  certifications: [{ name: 'IBM Data Engineering', issuer: 'Coursera' }, { name: 'First Aid' }],
  experience: [
    {
      company: 'Acme',
      title: 'Software Engineer',
      startDate: 'Sep 2023',
      endDate: 'Aug 2025',
      bullets: [
        'Built data sync between ERP and FedEx, cutting manual work by 60%.',
        'Organised the team holiday party for 40 people.',
        'Optimised SQL Server queries, reducing run time by 35%.',
        'Wrote Python scripts to automate document edits.',
      ],
    },
  ],
  projects: [
    { name: 'Focus App', technologies: ['Python'], bullets: ['Desktop focus timer.'] },
    { name: 'Warehouse ETL', technologies: ['Python', 'SQL', 'Airflow'], bullets: ['ETL pipeline from CSV to MySQL.'] },
  ],
});

test('inventedNumbers flags numbers absent from the source', () => {
  assert.deepEqual(inventedNumbers('cut time by 40%', 'cut time'), ['40']);
  assert.deepEqual(inventedNumbers('cut time by 35%', 'reducing by 35%'), []);
});

test('label prefixes are stripped and added technologies are reverted', () => {
  assert.equal(stripLabel('ETL automation in SQL: built data sync logic.'), 'Built data sync logic.');
  assert.equal(stripLabel('Built X, cutting time by 35%.'), 'Built X, cutting time by 35%.');
  const terms = techTerms(profile);
  assert.deepEqual(inventedTech('Built REST-based ERP sync in C#', 'Built ERP sync in C#', terms), ['rest']);
  assert.deepEqual(inventedTech('Built RESTful APIs', 'Built REST APIs', terms), []);
  assert.deepEqual(inventedTech('Led the go-live of the express shipping flow', 'Led go-live of express shipping', terms), []);
  const out = checkedBullets(
    [{ from: 0, text: 'Built Airflow-orchestrated data sync between ERP and FedEx, cutting manual work by 60%.' }, { from: 2, text: 'SQL tuning: optimised SQL Server queries, reducing run time by 35%.' }],
    profile.experience[0].bullets,
    'max_match',
    terms
  );
  assert.equal(out[0].text, profile.experience[0].bullets[0], 'Airflow was not in the original');
  assert.equal(out[1].text, 'Optimised SQL Server queries, reducing run time by 35%.');
});

test('a gap is not also shown as matched', () => {
  const r = normalizeAiOutput({ keywordsUsed: ['SQL', 'Airflow'], keywordsMissing: ['Production experience with Airflow'] }, profile, 'max_match');
  assert.deepEqual(r.keywordsUsed, ['SQL']);
});

test('basic_match keeps every bullet, in order, and reverts drastic or invented rewrites', () => {
  const originals = profile.experience[0].bullets;
  const out = checkedBullets(
    [
      { from: 0, text: 'Built data sync between the ERP and FedEx, cutting manual work by 60%.' },
      { from: 1, text: 'Drove alignment across 12 stakeholders on enterprise-wide synergy.' }, // drastic + invented 12
      { from: 3, text: 'Wrote Python scripts that automate document edits.' },
    ],
    originals,
    'basic_match'
  );
  assert.equal(out.length, 4);
  assert.deepEqual(out.map((b) => b.from), [0, 1, 2, 3]);
  assert.equal(out[1].text, originals[1]);
  assert.equal(out[2].text, originals[2]);
  assert.match(out[0].text, /the ERP/);
});

test('max_match re-ranks, may cut, keeps a minimum, and blocks invented metrics', () => {
  const originals = profile.experience[0].bullets;
  const out = checkedBullets(
    [
      { from: 2, text: 'SQL performance tuning: optimised SQL Server queries, cutting run time 35%.' },
      { from: 0, text: 'Data integration: synced ERP with FedEx, cutting manual work 60% and errors 90%.' },
      { from: 2, text: 'duplicate reference should be ignored' },
      { from: 9, text: 'out of range reference should be ignored' },
    ],
    originals,
    'max_match'
  );
  assert.deepEqual(out.map((b) => b.from), [2, 0]);
  assert.equal(out[1].text, originals[0], 'invented 90% reverts to the original');
  // Below the minimum (2 of 4 is fine; 1 of 4 is not).
  const tooFew = checkedBullets([{ from: 3, text: 'Python automation of document edits.' }], originals, 'max_match');
  assert.equal(tooFew.length, 2);
});

test('max_match takes skill order and selection from the model, never invents skills', () => {
  const ai = {
    summary: 'Software Engineer building SQL Server data pipelines and Python automation.',
    skills: { categories: [{ name: 'Frameworks/Tools', items: ['Airflow', 'Kubernetes', 'SQL Server'] }, { name: 'Programming Languages', items: ['SQL', 'Python'] }] },
    experience: [{ index: 0, bullets: [{ from: 2, text: 'Tuned SQL Server queries, cutting run time 35%.' }, { from: 0, text: 'Integrated ERP with FedEx, cutting manual work 60%.' }] }],
    projects: [
      { index: 1, include: true, technologies: ['Airflow', 'Spark'], bullets: [{ from: 0, text: 'Built a CSV-to-MySQL ETL pipeline.' }] },
      { index: 0, include: false, bullets: [] },
    ],
    coursework: ['Databases'],
    certifications: ['IBM Data Engineering'],
    keywordsUsed: ['SQL'],
    keywordsMissing: ['Spark'],
  };
  const r = normalizeAiOutput(ai, profile, 'max_match');
  assert.deepEqual(r.skills.categories[0].items, ['SQL', 'Python']);
  assert.deepEqual(r.skills.categories[1].items, ['Airflow', 'SQL Server']);
  assert.deepEqual(r.projects.map((p) => p.name), ['Warehouse ETL']);
  assert.deepEqual(r.projects[0].technologies, ['Airflow']);
  assert.deepEqual(r.coursework, ['Databases']);
  assert.deepEqual(r.certifications.map((c) => c.name), ['IBM Data Engineering']);
  assert.equal(r.experience[0].company, 'Acme');
  assert.equal(r.experience[0].bullets[0], 'Tuned SQL Server queries, cutting run time 35%.');
});

test('basic_match keeps all skills, projects, coursework and order regardless of the model', () => {
  const ai = {
    summary: 'Software engineer with 2 years of experience building ERP features in C# and SQL Server.',
    skills: { categories: [{ name: 'Programming Languages', items: ['SQL'] }] },
    experience: [{ index: 0, bullets: ['Built data sync between the ERP and FedEx, cutting manual work by 60%.'] }],
    projects: [{ index: 1, include: true }, { index: 0, include: false }],
    coursework: [],
    certifications: [],
    keywordsUsed: ['x'],
  };
  const r = normalizeAiOutput(ai, profile, 'basic_match');
  assert.deepEqual(r.skills, profile.skills);
  assert.deepEqual(r.projects.map((p) => p.name), ['Focus App', 'Warehouse ETL']);
  assert.deepEqual(r.coursework, profile.coursework);
  assert.equal(r.certifications.length, 2);
  assert.equal(r.experience[0].bullets.length, 4);
  assert.deepEqual(r.keywordsUsed, []);
});

test('basic_match keeps the original summary if the model re-angles it', () => {
  const r = normalizeAiOutput(
    { summary: 'Data engineering leader driving cloud transformation for global stakeholders.' },
    profile,
    'basic_match'
  );
  assert.equal(r.summary, profile.summary);
});

test('summary with a large invented number falls back to the profile summary', () => {
  const r = normalizeAiOutput({ summary: 'Engineer who saved $500,000 a year.' }, profile, 'max_match');
  assert.equal(r.summary, profile.summary);
});

test('prompts differ structurally between modes', () => {
  const b = resumePrompt.buildSystemPrompt('basic_match');
  const m = resumePrompt.buildSystemPrompt('max_match');
  assert.match(b, /POLISH ONLY/);
  assert.match(m, /AGGRESSIVE TAILORING/);
  const u = resumePrompt.buildUserPrompt({ profile, jobDescription: 'JD', resumeType: 'basic_match' });
  assert.match(u, /do NOT tailor/);
  assert.match(u, /"from": 0/);
});

test('sanitizeProfile trims, truncates and drops empty entries', () => {
  const p = sanitizeProfile({
    personalInfo: { fullName: '  Jane   Doe ', phone: '1'.repeat(80) },
    experience: [{ company: '', title: '', bullets: [] }, { company: 'X', bullets: ['• did a thing', ''] }],
    skills: { categories: [{ name: 'Programming Languages', items: ['Python', 'python', ' '] }] },
    languages: [{ name: 'Japanese', proficiency: 'Professional working proficiency' }],
  });
  assert.equal(p.personalInfo.fullName, 'Jane Doe');
  assert.equal(p.personalInfo.phone.length, 50);
  assert.equal(p.experience.length, 1);
  assert.deepEqual(p.experience[0].bullets, ['did a thing']);
  assert.deepEqual(p.skills.categories[0].items, ['Python']);
  assert.equal(p.languages[0].proficiency, 'Business');
  assert.equal(normalizeProficiency('Native or bilingual proficiency'), 'Native');
  assert.equal(normalizeProficiency('Full professional proficiency'), 'Fluent');
});

test('CSV parser handles quotes, commas and newlines', () => {
  const rows = parseCsv('a,b\n"x, y","line1\nline2 ""q"""\n');
  assert.deepEqual(rows[1], ['x, y', 'line1\nline2 "q"']);
});

test('LinkedIn helpers', () => {
  assert.equal(formatDate('Sep 2023'), 'September 2023');
  assert.equal(formatDate('09/2023'), 'September 2023');
  assert.deepEqual(toBullets('Built X. Improved Y by 20%.'), ['Built X.', 'Improved Y by 20%.']);
  assert.deepEqual(toBullets('- one\n- two'), ['one', 'two']);
});

test('LinkedIn data archive maps to a full profile with no AI', () => {
  const p = sanitizeProfile(parseLinkedInExport(linkedinZip()));
  assert.equal(p.personalInfo.fullName, 'Jane Doe');
  assert.equal(p.personalInfo.email, 'jane@example.com');
  assert.equal(p.personalInfo.github, 'github.com/janedoe');
  assert.equal(p.experience.length, 2);
  assert.deepEqual(p.experience[0].bullets, ['Built X.', 'Improved Y by 20%.']);
  assert.equal(p.experience[0].startDate, 'September 2023');
  assert.equal(p.experience[1].endDate, 'Present');
  assert.deepEqual(p.skills.categories[0].items, ['Python', 'SQL']);
  assert.deepEqual(p.skills.categories[1].items, ['Airflow', 'Tableau']);
  assert.deepEqual(p.projects[0].technologies, ['Python', 'SQL', 'Airflow']);
  assert.equal(p.languages.find((l) => l.name === 'Japanese').proficiency, 'Business');
  assert.deepEqual(p.coursework, ['Analysis of Algorithms']);
  assert.equal(p.certifications[0].issuer, 'Coursera');
});

test('a non-LinkedIn zip is not mistaken for an export', () => {
  const zip = new AdmZip();
  zip.addFile('notes.txt', Buffer.from('hello'));
  assert.equal(parseLinkedInExport(zip.toBuffer()), null);
});

test('AI extraction results are grounded in the source text', () => {
  const p = sanitizeProfile({
    experience: [{ company: 'Acme', title: 'Engineer' }, { company: 'Google', title: 'Staff Engineer' }],
    skills: { categories: [{ name: 'Frameworks/Tools', items: ['Airflow', 'Kubernetes'] }] },
  });
  const g = groundInSource(p, 'Engineer at Acme. Used Airflow daily.');
  assert.deepEqual(g.experience.map((e) => e.company), ['Acme']);
  assert.deepEqual(g.skills.categories.find((c) => c.name === 'Frameworks/Tools').items, ['Airflow']);
});

test('noLongDashes: removes em and en dashes from generated text', () => {
  assert.equal(noLongDashes('Built the API \u2014 cutting latency by 40%.'), 'Built the API, cutting latency by 40%.');
  assert.equal(noLongDashes('Jan 2020 \u2013 Present'), 'Jan 2020 - Present');
  assert.equal(noLongDashes('June 2021 \u2013 May 2023'), 'June 2021 - May 2023');
  assert.equal(noLongDashes('2019\u20132021'), '2019-2021');
  assert.equal(noLongDashes('10\u201320% faster'), '10-20% faster');
  assert.equal(noLongDashes('Data\u2013driven reporting'), 'Data-driven reporting');
  assert.equal(noLongDashes('\u2014 Led the team'), 'Led the team');
  assert.equal(noLongDashes('Python, SQL \u2014 and Go.'), 'Python, SQL, and Go.');
  assert.equal(noLongDashes('no dash here'), 'no dash here');
  assert.equal(noLongDashes(42), 42);
  const deep = noLongDashesDeep({ a: ['x \u2014 y', { b: '2019\u20132021' }], n: 5, z: null });
  assert.deepEqual(deep, { a: ['x, y', { b: '2019-2021' }], n: 5, z: null });
});

test('prompts tell the model not to use long dashes, and contain none', () => {
  const resumeSystem = resumePrompt.buildSystemPrompt('max_match') + resumePrompt.buildSystemPrompt('basic_match');
  assert.match(resumeSystem, /NEVER use em dashes or en dashes/);
  assert.match(coverLetterPrompt.SYSTEM_PROMPT, /NEVER use em dashes or en dashes/);
  assert.ok(!/[\u2013\u2014]/.test(resumeSystem + coverLetterPrompt.SYSTEM_PROMPT));
});

// ---------- Resumes for every background ----------

test('skills: any category names, merged by name, empty ones dropped, heading kept', () => {
  const p = sanitizeProfile({
    skills: {
      title: 'Skills',
      categories: [
        { name: 'Clinical Skills', items: ['Triage', 'IV therapy'] },
        { name: 'clinical skills', items: ['Wound care', 'Triage'] },
        { name: 'Medical Software', items: ['Epic'] },
        { name: 'Empty', items: [] },
        { name: '', items: ['orphan'] },
      ],
    },
  });
  assert.equal(p.skills.title, 'Skills');
  assert.deepEqual(p.skills.categories, [
    { name: 'Clinical Skills', items: ['Triage', 'IV therapy', 'Wound care'] },
    { name: 'Medical Software', items: ['Epic'] },
  ]);
});

test('optional sections are cleaned and empty entries dropped', () => {
  const p = sanitizeProfile({
    personalInfo: { website: ' janedoe.design ' },
    leadership: [{ organization: 'Nursing Club', role: 'President', bullets: ['\u2022 Led 40 members'] }, { organization: '' }],
    awards: [{ name: "Dean's List", issuer: 'Texas Tech', date: '2024' }, { name: '' }],
    research: [{ title: 'Sleep and recovery', venue: 'TTUHSC poster', bullets: [] }, { title: '' }],
  });
  assert.equal(p.personalInfo.website, 'janedoe.design');
  assert.deepEqual(p.leadership.map((e) => [e.organization, e.role, e.bullets]), [['Nursing Club', 'President', ['Led 40 members']]]);
  assert.equal(p.awards.length, 1);
  assert.equal(p.research.length, 1);
});

test('skills heading: chosen title, else Technical Skills for tech categories, else Skills', () => {
  assert.equal(layout.skillsHeading({ title: 'Skills', categories: [{ name: 'Programming Languages', items: ['Python'] }] }), 'Skills');
  assert.equal(layout.skillsHeading({ categories: [{ name: 'Programming Languages', items: ['Python'] }] }), 'Technical Skills');
  assert.equal(layout.skillsHeading({ categories: [{ name: 'Clinical Skills', items: ['Triage'] }] }), 'Skills');
  // One plain "Skills" list has no label.
  assert.deepEqual(layout.skillRows({ categories: [{ name: 'Skills', items: ['Excel', 'Sales'] }] }), [{ label: null, text: 'Excel, Sales' }]);
});

test('section order: students lead with education, experienced people with experience', () => {
  const student = { education: [{ institution: 'U', completed: false }], experience: [{ company: 'A' }] };
  const noJobs = { education: [{ institution: 'U', completed: true }], experience: [] };
  const experienced = { education: [{ institution: 'U', completed: true }], experience: [{ company: 'A' }] };
  assert.deepEqual(layout.sectionOrder(student).slice(0, 3), ['summary', 'education', 'skills']);
  assert.deepEqual(layout.sectionOrder(noJobs).slice(0, 3), ['summary', 'education', 'skills']);
  assert.deepEqual(layout.sectionOrder(experienced).slice(0, 3), ['summary', 'skills', 'experience']);
});

test('resume HTML shows the new sections, the portfolio link and the chosen skills heading', () => {
  const html = renderResumeHtml({
    personalInfo: { fullName: 'Jane Doe', website: 'janedoe.design' },
    summary: 'Nurse.',
    skills: { title: '', categories: [{ name: 'Clinical Skills', items: ['Triage'] }] },
    education: [{ institution: 'TTUHSC', degree: 'BSN', completed: false, endDate: 'May 2027' }],
    certifications: [],
    coursework: [],
    experience: [],
    projects: [],
    languages: [],
    leadership: [{ organization: 'Nursing Club', role: 'President', bullets: ['Led 40 members.'] }],
    awards: [{ name: "Dean's List", issuer: 'TTUHSC', date: '2024' }],
    research: [{ title: 'Sleep and recovery', venue: 'Poster', date: '2025', bullets: [] }],
  });
  for (const text of ['Portfolio:', 'janedoe.design', '>Skills<', 'Clinical Skills', 'Leadership &amp; Activities', 'Nursing Club', 'Awards &amp; Honors', "Dean's List, TTUHSC (2024)", 'Research &amp; Publications', 'Sleep and recovery']) {
    assert.ok(html.includes(text.replace("'", '&#39;')) || html.includes(text), `missing ${text}`);
  }
  assert.ok(!html.includes('Technical Skills'));
  assert.ok(html.indexOf('Education') < html.indexOf('Clinical Skills'), 'student: education before skills');
});

test('LinkedIn export: non-technical skills become one "Skills" list; honors, publications and organizations are read', () => {
  const zip = new AdmZip();
  const csv = (rows) => Buffer.from(rows.map((r) => r.map((v) => `"${v}"`).join(',')).join('\n'));
  zip.addFile('Profile.csv', csv([['First Name', 'Last Name', 'Websites'], ['Jane', 'Doe', '[PORTFOLIO:https://janedoe.design],[OTHER:https://github.com/jane]']]));
  zip.addFile('Skills.csv', csv([['Name'], ['Patient Care'], ['Triage']]));
  zip.addFile('Honors.csv', csv([['Title', 'Description', 'Issued On'], ["Dean's List", '', 'May 2024']]));
  zip.addFile('Publications.csv', csv([['Name', 'Published On', 'Description', 'Publisher', 'Url'], ['Sleep and recovery', 'Apr 2025', 'Poster study.', 'TTUHSC', '']]));
  zip.addFile('Organizations.csv', csv([['Name', 'Position', 'Description', 'Started On', 'Finished On'], ['Nursing Club', 'President', 'Led meetings.', 'Aug 2023', '']]));
  const p = parseLinkedInExport(zip.toBuffer());
  assert.deepEqual(p.skills.categories, [{ name: 'Skills', items: ['Patient Care', 'Triage'] }]);
  assert.equal(p.personalInfo.website, 'https://janedoe.design');
  assert.equal(p.awards[0].name, "Dean's List");
  assert.equal(p.research[0].title, 'Sleep and recovery');
  assert.equal(p.leadership[0].organization, 'Nursing Club');
  assert.equal(p.leadership[0].role, 'President');
});

test('grounding drops invented awards, organizations and publications', () => {
  const p = sanitizeProfile({
    awards: [{ name: "Dean's List" }, { name: 'Nobel Prize' }],
    leadership: [{ organization: 'Nursing Club', role: 'President' }, { organization: 'Rotary', role: 'Chair' }],
    research: [{ title: 'Sleep and recovery' }, { title: 'Quantum gravity' }],
  });
  const g = groundInSource(p, "Dean's List 2024. President of the Nursing Club. Poster: Sleep and recovery.");
  assert.deepEqual(g.awards.map((a) => a.name), ["Dean's List"]);
  assert.deepEqual(g.leadership.map((e) => e.organization), ['Nursing Club']);
  assert.deepEqual(g.research.map((r) => r.title), ['Sleep and recovery']);
});

test('match score: weighted overall, clamping, labels', () => {
  const { normalizeReport, labelFor } = require('../src/services/matchScore.service')._internal;
  const r = normalizeReport({ skills: 10, experience: 10, education: 10, keywords: 10, strengths: ['a'], gaps: [], verdict: 'v' });
  assert.equal(r.overall, 10);
  assert.equal(r.label, 'Excellent match');
  const low = normalizeReport({ skills: -3, experience: '2', education: 4, keywords: 1 });
  assert.deepEqual(low.breakdown, { skills: 0, experience: 2, education: 4, keywords: 1 });
  assert.equal(low.overall, 1.3);
  assert.equal(low.label, 'Poor match');
  assert.deepEqual(low.strengths, []);
  assert.throws(() => normalizeReport({ skills: 5 }));
  assert.equal(labelFor(5.5), 'Fair match');
  assert.equal(labelFor(5.4), 'Weak match');
});

test('gaps never list what the resume or profile shows', () => {
  const { realGaps } = require('../src/services/generation.service')._internal;
  const resume = { skills: { categories: [{ name: 'Frameworks/Tools', items: ['MySQL', 'Node.js', 'Git', 'Tableau'] }] } };
  assert.deepEqual(realGaps(['MySQL', 'Node.js', 'Git', 'AWS', 'Azure', 'Tableau', 'Looker', 'production support'], resume), ['AWS', 'Azure', 'Looker', 'production support']);
  assert.deepEqual(realGaps(['Go'], { s: 'Google Cloud' }), ['Go']);
});
