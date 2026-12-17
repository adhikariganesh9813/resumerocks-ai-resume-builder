// Section order and headings shared by the web preview, the PDF and the Word
// file, so the three always match.

const TECH_CATEGORIES = ['programming languages', 'frameworks/tools'];

// Students and new graduates lead with education; people with work experience
// and a finished degree lead with what they have done.
function isEarlyCareer(resume) {
  const education = resume.education || [];
  const experience = resume.experience || [];
  return experience.length === 0 || education.some((e) => !e.completed);
}

const EARLY_CAREER_ORDER = [
  'summary',
  'education',
  'skills',
  'experience',
  'research',
  'projects',
  'leadership',
  'awards',
  'languages',
];
const EXPERIENCED_ORDER = [
  'summary',
  'skills',
  'experience',
  'projects',
  'research',
  'education',
  'leadership',
  'awards',
  'languages',
];

function sectionOrder(resume) {
  return isEarlyCareer(resume) ? EARLY_CAREER_ORDER : EXPERIENCED_ORDER;
}

const HEADINGS = {
  summary: 'Professional Summary',
  education: 'Education',
  experience: 'Professional Experience',
  projects: 'Key Projects',
  research: 'Research & Publications',
  leadership: 'Leadership & Activities',
  awards: 'Awards & Honors',
  languages: 'Languages',
};

function skillCategories(skills) {
  return ((skills && skills.categories) || []).filter((c) => c && c.items && c.items.length);
}

// The heading the user chose, or "Technical Skills" for the classic technical
// categories and "Skills" for everything else.
function skillsHeading(skills) {
  const chosen = String((skills && skills.title) || '').trim();
  if (chosen) return chosen;
  return skillCategories(skills).some((c) => TECH_CATEGORIES.includes(String(c.name).toLowerCase()))
    ? 'Technical Skills'
    : 'Skills';
}

// One row per category: { label, text }. A single category called "Skills"
// (or named like the heading) is shown as a plain list with no label.
function skillRows(skills) {
  const categories = skillCategories(skills);
  const heading = skillsHeading(skills).toLowerCase();
  if (categories.length === 1) {
    const name = String(categories[0].name).toLowerCase();
    if (name === 'skills' || name === heading) return [{ label: null, text: categories[0].items.join(', ') }];
  }
  return categories.map((c) => ({ label: c.name, text: c.items.join(', ') }));
}

function headingFor(key, resume) {
  return key === 'skills' ? skillsHeading(resume.skills) : HEADINGS[key];
}

// "Dean's List, Texas Tech University (2024)"
function awardLine(award) {
  let line = award.name || '';
  if (award.issuer) line += `, ${award.issuer}`;
  if (award.date) line += ` (${award.date})`;
  return line;
}

function dateRange(entry) {
  return [entry.startDate, entry.endDate].filter(Boolean).join(' - ');
}

// The contact links under the name, in a fixed order.
function contactLinks(personalInfo) {
  const p = personalInfo || {};
  return [
    ['LinkedIn', p.linkedin],
    ['GitHub', p.github],
    ['Portfolio', p.website],
  ]
    .filter(([, value]) => value)
    .map(([label, value]) => ({ label, value }));
}

module.exports = {
  sectionOrder,
  isEarlyCareer,
  headingFor,
  skillsHeading,
  skillRows,
  skillCategories,
  awardLine,
  dateRange,
  contactLinks,
  HEADINGS,
};
