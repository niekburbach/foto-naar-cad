// Gedeeld menu (Gallery, Make, Pricing, Packs, Log in met Google / account) voor alle pagina's.
// Werkt ook op de bestaande tool-pagina's: alle stijlen hebben het voorvoegsel "snav".
(() => {
  const css = `
.snav{position:sticky;top:0;z-index:50;display:flex;align-items:center;gap:6px;padding:12px max(3vw,16px);font:15px/1.2 Outfit,system-ui,sans-serif;color:#1d1d1b}
.snav.over{position:fixed;top:0;left:0;right:0}
.snav.solid{background:#f5ecd2;border-bottom:1px solid #e2d4ad}
.snav.fade::before{content:'';position:absolute;left:0;right:0;top:0;height:calc(100% + 34px);z-index:-1;pointer-events:none;background:linear-gradient(#f5ecd2 55%,rgba(245,236,210,0));backdrop-filter:blur(6px);-webkit-mask-image:linear-gradient(#000 45%,transparent);mask-image:linear-gradient(#000 45%,transparent)}
.snav a{color:#1d1d1b;text-decoration:none}
.snav-logo{display:flex;align-items:center;gap:8px;font-weight:600;font-size:17px;letter-spacing:-.02em;margin-right:12px;white-space:nowrap}
.snav-logo i{width:26px;height:26px;border-radius:6px;background:#3e6b3c;display:grid;place-items:center;overflow:hidden}.snav-logo i svg{display:block}
.snav-links{display:flex;gap:6px}
.snav-links a,.snav-login{border:0;border-radius:9px;padding:7px 16px;background:rgba(251,244,224,.92);white-space:nowrap;transition:border-color .15s,background .15s}
.snav-links a:not([aria-current]):hover{background:#fff}
.snav-links a[aria-current=page]{background:#1d1d1b;color:#f5ecd2;border-color:#1d1d1b}
.snav-acct{margin-left:auto;position:relative}
.snav-login{display:flex;align-items:center;gap:8px}
.snav-login:hover,.snav-me:hover,.snav-pop button:hover,.snav-pop a:hover{background:#fff!important}
.snav-me{display:flex;align-items:center;gap:8px;border:0;border-radius:9px;padding:4px 12px 4px 4px;background:rgba(251,244,224,.92);font:inherit;color:inherit;cursor:pointer}
.snav-me b,.snav-me img{width:28px;height:28px;border-radius:50%;background:#e8853a;color:#fff;display:grid;place-items:center;font-weight:600;object-fit:cover}
.snav-pop{position:absolute;right:0;top:calc(100% + 8px);min-width:220px;background:#fbf4e0;border-radius:12px;padding:8px;box-shadow:0 12px 30px -12px rgba(29,29,27,.35);display:flex;flex-direction:column;gap:4px}
.snav-pop[hidden]{display:none}
.snav-pop span{padding:6px 10px;font-size:14px;color:#6b6553;overflow-wrap:anywhere}
.snav-pop button,.snav-pop a{border:0;border-radius:9px;padding:8px 10px;background:#fbf4e0;font:inherit;color:#1d1d1b;text-align:left;cursor:pointer}
.snav-menu{display:none;margin-left:auto;border:0;border-radius:9px;background:rgba(251,244,224,.92);padding:7px 12px;font:inherit;cursor:pointer}
@media(max-width:720px){.snav-links{display:none}.snav-menu{display:block}.snav-acct{margin-left:6px}
 .snav.open .snav-links{display:flex;flex-direction:column;position:absolute;top:100%;left:16px;right:16px;background:#fbf4e0;border:0;box-shadow:0 12px 30px -12px rgba(29,29,27,.35);border-radius:12px;padding:8px}}
.sfoot{position:relative;font:15px/1.5 Outfit,system-ui,sans-serif;color:#1d1d1b;background:#3e6b3c url(/onboarding/header.webp) center 92%/cover no-repeat;min-height:420px;display:flex;align-items:center;justify-content:center}
.sfoot-in{margin:40px auto;background:rgba(245,236,210,.95);border-radius:14px;padding:22px 26px;display:grid;grid-template-columns:minmax(0,1.4fr) repeat(4,minmax(0,1fr));gap:20px;width:min(1240px,100% - 2 * max(3vw,16px))}
.sfoot-in b{display:block;margin-bottom:6px;font-weight:600}
.sfoot-in a{display:block;color:#1d1d1b;text-decoration:none;opacity:.8;font-size:14px}.sfoot-in a:hover{opacity:1;text-decoration:underline}
.sfoot-in p{margin:0;font-size:14px;max-width:30em}
.sfoot-in .sfoot-copy{grid-column:1/-1;font-size:13px;opacity:.7;margin-top:4px}
@media(max-width:720px){.sfoot-in{grid-template-columns:1fr 1fr}.sfoot-in>div:first-child{grid-column:1/-1}}`;
  const st = document.createElement('style'); st.textContent = css; document.head.append(st);
  if (!document.querySelector('link[href*="Outfit"]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&display=swap'; document.head.append(l); }
  const here = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
  const links = [['Home', '/'], ['Gallery', '/gallery'], ['Make', '/vector'], ['Pricing', '/pricing'], ['Packs', '/packs']];
  const toolPages = ['/vector', '/gouache'];
  const cur = (h) => here === h || (h === '/vector' && (toolPages.includes(here) || here === '/make'));
  const nav = document.createElement('nav');
  nav.className = 'snav ' + (document.body.dataset.nav || '');
  nav.setAttribute('aria-label', 'Hoofdmenu');
  nav.innerHTML = `<a class="snav-logo" href="/"><i><svg width="26" height="26" viewBox="0 0 100 100" aria-hidden="true"><path d="M24 74 C30 40 70 60 76 26" fill="none" stroke="#f5ecd2" stroke-width="7" stroke-linecap="round"/><g stroke="#f5ecd2" stroke-width="3"><line x1="24" y1="74" x2="30" y2="40"/><line x1="76" y1="26" x2="70" y2="60"/></g><circle cx="30" cy="40" r="5.5" fill="#e8853a"/><circle cx="70" cy="60" r="5.5" fill="#e8853a"/><rect x="16" y="66" width="16" height="16" rx="3.5" fill="#fbf4e0"/><rect x="68" y="18" width="16" height="16" rx="3.5" fill="#fbf4e0"/></svg></i>Foto naar lijnen</a>
<div class="snav-links">${links.map(([t, h]) => `<a href="${h}"${cur(h) ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</div>
<button class="snav-menu" type="button" aria-expanded="false">Menu</button>
<div class="snav-acct"><a class="snav-login" href="/auth/google?return=${encodeURIComponent(location.pathname + location.search)}"><svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.5 5.8c4.4-4 6.8-10 6.8-17.3z"/><path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.9-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6C6.6 42.6 14.6 48 24 48z"/></svg>Log in</a></div>`;
  // Inloggen met Google: /api/me zegt of er een sessie is; dan avatar + voornaam met een klein menu.
  fetch('/api/me').then((r) => r.json()).then(({ user }) => {
    if (!user) return;
    const acct = nav.querySelector('.snav-acct');
    acct.innerHTML = `<button class="snav-me" type="button" aria-haspopup="true" aria-expanded="false">${user.picture ? '<img alt="" referrerpolicy="no-referrer">' : '<b></b>'}<span></span></button>
<div class="snav-pop" hidden><span></span><a href="/profile">Profile</a><button type="button">Sign out</button></div>`;
    const first = (user.name || user.email).trim().split(/\s+/)[0];
    if (user.picture) acct.querySelector('img').src = user.picture; else acct.querySelector('b').textContent = first[0].toUpperCase();
    acct.querySelector('.snav-me span').textContent = first;
    acct.querySelector('.snav-pop span').textContent = user.email;
    const me = acct.querySelector('.snav-me'), pop = acct.querySelector('.snav-pop');
    me.onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; me.setAttribute('aria-expanded', String(!pop.hidden)); };
    document.addEventListener('click', (e) => { if (!acct.contains(e.target)) { pop.hidden = true; me.setAttribute('aria-expanded', 'false'); } });
    pop.querySelector('button').onclick = () => fetch('/auth/logout', { method: 'POST' }).finally(() => location.reload());
  }).catch(() => {});
  const mb = nav.querySelector('.snav-menu');
  mb.onclick = () => { const o = nav.classList.toggle('open'); mb.setAttribute('aria-expanded', String(o)); };
  document.body.prepend(nav);
  // het menu krijgt op elke pagina een vervagend bovenstuk zodra er inhoud onder schuift (op de homepage pas na de scrollreeks)
  { const upd = () => { const sc = document.getElementById('scroll'); nav.classList.toggle('fade', scrollY > (sc ? sc.offsetTop + sc.offsetHeight - innerHeight : 4)); }; addEventListener('scroll', upd, { passive: true }); upd(); }
  if (document.body.dataset.foot !== 'none') {
    const f = document.createElement('footer'); f.className = 'sfoot';
    f.innerHTML = `<div class="sfoot-in"><div><b>Foto naar lijnen</b><p>One photo becomes a CAD drawing, an illustration in five styles or a 3D model. Made for architects and designers.</p></div>
<div><b>Make</b><a href="/vector?mode=vector">Vector / DXF</a><a href="/vector?mode=3d">3D model</a><a href="/vector?mode=gouache">Illustration</a></div>
<div><b>Explore</b><a href="/gallery">Gallery</a><a href="/packs">Packs</a><a href="/pricing">Pricing</a><a href="/about">About</a></div>
<div><b>Help</b><a href="/help">Help &amp; FAQ</a><a href="/contact">Contact</a><a href="/profile">Profile</a><a href="/profile#settings">Settings</a></div>
<div><b>Legal</b><a href="/terms">Terms of service</a><a href="/privacy">Privacy policy</a><a href="/cookies">Cookie policy</a><a href="/refunds">Refunds</a><a href="/contact#legal">Legal notice</a></div>
<p class="sfoot-copy">© ${new Date().getFullYear()} Foto naar lijnen</p></div>`;
    document.body.append(f);
  }
})();
// Mapjes (Gallery en Make): op de server bij de bibliotheekcode, dus ook op je andere apparaten.
window.folders = {
  url: () => '/api/lib/folders?' + new URLSearchParams({ code: window.libCode() }),
  hdr: () => { let c = ''; try { c = localStorage.getItem('accessCode') || ''; } catch {} return { 'x-access-code': c }; },
  async load() { const r = await fetch(this.url(), { headers: this.hdr() }); if (!r.ok) throw new Error('Folders could not be loaded (' + r.status + ').'); return (await r.json()).folders || []; },
  async save(list) {
    const r = await fetch(this.url(), { method: 'PUT', headers: { ...this.hdr(), 'Content-Type': 'application/json' }, body: JSON.stringify({ folders: list }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Saving folders failed (' + r.status + ').');
  },
  newId: () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
};
// Oudere miniaturen van tekeningen hebben een lichtbeige achtergrond (#f1e9d2) ingebakken: die hier doorzichtig maken,
// zodat alleen de achtergrond van de pagina te zien is. Wit binnen de figuur blijft.
window.keyBeige = (img) => {
  const run = () => {
    if (img.dataset.keyed) return;
    try {
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; if (!c.width) return;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height), p = d.data; let n = 0;
      for (let i = 0; i < p.length; i += 4) {
        const e = (p[i] - 241) ** 2 + (p[i + 1] - 233) ** 2 + (p[i + 2] - 210) ** 2;
        if (e < 150) { p[i + 3] = 0; n++; } else if (e < 900 && p[i + 2] < p[i]) p[i + 3] = Math.min(p[i + 3], Math.round(255 * (e - 150) / 750));
      }
      img.dataset.keyed = '1';
      if (n > p.length / 4 * 0.05) { x.putImageData(d, 0, 0); img.src = c.toDataURL(); } // alleen als er echt een beige vlak in zat
    } catch { /* niet erg: dan blijft de miniatuur zoals hij is */ }
  };
  if (img.complete && img.naturalWidth) run(); else img.addEventListener('load', run, { once: true });
};
// Bibliotheekcode: dezelfde als in de tools (localStorage 'libcode').
window.libCode = () => {
  let c = ''; try { c = localStorage.getItem('libcode') || ''; } catch {}
  if (!/^[a-z0-9]{24,48}$/.test(c)) { c = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join(''); try { localStorage.setItem('libcode', c); } catch {} }
  return c;
};
// Voorkeur uit het profiel: standaard eenheid voor DXF-blokken in de vectortool.
try { const u = localStorage.getItem('prefUnit'), el = document.getElementById('unit'); if (u && el && el.tagName === 'SELECT' && location.pathname.startsWith('/vector')) { el.value = u; el.dispatchEvent(new Event('change', { bubbles: true })); } } catch {}
