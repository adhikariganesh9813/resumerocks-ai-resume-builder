Auth.requirePage();

document.getElementById('signout-btn').addEventListener('click', Auth.signOut);

const TYPE_KEY = 'afnocv_resume_type';
const DRAFT_KEY = 'afnocv_jd_draft';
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

// Warn early if there's nothing to build a resume from, and list past runs.
(async () => {
  try {
    const profile = await api.getProfile();
    const isEmpty =
      !profile.personalInfo.fullName ||
      (profile.experience.length === 0 && profile.projects.length === 0);
    if (isEmpty) document.getElementById('profile-warning').hidden = false;
  } catch (err) {
    // A failure here shouldn't block the page; generating will surface it.
  }

  try {
    const history = await api.listGenerations();
    if (history.length) {
      document.getElementById('history-card').hidden = false;
      document.getElementById('history-list').innerHTML = history
        .slice(0, 8)
        .map(
          (g) => `<li><a href="/result.html?id=${encodeURIComponent(g.id)}">
            <span class="history-type">${escapeHtml(TYPE_LABELS[g.resumeType] || g.resumeType)}</span>
            <span class="history-date">${escapeHtml(new Date(g.createdAt).toLocaleString())}</span>
            <span class="history-open">Open →</span></a></li>`
        )
        .join('');
    }
  } catch (err) {}
})();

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
      sessionStorage.setItem(`afnocv_jd_${result.id}`, jobDescription);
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
