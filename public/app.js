// Foto naar CAD-blok, front-end.
// 1. foto klaarmaken (verhouding + witruimte)  2. /api/convert: AI maakt lijntekening
// 3. trace.js: lijntekening -> vectoren (lagen, vulling)  4. export DXF / SVG / PNG.
import { vectorize, objectMaskR } from './trace.js';
import * as kijk from './kijk.js';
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
  loadImage(f).then((im) => { st.photo = im; st.ai = null; st.res = { paths: [], fills: [] }; $('empty').hidden = true; $('views').hidden = false; setView('photo'); refresh(); showKijk(im); });
  $('go').disabled = false;
  msg('');
}
const loadImage = (blob) => new Promise((ok, bad) => { const u = URL.createObjectURL(blob), im = new Image(); im.onload = () => ok(im); im.onerror = () => bad(new Error('Afbeelding kon niet worden geopend.')); im.src = u; });
function blockName(n) { const s = String(n || 'FOTO').replace(/\.[a-z0-9]+$/i, '').toUpperCase().replace(/[^A-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 31); return s || 'FOTO'; }

// Het AI-model tekent in vaste verhoudingen. Daarom zetten we de foto zelf in de
// dichtstbijzijnde verhouding, met witruimte eromheen in plaats van uitrekken.
function prepare(im) {
  const RS = { '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4, '3:2': 3 / 2, '2:3': 2 / 3, '16:9': 16 / 9, '9:16': 9 / 16 }, R = Object.values(RS), r = im.width / im.height;
  const t = R.reduce((a, b) => (Math.abs(Math.log(b / r)) < Math.abs(Math.log(a / r)) ? b : a));
  const pad = 1.06; // een beetje marge zodat het onderwerp los van de rand staat
  let W = im.width * pad, H = im.height * pad;
  if (W / H < t) W = H * t; else H = W / t;
  const s = Math.min(1, 8000 / Math.max(W, H)), c = document.createElement('canvas'); // volle resolutie naar de AI; alleen absurd grote foto's (> 8000 px) verkleinen
  c.width = Math.round(W * s); c.height = Math.round(H * s);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(im, (c.width - im.width * s) / 2, (c.height - im.height * s) / 2, im.width * s, im.height * s);
  st.prepared = c; // dezelfde uitsnede als de AI-tekening: voor de schuifvergelijking
  st.ratio = Object.keys(RS).find((k) => RS[k] === t); // het AI-model tekent in deze verhouding
  st.rect = [(c.width - im.width * s) / 2 / c.width, (c.height - im.height * s) / 2 / c.height, im.width * s / c.width, im.height * s / c.height]; // waar de echte foto zit (zonder witruimte)
  const enc = (q) => new Promise((ok) => c.toBlob(ok, 'image/jpeg', q));
  return enc(0.95).then((b) => (b.size > 19.5 * 1024 * 1024 ? enc(0.85) : b)); // blijft onder de 20 MB-grens van de server
}

/* ---------- AI-omzetting ---------- */
async function convert() {
  if (!st.file) return;
  if (st.needsCode && !$('code').value) return msg('Vul de toegangscode in.', true);
  $('go').disabled = true; $('busy').hidden = false; msg('');
  try {
    const photoBlob = await prepare(st.photo), fd = new FormData(); fd.append('photo', photoBlob, 'foto.jpg'); fd.append('mode', st.mode); fd.append('ratio', st.ratio);
    const ang = kijk.angles();
    if (kijk.turned()) { fd.append('yaw', ang.yaw); fd.append('pitch', ang.pitch); $('busyTxt').textContent = 'Foto draaien en tekenen… (±60 s)'; }
    const r = await fetch('/api/convert', { method: 'POST', body: fd, headers: { 'x-access-code': $('code').value || '' } });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Omzetten mislukt (' + r.status + ').'); }
    st.resultMode = st.mode;
    const aiBlob = await fillCutout(await r.blob(), st.mode); st.ai = await loadImage(aiBlob);
    // Gedraaid: de server geeft ook de gedraaide foto terug; die gebruiken we in Vergelijk (dan past hij precies).
    let shown = photoBlob; st.angle = null;
    const rot = r.headers.get('X-Rotated-Url');
    if (rot) {
      const [h, v] = (r.headers.get('X-View') || '0,0').split(',').map(Number); st.angle = { yaw: h > 180 ? h - 360 : h, pitch: v };
      try { shown = await (await fetch(rot)).blob(); const im = await loadImage(shown); st.prepared = im; st.rect = [0, 0, 1, 1]; } catch { shown = photoBlob; }
    }
    analyse(); vectorizeNow(); st.split = 0.5; setView('cmp');
    if (st.res.paths.length) { msg('Klaar' + (st.angle ? ' (kijkhoek: ' + kijk.text(st.angle) + ')' : '') + '. Controleer de lijnen en download het blok.'); saveRecent(shown, aiBlob); }
    else msg(st.resultMode.startsWith('omtrek') ? 'Er is geen onderwerp gevonden in de AI-tekening. Probeer het zonder Cutout of met een andere foto.' : 'Er kwamen geen lijnen uit de AI-tekening. Zet "Korte stukjes weglaten" lager.', true);
  } catch (e) { msg(e.message, true); }
  finally { $('go').disabled = false; $('busy').hidden = true; $('busyTxt').textContent = 'Bezig met tekenen… (±30 s)'; }
}
// Cutout: alles wat door de lijnen is ingesloten wordt wit (de AI laat dat soms doorzichtig). Kleine kiertjes in de
// omtrek worden eerst gedicht. Buiten het onderwerp blijft het doorzichtig. Geldt voor elke route.
async function fillCutout(blob, mode) {
  if (!mode.startsWith('omtrek')) return blob;
  const im = await loadImage(blob), w = im.width, h = im.height, c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
  const id = x.getImageData(0, 0, w, h), d = id.data, n = w * h, op = new Uint8Array(n);
  let clear = 0; for (let i = 0; i < n; i++) { op[i] = d[i * 4 + 3] > 64 ? 1 : 0; clear += 1 - op[i]; }
  if (clear < n * 0.01) return blob; // geen doorzichtige achtergrond: niets te doen
  const inside = objectMaskR(op, w, h, Math.max(2, Math.round(Math.max(w, h) * 0.002)));
  for (let i = 0; i < n; i++) if (inside[i] && d[i * 4 + 3] < 255) { const a = d[i * 4 + 3] / 255; for (let k = 0; k < 3; k++) d[i * 4 + k] = d[i * 4 + k] * a + 255 * (1 - a); d[i * 4 + 3] = 255; }
  x.putImageData(id, 0, 0);
  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}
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
  const cmp = st.view === 'cmp', vec = cmp || st.view === 'vec';
  const img = st.view === 'photo' ? st.photo : st.view === 'ai' ? st.ai : null;
  const iw = vec ? st.w : img?.width, ih = vec ? st.h : img?.height; $('cmp').hidden = !cmp || !iw; $('vsvg').toggleAttribute('hidden', !vec || !iw); if (!iw) return;
  const pad = Math.min(36, W * .05), s = Math.min((W - 2 * pad) / iw, (H - 2 * pad) / ih), ox = (W - iw * s) / 2, oy = (H - ih * s) / 2;
  if (img) { x.drawImage(img, ox, oy, iw * s, ih * s); return; }
  drawSvg(ox, oy, iw * s, ih * s, s, cmp);
  if (cmp) { // links van de schuif de foto, rechts de vectortekening
    const sx = Math.round((ox + iw * s * st.split) * dpr) / dpr; // op een hele schermpixel: geen naad
    const P = st.prepared, k = Math.min(iw * s / P.width, ih * s / P.height), px0 = ox + (iw * s - P.width * k) / 2, py0 = oy + (ih * s - P.height * k) / 2, [rx, ry, rw, rh] = st.rect;
    x.save(); x.beginPath(); x.rect(0, 0, sx, H); x.clip(); x.fillStyle = getComputedStyle($('stage')).backgroundColor; x.fillRect(0, 0, sx, H);
    x.drawImage(P, rx * P.width, ry * P.height, rw * P.width, rh * P.height, px0 + rx * P.width * k, py0 + ry * P.height * k, rw * P.width * k, rh * P.height * k); x.restore();
    Object.assign($('cmp').style, { left: ox + 'px', top: oy + 'px', width: iw * s + 'px', height: ih * s + 'px' });
    $('cmp').style.setProperty('--x', st.split * 100 + '%'); $('orig').hidden = !st.angle; // links staat dan de gedraaide foto
    $('handle').setAttribute('aria-valuenow', Math.round(st.split * 100));
    return;
  }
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
function setView(v) { st.view = v; document.querySelectorAll('#views button').forEach((b) => { b.setAttribute('aria-pressed', b.dataset.v === v); if (b.dataset.v !== 'photo') b.disabled = !st.ai; }); $('stage').classList.toggle('cmpv', v === 'cmp'); draw(); }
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
document.querySelectorAll('#views button').forEach((b) => (b.onclick = () => setView(b.dataset.v)));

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
/* ---------- kijkhoek ---------- */
let kijkReady = null;
function showKijk(im) {
  $('kijkBox').hidden = false;
  kijkReady ||= kijk.initKijk($('cube'), () => { $('kijkTxt').textContent = kijk.text(); }).then((ok) => {
    if (!ok) { $('cube').replaceWith(Object.assign(document.createElement('p'), { className: 'hint', textContent: 'Je browser kan het 3D-blokje niet tonen (geen WebGL). De tekening wordt recht van voren gemaakt.' })); $('kijkPre').hidden = true; }
    return ok;
  });
  kijkReady.then((ok) => ok && kijk.setPhoto(im));
}
$('kijkPre').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) kijk.set(...b.dataset.a.split(',').map(Number)); });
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
const MAX_RECENT = 12;
function db() {
  return new Promise((ok, bad) => {
    const r = indexedDB.open('foto-naar-cad', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('recent', { keyPath: 'id', autoIncrement: true });
    r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error);
  });
}
async function store(mode, fn) {
  const d = await db();
  return new Promise((ok, bad) => {
    const t = d.transaction('recent', mode), req = fn(t.objectStore('recent'));
    t.oncomplete = () => ok(req?.result); t.onerror = t.onabort = () => bad(t.error);
  });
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
    await store('readwrite', (s) => s.add({ date: Date.now(), name: st.file?.name || 'foto', mode: st.resultMode, rect: st.rect, angle: st.angle || null, photo, ai, thumb: t }));
    const keys = (await store('readonly', (s) => s.getAllKeys())).sort((a, b) => b - a);
    if (keys.length > MAX_RECENT) await store('readwrite', (s) => { for (const k of keys.slice(MAX_RECENT)) s.delete(k); });
  } catch (e) { console.warn('Recente tekening niet opgeslagen:', e); }
  renderRecent();
}
let urls = [];
async function renderRecent() {
  let list = [];
  try { list = (await store('readonly', (s) => s.getAll())).sort((a, b) => b.id - a.id); } catch { /* opslag geblokkeerd: geen geschiedenis */ }
  urls.forEach(URL.revokeObjectURL); urls = [];
  $('recentBox').hidden = !list.length;
  $('recent').replaceChildren(...list.map((it) => {
    const card = document.createElement('div'), open = document.createElement('button'), del = document.createElement('button'), img = new Image(), u = URL.createObjectURL(it.thumb);
    urls.push(u); img.src = u; img.alt = '';
    const when = new Date(it.date).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + (it.angle ? ' · ' + kijk.text(it.angle) : '');
    card.className = 'card'; open.type = del.type = 'button'; open.className = 'open'; del.className = 'del';
    open.append(img, Object.assign(document.createElement('span'), { className: 't', textContent: it.name }), Object.assign(document.createElement('small'), { textContent: when }));
    open.setAttribute('aria-label', 'Terugzetten: ' + it.name + ', ' + when); open.onclick = () => restore(it);
    del.textContent = '×'; del.setAttribute('aria-label', 'Verwijder ' + it.name); del.onclick = async () => { try { await store('readwrite', (s) => s.delete(it.id)); } catch { /* niets */ } renderRecent(); };
    card.append(open, del); return card;
  }));
}
async function restore(it) {
  try {
    const [ph, ai] = await Promise.all([loadImage(it.photo), loadImage(it.ai)]);
    st.file = new File([it.photo], it.name, { type: it.photo.type || 'image/jpeg' });
    st.photo = st.prepared = ph; st.ai = ai; st.resultMode = it.mode; st.rect = it.rect || [0, 0, 1, 1]; st.angle = it.angle || null;
    $('fileLbl').textContent = it.name; $('bname').value = blockName(it.name);
    $('detailed').checked = it.mode === 'detail' || it.mode === 'omtrekdetail'; $('cutout').checked = it.mode.startsWith('omtrek'); pickMode();
    $('empty').hidden = true; $('views').hidden = false; $('go').disabled = false;
    analyse(); vectorizeNow(); st.split = 0.5; setView('cmp');
    msg('Teruggezet uit je recente tekeningen.');
    $('stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch { msg('Deze tekening kon niet worden teruggezet.', true); }
}
$('wis').onclick = async () => {
  if (!confirm('Alle recente tekeningen wissen?')) return;
  try { await store('readwrite', (s) => s.clear()); } catch { /* niets */ }
  renderRecent();
};
renderRecent();
