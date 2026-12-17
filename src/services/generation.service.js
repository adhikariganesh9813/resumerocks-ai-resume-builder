const { query } = require('../config/db');
const profileService = require('./profile.service');
const deepseek = require('./deepseek.service');
const resumePrompt = require('../prompts/resume.prompt');
const coverLetterPrompt = require('../prompts/coverLetter.prompt');
const { noLongDashesDeep } = require('./dashes');
const matchScore = require('./matchScore.service');

// Two types (2026-12-16). "natural" and "ultra_match" are retired as inputs; the
// database enum still lists them so older generations remain readable.
//   basic_match — polish: grammar, tense, strong openings. Same content and order.
//   max_match   — aggressive tailoring: rebuilt bullets, re-ranked and trimmed,
//                 skills/projects/coursework selected and ordered for the job.
const RESUME_TYPES = ['basic_match', 'max_match'];

// Polishing is close to a copy task and wants little randomness; rebuilding a
// sentence around a posting needs room to find new phrasing.
const RESUME_TYPE_TEMPERATURE = {
  basic_match: 0.2,
  max_match: 0.7,
};

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  throw err;
}

function toStringArray(value) {
  return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v.trim()) : [];
}

function words(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean);
}

// Named technologies the model might bolt onto a bullet. Descriptive terms for
// kinds of work ("ETL", "data pipeline", "API integration") are NOT listed: Max
// Match may use them where they honestly describe the work. Ordinary English
// words such as "go", "express" or "spring" are left out too. A rewrite that names one
// its own original bullet never named is attributing a tool to work that did
// not use it, so it is reverted. Combined with the candidate's own skills.
const COMMON_TECH = [
  'rest', 'restful', 'graphql', 'grpc', 'soap', 'microservices', 'ci/cd',
  'aws', 'azure', 'gcp', 'google cloud', 'docker', 'kubernetes', 'terraform', 'kafka', 'spark', 'airflow', 'hadoop',
  'snowflake', 'databricks', 'dbt', 'postgresql', 'postgres', 'mysql', 'mongodb', 'redis', 'elasticsearch',
  'react', 'angular', 'vue', 'node.js', 'django', 'flask', 'fastapi', 'spring boot', 'java', 'python',
  'javascript', 'typescript', 'golang', 'c++', 'c#', '.net', 'sql', 'nosql', 'tableau', 'power bi', 'looker',
  'pandas', 'numpy', 'pytorch', 'tensorflow', 'scikit-learn', 'machine learning', 'llm', 'git', 'linux', 'jenkins',
];

function techTerms(profile) {
  const own = [
    ...(profile.skills.categories || []).flatMap((c) => c.items || []),
    ...(profile.projects || []).flatMap((p) => p.technologies || []),
  ];
  return [...new Set([...COMMON_TECH, ...own.map((t) => t.toLowerCase().trim())])].filter((t) => t.length >= 2);
}

function mentions(text, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9+#])${escaped}($|[^a-z0-9+#])`, 'i').test(text);
}

// REST ~ RESTful, Postgres ~ PostgreSQL, etc. count as the same technology.
const TECH_ALIASES = [['rest', 'restful'], ['postgres', 'postgresql'], ['gcp', 'google cloud']];
function inventedTech(text, source, terms) {
  const src = String(source || '');
  const sameAs = (t) => [t, ...TECH_ALIASES.filter((g) => g.includes(t)).flat()];
  return terms.filter((t) => mentions(text, t) && !sameAs(t).some((a) => mentions(src, a)));
}

// "SQL data pipelines: maintained..." — a keyword label glued onto a sentence.
// Stripped so the bullet starts with its verb; if what remains is the original
// sentence, the retry check notices it was not really rewritten.
function stripLabel(text) {
  const m = text.match(/^([^.:;]{2,70}):\s+(.+)$/);
  if (!m) return text;
  return m[2].charAt(0).toUpperCase() + m[2].slice(1);
}

