// Verdienmodel (keuze Niek 3 december 2026): los kopen per €5, maand- en jaarabonnement.
// Betalen werkt nog niet: knoppen tonen "Coming soon".
// Korting is ten opzichte van los kopen (€0,25 per token, incl. btw).
// Jaarlijks (keuze Niek 4 december 2026): Basis €5, Pro €10 en Studio €35 per maand (Studio excl. btw).
const PAYG = 0.25;
window.PLANS = [
  { n: 'Free', free: true, t: 3, f: ['3 tokens when you sign up', 'Vector and illustrations', 'Your own gallery'] },
  { n: 'Basis', img: 'basis', m: 6.99, y: 60, t: 35, f: ['35 tokens every month', 'All styles and 3D', 'DXF, SVG and PNG export'] },
  { n: 'Pro', img: 'pro', m: 12.99, y: 120, t: 80, f: ['80 tokens every month', 'All styles and 3D', 'Sell your own packs'], hot: true },
  { n: 'Studio', img: 'studio', m: 39.99, y: 420, t: 300, vat: false, f: ['300 tokens every month, shared', 'Up to 5 users', 'Shared gallery', 'Invoice in your company name'] },
];
const eur = (v) => '€' + (Math.abs(v - Math.round(v)) < 0.005 ? String(Math.round(v)) : v.toFixed(2).replace('.', ',')); // €5 in plaats van €5,00
const off = (perMonthInclVat, t) => Math.round((1 - perMonthInclVat / t / PAYG) * 100);
window.renderPlans = (el, home, mode = 'monthly') => {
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
    return `<div class="card plan${x.hot ? ' hot' : ''}">${pic}<b>${x.n}</b><div class="price">${price}</div>${sub ? `<div class="sub mute">${sub}</div>` : ''}${save ? `<span class="save">${save}</span>` : ''}<ul>${x.f.map((f) => `<li>${f}</li>`).join('')}</ul><a class="btn" href="/pricing">${x.free ? 'Start free' : 'Choose ' + x.n}</a></div>`;
  }).join('');
};
window.renderPayg = (el) => {
  const free = window.PLANS[0];
  el.innerHTML = `<div class="card plan"><div class="pic gap" aria-hidden="true"></div><b>${free.n}</b><div class="price">€0 <small>once</small></div><ul>${free.f.map((f) => `<li>${f}</li>`).join('')}</ul><a class="btn" href="/pricing">Start free</a></div>
  <div class="card plan hot topup"><img class="pic" src="/onboarding/plans/payg.webp?v=2" alt=""><b>Top up</b><div class="price"><span data-amt>€5</span> <small>= <span data-tok>20</span> tokens</small></div><div class="sub">In steps of €5. No subscription.</div>
  <div class="stepper"><button type="button" data-step="-1" aria-label="Less">−</button><span data-amt2>€5</span><button type="button" data-step="1" aria-label="More">+</button></div>
  <ul><li>€0,25 per token</li><li>Tokens stay valid for 12 months</li><li>All styles and 3D</li></ul><a class="btn" href="/pricing">Buy tokens</a></div>`;
  let n = 1;
  const upd = () => { const a = '€' + n * 5; el.querySelector('[data-amt]').textContent = a; el.querySelector('[data-amt2]').textContent = a; el.querySelector('[data-tok]').textContent = n * 20; };
  el.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => { n = Math.max(1, Math.min(40, n + +b.dataset.step)); upd(); }));
};
