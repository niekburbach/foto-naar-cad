// Gouachefilter: maakt van een (uitgeknipte) foto een platte gouache-illustratie.
// Vlakke kleurvlakken, gedempte kleuren met behoud van rode/roze accenten, geen omlijning,
// lichte penseel- en papierkorrel. Doorzichtige delen blijven doorzichtig (ook gaten).
// Alles gebeurt in de browser; geen AI, geen kosten.

export const DEFAULTS = { colors: 8, merge: 14, simplify: 4, clean: 6, shade: 50, mute: 45, accent: 70, warm: 40, texture: 50, grain: 40, edge: 40, seed: 7 };

export function gouache(src, opt = {}) {
  const o = { ...DEFAULTS, ...opt };
  const { width: w, height: h, data } = src, N = w * h;
  const unit = Math.max(w, h) / 800; // schaal: instellingen voelen gelijk bij elk formaat

  // 1. Doorzichtig of niet?
  const solid = new Uint8Array(N);
  for (let i = 0; i < N; i++) solid[i] = data[i * 4 + 3] >= 128 ? 1 : 0;
  removeSpecks(solid, w, h, Math.round(30 * unit * unit), 1); // losse pixels van de uitsnede weg
  removeSpecks(solid, w, h, Math.round(6 * unit * unit), 0); // piepkleine gaatjes (ruis) dicht, echte gaten blijven

  // 2. Naar Lab-kleuren.
  const L = new Float32Array(N), A = new Float32Array(N), B = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const [l, a, b] = rgb2lab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    L[i] = l; A[i] = a; B[i] = b;
  }

  // 3. Kleur van het onderwerp iets naar buiten uitsmeren, zodat de rand niet de achtergrondkleur meeneemt.
  //    Halfdoorzichtige randpixels van de uitsnede bevatten nog achtergrond: die krijgen ook kleur van binnenuit.
  const core = new Uint8Array(N);
  for (let i = 0; i < N; i++) core[i] = solid[i] && data[i * 4 + 3] >= 235 ? 1 : 0;
  const r = Math.max(1, Math.round(o.simplify * unit));
  bleed(L, A, B, core, w, h, r + 4);

  // 4. Kuwahara (twee keer): vlakke, schilderachtige vlakken met behoud van randen.
  kuwahara(L, A, B, w, h, r);
  kuwahara(L, A, B, w, h, Math.max(1, r >> 1));

  // 5. Weinig kleuren (k-means in Lab; licht/donker telt minder, zodat een jas één kleur blijft).
  const k = Math.max(2, Math.min(24, o.colors | 0));
  const rnd = rng(o.seed);
  const centers = mergeSimilar(kmeans(L, A, B, solid, N, k, rnd), o.merge);
  let grp = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (solid[i]) grp[i] = nearest(centers, L[i], A[i], B[i]);

  // 6. Opschonen: meerderheidsfilter en kleine vlakjes opgaan in de buur.
  const mr = Math.max(1, Math.round(unit * (1 + o.clean / 4)));
  for (let it = 0; it < 2; it++) grp = modeFilter(grp, solid, w, h, k, mr);
  const minArea = Math.round((2 + o.clean * o.clean * 1.2) * unit * unit);
  for (let it = 0; it < 3; it++) if (!mergeSmall(grp, solid, w, h, k, minArea).changed) break;

  // 7. Schaduwvlak per kleur: grote, rustige vormen (licht en schaduw), zoals een illustrator ze zet.
  const K2 = k * 2, tone = new Uint8Array(N);
  const shade = o.shade / 100;
  if (shade > 0) {
    const sr = Math.max(2, Math.round((8 + 2 * o.clean) * unit));
    const m = new Float32Array(N), v = new Float32Array(N);
    for (let g = 0; g < k; g++) {
      let sum = 0, n = 0;
      for (let i = 0; i < N; i++) { const on = solid[i] && grp[i] === g; m[i] = on ? 1 : 0; v[i] = on ? L[i] : 0; if (on) { sum += L[i]; n++; } }
      if (n < minArea) continue;
      boxBlur(m, w, h, sr); boxBlur(v, w, h, sr);
      // drempel: gemiddelde min een stukje (hoe meer "Schaduw", hoe eerder schaduw)
      const thr = sum / n - 7 * (1 - shade) + 2 * shade;
      for (let i = 0; i < N; i++) if (solid[i] && grp[i] === g && m[i] > 0 && v[i] / m[i] < thr) tone[i] = 1;
    }
  }
  let lab = new Uint8Array(N);
  for (let i = 0; i < N; i++) lab[i] = grp[i] * 2 + tone[i];
  for (let it = 0; it < 2; it++) lab = modeFilter(lab, solid, w, h, K2, mr);
  let comp = null;
  for (let it = 0; it < 3; it++) { const res = mergeSmall(lab, solid, w, h, K2, minArea * 2); comp = res.comp; if (!res.changed) break; }

  // Palet in gouache-stijl: gemiddelde kleur per vlak, gedempt, opgetilde donkers, iets warmer; rood/roze blijft sprekend.
  const acc = Array.from({ length: K2 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < N; i++) if (solid[i]) { const t = acc[lab[i]]; t[0] += L[i]; t[1] += A[i]; t[2] += B[i]; t[3]++; }
  const pal = acc.map((t, j) => {
    const c = centers[j >> 1] || [50, 0, 0];
    let [l, a, b] = t[3] ? [t[0] / t[3], t[1] / t[3], t[2] / t[3]] : c;
    if (j & 1) { l -= 4 * shade; b -= 2 * shade; } // schaduw iets dieper en koeler
    return stylize(l, a, b, o);
  });

  // 8. Verven: penseelstreek per vlak, pigment dat zich aan randen verzamelt, papierkorrel.
  const tex = o.texture / 100, grain = o.grain / 100, edgeAmt = o.edge / 100;
  const border = borderDist(comp, solid, w, h);
  const angle = new Float32Array(comp.count + 1);
  for (let c = 0; c <= comp.count; c++) angle[c] = hash(c, 911, o.seed) * Math.PI;
  const out = new Uint8ClampedArray(N * 4);
  const sLong = 38 * unit, sShort = 3.2 * unit, sPaper = 2.2 * unit, sBlot = 60 * unit;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (!solid[i]) continue;
    const p = pal[lab[i]], th = angle[comp.id[i]];
    const cs = Math.cos(th), sn = Math.sin(th);
    const u = (x * cs + y * sn) / sLong, v = (-x * sn + y * cs) / sShort;
    const stroke = fbm(u, v, o.seed + 3, 2) - 0.5; // lange streken in één richting per vlak
    const blot = fbm(x / sBlot, y / sBlot, o.seed + 5, 2) - 0.5; // grote onregelmatigheid in dekking
    const paper = fbm(x / sPaper, y / sPaper, o.seed + 9, 2) - 0.5;
    const speck = hash(x, y, o.seed) - 0.5;
    const d = border[i];
    const pool = d === 0 ? 1 : d === 1 ? 0.55 : d === 2 ? 0.2 : 0;
    let l = p[0] + stroke * 9 * tex + blot * 6 * tex - pool * 5 * edgeAmt + paper * 7 * grain + speck * 7 * grain;
    const sat = 1 + stroke * 0.12 * tex - paper * 0.06 * grain;
    const [R, G, Bb] = lab2rgb(l, p[1] * sat, p[2] * sat);
    out[i * 4] = R; out[i * 4 + 1] = G; out[i * 4 + 2] = Bb; out[i * 4 + 3] = 255;
  }

  // 9. Rand: zachte, licht rafelige kwastrand (geen lijn). Gaten blijven doorzichtig.
  const al = new Float32Array(N);
  for (let i = 0; i < N; i++) al[i] = solid[i];
  boxBlur(al, w, h, Math.max(1, Math.round(1.2 * unit)));
  const rough = 0.34 * edgeAmt, soft = 0.08 + 0.06 * edgeAmt;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const n = al[i];
    if (n <= 0.001) { out[i * 4 + 3] = 0; continue; }
    if (n >= 0.999) continue;
    const t = n + (fbm(x / (2.5 * unit), y / (2.5 * unit), o.seed + 17, 2) - 0.5) * rough;
    const a = smooth(0.5 - soft, 0.5 + soft, t);
    out[i * 4 + 3] = Math.round(a * 255);
    if (!solid[i] && a > 0) { // kleur van de dichtstbijzijnde verfpixel lenen
      const j = nearSolid(solid, w, h, x, y);
      if (j >= 0) { out[i * 4] = out[j * 4]; out[i * 4 + 1] = out[j * 4 + 1]; out[i * 4 + 2] = out[j * 4 + 2]; }
    }
  }
  return { width: w, height: h, data: out, palette: pal.map((p) => lab2rgb(p[0], p[1], p[2])) };
}

