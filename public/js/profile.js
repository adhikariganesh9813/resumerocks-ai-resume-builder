Auth.requirePage();

document.getElementById('signout-btn').addEventListener('click', Auth.signOut);

// Arriving straight from signup: explain why this page comes first.
if (new URLSearchParams(window.location.search).get('welcome') === '1') {
  const banner = document.getElementById('welcome-banner');
  if (banner) banner.hidden = false;
}

// ---------- Template cloning ----------

function addEntry(containerId, templateId) {
  const container = document.getElementById(containerId);
  const template = document.getElementById(templateId);
  const node = template.content.firstElementChild.cloneNode(true);
  container.appendChild(node);
  initEntryCard(node);
  return node;
}

function initEntryCard(cardEl) {
  const removeBtn = cardEl.querySelector(':scope > .entry-card-header > .btn-remove, :scope > .btn-remove');
  if (removeBtn) {
    removeBtn.addEventListener('click', () => cardEl.remove());
  }

  cardEl.querySelectorAll('.tag-input').forEach(initTagInput);

  const addBulletBtn = cardEl.querySelector('.btn-add-bullet');
  if (addBulletBtn) {
    const bulletsList = cardEl.querySelector('.bullets-list');
    addBulletBtn.addEventListener('click', () => addBulletRow(bulletsList));
  }
}

function addBulletRow(bulletsList, text) {
  const template = document.getElementById('bullet-row-template');
  const node = template.content.firstElementChild.cloneNode(true);
  if (text) node.querySelector('textarea').value = text;
  node.querySelector('.btn-remove-bullet').addEventListener('click', () => node.remove());
  bulletsList.appendChild(node);
}

// ---------- Tag inputs (chips) ----------

function initTagInput(wrapperEl) {
  if (wrapperEl.dataset.tagInputReady) return;
  wrapperEl.dataset.tagInputReady = 'true';

  const entryEl = wrapperEl.querySelector('.tag-entry');

  entryEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag(wrapperEl, entryEl.value);
      entryEl.value = '';
    }
  });

  entryEl.addEventListener('blur', () => {
    if (entryEl.value.trim()) {
      addTag(wrapperEl, entryEl.value);
      entryEl.value = '';
    }
  });
}

function addTag(wrapperEl, text) {
  const value = text.trim();
  if (!value) return;
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = value;
  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.textContent = '✕';
  removeBtn.addEventListener('click', () => tag.remove());
  tag.appendChild(removeBtn);
  wrapperEl.querySelector('.tags').appendChild(tag);
}

function setTags(wrapperEl, tags) {
  wrapperEl.querySelector('.tags').innerHTML = '';
  (tags || []).forEach((t) => addTag(wrapperEl, t));
}

function getTags(wrapperEl) {
  return Array.from(wrapperEl.querySelectorAll('.tags .tag')).map(
    (tag) => tag.firstChild.textContent
  );
}

function getBullets(cardEl) {
  return Array.from(cardEl.querySelectorAll('.bullets-list textarea'))
    .map((t) => t.value.trim())
    .filter(Boolean);
}

// ---------- Add-entry buttons ----------

const CONTAINER_ID = {
  education: 'education-list',
  certification: 'certifications-list',
  experience: 'experience-list',
  project: 'projects-list',
  language: 'languages-list',
  leadership: 'leadership-list',
  award: 'awards-list',
  research: 'research-list',
};

document.querySelectorAll('[data-add]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const type = btn.dataset.add;
    addEntry(CONTAINER_ID[type], `${type}-template`);
  });
});

// ---------- Skills: field presets and categories the user names ----------

// A starting point per field. Applying one never deletes a skill: categories
// that already have skills stay, empty ones are replaced by the preset's.
const SKILL_PRESETS = {
  tech: ['Programming Languages', 'Frameworks/Tools'],
  business: ['Software & Tools', 'Analytics', 'Business Skills'],
  healthcare: ['Clinical Skills', 'Medical Software'],
  design: ['Design Tools', 'Creative Skills'],
  education: ['Teaching Skills', 'Classroom Technology'],
  general: ['Skills'],
};

