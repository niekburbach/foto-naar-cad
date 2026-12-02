// Pagina "Foto naar gouache": foto kiezen, schilderen met AI (/api/gouache, Seedream), transparante PNG downloaden.
const $ = (id) => document.getElementById(id);
const PREVIEW = 900;
let src = null; // canvas met de originele foto (max. 4000 px)
let name = 'gouache', view = 'g', last = null, aiBlob = null;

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
  const photo = scaled(PREVIEW);
  src.alpha = hasAlpha(photo);
  aiBlob = null; last = { photo, g: null };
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
    const fd = new FormData(); fd.append('photo', photo, src.alpha ? 'foto.png' : 'foto.jpg'); fd.append('cut', src.alpha ? '0' : '1');
    const r = await fetch('/api/gouache', { method: 'POST', body: fd });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Er ging iets mis (' + r.status + ').');
    const blob = await r.blob(), bmp = await createImageBitmap(blob), o = document.createElement('canvas');
    o.width = bmp.width; o.height = bmp.height;
    const g = o.getContext('2d'); g.drawImage(bmp, 0, 0);
    aiBlob = blob; last = { ...last, g: g.getImageData(0, 0, o.width, o.height) };
    $('dl').disabled = false; setBg('bg-check'); setView('g'); draw();
    say('Klaar! Download de transparante PNG (' + o.width + ' × ' + o.height + ' px).');
  } catch (e) { say(e.message, true); } finally { $('ai').disabled = false; $('busy').hidden = true; }
};

// ---------- voorbeeld ----------
function draw() {
  if (!last) return;
  const im = view === 'photo' || !last.g ? last.photo : last.g, cv = $('cv');
  cv.width = im.width; cv.height = im.height;
  cv.getContext('2d').putImageData(im, 0, 0);
}
function setView(v) { view = v; for (const x of $('views').children) x.setAttribute('aria-pressed', String(x.dataset.v === v)); }
function setBg(c) { stage.classList.remove('bg-white', 'bg-check'); if (c) stage.classList.add(c); for (const x of $('bgs').children) x.setAttribute('aria-pressed', String(x.dataset.b === c)); }
$('views').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; setView(b.dataset.v); draw(); };
$('bgs').onclick = (e) => { const b = e.target.closest('button'); if (b) setBg(b.dataset.b); };

// ---------- download ----------
$('dl').onclick = () => {
  if (!aiBlob) return;
  const a = document.createElement('a'); a.href = URL.createObjectURL(aiBlob); a.download = name + '_gouache.png'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  say('PNG gedownload.');
};

function say(t, bad) { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; }