function stylize(l, a, b, o) {
  const mute = o.mute / 100, accent = o.accent / 100, warm = o.warm / 100;
  let C = Math.hypot(a, b), hue = Math.atan2(b, a) * 180 / Math.PI;
  if (hue < 0) hue += 360;
  // rood, roze en warm oranjerood (hue ~ 340..45): accentkleur, minder dempen
  const dist = Math.min(Math.abs(hue - 20), 360 - Math.abs(hue - 20));
  const isRed = C > 18 ? Math.max(0, 1 - Math.max(0, dist - 25) / 20) : 0;
  const m = mute * (1 - accent * isRed);
  C = C * (1 - m) + (isRed * accent * 10 * (1 - mute * 0.3)); // accenten iets voller
  const rad = hue * Math.PI / 180;
  let na = Math.cos(rad) * C, nb = Math.sin(rad) * C;
  // iets warmer, zoals gouache op crèmepapier
  na += 1.5 * warm; nb += 6 * warm * (1 - isRed * 0.5);
  // donkers optillen (geen echt zwart), lichten iets terug (geen fel wit)
  const nl = 14 + l * 0.82;
  return [nl, na, nb];
}

// ---------- beeldbewerking ----------
function bleed(L, A, B, solid, w, h, passes) {
  const filled = solid.slice();
  for (let p = 0; p < passes; p++) {
    const add = [];
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      if (filled[i]) continue;
      let n = 0, l = 0, a = 0, b = 0;
      if (x > 0 && filled[i - 1]) { n++; l += L[i - 1]; a += A[i - 1]; b += B[i - 1]; }
      if (x < w - 1 && filled[i + 1]) { n++; l += L[i + 1]; a += A[i + 1]; b += B[i + 1]; }
      if (y > 0 && filled[i - w]) { n++; l += L[i - w]; a += A[i - w]; b += B[i - w]; }
      if (y < h - 1 && filled[i + w]) { n++; l += L[i + w]; a += A[i + w]; b += B[i + w]; }
      if (n) add.push(i, l / n, a / n, b / n);
    }
    if (!add.length) break;
    for (let j = 0; j < add.length; j += 4) { const i = add[j]; L[i] = add[j + 1]; A[i] = add[j + 2]; B[i] = add[j + 3]; filled[i] = 1; }
  }
}

