// Gedeeld menu (Gallery, Make, Pricing, Packs, Log in / account) voor alle pagina's.
// Werkt ook op de bestaande tool-pagina's: alle stijlen hebben het voorvoegsel "snav".
(() => {
  const css = `
.snav{position:sticky;top:0;z-index:50;display:flex;align-items:center;gap:6px;padding:12px max(3vw,16px);font:15px/1.2 Outfit,system-ui,sans-serif;color:#1d1d1b}
.snav.over{position:fixed;top:0;left:0;right:0}
.snav.solid{background:#f5ecd2;border-bottom:1px solid #e2d4ad}
.snav.fade::before{content:'';position:absolute;left:0;right:0;top:0;height:calc(100% + 34px);z-index:-1;pointer-events:none;background:linear-gradient(#f5ecd2 55%,rgba(245,236,210,0));backdrop-filter:blur(6px);-webkit-mask-image:linear-gradient(#000 45%,transparent);mask-image:linear-gradient(#000 45%,transparent)}
.snav a{color:#1d1d1b;text-decoration:none}
.snav-logo{display:flex;align-items:center;gap:8px;font-weight:600;font-size:17px;letter-spacing:-.02em;margin-right:12px;white-space:nowrap}
.snav-logo i{width:30px;height:30px;border-radius:7px;background:#fbf4e0;display:grid;place-items:center;overflow:hidden}.snav-logo i svg{display:block}
.snav-links{display:flex;gap:6px}
.snav-links a,.snav-login{border:0;border-radius:9px;padding:7px 16px;background:rgba(251,244,224,.92);white-space:nowrap;transition:border-color .15s,background .15s}
.snav-links a:not([aria-current]):hover{background:#fff}
.snav-links a[aria-current=page]{background:#1d1d1b;color:#f5ecd2;border-color:#1d1d1b}
.snav-acct{margin-left:auto;position:relative;display:flex;align-items:center;gap:8px}
.snav-tok{display:flex;align-items:center;gap:6px;border-radius:9px;padding:7px 14px;background:rgba(251,244,224,.92);white-space:nowrap;font-variant-numeric:tabular-nums;transition:background .15s}
.snav-tok:hover{background:#fff}
.snav-tok i{width:16px;height:16px;border-radius:50%;background:#e8853a;color:#fff;display:grid;place-items:center;font:700 10px/1 Outfit,system-ui,sans-serif;font-style:normal}
.snav-tok s{text-decoration:none;margin-left:8px;font:500 18px/1 Outfit,system-ui,sans-serif;opacity:.75;transition:opacity .15s}
.snav-tok:hover s{opacity:1}
.snav-login{display:flex;align-items:center;gap:8px;font:inherit;cursor:pointer;background:#1d1d1b!important;color:#f5ecd2!important}
.snav-me:hover,.snav-pop button:hover,.snav-pop a:hover{background:#fff!important}
.snav-me{display:flex;align-items:center;gap:8px;border:0;border-radius:9px;padding:4px 12px 4px 4px;background:rgba(251,244,224,.92);font:inherit;color:inherit;cursor:pointer}
.snav-me b,.snav-me img{width:28px;height:28px;border-radius:50%;background:#e8853a;color:#fff;display:grid;place-items:center;font-weight:600;object-fit:cover}
.snav-pop{position:absolute;right:0;top:calc(100% + 8px);min-width:220px;background:#fbf4e0;border-radius:12px;padding:8px;box-shadow:0 12px 30px -12px rgba(29,29,27,.35);display:flex;flex-direction:column;gap:4px}
.snav-pop[hidden]{display:none}
.snav-links a,.snav-login,.snav-tok,.snav-me{height:36px;box-sizing:border-box;display:flex;align-items:center}
.snav-menu{height:36px;box-sizing:border-box}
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
  nav.innerHTML = `<a class="snav-logo" href="/"><i><svg width="30" height="30" viewBox="0 0 100 100" aria-hidden="true"><path d="M300 -10Q255 -10 217.5 9.5Q180 29 157.0 66.5Q134 104 134 159V377H19V480H134V680H244V480H417V377H244V160Q244 126 263.5 109.5Q283 93 308 93Q330 93 346.0 100.5Q362 108 375 122L441 55Q414 22 382.0 6.0Q350 -10 300 -10Z" fill="#3e6b3c" transform="translate(46.5 52.5) scale(0.09565217391304348 -0.09565217391304348) translate(-230.0 -335.0)"/><path d="M300 -10Q255 -10 217.5 9.5Q180 29 157.0 66.5Q134 104 134 159V377H19V480H134V680H244V480H417V377H244V160Q244 126 263.5 109.5Q283 93 308 93Q330 93 346.0 100.5Q362 108 375 122L441 55Q414 22 382.0 6.0Q350 -10 300 -10Z" fill="none" stroke="#e8853a" stroke-width="27.181818181818183" stroke-linejoin="round" transform="translate(53.5 47.5) scale(0.09565217391304348 -0.09565217391304348) translate(-230.0 -335.0)"/></svg></i>Tracepaper Studio</a>
<div class="snav-links">${links.map(([t, h]) => `<a href="${h}"${cur(h) ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</div>
<button class="snav-menu" type="button" aria-expanded="false">Menu</button>
<div class="snav-acct"><button class="snav-login" type="button">Log in</button></div>`;
  // Inloggen via Supabase (Google, Microsoft, Facebook, e-mail): login.js tekent de knop of het account-menuutje.
  import('/login.js').then((m) => m.mountAccount(nav.querySelector('.snav-acct'))).catch(() => {});
  const mb = nav.querySelector('.snav-menu');
  mb.onclick = () => { const o = nav.classList.toggle('open'); mb.setAttribute('aria-expanded', String(o)); };
  document.body.prepend(nav);
  // het menu krijgt op elke pagina een vervagend bovenstuk zodra er inhoud onder schuift (op de homepage pas na de scrollreeks)
  { const upd = () => { const sc = document.getElementById('scroll'); nav.classList.toggle('fade', scrollY > (sc ? sc.offsetTop + sc.offsetHeight - innerHeight : 4)); }; addEventListener('scroll', upd, { passive: true }); upd(); }
  if (document.body.dataset.foot !== 'none') {
    const f = document.createElement('footer'); f.className = 'sfoot';
    f.innerHTML = `<div class="sfoot-in"><div><b>Tracepaper Studio</b><p>One photo becomes a CAD drawing, an illustration in five styles or a 3D model. Made for architects and designers.</p></div>
<div><b>Make</b><a href="/vector?mode=vector">Vector / DXF</a><a href="/vector?mode=3d">3D model</a><a href="/vector?mode=gouache">Illustration</a></div>
<div><b>Explore</b><a href="/gallery">Gallery</a><a href="/packs">Packs</a><a href="/pricing">Pricing</a><a href="/about">About</a></div>
<div><b>Help</b><a href="/help">Help &amp; FAQ</a><a href="/contact">Contact</a><a href="/profile">Profile</a><a href="/profile#settings">Settings</a></div>
<div><b>Legal</b><a href="/terms">Terms of service</a><a href="/privacy">Privacy policy</a><a href="/cookies">Cookie policy</a><a href="/refunds">Refunds</a><a href="/contact#legal">Legal notice</a></div>
<p class="sfoot-copy">© ${new Date().getFullYear()} Tracepaper Studio</p></div>`;
    document.body.append(f);
    // keuze Niek: footer (beeld + menu) altijd tegen de onderkant van het scherm, ook op korte pagina's (geen lege strook eronder)
    const pin = () => { const mt = parseFloat(f.style.marginTop) || 0, top = f.getBoundingClientRect().top + scrollY - mt;
      const want = Math.max(0, Math.floor(innerHeight - top - f.offsetHeight)); if (want !== mt) f.style.marginTop = want + 'px'; };
    addEventListener('resize', pin); addEventListener('load', pin); new ResizeObserver(pin).observe(document.body); pin();
  }
})();
// Ingelogd staat de bibliotheek bij je account (cloud.js, Supabase); uitgelogd bij de bibliotheekcode (KV). Alle /api/lib-aanroepen
// gaan via window.libFetch, dat zelf kiest. Lukt het laden van cloud.js niet, dan werkt alles zoals vroeger.
window.cloudMod = import('/cloud.js').catch(() => null);
window.libFetch = async (u, init) => { const m = await window.cloudMod; return m ? m.libFetch(u, init) : fetch(u, init); };
window.libDbName = async () => { const m = await window.cloudMod; return m ? m.dbName() : 'foto-naar-cad'; };
// Alleen ingelogd: een functie uit cloud.js aanroepen (anders null), bv. window.cloud('putGlb', key, blob).
window.cloud = async (fn, ...a) => { const m = await window.cloudMod; await m?.ready; return m && m.user() ? m[fn](...a) : null; };
// Instelling bewaren: in deze browser en, ingelogd, bij het account.
window.savePref = (k, v) => { try { localStorage.setItem(k, v); } catch {} window.cloudMod.then((m) => m?.savePref(k, v)).catch(() => {}); };
// Mapjes (Gallery en Make): op de server, dus ook op je andere apparaten.
window.folders = {
  url: () => '/api/lib/folders?' + new URLSearchParams({ code: window.libCode() }),
  hdr: () => { let c = ''; try { c = localStorage.getItem('accessCode') || ''; } catch {} return { 'x-access-code': c }; },
  async load() { const r = await window.libFetch(this.url(), { headers: this.hdr() }); if (!r.ok) throw new Error('Folders could not be loaded (' + r.status + ').'); return (await r.json()).folders || []; },
  async save(list) {
    const r = await window.libFetch(this.url(), { method: 'PUT', headers: { ...this.hdr(), 'Content-Type': 'application/json' }, body: JSON.stringify({ folders: list }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Saving folders failed (' + r.status + ').');
  },
  newId: () => window.cloudUser ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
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
{ const unit = () => { try { const u = localStorage.getItem('prefUnit'), el = document.getElementById('unit'); if (u && el && el.tagName === 'SELECT' && location.pathname.startsWith('/vector') && el.value !== u) { el.value = u; el.dispatchEvent(new Event('change', { bubbles: true })); } } catch {} };
  unit(); addEventListener('cloud:prefs', unit); } // ingelogd: eenheid uit je profiel
// Melding over opslag (keuze Niek): alleen noodzakelijke opslag, geen tracking, dus alleen uitleg + "Got it". Keuze onthouden in localStorage.
(() => {
  let seen = false; try { seen = !!localStorage.getItem('cookieNotice'); } catch {}
  if (seen || document.body.dataset.foot === 'none') return;
  const st = document.createElement('style');
  st.textContent = `.scookie{position:fixed;left:max(3vw,16px);bottom:16px;z-index:60;max-width:420px;background:#efe3c2;color:#1d1d1b;border-radius:16px;padding:16px 18px;font:15px/1.45 Outfit,system-ui,sans-serif;box-shadow:0 14px 34px -14px rgba(29,29,27,.45);display:flex;flex-direction:column;gap:12px;animation:scookie .35s ease-out}
.scookie p{margin:0}.scookie a{color:#3e6b3c}
.scookie div{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.scookie button{border:0;border-radius:9px;padding:8px 18px;background:#fbf4e0;color:#1d1d1b;font:500 15px/1.2 Outfit,system-ui,sans-serif;cursor:pointer}
.scookie button:hover{background:#fff}
@keyframes scookie{from{opacity:0;transform:translateY(10px)}}
@media(max-width:520px){.scookie{right:16px;max-width:none}}`;
  document.head.append(st);
  const box = document.createElement('div'); box.className = 'scookie'; box.setAttribute('role', 'region'); box.setAttribute('aria-label', 'Cookies');
  box.innerHTML = '<p>We only use storage the site needs to work, like keeping you signed in and remembering your gallery. No ads, no tracking.</p><div><button type="button">Got it</button><a href="/cookies">Cookie policy</a></div>';
  box.querySelector('button').onclick = () => { try { localStorage.setItem('cookieNotice', new Date().toISOString()); } catch {} box.remove(); };
  document.body.append(box);
})();
// Foto's en vaste afbeeldingen onthouden tussen pagina's (public/sw.js)
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
