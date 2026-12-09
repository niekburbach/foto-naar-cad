// Pagina "Foto naar illustratie": foto kiezen, stijl kiezen (gouache, retro, editorial of aquarel), schilderen met AI (/api/gouache, Seedream), transparante PNG downloaden.
// Draait op de generatorpagina (vector.html) naast app.js: eigen elementen hebben het voorvoegsel 'g-'; de foto (#file) is gedeeld.
const $ = (id) => document.getElementById(id === 'file' || id === 'fileLbl' ? id : 'g-' + id);
const PREVIEW = 900;
let src = null, cmpSrc = null; // src: canvas met de originele foto (max. 4000 px); cmpSrc: src op de omtrek van het resultaat gelegd
let name = 'foto', style = 'gouache', made = 'gouache', view = 'g', ai = null, aiBlob = null, split = 0.5; // ai: canvas met het gouache-resultaat

// ---------- foto laden ----------
$('file').addEventListener('change', () => { const f = $('file').files[0]; if (f) openFile(f); });
const stage = $('stage');

async function openFile(f) {
  if (!/^image\//.test(f.type)) return say('Choose an image (PNG, JPG or WebP).', true);
  name = f.name.replace(/\.[^.]+$/, '') || 'foto';
  $('fileLbl').textContent = f.name;
  try { setSource(await createImageBitmap(f)); } catch { say('This image cannot be opened.', true); }
}
function setSource(bmp) {
  const MAX = 4000, s = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  src = document.createElement('canvas');
  src.width = Math.round(bmp.width * s); src.height = Math.round(bmp.height * s);
  src.getContext('2d').drawImage(bmp, 0, 0, src.width, src.height);
  $('empty').hidden = true; $('bar').hidden = false; $('cv').hidden = false; $('dl').disabled = true; $('ai').disabled = false; dispatchEvent(new Event('gen:photo'));
  src.alpha = hasAlpha(scaled(PREVIEW));
  ai = aiBlob = null; $('views').querySelector('[data-v=cmp]').disabled = true;
  setView('photo'); draw();
  say('Click Paint with AI.');
}
function scaled(max) {
  const s = Math.min(1, max / Math.max(src.width, src.height));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(src.width * s)); c.height = Math.max(1, Math.round(src.height * s));
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
  return g.getImageData(0, 0, c.width, c.height);
}
function hasAlpha(img) { let n = 0; for (let i = 3; i < img.data.length; i += 4) if (img.data[i] < 250) n++; return n > img.data.length / 4 * 0.005; }

// ---------- schilderen met AI (server, ±3 cent) ----------
$('ai').onclick = async () => {
  if (!src) return;
  const tk = await import('/tokens.js?v=2').catch(() => null); // 1 token: eerst een account (pop-up), de server schrijft af
  if (tk && !(await tk.gate())) return;
  $('ai').disabled = true; say('Painting with AI… this takes ±20–40 seconds.'); $('busy').hidden = false;
  try {
    // Foto op max. 2048 px; doorzichtige foto als PNG, anders JPG (kleiner).
    const s = Math.min(1, 2048 / Math.max(src.width, src.height)), c = document.createElement('canvas');
    c.width = Math.round(src.width * s); c.height = Math.round(src.height * s);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const photo = await new Promise((r) => (src.alpha ? c.toBlob(r, 'image/png') : c.toBlob(r, 'image/jpeg', 0.93)));
    const fd = new FormData(); fd.append('photo', photo, src.alpha ? 'foto.png' : 'foto.jpg'); fd.append('cut', src.alpha ? '0' : '1'); fd.append('style', style);
    const r = await fetch('/api/gouache', { method: 'POST', body: fd, headers: tk ? await tk.authHeaders() : {} });
    if (!r.ok) { const j = await r.json().catch(() => ({})); if (tk?.handled(j)) { say(''); return; } throw new Error(j.error || 'Something went wrong (' + r.status + ').'); }
    tk?.spent();
    const blob = await r.blob(), o = await showResult(blob, style);
    const size = ' (' + o.width + ' × ' + o.height + ' px).';
    say('Done! Download the transparent PNG' + size);
    try { await saveLib(blob); say('Done and saved to your illustrations. Download the transparent PNG' + size); } catch (e) { say('Done, but saving on the site failed: ' + e.message, true); }
  } catch (e) { say(e.message, true); } finally { $('ai').disabled = false; $('busy').hidden = true; }
};
async function showResult(blob, st) {
  const bmp = await createImageBitmap(blob), o = document.createElement('canvas');
  o.width = bmp.width; o.height = bmp.height;
  o.getContext('2d').drawImage(bmp, 0, 0);
  ai = o; aiBlob = blob; made = st; cmpSrc = src.alpha ? alignTo(src, o) : src; split = 0.5; $('views').querySelector('[data-v=cmp]').disabled = false;
  $('dl').disabled = false; setView('cmp'); draw(); dispatchEvent(new Event('gen:result'));
  return o;
}