// Fraction of words two passages share, ignoring case and punctuation.
// 1 means the same words in the same quantities, 0 means nothing in common.
// Deliberately crude: it only has to tell "reworded" from "barely touched".
function wordSimilarity(a, b) {
  const left = words(a);
  const right = words(b);
  if (!left.length || !right.length) return 0;

  const remaining = new Map();
  right.forEach((word) => remaining.set(word, (remaining.get(word) || 0) + 1));

  let shared = 0;
  left.forEach((word) => {
    const count = remaining.get(word) || 0;
    if (count > 0) {
      shared += 1;
      remaining.set(word, count - 1);
    }
  });

  return shared / Math.max(left.length, right.length);
}

// Numbers in the rewritten text that the source never stated ("cut costs by
// 40%" when the original gave no figure). The prompt forbids this; this check
// is what actually guarantees it.
function inventedNumbers(text, source) {
  // "500,000" and "500000" are the same number; thousands separators are dropped.
  const numbersIn = (value) =>
    (String(value || '').match(/\d+(?:[.,]\d+)*/g) || []).map((n) => n.replace(/,(?=\d{3}\b)/g, ''));
  const allowed = new Set(numbersIn(source));
  return numbersIn(text).filter((n) => !allowed.has(n));
}

// Role nouns a summary uses to state what the candidate *is*. "engineering" and
// similar gerunds are excluded on purpose: describing the work is allowed, it is
// claiming the identity that is not.
const ROLE_NOUNS = [
  'engineer',
  'developer',
  'analyst',
  'scientist',
  'architect',
  'administrator',
  'consultant',
  'specialist',
  'programmer',
];

// Finds job titles the summary claims that the candidate does not actually hold.
//
// The model kept opening summaries with "Data engineer" for a candidate whose
// only title is "Software Engineer" — a good fit for the posting and a plain
// fabrication. Titles are checked against the profile's real ones; anything else
// is reported so the caller can ask again.
function inventedTitles(summary, profile) {
  const text = String(summary || '');
  if (!text.trim()) return [];

  const held = (profile.experience || [])
    .map((e) => String(e.title || '').toLowerCase())
    .filter(Boolean);

  const pattern = new RegExp(`\\b([a-z][\\w-]*)[\\s-]+(${ROLE_NOUNS.join('|')})\\b`, 'gi');
  const found = new Set();

  for (const match of text.matchAll(pattern)) {
    const phrase = `${match[1]} ${match[2]}`.toLowerCase();
    // "senior software engineer" in the profile covers "software engineer" here.
    if (!held.some((title) => title.includes(phrase))) found.add(match[0]);
  }

  // "Data Engineering professional with 2+ years..." is the same fabrication in
  // different clothes, but "professional" cannot simply be banned — it is normal
  // in "professional experience" and appears inside certificate names. So it is
  // only treated as a title when it opens the summary as an identity claim.
  const opening = text.match(/^\s*([\w-]+(?:\s+[\w-]+)?)\s+professional\b/i);
  if (opening) {
    const claimed = opening[1].toLowerCase();
    const isRealField = held.some((title) => title.includes(claimed.replace(/ing\b/, '')));
    if (!isRealField) found.add(opening[0].trim());
  }

  return [...found];
}

// How many rewritable items came back barely changed in Max Match, where every
// one is supposed to be rebuilt. Bullets are compared with the original bullet
// they claim to come from, so re-ranking does not hide an untouched bullet.
function countUnchangedBullets(resume, profile) {
  let unchanged = 0;
  let total = 0;

  if ((profile.summary || '').trim()) {
    total += 1;
    if (wordSimilarity(resume.summary, profile.summary) >= 0.8) unchanged += 1;
  }

  const check = (generatedEntry, profileEntry) => {
    (generatedEntry.bullets || []).forEach((text, i) => {
      const from = (generatedEntry.sources || [])[i];
      const original = (profileEntry.bullets || [])[from];
      if (original == null) return;
      total += 1;
      if (wordSimilarity(text, original) >= 0.8) unchanged += 1;
    });
  };

  (resume.experience || []).forEach((entry, i) => check(entry, profile.experience[i] || {}));
  (resume.projects || []).forEach((entry) => check(entry, profile.projects[entry.sourceIndex] || {}));

  return { unchanged, total };
}

