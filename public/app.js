// Foto naar CAD-blok, front-end.
// 1. foto klaarmaken (verhouding + witruimte)  2. /api/convert: AI maakt lijntekening
// 3. trace.js: lijntekening -> vectoren (lagen, vulling)  4. export DXF / SVG / PNG.
import { vectorize, objectMaskR } from './trace.js';
import * as v3d from './view3d.js';
import { DxfWriter, Units, LWPolylineFlags, HatchBoundaryPaths, HatchPolylineBoundary, HatchPredefinedPatterns, pattern, vertex, point3d } from './vendor/dxf.mjs';

const $ = (id) => document.getElementById(id);
const MAXD = 2400; // de AI-tekening op (bijna) volle resolutie overtrekken: minder korrel
const HINTS = {
  lijnen: 'Hele foto als strakke lijntekening, zonder vulling.',
  detail: 'Hele foto met veel fijne, dunne lijnen: textuur, ornamenten en patronen.',
  omtrek: 'Alleen het onderwerp, achtergrond weg: dikke zwarte buitenrand, witte vulling en dunne haarlijnen binnenin.',
  omtrekdetail: 'Alleen het onderwerp, met dikke zwarte buitenrand, witte vulling en veel fijne haarlijnen binnenin.',
};
const modeOf = (d, c) => (c ? (d ? 'omtrekdetail' : 'omtrek') : (d ? 'detail' : 'lijnen'));
// Laag: [DXF-lijndikte in honderdsten mm (0 = haarlijn, -3 = standaard), dikte in SVG/PNG, ACI-kleur, kleur]
const LAYERS = { OMTREK: [18, 1, 7, '#000'], LIJNEN: [5, 0.35, 8, '#222'], VULLING: [-3, 0, 7], FOTO_BLOK: [-3, 0, 7] };
const st = { file: null, photo: null, ai: null, gray: null, w: 0, h: 0, res: { paths: [], fills: [] }, mode: 'omtrek', resultMode: 'omtrek', view: 'vec', needsCode: false, prepared: null, rect: [0, 0, 1, 1], ratio: '', alpha: null, split: 0.5 };

fetch('/api/config').then((r) => r.json()).then((c) => { st.needsCode = c.needsCode; $('codeRow').hidden = !c.needsCode; }).catch(() => {});

/* ---------- foto kiezen en klaarmaken ---------- */
function pickFile(f) {
  if (!f) return;
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return msg('Kies een PNG- of JPG-bestand.', true);
  if (f.size > 20 * 1024 * 1024) return msg('Deze foto is groter dan 20 MB.', true);
  st.file = f;
  $('fileLbl').textContent = f.name;
  $('bname').value = blockName(f.name);
  loadImage(f).then((im) => { st.photo = im; st.ai = null; st.res = { paths: [], fills: [] }; $('empty').hidden = true; $('views').hidden = false; setView('photo'); refresh(); }); st.glbKey = f.name + '|' + f.size + '|' + f.lastModified; st.from3d = false; st.has3d = false; st.objKey = null; st.glbUrl = ''; $('tools3d').hidden = true; renderRecent();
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
const loadImage = (blob) => new Promise((ok, bad) => { const u = URL.createObjectURL(blob), im = new Image(); im.onload = () => ok(im); im.onerror = () => bad(new Error('Afbeelding kon niet worden geopend.')); im.src = u; });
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
  if (st.needsCode && !$('code').value) return msg('Vul de toegangscode in.', true);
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
    const r = await fetch('/api/convert', { method: 'POST', body: fd, headers: { 'x-access-code': $('code').value || '' } });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Omzetten mislukt (' + r.status + ').'); }
    st.resultMode = st.mode;
    const xe = decodeURIComponent(r.headers.get('X-Errors') || ''), viaMuse = r.headers.get('X-Model') === 'muse'; if (xe) console.warn('AI-dienst:', xe);
    const aiBlob = await fillCutout(await r.blob(), st.mode); st.ai = await loadImage(aiBlob);
    st.from3d = from3d; st.iso = from3d && v3d.isIso();
    analyse(); vectorizeNow(); st.split = 0.5; setView('cmp'); $('tools3d').hidden = false;
    if (st.res.paths.length) { msg('Klaar' + (from3d ? ' (vanuit het 3D-model)' : '') + '. Controleer de lijnen en download het blok.' + (viaMuse && st.mode.startsWith('omtrek') ? ' Let op: Seedream lukte niet (' + xe + '), daarom de reserve gebruikt; die kan de achtergrond niet doorzichtig maken. Probeer het opnieuw.' : '')); saveRecent(photoBlob, aiBlob); }
    else msg(st.resultMode.startsWith('omtrek') ? 'Er is geen onderwerp gevonden in de AI-tekening. Probeer het zonder Cutout of met een andere foto.' : 'Er kwamen geen lijnen uit de AI-tekening. Zet "Korte stukjes weglaten" lager.', true);
  } catch (e) { msg(e.message, true); }
  finally { $('go').disabled = false; $('busy').hidden = true; $('busyTxt').textContent = 'Bezig met tekenen… (±30 s)'; }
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
  st.res = vectorize(st.gray, st.w, st.h, { alpha: st.alpha, mode: st.resultMode, minlen: +$('minlen').value, smooth: +$('smooth').value });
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
  $('v3d').hidden = st.view !== '3d'; if (st.view === '3d') { $('cmp').hidden = true; $('vsvg').toggleAttribute('hidden', true); return; }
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