// ---------- bewaren op de site: zelfde bibliotheek als de hoofdpagina, eigen hoek ('g' + bibliotheekcode) ----------
// Zo verschijnen illustraties niet tussen de tekeningen; op een ander apparaat volgt het vanzelf de code van daar.
function libCode() {
  let c = localStorage.getItem('libcode');
  if (!/^[a-z0-9]{24,48}$/.test(c || '')) { c = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join(''); localStorage.setItem('libcode', c); }
  return 'g' + c.slice(0, 47);
}
const libUrl = (path, q = {}) => path + '?' + new URLSearchParams({ code: libCode(), ...q });
const toBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));
function fit(img, max) { // canvas met de afbeelding, langste zijde hoogstens max
  const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}
async function saveLib(blob, date = Date.now()) {
  const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), fd = new FormData();
  lastSid = id;
  fd.append('meta', JSON.stringify({ date, name, mode: made, glbKey: window.appGlbKey?.() || '' }));
  fd.append('a', blob, 'a.png');
  fd.append('p', await toBlob(fit(src, 2048), 'image/webp', 0.9), 'p.webp'); // WebP houdt doorzichtigheid
  fd.append('t', await toBlob(fit(ai, 320), 'image/webp', 0.85), 't.webp');
  const r = await window.libFetch(libUrl('/api/lib/item', { id }), { method: 'PUT', body: fd });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'error ' + r.status);
  renderLib();
}
const STYLE_NAME = { gouache: 'Gouache', retro: 'Retro', editorial: 'Editorial', aquarel: 'Watercolour' };
const styleName = (m) => STYLE_NAME[m] || m;
async function renderLib() {
  try {
    const r = await window.libFetch(libUrl('/api/lib'));
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'error ' + r.status);
    const items = (await r.json()).items.sort((a, b) => b.date - a.date);
    $('libLine').textContent = items.length ? items.length + ' illustration' + (items.length === 1 ? '' : 's') + ' saved.' : 'Nothing saved yet. Every AI illustration is saved here automatically.';
    $('lib').innerHTML = '';
    for (const m of items) {
      const el = document.createElement('div'); el.className = 'card';
      el.innerHTML = '<button type="button" class="open"><img alt=""></button><div class="meta"><b></b><span></span></div><div class="acts"><button type="button" class="link dl">Download</button><button type="button" class="link del">Delete</button></div>';
      const img = el.querySelector('img'); img.loading = 'lazy'; img.alt = m.name; img.src = m.thumbUrl || libUrl('/api/lib/blob', { id: m.sid, kind: 't' });
      el.querySelector('.open').setAttribute('aria-label', 'Open ' + m.name);
      el.querySelector('b').textContent = styleName(m.mode); // geen bestandsnaam (keuze Niek)
      el.querySelector('span').textContent = new Date(m.date).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      el.querySelector('.open').onclick = () => openLib(m);
      el.querySelector('.dl').onclick = async () => { try { saveFile(await libBlob(m, 'a'), m.name + '_' + m.mode + '.png'); } catch (e) { say(e.message, true); } };
      el.querySelector('.del').onclick = async () => {
        if (!confirm('Delete "' + m.name + '" (' + styleName(m.mode) + ')? This cannot be undone.')) return;
        await window.libFetch(libUrl('/api/lib/item', { id: m.sid }), { method: 'DELETE' }).catch(() => {});
        renderLib();
      };
      $('lib').append(el);
    }
  } catch (e) { $('libLine').textContent = 'Could not load saved illustrations: ' + e.message; }
}
async function libBlob(m, kind) {
  const r = await window.libFetch(libUrl('/api/lib/blob', { id: m.sid, kind }));
  if (!r.ok) throw new Error('Fetching failed (' + r.status + ').');
  return r.blob();
}
async function openLib(m) {
  $('busy').hidden = false;
  try {
    const [p, a] = await Promise.all([libBlob(m, 'p'), libBlob(m, 'a')]);
    name = m.name; $('fileLbl').textContent = m.name; lastSid = m.sid;
    setSource(await createImageBitmap(p));
    await showResult(a, m.mode);
    say('Saved illustration opened (' + styleName(m.mode) + ').');
    stage.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) { say(e.message, true); } finally { $('busy').hidden = true; }
}
renderLib();
addEventListener("cloud:change", () => renderLib()); // ander apparaat: nieuwe of verwijderde illustraties