function asInt(value) {
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}

// Finds the model's entry for profile item `i`: by its "index" field first,
// then by name, then by position. Each model entry is used at most once.
function matcher(aiList, nameKey) {
  const list = Array.isArray(aiList) ? aiList.filter((e) => e && typeof e === 'object') : [];
  const used = new Set();
  return (i, original) => {
    let pick = list.findIndex((e, k) => !used.has(k) && asInt(e.index) === i);
    if (pick < 0 && nameKey && original[nameKey]) {
      pick = list.findIndex(
        (e, k) =>
          !used.has(k) &&
          typeof e[nameKey] === 'string' &&
          e[nameKey].trim().toLowerCase() === String(original[nameKey]).trim().toLowerCase()
      );
    }
    if (pick < 0 && list[i] && !used.has(i) && list[i].index == null) pick = i;
    if (pick < 0) return null;
    used.add(pick);
    return list[pick];
  };
}

// Turns the model's bullets for one role or project into checked text.
//
// Each bullet must name the original it was written from ("from"), and each
// original can be used once — so a bullet can never migrate between roles or be
// duplicated. A rewrite that introduces a number the original never stated is
// replaced by the original: a less tailored bullet beats an invented metric.
//
//   basic_match: one output per original, original order. A rewrite that drifts
//                far from the original (it is meant to be a copy-edit) falls
//                back to the original wording.
//   max_match:   model's order (most relevant first). Up to half may be cut,
//                keeping at least two when there were two or more.
function checkedBullets(aiBullets, originals, resumeType, terms = []) {
  const list = Array.isArray(aiBullets) ? aiBullets : [];
  const byOriginal = new Map();
  const order = [];

  list.forEach((item, position) => {
    const text = typeof item === 'string' ? item : item && typeof item.text === 'string' ? item.text : '';
    const from = typeof item === 'string' ? position : asInt(item && item.from);
    if (!text.trim() || from == null || from < 0 || from >= originals.length || byOriginal.has(from)) return;

    const original = originals[from];
    let clean = stripLabel(text.trim());
    if (inventedNumbers(clean, original).length) clean = original;
    if (inventedTech(clean, original, terms).length) clean = original;
    if (resumeType === 'basic_match' && words(original).length >= 6 && wordSimilarity(clean, original) < 0.3) {
      clean = original;
    }
    byOriginal.set(from, clean);
    order.push(from);
  });

  if (resumeType === 'basic_match') {
    return originals.map((original, i) => ({ text: byOriginal.get(i) || original, from: i }));
  }

  const minimum = originals.length >= 2 ? Math.max(2, Math.ceil(originals.length / 2)) : originals.length;
  const result = order.map((from) => ({ text: byOriginal.get(from), from }));
  for (let i = 0; result.length < minimum && i < originals.length; i += 1) {
    if (!byOriginal.has(i)) result.push({ text: originals[i], from: i });
  }
  return result;
}

