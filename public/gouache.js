// Pagina "Foto naar gouache": foto kiezen, schilderen met AI (/api/gouache) of het snelle filter in de browser, PNG downloaden.
import { DEFAULTS } from './gouache-filter.js';

const $ = (id) => document.getElementById(id);
const PREVIEW = 900;
const SLIDERS = [
  ['colors', 'Kleuren', 3, 16, 1, (v) => v],
  ['simplify', 'Vereenvoudigen', 1, 10, 1, (v) => v],
  ['clean', 'Kleine vlakjes weg', 0, 12, 1, (v) => v],
  ['merge', 'Tinten samenvoegen', 0, 30, 1, (v) => v],
  ['shade', 'Schaduwvlakken', 0, 100, 1, (v) => v + '%'],
  ['mute', 'Kleuren dempen', 0, 100, 1, (v) => v + '%'],
  ['accent', 'Rood en roze behouden', 0, 100, 1, (v) => v + '%'],
  ['warm', 'Warmte', 0, 100, 1, (v) => v + '%'],
  ['texture', 'Penseelstreek', 0, 100, 1, (v) => v + '%'],
  ['grain', 'Papierkorrel', 0, 100, 1, (v) => v + '%'],
  ['edge', 'Kwastrand', 0, 100, 1, (v) => v + '%'],
];
let opts = load();
let src = null; // canvas met de originele foto (volle grootte)
let name = 'gouache', view = 'g', job = 0, timer = 0, last = null;
let mode = null, aiBlob = null; // mode: null (alleen foto), 'ai' of 'filter'
const worker = new Worker('gouache-worker.js', { type: 'module' });
const pending = new Map();
worker.onmessage = (e) => { const p = pending.get(e.data.id); if (p) { pending.delete(e.data.id); e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data); } };
const runFilter = (img, o) => new Promise((resolve, reject) => { const id = ++job; pending.set(id, { resolve, reject }); worker.postMessage({ id, img, opts: o }, [img.data.buffer]); });

// ---------- sliders ----------
function buildSliders() {
  $('sliders').innerHTML = '';
  for (const [key, label, min, max, step, fmt] of SLIDERS) {
    const row = document.createElement('div'); row.className = 'row';
    row.innerHTML = `<label for="s_${key}">${label}<output id="o_${key}"></output></label><input type="range" id="s_${key}" min="${min}" max="${max}" step="${step}" autocomplete="off">`;
    $('sliders').append(row);
    const inp = row.querySelector('input'), out = row.querySelector('output');
    inp.value = opts[key]; out.textContent = fmt(+inp.value);
    inp.oninput = () => { opts[key] = +inp.value; out.textContent = fmt(opts[key]); save(); useFilter(); };
  }
}
function load() { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('gouache-opts') || '{}') }; } catch { return { ...DEFAULTS }; } }
function save() { try { localStorage.setItem('gouache-opts', JSON.stringify(opts)); } catch { /* niet erg */ } }
$('reset').onclick = () => { opts = { ...DEFAULTS }; save(); buildSliders(); useFilter(); };
$('seed').onclick = () => { opts.seed = (opts.seed * 7 + 13) % 9973; save(); useFilter(); };
$('quick').onclick = () => useFilter(0);
// Aan het filter draaien schakelt over op het filter.
function useFilter(ms) { if (!src) return; mode = 'filter'; schedule(ms); }
buildSliders();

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
  try { await setSource(await createImageBitmap(f)); } catch { say('Deze afbeelding kan ik niet openen.', true); }
}
async function setSource(bmp) {
  const MAX = 4000, s = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  src = document.createElement('canvas');
  src.width = Math.round(bmp.width * s); src.height = Math.round(bmp.height * s);
  src.getContext('2d').drawImage(bmp, 0, 0, src.width, src.height);
  $('empty').hidden = true; $('bar').hidden = false; $('cv').hidden = false; $('dl').disabled = true;
  $('ai').disabled = $('quick').disabled = false;
  src.alpha = hasAlpha(scaled(300));
  $('cut').hidden = src.alpha;
  mode = null; aiBlob = null; last = { photo: scaled(PREVIEW), g: null }; $('pal').innerHTML = '';
  setView('photo'); draw();
  say('Kies Schilderen met AI (±20–40 s) of het snelle filter.');
}
// up: kleine foto's mogen groter worden (max. 3×); het filter tekent dan op dat formaat, dus de vlakken blijven scherp
function scaled(max, up) {
  const s = Math.min(up ? 3 : 1, max / Math.max(src.width, src.height));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(src.width * s)); c.height = Math.max(1, Math.round(src.height * s));
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height);
  return { width: d.width, height: d.height, data: d.data };
}
function hasAlpha(img) { let n = 0; for (let i = 3; i < img.data.length; i += 4) if (img.data[i] < 250) n++; return n > img.data.length / 4 * 0.005; }
// Foto op max. 2048 px voor de server; doorzichtige foto als PNG, anders JPG (kleiner).
async function photoForm() {
  const s = Math.min(1, 2048 / Math.max(src.width, src.height)), c = document.createElement('canvas');
  c.width = Math.round(src.width * s); c.height = Math.round(src.height * s);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => (src.alpha ? c.toBlob(r, 'image/png') : c.toBlob(r, 'image/jpeg', 0.93)));
  const fd = new FormData(); fd.append('photo', blob, src.alpha ? 'foto.png' : 'foto.jpg');
  return fd;
}
async function post(path) {
  const r = await fetch(path, { method: 'POST', body: await photoForm() });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Er ging iets mis (' + r.status + ').');
  return r.blob();
}