const skillCategoriesEl = document.getElementById('skill-categories');

function addSkillCategory(name, items) {
  const node = document.getElementById('skill-category-template').content.firstElementChild.cloneNode(true);
  node.querySelector('.skill-category-name').value = name || '';
  node.querySelector('.btn-remove').addEventListener('click', () => node.remove());
  const tagInput = node.querySelector('.tag-input');
  initTagInput(tagInput);
  setTags(tagInput, items || []);
  skillCategoriesEl.appendChild(node);
  return node;
}

function getSkillCategories() {
  return Array.from(skillCategoriesEl.querySelectorAll('.skill-category')).map((node) => ({
    name: node.querySelector('.skill-category-name').value.trim(),
    items: getTags(node.querySelector('.tag-input')),
  }));
}

// Highlights the field preset whose categories are all present, so a loaded
// profile shows where it started from.
function markMatchingPreset() {
  const have = new Set(getSkillCategories().map((c) => c.name.toLowerCase()));
  const match = Object.keys(SKILL_PRESETS).find((key) => SKILL_PRESETS[key].every((n) => have.has(n.toLowerCase())));
  document.querySelectorAll('.preset-chip').forEach((chip) => chip.classList.toggle('is-active', chip.dataset.preset === match));
}

function applyPreset(key) {
  const keep = getSkillCategories().filter((c) => c.items.length);
  skillCategoriesEl.innerHTML = '';
  keep.forEach((c) => addSkillCategory(c.name, c.items));
  const have = new Set(keep.map((c) => c.name.toLowerCase()));
  SKILL_PRESETS[key].filter((name) => !have.has(name.toLowerCase())).forEach((name) => addSkillCategory(name, []));
  document.querySelectorAll('.preset-chip').forEach((chip) => chip.classList.toggle('is-active', chip.dataset.preset === key));
  const first = skillCategoriesEl.querySelector('.skill-category .tag-entry');
  if (first) first.focus();
}

document.querySelectorAll('.preset-chip').forEach((chip) =>
  chip.addEventListener('click', () => applyPreset(chip.dataset.preset))
);
document.getElementById('add-skill-category').addEventListener('click', () => {
  addSkillCategory('', []).querySelector('.skill-category-name').focus();
});

// ---------- Optional sections (shown once added or when they have entries) ----------

const OPTIONAL_SECTIONS = {
  leadership: { card: 'leadership-card', list: 'leadership-list', template: 'leadership-template' },
  research: { card: 'research-card', list: 'research-list', template: 'research-template' },
  awards: { card: 'awards-card', list: 'awards-list', template: 'award-template' },
};

function refreshAddSectionCard() {
  const buttons = document.querySelectorAll('.add-section-btn');
  buttons.forEach((btn) => {
    btn.hidden = !document.getElementById(OPTIONAL_SECTIONS[btn.dataset.section].card).hidden;
  });
  document.getElementById('add-section-card').hidden = Array.from(buttons).every((b) => b.hidden);
}

function showSection(key, { addEntry: withEntry = false, focus = false } = {}) {
  const cfg = OPTIONAL_SECTIONS[key];
  const card = document.getElementById(cfg.card);
  card.hidden = false;
  if (withEntry && !document.querySelector(`#${cfg.list} .entry-card`)) addEntry(cfg.list, cfg.template);
  refreshAddSectionCard();
  if (focus) {
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const input = card.querySelector('.entry-card input');
    if (input) setTimeout(() => input.focus({ preventScroll: true }), 350);
  }
}

document.querySelectorAll('.add-section-btn').forEach((btn) =>
  btn.addEventListener('click', () => showSection(btn.dataset.section, { addEntry: true, focus: true }))
);

// ---------- Coursework tag input (static, not templated) ----------

initTagInput(document.getElementById('coursework'));

