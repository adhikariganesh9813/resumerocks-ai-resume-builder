// Builds a ResumeProfile from something the user already has, so nobody has to
// type their history in by hand:
//
//   - LinkedIn data archive (.zip)   → parsed field by field, no AI
//   - LinkedIn "Save to PDF" profile → text extracted, structured by the AI
//   - An existing resume (.pdf/.docx) → same as above
//   - Pasted text                    → same as above
//
// Why not read LinkedIn directly: LinkedIn's API only gives third-party apps a
// member's name, email and photo (Sign In with LinkedIn). Work history,
// education and skills are reserved for approved partners, or for members in
// the EU/EEA under the DMA portability API. Their own exports are the
// industry-standard route, and they carry everything.
//
// Nothing here saves. The result goes back to the profile page, the user
// reviews it in the form, and saves it themselves.

const deepseek = require('./deepseek.service');
const extractPrompt = require('../prompts/profileExtract.prompt');
const { parseLinkedInExport } = require('./linkedinExport.service');
const { sanitizeProfile } = require('./profileShape');

const MAX_TEXT = 40000;

function userError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  err.expose = true;
  return err;
}

async function pdfText(buffer) {
  // unpdf is ESM-only; a dynamic import works from CommonJS. Pinned to exactly
  // 1.7.0: 1.8+ requires Node 22 (Hostinger runs Node 20), 1.5 and earlier 1.x
  // crash on Node 20, and 0.12.x pulled in canvas 2, whose install-time chain
  // (node-pre-gyp -> tar, glob) carried 26 security advisories. 1.7.0 only has
  // an optional peer (@napi-rs/canvas, not installed), which text extraction
  // does not need. Re-check all of this before changing the version.
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const { text } = await extractText(pdf, { mergePages: true });
  return Array.isArray(text) ? text.join('\n') : text;
}

async function docxText(buffer) {
  const mammoth = require('mammoth');
  const { value } = await mammoth.extractRawText({ buffer });
  return value;
}

function isZip(buffer) {
  return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}
function isPdf(buffer) {
  return buffer.slice(0, 1024).toString('latin1').includes('%PDF');
}
function isDocx(buffer) {
  return isZip(buffer) && buffer.toString('latin1').includes('word/document.xml');
}

// Lowercase, punctuation-free form used to check that extracted values really
// occur in the source text.
function plain(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9+#]+/g, ' ')
    .trim();
}

// The extraction prompt says "copy, never invent", and this enforces it for the
// facts that matter most: an employer, school, certification, skill, award,
// organization or publication that does not appear in the source text is dropped.
function groundInSource(profile, text) {
  const source = ` ${plain(text)} `;
  const appears = (value) => {
    const v = plain(value);
    return !v || source.includes(` ${v} `) || source.includes(v);
  };

  return {
    ...profile,
    skills: {
      ...profile.skills,
      categories: profile.skills.categories
        .map((c) => ({ ...c, items: c.items.filter(appears) }))
        .filter((c) => c.items.length),
    },
    experience: profile.experience.filter((e) => appears(e.company) || appears(e.title)),
    education: profile.education.filter((e) => appears(e.institution) || appears(e.degree)),
    certifications: profile.certifications.filter((c) => appears(c.name)),
    projects: profile.projects.map((p) => ({ ...p, technologies: p.technologies.filter(appears) })),
    leadership: (profile.leadership || []).filter((e) => appears(e.organization) || appears(e.role)),
    awards: (profile.awards || []).filter((a) => appears(a.name)),
    research: (profile.research || []).filter((r) => appears(r.title)),
  };
}

// The model answers with "skillGroups" (any category names). The older shape
// with two fixed lists is still understood.
function skillGroupsFrom(json) {
  if (json && Array.isArray(json.skillGroups)) {
    return json.skillGroups.map((g) => ({ name: g && (g.category || g.name), items: g && g.items }));
  }
  const skills = (json && json.skills) || {};
  if (Array.isArray(skills.categories)) return skills.categories;
  return [
    { name: 'Programming Languages', items: skills.programmingLanguages },
    { name: 'Frameworks/Tools', items: skills.frameworksTools },
  ];
}

async function extractWithAi(text, sourceLabel) {
  const clipped = text.slice(0, MAX_TEXT);
  const { json } = await deepseek.chatJson({
    system: extractPrompt.SYSTEM_PROMPT,
    user: extractPrompt.buildUserPrompt({ text: clipped, sourceLabel }),
    temperature: 0,
  });

  const shaped = sanitizeProfile({ ...json, skills: { categories: skillGroupsFrom(json) } });
  return groundInSource(shaped, clipped);
}

function counts(profile) {
  return {
    experience: profile.experience.length,
    education: profile.education.length,
    projects: profile.projects.length,
    skills: profile.skills.categories.reduce((n, c) => n + c.items.length, 0),
    leadership: (profile.leadership || []).length,
    awards: (profile.awards || []).length,
    research: (profile.research || []).length,
    certifications: profile.certifications.length,
    languages: profile.languages.length,
  };
}

function looksEmpty(profile) {
  const c = counts(profile);
  return (
    !profile.personalInfo.fullName &&
    !c.experience && !c.education && !c.projects && !c.skills && !c.leadership && !c.awards && !c.research
  );
}

async function fromText(text, sourceLabel = 'Pasted text') {
  const clean = String(text || '').replace(/\u0000/g, '').trim();
  if (clean.length < 80) {
    throw userError('There is not enough text to import. Paste your full profile or resume.');
  }
  const profile = await extractWithAi(clean, sourceLabel);
  if (looksEmpty(profile)) throw userError('No resume details were found in that text.', 422);
  return { source: 'text', profile, counts: counts(profile) };
}

async function fromFile({ buffer, originalname }) {
  if (!buffer || !buffer.length) throw userError('The file is empty.');
  const name = String(originalname || '').toLowerCase();

  if (isDocx(buffer)) {
    const text = await docxText(buffer);
    const result = await fromText(text, 'Resume (Word document)');
    return { ...result, source: 'resume_docx' };
  }

  if (isZip(buffer)) {
    let profile;
    try {
      profile = parseLinkedInExport(buffer);
    } catch (err) {
      throw userError('That ZIP file could not be opened.');
    }
    if (!profile) {
      throw userError(
        "That ZIP isn't a LinkedIn data export. Use the archive from LinkedIn → Settings → Data privacy → Get a copy of your data."
      );
    }
    const clean = sanitizeProfile(profile);
    if (looksEmpty(clean)) throw userError('The LinkedIn archive had no profile data in it.', 422);
    return { source: 'linkedin_zip', profile: clean, counts: counts(clean) };
  }

  if (isPdf(buffer)) {
    let text;
    try {
      text = await pdfText(buffer);
    } catch (err) {
      throw userError('That PDF could not be read. It may be password-protected or damaged.');
    }
    if (String(text || '').trim().length < 80) {
      throw userError('No text was found in that PDF. It is probably a scanned image. Upload the original document instead.', 422);
    }
    const isLinkedIn = /linkedin\.com\/in\//i.test(text) && /page \d+ of \d+/i.test(text);
    const result = await fromText(text, isLinkedIn ? 'LinkedIn profile PDF' : 'Resume (PDF)');
    return { ...result, source: isLinkedIn ? 'linkedin_pdf' : 'resume_pdf' };
  }

  if (name.endsWith('.txt') || name.endsWith('.md')) {
    return fromText(buffer.toString('utf8'), 'Text file');
  }

  throw userError('Upload a PDF, a Word (.docx) file, or your LinkedIn data archive (.zip).', 415);
}

module.exports = { fromFile, fromText, groundInSource };