const fmt = (n) => n.toLocaleString('nl-NL', { maximumFractionDigits: 1 });
function refresh() {
  $('minlenOut').textContent = $('minlen').value + ' px'; $('smoothOut').textContent = $('smooth').value;
  const has = st.res.paths.length > 0;['dDxf', 'dDxfL', 'dSvg', 'dPng'].forEach((id) => { $(id).disabled = !has; });
  if (has) {
    const [x0, y0, x1, y1] = bounds(), sc = scale(), cnt = {};
    for (const p of st.res.paths) cnt[p.layer] = (cnt[p.layer] || 0) + 1;
    $('stats').textContent = Object.entries(cnt).map(([l, n]) => fmt(n) + ' ' + l.toLowerCase()).join(' · ') + (st.res.fills.length ? ' · ' + st.res.fills.length + ' vulling' : '') + (st.res.edge ? ' · rand: ' + st.res.edge : '') + ' · ' + fmt((x1 - x0) * sc) + ' × ' + fmt((y1 - y0) * sc) + ' ' + $('unit').value;
  } else $('stats').textContent = st.ai ? 'Geen lijnen over. Zet "Korte stukjes weglaten" lager.' : 'Nog geen lijnen.';
  draw();
}
function setView(v) { st.view = v; document.querySelectorAll('#views button').forEach((b) => { b.setAttribute('aria-pressed', b.dataset.v === v); if (b.dataset.v !== 'photo') b.disabled = !st.ai; }); $('go').textContent = v === '3d' ? 'Omzetten vanuit deze 3D-stand' : 'Omzetten naar lijnen'; $('persp').hidden = $('brhino').hidden = v !== '3d'; $('stage').classList.toggle('cmpv', v === 'cmp'); draw(); }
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
  $('brhino').disabled = true; msg('Rhino-bestand maken…');
  try {
    const rh = await import('./rhino.js');
    if (kind === '3dm') save(name + '.3dm', await rh.to3dm(m, opt)); else save(name + '-obj.zip', await rh.toObjZip(m, opt));
    msg('Gedownload: ' + name + (kind === '3dm' ? '.3dm' : '-obj.zip') + ' (' + opt.width + ' ' + opt.unit + ' breed, Z omhoog).');
  } catch (e) { msg('Rhino-bestand maken mislukt: ' + e.message, true); } finally { $('brhino').disabled = false; }
}
$('brhino').onchange = (e) => { const k = e.target.value; e.target.value = ''; if (k) rhinoExport(k); };
function save(name, blob) { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }
$('dDxf').onclick = () => save(blockName($('bname').value) + '.dxf', new Blob([makeDxf('gevuld')], { type: 'application/dxf' }));
$('dDxfL').onclick = () => save(blockName($('bname').value) + '-lijnen.dxf', new Blob([makeDxf('lijnen')], { type: 'application/dxf' }));
$('dSvg').onclick = () => save(blockName($('bname').value) + '.svg', new Blob([makeSvg()], { type: 'image/svg+xml' }));
$('dPng').onclick = async () => save(blockName($('bname').value) + '.png', await makePng());

/* ---------- bediening ---------- */
let t = 0;
['minlen', 'smooth'].forEach((id) => $(id).addEventListener('input', () => { refresh(); clearTimeout(t); t = setTimeout(vectorizeNow, 80); }));
['bw', 'unit', 'base'].forEach((id) => $(id).addEventListener('input', refresh));
function pickMode() { st.mode = modeOf($('detailed').checked, $('cutout').checked); $('modeHint').textContent = HINTS[st.mode]; }
['detailed', 'cutout'].forEach((id) => $(id).addEventListener('change', pickMode));
document.querySelectorAll('#views button').forEach((b) => (b.onclick = () => (b.dataset.v === '3d' && !st.has3d ? make3d(null, true) : setView(b.dataset.v))));