// ---------- Serialize form -> ResumeProfile JSON ----------

function fieldValue(cardEl, fieldName) {
  const el = cardEl.querySelector(`[data-field="${fieldName}"]`);
  return el ? el.value.trim() : '';
}

function isChecked(cardEl, fieldName) {
  const el = cardEl.querySelector(`[data-field="${fieldName}"]`);
  return Boolean(el && el.checked);
}

function serializeForm() {
  const profile = {
    personalInfo: {
      fullName: document.getElementById('fullName').value.trim(),
      email: document.getElementById('email').value.trim(),
      phone: document.getElementById('phone').value.trim(),
      location: document.getElementById('location').value.trim(),
      linkedin: document.getElementById('linkedin').value.trim(),
      github: document.getElementById('github').value.trim(),
      website: document.getElementById('website').value.trim(),
    },
    summary: document.getElementById('summary').value.trim(),
    skills: {
      title: document.getElementById('skills-title').value,
      categories: getSkillCategories(),
    },
    education: [],
    certifications: [],
    coursework: getTags(document.getElementById('coursework')),
    experience: [],
    projects: [],
    languages: [],
    leadership: [],
    awards: [],
    research: [],
  };

  document.querySelectorAll('#education-list .entry-card').forEach((card) => {
    profile.education.push({
      institution: fieldValue(card, 'institution'),
      location: fieldValue(card, 'location'),
      degree: fieldValue(card, 'degree'),
      gpa: fieldValue(card, 'gpa'),
      startDate: fieldValue(card, 'startDate'),
      endDate: fieldValue(card, 'endDate'),
      completed: isChecked(card, 'completed'),
    });
  });

  document.querySelectorAll('#certifications-list .entry-card').forEach((card) => {
    profile.certifications.push({
      name: fieldValue(card, 'name'),
      issuer: fieldValue(card, 'issuer'),
    });
  });

  document.querySelectorAll('#experience-list .entry-card').forEach((card) => {
    profile.experience.push({
      company: fieldValue(card, 'company'),
      location: fieldValue(card, 'location'),
      title: fieldValue(card, 'title'),
      startDate: fieldValue(card, 'startDate'),
      endDate: fieldValue(card, 'endDate'),
      bullets: getBullets(card),
    });
  });

  document.querySelectorAll('#projects-list .entry-card').forEach((card) => {
    profile.projects.push({
      name: fieldValue(card, 'name'),
      link: fieldValue(card, 'link'),
      technologies: getTags(card.querySelector('.tag-input')),
      bullets: getBullets(card),
    });
  });

  document.querySelectorAll('#languages-list .entry-card').forEach((card) => {
    profile.languages.push({
      name: fieldValue(card, 'name'),
      proficiency: fieldValue(card, 'proficiency'),
    });
  });

  document.querySelectorAll('#leadership-list .entry-card').forEach((card) => {
    profile.leadership.push({
      organization: fieldValue(card, 'organization'),
      role: fieldValue(card, 'role'),
      location: fieldValue(card, 'location'),
      startDate: fieldValue(card, 'startDate'),
      endDate: fieldValue(card, 'endDate'),
      bullets: getBullets(card),
    });
  });

  document.querySelectorAll('#awards-list .entry-card').forEach((card) => {
    profile.awards.push({
      name: fieldValue(card, 'name'),
      issuer: fieldValue(card, 'issuer'),
      date: fieldValue(card, 'date'),
    });
  });

  document.querySelectorAll('#research-list .entry-card').forEach((card) => {
    profile.research.push({
      title: fieldValue(card, 'title'),
      venue: fieldValue(card, 'venue'),
      date: fieldValue(card, 'date'),
      link: fieldValue(card, 'link'),
      bullets: getBullets(card),
    });
  });

  return profile;
}

// ---------- Populate form <- saved ResumeProfile JSON ----------

