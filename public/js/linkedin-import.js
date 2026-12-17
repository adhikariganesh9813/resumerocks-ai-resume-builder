// Guided "Import from LinkedIn" pop-up, shared by the dashboard and the profile page.
//
// LinkedIn only gives outside apps a member's name, email and photo, so the work
// history has to come from LinkedIn's own "Save to PDF" (or the data archive).
// This pop-up makes that as short as possible: one button opens the member's own
// profile on LinkedIn, a picture shows where "Save to PDF" is, and the file is
// dropped straight back in here.
//
// Usage: LinkedInImport.open(async (file) => { ...import it... });
// The handler may throw; its message is shown in the pop-up.
const LinkedInImport = (() => {
  // Both links open the signed-in member's own page on LinkedIn.
  const PROFILE_URL = 'https://www.linkedin.com/in/me/';
  const DATA_URL = 'https://www.linkedin.com/mypreferences/d/download-my-data';
  const MAX_BYTES = 10 * 1024 * 1024;

  const LOGO =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20.45 20.45h-3.56v-5.57c0-1.33-.03-3.04-1.85-3.04-1.86 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0z"/></svg>';
  const UPLOAD_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>';
  const CHECK_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

  const CURSOR_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#111" stroke="#fff" stroke-width="1.5" stroke-linejoin="round" d="M5 3l14 8-6.2 1.6L16 19.5l-2.6 1.3-3.3-6.9L5 18.5z"/></svg>';

  let modal = null;
  let handler = null;
  let busy = false;
  let returnFocus = null;

  const $ = (sel) => modal.querySelector(sel);

  function build() {
    modal = document.createElement('div');
    modal.className = 'li-modal';
    modal.hidden = true;
    modal.innerHTML = `
      <div class="li-modal-backdrop" data-close></div>
      <div class="li-modal-panel" role="dialog" aria-modal="true" aria-labelledby="li-modal-title" tabindex="-1">
        <button type="button" class="li-modal-close" data-close aria-label="Close">&times;</button>

        <header class="li-modal-head">
          <span class="li-logo">${LOGO}</span>
          <div>
            <h2 id="li-modal-title">Import from LinkedIn</h2>
            <p>2 quick steps &middot; about 30 seconds<span class="li-head-extra"> &middot; no typing</span></p>
          </div>
        </header>

        <p class="li-mobile-note" id="li-mobile-note" hidden>
          On a phone? LinkedIn's <strong>Save to PDF</strong> is easiest on a computer. You can also
          <a href="/profile.html#import">upload your resume</a> instead.
        </p>

        <ol class="li-steps">
          <li class="li-step" id="li-step-1">
            <span class="li-step-num"><span class="li-num">1</span><span class="li-done">${CHECK_ICON}</span></span>
            <div class="li-step-body">
              <h3>Download your LinkedIn profile as a PDF</h3>
              <a class="btn-li" id="li-open-profile" href="${PROFILE_URL}" target="_blank" rel="noopener">
                ${LOGO}<span>Open my LinkedIn profile</span><span class="btn-li-arrow" aria-hidden="true">&#8599;</span>
              </a>
              <p class="li-hint">On your profile, click the <b>&bull;&bull;&bull;</b> button next to <b>Enhance profile</b>, then <b>Save to PDF</b>. The PDF downloads right away.</p>
              <div class="li-mock" aria-hidden="true">
                <div class="li-mock-row">
                  <span class="li-mock-btn li-mock-btn-solid">Open to</span>
                  <span class="li-mock-btn">Add section</span>
                  <span class="li-mock-btn">Enhance profile</span>
                  <span class="li-mock-dots">&bull;&bull;&bull;</span>
                </div>
                <div class="li-mock-menu">
                  <span class="li-mock-item">Send profile in a message</span>
                  <span class="li-mock-item li-mock-target">Save to PDF<span class="li-mock-cursor">${CURSOR_ICON}</span></span>
                  <span class="li-mock-item">Saved items</span>
                </div>
              </div>
            </div>
          </li>

          <li class="li-step" id="li-step-2">
            <span class="li-step-num"><span class="li-num">2</span><span class="li-done">${CHECK_ICON}</span></span>
            <div class="li-step-body">
              <h3>Drop the PDF here</h3>
              <label class="li-drop" id="li-drop" tabindex="0">
                <input type="file" id="li-file" accept=".pdf,.zip,application/pdf,application/zip" />
                <span class="li-drop-icon">${UPLOAD_ICON}</span>
                <span class="li-spinner" aria-hidden="true"></span>
                <strong class="li-drop-title">Drop your LinkedIn PDF here</strong>
                <span class="li-drop-sub">or click to choose &middot; it's usually in your Downloads folder, named <b>Profile.pdf</b></span>
              </label>
              <p class="li-status" id="li-status" role="status" aria-live="polite"></p>
            </div>
          </li>
        </ol>

        <footer class="li-modal-foot">
          <p><strong>Want every skill and project?</strong>
            <a href="${DATA_URL}" target="_blank" rel="noopener">Request your full LinkedIn data &#8599;</a>
            &mdash; tick <b>Profile</b> or the full archive. LinkedIn emails you a .zip, usually within about 10 minutes. Drop that .zip here too.</p>
          <p class="li-why">Why not one click? LinkedIn only shares your name, email and photo with other apps, so this quick download is how your work history gets here.</p>
        </footer>
      </div>`;
    document.body.appendChild(modal);

    modal.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) close();
    });
    document.addEventListener('keydown', (e) => {
      if (modal.hidden) return;
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') trapFocus(e);
    });

    // Clicking step 1 ticks it off and points the user at step 2.
    $('#li-open-profile').addEventListener('click', () => {
      $('#li-step-1').classList.add('is-done');
      $('#li-step-2').classList.add('is-next');
    });

    const drop = $('#li-drop');
    const input = $('#li-file');
    input.addEventListener('change', () => {
      if (input.files[0]) handle(input.files[0]);
    });
    ['dragenter', 'dragover'].forEach((type) =>
      drop.addEventListener(type, (e) => {
        e.preventDefault();
        drop.classList.add('is-over');
      })
    );
    ['dragleave', 'drop'].forEach((type) =>
      drop.addEventListener(type, (e) => {
        e.preventDefault();
        drop.classList.remove('is-over');
      })
    );
    drop.addEventListener('drop', (e) => {
      const file = e.dataTransfer && e.dataTransfer.files[0];
      if (file) handle(file);
    });
    drop.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        input.click();
      }
    });
  }

  function trapFocus(e) {
    const focusable = [...modal.querySelectorAll('a[href], button, [tabindex="0"], input:not([type="file"])')].filter(
      (el) => !el.closest('[hidden]') && el.offsetParent !== null
    );
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function setStatus(message, kind) {
    const status = $('#li-status');
    status.textContent = message || '';
    status.className = `li-status${kind ? ` is-${kind}` : ''}`;
  }

  function setBusy(on) {
    busy = on;
    $('#li-drop').classList.toggle('is-busy', on);
    $('.li-drop-title').textContent = on ? 'Reading your LinkedIn profile...' : 'Drop your LinkedIn PDF here';
  }

  async function handle(file) {
    if (busy) return;
    if (!/\.(pdf|zip)$/i.test(file.name)) {
      setStatus('Please choose the PDF from LinkedIn\u2019s \u201cSave to PDF\u201d (or the .zip LinkedIn emailed you).', 'error');
      return;
    }
    if (file.size > MAX_BYTES) {
      setStatus('That file is over 10 MB. LinkedIn\u2019s profile PDF is much smaller \u2014 check you picked the right file.', 'error');
      return;
    }
    $('#li-step-1').classList.add('is-done');
    setBusy(true);
    setStatus(
      /\.zip$/i.test(file.name)
        ? 'Reading your LinkedIn archive...'
        : 'Filling in your experience, education and skills \u2014 about 15\u201330 seconds.',
      'busy'
    );
    try {
      await handler(file);
      $('#li-step-2').classList.add('is-done');
      setStatus('Done!', 'done');
    } catch (err) {
      setStatus(err.message || 'Import failed. Please try again.', 'error');
    } finally {
      setBusy(false);
      $('#li-file').value = '';
    }
  }

  function open(onFile) {
    if (!modal) build();
    handler = onFile;
    if (!busy) {
      setStatus('');
      $('#li-step-1').classList.remove('is-done');
      $('#li-step-2').classList.remove('is-done', 'is-next');
    }
    $('#li-mobile-note').hidden = !window.matchMedia('(max-width: 640px), (pointer: coarse)').matches;
    returnFocus = document.activeElement;
    modal.hidden = false;
    document.body.classList.add('li-modal-open');
    requestAnimationFrame(() => modal.classList.add('is-open'));
    $('#li-open-profile').focus({ preventScroll: true });
  }

  function close() {
    if (!modal || modal.hidden) return;
    modal.classList.remove('is-open');
    modal.hidden = true;
    document.body.classList.remove('li-modal-open');
    if (returnFocus && returnFocus.focus) returnFocus.focus({ preventScroll: true });
  }

  return { open, close, LOGO };
})();