/* ---------- schuifvergelijking: slepen, klikken, pijltjestoetsen ---------- */
let raf = 0;
const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
const setSplit = (f) => { st.split = Math.min(1, Math.max(0, f)); redraw(); };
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
  if (st.needsCode && !$('code').value) return msg('Vul de toegangscode in.', true);
  $('b3d').disabled = true; msg('');
  let timer = 0;
  try {
    // eerst kijken of dit model er al is (geheugen of deze browser): dan niet nog eens betalen, meteen tonen
    let glb = own || glbMem.get(st.glbKey) || (await getGlb(st.glbKey));
    if (!glb) {
      const known = (await store('readonly', (s) => s.getAll()).catch(() => [])).find((i) => objKey(i) === st.glbKey && i.glbUrl);
      if (known) { st.glbUrl = known.glbUrl; glb = await download(known.glbUrl, (f) => bar(5 + 90 * f, '3D-model laden… ' + Math.round(f * 100) + '%')); putGlb(st.glbKey, glb); }
    }
    if (own) putGlb(st.glbKey, own); // eigen model: bij deze foto bewaren
    if (!glb && onlyKnown) { msg('Voor deze foto is nog geen 3D-model. Klik rechtsonder op "3D" (ongeveer 20 cent) of op "Bestaand 3D-model gebruiken".'); return; }
    if (!glb) {
      const code = { 'x-access-code': $('code').value || '' }, t0 = Date.now(), secs = () => Math.round((Date.now() - t0) / 1000);
      bar(2, 'Foto versturen…');
      const fd = new FormData(); fd.append('photo', st.file, st.file.name);
      const r = await fetch('/api/3d', { method: 'POST', body: fd, headers: code });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.id) throw new Error(j.error || '3D-model maken mislukt (' + r.status + ').');
      // TRELLIS geeft geen echte voortgang: geschatte curve naar ±90% in ruim een minuut
      timer = setInterval(() => bar(5 + 85 * (1 - Math.exp(-secs() / 35)), '3D-model maken… ' + secs() + ' s'), 250);
      let url = '';
      for (;;) {
        await new Promise((ok) => setTimeout(ok, 3000));
        const q = await fetch('/api/3d/status?id=' + encodeURIComponent(j.id), { headers: code });
        const s2 = await q.json().catch(() => ({}));
        if (!q.ok) throw new Error(s2.error || 'Status opvragen mislukt (' + q.status + ').');
        if (s2.status === 'completed') { url = s2.glb; st.glbUrl = url; break; }
        if (s2.status === 'failed') throw new Error('Het 3D-model maken mislukte (' + (s2.error || 'onbekende fout') + '). Probeer het opnieuw.');
        if (secs() > 600) throw new Error('Het 3D-model duurt te lang. Probeer het later opnieuw.');
      }
      clearInterval(timer); timer = 0;
      glb = await download(url, (f) => bar(90 + 9 * f, '3D-model laden… ' + Math.round(f * 100) + '%'));
      putGlb(st.glbKey, glb);
    }
    bar(100, '3D-model tonen…');
    glbMem.set(st.glbKey, glb);
    st.view = '3d'; $('v3d').hidden = false; // eerst zichtbaar, dan heeft de 3D-weergave een maat
    if (!(await v3d.show($('v3d'), glb))) throw new Error('Je browser kan geen 3D tonen (geen WebGL).');
    st.has3d = true; setView('3d'); save3dThumb(st.glbKey);
    msg('Draai het model met je muis of vinger (ook recht van boven). Klik daarna op "Omzetten vanuit deze 3D-stand".');
  } catch (e) { msg(e.message, true); if (st.view === '3d' && !st.has3d) setView('cmp'); }
  finally { clearInterval(timer); bar(null); $('b3d').disabled = false; }
}
// Laadbalk in het tekenvlak; bar(null) verbergt hem weer.
function bar(pct, text) {
  if (pct === null) { $('busy').hidden = true; $('barBox').hidden = true; $('busy').classList.remove('withbar'); $('busyTxt').textContent = 'Bezig met tekenen… (±30 s)'; return; }
  $('busy').hidden = false; $('busy').classList.add('withbar'); $('barBox').hidden = false;
  $('barFill').style.width = Math.max(0, Math.min(100, pct)) + '%'; $('barBox').setAttribute('aria-valuenow', Math.round(pct));
  if (text) $('busyTxt').textContent = text;
}
// Bestand ophalen met voortgang (als de server de grootte meegeeft).
async function download(url, onProgress) {
  const r = await fetch(url); if (!r.ok) throw new Error('3D-model kon niet worden opgehaald.');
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
$('perspR').oninput = () => { v3d.setPersp($('perspR').value); try { localStorage.setItem('persp', String(v3d.getPersp())); } catch { /* niet erg */ } showPersp(); };
{ let p = null; try { p = localStorage.getItem('persp'); if (p == null && localStorage.getItem('iso')) p = '0'; } catch { /* niet erg */ } if (p != null && p !== '') v3d.setPersp(+p); showPersp(); }
// Eigen 3D-model gebruiken (link of .glb-bestand), bijvoorbeeld een model dat al in WaveSpeed staat: kost niets.
$('bglb').onclick = async () => {
  const link = prompt('Plak de link naar je 3D-model (.glb), bijvoorbeeld uit WaveSpeed.\nLaat leeg en klik OK om een .glb-bestand van je computer te kiezen.', '');
  if (link === null) return;
  if (!link.trim()) return $('glbFile').click();
  // alleen links naar WaveSpeed-uitvoer of deze site zelf
  let ok = false;
  try { const u = new URL(link.trim(), location.href); ok = (u.protocol === 'https:' && u.hostname === 'd2h7xmz5gqybh9.cloudfront.net' && /\.glb$/i.test(u.pathname)) || u.origin === location.origin; } catch { ok = false; }
  if (!ok) return msg('Gebruik een .glb-link uit WaveSpeed (https://d2h7xmz5gqybh9.cloudfront.net/…) of kies een bestand.', true);
  try { bar(5, '3D-model laden…'); if (/cloudfront\.net/.test(link)) st.glbUrl = link.trim(); make3d(await download(link.trim(), (f) => bar(5 + 90 * f, '3D-model laden… ' + Math.round(f * 100) + '%'))); }
  catch (e) { bar(null); msg('Het 3D-model kon niet worden geladen (' + e.message + ').', true); }
};
$('glbFile').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) make3d(f); });
pickMode();
$('file').addEventListener('change', (e) => pickFile(e.target.files[0]));
$('go').onclick = convert;
const stg = $('stage');
stg.addEventListener('dragover', (e) => { e.preventDefault(); stg.classList.add('drag'); });
stg.addEventListener('dragleave', () => stg.classList.remove('drag'));
stg.addEventListener('drop', (e) => { e.preventDefault(); stg.classList.remove('drag'); pickFile(e.dataTransfer.files[0]); });
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', draw);
refresh();

