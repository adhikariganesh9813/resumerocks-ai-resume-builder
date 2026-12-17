// Reads LinkedIn's "Download your data" archive (Settings → Data privacy →
// Get a copy of your data). It is the most complete copy of a profile LinkedIn
// gives anyone, and it is structured CSV, so it is mapped field by field here —
// no AI involved, nothing to hallucinate.
//
// Files used (names as LinkedIn ships them; any may be missing):
//   Profile.csv, Email Addresses.csv, PhoneNumbers.csv, Positions.csv,
//   Education.csv, Skills.csv, Languages.csv, Certifications.csv,
//   Projects.csv, Courses.csv, Honors.csv, Publications.csv, Organizations.csv

const { normalizeProficiency } = require('./profileShape');

// RFC 4180 CSV: quoted fields may contain commas, quotes ("") and newlines.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// Some LinkedIn CSVs open with a "Notes:" preamble before the header row, so the
// header is located by a column it must contain rather than assumed to be row 1.
function readTable(zip, fileName, requiredColumn) {
  const entry = zip
    .getEntries()
    .find((e) => !e.isDirectory && e.entryName.split('/').pop().toLowerCase() === fileName.toLowerCase());
  if (!entry) return [];

  const text = entry.getData().toString('utf8').replace(/^\uFEFF/, '');
  const rows = parseCsv(text);
  const headerAt = rows.findIndex((r) => r.map((c) => c.trim()).includes(requiredColumn));
  if (headerAt < 0) return [];

  const header = rows[headerAt].map((c) => c.trim());
  return rows
    .slice(headerAt + 1)
    .filter((r) => r.some((c) => c.trim()))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] || '').trim()])));
}

function isLinkedInExport(zip) {
  const names = zip.getEntries().map((e) => e.entryName.split('/').pop().toLowerCase());
  return ['profile.csv', 'positions.csv', 'education.csv', 'skills.csv'].some((n) => names.includes(n));
}

