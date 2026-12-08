// Gratis packs op /packs: per pack 5 figuren, elk in 5 stijlen. Bestanden: /packs/free/<pack>-<n>-<stijl>.png (+ .webp klein),
// de originele foto als <pack>-<n>-foto.webp. Vergelijk-schuif: foto links, stijl rechts. Vector: de AI-lijntekening gaat door
// dezelfde vectortekenaar als de vectortool (trace.js), met de Detail-schuif, en is te exporteren als DXF, SVG of PNG.
import { vectorize } from './trace.js';

const FREE = [
  ['campus', 'Campus & study life', ['Student with laptop on a bench', 'Student on a bike', 'Student carrying a model', 'Two students talking', 'Student reading on steps']],
  ['plaza', 'Urban plaza', ['Café table for two', 'Market stall', 'Kids playing football', 'Woman with groceries', 'Man walking his dog']],
  ['groen', 'Green & water', ['Picnic for two', 'Jogger', 'Rowing boat', 'Sitting on a jetty', 'Tree and shrub']],
];
const ST = [['vector', 'Vector'], ['gouache', 'Gouache'], ['retro', 'Retro'], ['editorial', 'Editorial'], ['aquarel', 'Watercolour']];
// Zelfde lagen en diktes als de vectortool: [lijndikte DXF (1/100 mm), dikte op scherm, ACI-kleur, kleur]
const LAYERS = { OMTREK: [18, 1, 7, '#000'], LIJNEN: [5, 0.35, 8, '#222'], VULLING: [-3, 0, 7], FOTO_BLOK: [-3, 0, 7] };
const MM_PER_PX = 2; // ongeveer ware grootte: een staande figuur van ~850 px wordt ~1,7 m

const src = (k, n, s, big) => `/packs/free/${k}-${n}-${s}.${s === 'foto' ? 'webp' : big ? 'png' : 'webp'}`;
const $ = (id) => document.getElementById(id), fp = $('fp');
let cur = null, fig = 1, sty = 'gouache', split = 0.5, vec = null, token = 0;

// Kaarten: twee figuren boven, drie onder, even hoog; om de paar seconden springen ze samen naar de volgende stijl.
$('freePacks').innerHTML = FREE.map(([k, n], i) => `<button class="card fcard" type="button" data-i="${i}" data-k="${k}"><div class="strip">${[[1, 2], [3, 4, 5]].map((r) => `<div class="row">${r.map((j) => `<img src="${src(k, j, 'gouache')}" data-n="${j}" alt="" loading="lazy">`).join('')}</div>`).join('')}</div><span class="tag" style="align-self:flex-start;margin-top:8px">Free · 5 figures · 5 styles</span><h3>${n}</h3></button>`).join('');
{
  const order = ['gouache', 'retro', 'editorial', 'aquarel', 'vector'];
  for (const [k] of FREE) for (const s of order) for (let j = 1; j <= 5; j++) new Image().src = src(k, j, s); // vooraf laden: wisselen zonder flitsen
  let si = 0;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setInterval(() => {
    si = (si + 1) % order.length;
    document.querySelectorAll('.fcard').forEach((c) => c.querySelectorAll('img').forEach((im) => { im.src = src(c.dataset.k, im.dataset.n, order[si]); }));
  }, 2500);
}

const load = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = u; });
const label = () => ST.find((x) => x[0] === sty)[1];

function draw() {
  const [k, n, names] = FREE[cur];
  $('fpName').textContent = n;
  $('fpFigs').innerHTML = names.map((t, j) => `<button class="fig" type="button" data-n="${j + 1}" aria-pressed="${fig === j + 1}" title="${t}" aria-label="${t}"><img src="${src(k, j + 1, sty)}" alt=""></button>`).join('');
  $('fpStyles').innerHTML = ST.map(([s, l]) => `<button class="pill" type="button" data-s="${s}" aria-pressed="${sty === s}">${l}</button>`).join('');
  $('fpInfo').textContent = names[fig - 1] + ' · ' + label();
  $('fpStyleTag').textContent = label();
  const isVec = sty === 'vector';
  $('fpDetail').hidden = $('fpVecOut').hidden = !isVec; $('fpGet').hidden = isVec;
  $('fpPhoto').src = src(k, fig, 'foto'); $('fpPhoto').alt = names[fig - 1] + ', original photo';
  $('fpGet').href = src(k, fig, sty, true); $('fpGet').download = `tracepaper-${k}-${fig}-${sty}.png`;
  $('fpImg').hidden = isVec; $('fpSvg').style.display = isVec ? 'block' : 'none';
  if (!isVec) { $('fpImg').src = src(k, fig, sty, true); $('fpImg').alt = names[fig - 1] + ', ' + label(); }
  const t = ++token;
  load(src(k, fig, 'foto')).then((im) => { if (t === token) { $('cmp').dataset.w = im.naturalWidth; $('cmp').dataset.h = im.naturalHeight; fit(); } }).catch(() => {});
  if (isVec) loadVector(k, fig, t); else vec = null;
  setSplit(split);
}

