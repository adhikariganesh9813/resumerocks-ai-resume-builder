Auth.requirePage();

document.getElementById('signout-btn').addEventListener('click', Auth.signOut);

const RESUME_TYPE_LABELS = {
  basic_match: 'Basic Match',
  max_match: 'Max Match',
  // Retired, but older generations still carry them.
  natural: 'Natural',
  ultra_match: 'Ultra Match',
};

const generationId = new URLSearchParams(window.location.search).get('id');

const resumeSheet = document.getElementById('resume-sheet');
const coverSheet = document.getElementById('cover-sheet');
const meta = document.getElementById('result-meta');
const errorBox = document.getElementById('result-error');

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function escapeHtml(value) {
  const div = document.createElement('div');
  div.textContent = value;
  return div.innerHTML;
}

function renderKeywords(resume) {
  const used = resume.keywordsUsed || [];
  const missing = resume.keywordsMissing || [];
  if (!used.length && !missing.length) return;

  document.getElementById('keywords').hidden = false;

  if (used.length) {
    document.getElementById('kw-used-group').hidden = false;
    document.getElementById('kw-used').innerHTML = used
      .map((k) => `<span class="keyword-tag">${escapeHtml(k)}</span>`)
      .join('');
  }
  if (missing.length) {
    document.getElementById('kw-missing-group').hidden = false;
    document.getElementById('kw-missing').innerHTML = missing
      .map((k) => `<span class="keyword-tag">${escapeHtml(k)}</span>`)
      .join('');
  }
}

const MATCH_AREAS = [
  ['skills', 'Skills'],
  ['experience', 'Experience'],
  ['education', 'Education'],
  ['keywords', 'Keywords'],
];

function scoreTone(score) {
  if (score >= 7) return 'good';
  if (score >= 5) return 'fair';
  return 'low';
}

function renderMatch(report) {
  const card = document.getElementById('match-card');
  if (!report) return;
  document.getElementById('match-empty').hidden = true;
  card.hidden = false;
  card.dataset.tone = scoreTone(report.overall);

  const ring = document.getElementById('match-ring');
  const number = document.getElementById('match-number');
  ring.style.setProperty('--score', report.overall);
  number.textContent = report.overall.toFixed(1);

  document.getElementById('match-label').textContent = report.label;
  document.getElementById('match-verdict').textContent = report.verdict || '';

  document.getElementById('match-bars').innerHTML = MATCH_AREAS.map(([key, label]) => {
    const value = report.breakdown[key];
    return `<div class="match-bar" data-tone="${scoreTone(value)}">
      <span class="match-bar-label">${label}</span>
      <span class="match-bar-track"><span class="match-bar-fill" style="width:${value * 10}%"></span></span>
      <span class="match-bar-value">${value % 1 ? value.toFixed(1) : value}</span>
    </div>`;
  }).join('');

  const list = (boxId, listId, items) => {
    document.getElementById(boxId).hidden = !items.length;
    document.getElementById(listId).innerHTML = items.map((t) => `<li>${escapeHtml(t)}</li>`).join('');
  };
  list('match-strengths-box', 'match-strengths', report.strengths || []);
  list('match-gaps-box', 'match-gaps', report.gaps || []);
}

function savedJobDescription() {
  try {
    return sessionStorage.getItem(`resumerocks_jd_${generationId}`);
  } catch (e) {
    return null;
  }
}