function populateForm(profile) {
  const p = profile.personalInfo || {};
  document.getElementById('fullName').value = p.fullName || '';
  document.getElementById('email').value = p.email || '';
  document.getElementById('phone').value = p.phone || '';
  document.getElementById('location').value = p.location || '';
  document.getElementById('linkedin').value = p.linkedin || '';
  document.getElementById('github').value = p.github || '';
  document.getElementById('website').value = p.website || '';
  document.getElementById('summary').value = profile.summary || '';

  const skills = profile.skills || {};
  skillCategoriesEl.innerHTML = '';
  (skills.categories || []).forEach((c) => addSkillCategory(c.name, c.items));
  markMatchingPreset();
  const titleSelect = document.getElementById('skills-title');
  titleSelect.value = ['Skills', 'Technical Skills'].includes(skills.title) ? skills.title : '';
  setTags(document.getElementById('coursework'), profile.coursework || []);

  (profile.education || []).forEach((entry) => {
    const card = addEntry('education-list', 'education-template');
    Object.keys(entry).forEach((key) => {
      const el = card.querySelector(`[data-field="${key}"]`);
      if (!el) return;
      if (el.type === 'checkbox') el.checked = Boolean(entry[key]);
      else el.value = entry[key];
    });
  });

  (profile.certifications || []).forEach((entry) => {
    const card = addEntry('certifications-list', 'certification-template');
    Object.keys(entry).forEach((key) => {
      const el = card.querySelector(`[data-field="${key}"]`);
      if (el) el.value = entry[key];
    });
  });

  (profile.experience || []).forEach((entry) => {
    const card = addEntry('experience-list', 'experience-template');
    ['company', 'location', 'title', 'startDate', 'endDate'].forEach((key) => {
      const el = card.querySelector(`[data-field="${key}"]`);
      if (el) el.value = entry[key] || '';
    });
    const bulletsList = card.querySelector('.bullets-list');
    (entry.bullets || []).forEach((text) => addBulletRow(bulletsList, text));
  });

  (profile.projects || []).forEach((entry) => {
    const card = addEntry('projects-list', 'project-template');
    ['name', 'link'].forEach((key) => {
      const el = card.querySelector(`[data-field="${key}"]`);
      if (el) el.value = entry[key] || '';
    });
    setTags(card.querySelector('.tag-input'), entry.technologies || []);
    const bulletsList = card.querySelector('.bullets-list');
    (entry.bullets || []).forEach((text) => addBulletRow(bulletsList, text));
  });

  (profile.languages || []).forEach((entry) => {
    const card = addEntry('languages-list', 'language-template');
    ['name', 'proficiency'].forEach((key) => {
      const el = card.querySelector(`[data-field="${key}"]`);
      if (el) el.value = entry[key] || '';
    });
  });

  const fill = (listId, templateId, entries, fields) =>
    (entries || []).forEach((entry) => {
      const card = addEntry(listId, templateId);
      fields.forEach((key) => {
        const el = card.querySelector(`[data-field="${key}"]`);
        if (el) el.value = entry[key] || '';
      });
      const bulletsList = card.querySelector('.bullets-list');
      if (bulletsList) (entry.bullets || []).forEach((text) => addBulletRow(bulletsList, text));
    });
  fill('leadership-list', 'leadership-template', profile.leadership, ['organization', 'role', 'location', 'startDate', 'endDate']);
  fill('awards-list', 'award-template', profile.awards, ['name', 'issuer', 'date']);
  fill('research-list', 'research-template', profile.research, ['title', 'venue', 'date', 'link']);

  // An optional section is shown when it has entries.
  if ((profile.leadership || []).length) showSection('leadership');
  if ((profile.awards || []).length) showSection('awards');
  if ((profile.research || []).length) showSection('research');
  refreshAddSectionCard();
}

// ---------- Save / load ----------

function setStatus(message, isError) {
  const status = document.getElementById('save-status');
  status.textContent = message;
  status.classList.toggle('is-error', Boolean(isError));
}

