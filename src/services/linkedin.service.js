// Sign In with LinkedIn using OpenID Connect.
//
// What this can and cannot do: LinkedIn's self-serve OIDC product returns the
// member's name, email and photo — nothing else. It is used to create or sign
// in to an account and to pre-fill the name and email on the profile. Work
// history comes from the import feature (LinkedIn PDF / data archive).
//
// Turned on by setting LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET (from an
// app at https://www.linkedin.com/developers/apps with the product
// "Sign In with LinkedIn using OpenID Connect"). APP_URL, if set, fixes the
// public address used for the redirect URL.

const AUTHORIZE_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
const USERINFO_URL = 'https://api.linkedin.com/v2/userinfo';

function isConfigured() {
  return Boolean(process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET);
}

function redirectUri(req) {
  const base =
    process.env.APP_URL ||
    `${(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim()}://${req.get('host')}`;
  return `${base.replace(/\/$/, '')}/api/auth/linkedin/callback`;
}

function authorizeUrl({ state, redirect }) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.LINKEDIN_CLIENT_ID,
    redirect_uri: redirect,
    state,
    scope: 'openid profile email',
  });
  return `${AUTHORIZE_URL}?${params}`;
}

async function fetchJson(url, options, what) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error(`LinkedIn ${what} failed (${response.status}):`, JSON.stringify(body).slice(0, 300));
      throw new Error(`LinkedIn ${what} failed.`);
    }
    return body;
  } finally {
    clearTimeout(timer);
  }
}

// Exchanges the one-time code for an access token, then reads the member.
async function memberFromCode({ code, redirect }) {
  const token = await fetchJson(
    TOKEN_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirect,
        client_id: process.env.LINKEDIN_CLIENT_ID,
        client_secret: process.env.LINKEDIN_CLIENT_SECRET,
      }),
    },
    'token exchange'
  );

  const info = await fetchJson(
    USERINFO_URL,
    { headers: { Authorization: `Bearer ${token.access_token}` } },
    'profile request'
  );

  if (!info.sub) throw new Error('LinkedIn did not return a member id.');
  return {
    sub: String(info.sub),
    name: info.name || [info.given_name, info.family_name].filter(Boolean).join(' '),
    email: info.email ? String(info.email).trim().toLowerCase() : '',
    emailVerified: info.email_verified === true || info.email_verified === 'true',
  };
}

module.exports = { isConfigured, redirectUri, authorizeUrl, memberFromCode };