// No score yet (an older application, or scoring failed): offer to score it.
// The job description is not kept on the server, so it comes from this tab or
// is pasted again.
function offerScore() {
  const box = document.getElementById('match-empty');
  const actions = document.getElementById('match-empty-actions');
  const text = document.getElementById('match-empty-text');
  box.hidden = false;

  const run = async (jd, button) => {
    button.disabled = true;
    button.textContent = 'Scoring...';
    try {
      const { matchReport } = await api.scoreGeneration(generationId, jd);
      try {
        sessionStorage.setItem(`resumerocks_jd_${generationId}`, jd);
      } catch (e) {}
      renderMatch(matchReport);
    } catch (err) {
      showError(err.message);
      button.disabled = false;
      button.textContent = 'Get match score';
    }
  };

  const jd = savedJobDescription();
  if (jd) {
    text.textContent = 'This application has no match score yet.';
    actions.innerHTML = '<button type="button" class="btn-primary" id="score-btn">Get match score</button>';
    document.getElementById('score-btn').addEventListener('click', (e) => run(jd, e.currentTarget));
  } else {
    text.textContent = 'Paste the job description to see how well this resume matches it.';
    actions.innerHTML = `<textarea id="score-jd" rows="3" placeholder="Paste the job description"></textarea>
      <button type="button" class="btn-primary" id="score-btn">Get match score</button>`;
    document.getElementById('score-btn').addEventListener('click', (e) => {
      const value = document.getElementById('score-jd').value.trim();
      if (value.length < 50) return showError('Paste the full job description (at least 50 characters).');
      errorBox.hidden = true;
      run(value, e.currentTarget);
    });
  }
}

// Downloads need the auth header, so they're fetched as a blob rather than
// opened as a plain link.
async function download(path, button) {
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = '...';

  try {
    const response = await fetch(`/api/generate/${generationId}/download/${path}`, {
      headers: { Authorization: `Bearer ${Auth.getToken()}` },
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Download failed.');
    }

    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : `document.${path.split('/')[1]}`;

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    showError(err.message);
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
}

const downloadButtons = document.querySelectorAll('[data-download]');
downloadButtons.forEach((btn) => {
  btn.addEventListener('click', () => download(btn.dataset.download, btn));
});

(async () => {
  if (!generationId) {
    showError('No application selected. Generate one from the dashboard.');
    resumeSheet.innerHTML = '';
    coverSheet.innerHTML = '';
    return;
  }

  try {
    const data = await api.getGeneration(generationId);

    resumeSheet.innerHTML = data.html;

    if (data.coverLetterHtml) {
      coverSheet.innerHTML = data.coverLetterHtml;
    } else {
      // Generations created before cover letters existed have none.
      coverSheet.innerHTML =
        '<div class="doc-loading">No cover letter for this application. Generate a new one to get both documents.</div>';
      document.querySelectorAll('[data-download^="cover"]').forEach((b) => (b.hidden = true));
    }

    const created = new Date(data.createdAt);
    meta.textContent = `${RESUME_TYPE_LABELS[data.resumeType] || data.resumeType} · generated ${created.toLocaleString()}`;

    if (data.matchReport) renderMatch(data.matchReport);
    else offerScore();
    renderKeywords(data.resume);
    offerOtherType(data.resumeType);

    downloadButtons.forEach((btn) => {
      if (btn.dataset.download.startsWith('cover') && !data.coverLetterHtml) return;
      btn.disabled = false;
    });
  } catch (err) {
    showError(err.message);
    meta.textContent = '';
    resumeSheet.innerHTML = '';
    coverSheet.innerHTML = '';
  }
})();

// If this tab still holds the job description, offer the other mode in one click.
function offerOtherType(currentType) {
  let jd = null;
  try {
    jd = sessionStorage.getItem(`resumerocks_jd_${generationId}`);
  } catch (e) {}
  if (!jd) return;

  const other = currentType === 'basic_match' ? 'max_match' : 'basic_match';
  const btn = document.getElementById('switch-type-btn');
  btn.textContent = `Try ${RESUME_TYPE_LABELS[other]}`;
  btn.hidden = false;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Generating...';
    try {
      const result = await api.generate({ jobDescription: jd, resumeType: other });
      try {
        sessionStorage.setItem(`resumerocks_jd_${result.id}`, jd);
      } catch (e) {}
      window.location.href = `/result.html?id=${result.id}`;
    } catch (err) {
      showError(err.message);
      btn.disabled = false;
      btn.textContent = `Try ${RESUME_TYPE_LABELS[other]}`;
    }
  });
}