// Doorzichtige bron (bv. een stand van het 3D-model): de AI schildert het onderwerp niet altijd even groot en op dezelfde
// plek. Voor de vergelijk-schuif de bron zo schalen en schuiven dat de omtrek precies over die van het resultaat valt.
function alphaBox(im) {
  const k = Math.min(1, 512 / Math.max(im.width, im.height)), w = Math.max(1, Math.round(im.width * k)), h = Math.max(1, Math.round(im.height * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1, clear = 0;
  for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) { if (d[(y * w + i) * 4 + 3] > 32) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (y < y0) y0 = y; if (y > y1) y1 = y; } else clear++; }
  if (x1 < 0 || clear < w * h * 0.02) return null;
  return [x0 / k, y0 / k, (x1 + 1) / k, (y1 + 1) / k];
}
function alignTo(from, to) {
  const a = alphaBox(to), b = alphaBox(from); if (!a || !b) return from;
  const s = Math.sqrt(((a[2] - a[0]) * (a[3] - a[1])) / ((b[2] - b[0]) * (b[3] - b[1])));
  const c = document.createElement('canvas'); c.width = to.width; c.height = to.height;
  c.getContext('2d').drawImage(from, (a[0] + a[2]) / 2 - s * (b[0] + b[2]) / 2, (a[1] + a[3]) / 2 - s * (b[1] + b[3]) / 2, from.width * s, from.height * s);
  return c;
}

// ---------- voorbeeld ----------
// Vergelijk: links van de schuif de foto, rechts de gouache, allebei in hetzelfde vak (de maat van de gouache).
function draw() {
  if (!src) return;
  const cmp = view === 'cmp' && ai, base = view === 'photo' || !ai ? src : ai, cv = $('cv');
  const s = Math.min(1, 1600 / Math.max(base.width, base.height));
  cv.width = Math.round(base.width * s); cv.height = Math.round(base.height * s);
  const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
  if (cmp) {
    const x = Math.round(cv.width * split);
    g.save(); g.beginPath(); g.rect(0, 0, x, cv.height); g.clip(); g.drawImage(cmpSrc || src, 0, 0, cv.width, cv.height); g.restore();
    g.drawImage(ai, x / s, 0, ai.width - x / s, ai.height, x, 0, cv.width - x, cv.height);
  } else g.drawImage(base, 0, 0, cv.width, cv.height);
  stage.classList.toggle('cmpv', !!cmp); $('cmp').hidden = !cmp;
  if (cmp) { // schuif over het zichtbare beeld leggen (canvas toont het beeld met object-fit: contain)
    const r = cv.getBoundingClientRect(), o = stage.getBoundingClientRect(), k = Math.min(r.width / cv.width, r.height / cv.height);
    const w = cv.width * k, h = cv.height * k;
    Object.assign($('cmp').style, { left: r.left - o.left + (r.width - w) / 2 + 'px', top: r.top - o.top + (r.height - h) / 2 + 'px', width: w + 'px', height: h + 'px' });
    $('cmp').style.setProperty('--x', split * 100 + '%'); $('handle').setAttribute('aria-valuenow', Math.round(split * 100));
  }
}
function setView(v) { view = v; for (const x of $('views').children) x.setAttribute('aria-pressed', String(x.dataset.v === v)); }
$('views').onclick = (e) => { const b = e.target.closest('button'); if (!b || b.disabled) return; setView(b.dataset.v); draw(); };
addEventListener('resize', () => draw());

