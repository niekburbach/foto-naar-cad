// Pagina "Foto naar illustratie": foto kiezen, stijl kiezen (gouache, retro, editorial of aquarel), schilderen met AI (/api/gouache, Seedream), transparante PNG downloaden.
const $ = (id) => document.getElementById(id);
const PREVIEW = 900;
let src = null; // canvas met de originele foto (max. 4000 px)
let name = 'foto', style = 'gouache', made = 'gouache', view = 'g', ai = null, aiBlob = null, split = 0.5; // ai: canvas met het gouache-resultaat

// ---------- foto laden ----------
$('file').onchange = () => { const f = $('file').files[0]; if (f) openFile(f); };
const stage = $('stage');
stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drag'); });
stage.addEventListener('dragleave', () => stage.classList.remove('drag'));
stage.addEventListener('drop', (e) => { e.preventDefault(); stage.classList.remove('drag'); const f = e.dataTransfer.files[0]; if (f) openFile(f); });

async function openFile(f) {
  if (!/^image\//.test(f.type)) return say('Kies een afbeelding (PNG, JPG of WebP).', true);
  name = f.name.replace(/\.[^.]+$/, '') || 'foto';
  $('fileLbl').textContent = f.name;
  try { setSource(await createImageBitmap(f)); } catch { say('Deze afbeelding kan ik niet openen.', true); }
}
function setSource(bmp) {
  const MAX = 4000, s = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  src = document.createElement('canvas');
  src.width = Math.round(bmp.width * s); src.height = Math.round(bmp.height * s);
  src.getContext('2d').drawImage(bmp, 0, 0, src.width, src.height);
  $('empty').hidden = true; $('bar').hidden = false; $('cv').hidden = false; $('dl').disabled = true; $('ai').disabled = false;
  src.alpha = hasAlpha(scaled(PREVIEW));
  ai = aiBlob = null; $('views').querySelector('[data-v=cmp]').disabled = true;
  setView('photo'); draw();
  say('Klik op Schilderen met AI.');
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
  $('ai').disabled = true; say(src.alpha ? 'Schilderen met AI… dit duurt ±20–40 seconden.' : 'Object uitknippen en schilderen met AI… dit duurt ±30–50 seconden.'); $('busy').hidden = false;
  try {
    // Foto op max. 2048 px; doorzichtige foto als PNG, anders JPG (kleiner).
    const s = Math.min(1, 2048 / Math.max(src.width, src.height)), c = document.createElement('canvas');
    c.width = Math.round(src.width * s); c.height = Math.round(src.height * s);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const photo = await new Promise((r) => (src.alpha ? c.toBlob(r, 'image/png') : c.toBlob(r, 'image/jpeg', 0.93)));
    const fd = new FormData(); fd.append('photo', photo, src.alpha ? 'foto.png' : 'foto.jpg'); fd.append('cut', src.alpha ? '0' : '1'); fd.append('style', style);
    const r = await fetch('/api/gouache', { method: 'POST', body: fd });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Er ging iets mis (' + r.status + ').');
    const blob = await r.blob(), o = await showResult(blob, style);
    const size = ' (' + o.width + ' × ' + o.height + ' px).';
    say('Klaar! Download de transparante PNG' + size);
    try { await saveLib(blob); say('Klaar en bewaard bij je illustraties. Download de transparante PNG' + size); } catch (e) { say('Klaar, maar bewaren op de site mislukte: ' + e.message, true); }
  } catch (e) { say(e.message, true); } finally { $('ai').disabled = false; $('busy').hidden = true; }
};
async function showResult(blob, st) {
  const bmp = await createImageBitmap(blob), o = document.createElement('canvas');
  o.width = bmp.width; o.height = bmp.height;
  o.getContext('2d').drawImage(bmp, 0, 0);
  ai = o; aiBlob = blob; made = st; split = 0.5; $('views').querySelector('[data-v=cmp]').disabled = false;
  $('dl').disabled = false; setView('cmp'); draw();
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
  fd.append('meta', JSON.stringify({ date, name, mode: made }));
  fd.append('a', blob, 'a.png');
  fd.append('p', await toBlob(fit(src, 2048), 'image/webp', 0.9), 'p.webp'); // WebP houdt doorzichtigheid
  fd.append('t', await toBlob(fit(ai, 320), 'image/webp', 0.85), 't.webp');
  const r = await fetch(libUrl('/api/lib/item', { id }), { method: 'PUT', body: fd });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'fout ' + r.status);
  renderLib();
}
const STYLE_NAME = { gouache: 'Gouache', retro: 'Retro', editorial: 'Editorial', aquarel: 'Aquarel' };
const styleName = (m) => STYLE_NAME[m] || m;
async function renderLib() {
  try {
    const r = await fetch(libUrl('/api/lib'));
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'fout ' + r.status);
    const items = (await r.json()).items.sort((a, b) => b.date - a.date);
    $('libLine').textContent = items.length ? items.length + ' illustratie' + (items.length === 1 ? '' : 's') + ' bewaard.' : 'Nog niets bewaard. Elke AI-illustratie wordt hier vanzelf bewaard.';
    $('lib').innerHTML = '';
    for (const m of items) {
      const el = document.createElement('div'); el.className = 'card';
      el.innerHTML = '<button type="button" class="open"><img alt=""></button><div class="meta"><b></b><span></span></div><div class="acts"><button type="button" class="link dl">Download</button><button type="button" class="link del">Verwijderen</button></div>';
      const img = el.querySelector('img'); img.loading = 'lazy'; img.alt = m.name; img.src = libUrl('/api/lib/blob', { id: m.sid, kind: 't' });
      el.querySelector('.open').setAttribute('aria-label', m.name + ' openen');
      el.querySelector('b').textContent = m.name;
      el.querySelector('span').textContent = styleName(m.mode) + ' · ' + new Date(m.date).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      el.querySelector('.open').onclick = () => openLib(m);
      el.querySelector('.dl').onclick = async () => { try { saveFile(await libBlob(m, 'a'), m.name + '_' + m.mode + '.png'); } catch (e) { say(e.message, true); } };
      el.querySelector('.del').onclick = async () => {
        if (!confirm('"' + m.name + '" (' + styleName(m.mode) + ') verwijderen? Dit kan niet ongedaan worden.')) return;
        await fetch(libUrl('/api/lib/item', { id: m.sid }), { method: 'DELETE' }).catch(() => {});
        renderLib();
      };
      $('lib').append(el);
    }
  } catch (e) { $('libLine').textContent = 'Bewaarde illustraties niet te laden: ' + e.message; }
}
async function libBlob(m, kind) {
  const r = await fetch(libUrl('/api/lib/blob', { id: m.sid, kind }));
  if (!r.ok) throw new Error('Ophalen mislukt (' + r.status + ').');
  return r.blob();
}
async function openLib(m) {
  $('busy').hidden = false;
  try {
    const [p, a] = await Promise.all([libBlob(m, 'p'), libBlob(m, 'a')]);
    name = m.name; $('fileLbl').textContent = m.name;
    setSource(await createImageBitmap(p));
    await showResult(a, m.mode);
    say('Bewaarde illustratie geopend (' + styleName(m.mode) + ').');
    stage.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) { say(e.message, true); } finally { $('busy').hidden = true; }
}
renderLib().then(addBrommer);