// The model can return valid JSON that still doesn't match our schema, so every
// field is checked and normalised before it reaches the database or a template.
function normalizeAiOutput(ai, profile, resumeType) {
  if (!ai || typeof ai !== 'object') {
    const err = new Error('The AI returned an unexpected response. Please try again.');
    err.status = 502;
    err.expose = true;
    throw err;
  }

  const isMax = resumeType === 'max_match';
  const lower = (v) => String(v).trim().toLowerCase();
  const terms = techTerms(profile);

  // Skills: only ones the profile lists can appear. Basic keeps the profile's
  // list untouched; Max takes the model's selection AND order (posting's
  // priorities first), which is a large part of what makes it read as tailored.
  // Categories are whatever the user named them; they are never renamed,
  // added or removed here.
  const aiCategories = ai.skills && Array.isArray(ai.skills.categories) ? ai.skills.categories : [];
  const skills = {
    title: (profile.skills && profile.skills.title) || '',
    categories: ((profile.skills && profile.skills.categories) || []).map(({ name, items: profileItems }) => {
      if (!isMax) return { name, items: profileItems };

      // The model may move a skill between categories; it is put back where the
      // profile filed it, so categories never change.
      const allChosen = aiCategories.flatMap((c) => toStringArray(c && c.items));
      const seen = new Set();
      const items = [];
      allChosen.forEach((item) => {
        const real = profileItems.find((p) => lower(p) === lower(item));
        if (real && !seen.has(lower(real))) {
          seen.add(lower(real));
          items.push(real);
        }
      });
      return { name, items: items.length ? items : profileItems };
    }),
  };

  const pickNamed = (aiList, profileList, key) => {
    if (!isMax || !Array.isArray(aiList)) return profileList || [];
    const keep = new Set(toStringArray(aiList).map(lower));
    return (profileList || []).filter((item) => keep.has(lower(key ? item[key] || '' : item)));
  };

  const coursework = pickNamed(ai.coursework, profile.coursework);
  const certifications = pickNamed(ai.certifications, profile.certifications, 'name');

  // Experience: every role, in profile order, with company/title/dates copied
  // from the profile. Only the bullets come from the model.
  const findRole = matcher(ai.experience, 'company');
  const experience = profile.experience.map((original, i) => {
    const generated = findRole(i, original);
    const bullets = checkedBullets(generated && generated.bullets, original.bullets || [], resumeType, terms);
    return { ...original, bullets: bullets.map((b) => b.text), sources: bullets.map((b) => b.from) };
  });

  // Projects: Basic keeps all in profile order; Max follows the model's order
  // and include flags.
  const findProject = matcher(ai.projects, 'name');
  const aiProjectOrder = [];
  let projects = profile.projects.map((original, i) => {
    const generated = findProject(i, original);
    const techFromAi = generated ? toStringArray(generated.technologies) : [];
    const allowed = [];
    techFromAi.forEach((t) => {
      const real = (original.technologies || []).find((o) => lower(o) === lower(t));
      if (real && !allowed.includes(real)) allowed.push(real);
    });
    // A project may mention its own listed technologies even if a bullet did not.
    const projectTerms = terms.filter((t) => !(original.technologies || []).some((o) => o.toLowerCase() === t));
    const bullets = checkedBullets(generated && generated.bullets, original.bullets || [], resumeType, projectTerms);
    if (generated && Array.isArray(ai.projects)) aiProjectOrder[i] = ai.projects.indexOf(generated);
    return {
      ...original,
      technologies: isMax && allowed.length ? allowed : original.technologies,
      bullets: bullets.map((b) => b.text),
      sources: bullets.map((b) => b.from),
      sourceIndex: i,
      include: !isMax || !generated || generated.include !== false,
    };
  });

  if (isMax) {
    const rank = (p) => (aiProjectOrder[p.sourceIndex] == null ? 1e6 + p.sourceIndex : aiProjectOrder[p.sourceIndex]);
    projects = projects.slice().sort((a, b) => rank(a) - rank(b));
  }
  let finalProjects = projects.filter((p) => p.include);
  // Never an empty projects section just because the model rejected everything.
  if (!finalProjects.length && projects.length) finalProjects = [projects[0]];
  finalProjects = finalProjects.map(({ include, ...project }) => project);

  // Summary: Basic must stay recognisably the candidate's paragraph.
  let summary = typeof ai.summary === 'string' && ai.summary.trim() ? ai.summary.trim() : profile.summary;
  // Small numbers are allowed in the summary: "2+ years" is commonly worked out
  // from dates rather than stated. Anything larger must exist in the profile.
  if (inventedNumbers(summary, JSON.stringify(profile)).some((n) => Number(n) > 15)) summary = profile.summary;
  if (!isMax && profile.summary && wordSimilarity(summary, profile.summary) < 0.4) summary = profile.summary;

  return {
    // personalInfo, education and languages come straight from the profile —
    // the AI never sees or supplies them.
    personalInfo: profile.personalInfo,
    summary,
    skills,
    education: profile.education,
    certifications,
    coursework,
    experience,
    projects: finalProjects,
    languages: profile.languages,
    // The optional sections are the user's own record (activities, honours,
    // publications): copied exactly as written, never rewritten or trimmed.
    leadership: profile.leadership || [],
    awards: profile.awards || [],
    research: profile.research || [],
    // A term reported as a gap ("production experience with Airflow") is not
    // also shown as matched, which would contradict it on the result page.
    keywordsUsed: isMax
      ? toStringArray(ai.keywordsUsed).filter(
          (k) => !toStringArray(ai.keywordsMissing).some((m) => mentions(m, lower(k)))
        )
      : [],
    keywordsMissing: realGaps(ai.keywordsMissing, profile, summary, skills, experience, finalProjects, coursework, certifications),
  };
}

