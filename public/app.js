// Foto naar CAD-blok, front-end.
// 1. foto klaarmaken (verhouding + witruimte)  2. /api/convert: AI maakt lijntekening
// 3. trace.js: lijntekening -> vectoren (lagen, vulling)  4. export DXF / SVG / PNG.
import { vectorize, objectMaskR } from './trace.js';
import * as v3d from './view3d.js?v=12';
import { DxfWriter, Units, LWPolylineFlags, HatchBoundaryPaths, HatchPolylineBoundary, HatchPredefinedPatterns, pattern, vertex, point3d } from './vendor/dxf.mjs';

const $ = (id) => document.getElementById(id);
const MAXD = 2400; // de AI-tekening op (bijna) volle resolutie overtrekken: minder korrel
// Laag: [DXF-lijndikte in honderdsten mm (0 = haarlijn, -3 = standaard), dikte in SVG/PNG, ACI-kleur, kleur]
const LAYERS = { OMTREK: [18, 1, 7, '#000'], LIJNEN: [5, 0.35, 8, '#222'], VULLING: [-3, 0, 7], FOTO_BLOK: [-3, 0, 7] };
const st = { file: null, photo: null, ai: null, gray: null, w: 0, h: 0, res: { paths: [], fills: [] }, mode: 'omtrek', resultMode: 'omtrek', view: 'vec', needsCode: false, prepared: null, rect: [0, 0, 1, 1], ratio: '', alpha: null, split: 0.5 };

fetch('/api/config').then((r) => r.json()).then((c) => { st.needsCode = c.needsCode; $('codeRow').hidden = !c.needsCode; }).catch(() => {});

