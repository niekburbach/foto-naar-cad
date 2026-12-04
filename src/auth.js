// Inloggen met Google (OAuth 2.0 / OpenID Connect), zonder extra pakketten: alleen fetch en WebCrypto.
// Secrets in Cloudflare: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, optioneel SESSION_SECRET.
// Sessie = cookie "sid": base64url(JSON) + "." + HMAC-SHA256-handtekening.

const DAY = 86400;
const SESSION_AGE = 30 * DAY;
const enc = new TextEncoder();

const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const cookies = (request) => Object.fromEntries((request.headers.get('Cookie') || '').split(/;\s*/).filter(Boolean).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
const cookie = (name, value, path, age) => `${name}=${value}; Path=${path}; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;
const safePath = (p) => (typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && !p.startsWith('/\\') ? p : '/');
const redirect = (to, setCookies = []) => {
  const h = new Headers({ Location: to, 'Cache-Control': 'no-store' });
  for (const c of setCookies) h.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers: h });
};
const page = (msg, status) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sign in</title><body style="font:17px/1.5 system-ui,sans-serif;background:#f5ecd2;color:#1d1d1b;display:grid;place-items:center;min-height:90vh"><div><p>${msg}</p><p><a href="/" style="color:#1d1d1b">Back to the site</a></p></div>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
const json = (data) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const key = (env) => crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET || env.GOOGLE_CLIENT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

async function sign(payload, env) {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  return body + '.' + b64u(await crypto.subtle.sign('HMAC', await key(env), enc.encode(body)));
}

// De ingelogde gebruiker ({sub,email,name,picture}) of null. Voor latere functies (tokens, sync).
export async function getUser(request, env) {
  const sid = cookies(request).sid;
  if (!sid || !(env.SESSION_SECRET || env.GOOGLE_CLIENT_SECRET)) return null;
  const [body, sig] = sid.split('.');
  try {
    if (!body || !sig || !(await crypto.subtle.verify('HMAC', await key(env), unb64u(sig), enc.encode(body)))) return null;
    const u = JSON.parse(new TextDecoder().decode(unb64u(body)));
    return u.exp > Date.now() / 1000 ? u : null;
  } catch { return null; }
}

// Handelt /auth/* en /api/me af; geeft null terug voor andere paden.
export async function handleAuth(request, env, url) {
  const p = url.pathname;
  if (p === '/api/me') {
    const u = await getUser(request, env);
    return json({ user: u && { email: u.email, name: u.name, picture: u.picture } });
  }
  if (p === '/auth/logout') return redirect('/', [cookie('sid', '', '/', 0)]);
  if (p !== '/auth/google' && p !== '/auth/google/callback') return null;
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return page('Google sign-in is not set up yet.', 503);
  const redirectUri = url.origin + '/auth/google/callback';

  if (p === '/auth/google') {
    const state = b64u(crypto.getRandomValues(new Uint8Array(24)));
    const ret = safePath(url.searchParams.get('return'));
    const q = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' });
    return redirect('https://accounts.google.com/o/oauth2/v2/auth?' + q, [cookie('oauth_state', b64u(enc.encode(JSON.stringify({ state, ret }))), '/auth', 600)]);
  }

  // /auth/google/callback
  let saved = null;
  try { saved = JSON.parse(new TextDecoder().decode(unb64u(cookies(request).oauth_state || ''))); } catch {}
  const state = url.searchParams.get('state');
  if (!saved || !state || saved.state !== state) return page('Sign-in expired or was tampered with. Please try again.', 400);
  if (url.searchParams.get('error') || !url.searchParams.get('code')) return redirect(safePath(saved.ret), [cookie('oauth_state', '', '/auth', 0)]);

  const tok = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: url.searchParams.get('code'), client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
  }).then((r) => r.json()).catch(() => ({}));
  if (!tok.access_token) return page('Google sign-in failed. Please try again.', 502);
  const info = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: 'Bearer ' + tok.access_token } }).then((r) => r.json()).catch(() => ({}));
  if (!info.sub || !info.email) return page('Google sign-in failed. Please try again.', 502);
  if (info.email_verified !== true) return page('Your Google email address is not verified.', 403);

  const now = new Date().toISOString();
  const old = JSON.parse((await env.LIB.get('user:' + info.sub)) || 'null');
  const user = { sub: info.sub, email: info.email, name: info.name || '', picture: info.picture || '' };
  await env.LIB.put('user:' + info.sub, JSON.stringify({ ...user, created: old?.created || now, lastLogin: now }));
  const sid = await sign({ ...user, exp: Math.floor(Date.now() / 1000) + SESSION_AGE }, env);
  return redirect(safePath(saved.ret), [cookie('sid', sid, '/', SESSION_AGE), cookie('oauth_state', '', '/auth', 0)]);
}
