// Log in-pop-up (Google, Microsoft, Facebook, e-mail + wachtwoord) en het account-knopje in het menu. Alles via Supabase Auth.
// Kleuren (keuze Niek): alleen de drie beiges; knoppen en invoervelden lichtbeige, wit alleen als hover, geen randen; focus = donkerder beige.
import { supabase, SUPABASE_URL, SUPABASE_KEY } from '/auth-client.js';

const css = `
.lg{border:0;padding:0;border-radius:18px;background:#f5ecd2;color:#1d1d1b;width:min(400px,100vw - 32px);max-height:calc(100dvh - 32px);font:15px/1.4 Outfit,system-ui,sans-serif;box-shadow:0 24px 60px -20px rgba(29,29,27,.45)}
.lg:focus,.lg :focus{outline:none}
.lg::backdrop{background:rgba(29,29,27,.35);backdrop-filter:blur(3px)}
.lg-in{position:relative;padding:26px 24px 22px;display:flex;flex-direction:column;gap:10px}
.lg h2{margin:0 0 6px;font:500 28px/1 Outfit,system-ui,sans-serif;letter-spacing:-.03em}
.lg button,.lg input{font:inherit;color:#1d1d1b;border:0;border-radius:10px;background:#fbf4e0}
.lg button{cursor:pointer;padding:11px 14px;display:flex;align-items:center;justify-content:center;gap:10px;font-weight:500}
.lg button:hover{background:#fff}
.lg button:focus-visible{background:#efe3c2;text-decoration:underline}
.lg button[aria-disabled=true]{opacity:.5;cursor:default}
.lg button[aria-disabled=true]:hover{background:#fbf4e0}
.lg button small{font-weight:400;font-size:12px}
.lg-x{position:absolute;top:12px;right:12px;width:36px;height:36px;padding:0!important;font-size:22px!important;line-height:1}
.lg-or{display:flex;align-items:center;gap:10px;color:#6b6553;font-size:13px;margin:4px 0}
.lg-or::before,.lg-or::after{content:'';flex:1;height:1px;background:#efe3c2}
.lg form{display:flex;flex-direction:column;gap:10px}
.lg label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:#6b6553}
.lg input{padding:11px 12px;font-size:16px}
.lg input:focus{background:#efe3c2}
.lg .lg-terms{flex-direction:row;align-items:flex-start;gap:10px;font-size:14px;color:#1d1d1b;padding:8px 10px;border-radius:10px;cursor:pointer;transition:background .3s}
.lg-terms input{position:absolute;opacity:0;width:1px;height:1px}
.lg-box{flex:none;width:20px;height:20px;border-radius:6px;background:#fbf4e0;display:grid;place-items:center;margin-top:1px}
.lg-terms input:checked+.lg-box{background:#1d1d1b}
.lg-terms input:checked+.lg-box::after{content:'';width:10px;height:6px;margin-top:-3px;border:solid #f5ecd2;border-width:0 0 2px 2px;transform:rotate(-45deg)}
.lg-terms:has(input:focus-visible),.lg-terms.flash{background:#efe3c2}
.lg-terms a{color:#1d1d1b;text-decoration:underline}
.lg-msg{margin:0;font-size:14px;padding:8px 10px;border-radius:10px;background:#efe3c2}
.lg-msg.err{color:#9a3a12}
.lg-submit{font-weight:600!important}
.lg-row{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:14px;color:#6b6553}
.lg .lg-link{background:none;padding:4px 2px;font-weight:500;text-decoration:underline}
.lg .lg-link:hover{background:none;color:#000}
.lg .lg-link:focus-visible{background:#efe3c2}`;

const LOGO = {
  google: '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.5 5.8c4.4-4 6.8-10 6.8-17.3z"/><path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.9-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6C6.6 42.6 14.6 48 24 48z"/></svg>',
  azure: '<svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true"><path fill="#F25022" d="M0 0h10v10H0z"/><path fill="#7FBA00" d="M11 0h10v10H11z"/><path fill="#00A4EF" d="M0 11h10v10H0z"/><path fill="#FFB900" d="M11 11h10v10H11z"/></svg>',
  facebook: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#1877F2" d="M24 12a12 12 0 1 0-13.9 11.9v-8.4H7.1V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12z"/></svg>',
};
// Microsoft staat even uit (keuze Niek); terugzetten: azure: 'Microsoft' weer toevoegen.
const NAME = { google: 'Google', facebook: 'Facebook' };