// ---------- schuifvergelijking: slepen, klikken, pijltjestoetsen (zoals op de hoofdpagina) ----------
let raf = 0;
const setSplit = (f) => { split = Math.min(1, Math.max(0, f)); if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
// Overgang 2→3: de tekening schuift van rechts over de foto en stopt in het midden (daar staat de vergelijk-schuif).
window.gouacheSweep = (ms = 900) => { if (view !== 'cmp' || !ai) return; const t0 = performance.now(); const f = (t) => { const k = Math.min(1, (t - t0) / ms); setSplit(1 - 0.5 * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(f); }; setSplit(1); requestAnimationFrame(f); };

const splitAt = (e) => { const r = $('cmp').getBoundingClientRect(); setSplit((e.clientX - r.left) / r.width); };
stage.addEventListener('pointerdown', (e) => {
  if (view !== 'cmp' || !ai || e.button > 0 || e.target.closest('.seg')) return;
  e.preventDefault(); stage.setPointerCapture(e.pointerId); stage.classList.add('dragging'); splitAt(e); $('handle').focus({ preventScroll: true });
});
stage.addEventListener('pointermove', (e) => { if (stage.classList.contains('dragging')) splitAt(e); });
['pointerup', 'pointercancel'].forEach((t) => stage.addEventListener(t, () => stage.classList.remove('dragging')));
$('handle').addEventListener('keydown', (e) => {
  const d = { ArrowLeft: -0.05, ArrowDown: -0.05, ArrowRight: 0.05, ArrowUp: 0.05 }[e.key];
  if (d) setSplit(split + d); else if (e.key === 'Home') setSplit(0); else if (e.key === 'End') setSplit(1); else return;
  e.preventDefault();
});

// ---------- download ----------
$('dl').onclick = () => { if (aiBlob) { saveFile(aiBlob, name + '_' + made + '.png'); say('PNG downloaded.'); } };
function saveFile(blob, file) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

let lastSid = null; // laatst bewaarde of geopende illustratie, voor 'Add to folder'
window.gouacheRef = () => (lastSid ? 'g:' + lastSid : null);
window.gouacheStyle = (s) => { style = s; };
// Foto van buiten (stand van het 3D-model, of de foto die app.js al heeft), zonder te schilderen
window.gouacheSource = async (blob, n) => { if (n) name = n; setSource(await createImageBitmap(blob)); };
window.gouacheHasPhoto = () => !!src; // gekozen tegel op de generatorpagina

function say(t, bad) { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; }
// Gallery > "Open in Make" voor een illustratie: /vector?mode=<stijl>&item=<sid> opent precies die illustratie met de foto en de vergelijk-schuif
{
  const q = new URLSearchParams(location.search), id = q.get('item');
  if (id && STYLE_NAME[q.get('mode')]) (async () => {
    try {
      const r = await window.libFetch(libUrl('/api/lib')), m = r.ok && (await r.json()).items.find((x) => x.sid === id);
      if (m) await openLib(m); else say('This illustration could not be found in your library.', true);
    } catch (e) { say(e.message, true); }
  })();
}