/* ---------- foto kiezen en klaarmaken ---------- */
function pickFile(f) {
  if (!f) return;
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return msg('Choose a PNG or JPG file.', true);
  if (f.size > 20 * 1024 * 1024) return msg('This photo is larger than 20 MB.', true);
  st.file = f;
  $('fileLbl').textContent = f.name;
  $('bname').value = blockName(f.name);
  loadImage(f).then((im) => { st.photo = im; st.ai = null; st.res = { paths: [], fills: [] }; $('empty').hidden = true; $('views').hidden = false; setView('photo'); refresh(); dispatchEvent(new Event('gen:photo')); }); st.glbKey = f.name + '|' + f.size + '|' + f.lastModified; st.from3d = false; st.has3d = false; st.objKey = null; st.glbUrl = ''; $('tools3d').hidden = true; renderRecent();
  $('go').disabled = false;
  msg('');
}
// 3D-weergave (op wit voor de AI): het wit dat vanaf de rand bereikbaar is doorzichtig maken, zodat in Vergelijk
// het model zonder witte achtergrond op de pagina staat. Wit binnen het model blijft.
// PNG met doorzichtige achtergrond, waarbij de doorzichtige pixels als kleur wit hebben (niet zwart). Een AI-dienst die
// de doorzichtigheid weggooit, ziet dan een witte achtergrond in plaats van een zwarte. Eigen kleine PNG-maker,
// omdat een canvas doorzichtige pixels altijd zwart opslaat.
async function whiteKeyPng(blob) {
  const im = await createImageBitmap(blob), w = im.width, h = im.height, c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
  const d = x.getImageData(0, 0, w, h).data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 0) d[i] = d[i + 1] = d[i + 2] = 255;
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; raw.set(d.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1); }
  const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const T = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = ~0; for (const v of b) c = T[(c ^ v) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const chunk = (type, data) => { const o = new Uint8Array(12 + data.length), v = new DataView(o.buffer); v.setUint32(0, data.length); o.set(new TextEncoder().encode(type), 4); o.set(data, 8); v.setUint32(8 + data.length, crc(o.subarray(4, 8 + data.length))); return o; };
  const hd = new Uint8Array(13), hv = new DataView(hd.buffer); hv.setUint32(0, w); hv.setUint32(4, h); hd.set([8, 6, 0, 0, 0], 8);
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hd), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))], { type: 'image/png' });
}
async function clearWhite(im) {
  const w = im.width, h = im.height, c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
  const id = x.getImageData(0, 0, w, h), d = id.data, n = w * h, seen = new Uint8Array(n), stack = [];
  const white = (i) => d[i * 4] > 244 && d[i * 4 + 1] > 244 && d[i * 4 + 2] > 244;
  for (let k = 0; k < w; k++) stack.push(k, n - w + k); for (let k = 0; k < h; k++) stack.push(k * w, k * w + w - 1);
  while (stack.length) {
    const i = stack.pop(); if (seen[i] || !white(i)) continue; seen[i] = 1; d[i * 4 + 3] = 0;
    const px = i % w; if (px > 0) stack.push(i - 1); if (px < w - 1) stack.push(i + 1); if (i >= w) stack.push(i - w); if (i < n - w) stack.push(i + w);
  }
  // zachte rand: lichte randpixels naast het weggehaalde wit half doorzichtig
  for (let i = 0; i < n; i++) if (!seen[i]) { const px = i % w; if ((px > 0 && seen[i - 1]) || (px < w - 1 && seen[i + 1]) || (i >= w && seen[i - w]) || (i < n - w && seen[i + w])) { const l = Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); if (l > 200) d[i * 4 + 3] = Math.round(255 * (255 - l) / 55); } }
  x.putImageData(id, 0, 0);
  return loadImage(await new Promise((ok) => c.toBlob(ok, 'image/png')));
}
const loadImage = (blob) => new Promise((ok, bad) => { const u = URL.createObjectURL(blob), im = new Image(); im.onload = () => ok(im); im.onerror = () => bad(new Error('The image could not be opened.')); im.src = u; });
function blockName(n) { const s = String(n || 'FOTO').replace(/\.[a-z0-9]+$/i, '').toUpperCase().replace(/[^A-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 31); return s || 'FOTO'; }

// Het AI-model tekent in vaste verhoudingen. Daarom zetten we de foto zelf in de
// dichtstbijzijnde verhouding, met witruimte eromheen in plaats van uitrekken.
function hasAlpha(im) { // heeft de foto doorzichtige stukken? (verkleind gecontroleerd)
  const k = Math.min(1, 256 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true; return false;
}
function prepare(im) {
  const RS = { '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4, '3:2': 3 / 2, '2:3': 2 / 3, '16:9': 16 / 9, '9:16': 9 / 16 }, R = Object.values(RS), r = im.width / im.height;
  const t = R.reduce((a, b) => (Math.abs(Math.log(b / r)) < Math.abs(Math.log(a / r)) ? b : a));
  const pad = 1.06; // een beetje marge zodat het onderwerp los van de rand staat
  let W = im.width * pad, H = im.height * pad;
  if (W / H < t) W = H * t; else H = W / t;
  const s = Math.min(1, 8000 / Math.max(W, H)), c = document.createElement('canvas'); // volle resolutie naar de AI; alleen absurd grote foto's (> 8000 px) verkleinen
  c.width = Math.round(W * s); c.height = Math.round(H * s);
  const alpha = hasAlpha(im), x = c.getContext('2d'); // foto met doorzichtige achtergrond: zo laten (rand ook doorzichtig)
  if (!alpha) { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); }
  x.drawImage(im, (c.width - im.width * s) / 2, (c.height - im.height * s) / 2, im.width * s, im.height * s);
  st.prepared = c; // dezelfde uitsnede als de AI-tekening: voor de schuifvergelijking
  st.ratio = Object.keys(RS).find((k) => RS[k] === t); // het AI-model tekent in deze verhouding
  st.rect = [(c.width - im.width * s) / 2 / c.width, (c.height - im.height * s) / 2 / c.height, im.width * s / c.width, im.height * s / c.height]; // waar de echte foto zit (zonder witruimte)
  if (alpha) return new Promise((ok) => c.toBlob(ok, 'image/png')).then(whiteKeyPng);
  const enc = (q) => new Promise((ok) => c.toBlob(ok, 'image/jpeg', q));
  return enc(0.95).then((b) => (b.size > 19.5 * 1024 * 1024 ? enc(0.85) : b)); // blijft onder de 20 MB-grens van de server
}

/* ---------- AI-omzetting ---------- */
async function convert() {
  if (!st.file) return;
  if (st.needsCode && !$('code').value) return msg('Enter the access code.', true);
  const tk = await import('/tokens.js?v=2').catch(() => null); // tokens: eerst een account (pop-up), de server schrijft af
  if (tk && !(await tk.gate())) return;
  $('go').disabled = true; $('busy').hidden = false; msg('');
  try {
    // In de 3D-weergave: de huidige stand van het model als afbeelding met doorzichtige achtergrond (ook de gaten
    // tussen armen en benen) gebruiken in plaats van de foto.
    const from3d = st.view === '3d' && st.has3d, fd = new FormData();
    let photoBlob;
    if (from3d) {
      photoBlob = await whiteKeyPng(await v3d.snapshot(1536, false)); const im = await loadImage(photoBlob);
      st.prepared = im; st.rect = [0, 0, 1, 1]; fd.append('route', '3d'); if (v3d.isIso()) fd.append('iso', '1'); else fd.append('fov', v3d.fovNow().toFixed(1));
      fd.append('photo', photoBlob, '3d.png'); fd.append('mode', st.mode); fd.append('ratio', ratioOf(im.width / im.height));
    } else {
      photoBlob = await prepare(st.photo); fd.append('photo', photoBlob, photoBlob.type === 'image/png' ? 'foto.png' : 'foto.jpg'); fd.append('mode', st.mode); fd.append('ratio', st.ratio);
    }
    const head = { 'x-access-code': $('code').value || '' };
    const r = await fetch('/api/convert', { method: 'POST', body: fd, headers: tk ? await tk.authHeaders(head) : head });
    if (!r.ok) { const j = await r.json().catch(() => ({})); if (tk?.handled(j)) return; throw new Error(j.error || 'Converting failed (' + r.status + ').'); }
    tk?.spent();
    st.resultMode = st.mode;
    const xe = decodeURIComponent(r.headers.get('X-Errors') || ''), viaMuse = r.headers.get('X-Model') === 'muse'; if (xe) console.warn('AI-dienst:', xe);
    const aiBlob = await fillCutout(await r.blob(), st.mode); st.ai = await loadImage(aiBlob);
    st.from3d = from3d; st.iso = from3d && v3d.isIso(); if (from3d) st.prepared = await alignTo(st.prepared, st.ai);
    analyse(); vectorizeNow(); st.split = 0.5; setView('cmp'); $('tools3d').hidden = false; dispatchEvent(new Event('gen:result'));
    if (st.res.paths.length) { msg('Done' + (from3d ? ' (from the 3D model)' : '') + '. Check the lines and download the block.' + (viaMuse && st.mode.startsWith('omtrek') ? ' Note: Seedream failed (' + xe + '), so the backup model was used; it cannot make the background transparent. Please try again.' : '')); saveRecent(photoBlob, aiBlob); }
    else msg(st.resultMode.startsWith('omtrek') ? 'No subject was found in the AI drawing. Try another photo.' : 'The AI drawing produced no lines. Raise "Detail".', true);
  } catch (e) { msg(e.message, true); }
  finally { $('go').disabled = false; $('busy').hidden = true; $('busyTxt').textContent = 'Drawing… (±30 s)'; }
}
// 3D-weergave en AI-tekening op elkaar leggen: de AI tekent het onderwerp niet altijd even groot en op dezelfde plek
// als in de 3D-weergave (Niek, 7 dec: model leek te klein). Daarom de weergave zo schalen en schuiven dat de omtrek
// (doorzichtige rand) precies over die van de tekening valt. Alleen als beide een doorzichtige achtergrond hebben.
function alphaBox(im) {
  const k = Math.min(1, 512 / Math.max(im.width, im.height)), w = Math.max(1, Math.round(im.width * k)), h = Math.max(1, Math.round(im.height * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1, clear = 0;
  for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) { if (d[(y * w + i) * 4 + 3] > 32) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (y < y0) y0 = y; if (y > y1) y1 = y; } else clear++; }
  if (x1 < 0 || clear < w * h * 0.02) return null; // geen (echte) doorzichtige achtergrond
  return [x0 / k, y0 / k, (x1 + 1) / k, (y1 + 1) / k];
}
async function alignTo(src, ai) {
  try {
    const a = alphaBox(ai), b = alphaBox(src); if (!a || !b) return src;
    const s = Math.sqrt(((a[2] - a[0]) * (a[3] - a[1])) / ((b[2] - b[0]) * (b[3] - b[1]))); // gelijke oppervlakte van het kader
    const c = document.createElement('canvas'); c.width = ai.width; c.height = ai.height;
    const dx = (a[0] + a[2]) / 2 - s * (b[0] + b[2]) / 2, dy = (a[1] + a[3]) / 2 - s * (b[1] + b[3]) / 2; // middelpunten gelijk
    c.getContext('2d').drawImage(src, dx, dy, src.width * s, src.height * s);
    return await loadImage(await new Promise((ok) => c.toBlob(ok, 'image/png')));
  } catch { return src; }
}

// De AI-tekening wordt precies zo gebruikt als hij binnenkomt: doorzichtig blijft doorzichtig (ook gaten tussen arm en
// lijf). Vroeger vulde de site ingesloten doorzichtige vlakken wit; dat vulde echte gaten op. Nu uit.
async function fillCutout(blob) { return blob; }
async function fillCutoutOld(blob, mode) {
  if (!mode.startsWith('omtrek')) return blob;
  const im = await loadImage(blob), w = im.width, h = im.height, c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
  const id = x.getImageData(0, 0, w, h), d = id.data, n = w * h, op = new Uint8Array(n);
  let clear = 0; for (let i = 0; i < n; i++) { op[i] = d[i * 4 + 3] > 64 ? 1 : 0; clear += 1 - op[i]; }
  if (clear < n * 0.01) return blob; // geen doorzichtige achtergrond: niets te doen
  const inside = objectMaskR(op, w, h, Math.max(2, Math.round(Math.max(w, h) * 0.002)));
  // Doorkijkgaten (tussen arm en lijf, tussen benen en scooter, tussen spaken) blijven doorzichtig: een doorzichtig vlak
  // dat helemaal door het onderwerp is ingesloten, wordt alleen wit als het een piepklein stipje is (AI-ruis).
  // Wat via een klein kiertje met de buitenkant verbonden is, wordt zoals eerder wit (een lek in de omtrek).
  const comp = new Int32Array(n).fill(-1), sizes = [], stack = []; let solidN = 0;
  for (let i = 0; i < n; i++) solidN += op[i];
  for (let s0 = 0; s0 < n; s0++) {
    if (op[s0] || comp[s0] >= 0) continue;
    const id = sizes.length; let size = 0, edge = false; comp[s0] = id; stack.push(s0);
    while (stack.length) {
      const i = stack.pop(), px = i % w; size++;
      if (px === 0 || px === w - 1 || i < w || i >= n - w) edge = true;
      for (const j of [px > 0 ? i - 1 : -1, px < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]) if (j >= 0 && !op[j] && comp[j] < 0) { comp[j] = id; stack.push(j); }
    }
    sizes.push(edge ? -1 : size);
  }
  const speck = Math.max(30, solidN * 0.003);
  for (let i = 0; i < n; i++) if (inside[i] && !op[i] && sizes[comp[i]] > speck) inside[i] = 0;
  for (let i = 0; i < n; i++) if (inside[i] && d[i * 4 + 3] < 255) { const a = d[i * 4 + 3] / 255; for (let k = 0; k < 3; k++) d[i * 4 + k] = d[i * 4 + k] * a + 255 * (1 - a); d[i * 4 + 3] = 255; }
  x.putImageData(id, 0, 0);
  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}
const RATIOS = { '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4, '3:2': 3 / 2, '2:3': 2 / 3, '16:9': 16 / 9, '9:16': 9 / 16 };
const ratioOf = (r) => Object.keys(RATIOS).reduce((a, b) => (Math.abs(Math.log(RATIOS[b] / r)) < Math.abs(Math.log(RATIOS[a] / r)) ? b : a));
function analyse() {
  const src = st.ai, s = Math.min(1, MAXD / Math.max(src.width, src.height)), w = Math.round(src.width * s), h = Math.round(src.height * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h), a = new Uint8Array(w * h); let clear = 0;
  // Op wit leggen voor de lijnen; de dekking (alfa) apart bewaren als de AI een doorzichtige achtergrond gaf.
  for (let i = 0, j = 0; i < g.length; i++, j += 4) { const al = d[j + 3] / 255; g[i] = al * (.299 * d[j] + .587 * d[j + 1] + .114 * d[j + 2]) + (1 - al) * 255; a[i] = d[j + 3] > 128 ? 1 : 0; clear += 1 - a[i]; }
  // Alleen een bruikbare alfa als het onderwerp echt wit gevuld is. Is bijna alles wat dekkend is lijn (geen witte vulling),
  // dan klopt de alfa niet als vorm: dan de vorm uit de lijnen halen.
  let solid = 0, light = 0; for (let i = 0; i < g.length; i++) if (a[i]) { solid++; if (g[i] > 200) light++; }
  const alphaOk = clear > g.length * 0.01 && light > solid * 0.35;
  Object.assign(st, { w, h, gray: g, alpha: alphaOk ? a : null });
}
function vectorizeNow() {
  if (!st.gray) return;
  // slider 'Detail' in procenten: 100% houdt alles, lager laat steeds langere korte stukjes weg, 0% laat alle binnenlijnen weg
  const p = +$('minlen').value / 100;
  st.res = vectorize(st.gray, st.w, st.h, { alpha: st.alpha, mode: st.resultMode, minlen: 60 * (1 - p) ** 2, smooth: 2 });
  if (!p) st.res.paths = st.res.paths.filter((q) => q.layer !== 'LIJNEN');
  refresh();
}

/* ---------- maat en basispunt ---------- */
function bounds() {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { pts } of [...st.res.paths, ...st.res.fills]) for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return x0 === Infinity ? [0, 0, st.w, st.h] : [x0, y0, x1, y1];
}
function basePx() { const [x0, y0, x1, y1] = bounds(), b = $('base').value; return b === 'bl' ? [x0, y1] : b === 'bc' ? [(x0 + x1) / 2, y1] : [(x0 + x1) / 2, (y0 + y1) / 2]; }
function scale() { const [x0, , x1] = bounds(), v = parseFloat(String($('bw').value).replace(',', '.')); return (v > 0 ? v : 1000) / Math.max(1, x1 - x0); }

/* ---------- tekenen ---------- */
const cv = $('cv');
function draw() {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1; if (!r.width) return;
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
  const x = cv.getContext('2d'), W = r.width, H = r.height;
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; // scherp verkleinen (standaard is 'low': korrelig en vaag)
  const cmp = st.view === 'cmp', vec = cmp || st.view === 'vec';
  $('v3d').hidden = st.view !== '3d'; if (st.view === '3d') { x.clearRect(0, 0, W, H); $('vimg').hidden = true; $('cmp').hidden = true; $('vsvg').toggleAttribute('hidden', true); return; }
  const img = st.view === 'photo' ? st.photo : st.view === 'ai' ? st.ai : null;
  const iw = vec ? st.w : img?.width, ih = vec ? st.h : img?.height; $('cmp').hidden = !cmp || !iw; $('vsvg').toggleAttribute('hidden', !vec || !iw); $('vimg').hidden = true; if (!iw) return;
  const pad = Math.min(36, W * .05), s = Math.min((W - 2 * pad) / iw, (H - 2 * pad) / ih), ox = (W - iw * s) / 2, oy = (H - ih * s) / 2;
  // Foto en AI-tekening als gewone afbeelding in de pagina (niet via het canvas): de browser verkleint die zelf, scherp
  // op elk scherm en bij elke zoom. Het canvas gaf een extra, vage verkleinstap.
  if (img) { showImg(img.src, ox, oy, iw * s, ih * s, ''); return; }
  drawSvg(ox, oy, iw * s, ih * s, s, cmp);
  if (cmp) { // links van de schuif de foto, rechts de vectortekening
    const sx = Math.round((ox + iw * s * st.split) * dpr) / dpr; // op een hele schermpixel: geen naad
    const P = st.prepared, k = Math.min(iw * s / P.width, ih * s / P.height), px0 = ox + (iw * s - P.width * k) / 2, py0 = oy + (ih * s - P.height * k) / 2, [rx, ry, rw, rh] = st.rect;
    if (P instanceof HTMLImageElement) { // hele (opgevulde) foto, alleen het stuk 'rect' en links van de schuif tonen
      const bw = P.width * k, bh = P.height * k, cr = Math.max(bw * (1 - rx - rw), px0 + bw - sx);
      showImg(P.src, px0, py0, bw, bh, `inset(${bh * ry}px ${Math.max(0, cr)}px ${bh * (1 - ry - rh)}px ${bw * rx}px)`);
    } else { // P is de opgevulde kopie; de originele foto past precies in 'rect'
      const L = px0 + rx * P.width * k, bw = rw * P.width * k, bh = rh * P.height * k;
      showImg(st.photo.src, L, py0 + ry * P.height * k, bw, bh, `inset(0 ${Math.max(0, L + bw - sx)}px 0 0)`);
    }
    Object.assign($('cmp').style, { left: ox + 'px', top: oy + 'px', width: iw * s + 'px', height: ih * s + 'px' });
    $('cmp').style.setProperty('--x', st.split * 100 + '%'); $('orig').hidden = !st.from3d; // links staat dan de weergave van het 3D-model
    $('handle').setAttribute('aria-valuenow', Math.round(st.split * 100));
    return;
  }
}
function showImg(src, left, top, width, height, clip) {
  const el = $('vimg'); if (el.getAttribute('src') !== src) el.src = src;
  Object.assign(el.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px', clipPath: clip });
  el.hidden = false;
}
// De vectortekening als echte SVG in de pagina: blijft scherp bij elke zoom (browserzoom, knijpen).
let svgFor = null;
function drawSvg(left, top, width, height, s, cmp) {
  const svg = $('vsvg');
  Object.assign(svg.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px', clipPath: cmp ? 'inset(0 0 0 ' + st.split * 100 + '%)' : '' });
  if (svgFor !== st.res) { // paden alleen opnieuw opbouwen als de tekening veranderd is (niet bij elke schuifbeweging)
    svgFor = st.res; svg.setAttribute('viewBox', '0 0 ' + st.w + ' ' + st.h);
    svg.innerHTML = linesSvg(hair()) + '<path id="mk" fill="none" stroke="#e0352b" stroke-width="1.2" vector-effect="non-scaling-stroke"/>';
  }
  const [bx, by] = basePx(), m = 6 / s, c = 3 / s; // basispunt: kruisje van 12 px op het scherm
  svg.querySelector('#mk').setAttribute('d', cmp ? '' : 'M' + (bx - m) + ' ' + by + 'H' + (bx + m) + 'M' + bx + ' ' + (by - m) + 'V' + (by + m) + 'M' + (bx + c) + ' ' + by + 'a' + c + ' ' + c + ' 0 1 0 ' + (-2 * c) + ' 0a' + c + ' ' + c + ' 0 1 0 ' + 2 * c + ' 0');
}
// Browserzoom verandert de pixeldichtheid: foto/AI-weergave dan opnieuw scherp tekenen.
(function watchDpr() { matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)').addEventListener('change', () => { svgFor = null; draw(); watchDpr(); }, { once: true }); })();
// Haarlijn binnenin: 0,35 px, zodat hij duidelijk dunner oogt dan de buitenrand van 1 px.
const hair = () => [LAYERS.LIJNEN[1], LAYERS.LIJNEN[3]];
// Witte vulling, daarop haarlijnen binnenin en de buitenrand (1 px). Breedtes blijven gelijk bij zoomen.
const linesSvg = ([hw, hc]) => (st.res.fills.length ? '<path d="' + st.res.fills.map((f) => curve(f.pts, true)).join('') + '" fill="#fff" fill-rule="evenodd"/>' : '')
  + ['LIJNEN', 'OMTREK'].map((L) => { const d = st.res.paths.filter((p) => p.layer === L).map((p) => curve(p.pts, p.closed)).join(''); return d ? '<path d="' + d + '" fill="none" stroke="' + (L === 'OMTREK' ? '#000' : hc) + '" stroke-width="' + (L === 'OMTREK' ? 1 : hw) + '" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>' : ''; }).join('');
// Voor PNG en voorbeeldje: omtrek en haarlijn in pixels van het bestand (u = 1 bestandspixel in tekeningeenheden).
function paintLines(x, u, omtrekPx, hairPx, hairColor) {
  x.fillStyle = '#fff'; x.fill(toPath2D(st.res.fills, true), 'evenodd'); x.lineCap = x.lineJoin = 'round';
  for (const [L, wpx, col] of [['LIJNEN', hairPx, hairColor], ['OMTREK', omtrekPx, '#000']]) { const ps = st.res.paths.filter((p) => p.layer === L); if (ps.length) { x.lineWidth = wpx * u; x.strokeStyle = col; x.stroke(toPath2D(ps)); } }
}
const ro = new ResizeObserver(draw); ro.observe(cv);
function toPath2D(list, close) { return new Path2D(list.map((p) => curve(p.pts, close || p.closed)).join('')); }

const fmt = (n) => n.toLocaleString('en-GB', { maximumFractionDigits: 1 });
function refresh() {
  $('minlenOut').textContent = $('minlen').value + '%';
  const has = st.res.paths.length > 0;['dDxf', 'dDxfL', 'dSvg', 'dPng'].forEach((id) => { $(id).disabled = !has; });
  if (has) {
    const [x0, y0, x1, y1] = bounds(), sc = scale(), cnt = {};
    for (const p of st.res.paths) cnt[p.layer] = (cnt[p.layer] || 0) + 1;
    $('stats').textContent = Object.entries(cnt).map(([l, n]) => fmt(n) + ' ' + ({ LIJNEN: 'lines', OMTREK: 'outlines' }[l] || l.toLowerCase())).join(' · ') + (st.res.fills.length ? ' · ' + st.res.fills.length + ' fill' : '') + (st.res.edge ? ' · edge: ' + ({ transparant: 'transparency', lijnen: 'lines' }[st.res.edge] || st.res.edge) : '') + ' · ' + fmt((x1 - x0) * sc) + ' × ' + fmt((y1 - y0) * sc) + ' ' + $('unit').value;
  } else $('stats').textContent = st.ai ? 'No lines left. Raise "Detail".' : 'No lines yet.';
  draw();
}
function setView(v) { st.view = v; document.body.classList.toggle('view3d', v === '3d'); document.querySelectorAll('#views button').forEach((b) => { b.setAttribute('aria-pressed', b.dataset.v === v); if (b.dataset.v !== 'photo') b.disabled = !st.ai; }); $('go').textContent = v === '3d' ? 'Convert this angle' : 'Make vector'; $('persp').hidden = $('brhino').hidden = v !== '3d'; $('stage').classList.toggle('cmpv', v === 'cmp'); draw(); }
function msg(t, bad) { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; }

/* ---------- export ---------- */
function blockCoords() { const sc = scale(), [bx, by] = basePx(); return ([x, y]) => [(x - bx) * sc, (by - y) * sc]; }
const open = (pts, closed) => (closed && pts.length > 2 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1] ? pts.slice(0, -1) : pts);

function makeDxf(kind) {
  const name = blockName($('bname').value), T = blockCoords(), dxf = new DxfWriter();
  const poly = (pts) => open(pts, true).map((p) => vertex(...T(p)));
  const fillHatch = (b, list, layerName, trueColor) => { if (!list.length) return; const bp = new HatchBoundaryPaths(); for (const f of list) bp.addPolylineBoundary(new HatchPolylineBoundary(poly(f.pts))); b.addHatch(bp, pattern({ name: HatchPredefinedPatterns.SOLID }), { layerName, trueColor }); };
  dxf.setUnits({ mm: Units.Millimeters, cm: Units.Centimeters, m: Units.Meters }[$('unit').value]);
  const res = st.res, [x0, , x1] = bounds();
  // "gevuld": buitenrand als gevulde band (polylijn met vaste breedte, 0,2% van de blokbreedte), zodat hij ook zonder lijndikte-weergave dik is.
  const band = kind === 'gevuld' ? (x1 - x0) * scale() * 0.002 : 0;
  const used = new Set(['FOTO_BLOK', ...res.paths.map((p) => p.layer), ...(res.fills.length ? ['VULLING'] : [])]);
  for (const L of used) dxf.addLayer(L, LAYERS[L][2], 'Continuous');
  const b = dxf.addBlock(name);
  // Eerst de vullingen (liggen achter de lijnen), daarna de lijnen.
  // Eén vulling met alle randen: gaten (bijv. tussen spijlen) worden zo eilanden en blijven open.
  fillHatch(b, res.fills, 'VULLING', '16777215');
  for (const p of res.paths) {
    b.addLWPolyline(open(p.pts, p.closed).map((q) => ({ point: { x: T(q)[0], y: T(q)[1] } })), { flags: p.closed ? LWPolylineFlags.Closed : LWPolylineFlags.None, layerName: p.layer, ...(band && p.layer === 'OMTREK' && { constantWidth: band }) });
  }
  dxf.addInsert(name, point3d(0, 0, 0), { layerName: 'FOTO_BLOK' });
  return lineweights(dxf.stringify(), used);
}
// Lijndiktes per laag (groep 370, in honderdsten mm); de bibliotheek zet ze op 'standaard'.
function lineweights(s, used) {
  for (const L of used) {
    const lw = LAYERS[L][0];
    s = s.replace(new RegExp('(AcDbLayerTableRecord\\r?\\n2\\r?\\n' + L + '\\r?\\n(?:.*\\r?\\n){6}370\\r?\\n)[-0-9]+'), '$1' + lw);
  }
  return s;
}
// Pad als SVG-padtekst. De punten zijn al gladgemaakt (met scherpe hoeken waar nodig),
// dus rechte stukjes ertussen zijn genoeg en schieten nergens door.
// Vloeiende kromme door de (al gladgemaakte) punten: Catmull-Rom als kubische Béziers.
function curve(p, closed) {
  const q = open(p, closed), n = q.length, f = (v) => +v.toFixed(2);
  if (n < 3) return 'M' + q.map(([x, y]) => f(x) + ' ' + f(y)).join('L') + (closed ? 'Z' : '');
  const at = (i) => (closed ? q[(i + n) % n] : q[Math.max(0, Math.min(n - 1, i))]);
  let d = 'M' + f(q[0][0]) + ' ' + f(q[0][1]);
  for (let i = 0, last = closed ? n : n - 1; i < last; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    d += 'C' + f(p1[0] + (p2[0] - p0[0]) / 6) + ' ' + f(p1[1] + (p2[1] - p0[1]) / 6) + ' ' + f(p2[0] - (p3[0] - p1[0]) / 6) + ' ' + f(p2[1] - (p3[1] - p1[1]) / 6) + ' ' + f(p2[0]) + ' ' + f(p2[1]);
  }
  return d + (closed ? 'Z' : '');
}
function makeSvg() {
  const [x0, y0, x1, y1] = bounds(), u = $('unit').value, sc = scale(), m = 6, vw = x1 - x0 + 2 * m, vh = y1 - y0 + 2 * m, n3 = (v) => +v.toFixed(3);
  let g = '';
  if (st.res.fills.length) g += '<g id="VULLING"><path d="' + st.res.fills.map((f) => curve(f.pts, true)).join('') + '" fill="#fff" fill-rule="evenodd"/></g>';
  for (const L of ['LIJNEN', 'OMTREK']) {
    const d = st.res.paths.filter((p) => p.layer === L).map((p) => curve(p.pts, p.closed)).join('');
    if (d) g += '<g id="' + L + '"><path d="' + d + '" fill="none" stroke="' + LAYERS[L][3] + '" stroke-width="' + LAYERS[L][1] + '" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/></g>';
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="' + n3(vw * sc) + u + '" height="' + n3(vh * sc) + u + '" viewBox="' + n3(x0 - m) + ' ' + n3(y0 - m) + ' ' + n3(vw) + ' ' + n3(vh) + '">' + g + '</svg>\n';
}
function makePng() {
  const [x0, y0, x1, y1] = bounds(), k = 2, m = 8, c = document.createElement('canvas');
  c.width = Math.ceil((x1 - x0 + 2 * m) * k); c.height = Math.ceil((y1 - y0 + 2 * m) * k);
  const x = c.getContext('2d'); x.translate((m - x0) * k, (m - y0) * k); x.scale(k, k);
  paintLines(x, 1 / k, 2, 0.7, '#222'); // bestand op 2x: buitenrand 2 px, haarlijn 0,7 px
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
// Het 3D-model voor Rhino downloaden (.3dm of .obj in een zip); breedte en eenheid uit het Blok-veld.
async function rhinoExport(kind) {
  const m = v3d.getModel(); if (!m) return;
  const name = (st.file?.name || 'model').replace(/\.[a-z0-9]+$/i, '').replace(/[^\w\- ]+/g, '_').trim() || 'model';
  const opt = { name, width: Math.max(+$('bw').value || 1000, 0.001), unit: $('unit').value };
  $('brhino').disabled = true; msg('Making the Rhino file…');
  try {
    const rh = await import('./rhino.js');
    if (kind === '3dm') save(name + '.3dm', await rh.to3dm(m, opt)); else save(name + '-obj.zip', await rh.toObjZip(m, opt));
    msg('Downloaded: ' + name + (kind === '3dm' ? '.3dm' : '-obj.zip') + ' (' + opt.width + ' ' + opt.unit + ' wide, Z up).');
  } catch (e) { msg('Making the Rhino file failed: ' + e.message, true); } finally { $('brhino').disabled = false; }
}
$('brhino').onchange = (e) => { const k = e.target.value; e.target.value = ''; if (k) rhinoExport(k); };
// Export-stap van de generator: 3D-model downloaden als Rhino (.3dm), OBJ met textuur (.zip) of het originele GLB.
// Is er van deze foto al een 3D-model (deze sessie, in deze browser of als link)? Dan toont de balk '3D' i.p.v. 'Different angle'.
window.has3d = async () => !!(st.has3d || glbMem.get(st.glbKey) || st.glbUrl || (st.glbKey && ((await getGlb(st.glbKey)) || (await window.cloud('has3d', st.glbKey)))));
// Hooks voor de generator: stand van het 3D-model als foto (voor de schilderstijlen), 3D-weergave verlaten, de huidige foto.
window.snap3d = async () => whiteKeyPng(await v3d.snapshot(1536, false));
window.leave3d = () => setView(st.ai ? 'cmp' : 'photo');
window.appFile = () => st.file;
window.appGlbKey = () => st.glbKey || ''; // illustraties van dezelfde foto horen bij hetzelfde object
window.show3d = () => (st.has3d ? setView('3d') : make3d(null, true));
// Export-stap: verwijzing naar de huidige tekening in de bibliotheek (voor mapjes), eerst uploaden als dat nog niet gebeurd is.
window.currentRef = async () => {
  if (!st.activeId) return null;
  let it = await store('readonly', (s) => s.get(st.activeId)).catch(() => null);
  if (it && !it.sid) { await syncLibrary().catch(() => {}); it = await store('readonly', (s) => s.get(st.activeId)).catch(() => null); }
  return it?.sid ? 'd:' + it.sid : null;
};
window.download3d = (kind) => {
  if (kind !== 'glb') return rhinoExport(kind);
  const g = glbMem.get(st.glbKey); if (!g) return msg('There is no 3D model to download yet.', true);
  save((st.file?.name || 'model').replace(/\.[a-z0-9]+$/i, '').replace(/[^\w\- ]+/g, '_').trim() + '.glb', g);
};
function save(name, blob) { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }
$('dDxf').onclick = () => save(blockName($('bname').value) + '.dxf', new Blob([makeDxf('gevuld')], { type: 'application/dxf' }));
$('dDxfL').onclick = () => save(blockName($('bname').value) + '-lijnen.dxf', new Blob([makeDxf('lijnen')], { type: 'application/dxf' }));
$('dSvg').onclick = () => save(blockName($('bname').value) + '.svg', new Blob([makeSvg()], { type: 'image/svg+xml' }));
$('dPng').onclick = async () => save(blockName($('bname').value) + '.png', await makePng());

/* ---------- bediening ---------- */
let t = 0;
['minlen'].forEach((id) => $(id).addEventListener('input', () => { refresh(); clearTimeout(t); t = setTimeout(vectorizeNow, 80); }));
['bw', 'unit', 'base'].forEach((id) => $(id).addEventListener('input', refresh));
// Vector maakt altijd de uitgeknipte versie (keuze Niek); het detail kies je daarna met de slider.
function pickMode() { st.mode = 'omtrek'; }
document.querySelectorAll('#views button').forEach((b) => (b.onclick = () => (b.dataset.v === '3d' && !st.has3d ? make3d(null, true) : setView(b.dataset.v))));

/* ---------- schuifvergelijking: slepen, klikken, pijltjestoetsen ---------- */
let raf = 0;
const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
const setSplit = (f) => { st.split = Math.min(1, Math.max(0, f)); redraw(); };
// Overgang 2→3: de tekening schuift van rechts over de foto en stopt in het midden (daar staat de vergelijk-schuif).
window.sweepCmp = (ms = 900) => { if (st.view !== 'cmp') return; const t0 = performance.now(); const f = (t) => { const k = Math.min(1, (t - t0) / ms); setSplit(1 - 0.5 * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(f); }; setSplit(1); requestAnimationFrame(f); };

const splitAt = (e) => { const r = $('cmp').getBoundingClientRect(); setSplit((e.clientX - r.left) / r.width); };
$('stage').addEventListener('pointerdown', (e) => {
  if (st.view !== 'cmp' || e.button > 0 || e.target.closest('.views')) return;
  e.preventDefault(); $('stage').setPointerCapture(e.pointerId); $('stage').classList.add('dragging'); splitAt(e); $('handle').focus({ preventScroll: true });
});
$('stage').addEventListener('pointermove', (e) => { if ($('stage').classList.contains('dragging')) splitAt(e); });
['pointerup', 'pointercancel'].forEach((t) => $('stage').addEventListener(t, () => $('stage').classList.remove('dragging')));
$('handle').addEventListener('keydown', (e) => {
  const d = { ArrowLeft: -0.05, ArrowDown: -0.05, ArrowRight: 0.05, ArrowUp: 0.05 }[e.key];
  if (d) setSplit(st.split + d); else if (e.key === 'Home') setSplit(0); else if (e.key === 'End') setSplit(1); else return;
  e.preventDefault();
});
/* ---------- 3D maken: TRELLIS.2-model, vrij te draaien ---------- */
const glbMem = new Map();
// own: eigen GLB; onlyKnown: alleen een al bekend model tonen (bovenste 3D-tab), nooit een nieuw (betaald) model starten
async function make3d(own, onlyKnown) {
  if (!st.file) return;
  if (st.needsCode && !$('code').value) return msg('Enter the access code.', true);
  $('b3d').disabled = true; msg('');
  let timer = 0;
  try {
    // eerst kijken of dit model er al is (geheugen of deze browser): dan niet nog eens betalen, meteen tonen
    let glb = own || glbMem.get(st.glbKey) || (await getGlb(st.glbKey));
    if (!glb && st.glbKey) { // ingelogd: het 3D-model staat bij je account (ook als het op een ander apparaat gemaakt is)
      bar(5, 'Loading 3D model…'); glb = await window.cloud('getGlb', st.glbKey).catch(() => null);
      if (glb) putGlb(st.glbKey, glb, true);
    }
    if (!glb) {
      const known = (await store('readonly', (s) => s.getAll()).catch(() => [])).find((i) => objKey(i) === st.glbKey && i.glbUrl);
      if (known) { st.glbUrl = known.glbUrl; glb = await download(known.glbUrl, (f) => bar(5 + 90 * f, 'Loading 3D model… ' + Math.round(f * 100) + '%')); putGlb(st.glbKey, glb); }
    }
    if (own) putGlb(st.glbKey, own); // eigen model: bij deze foto bewaren
    if (!glb && onlyKnown) { msg('There is no 3D model for this photo yet. Choose the 3D model tile and click "Make 3D" (5 tokens).'); return; }
    if (!glb) {
      const code = { 'x-access-code': $('code').value || '' }, t0 = Date.now(), secs = () => Math.round((Date.now() - t0) / 1000);
      const tk = await import('/tokens.js?v=2').catch(() => null); // 5 tokens: eerst een account (pop-up)
      if (tk && !(await tk.gate())) return;
      bar(2, 'Cutting out the subject… (±30 s)');
      const fd = new FormData(); fd.append('photo', st.file, st.file.name);
      const r = await fetch('/api/3d', { method: 'POST', body: fd, headers: tk ? await tk.authHeaders(code) : code });
      const j = await r.json().catch(() => ({}));
      if (!r.ok && tk?.handled(j)) return;
      if (!r.ok || !j.id) throw new Error(j.error || 'Making the 3D model failed (' + r.status + ').');
      tk?.spent();
      // TRELLIS geeft geen echte voortgang: geschatte curve naar ±90% in ruim een minuut
      timer = setInterval(() => bar(5 + 85 * (1 - Math.exp(-secs() / 35)), 'Making 3D model… ' + secs() + ' s'), 250);
      let url = '';
      for (;;) {
        await new Promise((ok) => setTimeout(ok, 3000));
        const q = await fetch('/api/3d/status?id=' + encodeURIComponent(j.id), { headers: code });
        const s2 = await q.json().catch(() => ({}));
        if (!q.ok) throw new Error(s2.error || 'Checking the status failed (' + q.status + ').');
        if (s2.status === 'completed') { url = s2.glb; st.glbUrl = url; break; }
        if (s2.status === 'failed') { if (s2.refunded) tk?.spent(); throw new Error('Making the 3D model failed (' + (s2.error || 'unknown error') + '). ' + (s2.refunded ? 'Your tokens were put back. ' : '') + 'Please try again.'); }
        if (secs() > 600) throw new Error('The 3D model is taking too long. Please try again later.');
      }
      clearInterval(timer); timer = 0;
      glb = await download(url, (f) => bar(90 + 9 * f, 'Loading 3D model… ' + Math.round(f * 100) + '%'));
      putGlb(st.glbKey, glb);
    }
    bar(100, 'Showing 3D model…');
    glbMem.set(st.glbKey, glb);
    st.view = '3d'; $('v3d').hidden = false; // eerst zichtbaar, dan heeft de 3D-weergave een maat
    if (!(await v3d.show($('v3d'), glb))) throw new Error('Your browser cannot show 3D (no WebGL).');
    st.has3d = true; setView('3d'); save3dThumb(st.glbKey); dispatchEvent(new Event('gen:3d'));
    msg(''); // uitleg staat achter de i in de balk
  } catch (e) { msg(e.message, true); if (st.view === '3d' && !st.has3d) setView('cmp'); }
  finally { clearInterval(timer); bar(null); $('b3d').disabled = false; }
}
// Laadbalk in het tekenvlak; bar(null) verbergt hem weer.
function bar(pct, text) {
  if (pct === null) { $('busy').hidden = true; $('barBox').hidden = true; $('busy').classList.remove('withbar'); $('busyTxt').textContent = 'Drawing… (±30 s)'; return; }
  $('busy').hidden = false; $('busy').classList.add('withbar'); $('barBox').hidden = false;
  $('barFill').style.width = Math.max(0, Math.min(100, pct)) + '%'; $('barBox').setAttribute('aria-valuenow', Math.round(pct));
  if (text) $('busyTxt').textContent = text;
}
// Bestand ophalen met voortgang (als de server de grootte meegeeft).
async function download(url, onProgress) {
  const r = await fetch(url); if (!r.ok) throw new Error('The 3D model could not be fetched.');
  const total = +r.headers.get('Content-Length') || 0;
  if (!total || !r.body) { onProgress(1); return r.blob(); }
  const reader = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress(got / total); }
  return new Blob(parts, { type: 'model/gltf-binary' });
}
$('b3d').onclick = () => make3d();
// Perspectief-slider: helemaal links isometrie, naar rechts steeds meer groothoek (onthouden in deze browser).
// Het getal is de brandpuntsafstand op kleinbeeld (36x24 mm), zoals bij een fotocamera.
function showPersp() { const f = v3d.fovNow(); $('perspR').value = v3d.getPersp(); const mm = f ? 12 / Math.tan((f * Math.PI) / 360) : 0; $('perspOut').textContent = !f ? 'iso' : mm > 999 ? '>999 mm' : Math.round(mm) + ' mm'; }
$('perspR').oninput = () => { v3d.setPersp($('perspR').value); window.savePref('persp', String(v3d.getPersp())); showPersp(); };
{ let p = null; try { p = localStorage.getItem('persp'); if (p == null && localStorage.getItem('iso')) p = '0'; } catch { /* niet erg */ } if (p != null && p !== '') v3d.setPersp(+p); showPersp(); }
// Eigen 3D-model gebruiken (link of .glb-bestand), bijvoorbeeld een model dat al in WaveSpeed staat: kost niets.
$('bglb').onclick = async () => {
  const link = prompt('Paste the link to your 3D model (.glb), for example from WaveSpeed.\nLeave empty and click OK to choose a .glb file from your computer.', '');
  if (link === null) return;
  if (!link.trim()) return $('glbFile').click();
  // alleen links naar WaveSpeed-uitvoer of deze site zelf
  let ok = false;
  try { const u = new URL(link.trim(), location.href); ok = (u.protocol === 'https:' && u.hostname === 'd2h7xmz5gqybh9.cloudfront.net' && /\.glb$/i.test(u.pathname)) || u.origin === location.origin; } catch { ok = false; }
  if (!ok) return msg('Use a .glb link from WaveSpeed (https://d2h7xmz5gqybh9.cloudfront.net/…) or choose a file.', true);
  try { bar(5, 'Loading 3D model…'); if (/cloudfront\.net/.test(link)) st.glbUrl = link.trim(); make3d(await download(link.trim(), (f) => bar(5 + 90 * f, 'Loading 3D model… ' + Math.round(f * 100) + '%'))); }
  catch (e) { bar(null); msg('The 3D model could not be loaded (' + e.message + ').', true); }
};
$('glbFile').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) make3d(f); });
pickMode();
$('file').addEventListener('change', (e) => pickFile(e.target.files[0]));
$('go').onclick = convert;
// slepen naar het werkvlak regelt de pagina zelf (vector.html): die zet de foto in #file
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', draw);
refresh();

/* ---------- recente tekeningen: alleen in deze browser (IndexedDB), geen nieuwe AI-kosten bij terugzetten ---------- */
const MAX_OBJECTS = 200; // objecten (foto's) in deze browser; de bibliotheek op de server is de vaste bewaarplek
async function db() {
  const name = await window.libDbName(); // ingelogd: per account een eigen kopie
  return new Promise((ok, bad) => {
    const r = indexedDB.open(name, 3);
    r.onupgradeneeded = () => { const d = r.result; for (const n of ['glb', 'obj3d']) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n); if (!d.objectStoreNames.contains('recent')) d.createObjectStore('recent', { keyPath: 'id', autoIncrement: true }); };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); }; r.onerror = () => bad(r.error);
    r.onblocked = () => { msg('Another tab of this site is holding the storage. Close the other tabs of this site and reload this page.'); };
  });
}
async function store(mode, fn, name = 'recent') {
  const d = await db();
  return new Promise((ok, bad) => {
    const t = d.transaction(name, mode), req = fn(t.objectStore(name));
    t.oncomplete = () => ok(req?.result); t.onerror = t.onabort = () => bad(t.error);
  });
}
// 3D-modellen per foto bewaren, zodat een tweede kijkhoek niet opnieuw 20 cent kost (alleen de laatste 6).
async function getGlb(key) { try { return (await store('readonly', (s) => s.get(key), 'glb')) || null; } catch { return null; } }
async function putGlb(key, blob, fromCloud) {
  if (!fromCloud) window.cloud('putGlb', key, blob, st.file?.name || '').catch((e) => msg('The 3D model is shown, but saving it to your account failed: ' + e.message, true));
  try {
    await store('readwrite', (s) => s.put(blob, key), 'glb');
    const keys = await store('readonly', (s) => s.getAllKeys(), 'glb');
    if (keys.length > 6) await store('readwrite', (s) => { for (const k of keys.slice(0, keys.length - 6)) s.delete(k); }, 'glb');
  } catch { /* opslag vol of geblokkeerd: dan alleen in het geheugen */ }
}
function thumb() {
  const M = 240, k = M / Math.max(st.w, st.h), c = document.createElement('canvas');
  c.width = Math.round(st.w * k); c.height = Math.round(st.h * k);
  const x = c.getContext('2d'); x.scale(k, k); // doorzichtig: de pagina geeft de achtergrond (vroeger lichtbeige ingebakken)
  paintLines(x, 1 / k, 1, 0.5, '#444');
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
async function saveRecent(photo, ai) {
  try {
    const t = await thumb();
    st.objKey = st.glbKey;
    st.activeId = await store('readwrite', (s) => s.add({ date: Date.now(), name: st.file?.name || 'foto', mode: st.resultMode, rect: st.rect, from3d: !!st.from3d, iso: !!st.iso, glbKey: st.glbKey, glbUrl: st.glbUrl || '', photo, ai, thumb: t }));
    const groups = groupsOf(await store('readonly', (s) => s.getAll()));
    if (groups.length > MAX_OBJECTS) await store('readwrite', (s) => { for (const g of groups.slice(MAX_OBJECTS)) for (const it of g.items) s.delete(it.id); });
  } catch (e) { console.warn('Recente tekening niet opgeslagen:', e); }
  renderRecent();
  syncLibrary();
}
// Eén object = één foto (sleutel glbKey); daarin de vooraanzicht-tekening en de tekeningen vanuit het 3D-model.
// Oudere tekeningen zonder sleutel zijn elk een eigen object.
const objKey = (it) => it.glbKey || 'item-' + it.id;
function groupsOf(list) {
  const m = new Map();
  for (const it of list) { const k = objKey(it); if (!m.has(k)) m.set(k, { key: k, items: [] }); m.get(k).items.push(it); }
  const out = [...m.values()];
  for (const g of out) { g.items.sort((a, b) => (a.from3d - b.from3d) || a.id - b.id); g.last = Math.max(...g.items.map((i) => i.id)); } // vooraanzicht eerst
  return out.sort((a, b) => b.last - a.last);
}
let urls = [];
const thumbImg = (blob) => { const u = URL.createObjectURL(blob), img = new Image(); urls.push(u); img.src = u; img.alt = ''; window.keyBeige?.(img); return img; };
const fmtWhen = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
// Keuze Niek: Recent drawings is één rij (de nieuwste); hoeveel er passen volgt de schermbreedte. De rest staat in de Gallery.
function oneRow() {
  const box = $('recent'), n = getComputedStyle(box).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
  [...box.children].forEach((c, i) => { c.hidden = i >= n; });
}
new ResizeObserver(() => oneRow()).observe($('recent')); addEventListener('resize', oneRow);
async function renderRecent() {
  let list = [], obj3d = new Map();
  try { list = await store('readonly', (s) => s.getAll()); } catch { /* opslag geblokkeerd: geen geschiedenis */ }
  try { const keys = await store('readonly', (s) => s.getAllKeys(), 'obj3d'), vals = await store('readonly', (s) => s.getAll(), 'obj3d'); keys.forEach((k, i) => obj3d.set(k, vals[i])); } catch { /* niets */ }
  urls.forEach(URL.revokeObjectURL); urls = [];
  const groups = groupsOf(list);
  // onderaan: één kaart per object, met het 3D-object als dat er is
  $('recentEmpty').hidden = !!groups.length;
  $('recent').replaceChildren(...groups.map((g) => {
    const front = g.items[0], newest = g.items.reduce((a, b) => (b.id > a.id ? b : a));
    const card = document.createElement('div'), open = document.createElement('button'), del = document.createElement('button');
    const n = g.items.length, sub = fmtWhen(newest.date) + (obj3d.has(g.key) ? ' · 3D' : '') + (n > 1 ? ' · ' + n + ' views' : '');
    card.className = 'card' + (g.key === st.objKey ? ' active' : ''); open.type = del.type = 'button'; open.className = 'open'; del.className = 'del';
    const tt = Object.assign(document.createElement('span'), { className: 't', textContent: 'Vector' }); // geen bestandsnaam, alleen de stijl (keuze Niek)
    if (obj3d.has(g.key) || g.items.some((i) => i.from3d)) tt.append(Object.assign(document.createElement('i'), { className: 'b3', textContent: '3D' }));
    open.append(thumbImg(obj3d.get(g.key) || front.thumb), tt, Object.assign(document.createElement('small'), { textContent: fmtWhen(newest.date) + (n > 1 ? ' · ' + n + ' views' : '') }));
    open.setAttribute('aria-label', 'Open: ' + front.name + ', ' + sub); open.onclick = () => restore(front);
    del.textContent = '×'; del.setAttribute('aria-label', 'Delete ' + front.name + ' with all views');
    del.onclick = async () => {
      if (!confirm('Delete this photo with all views (and the 3D model)?')) return;
      for (const it of g.items) libDelete(it);
      window.cloud('deleteObject', g.key).catch(() => {});
      try { await store('readwrite', (s) => { for (const it of g.items) s.delete(it.id); }); await store('readwrite', (s) => s.delete(g.key), 'obj3d'); await store('readwrite', (s) => s.delete(g.key), 'glb'); } catch { /* niets */ }
      renderRecent();
    };
    card.append(open, del); return card;
  }));
  oneRow();
  // onder de voorvertoning: alle kijkhoeken van het huidige object als vierkante tegels
  const cur = groups.find((g) => g.key === st.objKey);
  $('cluster').hidden = !cur;
  $('cluster').replaceChildren(...(cur ? cur.items : []).map((it, i) => {
    const tile = document.createElement('div'), open = document.createElement('button'), del = document.createElement('button');
    const what = it.from3d ? (it.iso ? 'from 3D, isometric' : 'from 3D') : 'front view';
    tile.className = 'tile' + (it.id === st.activeId ? ' active' : ''); open.type = del.type = 'button'; open.className = 'open'; del.className = 'del';
    open.append(thumbImg(it.thumb)); open.title = what + ' · ' + fmtWhen(it.date); open.setAttribute('aria-label', 'Show ' + what + ' from ' + fmtWhen(it.date)); open.onclick = () => restore(it);
    if (it.from3d) tile.append(Object.assign(document.createElement('span'), { className: 'badge', textContent: it.iso ? 'ISO' : '3D' }));
    del.textContent = '×'; del.setAttribute('aria-label', 'Delete this view');
    del.onclick = async () => { libDelete(it); try { await store('readwrite', (s) => s.delete(it.id)); } catch { /* niets */ } renderRecent(); };
    tile.append(open, del); return tile;
  }));
}
// 3D-object als plaatje bij het object bewaren (voor de kaart onderaan)
async function save3dThumb(key) {
  try { if (await store('readonly', (s) => s.get(key), 'obj3d')) return; const t = await v3d.thumb(240); if (t) { await store('readwrite', (s) => s.put(t, key), 'obj3d'); window.cloud('putGlbThumb', key, t).catch(() => {}); } renderRecent(); } catch { /* niets */ }
}
async function restore(it) {
  try {
    st.activeId = it.id; st.objKey = objKey(it); renderRecent();
    const [ph, ai] = await Promise.all([loadImage(it.photo), loadImage(it.ai)]);
    st.file = new File([it.photo], it.name, { type: it.photo.type || 'image/jpeg' });
    st.photo = st.prepared = it.from3d ? await alignTo(await clearWhite(ph), ai) : ph; st.ai = ai; st.resultMode = it.mode; st.rect = it.rect || [0, 0, 1, 1]; st.from3d = !!it.from3d; st.glbKey = objKey(it); st.has3d = false; st.glbUrl = it.glbUrl || '';
    $('fileLbl').textContent = it.name; $('bname').value = blockName(it.name);
    pickMode();
    $('empty').hidden = true; $('views').hidden = false; $('go').disabled = false;
    analyse(); vectorizeNow(); st.split = 0.5; setView('cmp'); $('tools3d').hidden = false;
    msg('Restored from your recent drawings.'); dispatchEvent(new Event('gen:result'));
    scrollTo({ top: 0, behavior: 'smooth' });
  } catch { msg('This drawing could not be restored.', true); }
}
$('wis').onclick = async () => {
  if (!confirm('Clear all drawings, also from your library (and the 3D models in this browser)?')) return;
  try { for (const it of await store('readonly', (s) => s.getAll())) { libDelete(it); window.cloud('deleteObject', objKey(it)).catch(() => {}); } await store('readwrite', (s) => s.clear()); await store('readwrite', (s) => s.clear(), 'obj3d'); await store('readwrite', (s) => s.clear(), 'glb'); } catch { /* niets */ }
  renderRecent();
};
renderRecent();

/* ---------- bibliotheek op de server: blijvend bewaard, ook op andere apparaten ---------- */
// Alles staat onder een lange geheime bibliotheekcode (alleen in deze browser bekend). Op een ander apparaat vul je die
// code één keer in. Deze browser is de snelle kopie; nieuwe tekeningen gaan vanzelf naar de bibliotheek.
const CODE_RE = /^[a-z0-9]{24,48}$/;
function libCode() {
  let c = localStorage.getItem('libcode');
  if (!CODE_RE.test(c || '')) { c = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join(''); localStorage.setItem('libcode', c); }
  return c;
}
const libUrl = (path, q = {}) => path + '?' + new URLSearchParams({ code: libCode(), ...q });
const libHdr = () => ({ 'x-access-code': $('code').value || '' });
const newSid = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
async function smallPhoto(blob) { // foto voor Vergelijk: maximaal 2048 px
  const im = await loadImage(blob), k = Math.min(1, 2048 / Math.max(im.width, im.height));
  if (k === 1 && blob.size < 7.5 * 1024 * 1024 && /^image\/(png|jpeg|webp)$/.test(blob.type)) return blob;
  const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); // WebP houdt doorzichtigheid, JPEG niet
  return new Promise((ok) => c.toBlob(ok, 'image/webp', 0.92));
}
async function libUp(it, sid = it.sid || newSid()) {
  const fd = new FormData();
  fd.append('meta', JSON.stringify({ date: it.date, name: it.name, mode: it.mode, rect: it.rect, from3d: it.from3d, iso: !!it.iso, glbKey: it.glbKey, glbUrl: it.glbUrl || '' }));
  fd.append('a', it.ai, 'a.png'); fd.append('p', await smallPhoto(it.photo), 'p.jpg'); fd.append('t', it.thumb, 't.png');
  const r = await window.libFetch(libUrl('/api/lib/item', { id: sid }), { method: 'PUT', body: fd, headers: libHdr() });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Saving to the library failed (' + r.status + ').');
  await store('readwrite', (s) => s.put({ ...it, sid }));
  return sid;
}
function libDelete(it) { if (it.sid) window.libFetch(libUrl('/api/lib/item', { id: it.sid }), { method: 'DELETE', headers: libHdr() }).catch(() => {}); }
let syncing = null;
function syncLibrary() { return (syncing ||= doSync().finally(() => { syncing = null; })); }
async function doSync() {
  let up = 0, down = 0, total = 0, problem = '';
  try {
    // 1. wat alleen in deze browser staat (ook alles van de afgelopen dagen) naar de bibliotheek
    for (const it of await store('readonly', (s) => s.getAll())) if (!it.sid) { try { await libUp(it); up++; } catch (e) { problem = e.message; break; } }
    // 2. wat in de bibliotheek staat maar hier nog niet (bijvoorbeeld van een ander apparaat) ophalen
    const r = await window.libFetch(libUrl('/api/lib'), { headers: libHdr() });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Library not reachable.');
    const { items } = await r.json(); total = items.length;
    if (window.cloudUser) { // ingelogd: het account is de bron, dus wat daar weg is, gaat hier ook weg
      const live = new Set(items.map((m) => m.sid)), gone = (await store('readonly', (s) => s.getAll())).filter((i) => i.sid && !live.has(i.sid));
      if (gone.length) { await store('readwrite', (s) => { for (const i of gone) s.delete(i.id); }); down++; }
      const thumbs = new Set(await store('readonly', (s) => s.getAllKeys(), 'obj3d'));
      for (const key of (await window.cloud('objects3d').catch(() => null)) || []) if (!thumbs.has(key)) {
        const t = await window.cloud('getGlbThumb', key).catch(() => null); if (t) { await store('readwrite', (s) => s.put(t, key), 'obj3d'); down++; }
      }
    }
    const have = new Set((await store('readonly', (s) => s.getAll())).map((i) => i.sid));
    for (const m of items) if (!have.has(m.sid)) {
      const get = async (k) => { const q = await window.libFetch(libUrl('/api/lib/blob', { id: m.sid, kind: k }), { headers: libHdr() }); if (!q.ok) throw new Error('ophalen mislukt'); return q.blob(); };
      try { const [ai, photo, t] = await Promise.all([get('a'), get('p'), get('t')]); await store('readwrite', (s) => s.add({ date: m.date, name: m.name, mode: m.mode, rect: m.rect, from3d: m.from3d, iso: !!m.iso, glbKey: m.glbKey || undefined, glbUrl: m.glbUrl || '', sid: m.sid, ai, photo, thumb: t })); down++; } catch { /* volgende keer opnieuw */ }
    }
  } catch (e) { problem = e.message; }
  if (up || down) renderRecent();
  $('libLine').textContent = problem ? 'Library: ' + problem : 'Saved in your library: ' + total + ' drawing' + (total === 1 ? '' : 's') + (up ? ' (' + up + ' just added)' : '') + '.';
}
$('libCode').textContent = libCode();
addEventListener('cloud:change', () => syncLibrary().catch(() => {})); // ander apparaat heeft iets veranderd
addEventListener('cloud:prefs', () => { const p = localStorage.getItem('persp'); if (p != null && p !== '') { v3d.setPersp(+p); showPersp(); } });
$('libOther').onclick = () => {
  const c = (prompt('Enter the library code from your other device (shown at the bottom of the page there):', '') || '').trim().toLowerCase();
  if (!c) return;
  if (!CODE_RE.test(c)) return alert('That is not a valid library code.');
  localStorage.setItem('libcode', c); $('libCode').textContent = c; syncLibrary();
};
$('libCopy').onclick = () => navigator.clipboard?.writeText(libCode()).then(() => { $('libCopy').textContent = 'Copied'; setTimeout(() => { $('libCopy').textContent = 'Copy'; }, 1500); });

// Fouten tonen in de statusregel.
window.addEventListener('error', (e) => /ResizeObserver/.test(e.message) || msg('Error: ' + (e.message || 'unknown') + '. Please send us this text.', true));
window.addEventListener('unhandledrejection', (e) => msg('Error: ' + (e.reason?.message || e.reason || 'unknown') + '. Please send us this text.', true));
const sync0 = syncLibrary().catch(() => {});
// Gallery > 3D models > "Open in Make": /vector?obj=<sleutel> zet die foto terug en toont meteen het 3D-model
const wantObj = new URLSearchParams(location.search).get('obj');
if (wantObj) (async () => {
  const find = async () => groupsOf(await store('readonly', (s) => s.getAll()).catch(() => [])).find((g) => g.key === wantObj);
  const g = (await find()) || (await sync0, await find());
  if (!g) return msg('This 3D model has no drawing on this device yet, so it cannot be opened here. You can still view and download it in the Gallery.');
  await restore(g.items[0]); if (st.file) await make3d(null, true);
})();