function kuwahara(L, A, B, w, h, r) {
  const W = w + 1, I = (arr, sq) => {
    const s = new Float64Array(W * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { const v = arr[y * w + x]; row += sq ? v * v : v; s[(y + 1) * W + x + 1] = s[y * W + x + 1] + row; } }
    return s;
  };
  const sL = I(L), sL2 = I(L, true), sA = I(A), sB = I(B);
  const box = (s, x0, y0, x1, y1) => s[(y1 + 1) * W + x1 + 1] - s[y0 * W + x1 + 1] - s[(y1 + 1) * W + x0] + s[y0 * W + x0];
  const oL = new Float32Array(L.length), oA = new Float32Array(L.length), oB = new Float32Array(L.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let best = Infinity, bl = 0, ba = 0, bb = 0;
    for (let q = 0; q < 4; q++) {
      const x0 = Math.max(0, q & 1 ? x : x - r), x1 = Math.min(w - 1, q & 1 ? x + r : x);
      const y0 = Math.max(0, q & 2 ? y : y - r), y1 = Math.min(h - 1, q & 2 ? y + r : y);
      const n = (x1 - x0 + 1) * (y1 - y0 + 1);
      const m = box(sL, x0, y0, x1, y1) / n, v = box(sL2, x0, y0, x1, y1) / n - m * m;
      if (v < best) { best = v; bl = m; ba = box(sA, x0, y0, x1, y1) / n; bb = box(sB, x0, y0, x1, y1) / n; }
    }
    const i = y * w + x; oL[i] = bl; oA[i] = ba; oB[i] = bb;
  }
  L.set(oL); A.set(oA); B.set(oB);
}

