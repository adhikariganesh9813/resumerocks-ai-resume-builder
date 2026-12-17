// LinkedIn sign-in lands here with the session token in the URL fragment.
// Store it, wipe it from the address bar and history, and move on.
(() => {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const token = params.get('token');
  history.replaceState(null, '', '/auth-callback.html');

  if (!token) {
    window.location.replace('/?auth_error=' + encodeURIComponent('Sign-in did not complete. Please try again.'));
    return;
  }
  Auth.setToken(token);
  // New accounts start on the profile page with the import panel open.
  window.location.replace(params.get('new') ? '/profile.html?welcome=1' : '/dashboard.html');
})();