// What was last saved (or loaded). Compared with the form to detect unsaved edits.
let savedSnapshot = null;
const snapshot = () => JSON.stringify(serializeForm());
const isDirty = () => savedSnapshot !== null && snapshot() !== savedSnapshot;

const saveBtn = document.getElementById('save-btn');

async function save() {
  saveBtn.disabled = true;
  setStatus('Saving...');
  try {
    const saved = await api.saveProfile(serializeForm());
    // The server drops empty entries and trims values; show exactly what was stored.
    clearForm();
    populateForm(saved);
    if (!saved.education.length && !saved.experience.length) addBlankStarterEntries();
    savedSnapshot = snapshot();
    refreshChecklist();
    setStatus('Saved');
    setTimeout(() => {
      if (!isDirty()) setStatus('');
    }, 3000);
    return true;
  } catch (err) {
    setStatus(err.message, true);
    return false;
  } finally {
    saveBtn.disabled = false;
  }
}

saveBtn.addEventListener('click', save);

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    save();
  }
});

window.addEventListener('beforeunload', (e) => {
  if (isDirty()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// Cheap enough to recompute on every edit; debounced so typing stays smooth.
let changeTimer = null;
document.addEventListener('input', () => {
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    refreshChecklist();
    if (isDirty()) setStatus('Unsaved changes');
  }, 400);
});
document.addEventListener('click', (e) => {
  if (e.target.closest('.btn-remove, .btn-remove-bullet, .tag button, .btn-add, .btn-add-bullet')) {
    setTimeout(() => {
      refreshChecklist();
      if (isDirty()) setStatus('Unsaved changes');
    }, 0);
  }
});

function clearForm() {
  ['fullName', 'email', 'phone', 'location', 'linkedin', 'github', 'website', 'summary'].forEach((id) => {
    document.getElementById(id).value = '';
  });
  document.getElementById('skills-title').value = '';
  skillCategoriesEl.innerHTML = '';
  markMatchingPreset();
  setTags(document.getElementById('coursework'), []);
  Object.values(CONTAINER_ID).forEach((id) => {
    document.getElementById(id).innerHTML = '';
  });
}

function addBlankStarterEntries() {
  addEntry('education-list', 'education-template');
  addEntry('experience-list', 'experience-template');
  addEntry('projects-list', 'project-template');
  addEntry('languages-list', 'language-template');
}

// ---------- Import ----------

const lower = (v) => String(v || '').trim().toLowerCase();

function hasContent(profile) {
  return Boolean(
    profile.personalInfo.fullName ||
      profile.summary ||
      profile.experience.length ||
      profile.education.length ||
      profile.projects.length ||
      (profile.leadership || []).length ||
      (profile.awards || []).length ||
      (profile.research || []).length ||
      profile.skills.categories.some((c) => c.items.length)
  );
}

// Entries the form holds but the user never filled in (blank starter cards).
function withoutEmpty(profile) {
  const filled = (entry) =>
    Object.entries(entry).some(([key, v]) => key !== 'completed' && (Array.isArray(v) ? v.length : v));
  return {
    ...profile,
    education: profile.education.filter(filled),
    certifications: profile.certifications.filter(filled),
    experience: profile.experience.filter(filled),
    projects: profile.projects.filter(filled),
    languages: profile.languages.filter(filled),
    leadership: (profile.leadership || []).filter(filled),
    awards: (profile.awards || []).filter(filled),
    research: (profile.research || []).filter(filled),
    skills: {
      ...profile.skills,
      categories: profile.skills.categories.filter((c) => c.items.length),
    },
  };
}

function unionTags(a, b) {
  const seen = new Set(a.map(lower));
  return a.concat(b.filter((t) => !seen.has(lower(t)) && seen.add(lower(t))));
}

// Adds entries from `incoming` that `current` lacks. An entry already present
// keeps the user's version, with only its empty fields filled from the import.
function mergeList(current, incoming, keyOf) {
  const result = current.map((entry) => ({ ...entry }));
  incoming.forEach((entry) => {
    const existing = result.find((r) => keyOf(r) && keyOf(r) === keyOf(entry));
    if (!existing) {
      result.push(entry);
      return;
    }
    Object.keys(entry).forEach((k) => {
      const empty = Array.isArray(existing[k]) ? !existing[k].length : !existing[k];
      if (empty) existing[k] = entry[k];
    });
  });
  return result;
}

function mergeProfiles(current, incoming, mode) {
  const personalInfo = {};
  Object.keys(current.personalInfo).forEach((k) => {
    personalInfo[k] =
      mode === 'replace'
        ? incoming.personalInfo[k] || current.personalInfo[k]
        : current.personalInfo[k] || incoming.personalInfo[k];
  });

  if (mode === 'replace') {
    return { ...incoming, personalInfo, summary: incoming.summary || current.summary };
  }

  // Skills: the user's categories first; an imported category with the same
  // name adds its new skills, any other imported category is added after.
  const skillCategories = current.skills.categories.map((c) => ({ ...c, items: c.items.slice() }));
  (incoming.skills.categories || []).forEach((c) => {
    const same = skillCategories.find((s) => lower(s.name) === lower(c.name));
    if (same) same.items = unionTags(same.items, c.items);
    else skillCategories.push({ ...c, items: c.items.slice() });
  });
  return {
    personalInfo,
    summary: current.summary || incoming.summary,
    skills: {
      title: current.skills.title || incoming.skills.title || '',
      categories: skillCategories,
    },
    education: mergeList(current.education, incoming.education, (e) => lower(e.institution) + '|' + lower(e.degree)),
    certifications: mergeList(current.certifications, incoming.certifications, (c) => lower(c.name)),
    coursework: unionTags(current.coursework, incoming.coursework),
    experience: mergeList(current.experience, incoming.experience, (e) => lower(e.company) + '|' + lower(e.title)),
    projects: mergeList(current.projects, incoming.projects, (p) => lower(p.name)),
    languages: mergeList(current.languages, incoming.languages, (l) => lower(l.name)),
    leadership: mergeList(current.leadership || [], incoming.leadership || [], (e) => lower(e.organization) + '|' + lower(e.role)),
    awards: mergeList(current.awards || [], incoming.awards || [], (a) => lower(a.name)),
    research: mergeList(current.research || [], incoming.research || [], (r) => lower(r.title)),
  };
}

const SOURCE_LABELS = {
  linkedin_pdf: 'your LinkedIn profile PDF',
  linkedin_zip: 'your LinkedIn data archive',
  resume_pdf: 'your resume',
  resume_docx: 'your resume',
  text: 'the pasted text',
};

const importStatus = document.getElementById('import-status');
function setImportStatus(message, kind) {
  importStatus.textContent = message;
  importStatus.className = `import-status${kind ? ` is-${kind}` : ''}`;
}

function describeCounts(c) {
  const parts = [
    [c.experience, 'role'],
    [c.education, 'school'],
    [c.projects, 'project'],
    [c.skills, 'skill'],
    [c.certifications, 'certification'],
    [c.languages, 'language'],
    [c.leadership, 'activity', 'activities'],
    [c.awards, 'award'],
    [c.research, 'research entry', 'research entries'],
  ]
    .filter(([n]) => n)
    .map(([n, word, plural]) => `${n} ${n === 1 ? word : plural || `${word}s`}`);
  return parts.length ? parts.join(', ') : 'your details';
}

// Merges an import into the form and saves it straight away, so the user's only
// job afterwards is the short "Still to fill in" list.
async function applyImport(result) {
  const current = withoutEmpty(serializeForm());
  const mode = hasContent(current)
    ? document.querySelector('input[name="importMode"]:checked').value
    : 'replace';
  const merged = mergeProfiles(current, result.profile, mode);

  clearForm();
  populateForm(merged);
  if (!merged.education.length && !merged.experience.length) addBlankStarterEntries();
  document.getElementById('import-mode').hidden = false;

  const saved = await save();
  refreshChecklist(result.source);
  const what = `Imported ${describeCounts(result.counts)} from ${SOURCE_LABELS[result.source] || 'the file'}`;
  setImportStatus(
    saved
      ? `${what} and saved it to your profile. Add anything listed under "Still to fill in" below.`
      : `${what}. It could not be saved yet. Review the form below, then click Save Profile.`,
    saved ? 'done' : 'error'
  );
}

// After an import, bring the result and the to-do list into view.
function showImportResult() {
  const checklist = document.getElementById('checklist');
  (checklist.hidden ? document.getElementById('import-status') : checklist).scrollIntoView({
    behavior: 'smooth',
    block: 'center',
  });
}

let importing = false;
async function importFile(fileOrText) {
  if (importing) throw new Error('An import is already running.');
  importing = true;
  document.getElementById('dropzone').classList.add('is-busy');
  setImportStatus(
    typeof fileOrText === 'string' || !/\.zip$/i.test(fileOrText.name)
      ? 'Reading your details... this takes about 15-30 seconds.'
      : 'Reading your LinkedIn archive...',
    'busy'
  );
  try {
    await applyImport(await api.importProfile(fileOrText));
  } catch (err) {
    setImportStatus(err.message, 'error');
    throw err;
  } finally {
    importing = false;
    document.getElementById('dropzone').classList.remove('is-busy');
    document.getElementById('import-file').value = '';
  }
}

// The plain dropzone and pasted text show errors in the import card itself.
async function runImport(fileOrText) {
  try {
    await importFile(fileOrText);
    showImportResult();
  } catch (err) {}
}

// The guided LinkedIn pop-up shows its own errors and closes when done.
async function importFromLinkedIn(file) {
  await importFile(file);
  setTimeout(() => {
    LinkedInImport.close();
    showImportResult();
  }, 600);
}

document.querySelectorAll('[data-li-logo]').forEach((el) => (el.innerHTML = LinkedInImport.LOGO));
document.querySelectorAll('[data-li-open]').forEach((btn) =>
  btn.addEventListener('click', () => LinkedInImport.open(importFromLinkedIn))
);

const dropzone = document.getElementById('dropzone');
document.getElementById('import-file').addEventListener('change', (e) => {
  if (e.target.files[0]) runImport(e.target.files[0]);
});
['dragenter', 'dragover'].forEach((type) =>
  dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    dropzone.classList.add('is-over');
  })
);
['dragleave', 'drop'].forEach((type) =>
  dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-over');
  })
);
dropzone.addEventListener('drop', (e) => {
  const file = e.dataTransfer && e.dataTransfer.files[0];
  if (file) runImport(file);
});
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    document.getElementById('import-file').click();
  }
});
document.getElementById('import-text-btn').addEventListener('click', () => {
  const text = document.getElementById('import-text').value.trim();
  if (text.length < 80) {
    setImportStatus('Paste more of your profile or resume first.', 'error');
    return;
  }
  runImport(text);
});

