// Foto naar CAD-blok: front-end.
// 1. foto -> /api/convert (AI maakt lijntekening)  2. lijntekening -> middellijnen
// (drempel, verdunnen, volgen)  3. gladmaken  4. export DXF-blok / SVG / PNG.
{
const $ = (id) => document.getElementById(id);
const MAXD = 1600;
const HINTS = {
  standaard: 'Strakke hoofdlijnen, zonder textuur. Goed voor gevels, objecten en mensen.',
  detail: 'Meer lijnen: textuur, voegen, bladeren en plooien.',
  uitsnede: 'Alleen het hoofdonderwerp als gesloten contour, zonder achtergrond.',
};
const st = { file: null, photo: null, ai: null, w: 0, h: 0, ink: null, paths: [], mode: 'standaard', resultMode: 'standaard', view: 'vec', needsCode: false };

fetch('/api/config').then((r) => r.json()).then((c) => { st.needsCode = c.needsCode; $('codeRow').hidden = !c.needsCode; }).catch(() => {});

/* ---------- foto kiezen ---------- */
function pickFile(f) {
  if (!f) return;
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return msg('Kies een PNG- of JPG-bestand.', true);
  if (f.size > 10 * 1024 * 1024) return msg('Deze foto is groter dan 10 MB.', true);
  st.file = f;
  $('fileLbl').textContent = f.name;
  $('bname').value = blockName(f.name);
  loadImage(f).then((im) => { st.photo = im; st.ai = null; st.paths = []; setView('photo'); $('empty').hidden = true; $('views').hidden = false; refresh(); });
  $('go').disabled = false;
  msg('');
}
const loadImage = (blob) => new Promise((ok, bad) => { const u = URL.createObjectURL(blob), im = new Image(); im.onload = () => ok(im); im.onerror = () => bad(new Error('Afbeelding kon niet worden geopend.')); im.src = u; });
function blockName(n) { const s = String(n || 'FOTO').replace(/\.[a-z0-9]+$/i, '').toUpperCase().replace(/[^A-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 31); return s || 'FOTO'; }

/* ---------- AI-omzetting ---------- */
async function convert() {
  if (!st.file) return;
  if (st.needsCode && !$('code').value) return msg('Vul de toegangscode in.', true);
  $('go').disabled = true; $('busy').hidden = false; msg('');
  try {
    const fd = new FormData(); fd.append('photo', st.file); fd.append('mode', st.mode);
    const r = await fetch('/api/convert', { method: 'POST', body: fd, headers: { 'x-access-code': $('code').value || '' } });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Omzetten mislukt (' + r.status + ').'); }
    const im = await loadImage(await r.blob());
    st.ai = im; st.resultMode = st.mode;
    analyse(); vectorize(); setView('vec');
    msg('Klaar. Controleer de lijnen en download het blok.');
  } catch (e) { msg(e.message, true); }
  finally { $('go').disabled = false; $('busy').hidden = true; }
}

/* ---------- lijntekening naar middellijnen ---------- */
function analyse() {
  const src = st.ai, s = Math.min(1, MAXD / Math.max(src.width, src.height));
  const w = Math.round(src.width * s), h = Math.round(src.height * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(src, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, ink = new Uint8Array(w * h), t = st.resultMode === 'uitsnede' ? 128 : 165;
  for (let i = 0, j = 0; i < ink.length; i++, j += 4) ink[i] = (.299 * d[j] + .587 * d[j + 1] + .114 * d[j + 2]) < t ? 1 : 0;
  Object.assign(st, { w, h, ink });
}
function vectorize() {
  if (!st.ink) return;
  const { w, h } = st, minl = +$('minlen').value, sm = +$('smooth').value;
  let E = st.ink.slice();
  if (st.resultMode === 'uitsnede') { // alleen de rand van de vlakken
    const b = E; E = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (b[i] && (!b[i - 1] || !b[i + 1] || !b[i - w] || !b[i + w])) E[i] = 1; }
  }
  thin(E, w, h);
  const big = Math.max(w, h) * .05;
  st.paths = trace(E, w, h).filter((p) => p.length > 1 && plen(p) >= Math.max(3, minl)).map((p) => {
    const closed = p.length > 3 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1];
    let q = rdp(p, .6 + sm * .4);
    q = smoothKeepCorners(q, closed, Math.round(sm));
    q = rdp(q, .25);
    return { pts: q, closed, layer: st.resultMode === 'uitsnede' ? 'CONTOUR' : plen(p) >= big ? 'HOOFDLIJNEN' : 'DETAILS' };
  });
  refresh();
}
function thin(E, w, h) {
  for (let x = 0; x < w; x++) { E[x] = 0; E[(h - 1) * w + x] = 0; } for (let y = 0; y < h; y++) { E[y * w] = 0; E[y * w + w - 1] = 0; }
  let pts = []; for (let i = 0; i < E.length; i++) if (E[i]) pts.push(i);
  for (let it = 0, ch = true; ch && it < 60; it++) {
    ch = false;
    for (let step = 0; step < 2; step++) {
      const del = [];
      for (const p of pts) {
        if (!E[p]) continue;
        const P = [E[p - w], E[p - w + 1], E[p + 1], E[p + w + 1], E[p + w], E[p + w - 1], E[p - 1], E[p - w - 1]];
        const B = P[0] + P[1] + P[2] + P[3] + P[4] + P[5] + P[6] + P[7]; if (B < 2 || B > 6) continue;
        let A = 0; for (let k = 0; k < 8; k++) if (!P[k] && P[(k + 1) % 8]) A++; if (A !== 1) continue;
        if (step === 0 ? (P[0] * P[2] * P[4] === 0 && P[2] * P[4] * P[6] === 0) : (P[0] * P[2] * P[6] === 0 && P[0] * P[4] * P[6] === 0)) del.push(p);
      }
      for (const p of del) E[p] = 0; if (del.length) ch = true;
    }
    pts = pts.filter((p) => E[p]);
  }
}
function trace(E, w) {
  const N = [-w, 1, w, -1, -w + 1, w + 1, w - 1, -w - 1], vis = new Uint8Array(E.length), paths = [];
  const deg = (i) => { let d = 0; for (const o of N) d += E[i + o]; return d; };
  const walk = (s) => {
    const p = [s]; vis[s] = 1; let c = s;
    for (;;) { let nx = -1; for (const o of N) { const q = c + o; if (E[q] && !vis[q]) { nx = q; break; } } if (nx < 0) break; vis[nx] = 1; p.push(nx); c = nx; }
    if (p.length > 3) for (const o of N) if (c + o === s) { p.push(s); break; }
    return p.map((i) => [i % w, (i / w) | 0]);
  };
  const list = []; for (let i = 0; i < E.length; i++) if (E[i]) list.push(i);
  for (const i of list) if (!vis[i] && deg(i) === 1) paths.push(walk(i));
  for (const i of list) if (!vis[i]) paths.push(walk(i));
  return paths;
}
function rdp(p, eps) {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1; const stk = [[0, p.length - 1]];
  while (stk.length) {
    const [a, b] = stk.pop(), [ax, ay] = p[a], [bx, by] = p[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy); let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) { const d = L > 1e-9 ? Math.abs(dy * p[i][0] - dx * p[i][1] + bx * ay - by * ax) / L : Math.hypot(p[i][0] - ax, p[i][1] - ay); if (d > md) { md = d; mi = i; } }
    if (md > eps && mi > 0) { keep[mi] = 1; stk.push([a, mi], [mi, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
function chaikin(p, closed) {
  if (p.length < 3) return p;
  const o = closed ? [] : [p[0]], n = p.length - 1;
  for (let i = 0; i < n; i++) { const [ax, ay] = p[i], [bx, by] = p[i + 1]; o.push([.75 * ax + .25 * bx, .75 * ay + .25 * by], [.25 * ax + .75 * bx, .25 * ay + .75 * by]); }
  if (closed) o.push(o[0]); else o.push(p[n]);
  return o;
}
// Gladmaken zonder hoeken weg te ronden: knip bij scherpe knikken (> 35°)
// en maak alleen de stukken daartussen vloeiend.
function smoothKeepCorners(p, closed, iters) {
  if (!iters || p.length < 3) return p;
  const n = p.length, corner = (i) => {
    const a = p[i - 1] || (closed ? p[n - 2] : null), b = p[i], c = p[i + 1] || (closed ? p[1] : null);
    if (!a || !c) return true;
    const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]], lu = Math.hypot(...u), lv = Math.hypot(...v);
    if (!lu || !lv) return false;
    return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) > .61;
  };
  const cuts = [0]; for (let i = 1; i < n - 1; i++) if (corner(i)) cuts.push(i); cuts.push(n - 1);
  const loopSmooth = closed && cuts.length === 2 && !corner(0);
  if (loopSmooth) { let q = p; for (let k = 0; k < iters; k++) q = chaikin(q, true); return q; }
  const out = [p[0]];
  for (let s = 0; s < cuts.length - 1; s++) {
    let seg = p.slice(cuts[s], cuts[s + 1] + 1);
    for (let k = 0; k < iters; k++) seg = chaikin(seg, false);
    out.push(...seg.slice(1));
  }
  return out;
}
function plen(p) { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return l; }
function bounds() {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { pts } of st.paths) for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return x0 === Infinity ? [0, 0, st.w, st.h] : [x0, y0, x1, y1];
}

/* ---------- tekenen ---------- */
const cv = $('cv');
function draw() {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1; if (!r.width) return;
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
  const x = cv.getContext('2d'), ink = getComputedStyle(document.body).color, W = r.width, H = r.height;
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.strokeStyle = ink; x.globalAlpha = .08; x.lineWidth = 1; x.beginPath();
  for (let g = .5; g < W; g += 24) { x.moveTo(g, 0); x.lineTo(g, H); } for (let g = .5; g < H; g += 24) { x.moveTo(0, g); x.lineTo(W, g); } x.stroke(); x.globalAlpha = 1;
  const img = st.view === 'photo' ? st.photo : st.view === 'ai' ? st.ai : null;
  const iw = st.view === 'vec' ? st.w : img?.width, ih = st.view === 'vec' ? st.h : img?.height; if (!iw) return;
  const pad = Math.min(36, W * .05), s = Math.min((W - 2 * pad) / iw, (H - 2 * pad) / ih), ox = (W - iw * s) / 2, oy = (H - ih * s) / 2;
  if (img) { x.drawImage(img, ox, oy, iw * s, ih * s); return; }
  x.lineJoin = x.lineCap = 'round';
  for (const layer of ['HOOFDLIJNEN', 'DETAILS', 'CONTOUR']) {
    x.strokeStyle = ink; x.globalAlpha = layer === 'DETAILS' ? .6 : 1; x.lineWidth = layer === 'DETAILS' ? .8 : 1.2; x.beginPath();
    for (const p of st.paths) if (p.layer === layer) { const q = p.pts; x.moveTo(ox + q[0][0] * s, oy + q[0][1] * s); for (let i = 1; i < q.length; i++) x.lineTo(ox + q[i][0] * s, oy + q[i][1] * s); }
    x.stroke();
  }
  x.globalAlpha = 1;
  const [bx, by] = basePx(), px = ox + bx * s, py = oy + by * s;
  x.strokeStyle = '#e0352b'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(px - 9, py); x.lineTo(px + 9, py); x.moveTo(px, py - 9); x.lineTo(px, py + 9); x.stroke(); x.beginPath(); x.arc(px, py, 4, 0, 7); x.stroke();
}
const ro = new ResizeObserver(draw); ro.observe(cv);
function basePx() { const [x0, y0, x1, y1] = bounds(), b = $('base').value; return b === 'bl' ? [x0, y1] : b === 'bc' ? [(x0 + x1) / 2, y1] : [(x0 + x1) / 2, (y0 + y1) / 2]; }
function scale() { const [x0, , x1] = bounds(), v = parseFloat(String($('bw').value).replace(',', '.')); return (v > 0 ? v : 1000) / Math.max(1, x1 - x0); }
const fmt = (n) => n.toLocaleString('nl-NL', { maximumFractionDigits: 1 });
function refresh() {
  $('minlenOut').textContent = $('minlen').value + ' px'; $('smoothOut').textContent = $('smooth').value;
  const has = st.paths.length > 0;['dDxf', 'dSvg', 'dPng'].forEach((id) => { $(id).disabled = !has; });
  if (has) {
    const [x0, y0, x1, y1] = bounds(), sc = scale(), u = $('unit').value, cnt = (l) => st.paths.filter((p) => p.layer === l).length;
    $('stats').textContent = st.resultMode === 'uitsnede' ? fmt(cnt('CONTOUR')) + ' contouren' : fmt(cnt('HOOFDLIJNEN')) + ' hoofdlijnen · ' + fmt(cnt('DETAILS')) + ' details';
    $('stats').textContent += ' · ' + fmt((x1 - x0) * sc) + ' × ' + fmt((y1 - y0) * sc) + ' ' + u;
  } else $('stats').textContent = st.ai ? 'Geen lijnen over. Zet "Korte stukjes weglaten" lager.' : 'Nog geen lijnen.';
  draw();
}
function setView(v) { st.view = v; document.querySelectorAll('#views button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v)); document.querySelector('#views [data-v=ai]').disabled = !st.ai; document.querySelector('#views [data-v=vec]').disabled = !st.ai; draw(); }
function msg(t, bad) { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; }

/* ---------- export ---------- */
const n3 = (v) => { const s = v.toFixed(3); return s.includes('.') ? s.replace(/\.?0+$/, '') : s; };
function makeDxf() {
  const name = blockName($('bname').value), sc = scale(), [bx, by] = basePx(), u = { mm: 4, cm: 5, m: 6 }[$('unit').value], [x0, y0, x1, y1] = bounds();
  const X = (x) => n3((x - bx) * sc), Y = (y) => n3((by - y) * sc), o = [], L = (...a) => { for (const v of a) o.push(String(v)); };
  const layers = ['0', 'FOTO_BLOK', 'HOOFDLIJNEN', 'DETAILS', 'CONTOUR'], colors = { HOOFDLIJNEN: 7, DETAILS: 8, CONTOUR: 7, FOTO_BLOK: 7, '0': 7 };
  L(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, u, 9, '$EXTMIN', 10, X(x0), 20, Y(y1), 30, 0, 9, '$EXTMAX', 10, X(x1), 20, Y(y0), 30, 0, 0, 'ENDSEC');
  L(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, '0.0', 0, 'ENDTAB', 0, 'TABLE', 2, 'LAYER', 70, layers.length);
  for (const l of layers) L(0, 'LAYER', 2, l, 70, 0, 62, colors[l], 6, 'CONTINUOUS');
  L(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 8, '0', 2, name, 70, 0, 10, 0, 20, 0, 30, 0, 3, name, 1, '');
  for (const { pts, closed, layer } of st.paths) {
    const q = closed ? pts.slice(0, -1) : pts;
    L(0, 'POLYLINE', 8, layer, 66, 1, 10, 0, 20, 0, 30, 0, 70, closed ? 1 : 0);
    for (const [x, y] of q) L(0, 'VERTEX', 8, layer, 10, X(x), 20, Y(y), 30, 0);
    L(0, 'SEQEND', 8, layer);
  }
  L(0, 'ENDBLK', 8, '0', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES', 0, 'INSERT', 8, 'FOTO_BLOK', 2, name, 10, 0, 20, 0, 30, 0, 0, 'ENDSEC', 0, 'EOF');
  return o.join('\r\n') + '\r\n';
}
// SVG met echte curves: Catmull-Rom door de punten, als kubische Béziers.
function curve(p, closed) {
  const q = closed ? p.slice(0, -1) : p, n = q.length, f = (v) => +v.toFixed(2);
  if (n < 3) return 'M' + p.map(([x, y]) => f(x) + ' ' + f(y)).join('L');
  const at = (i) => closed ? q[(i + n) % n] : q[Math.max(0, Math.min(n - 1, i))];
  let d = 'M' + f(q[0][0]) + ' ' + f(q[0][1]);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    d += 'C' + [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]].map(f).join(' ');
  }
  return d + (closed ? 'Z' : '');
}
function makeSvg() {
  const [x0, y0, x1, y1] = bounds(), u = $('unit').value, sc = scale(), m = 4, vw = x1 - x0 + 2 * m, vh = y1 - y0 + 2 * m;
  const fill = st.resultMode === 'uitsnede';
  const g = ['HOOFDLIJNEN', 'DETAILS', 'CONTOUR'].map((l) => {
    const d = st.paths.filter((p) => p.layer === l).map((p) => curve(p.pts, p.closed)).join('');
    return d ? '<g id="' + l + '"><path d="' + d + '" fill="' + (fill ? '#000' : 'none') + '" fill-rule="evenodd" stroke="#000" stroke-width="' + (l === 'DETAILS' ? .7 : 1) + '" stroke-linecap="round" stroke-linejoin="round"/></g>' : '';
  }).join('');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="' + n3(vw * sc) + u + '" height="' + n3(vh * sc) + u + '" viewBox="' + (x0 - m) + ' ' + (y0 - m) + ' ' + vw + ' ' + vh + '">' + g + '</svg>\n';
}
function makePng() {
  const [x0, y0, x1, y1] = bounds(), k = 2, m = 6, c = document.createElement('canvas');
  c.width = Math.ceil((x1 - x0 + 2 * m) * k); c.height = Math.ceil((y1 - y0 + 2 * m) * k);
  const x = c.getContext('2d'); x.translate((m - x0) * k, (m - y0) * k); x.scale(k, k);
  x.strokeStyle = '#000'; x.lineWidth = 1.2; x.lineCap = x.lineJoin = 'round';
  const p2 = new Path2D(st.paths.map((p) => curve(p.pts, p.closed)).join(''));
  if (st.resultMode === 'uitsnede') { x.fillStyle = '#000'; x.fill(p2, 'evenodd'); }
  x.stroke(p2);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
function save(name, blob) { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }
$('dDxf').onclick = () => save(blockName($('bname').value) + '.dxf', new Blob([makeDxf()], { type: 'application/dxf' }));
$('dSvg').onclick = () => save(blockName($('bname').value) + '.svg', new Blob([makeSvg()], { type: 'image/svg+xml' }));
$('dPng').onclick = async () => save(blockName($('bname').value) + '.png', await makePng());

/* ---------- bediening ---------- */
let t = 0;
['minlen', 'smooth'].forEach((id) => $(id).addEventListener('input', () => { refresh(); clearTimeout(t); t = setTimeout(vectorize, 80); }));
['bw', 'unit', 'base'].forEach((id) => $(id).addEventListener('input', refresh));
document.querySelectorAll('.seg button').forEach((b) => b.onclick = () => { st.mode = b.dataset.m; document.querySelectorAll('.seg button').forEach((o) => o.setAttribute('aria-pressed', o === b)); $('modeHint').textContent = HINTS[st.mode]; });
document.querySelectorAll('#views button').forEach((b) => b.onclick = () => setView(b.dataset.v));
$('modeHint').textContent = HINTS.standaard;
$('file').addEventListener('change', (e) => pickFile(e.target.files[0]));
$('go').onclick = convert;
const stg = $('stage');
stg.addEventListener('dragover', (e) => { e.preventDefault(); stg.classList.add('drag'); });
stg.addEventListener('dragleave', () => stg.classList.remove('drag'));
stg.addEventListener('drop', (e) => { e.preventDefault(); stg.classList.remove('drag'); pickFile(e.dataTransfer.files[0]); });
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', draw);
refresh();
// Alleen voor tests: window.__st
window.__st = st;
}
