// Verdienmodel (keuze Niek 3 december 2026): los kopen per €5, maand- en jaarabonnement.
// Betalen via Stripe Checkout (src/pay.js); de knoppen hebben data-plan/data-payg/data-free, pricing.html handelt ze af.
// Korting is ten opzichte van los kopen (€5 voor 15 tokens, dus €0,33 per token, incl. btw; keuze Niek 4 december 2026).
// Maandelijks (keuze Niek 4 december 2026): Basis €4,99 voor 25 tokens, Pro €9,99 voor 60 tokens, Studio ongewijzigd.
// Jaarlijks (keuze Niek): Basis €3,99, Pro €7,99 en Studio €31,99 (excl. btw) per maand; per jaar 12 keer dat bedrag.
const PAYG = 5 / 15, PACK = 15; // los kopen: €5 per 15 tokens
window.PLANS = [
  { n: 'Free', free: true, t: 3, f: ['3 tokens when you sign up', 'Vector and illustrations', 'Your own gallery'] },
  { n: 'Basis', img: 'basis', m: 4.99, y: 47.88, t: 25, f: ['25 tokens every month', 'All styles and 3D', 'DXF, SVG and PNG export'] },
  { n: 'Pro', img: 'pro', m: 9.99, y: 95.88, t: 60, f: ['60 tokens every month', 'All styles and 3D', 'Sell your own packs'], hot: true },
  { n: 'Studio', img: 'studio', m: 39.99, y: 383.88, t: 300, vat: false, f: ['300 tokens every month, shared', 'Up to 5 users', 'Shared gallery', 'Invoice in your company name'] },
];
const eur = (v) => '€' + (Math.abs(v - Math.round(v)) < 0.005 ? String(Math.round(v)) : v.toFixed(2).replace('.', ',')); // €5 in plaats van €5,00
const off = (perMonthInclVat, t) => Math.round((1 - perMonthInclVat / t / PAYG) * 100);
// Homepage (keuze Niek): vier kaarten naast elkaar: Free, Pay as you go, Monthly, Yearly. Bedragen komen uit PLANS.
window.renderHome = (el) => {
  const pay = window.PLANS.filter((x) => !x.free), free = window.PLANS[0];
  const best = (k) => Math.max(...pay.map((x) => off((k === 'y' ? x.y / 12 : x.m) * (x.vat === false ? 1.21 : 1), x.t)));
  const row = (k) => `<ul>${pay.map((x) => `<li>${x.n}: ${eur(k === 'y' ? x.y / 12 : x.m)} / month${x.vat === false ? ' excl. VAT' : ''}, ${x.t} tokens</li>`).join('')}</ul>`;
  const card = (cls, img, name, price, extra, body, btn, mode, tip) => `<div class="card plan${cls}">${img ? `<div class="picbox"><img class="pic" src="/onboarding/plans/${img}.webp?v=2" alt="">${tip ? `<span class="tip">${tip}</span>` : ''}</div>` : '<div class="pic gap" aria-hidden="true"></div>'}<b>${name}</b><div class="price">${price}</div>${extra}${body}<a class="btn" href="/pricing?mode=${mode}">${btn}</a></div>`;
  el.innerHTML = [
    card('', '', 'Free', '€0 <small>once</small>', '', `<ul>${free.f.map((f) => `<li>${f}</li>`).join('')}</ul>`, 'Start free', 'monthly'),
    card('', 'payg', 'Pay as you go', '€5 <small>= ' + PACK + ' tokens</small>', '<div class="sub mute">Top up when you need it. No subscription.</div>', '<ul><li>€0,33 per token</li><li>Tokens stay valid for 12 months</li><li>All styles and 3D</li></ul>', 'Top up', 'payg', 'Student tip'),
    card(' hot', 'basis', 'Monthly', `<small>from</small> ${eur(Math.min(...pay.map((x) => x.m)))} <small>/ month</small>`, `<span class="save">up to ${best('m')}% off</span>`, row('m'), 'See monthly plans', 'monthly'),
    card('', 'studio', 'Yearly', `<small>from</small> ${eur(Math.min(...pay.map((x) => x.y / 12)))} <small>/ month</small>`, `<span class="save">up to ${best('y')}% off</span>`, row('y'), 'See yearly plans', 'yearly'),
  ].join('');
};
window.renderPlans = (el, home, mode = 'monthly') => {
  if (home) return window.renderHome(el);
  if (mode === 'payg') return window.renderPayg(el);
  el.innerHTML = window.PLANS.map((x) => {
    let price, sub = '', save = '';
    if (x.free) price = `€0 <small>once</small>`;
    else {
      const pm = mode === 'yearly' ? x.y / 12 : x.m;
      const incl = x.vat === false ? pm * 1.21 : pm;
      price = `${eur(pm)} <small>/ month</small>`;
      sub = mode === 'yearly' ? `${eur(x.y)} per year${x.vat === false ? ', excl. VAT' : ''}` : (x.vat === false ? 'excl. VAT' : '');
      save = `${off(incl, x.t)}% off pay as you go`;
    }
    // beeld per abonnement (keuze Niek): huis, groot gebouw, hele stad; steeds verder uitgezoomd en meer mensen
    const pic = x.img ? `<img class="pic" src="/onboarding/plans/${x.img}.webp?v=2" alt="">` : '<div class="pic gap" aria-hidden="true"></div>'; // Free: lege ruimte, zodat de tekst gelijk staat met de andere kaarten
    return `<div class="card plan${x.hot ? ' hot' : ''}">${pic}<b>${x.n}</b><div class="price">${price}</div>${sub ? `<div class="sub mute">${sub}</div>` : ''}${save ? `<span class="save">${save}</span>` : ''}<ul>${x.f.map((f) => `<li>${f}</li>`).join('')}</ul><a class="btn" href="/pricing"${x.free ? ' data-free' : ` data-plan="${x.n}" data-yearly="${mode === 'yearly'}"`}>${x.free ? 'Start free' : 'Choose ' + x.n}</a></div>`;
  }).join('');
};
// Los kopen in stappen van €5 (keuze Niek 4 december 2026): elke stap van €5 geeft 2 tokens meer bonus dan de vorige,
// dus €5 = 15, €10 = 32 (+17), €15 = 51 (+19), €20 = 72 (+21), €25 = 95 (+23), €30 = 120 (+25); daarna steeds +25.
window.paygTokens = (n) => { let t = PACK; for (let k = 1; k < n; k++) t += Math.min(PACK + 2 * k, 25); return t; };
window.renderPayg = (el) => {
  const free = window.PLANS[0], STEPS = 10, tok = window.paygTokens;
  const per = (n) => '€' + ((n * 5) / tok(n)).toFixed(2).replace('.', ',');
  const rows = Array.from({ length: STEPS }, (_, i) => i + 1).map((n) => {
    const bonus = tok(n) - n * PACK;
    return `<button type="button" class="prow" data-n="${n}" aria-pressed="${n === 1}"><i aria-hidden="true"></i><b>€${n * 5}</b><span class="ptok">${tok(n)} tokens</span>${bonus ? `<span class="save">+${bonus} free</span>` : ''}<span class="pper mute">${per(n)} per token</span></button>`;
  }).join('');
  el.innerHTML = `<div class="card plan"><div class="pic gap" aria-hidden="true"></div><b>${free.n}</b><div class="price">€0 <small>once</small></div><ul>${free.f.map((f) => `<li>${f}</li>`).join('')}</ul><a class="btn" href="/pricing" data-free>Start free</a></div>
  <div class="card plan hot topup"><div class="picbox"><img class="pic" src="/onboarding/plans/payg.webp?v=2" alt=""><span class="tip">Student tip</span></div><b>Top up</b><div class="price"><span data-amt>€5</span> <small>= <span data-tok>15</span> tokens</small></div><div class="sub">No subscription. More tokens per euro on bigger top-ups.</div>
  <ul><li><span data-per>${per(1)}</span> per token</li><li>Tokens stay valid for 12 months</li><li>All styles and 3D</li></ul><a class="btn" href="/pricing" data-payg>Buy tokens</a></div>
  <div class="card plist" role="group" aria-label="Choose an amount"><b class="plist-h">Choose an amount</b>${rows}</div>`;
  const pick = (n) => {
    el.querySelector('[data-amt]').textContent = '€' + n * 5; el.querySelector('[data-tok]').textContent = tok(n); el.querySelector('[data-per]').textContent = per(n);
    el.querySelectorAll('.prow').forEach((r) => r.setAttribute('aria-pressed', +r.dataset.n === n));
  };
  el.querySelectorAll('.prow').forEach((r) => r.addEventListener('click', () => pick(+r.dataset.n)));
};