/* ---------- recente tekeningen: alleen in deze browser (IndexedDB), geen nieuwe AI-kosten bij terugzetten ---------- */
const MAX_OBJECTS = 200; // objecten (foto's) in deze browser; de bibliotheek op de server is de vaste bewaarplek
function db() {
  return new Promise((ok, bad) => {
    const r = indexedDB.open('foto-naar-cad', 3);
    r.onupgradeneeded = () => { const d = r.result; for (const n of ['glb', 'obj3d']) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n); if (!d.objectStoreNames.contains('recent')) d.createObjectStore('recent', { keyPath: 'id', autoIncrement: true }); };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); }; r.onerror = () => bad(r.error);
    r.onblocked = () => { banner('Een ander tabblad van deze site houdt de opslag vast. Sluit de andere tabbladen van deze site en herlaad deze pagina.'); };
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
async function putGlb(key, blob) {
  try {
    await store('readwrite', (s) => s.put(blob, key), 'glb');
    const keys = await store('readonly', (s) => s.getAllKeys(), 'glb');
    if (keys.length > 6) await store('readwrite', (s) => { for (const k of keys.slice(0, keys.length - 6)) s.delete(k); }, 'glb');
  } catch { /* opslag vol of geblokkeerd: dan alleen in het geheugen */ }
}
function thumb() {
  const M = 240, k = M / Math.max(st.w, st.h), c = document.createElement('canvas');
  c.width = Math.round(st.w * k); c.height = Math.round(st.h * k);
  const x = c.getContext('2d'); x.fillStyle = '#f1e9d2'; x.fillRect(0, 0, c.width, c.height); x.scale(k, k);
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
const thumbImg = (blob) => { const u = URL.createObjectURL(blob), img = new Image(); urls.push(u); img.src = u; img.alt = ''; return img; };
const fmtWhen = (t) => new Date(t).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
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
    const n = g.items.length, sub = fmtWhen(newest.date) + (obj3d.has(g.key) ? ' · 3D' : '') + (n > 1 ? ' · ' + n + ' hoeken' : '');
    card.className = 'card' + (g.key === st.objKey ? ' active' : ''); open.type = del.type = 'button'; open.className = 'open'; del.className = 'del';
    open.append(thumbImg(obj3d.get(g.key) || front.thumb), Object.assign(document.createElement('span'), { className: 't', textContent: front.name }), Object.assign(document.createElement('small'), { textContent: sub }));
    open.setAttribute('aria-label', 'Terughalen: ' + front.name + ', ' + sub); open.onclick = () => restore(front);
    del.textContent = '×'; del.setAttribute('aria-label', 'Verwijder ' + front.name + ' met alle kijkhoeken');
    del.onclick = async () => {
      if (!confirm('Deze foto met alle kijkhoeken (en het 3D-model) verwijderen?')) return;
      for (const it of g.items) libDelete(it);
      try { await store('readwrite', (s) => { for (const it of g.items) s.delete(it.id); }); await store('readwrite', (s) => s.delete(g.key), 'obj3d'); await store('readwrite', (s) => s.delete(g.key), 'glb'); } catch { /* niets */ }
      renderRecent();
    };
    card.append(open, del); return card;
  }));
  // onder de voorvertoning: alle kijkhoeken van het huidige object als vierkante tegels
  const cur = groups.find((g) => g.key === st.objKey);
  $('cluster').hidden = !cur;
  $('cluster').replaceChildren(...(cur ? cur.items : []).map((it, i) => {
    const tile = document.createElement('div'), open = document.createElement('button'), del = document.createElement('button');
    const what = it.from3d ? (it.iso ? 'vanuit 3D, isometrie' : 'vanuit 3D') : 'vooraanzicht';
    tile.className = 'tile' + (it.id === st.activeId ? ' active' : ''); open.type = del.type = 'button'; open.className = 'open'; del.className = 'del';
    open.append(thumbImg(it.thumb)); open.title = what + ' · ' + fmtWhen(it.date); open.setAttribute('aria-label', 'Toon ' + what + ' van ' + fmtWhen(it.date)); open.onclick = () => restore(it);
    if (it.from3d) tile.append(Object.assign(document.createElement('span'), { className: 'badge', textContent: it.iso ? 'ISO' : '3D' }));
    del.textContent = '×'; del.setAttribute('aria-label', 'Verwijder deze kijkhoek');
    del.onclick = async () => { libDelete(it); try { await store('readwrite', (s) => s.delete(it.id)); } catch { /* niets */ } renderRecent(); };
    tile.append(open, del); return tile;
  }));
}
// 3D-object als plaatje bij het object bewaren (voor de kaart onderaan)
async function save3dThumb(key) {
  try { if (await store('readonly', (s) => s.get(key), 'obj3d')) return; const t = await v3d.thumb(240); if (t) await store('readwrite', (s) => s.put(t, key), 'obj3d'); renderRecent(); } catch { /* niets */ }
}
async function restore(it) {
  try {
    st.activeId = it.id; st.objKey = objKey(it); renderRecent();
    const [ph, ai] = await Promise.all([loadImage(it.photo), loadImage(it.ai)]);
    st.file = new File([it.photo], it.name, { type: it.photo.type || 'image/jpeg' });
    st.photo = st.prepared = it.from3d ? await clearWhite(ph) : ph; st.ai = ai; st.resultMode = it.mode; st.rect = it.rect || [0, 0, 1, 1]; st.from3d = !!it.from3d; st.glbKey = objKey(it); st.has3d = false; st.glbUrl = it.glbUrl || '';
    $('fileLbl').textContent = it.name; $('bname').value = blockName(it.name);
    $('detailed').checked = it.mode === 'detail' || it.mode === 'omtrekdetail'; $('cutout').checked = it.mode.startsWith('omtrek'); pickMode();
    $('empty').hidden = true; $('views').hidden = false; $('go').disabled = false;
    analyse(); vectorizeNow(); st.split = 0.5; setView('cmp'); $('tools3d').hidden = false;
    msg('Teruggezet uit je recente tekeningen.');
    $('stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch { msg('Deze tekening kon niet worden teruggezet.', true); }
}
$('wis').onclick = async () => {
  if (!confirm('Alle tekeningen wissen, ook uit je bibliotheek (en de 3D-modellen in deze browser)?')) return;
  try { for (const it of await store('readonly', (s) => s.getAll())) libDelete(it); await store('readwrite', (s) => s.clear()); await store('readwrite', (s) => s.clear(), 'obj3d'); await store('readwrite', (s) => s.clear(), 'glb'); } catch { /* niets */ }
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
  const r = await fetch(libUrl('/api/lib/item', { id: sid }), { method: 'PUT', body: fd, headers: libHdr() });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Opslaan in de bibliotheek mislukt (' + r.status + ').');
  await store('readwrite', (s) => s.put({ ...it, sid }));
  return sid;
}
function libDelete(it) { if (it.sid) fetch(libUrl('/api/lib/item', { id: it.sid }), { method: 'DELETE', headers: libHdr() }).catch(() => {}); }
let syncing = null;
function syncLibrary() { return (syncing ||= doSync().finally(() => { syncing = null; })); }
async function doSync() {
  let up = 0, down = 0, total = 0, problem = '';
  try {
    // 1. wat alleen in deze browser staat (ook alles van de afgelopen dagen) naar de bibliotheek
    for (const it of await store('readonly', (s) => s.getAll())) if (!it.sid) { try { await libUp(it); up++; } catch (e) { problem = e.message; break; } }
    // 2. wat in de bibliotheek staat maar hier nog niet (bijvoorbeeld van een ander apparaat) ophalen
    const r = await fetch(libUrl('/api/lib'), { headers: libHdr() });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Bibliotheek niet bereikbaar.');
    const { items } = await r.json(); total = items.length;
    const have = new Set((await store('readonly', (s) => s.getAll())).map((i) => i.sid));
    for (const m of items) if (!have.has(m.sid)) {
      const get = async (k) => { const q = await fetch(libUrl('/api/lib/blob', { id: m.sid, kind: k }), { headers: libHdr() }); if (!q.ok) throw new Error('ophalen mislukt'); return q.blob(); };
      try { const [ai, photo, t] = await Promise.all([get('a'), get('p'), get('t')]); await store('readwrite', (s) => s.add({ date: m.date, name: m.name, mode: m.mode, rect: m.rect, from3d: m.from3d, iso: !!m.iso, glbKey: m.glbKey || undefined, glbUrl: m.glbUrl || '', sid: m.sid, ai, photo, thumb: t })); down++; } catch { /* volgende keer opnieuw */ }
    }
  } catch (e) { problem = e.message; }
  if (up || down) renderRecent();
  $('libLine').textContent = problem ? 'Bibliotheek: ' + problem : 'Bewaard in je bibliotheek: ' + total + ' tekening' + (total === 1 ? '' : 'en') + (up ? ' (net ' + up + ' toegevoegd)' : '') + '.';
}
$('libCode').textContent = libCode();
$('libOther').onclick = () => {
  const c = (prompt('Vul de bibliotheekcode van je andere apparaat in (staat daar onderaan de pagina):', '') || '').trim().toLowerCase();
  if (!c) return;
  if (!CODE_RE.test(c)) return alert('Dat is geen geldige bibliotheekcode.');
  localStorage.setItem('libcode', c); $('libCode').textContent = c; syncLibrary();
};
$('libCopy').onclick = () => navigator.clipboard?.writeText(libCode()).then(() => { $('libCopy').textContent = 'Gekopieerd'; setTimeout(() => { $('libCopy').textContent = 'Kopiëren'; }, 1500); });

// Eenmalige import van eerdere AI-tekeningen uit WaveSpeed (link met ?import=…). Gaat in deze bibliotheek.
async function importWaveSpeed(token) {
  history.replaceState(null, '', location.pathname);
  try {
    const r = await fetch('/api/lib/import?token=' + encodeURIComponent(token), { headers: libHdr() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Import mislukt.');
    await syncLibrary();
    const have = new Set((await store('readonly', (s) => s.getAll())).map((i) => i.sid));
    const todo = j.items.filter((it) => !have.has(it.sid)); let n = 0;
    for (const it of todo) {
      msg('Tekeningen uit WaveSpeed ophalen… ' + (n + 1) + ' van ' + todo.length);
      try { await addEntry(it); n++; } catch (e) { console.warn('Import overgeslagen:', it.sid, e); }
    }
    renderRecent(); syncLibrary();
    msg(n + ' tekening' + (n === 1 ? '' : 'en') + ' uit WaveSpeed toegevoegd aan je bibliotheek.');
  } catch (e) { msg(e.message, true); }
}
// Eén tekening van buiten (WaveSpeed-link) toevoegen: in deze browser én in de bibliotheek. Geeft het item terug.
async function addEntry(it) {
  const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error('ophalen mislukt (' + r.status + ')'); return r.blob(); };
  const raw = await get(it.url), mode = it.mode || ((await hasClear(raw)) ? 'omtrek' : 'lijnen');
  const photo = it.photo ? await get(it.photo) : null;
  const ai = await fillCutout(raw, mode), t = await smallThumb(ai), date = Date.parse(it.date);
  const item = { date, name: it.name || 'WaveSpeed ' + fmtWhen(date), mode, rect: [0, 0, 1, 1], from3d: false, glbKey: it.sid, glbUrl: it.glb || '', ai, photo: photo || ai, thumb: t };
  if (it.glb) { try { const g = await download(it.glb, (f) => bar(5 + 90 * f, '3D-model van ' + item.name + ' laden… ' + Math.round(f * 100) + '%')); glbMem.set(it.sid, g); await putGlb(it.sid, g); } catch { /* later via de 3D-tab opnieuw */ } finally { bar(null); } }
  const id = await store('readwrite', (s) => s.add(item));
  try { await libUp({ ...item, id }, it.sid); } catch (e) { console.warn('Nog niet in de bibliotheek:', e); } // volgende keer opnieuw
  return { ...item, id };
}
// Snelle melding bovenaan: de plant (met 3D-model) die nooit op de site is gemaakt, in één klik toevoegen.
const PLANT = { sid: 'plant-3d', date: '2026-12-01T00:05:00Z', name: 'Plant', mode: 'omtrek',
  url: 'https://d2h7xmz5gqybh9.cloudfront.net/output/202612010005-11d7be78-d7bb-48c8-a264-fce1a15e67e9.png',
  photo: 'https://d2h7xmz5gqybh9.cloudfront.net/media/images/202612010033-e54a7a58-a01d-4d4a-a5ea-a34d087213ee.png',
  glb: 'https://d2h7xmz5gqybh9.cloudfront.net/output/e87cd476-bb42-4840-86ee-85d24e952532-u1_b833126c83114cf8a675d0864665227e.glb' };
// De plant vanzelf toevoegen zolang hij niet in deze browser staat (geen voorwaarden meer); de melding bovenaan
// toont de voortgang en bij een fout een knop om het opnieuw te proberen.
const hasPlant = async () => (await store('readonly', (s) => s.getAll()).catch(() => [])).some((i) => i.sid === PLANT.sid || i.glbKey === PLANT.sid);
async function addPlant(open) {
  const say = (t) => { $('banner').hidden = false; $('bannerTxt').textContent = t; };
  $('bannerAdd').hidden = true; say('Plant met 3D-model wordt toegevoegd… (ophalen van foto, tekening en 3D-model)');
  try {
    const it = await addEntry(PLANT); renderRecent();
    say('Plant met 3D-model staat nu onderaan bij Recente tekeningen.'); setTimeout(() => { $('banner').hidden = true; }, 8000);
    if (open) { await restore(it); await make3d(null, true); }
  } catch (e) { say('Plant toevoegen mislukt: ' + e.message + '.'); $('bannerAdd').hidden = false; $('bannerAdd').textContent = 'Opnieuw proberen'; }
}
// Melding bovenaan (ook voor fouten bij het opstarten).
function banner(t) { $('banner').hidden = false; $('bannerTxt').textContent = t; }
window.addEventListener('error', (e) => /ResizeObserver/.test(e.message) || banner('Fout: ' + (e.message || 'onbekend') + '. Stuur deze tekst door.'));
window.addEventListener('unhandledrejection', (e) => banner('Fout: ' + (e.reason?.message || e.reason || 'onbekend') + '. Stuur deze tekst door.'));
async function plantBanner() {
  // niet wachten op de bibliotheek (die kan bij veel tekeningen minuten bezig zijn met uploaden): meteen kijken
  banner('Even kijken of de plant met 3D-model er al staat…');
  const t = setTimeout(() => banner('De opslag in je browser reageert niet. Sluit andere tabbladen van deze site en herlaad deze pagina.'), 8000);
  const has = await hasPlant(); clearTimeout(t);
  if (has) { banner('De plant staat onderaan bij Recente tekeningen.'); setTimeout(() => { $('banner').hidden = true; }, 5000); }
  else addPlant(new URLSearchParams(location.search).has('plant'));
}
$('bannerAdd').onclick = () => addPlant(true);
$('bannerX').onclick = () => { $('banner').hidden = true; };
async function hasClear(blob) {
  const im = await loadImage(blob), c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, 64, 64);
  const d = x.getImageData(0, 0, 64, 64).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] < 128) n++;
  return n > 40;
}
async function smallThumb(blob) {
  const im = await loadImage(blob), k = 240 / Math.max(im.width, im.height), c = document.createElement('canvas');
  c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
  const x = c.getContext('2d'); x.fillStyle = '#f1e9d2'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}
