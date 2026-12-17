Auth.requirePage();

document.getElementById('signout-btn').addEventListener('click', Auth.signOut);

const TYPE_KEY = 'resumerocks_resume_type';
const DRAFT_KEY = 'resumerocks_jd_draft';
const TYPE_LABELS = { basic_match: 'Basic Match', max_match: 'Max Match', natural: 'Natural', ultra_match: 'Ultra Match' };

const jdInput = document.getElementById('job-description');
const jdCount = document.getElementById('jd-count');
const generateBtn = document.getElementById('generate-btn');
const generateNote = document.getElementById('generate-note');

function updateCount() {
  jdCount.textContent = `${jdInput.value.length} characters`;
}

// The draft survives a reload or an accidental navigation in this tab. It lives
// in sessionStorage only — job descriptions are never stored on the server.
try {
  const draft = sessionStorage.getItem(DRAFT_KEY);
  if (draft) jdInput.value = draft;
} catch (e) {}
updateCount();

jdInput.addEventListener('input', () => {
  updateCount();
  try {
    sessionStorage.setItem(DRAFT_KEY, jdInput.value);
  } catch (e) {}
});

// Remember the last resume type chosen.
try {
  const saved = localStorage.getItem(TYPE_KEY);
  const input = saved && document.querySelector(`input[name="resumeType"][value="${saved}"]`);
  if (input) input.checked = true;
} catch (e) {}
document.querySelectorAll('input[name="resumeType"]').forEach((input) =>
  input.addEventListener('change', () => {
    try {
      localStorage.setItem(TYPE_KEY, input.value);
    } catch (e) {}
  })
);

function escapeHtml(value) {
  const div = document.createElement('div');
  div.textContent = value;
  return div.innerHTML;
}

// ---------- Import from LinkedIn ----------

// The import runs here; the profile page then merges it into the form, saves it
// and shows what is still missing.
async function importFromLinkedIn(file) {
  const result = await api.importProfile(file);
  try {
    sessionStorage.setItem(PENDING_IMPORT_KEY, JSON.stringify(result));
  } catch (e) {
    throw new Error('Your browser blocked saving the import. Open My Profile and drop the file there instead.');
  }
  window.location.href = '/profile.html?imported=1';
}

document.querySelectorAll('[data-li-logo]').forEach((el) => (el.innerHTML = LinkedInImport.LOGO));
document.querySelectorAll('[data-li-open]').forEach((btn) =>
  btn.addEventListener('click', () => LinkedInImport.open(importFromLinkedIn))
);

// Show the big LinkedIn card while there is nothing to build a resume from,
// a slim reminder afterwards, and list past runs.
(async () => {
  try {
    const profile = await api.getProfile();
    const hasStory =
      profile.experience.length ||
      profile.projects.length ||
      (profile.leadership || []).length ||
      (profile.research || []).length;
    const isEmpty = !profile.personalInfo.fullName || !hasStory;
    document.getElementById('li-hero').hidden = !isEmpty;
    document.getElementById('li-strip').hidden = isEmpty;
  } catch (err) {
    // A failure here shouldn't block the page; generating will surface it.
  }
  if (new URLSearchParams(window.location.search).get('import') === 'linkedin') {
    LinkedInImport.open(importFromLinkedIn);
  }

  try {
    renderHistory(await api.listGenerations());
  } catch (err) {}
})();

function renderHistory(history) {
  const card = document.getElementById('history-card');
  const list = document.getElementById('history-list');
  card.hidden = history.length === 0;
  list.innerHTML = history
    .slice(0, 10)
    .map(
      (g) => `<li data-id="${encodeURIComponent(g.id)}">
        <a href="/result.html?id=${encodeURIComponent(g.id)}">
          <span class="history-type">${escapeHtml(TYPE_LABELS[g.resumeType] || g.resumeType)}</span>
          ${g.matchScore === null || g.matchScore === undefined ? '' : `<span class="history-score" data-tone="${g.matchScore >= 7 ? 'good' : g.matchScore >= 5 ? 'fair' : 'low'}">${Number(g.matchScore).toFixed(1)}/10</span>`}
          <span class="history-date">${escapeHtml(new Date(g.createdAt).toLocaleString())}</span>
          <span class="history-open">Open →</span>
        </a>
        <button type="button" class="history-delete" aria-label="Delete this application">Delete</button>
      </li>`
    )
    .join('');
}

// Two-step delete without a browser dialog: the first click arms the button,
// a second click within 4 seconds deletes.
document.getElementById('history-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('.history-delete');
  if (!btn) return;
  const row = btn.closest('li');
  if (!btn.classList.contains('is-armed')) {
    btn.classList.add('is-armed');
    btn.textContent = 'Click to confirm';
    setTimeout(() => {
      btn.classList.remove('is-armed');
      btn.textContent = 'Delete';
    }, 4000);
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Deleting...';
  try {
    await api.deleteGeneration(decodeURIComponent(row.dataset.id));
    row.remove();
    if (!document.querySelector('#history-list li')) document.getElementById('history-card').hidden = true;
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Delete';
    setNote(err.message, true);
  }
});

function setNote(message, isError) {
  generateNote.textContent = message;
  generateNote.className = isError ? 'generate-note is-error' : 'generate-note';
}

// Generation takes a while; say what is happening rather than showing a frozen button.
const STAGES = [
  'Reading the job description...',
  'Matching your experience to the requirements...',
  'Writing your resume...',
  'Checking every line against your profile...',
  'Writing your cover letter...',
  'Almost done...',
];

async function generate() {
  const jobDescription = jdInput.value.trim();
  const resumeType = document.querySelector('input[name="resumeType"]:checked').value;

  if (jobDescription.length < 50) {
    setNote('Paste a job description first (at least 50 characters).', true);
    jdInput.focus();
    return;
  }

  generateBtn.disabled = true;
  generateBtn.textContent = 'Generating...';
  let stage = 0;
  setNote(STAGES[0]);
  const timer = setInterval(() => {
    stage = Math.min(stage + 1, STAGES.length - 1);
    setNote(STAGES[stage]);
  }, 6000);

  try {
    const result = await api.generate({ jobDescription, resumeType });
    // Kept in this tab so the result page can offer "regenerate in the other mode".
    try {
      sessionStorage.setItem(`resumerocks_jd_${result.id}`, jobDescription);
    } catch (e) {}
    window.location.href = `/result.html?id=${result.id}`;
  } catch (err) {
    setNote(err.message, true);
    generateBtn.disabled = false;
    generateBtn.textContent = 'Generate Resume';
  } finally {
    clearInterval(timer);
  }
}

generateBtn.addEventListener('click', generate);
jdInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) generate();
});
