// One place that knows what a valid ResumeProfile looks like.
//
// Used on every profile save and on every import, so data from the form, a
// LinkedIn export or an AI extraction all reach the database in the same shape:
// strings trimmed and cut to their column sizes (MySQL strict mode rejects an
// over-long value rather than truncating it), empty entries dropped, tags
// de-duplicated.

// The two categories technical profiles have always used. Any other names are
// allowed too ("Clinical Skills", "Software", "Design Tools"...).
const SKILL_CATEGORIES = ['Programming Languages', 'Frameworks/Tools'];
const MAX_SKILL_CATEGORIES = 12;
const PROFICIENCIES = ['Native', 'Fluent', 'Advanced', 'Business', 'Intermediate', 'Basic'];

function str(value, max) {
  if (value == null) return '';
  const text = String(value).replace(/\s+/g, ' ').trim();
  return max ? text.slice(0, max) : text;
}

// Like str() but keeps line breaks, for paragraphs.
function para(value, max) {
  if (value == null) return '';
  return String(value).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

function list(value, max, limit = 200) {
  const seen = new Set();
  const out = [];
  (Array.isArray(value) ? value : []).forEach((item) => {
    const text = str(item, max);
    const key = text.toLowerCase();
    if (text && !seen.has(key)) {
      seen.add(key);
      out.push(text);
    }
  });
  return out.slice(0, limit);
}

function bullets(value) {
  return (Array.isArray(value) ? value : [])
    .map((b) => str(b, 2000).replace(/^[•\-*–·▪●◦]\s*/, ''))
    .filter(Boolean)
    .slice(0, 40);
}

function hasAny(entry) {
  return Object.values(entry).some((v) => (Array.isArray(v) ? v.length : typeof v === 'string' ? v : false));
}

// Maps free-text levels ("Full professional proficiency") onto the form's options.
function normalizeProficiency(value) {
  const text = str(value).toLowerCase();
  if (!text) return '';
  const exact = PROFICIENCIES.find((p) => p.toLowerCase() === text);
  if (exact) return exact;
  if (/native|bilingual|mother/.test(text)) return 'Native';
  if (/full professional|fluent/.test(text)) return 'Fluent';
  if (/advanced|c1|c2/.test(text)) return 'Advanced';
  if (/professional working|business|n2/.test(text)) return 'Business';
  if (/limited|intermediate|conversational|b1|b2|n3/.test(text)) return 'Intermediate';
  if (/elementary|basic|beginner|a1|a2|n4|n5/.test(text)) return 'Basic';
  return '';
}

// Categories keep their order; the same name twice (any letter case) is merged;
// a category with no items is dropped, since there is nothing to show.
function skillCategories(value) {
  const out = [];
  (Array.isArray(value) ? value : []).forEach((c) => {
    const name = str(c && c.name, 100);
    const items = list(c && c.items, 255);
    if (!name || !items.length) return;
    const existing = out.find((o) => o.name.toLowerCase() === name.toLowerCase());
    if (existing) existing.items = list(existing.items.concat(items), 255);
    else out.push({ name, items });
  });
  return out.slice(0, MAX_SKILL_CATEGORIES);
}

function sanitizeProfile(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const info = p.personalInfo && typeof p.personalInfo === 'object' ? p.personalInfo : {};
  const categories = (p.skills && Array.isArray(p.skills.categories) && p.skills.categories) || [];

  return {
    personalInfo: {
      fullName: str(info.fullName, 255),
      email: str(info.email, 255),
      phone: str(info.phone, 50),
      location: str(info.location, 255),
      linkedin: str(info.linkedin, 255),
      github: str(info.github, 255),
      website: str(info.website, 255),
    },
    summary: para(p.summary, 5000),
    skills: {
      title: str(p.skills && p.skills.title, 50),
      categories: skillCategories(categories),
    },
    education: (Array.isArray(p.education) ? p.education : [])
      .map((e) => ({
        institution: str(e && e.institution, 255),
        location: str(e && e.location, 255),
        degree: str(e && e.degree, 255),
        gpa: str(e && e.gpa, 20),
        startDate: str(e && e.startDate, 50),
        endDate: str(e && e.endDate, 50),
        completed: Boolean(e && e.completed),
      }))
      .filter((e) => e.institution || e.degree)
      .slice(0, 20),
    certifications: (Array.isArray(p.certifications) ? p.certifications : [])
      .map((c) => ({ name: str(c && c.name, 255), issuer: str(c && c.issuer, 255) }))
      .filter((c) => c.name)
      .slice(0, 50),
    coursework: list(p.coursework, 255, 60),
    experience: (Array.isArray(p.experience) ? p.experience : [])
      .map((e) => ({
        company: str(e && e.company, 255),
        location: str(e && e.location, 255),
        title: str(e && e.title, 255),
        startDate: str(e && e.startDate, 50),
        endDate: str(e && e.endDate, 50),
        bullets: bullets(e && e.bullets),
      }))
      .filter((e) => e.company || e.title || e.bullets.length)
      .slice(0, 30),
    projects: (Array.isArray(p.projects) ? p.projects : [])
      .map((e) => ({
        name: str(e && e.name, 255),
        link: str(e && e.link, 500),
        technologies: list(e && e.technologies, 100, 40),
        bullets: bullets(e && e.bullets),
      }))
      .filter((e) => e.name || e.bullets.length)
      .slice(0, 30),
    languages: (Array.isArray(p.languages) ? p.languages : [])
      .map((l) => ({ name: str(l && l.name, 100), proficiency: normalizeProficiency(l && l.proficiency) }))
      .filter((l) => l.name)
      .slice(0, 20),
    leadership: (Array.isArray(p.leadership) ? p.leadership : [])
      .map((e) => ({
        organization: str(e && e.organization, 255),
        role: str(e && e.role, 255),
        location: str(e && e.location, 255),
        startDate: str(e && e.startDate, 50),
        endDate: str(e && e.endDate, 50),
        bullets: bullets(e && e.bullets),
      }))
      .filter((e) => e.organization || e.role || e.bullets.length)
      .slice(0, 20),
    awards: (Array.isArray(p.awards) ? p.awards : [])
      .map((a) => ({ name: str(a && a.name, 255), issuer: str(a && a.issuer, 255), date: str(a && a.date, 50) }))
      .filter((a) => a.name)
      .slice(0, 40),
    research: (Array.isArray(p.research) ? p.research : [])
      .map((r) => ({
        title: str(r && r.title, 500),
        venue: str(r && r.venue, 255),
        date: str(r && r.date, 50),
        link: str(r && r.link, 500),
        bullets: bullets(r && r.bullets),
      }))
      .filter((r) => r.title || r.bullets.length)
      .slice(0, 20),
  };
}

function emptyProfile() {
  return sanitizeProfile({});
}

module.exports = { sanitizeProfile, emptyProfile, normalizeProficiency, hasAny, SKILL_CATEGORIES, PROFICIENCIES };