// Eenmalig: de AI-tekeningen van elf-src-duo, young-woman-driving en de plant opnieuw ophalen uit WaveSpeed, onbewerkt
// (vroeger vulde de site gaten wit). Per tekening zoekt de site de WaveSpeed-uitvoer die er precies op lijkt: op wit
// gelegd zijn de oude en de onbewerkte versie gelijk. Alleen bij een (bijna) exacte match wordt hij vervangen.
const REDO = '202612011724-ad0f2057-a190-4552-8353-f740132d9e43 202612011721-7cf79557-2b7f-45a7-b800-42e0b62ce5b7 202612011705-5e496eb3-a6ac-453b-9f39-a8f6aca17bde 202612011420-279f4c0d-6fdc-4a1c-ac72-5d1dd297c909 202612011416-77f82bfe-a538-45f0-aa0c-b4fc2d22acc6 202612011028-044b34ed-ce03-46b5-b3a8-2cc51f13d8c0 202612010933-bad4e179-dfaa-433d-a26a-d4128eb6ddfd 202612010931-5ad288bf-7e7c-4cfa-a544-9044e47360ea 202612010034-d69d7508-6e84-4328-91a9-1925ebcc29b5 202612010034-a4642b92-c42f-4288-84a6-219f2f2c5c51 202612010026-839cbe68-2e74-48df-8c81-e4d041564d68 202612010005-11d7be78-d7bb-48c8-a264-fce1a15e67e9 202612010002-8e3c2501-4e06-4c86-9c09-4e800cefc651'.split(' ').map((k) => 'https://d2h7xmz5gqybh9.cloudfront.net/output/' + k + '.png');
const REDO_NAMES = /elf|young-woman|woman-driving|plant/i;
async function sig(blob) {
  const im = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = c.height = 48;
  const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, 48, 48); x.drawImage(im, 0, 0, 48, 48);
  const d = x.getImageData(0, 0, 48, 48).data, g = new Float32Array(48 * 48); for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
  return { g, r: im.width / im.height };
}
async function redoFromWaveSpeed() {
  try { if (localStorage.getItem('redo1')) return; } catch { /* niet erg */ }
  const items = (await store('readonly', (s) => s.getAll()).catch(() => [])).filter((i) => REDO_NAMES.test(i.name || '') && i.ai);
  if (!items.length) return;
  banner('AI-tekeningen van ' + items.length + ' tekening' + (items.length === 1 ? '' : 'en') + ' opnieuw ophalen uit WaveSpeed (gaten weer doorzichtig)…');
  const cands = [];
  for (const u of REDO) { try { const r = await fetch(u); if (r.ok) { const b = await r.blob(); cands.push({ b, s: await sig(b) }); } } catch { /* overslaan */ } }
  let n = 0, fail = 0;
  for (const it of items) {
    try {
      const s = await sig(it.ai); let best = null, err = Infinity;
      for (const c of cands) { if (Math.abs(Math.log(c.s.r / s.r)) > 0.02) continue; let e = 0; for (let i = 0; i < s.g.length; i++) e += Math.abs(c.s.g[i] - s.g[i]); e /= s.g.length; if (e < err) { err = e; best = c; } }
      if (!best || err > 6) continue;
      const upd = { ...it, ai: best.b, thumb: await smallThumb(best.b) };
      await store('readwrite', (st2) => st2.put(upd)); n++;
      if (it.sid) await libUp(upd, it.sid).catch(() => { fail++; });
      if (st.activeId === it.id) await restore(upd);
    } catch (e) { console.warn('Opnieuw ophalen mislukt:', it.name, e); fail++; }
  }
  if (!fail) try { localStorage.setItem('redo1', '1'); } catch { /* niet erg */ }
  renderRecent();
  banner(n + ' AI-tekening' + (n === 1 ? '' : 'en') + ' opnieuw opgehaald uit WaveSpeed. De gaten zijn weer doorzichtig.'); setTimeout(() => { $('banner').hidden = true; }, 10000);
}
const imp = new URLSearchParams(location.search).get('import');
if (imp) importWaveSpeed(imp); else syncLibrary().catch(() => {}).finally(() => redoFromWaveSpeed().catch((e) => console.warn(e)));
plantBanner();