// ---------- schilderen met AI (server, ±3 cent) ----------
$('ai').onclick = async () => {
  if (!src) return;
  $('ai').disabled = true; say('Schilderen met AI… dit duurt ±20–40 seconden.'); $('busy').hidden = false;
  try {
    const blob = await post('/api/gouache');
    const bmp = await createImageBitmap(blob), c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    aiBlob = blob; mode = 'ai'; last = { ...last, g: g.getImageData(0, 0, c.width, c.height) };
    $('pal').innerHTML = ''; $('dl').disabled = false; setBg('bg-check'); setView('g'); draw();
    say('Klaar! Download de transparante PNG (' + c.width + ' × ' + c.height + ' px).');
  } catch (e) { say(e.message, true); } finally { $('ai').disabled = false; $('busy').hidden = true; }
};

// ---------- achtergrond weghalen voor het filter (server, ±0,4 cent) ----------
$('cut').onclick = async () => {
  if (!src) return;
  $('cut').disabled = true; say('Achtergrond weghalen… (±10 s)'); $('busy').hidden = false;
  try {
    await setSource(await createImageBitmap(await post('/api/cutout')));
    useFilter(0); say('Achtergrond weggehaald.');
  } catch (e) { say(e.message, true); } finally { $('cut').disabled = false; $('busy').hidden = true; }
};

// ---------- voorbeeld ----------
function schedule(ms = 160) { clearTimeout(timer); timer = setTimeout(render, ms); }
async function render() {
  if (!src || mode !== 'filter') return;
  const id = job + 1; $('busy').hidden = false;
  const img = scaled(PREVIEW), photo = { width: img.width, height: img.height, data: img.data.slice() };
  try {
    const r = await runFilter(img, opts);
    if (id < job || mode !== 'filter') return; // er is al een nieuwere berekening, of intussen AI gekozen
    last = { photo, g: r.img };
    $('pal').innerHTML = r.palette.filter((_, i) => i % 2 === 0).map((c) => `<i style="background:rgb(${c})"></i>`).join('');
    $('dl').disabled = false; setView('g'); draw();
  } catch (e) { say('Filter mislukte: ' + e.message, true); } finally { if (id >= job) $('busy').hidden = true; }
}
function draw() {
  if (!last) return;
  const im = view === 'photo' || !last.g ? last.photo : last.g, cv = $('cv');
  cv.width = im.width; cv.height = im.height;
  cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.data), im.width, im.height), 0, 0);
}
function setView(v) { view = v; for (const x of $('views').children) x.setAttribute('aria-pressed', String(x.dataset.v === v)); }
function setBg(c) { stage.classList.remove('bg-white', 'bg-check'); if (c) stage.classList.add(c); for (const x of $('bgs').children) x.setAttribute('aria-pressed', String(x.dataset.b === c)); }
$('views').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; setView(b.dataset.v); draw(); };
$('bgs').onclick = (e) => { const b = e.target.closest('button'); if (b) setBg(b.dataset.b); };

// ---------- download ----------
$('dl').onclick = async () => {
  if (!src) return;
  if (mode === 'ai' && aiBlob) { saveFile(aiBlob, name + '_gouache.png'); return say('PNG gedownload.'); }
  $('dl').disabled = true; say('PNG maken…'); $('busy').hidden = false;
  try {
    const r = await runFilter(scaled(+$('size').value, true), opts);
    const { width: w, height: h, data } = r.img;
    // bijsnijden tot het onderwerp, met een kleine marge
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) throw new Error('Er is niets over om te tekenen.');
    const m = Math.round(Math.max(w, h) * 0.01);
    x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
    const c = document.createElement('canvas'); c.width = x1 - x0 + 1; c.height = y1 - y0 + 1;
    c.getContext('2d').putImageData(new ImageData(data, w, h), -x0, -y0);
    saveFile(await new Promise((res) => c.toBlob(res, 'image/png')), name + '_gouache.png');
    say('PNG gedownload (' + c.width + ' × ' + c.height + ' px).');
  } catch (e) { say(e.message, true); } finally { $('dl').disabled = false; $('busy').hidden = true; }
};

function saveFile(blob, file) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function say(t, bad) { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; }
