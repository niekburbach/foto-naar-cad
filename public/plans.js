// Abonnementen (keuze Niek 1 december 2026). Betalen werkt nog niet: knoppen tonen "Coming soon".
window.PLANS = [
  { n: 'Free', p: '€0', per: 'once', t: 3, f: ['3 tokens when you sign up', 'Vector and illustrations', 'Your own gallery'] },
  { n: 'Basis', p: '€4,99', per: '/ month', t: 20, f: ['20 tokens every month', 'All styles and 3D', 'DXF, SVG and PNG export'] },
  { n: 'Pro', p: '€9,99', per: '/ month', t: 60, f: ['60 tokens every month', 'All styles and 3D', 'Sell your own packs'], hot: true },
  { n: 'Bureau', p: '€24,99', per: '/ month', t: 150, f: ['150 tokens every month', '3 users', 'Shared gallery'] },
];
window.renderPlans = (el) => {
  el.innerHTML = window.PLANS.map((x) => `<div class="card plan${x.hot ? ' hot' : ''}"><b>${x.n}</b><div class="price">${x.p} <small>${x.per}</small></div><ul>${x.f.map((f) => `<li>${f}</li>`).join('')}</ul><a class="btn" href="/pricing">${x.n === 'Free' ? 'Start free' : 'Choose ' + x.n}</a></div>`).join('');
};