// Supabase-fouten in gewone taal.
export function friendly(e) {
  const c = e?.code || '', m = (e?.message || '').toLowerCase();
  if (c === 'invalid_credentials' || m.includes('invalid login')) return 'Wrong email or password';
  if (c === 'user_already_exists' || c === 'email_exists' || m.includes('already registered')) return 'This email already has an account';
  if (c === 'weak_password' || m.includes('password should')) return 'Password must be at least 8 characters';
  if (c === 'email_not_confirmed' || m.includes('not confirmed')) return 'Please confirm your email first. Check your inbox.';
  if (c.startsWith('over_') || m.includes('rate limit')) return 'Too many attempts, try again later';
  if (c === 'email_address_invalid' || m.includes('invalid email') || m.includes('unable to validate email')) return 'Please enter a valid email address';
  if (c === 'provider_disabled' || m.includes('provider is not enabled') || m.includes('unsupported provider')) return 'This option is not available yet';
  if (c === 'same_password') return 'Choose a password that differs from your old one';
  if (m.includes('failed to fetch') || m.includes('network')) return 'No connection. Please try again.';
  return 'Something went wrong. Please try again.';
}

let dlg;
const TERMS = 'termsAccepted'; // ISO-tijd waarop het vinkje bij de voorwaarden is gezet
const accepted = () => { try { return localStorage.getItem(TERMS); } catch { return null; } };
function build() {
  const st = document.createElement('style'); st.textContent = css; document.head.append(st);
  dlg = document.createElement('dialog'); dlg.className = 'lg'; dlg.setAttribute('aria-labelledby', 'lg-t');
  dlg.innerHTML = `<div class="lg-in">
<button class="lg-x" type="button" aria-label="Close">×</button>
<h2 id="lg-t">Log in</h2>
${Object.keys(NAME).map((p) => `<button type="button" data-p="${p}">${LOGO[p]}Continue with ${NAME[p]}</button>`).join('')}
<div class="lg-or">or</div>
<form novalidate>
<label data-signup hidden>Name<input name="name" autocomplete="name"></label>
<label>Email<input name="email" type="email" autocomplete="email" required></label>
<label>Password<input name="password" type="password" autocomplete="current-password" minlength="8" required></label>
<label class="lg-terms"><input type="checkbox" class="lg-agree"><span class="lg-box" aria-hidden="true"></span><span>I agree to the <a href="/terms" target="_blank" rel="noopener">Terms of Service</a> and <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a></span></label>
<p class="lg-msg" role="status" hidden></p>
<button class="lg-submit" type="submit">Log in</button>
</form>
<div class="lg-row"><span><span class="lg-q">No account yet?</span> <button class="lg-link lg-mode" type="button">Create one</button></span><button class="lg-link lg-forgot" type="button">Forgot password?</button></div>
</div>`;
  document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s), form = $('form'), msg = $('.lg-msg');
  let signup = false;
  const say = (text, err) => { msg.textContent = text; msg.classList.toggle('err', !!err); msg.hidden = !text; };
  const setMode = (on) => {
    signup = on; say('');
    $('#lg-t').textContent = on ? 'Create account' : 'Log in';
    $('.lg-submit').textContent = on ? 'Create account' : 'Log in';
    $('[data-signup]').hidden = !on; $('.lg-forgot').hidden = on;
    $('.lg-q').textContent = on ? 'Already have an account?' : 'No account yet?';
    $('.lg-mode').textContent = on ? 'Log in' : 'Create one';
    form.password.autocomplete = on ? 'new-password' : 'current-password';
  };
  dlg.mode = setMode;
  $('.lg-x').onclick = () => dlg.close();
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // klik op de achtergrond
  $('.lg-mode').onclick = () => setMode(!signup);
  // Welke inlogopties staan in Supabase aan? Niet-ingestelde worden grijs ("Not available yet").
  fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } }).then((r) => r.json()).then((s) => {
    for (const b of dlg.querySelectorAll('[data-p]')) if (!s.external?.[b.dataset.p]) { b.setAttribute('aria-disabled', 'true'); b.insertAdjacentHTML('beforeend', '<small>Not available yet</small>'); }
  }).catch(() => {});
  // Eerst akkoord met de voorwaarden (keuze Niek): tot dan zijn alle inlogknoppen grijs; een klik erop licht het vinkje op.
  const agree = $('.lg-agree'), terms = $('.lg-terms');
  agree.checked = !!accepted();
  const lock = () => dlg.classList.toggle('locked', !agree.checked);
  agree.onchange = () => { try { if (agree.checked) localStorage.setItem(TERMS, new Date().toISOString()); else localStorage.removeItem(TERMS); } catch {} lock(); if (agree.checked && msg.textContent.startsWith('Please agree')) say(''); };
  lock();
  const blocked = () => {
    if (agree.checked) return false;
    terms.classList.remove('flash'); void terms.offsetWidth; terms.classList.add('flash'); setTimeout(() => terms.classList.remove('flash'), 1200);
    say('Please agree to the Terms of Service and Privacy Policy first', true);
    agree.focus(); return true;
  };
  for (const b of dlg.querySelectorAll('[data-p]')) b.onclick = async () => {
    if (blocked()) return;
    if (b.getAttribute('aria-disabled') === 'true') return say('This option is not available yet', true);
    const p = b.dataset.p;
    const { error } = await supabase.auth.signInWithOAuth({ provider: p, options: { redirectTo: location.href, scopes: p === 'azure' ? 'email' : undefined } });
    if (error) say(friendly(error), true);
  };
  $('.lg-forgot').onclick = async () => {
    const email = form.email.value.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) { say('Enter your email above, then click Forgot password? again', true); form.email.focus(); return; }
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/reset-password' });
    say(error ? friendly(error) : 'If this email has an account, we sent a reset link', !!error);
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (blocked()) return;
    const email = form.email.value.trim().toLowerCase(), password = form.password.value, name = form.name.value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return say('Please enter a valid email address', true);
    if (signup && password.length < 8) return say('Password must be at least 8 characters', true);
    if (!password) return say('Please enter your password', true);
    const sub = $('.lg-submit'); sub.disabled = true;
    try {
      if (signup) {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { name, full_name: name, terms_accepted_at: accepted() || new Date().toISOString() }, emailRedirectTo: location.origin } });
        if (error) return say(friendly(error), true);
        if (!data.session) return say('Check your email to confirm your account');
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) return say(friendly(error), true);
      }
      dlg.close();
    } finally { sub.disabled = false; }
  };
}

