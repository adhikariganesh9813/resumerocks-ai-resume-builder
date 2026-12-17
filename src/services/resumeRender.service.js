// Turns a generated resume object into the ATS-friendly HTML layout.
// Single column, no tables or text boxes: parsers read it top to bottom.

const layout = require('./resumeLayout');

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Users type "github.com/name" far more often than a full URL, so a scheme is
// added when missing. Returns null when there is nothing linkable.
function toUrl(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text;
  if (/^www\./i.test(text) || /^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(text)) return `https://${text}`;
  return null;
}

function link(value, label) {
  const url = toUrl(value);
  const text = escapeHtml(label == null ? value : label);
  if (!url) return text;
  return `<a class="r-url" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
}

// An unfinished degree shows its end date as "December 2026 (Expected)".
// Appended here rather than stored, so ticking the checkbox is enough and the
// user never has to type it — and it can't end up doubled.
function educationDates(entry) {
  let end = (entry.endDate || '').trim();
  if (!entry.completed && end && !/\(expected\)/i.test(end)) end = `${end} (Expected)`;
  return [entry.startDate, end].filter(Boolean).join(' - ');
}

function section(title, body) {
  if (!body) return '';
  return `<section class="r-section">
  <h2 class="r-section-title">${escapeHtml(title)}</h2>
  ${body}
</section>`;
}

function contactLine(personalInfo) {
  const parts = [];
  if (personalInfo.email) {
    parts.push(
      `<a class="r-url" href="mailto:${escapeHtml(personalInfo.email)}">${escapeHtml(personalInfo.email)}</a>`
    );
  }
  if (personalInfo.phone) parts.push(escapeHtml(personalInfo.phone));
  if (personalInfo.location) parts.push(escapeHtml(personalInfo.location));
  return parts.join(' | ');
}

function linksLine(personalInfo) {
  return layout
    .contactLinks(personalInfo)
    .map(({ label, value }) => `<strong>${escapeHtml(label)}:</strong> ${link(value)}`)
    .join(' | ');
}

function renderSkills(skills) {
  const rows = layout
    .skillRows(skills)
    .map((r) => `<li>${r.label ? `<strong>${escapeHtml(r.label)}:</strong> ` : ''}${escapeHtml(r.text)}</li>`)
    .join('');
  return rows ? `<ul class="r-list">${rows}</ul>` : '';
}

function renderEducation(education, certifications, coursework) {
  const entries = (education || [])
    .map((e) => {
      const degreeLine = [e.degree, e.gpa ? `GPA: ${e.gpa}` : null].filter(Boolean).map(escapeHtml).join(' | ');
      const dates = escapeHtml(educationDates(e));
      return `<div class="r-entry">
  <div class="r-entry-row"><span class="r-strong">${escapeHtml(e.institution)}</span><span class="r-right r-strong">${escapeHtml(e.location)}</span></div>
  <div class="r-entry-row"><span>${degreeLine}</span><span class="r-right">${dates}</span></div>
</div>`;
    })
    .join('');

  const extras = [];
  if (certifications && certifications.length) {
    const list = certifications
      .map((c) => (c.issuer ? `${c.name} (${c.issuer})` : c.name))
      .filter(Boolean)
      .map(escapeHtml)
      .join(', ');
    if (list) extras.push(`<li><strong>Certifications:</strong> ${list}</li>`);
  }
  if (coursework && coursework.length) {
    extras.push(`<li><strong>Relevant Coursework:</strong> ${coursework.map(escapeHtml).join(', ')}</li>`);
  }

  const extrasHtml = extras.length ? `<ul class="r-list">${extras.join('')}</ul>` : '';
  return entries || extrasHtml ? entries + extrasHtml : '';
}

function renderExperience(experience) {
  return (experience || [])
    .map((e) => {
      const dates = [e.startDate, e.endDate].filter(Boolean).map(escapeHtml).join(' - ');
      const bullets = (e.bullets || [])
        .map((b) => `<li>${escapeHtml(b)}</li>`)
        .join('');
      return `<div class="r-entry">
  <div class="r-entry-row"><span class="r-strong">${escapeHtml(e.company)}</span><span class="r-right r-strong">${escapeHtml(e.location)}</span></div>
  <div class="r-entry-row"><span class="r-italic">${escapeHtml(e.title)}</span><span class="r-right">${dates}</span></div>
  ${bullets ? `<ul class="r-bullets">${bullets}</ul>` : ''}
</div>`;
    })
    .join('');
}

function renderProjects(projects) {
  return (projects || [])
    .map((p) => {
      const tech = (p.technologies || []).length
        ? ` | <span class="r-italic">${p.technologies.map(escapeHtml).join(', ')}</span>`
        : '';
      const url = p.link ? ` <span class="r-link">(${link(p.link)})</span>` : '';
      const bullets = (p.bullets || []).map((b) => `<li>${escapeHtml(b)}</li>`).join('');
      return `<div class="r-entry">
  <div><span class="r-strong">${escapeHtml(p.name)}</span>${tech}${url}</div>
  ${bullets ? `<ul class="r-bullets">${bullets}</ul>` : ''}
</div>`;
    })
    .join('');
}

function bulletList(bullets) {
  const items = (bullets || []).map((b) => `<li>${escapeHtml(b)}</li>`).join('');
  return items ? `<ul class="r-bullets">${items}</ul>` : '';
}

function renderLeadership(leadership) {
  return (leadership || [])
    .map(
      (e) => `<div class="r-entry">
  <div class="r-entry-row"><span class="r-strong">${escapeHtml(e.organization)}</span><span class="r-right r-strong">${escapeHtml(e.location)}</span></div>
  <div class="r-entry-row"><span class="r-italic">${escapeHtml(e.role)}</span><span class="r-right">${escapeHtml(layout.dateRange(e))}</span></div>
  ${bulletList(e.bullets)}
</div>`
    )
    .join('');
}

function renderResearch(research) {
  return (research || [])
    .map((r) => {
      const details = [
        r.venue ? `<span class="r-italic">${escapeHtml(r.venue)}</span>` : '',
        r.link ? `<span class="r-link">${link(r.link)}</span>` : '',
      ].filter(Boolean);
      return `<div class="r-entry">
  <div class="r-entry-row"><span class="r-strong">${escapeHtml(r.title)}</span><span class="r-right">${escapeHtml(r.date)}</span></div>
  ${details.length ? `<div>${details.join(' | ')}</div>` : ''}
  ${bulletList(r.bullets)}
</div>`;
    })
    .join('');
}

function renderAwards(awards) {
  const items = (awards || [])
    .filter((a) => a.name)
    .map((a) => `<li>${escapeHtml(layout.awardLine(a))}</li>`)
    .join('');
  return items ? `<ul class="r-list">${items}</ul>` : '';
}

function renderLanguages(languages) {
  const list = (languages || [])
    .filter((l) => l.name)
    .map((l) => (l.proficiency ? `${l.name} (${l.proficiency})` : l.name))
    .map(escapeHtml)
    .join(', ');
  return list ? `<ul class="r-list"><li>${list}</li></ul>` : '';
}

// Section order comes from resumeLayout.sectionOrder, shared with the PDF and
// Word files. Empty sections are left out.
function renderResumeHtml(resume) {
  const p = resume.personalInfo || {};
  const bodies = {
    summary: () => (resume.summary ? `<p class="r-summary">${escapeHtml(resume.summary)}</p>` : ''),
    education: () => renderEducation(resume.education, resume.certifications, resume.coursework),
    skills: () => renderSkills(resume.skills || {}),
    experience: () => renderExperience(resume.experience),
    projects: () => renderProjects(resume.projects),
    research: () => renderResearch(resume.research),
    leadership: () => renderLeadership(resume.leadership),
    awards: () => renderAwards(resume.awards),
    languages: () => renderLanguages(resume.languages),
  };

  return `<article class="resume">
  <header class="r-header">
    <h1 class="r-name">${escapeHtml(p.fullName)}</h1>
    <div class="r-contact">${contactLine(p)}</div>
    <div class="r-contact">${linksLine(p)}</div>
  </header>
  ${layout
    .sectionOrder(resume)
    .map((key) => section(layout.headingFor(key, resume), bodies[key]()))
    .join('\n  ')}
</article>`;
}

// Flat text version — used later for the match-score feature, and handy for debugging.
function renderResumeText(resume) {
  const p = resume.personalInfo || {};
  const lines = [p.fullName, [p.email, p.phone, p.location].filter(Boolean).join(' '), resume.summary || ''];

  (resume.education || []).forEach((e) => lines.push(`${e.institution} ${e.degree}`));
  (resume.certifications || []).forEach((c) => lines.push(c.name));
  if (resume.coursework && resume.coursework.length) lines.push(resume.coursework.join(', '));

  layout.skillRows(resume.skills).forEach((r) => lines.push(r.label ? `${r.label}: ${r.text}` : r.text));

  (resume.experience || []).forEach((e) => {
    lines.push(`${e.title} ${e.company}`);
    (e.bullets || []).forEach((b) => lines.push(b));
  });

  (resume.projects || []).forEach((pr) => {
    lines.push(`${pr.name} ${(pr.technologies || []).join(', ')}`);
    (pr.bullets || []).forEach((b) => lines.push(b));
  });

  (resume.research || []).forEach((r) => {
    lines.push(`${r.title} ${r.venue || ''}`.trim());
    (r.bullets || []).forEach((b) => lines.push(b));
  });

  (resume.leadership || []).forEach((e) => {
    lines.push(`${e.role} ${e.organization}`.trim());
    (e.bullets || []).forEach((b) => lines.push(b));
  });

  (resume.awards || []).forEach((a) => lines.push(layout.awardLine(a)));

  return lines.filter(Boolean).join('\n');
}

module.exports = { renderResumeHtml, renderResumeText, escapeHtml, toUrl, educationDates };
