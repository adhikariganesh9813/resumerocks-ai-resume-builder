const TOKEN_KEY = 'resumerocks_token';
// An import started on the dashboard, handed to the profile page to merge and save.
const PENDING_IMPORT_KEY = 'resumerocks_pending_import';

// Renamed from AfnoCV: carry over anything saved under the old keys so nobody
// is signed out or loses their remembered settings by the rebrand.
try {
  [
    ['afnocv_token', 'resumerocks_token'],
    ['afnocv_resume_type', 'resumerocks_resume_type'],
  ].forEach(([oldKey, newKey]) => {
    const value = localStorage.getItem(oldKey);
    if (value !== null) {
      if (localStorage.getItem(newKey) === null) localStorage.setItem(newKey, value);
      localStorage.removeItem(oldKey);
    }
  });
} catch (e) {}

const Auth = {
  getToken() {
    return localStorage.getItem(TOKEN_KEY);
  },
  setToken(token) {
    localStorage.setItem(TOKEN_KEY, token);
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
  },
  isSignedIn() {
    return Boolean(localStorage.getItem(TOKEN_KEY));
  },
  signOut() {
    Auth.clear();
    window.location.href = '/';
  },
  // Called at the top of pages that only make sense when signed in.
  requirePage() {
    if (!Auth.isSignedIn()) window.location.href = '/';
  },
};

async function apiRequest(path, options = {}) {
  // FormData sets its own multipart Content-Type (with the boundary).
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = { ...(isForm ? {} : { 'Content-Type': 'application/json' }), ...(options.headers || {}) };
  const token = Auth.getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(path, { ...options, headers });

  // An expired or missing token means the session is over — send them back
  // to the homepage rather than letting the page fail in confusing ways.
  if (response.status === 401 && Auth.isSignedIn()) {
    Auth.clear();
    window.location.href = '/';
    throw new Error('Session expired.');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

const api = {
  signup: (email, password) =>
    apiRequest('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email, password }) }),
  login: (email, password) =>
    apiRequest('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  me: () => apiRequest('/api/auth/me'),
  getProfile: () => apiRequest('/api/profile'),
  saveProfile: (profile) =>
    apiRequest('/api/profile', { method: 'PUT', body: JSON.stringify(profile) }),
  generate: (payload) =>
    apiRequest('/api/generate', { method: 'POST', body: JSON.stringify(payload) }),
  getGeneration: (id) => apiRequest(`/api/generate/${id}`),
  listGenerations: () => apiRequest('/api/generate'),
  scoreGeneration: (id, jobDescription) =>
    apiRequest(`/api/generate/${id}/score`, { method: 'POST', body: JSON.stringify({ jobDescription }) }),
  deleteGeneration: (id) => apiRequest(`/api/generate/${id}`, { method: 'DELETE' }),
  providers: () => apiRequest('/api/auth/providers'),
  // Pass a File (PDF, DOCX, LinkedIn ZIP) or a string of pasted text.
  importProfile: (fileOrText) => {
    if (typeof fileOrText === 'string') {
      return apiRequest('/api/profile/import', { method: 'POST', body: JSON.stringify({ text: fileOrText }) });
    }
    const form = new FormData();
    form.append('file', fileOrText);
    return apiRequest('/api/profile/import', { method: 'POST', body: form });
  },
};