// ---------- "Still to fill in" checklist ----------

function jumpTo(element) {
  element.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (element.focus) setTimeout(() => element.focus({ preventScroll: true }), 300);
  element.classList.add('is-highlighted');
  setTimeout(() => element.classList.remove('is-highlighted'), 1600);
}

function refreshChecklist(source) {
  const p = serializeForm();
  const items = [];
  const need = (label, el) => items.push({ label, el });

  if (!p.personalInfo.fullName) need('Full name', document.getElementById('fullName'));
  if (!p.personalInfo.email) need('Email', document.getElementById('email'));
  if (!p.personalInfo.phone) need('Phone', document.getElementById('phone'));
  if (!p.personalInfo.location) need('Location', document.getElementById('location'));
  if (!p.personalInfo.linkedin) need('LinkedIn URL', document.getElementById('linkedin'));
  if (!p.personalInfo.github && !p.personalInfo.website) {
    need('GitHub or portfolio (if you have one)', document.getElementById('website'));
  }
  if (!p.summary) need('Professional summary', document.getElementById('summary'));
  if (!p.skills.categories.some((c) => c.items.length)) {
    need('Skills', document.querySelector('#skill-categories .tag-entry') || document.querySelector('.preset-chip'));
  }

  document.querySelectorAll('#education-list .entry-card').forEach((card) => {
    const name = fieldValue(card, 'institution');
    if (!name) return;
    if (!fieldValue(card, 'endDate')) need(`End date (${name})`, card.querySelector('[data-field="endDate"]'));
  });
  document.querySelectorAll('#experience-list .entry-card').forEach((card) => {
    const name = fieldValue(card, 'company') || fieldValue(card, 'title');
    if (!name) return;
    if (!getBullets(card).length) need(`Bullet points (${name})`, card.querySelector('.btn-add-bullet'));
    if (!fieldValue(card, 'location')) need(`Location (${name})`, card.querySelector('[data-field="location"]'));
  });
  document.querySelectorAll('#projects-list .entry-card').forEach((card) => {
    const name = fieldValue(card, 'name');
    if (!name) return;
    if (!getTags(card.querySelector('.tag-input')).length) {
      need(`Technologies (${name})`, card.querySelector('.tag-input .tag-entry'));
    }
    if (!getBullets(card).length) need(`Description (${name})`, card.querySelector('.btn-add-bullet'));
  });
  const hasStory = ['#experience-list', '#projects-list', '#leadership-list', '#research-list'].some((id) =>
    document.querySelector(`${id} .entry-card`)
  );
  if (!hasStory) {
    need('At least one experience, project, activity or research entry', document.querySelector('[data-add="experience"]'));
  }

  const card = document.getElementById('checklist');
  const list = document.getElementById('checklist-items');
  if (source) {
    document.getElementById('checklist-subtitle').textContent =
      source.startsWith('linkedin')
        ? 'LinkedIn exports leave these out. Add them yourself. Click an item to jump to it.'
        : 'These were not in the imported file. Click an item to jump to it.';
  }
  card.hidden = items.length === 0;
  list.innerHTML = '';
  items.forEach(({ label, el }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'checklist-item';
    button.textContent = label;
    button.addEventListener('click', () => el && jumpTo(el));
    list.appendChild(button);
  });
}