// "Not supported by your profile" must never list something the resume or the
// profile actually shows (the model sometimes reports MySQL as a gap for a
// candidate whose skills list MySQL). Applied when generating and when reading
// older generations back.
function realGaps(missing, ...sources) {
  const text = sources.map((s) => JSON.stringify(s || '')).join(' ');
  return toStringArray(missing).filter((term) => !mentions(text, term.trim()));
}

// Bookkeeping fields used only for checking; never stored or rendered.
function stripSources(resume) {
  const strip = ({ sources, sourceIndex, ...rest }) => rest;
  return { ...resume, experience: resume.experience.map(strip), projects: resume.projects.map(strip) };
}

// The letter is mostly free text, so there is less to enforce structurally than
// with the resume — but the shape still has to be right before it reaches a
// template, and the model must not invent a company or role the posting never named.
function normalizeCoverLetter(ai, profile) {
  const paragraphs = toStringArray(ai && ai.paragraphs).map((p) => p.trim());

  if (!paragraphs.length) {
    const err = new Error('The AI returned an empty cover letter. Please try again.');
    err.status = 502;
    err.expose = true;
    throw err;
  }

  const text = (value, fallback = '') =>
    typeof value === 'string' && value.trim() ? value.trim() : fallback;

  return {
    fullName: profile.personalInfo.fullName,
    companyName: text(ai.companyName),
    roleTitle: text(ai.roleTitle),
    greeting: text(ai.greeting, 'Dear Hiring Manager,'),
    paragraphs,
    closing: text(ai.closing, 'Sincerely,'),
  };
}