function kmeans(L, A, B, solid, N, k, rnd) {
  const idx = [];
  for (let i = 0; i < N; i++) if (solid[i]) idx.push(i);
  if (!idx.length) return [[50, 0, 0]];
  const step = Math.max(1, Math.floor(idx.length / 25000)), S = [];
  for (let j = 0; j < idx.length; j += step) { const i = idx[j]; S.push([L[i], A[i], B[i]]); }
  // k-means++ start
  const c = [S[Math.floor(rnd() * S.length)].slice()], d = new Float64Array(S.length).fill(Infinity);
  while (c.length < k) {
    let tot = 0;
    const last = c[c.length - 1];
    for (let j = 0; j < S.length; j++) { d[j] = Math.min(d[j], dist(S[j], last)); tot += d[j]; }
    if (tot === 0) break;
    let t = rnd() * tot, j = 0;
    while (j < S.length - 1 && (t -= d[j]) > 0) j++;
    c.push(S[j].slice());
  }
  for (let it = 0; it < 14; it++) {
    const sum = c.map(() => [0, 0, 0, 0]);
    for (const s of S) { const n = nearest(c, s[0], s[1], s[2]); const t = sum[n]; t[0] += s[0]; t[1] += s[1]; t[2] += s[2]; t[3]++; }
    sum.forEach((t, n) => { if (t[3]) c[n] = [t[0] / t[3], t[1] / t[3], t[2] / t[3]]; });
  }
  return c;
}
// clusters met (bijna) dezelfde kleur maar een andere lichtheid samenvoegen: licht/schaduw komt later als eigen vlak
function mergeSimilar(c, t) {
  c = c.map((x) => [...x, 1]);
  for (;;) {
    let bi = -1, bj = -1, best = t;
    for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
      const dl = Math.abs(c[i][0] - c[j][0]);
      if (dl > 28) continue;
      const d = Math.hypot(c[i][1] - c[j][1], c[i][2] - c[j][2]) + dl * 0.15;
      if (d < best) { best = d; bi = i; bj = j; }
    }
    if (bi < 0) break;
    const p = c[bi], q = c[bj], n = p[3] + q[3];
    c[bi] = [(p[0] * p[3] + q[0] * q[3]) / n, (p[1] * p[3] + q[1] * q[3]) / n, (p[2] * p[3] + q[2] * q[3]) / n, n];
    c.splice(bj, 1);
  }
  return c.map((x) => x.slice(0, 3));
}
const dist = (p, q) => WL * (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
// licht/donker telt minder dan kleur: een jas blijft één kleur met een paar tinten, geen camouflagevlekken
const WL = 0.3;
function nearest(c, l, a, b) {
  let best = Infinity, bi = 0;
  for (let n = 0; n < c.length; n++) { const d = WL * (l - c[n][0]) ** 2 + (a - c[n][1]) ** 2 + (b - c[n][2]) ** 2; if (d < best) { best = d; bi = n; } }
  return bi;
}

function modeFilter(lab, solid, w, h, k, r) {
  const out = lab.slice(), cnt = new Int32Array(k);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!solid[i]) continue;
    cnt.fill(0);
    for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++)
      for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) { const j = yy * w + xx; if (solid[j]) cnt[lab[j]]++; }
    let best = lab[i], bc = cnt[best];
    for (let n = 0; n < k; n++) if (cnt[n] > bc) { bc = cnt[n]; best = n; }
    out[i] = best;
  }
  return out;
}

function components(lab, solid, w, h) {
  const N = w * h, id = new Int32Array(N), size = [0], stack = new Int32Array(N);
  let count = 0;
  for (let s = 0; s < N; s++) {
    if (!solid[s] || id[s]) continue;
    count++; let sp = 0, n = 0; stack[sp++] = s; id[s] = count; const L = lab[s];
    while (sp) {
      const i = stack[--sp]; n++;
      const x = i % w;
      if (x > 0 && solid[i - 1] && !id[i - 1] && lab[i - 1] === L) { id[i - 1] = count; stack[sp++] = i - 1; }
      if (x < w - 1 && solid[i + 1] && !id[i + 1] && lab[i + 1] === L) { id[i + 1] = count; stack[sp++] = i + 1; }
      if (i >= w && solid[i - w] && !id[i - w] && lab[i - w] === L) { id[i - w] = count; stack[sp++] = i - w; }
      if (i < N - w && solid[i + w] && !id[i + w] && lab[i + w] === L) { id[i + w] = count; stack[sp++] = i + w; }
    }
    size.push(n);
  }
  return { id, size, count };
}

function mergeSmall(lab, solid, w, h, k, minArea) {
  const comp = components(lab, solid, w, h), N = w * h;
  const votes = new Map();
  for (let i = 0; i < N; i++) {
    if (!solid[i]) continue;
    const c = comp.id[i];
    if (comp.size[c] >= minArea) continue;
    const x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= N || !solid[j] || comp.id[j] === c) continue;
      let v = votes.get(c); if (!v) votes.set(c, (v = new Float64Array(k)));
      v[lab[j]] += comp.size[comp.id[j]] >= minArea ? 2 : 1;
    }
  }
  if (!votes.size) return { comp, changed: false };
  const to = new Map();
  votes.forEach((v, c) => { let b = 0; for (let n = 1; n < k; n++) if (v[n] > v[b]) b = n; to.set(c, b); });
  for (let i = 0; i < N; i++) if (solid[i] && to.has(comp.id[i])) lab[i] = to.get(comp.id[i]);
  return { comp: components(lab, solid, w, h), changed: true };
}