// LinkedIn dates come as "Sep 2023", "2023" or "09/2023". Shown as "September 2023".
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function formatDate(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  let m = text.match(/^([A-Za-z]{3,})\.?\s+(\d{4})$/);
  if (m) {
    const month = MONTHS.find((name) => name.toLowerCase().startsWith(m[1].slice(0, 3).toLowerCase()));
    return month ? `${month} ${m[2]}` : text;
  }
  m = text.match(/^(\d{1,2})\/(\d{4})$/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return `${MONTHS[Number(m[1]) - 1]} ${m[2]}`;
  return text;
}

function yearOf(value) {
  const m = String(value || '').match(/(\d{4})/);
  return m ? Number(m[1]) : null;
}

// A position's description is free text. Lines or bullet symbols split it; a
// single paragraph is split into sentences so each becomes its own bullet.
function toBullets(description) {
  const text = String(description || '').trim();
  if (!text) return [];
  const lines = text
    .split(/\r?\n|(?:^|\s)[•▪●◦·]\s+/)
    .map((l) => l.replace(/^[\s\-*–]+/, '').trim())
    .filter(Boolean);
  if (lines.length > 1) return lines;
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Programming / query / markup languages go in the first skills category,
// everything else in the second — the same split the profile form uses.
const LANGUAGE_SKILLS = new Set(
  [
    'python', 'java', 'javascript', 'typescript', 'c', 'c++', 'c#', 'go', 'golang', 'rust', 'sql', 't-sql', 'pl/sql',
    'r', 'ruby', 'php', 'swift', 'kotlin', 'scala', 'html', 'html5', 'css', 'css3', 'vb.net', 'visual basic', 'vba',
    'bash', 'shell scripting', 'powershell', 'matlab', 'dart', 'perl', 'haskell', 'lua', 'julia', 'objective-c',
    'assembly', 'risc-v', 'solidity', 'groovy', 'elixir', 'clojure', 'f#', 'cobol', 'fortran', 'sass', 'graphql',
  ]
);

function parseLinkedInExport(buffer) {
  const AdmZip = require('adm-zip'); // loaded on use; see profile.routes.js
  const zip = new AdmZip(buffer);
  if (!isLinkedInExport(zip)) return null;

  const profileRow = readTable(zip, 'Profile.csv', 'First Name')[0] || {};
  const emails = readTable(zip, 'Email Addresses.csv', 'Email Address');
  const phones = readTable(zip, 'PhoneNumbers.csv', 'Number');
  const positions = readTable(zip, 'Positions.csv', 'Company Name');
  const education = readTable(zip, 'Education.csv', 'School Name');
  const skills = readTable(zip, 'Skills.csv', 'Name').map((r) => r.Name).filter(Boolean);
  const languages = readTable(zip, 'Languages.csv', 'Name');
  const certifications = readTable(zip, 'Certifications.csv', 'Name');
  const projects = readTable(zip, 'Projects.csv', 'Title');
  const courses = readTable(zip, 'Courses.csv', 'Name');
  const honors = readTable(zip, 'Honors.csv', 'Title');
  const publications = readTable(zip, 'Publications.csv', 'Name');
  const organizations = readTable(zip, 'Organizations.csv', 'Name');

  const primaryEmail =
    (emails.find((e) => /yes/i.test(e.Primary)) || emails[0] || {})['Email Address'] || '';
  const websites = String(profileRow.Websites || '');
  const github = (websites.match(/github\.com\/[\w.-]+/i) || [''])[0];
  // LinkedIn lists websites as "[PORTFOLIO:https://...],[OTHER:...]". The first
  // one that is not GitHub or LinkedIn is the portfolio.
  const website =
    (websites.match(/(https?:\/\/[^\s,\]]+|www\.[^\s,\]]+)/gi) || []).find(
      (url) => !/github\.com|linkedin\.com/i.test(url)
    ) || '';

  // The two technical categories when the skills include programming
  // languages; otherwise one plain "Skills" list (a nurse's or a marketer's
  // skills are not "Frameworks/Tools").
  const programming = skills.filter((s) => LANGUAGE_SKILLS.has(s.toLowerCase()));
  const skillCategories = programming.length
    ? [
        { name: 'Programming Languages', items: programming },
        { name: 'Frameworks/Tools', items: skills.filter((s) => !LANGUAGE_SKILLS.has(s.toLowerCase())) },
      ]
    : [{ name: 'Skills', items: skills }];
  const thisYear = new Date().getFullYear();

  // Project technologies are not a LinkedIn field; a skill named in a project's
  // description is a fair, conservative inference and nothing else is added.
  const techFor = (description) => {
    const text = ` ${String(description || '').toLowerCase()} `;
    return skills.filter((s) => {
      const escaped = s.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(^|[^a-z0-9+#])${escaped}([^a-z0-9+#]|$)`).test(text);
    });
  };

  return {
    personalInfo: {
      fullName: [profileRow['First Name'], profileRow['Last Name']].filter(Boolean).join(' '),
      email: primaryEmail,
      phone: (phones[0] || {}).Number || '',
      location: profileRow['Geo Location'] || '',
      linkedin: '',
      github,
      website,
    },
    summary: profileRow.Summary || '',
    skills: { title: '', categories: skillCategories },
    education: education.map((e) => {
      const end = formatDate(e['End Date']);
      return {
        institution: e['School Name'],
        location: '',
        degree: e['Degree Name'],
        gpa: '',
        startDate: formatDate(e['Start Date']),
        endDate: end,
        completed: Boolean(end) && (yearOf(end) || 0) <= thisYear && !/present/i.test(end),
      };
    }),
    certifications: certifications.map((c) => ({ name: c.Name, issuer: c.Authority || '' })),
    coursework: courses.map((c) => c.Name),
    experience: positions.map((p) => ({
      company: p['Company Name'],
      location: p.Location || '',
      title: p.Title,
      startDate: formatDate(p['Started On']),
      endDate: formatDate(p['Finished On']) || 'Present',
      bullets: toBullets(p.Description),
    })),
    projects: projects.map((p) => ({
      name: p.Title,
      link: p.Url || '',
      technologies: techFor(p.Description),
      bullets: toBullets(p.Description),
    })),
    languages: languages.map((l) => ({ name: l.Name, proficiency: normalizeProficiency(l.Proficiency) })),
    leadership: organizations.map((o) => ({
      organization: o.Name,
      role: o.Position || '',
      location: '',
      startDate: formatDate(o['Started On']),
      endDate: formatDate(o['Finished On']),
      bullets: toBullets(o.Description),
    })),
    awards: honors.map((h) => ({ name: h.Title, issuer: '', date: formatDate(h['Issued On']) })),
    research: publications.map((p) => ({
      title: p.Name,
      venue: p.Publisher || '',
      date: formatDate(p['Published On']),
      link: p.Url || '',
      bullets: toBullets(p.Description),
    })),
  };
}

module.exports = { parseLinkedInExport, parseCsv, toBullets, formatDate };