async function generate(userId, { jobDescription, resumeType }) {
  const jd = typeof jobDescription === 'string' ? jobDescription.trim() : '';

  if (jd.length < 50) badRequest('Paste a job description first (at least 50 characters).');
  if (jd.length > 20000) badRequest('That job description is too long. Trim it to the role details.');
  if (!RESUME_TYPES.includes(resumeType)) badRequest('Choose a valid resume type.');

  const profile = await profileService.getProfile(userId);

  if (!profile.personalInfo.fullName) {
    badRequest('Add your name on the profile page before generating a resume.');
  }
  if (profile.experience.length === 0 && profile.projects.length === 0) {
    badRequest('Add at least one experience or project on the profile page first.');
  }

  const askForResume = (extraInstruction, temperatureBoost = 0) =>
    deepseek.chatJson({
      system: resumePrompt.buildSystemPrompt(resumeType),
      user: resumePrompt.buildUserPrompt({ profile, jobDescription: jd, resumeType, extraInstruction }),
      temperature: Math.min(RESUME_TYPE_TEMPERATURE[resumeType] + temperatureBoost, 0.9),
    });

  const scoreOf = (candidate) => ({
    resume: candidate,
    ...countUnchangedBullets(candidate, profile),
    titles: inventedTitles(candidate.summary, profile),
  });

  // Max Match promises a rebuilt resume; Basic promises a polished one. Either
  // can fail by inventing a job title, and Max can also fail by playing safe and
  // echoing the profile back. Each is worth up to two more attempts, keeping the
  // best result seen rather than the last one, so retrying can only help.
  const needsRetry = (s) =>
    s.titles.length > 0 || (resumeType === 'max_match' && s.total > 0 && s.unchanged / s.total > 0.25);

  let resumeResponse = await askForResume();
  let best = scoreOf(normalizeAiOutput(resumeResponse.json, profile, resumeType));
  const usages = [resumeResponse.usage];

  for (let attempt = 1; attempt <= 2 && needsRetry(best); attempt += 1) {
    console.warn(
      `Generation: ${resumeType} attempt ${attempt} retry — unchanged ${best.unchanged}/${best.total}, ` +
        `invented titles: ${best.titles.join(', ') || 'none'}.`
    );

    const problems = [];
    if (resumeType === 'max_match' && best.unchanged) {
      problems.push(
        `${best.unchanged} of ${best.total} items (summary and bullets) came back almost identical to the ` +
          'original. This is MAX MATCH: rebuild every one around the posting: new opening, posting ' +
          'keywords first, different clause order, keeping every fact.'
      );
    }
    if (best.titles.length) {
      problems.push(
        `You gave the candidate a job title they do not hold: ${best.titles.join(', ')}. Use only the ` +
          'titles under JOB TITLES, or describe the work without naming a role.'
      );
    }

    resumeResponse = await askForResume(`YOUR PREVIOUS ATTEMPT FAILED. ${problems.join(' ')}`, attempt * 0.1);
    usages.push(resumeResponse.usage);
    const score = scoreOf(normalizeAiOutput(resumeResponse.json, profile, resumeType));

    // A fabricated title outranks leftover wording: a resume that reads close
    // to the original is a weak result, one that misstates the role is wrong.
    const better =
      best.titles.length && !score.titles.length
        ? true
        : !best.titles.length && score.titles.length
          ? false
          : score.unchanged < best.unchanged;
    if (better) best = score;
  }

  // Last resort: never ship a summary that misstates who the candidate is.
  if (best.titles.length) {
    console.warn(`Generation: ${resumeType} kept claiming ${best.titles.join(', ')}; using the profile summary.`);
    best = { ...best, resume: { ...best.resume, summary: profile.summary }, titles: [] };
  }

  // No long dashes in anything we produce (see dashes.js). Cleaned before the
  // letter is written so it cannot copy one from the resume.
  const resume = noLongDashesDeep(stripSources(best.resume));

  // The letter and the match score both work from the finished resume, so they
  // run side by side. A failed score never fails the generation: the result
  // page offers to score it again.
  const [letterResponse, scored] = await Promise.all([
    deepseek.chatJson({
      system: coverLetterPrompt.SYSTEM_PROMPT,
      user: coverLetterPrompt.buildUserPrompt({ resume, jobDescription: jd, resumeType }),
      temperature: resumeType === 'max_match' ? 0.6 : 0.4,
    }),
    matchScore.scoreResume(resume, jd).catch((err) => {
      console.warn(`Match score failed: ${err.message}`);
      return null;
    }),
  ]);
  usages.push(letterResponse.usage);
  if (scored) usages.push(scored.usage);
  const matchReport = scored ? scored.report : null;

  const coverLetter = noLongDashesDeep(normalizeCoverLetter(letterResponse.json, profile));

  // Both documents and the score report live in generated_json: they are
  // produced together, replaced wholesale on each run, and never queried field
  // by field. The overall score also goes in match_score for the history list.
  const result = await query(
    `INSERT INTO generations (user_id, profile_id, resume_type, generated_json, match_score)
     VALUES (?, (SELECT id FROM profiles WHERE user_id = ?), ?, ?, ?)`,
    [userId, userId, resumeType, JSON.stringify({ ...resume, coverLetter, matchReport }), matchReport ? matchReport.overall : null]
  );

  const tokens = usages
    .filter(Boolean)
    .reduce((sum, u) => sum + (u.prompt_tokens || 0) + (u.completion_tokens || 0), 0);
  if (tokens) console.log(`Generation ${result.insertId}: ${tokens} tokens total`);

  return { id: result.insertId, resumeType, resume, coverLetter, matchReport };
}