// verwijdert gebieden kleiner dan min met waarde val (1 = losse vlekjes verf, 0 = gaatjes)
function removeSpecks(solid, w, h, min, val) {
  if (min < 2) return;
  const N = w * h, seen = new Uint8Array(N), stack = new Int32Array(N), list = [];
  for (let s = 0; s < N; s++) {
    if (seen[s] || solid[s] !== val) continue;
    let sp = 0, edge = false; list.length = 0; stack[sp++] = s; seen[s] = 1;
    while (sp) {
      const i = stack[--sp]; list.push(i);
      const x = i % w;
      if (x === 0 || x === w - 1 || i < w || i >= N - w) edge = true;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < N - w ? i + w : -1])
        if (j >= 0 && !seen[j] && solid[j] === val) { seen[j] = 1; stack[sp++] = j; }
      if (list.length > min) break;
    }
    // een gat dat de beeldrand raakt is achtergrond, nooit dichtmaken
    if (list.length <= min && !(val === 0 && edge)) for (const i of list) solid[i] = 1 - val;
  }
}

function borderDist(comp, solid, w, h) {
  const N = w * h, d = new Uint8Array(N).fill(255), id = comp.id;
  for (let i = 0; i < N; i++) {
    if (!solid[i]) continue;
    const x = i % w;
    const diff = (j) => j < 0 || j >= N || !solid[j] || id[j] !== id[i];
    if (diff(x > 0 ? i - 1 : -1) || diff(x < w - 1 ? i + 1 : -1) || diff(i - w) || diff(i + w)) d[i] = 0;
  }
  for (let p = 1; p <= 2; p++) for (let i = 0; i < N; i++) {
    if (!solid[i] || d[i] < 255) continue;
    const x = i % w;
    if ((x > 0 && d[i - 1] === p - 1) || (x < w - 1 && d[i + 1] === p - 1) || (i >= w && d[i - w] === p - 1) || (i < N - w && d[i + w] === p - 1)) d[i] = p;
  }
  return d;
}

function boxBlur(a, w, h, r) {
  const t = new Float32Array(a.length);
  for (let y = 0; y < h; y++) { let s = 0; const o = y * w;
    for (let x = -r; x < w; x++) { if (x + r < w) s += a[o + x + r]; if (x - r - 1 >= 0) s -= a[o + x - r - 1]; if (x >= 0) t[o + x] = s / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1); } }
  for (let x = 0; x < w; x++) { let s = 0;
    for (let y = -r; y < h; y++) { if (y + r < h) s += t[(y + r) * w + x]; if (y - r - 1 >= 0) s -= t[(y - r - 1) * w + x]; if (y >= 0) a[y * w + x] = s / (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1); } }
}

function nearSolid(solid, w, h, x, y) {
  for (let r = 1; r <= 4; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const xx = x + dx, yy = y + dy;
    if (xx >= 0 && yy >= 0 && xx < w && yy < h && solid[yy * w + xx]) return yy * w + xx;
  }
  return -1;
}

const smooth = (a, b, t) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };

// ---------- ruis ----------
function hash(x, y, s) {
  let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 2246822519);
  n = Math.imul(n ^ (n >>> 13), 1274126177); n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
}
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, s, oct) {
  let v = 0, amp = 0.5, tot = 0;
  for (let o = 0; o < oct; o++) { v += vnoise(x, y, s + o * 101) * amp; tot += amp; x *= 2.03; y *= 2.03; amp *= 0.5; }
  return v / tot;
}
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 2654435761) + 0x6d2b79f5 >>> 0) / 4294967296); }

// ---------- kleur ----------
const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
function rgb2lab(r, g, b) {
  const R = LIN[r], G = LIN[g], B = LIN[b];
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, Y = R * 0.2126 + G * 0.7152 + B * 0.0722, Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const fi = (t) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
const gam = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
export function lab2rgb(l, a, b) {
  const fy = (l + 16) / 116, X = fi(fy + a / 500) * 0.95047, Y = fi(fy), Z = fi(fy - b / 200) * 1.08883;
  const r = X * 3.2406 - Y * 1.5372 - Z * 0.4986, g = -X * 0.9689 + Y * 1.8758 + Z * 0.0415, bb = X * 0.0557 - Y * 0.204 + Z * 1.057;
  return [gam(Math.max(0, r)), gam(Math.max(0, g)), gam(Math.max(0, bb))].map((v) => Math.max(0, Math.min(255, Math.round(v))));
}