// Eenmalig: de eerste twee tests (brommerrijder in gouache en retro, 2 dec) in de bibliotheek zetten. Staan ze er al
// (bijvoorbeeld via een ander apparaat met dezelfde code), dan niet nog eens.
async function addBrommer() {
  try { if (localStorage.getItem('brommer1')) return; } catch { return; }
  try {
    const have = (await (await fetch(libUrl('/api/lib'))).json()).items.filter((m) => m.name === 'brommerrijder').map((m) => m.mode);
    const todo = [['gouache', '2026-12-02T14:57:30Z'], ['retro', '2026-12-02T15:21:00Z']].filter(([st]) => !have.includes(st));
    if (todo.length) {
      const photo = await createImageBitmap(await (await fetch('voorbeelden/brommer-foto.png')).blob());
      for (const [st, date] of todo) {
        const r = await fetch('voorbeelden/brommer-' + st + '.png');
        if (!r.ok) throw new Error('voorbeeld ontbreekt');
        name = 'brommerrijder'; $('fileLbl').textContent = name;
        setSource(photo); const blob = await r.blob(); await showResult(blob, st);
        await saveLib(blob, Date.parse(date));
      }
      say('De brommerrijder (gouache en retro) staat nu bij je illustraties.');
    }
    localStorage.setItem('brommer1', '1');
  } catch (e) { console.warn('Brommerrijder toevoegen mislukt, volgende keer opnieuw:', e); }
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
    g.save(); g.beginPath(); g.rect(0, 0, x, cv.height); g.clip(); g.drawImage(src, 0, 0, cv.width, cv.height); g.restore();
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
$('dl').onclick = () => { if (aiBlob) { saveFile(aiBlob, name + '_' + made + '.png'); say('PNG gedownload.'); } };
function saveFile(blob, file) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

$('styles').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; style = b.dataset.s; for (const x of $('styles').children) x.setAttribute('aria-pressed', String(x === b)); };

function say(t, bad) { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; }

// Stijl kiezen via de link vanaf Make (gouache.html?style=retro).
{ const q = new URLSearchParams(location.search).get('style'), b = q && document.querySelector(`#styles button[data-s="${q}"]`); if (b) b.click(); }
