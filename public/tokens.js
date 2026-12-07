// Tokens bij het maken (keuze Niek 7 december 2026): zonder account kun je alles voorbereiden, maar bij de knop die
// echt maakt komt een pop-up om (gratis) een account te maken. Met account schrijft de server tokens af:
// tekening of illustratie 1, 3D-model 5 (met één gratis weergave), extra 3D-weergave 1.
import { supabase } from '/auth-client.js';
import { openLogin } from '/login.js';

export async function authHeaders(h = {}) {
  const { data } = await supabase.auth.getSession();
  const t = data?.session?.access_token;
  return t ? { ...h, Authorization: 'Bearer ' + t } : h;
}

// true = ingelogd, mag door. Anders de pop-up "maak een gratis account".
export async function gate() {
  const { data } = await supabase.auth.getSession();
  if (data?.session) return true;
  show('login');
  return false;
}

// Foutantwoord van de server: true als het een login- of tokenprobleem was (dan staat de pop-up er al).
export function handled(j) {
  if (j?.code === 'login') { show('login'); return true; }
  if (j?.code === 'tokens') { show('tokens', j); return true; }
  if (j?.code === 'limit') { show('limit', j); return true; }
  return false;
}

// Tokenteller in het menu bijwerken.
export const spent = () => dispatchEvent(new Event('tokens:changed'));

const css = `
.tg{border:0;padding:0;border-radius:18px;background:#f5ecd2;color:#1d1d1b;width:min(400px,100vw - 32px);font:15px/1.45 Outfit,system-ui,sans-serif;box-shadow:0 24px 60px -20px rgba(29,29,27,.45)}
.tg:focus,.tg :focus{outline:none}
.tg::backdrop{background:rgba(29,29,27,.35);backdrop-filter:blur(3px)}
.tg-in{position:relative;padding:28px 26px 24px}
.tg h2{margin:0 0 10px;font-size:24px;line-height:1.15;font-weight:600}
.tg p{margin:0 0 18px;color:#6b6553}
.tg-x{position:absolute;top:10px;right:12px;border:0;background:none;font-size:26px;line-height:1;color:#6b6553;cursor:pointer;padding:6px}
.tg-go{display:block;width:100%;border:0;border-radius:999px;padding:13px 18px;background:#1d1d1b;color:#f5ecd2;font:600 16px Outfit,system-ui,sans-serif;cursor:pointer;text-align:center;text-decoration:none;box-sizing:border-box}
.tg-alt{display:block;width:100%;margin-top:10px;border:0;border-radius:999px;padding:12px 18px;background:#fbf4e0;color:#1d1d1b;font:500 15px Outfit,system-ui,sans-serif;cursor:pointer;text-align:center;text-decoration:none;box-sizing:border-box}
.tg-alt:hover{background:#fff}
`;
let dlg;
function show(kind, j = {}) {
  if (!dlg) {
    const st = document.createElement('style'); st.textContent = css; document.head.append(st);
    dlg = document.createElement('dialog'); dlg.className = 'tg'; dlg.setAttribute('aria-labelledby', 'tg-t');
    document.body.append(dlg);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  }
  const tok = (n) => n + (n === 1 ? ' token' : ' tokens');
  dlg.innerHTML = kind === 'limit'
    ? `<div class="tg-in"><button class="tg-x" type="button" aria-label="Close">×</button>
<h2 id="tg-t">Limit reached</h2>
<p></p>
<a class="tg-go" href="/pricing">Buy tokens</a>
<button class="tg-alt" type="button" data-a="close">OK</button></div>`
    : kind === 'login'
    ? `<div class="tg-in"><button class="tg-x" type="button" aria-label="Close">×</button>
<h2 id="tg-t">Create a free account</h2>
<p>You need an account to make this. It is free and you get 3 tokens to start. A drawing or illustration costs 1 token, a 3D model 5.</p>
<button class="tg-go" type="button" data-a="signup">Create free account</button>
<button class="tg-alt" type="button" data-a="login">I already have an account</button></div>`
    : `<div class="tg-in"><button class="tg-x" type="button" aria-label="Close">×</button>
<h2 id="tg-t">Not enough tokens</h2>
<p>This costs ${tok(+j.need || 1)} and you have ${tok(+j.have || 0)}. Top up from €5, or pick a plan.</p>
<a class="tg-go" href="/pricing">Buy tokens</a>
<button class="tg-alt" type="button" data-a="close">Not now</button></div>`;
  if (kind === 'limit') dlg.querySelector('p').textContent = j.error || 'Please try again later.';
  dlg.querySelector('.tg-x').onclick = () => dlg.close();
  dlg.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => {
    dlg.close();
    if (b.dataset.a !== 'close') openLogin(b.dataset.a === 'signup');
  }));
  if (!dlg.open) dlg.showModal();
}