// ---------- Initial load ----------

(async () => {
  const importPanel = document.getElementById('import');
  const params = new URLSearchParams(window.location.search);
  const wantsImport = params.get('welcome') === '1' || window.location.hash === '#import';
  let isNewProfile = false;
  let pending = null;

  // An import finished on the dashboard: merge and save it here.
  if (params.get('imported') === '1') {
    try {
      pending = JSON.parse(sessionStorage.getItem(PENDING_IMPORT_KEY) || 'null');
      sessionStorage.removeItem(PENDING_IMPORT_KEY);
    } catch (e) {}
    history.replaceState(null, '', '/profile.html');
  }

  try {
    const profile = await api.getProfile();
    populateForm(profile);
    isNewProfile = !hasContent(profile);

    if (pending) {
      importPanel.open = true;
      await applyImport(pending);
    } else if (hasContent(profile)) {
      // Returning users see a collapsed import panel; it is one click away.
      importPanel.open = wantsImport;
      document.getElementById('import-mode').hidden = false;
    } else {
      // A brand-new profile: start with one blank entry per repeatable section
      // so the form isn't an empty page of buttons.
      addBlankStarterEntries();
    }
  } catch (err) {
    setStatus(err.message, true);
    addBlankStarterEntries();
  }

  savedSnapshot = snapshot();
  if (pending) {
    showImportResult();
    return;
  }
  refreshChecklist();
  if (wantsImport) importPanel.scrollIntoView({ block: 'start' });
  // A brand-new account: open the guided LinkedIn import straight away.
  if (params.get('welcome') === '1' && isNewProfile) LinkedInImport.open(importFromLinkedIn);
})();