export function openLogin(signup = false) {
  if (!dlg) build();
  dlg.mode(signup);
  dlg.showModal();
}

// Het rechterdeel van het menu: "Log in", of avatar + voornaam met een menuutje (e-mail, Profile, Sign out).
export function mountAccount(acct) {
  const render = (session) => {
    const u = session?.user;
    if (!u) {
      acct.innerHTML = '<button class="snav-login" type="button">Log in</button>';
      acct.firstChild.onclick = () => openLogin();
      return;
    }
    const md = u.user_metadata || {}, pic = md.avatar_url || md.picture || '';
    const first = (md.full_name || md.name || u.email || 'Account').trim().split(/[\s@]+/)[0];
    acct.innerHTML = `<a class="snav-tok" href="/pricing" title="Your tokens. Click to buy more." aria-label="Your tokens"><i aria-hidden="true">T</i><b>…</b><em> tokens</em></a><button class="snav-me" type="button" aria-haspopup="true" aria-expanded="false">${pic ? '<img alt="" referrerpolicy="no-referrer">' : '<b></b>'}<span></span></button>
<div class="snav-pop" hidden><span></span><a href="/profile">Profile</a><button type="button">Sign out</button></div>`;
    if (pic) acct.querySelector('img').src = pic; else acct.querySelector('b').textContent = first[0].toUpperCase();
    acct.querySelector('.snav-me span').textContent = first;
    acct.querySelector('.snav-pop span').textContent = u.email || '';
    const me = acct.querySelector('.snav-me'), pop = acct.querySelector('.snav-pop');
    me.onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; me.setAttribute('aria-expanded', String(!pop.hidden)); };
    pop.querySelector('button').onclick = () => supabase.auth.signOut();
    showTokens(u.id);
  };
  // Tokenteller links naast de profielfoto; ververst als het profiel verandert (ook vanaf een ander apparaat)
  let tokUid = null;
  const showTokens = async (id) => {
    tokUid = id;
    const { data } = await supabase.from('profiles').select('tokens,unlimited').eq('id', id).maybeSingle();
    const el = acct.querySelector('.snav-tok'); if (!el || tokUid !== id) return;
    const n = data?.tokens ?? 0, inf = !!data?.unlimited;
    el.querySelector('b').textContent = inf ? '∞' : n; el.querySelector('em').textContent = inf ? ' unlimited' : n === 1 ? ' token' : ' tokens';
    el.setAttribute('aria-label', inf ? 'Unlimited tokens' : n + (n === 1 ? ' token' : ' tokens') + '. Buy more');
  };
  addEventListener('cloud:prefs', () => { if (tokUid) showTokens(tokUid); });
  addEventListener('tokens:changed', () => { if (tokUid) showTokens(tokUid); });
  document.addEventListener('click', (e) => {
    const pop = acct.querySelector('.snav-pop');
    if (pop && !acct.contains(e.target)) { pop.hidden = true; acct.querySelector('.snav-me').setAttribute('aria-expanded', 'false'); }
  });
  // Komt ook direct met de huidige sessie (INITIAL_SESSION), en na inloggen via Google/Microsoft/Facebook terug op de pagina.
  supabase.auth.onAuthStateChange((event, session) => {
    render(session);
    if (event === 'SIGNED_IN' && dlg?.open) dlg.close();
    // Akkoord met de voorwaarden ook bij het account bewaren (Google/Microsoft/Facebook/wachtwoord). setTimeout: Supabase-aanroepen niet binnen deze callback.
    const at = accepted();
    if (event === 'SIGNED_IN' && at && !session.user.user_metadata?.terms_accepted_at) setTimeout(() => supabase.auth.updateUser({ data: { terms_accepted_at: at } }), 0);
  });
}