async function getGeneration(userId, generationId) {
  const rows = await query(
    'SELECT id, resume_type, generated_json, match_score, created_at FROM generations WHERE id = ? AND user_id = ?',
    [generationId, userId]
  );

  if (rows.length === 0) {
    const err = new Error('Generated resume not found.');
    err.status = 404;
    throw err;
  }

  const row = rows[0];
  // mysql2 returns JSON columns already parsed; older setups hand back a string.
  const stored =
    typeof row.generated_json === 'string' ? JSON.parse(row.generated_json) : row.generated_json;

  // The cover letter is stored alongside the resume fields; split them back out
  // so callers get the same shape `generate()` returns. Generations created
  // before cover letters existed simply have none.
  // Cleaned on the way out too, so resumes saved before the no-long-dash rule
  // are shown and downloaded without them.
  const { coverLetter = null, matchReport = null, ...resume } = noLongDashesDeep(stored);
  const { keywordsMissing, keywordsUsed, ...shown } = resume;
  resume.keywordsMissing = realGaps(keywordsMissing, shown);

  return {
    id: row.id,
    resumeType: row.resume_type,
    resume,
    coverLetter,
    matchScore: row.match_score === null ? null : Number(row.match_score),
    matchReport,
    createdAt: row.created_at,
  };
}

// Removes one of the user's own generations. Scoped by user_id, so an id that
// belongs to someone else behaves exactly like one that does not exist.
async function deleteGeneration(userId, generationId) {
  const result = await query('DELETE FROM generations WHERE id = ? AND user_id = ?', [generationId, userId]);
  if (!result.affectedRows) {
    const err = new Error('Generated resume not found.');
    err.status = 404;
    throw err;
  }
}

// Scores (or re-scores) a saved generation. The job description is not stored
// on the server, so the browser sends it back from the tab that generated it.
async function rescoreGeneration(userId, generationId, jobDescription) {
  const jd = typeof jobDescription === 'string' ? jobDescription.trim() : '';
  if (jd.length < 50) badRequest('Paste the job description again to score this resume.');
  if (jd.length > 20000) badRequest('That job description is too long. Trim it to the role details.');

  const rows = await query('SELECT generated_json FROM generations WHERE id = ? AND user_id = ?', [generationId, userId]);
  if (!rows.length) {
    const err = new Error('Generated resume not found.');
    err.status = 404;
    throw err;
  }
  const stored = typeof rows[0].generated_json === 'string' ? JSON.parse(rows[0].generated_json) : rows[0].generated_json;
  const { coverLetter, matchReport: _old, ...resume } = stored;

  const { report } = await matchScore.scoreResume(noLongDashesDeep(resume), jd);
  await query('UPDATE generations SET generated_json = ?, match_score = ? WHERE id = ? AND user_id = ?', [
    JSON.stringify({ ...stored, matchReport: report }),
    report.overall,
    generationId,
    userId,
  ]);
  return report;
}

async function listGenerations(userId) {
  const rows = await query(
    'SELECT id, resume_type, match_score, created_at FROM generations WHERE user_id = ? ORDER BY id DESC LIMIT 20',
    [userId]
  );
  return rows.map((r) => ({
    id: r.id,
    resumeType: r.resume_type,
    matchScore: r.match_score === null ? null : Number(r.match_score),
    createdAt: r.created_at,
  }));
}

module.exports = {
  generate,
  getGeneration,
  listGenerations,
  deleteGeneration,
  rescoreGeneration,
  RESUME_TYPES,
  // Exported for tests.
  _internal: { normalizeAiOutput, checkedBullets, inventedNumbers, inventedTech, stripLabel, techTerms, wordSimilarity, inventedTitles, stripSources, realGaps },
};