// ---------- vector: de AI-lijntekening overtrekken (zelfde stappen als de vectortool) ----------
async function loadVector(k, n, t) {
  $('fpSvg').innerHTML = ''; ['dDxf', 'dSvg', 'dPng'].forEach((id) => { $(id).disabled = true; }); $('fpStats').textContent = 'Drawing vectors…';
  const im = await load(src(k, n, 'vector', true)); if (t !== token) return;
  const w = im.naturalWidth, h = im.naturalHeight, c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
  const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h), a = new Uint8Array(w * h);
  let clear = 0, solid = 0, light = 0;
  for (let i = 0, j = 0; i < g.length; i++, j += 4) { const al = d[j + 3] / 255; g[i] = al * (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) + (1 - al) * 255; a[i] = d[j + 3] > 128 ? 1 : 0; clear += 1 - a[i]; }
  for (let i = 0; i < g.length; i++) if (a[i]) { solid++; if (g[i] > 200) light++; }
  vec = { w, h, gray: g, alpha: clear > g.length * 0.01 && light > solid * 0.35 ? a : null, res: null, name: `${k}-${n}` };
  trace();
}
function trace() {
  if (!vec) return;
  const p = +$('minlen').value / 100; // zelfde Detail-schuif als de vectortool: 100% houdt alles, 0% alleen de omtrek
  $('minlenOut').textContent = $('minlen').value + '%';
  vec.res = vectorize(vec.gray, vec.w, vec.h, { alpha: vec.alpha, mode: 'omtrek', minlen: 60 * (1 - p) ** 2, smooth: 2 });
  if (!p) vec.res.paths = vec.res.paths.filter((q) => q.layer !== 'LIJNEN');
  const svg = $('fpSvg'); svg.setAttribute('viewBox', `0 0 ${vec.w} ${vec.h}`);
  svg.innerHTML = layersSvg(true);
  const cnt = {}; for (const q of vec.res.paths) cnt[q.layer] = (cnt[q.layer] || 0) + 1;
  $('fpStats').textContent = (cnt.OMTREK || 0) + ' outlines · ' + (cnt.LIJNEN || 0) + ' lines';
  ['dDxf', 'dSvg', 'dPng'].forEach((id) => { $(id).disabled = false; });
}
const open = (pts, closed) => (closed && pts.length > 2 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1] ? pts.slice(0, -1) : pts);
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
function layersSvg(screen) {
  const r = vec.res; let s = r.fills.length ? `<g id="VULLING"><path d="${r.fills.map((f) => curve(f.pts, true)).join('')}" fill="#fff" fill-rule="evenodd"/></g>` : '';
  for (const L of ['LIJNEN', 'OMTREK']) {
    const d = r.paths.filter((p) => p.layer === L).map((p) => curve(p.pts, p.closed)).join('');
    if (d) s += `<g id="${L}"><path d="${d}" fill="none" stroke="${LAYERS[L][3]}" stroke-width="${screen && L === 'OMTREK' ? 1.2 : LAYERS[L][1]}" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  }
  return s;
}
function save(name, blob) { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }
$('dSvg').onclick = () => {
  const w = vec.w, h = vec.h, n3 = (v) => +v.toFixed(3);
  save(`tracepaper-${vec.name}-vector.svg`, new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${n3(w * MM_PER_PX)}mm" height="${n3(h * MM_PER_PX)}mm" viewBox="0 0 ${w} ${h}">${layersSvg(false)}</svg>\n`], { type: 'image/svg+xml' }));
};
$('dPng').onclick = () => {
  const k = 2, c = document.createElement('canvas'); c.width = vec.w * k; c.height = vec.h * k;
  const x = c.getContext('2d'); x.scale(k, k); x.lineCap = x.lineJoin = 'round';
  const P = (list, cl) => new Path2D(list.map((p) => curve(p.pts, cl || p.closed)).join(''));
  x.fillStyle = '#fff'; x.fill(P(vec.res.fills, true), 'evenodd');
  for (const [L, wpx, col] of [['LIJNEN', 0.7, '#222'], ['OMTREK', 2, '#000']]) { const ps = vec.res.paths.filter((p) => p.layer === L); if (ps.length) { x.lineWidth = wpx / k; x.strokeStyle = col; x.stroke(P(ps)); } }
  c.toBlob((b) => save(`tracepaper-${vec.name}-vector.png`, b), 'image/png');
};
$('dDxf').onclick = async () => {
  const { DxfWriter, Units, LWPolylineFlags, HatchBoundaryPaths, HatchPolylineBoundary, HatchPredefinedPatterns, pattern, vertex, point3d } = await import('./vendor/dxf.mjs');
  const r = vec.res, name = vec.name.toUpperCase().replace(/[^A-Z0-9_-]/g, '_'), dxf = new DxfWriter();
  let x0 = 1e9, x1 = -1e9, y1 = -1e9; for (const p of r.paths) for (const [x, y] of p.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const bx = (x0 + x1) / 2, T = ([x, y]) => [(x - bx) * MM_PER_PX, (y1 - y) * MM_PER_PX]; // basispunt: midden onder
  dxf.setUnits(Units.Millimeters);
  const used = new Set(['FOTO_BLOK', ...r.paths.map((p) => p.layer), ...(r.fills.length ? ['VULLING'] : [])]);
  for (const L of used) dxf.addLayer(L, LAYERS[L][2], 'Continuous');
  const b = dxf.addBlock(name);
  if (r.fills.length) { const bp = new HatchBoundaryPaths(); for (const f of r.fills) bp.addPolylineBoundary(new HatchPolylineBoundary(open(f.pts, true).map((p) => vertex(...T(p))))); b.addHatch(bp, pattern({ name: HatchPredefinedPatterns.SOLID }), { layerName: 'VULLING', trueColor: '16777215' }); }
  for (const p of r.paths) b.addLWPolyline(open(p.pts, p.closed).map((q) => ({ point: { x: T(q)[0], y: T(q)[1] } })), { flags: p.closed ? LWPolylineFlags.Closed : LWPolylineFlags.None, layerName: p.layer });
  dxf.addInsert(name, point3d(0, 0, 0), { layerName: 'FOTO_BLOK' });
  let s = dxf.stringify();
  for (const L of used) s = s.replace(new RegExp('(AcDbLayerTableRecord\\r?\\n2\\r?\\n' + L + '\\r?\\n(?:.*\\r?\\n){6}370\\r?\\n)[-0-9]+'), '$1' + LAYERS[L][0]);
  save(`tracepaper-${vec.name}.dxf`, new Blob([s], { type: 'application/dxf' }));
};
let tm; $('minlen').addEventListener('input', () => { $('minlenOut').textContent = $('minlen').value + '%'; clearTimeout(tm); tm = setTimeout(trace, 60); });

// ---------- vergelijk-schuif: foto links, gekozen stijl rechts ----------
function fit() {
  const c = $('cmp'), v = c.parentElement, w = +c.dataset.w || 1, h = +c.dataset.h || 1, cs = getComputedStyle(v);
  const aw = v.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), ah = v.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const s = Math.min(aw / w, ah / h); c.style.width = w * s + 'px'; c.style.height = h * s + 'px';
}
new ResizeObserver(() => { if (!fp.hidden) fit(); }).observe($('fpView'));
function setSplit(f) { split = Math.min(1, Math.max(0, f)); $('fpRes').style.clipPath = `inset(0 0 0 ${split * 100}%)`; $('handle').style.left = split * 100 + '%'; $('handle').setAttribute('aria-valuenow', Math.round(split * 100)); }
const at = (e) => { const r = $('cmp').getBoundingClientRect(); setSplit((e.clientX - r.left) / r.width); };
$('fpView').addEventListener('pointerdown', (e) => { if (e.button > 0) return; e.preventDefault(); $('fpView').setPointerCapture(e.pointerId); $('fpView').classList.add('dragging'); at(e); $('handle').focus({ preventScroll: true }); });
$('fpView').addEventListener('pointermove', (e) => { if ($('fpView').classList.contains('dragging')) at(e); });
['pointerup', 'pointercancel'].forEach((t) => $('fpView').addEventListener(t, () => $('fpView').classList.remove('dragging')));
$('handle').addEventListener('keydown', (e) => {
  const d = { ArrowLeft: -0.05, ArrowDown: -0.05, ArrowRight: 0.05, ArrowUp: 0.05 }[e.key];
  if (d) setSplit(split + d); else if (e.key === 'Home') setSplit(0); else if (e.key === 'End') setSplit(1); else return;
  e.preventDefault();
});

$('freePacks').onclick = (e) => { const b = e.target.closest('.fcard'); if (!b) return; cur = +b.dataset.i; fig = 1; split = 0.5; fp.hidden = false; draw(); fp.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
$('fpFigs').onclick = (e) => { const b = e.target.closest('.fig'); if (b) { fig = +b.dataset.n; draw(); } };
$('fpStyles').onclick = (e) => { const b = e.target.closest('.pill'); if (b) { sty = b.dataset.s; draw(); } };
$('fpClose').onclick = () => { fp.hidden = true; };
