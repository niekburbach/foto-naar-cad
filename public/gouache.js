// Pagina "Foto naar illustratie": foto kiezen, stijl kiezen (gouache of retro), schilderen met AI (/api/gouache, Seedream), transparante PNG downloaden.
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
    const blob = await r.blob(), bmp = await createImageBitmap(blob), o = document.createElement('canvas');
    o.width = bmp.width; o.height = bmp.height;
    o.getContext('2d').drawImage(bmp, 0, 0);
    ai = o; aiBlob = blob; made = style; split = 0.5; $('views').querySelector('[data-v=cmp]').disabled = false;
    $('dl').disabled = false; setBg('bg-check'); setView('cmp'); draw();
    say('Klaar! Download de transparante PNG (' + o.width + ' × ' + o.height + ' px).');
  } catch (e) { say(e.message, true); } finally { $('ai').disabled = false; $('busy').hidden = true; }
};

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
function setBg(c) { stage.classList.remove('bg-white', 'bg-check'); if (c) stage.classList.add(c); for (const x of $('bgs').children) x.setAttribute('aria-pressed', String(x.dataset.b === c)); }
$('views').onclick = (e) => { const b = e.target.closest('button'); if (!b || b.disabled) return; setView(b.dataset.v); draw(); };
$('bgs').onclick = (e) => { const b = e.target.closest('button'); if (b) setBg(b.dataset.b); };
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
$('dl').onclick = () => {
  if (!aiBlob) return;
  const a = document.createElement('a'); a.href = URL.createObjectURL(aiBlob); a.download = name + '_' + made + '.png'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  say('PNG gedownload.');
};

$('styles').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; style = b.dataset.s; for (const x of $('styles').children) x.setAttribute('aria-pressed', String(x === b)); };

function say(t, bad) { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; }
