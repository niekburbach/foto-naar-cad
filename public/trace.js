// Van AI-lijntekening (pixels) naar vectoren. Puur rekenwerk, geen AI:
// dezelfde tekening geeft altijd hetzelfde resultaat.
//
// vectorize(gray, w, h, opts) -> { paths: [{pts, closed, layer}], fills: [{pts}] }
//   mode 'lijnen' / 'detail'          : hele foto, alles op laag LIJNEN (haarlijn)
//   mode 'omtrek' / 'omtrekdetail'    : Cutout: dikke OMTREK om het onderwerp + witte VULLING + LIJNEN (haarlijn) binnenin

export function vectorize(gray, w, h, { mode = 'lijnen', minlen = 8, smooth = 1.25, alpha = null } = {}) {
  const n = w * h, ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = gray[i] < 165 ? 1 : 0;
  clearBorder(ink, w, h);
  const cutout = mode === 'omtrek' || mode === 'omtrekdetail';
  const it = Math.round(smooth);

  // Cutout: buitenvorm uit het objectmasker = dunne zwarte buitenlijn(en), plus witte vulling (gaten blijven open).
  let fills = [], outer = [], obj = null, near = null, edgeFrom = '';
  if (cutout) {
    const maxW = Math.max(3, Math.round(Math.max(w, h) * 0.006));
    // Doorzichtige AI-achtergrond? Dan is het masker direct bekend, met echte gaten. Anders uit de inkt.
    const am = alpha && alphaMask(alpha, w, h);
    if (am) {
      // Vaak zit er een witte rand ("sticker") om de AI-lijn: die eraf, zodat de omtrek op de lijn zelf ligt.
      obj = am; const halo = haloBand(edgeOf(obj, w, h), ink, obj, w, h, maxW);
      for (let i = 0; i < n; i++) if (halo[i]) obj[i] = 0;
      edgeFrom = 'transparant';
    } else { obj = dilate(erode(objectMask(ink, w, h), w, h, 2), w, h, 2); edgeFrom = 'lijnen'; } // losse lijnen die uit de vorm steken weg
    const { band } = strokeBand(edgeOf(obj, w, h), ink, w, h, maxW);
    near = dilate(band, w, h, 2); // de AI-buitenlijn zelf: daar geen binnenlijnen dubbel tekenen
    outer = contours(obj, w, h).filter((p) => Math.abs(area(p)) > n * 0.00005)
      .map((p) => ({ pts: smoothKeepCorners(rdp(p, 0.6), true, 1, 0.61), closed: true, layer: 'OMTREK' })); // licht gladmaken: bladpunten en kartels blijven
    fills = outer.map((p) => ({ pts: p.pts }));
  }

  // Kiertjes van 1-2 px in de inkt dichten, dan middellijnen.
  const skel = erode(dilate(ink, w, h, 1), w, h, 1);
  thin(skel, w, h);
  const minL = Math.max(3, minlen * ({ detail: 0.5, omtrekdetail: 0.5, omtrek: 1.5 }[mode] || 1));
  let raw = trace(skel, w, true);
  if (cutout) { // alleen binnen het onderwerp en niet bovenop de omtrek
    const keep = ([x, y]) => obj[y * w + x] && !near[y * w + x], cut = [];
    for (const p of raw) { let run = []; for (const q of p) { if (keep(q)) run.push(q); else { if (run.length) cut.push(run); run = []; } } if (run.length) cut.push(run); }
    raw = cut;
  }
  raw = join(raw.filter((p) => p.length > 1), 5, 35).filter((p) => plen(p) >= minL);

  const paths = raw.map((p) => {
    const closed = p.length > 3 && p[0][0] === p.at(-1)[0] && p[0][1] === p.at(-1)[1];
    let q = rdp(p, 0.8 + smooth * 0.2);
    q = rdp(smoothKeepCorners(q, closed, it + 1), 0.25);
    return { pts: q, closed, layer: 'LIJNEN' }; // alle lijnen binnen de rand: één haarlijn-dikte
  });
  return { paths: [...outer, ...paths], fills, edge: edgeFrom };
}

// ===== Overtrekken als vlakken (zoals de AI tekende) =====
// Elke zwarte lijn uit de AI-tekening wordt als gevuld vlak overgetrokken: de lijn houdt precies
// de dikte, spitse uiteinden en aansluitingen van de tekening. Rand op subpixel-niveau (marching squares).
// outlineTrace(...) -> { ink: [{pts}], fills: [{pts}], edge }   (ink = zwarte vlakken, fills = wit onderwerp)
export function outlineTrace(gray, w, h, { mode = 'omtrek', speck = 16, smooth = 2, alpha = null } = {}) {
  const n = w * h, T = 200, cutout = mode === 'omtrek' || mode === 'omtrekdetail', ink = new Uint8Array(n); // ruime drempel: ook lichte, dunne haarlijnen tellen mee
  for (let i = 0; i < n; i++) ink[i] = gray[i] < T ? 1 : 0;
  let obj = null, edge = '';
  if (cutout) {
    const maxW = Math.max(3, Math.round(Math.max(w, h) * 0.006)), am = alpha && alphaMask(alpha, w, h);
    if (am) { // witte "sticker"-rand om de AI-lijn eraf: de vulling eindigt onder de buitenlijn
      obj = am; const halo = haloBand(edgeOf(obj, w, h), ink, obj, w, h, maxW);
      for (let i = 0; i < n; i++) if (halo[i]) obj[i] = 0;
      edge = 'transparant';
    } else { const ic = ink.slice(); clearBorder(ic, w, h); obj = dilate(erode(objectMask(ic, w, h), w, h, 2), w, h, 2); edge = 'lijnen'; }
    const keep = dilate(obj, w, h, 2); for (let i = 0; i < n; i++) if (!keep[i]) ink[i] = 0; // niets buiten het onderwerp
  }
  regions(ink, w, h, 1, (px) => { if (px.length < speck / 2) for (const i of px) ink[i] = 0; }); // losse vlekjes weg (schuif = 2x de vlekgrootte in px)
  // Op de grijswaarden overtrekken (vloeiende rand), maar weggehaalde vlekjes tellen als wit.
  const f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = gray[i] < T && !ink[i] ? 255 : gray[i];
  const it = Math.max(0, Math.round(smooth / 2));
  const shape = (p) => smoothKeepCorners(rdp(p, 0.3), true, it, 0.7);
  const inkLoops = march(f, w, h, T).filter((p) => p.length > 3 && Math.abs(area(p)) > 1.5).map((p) => ({ pts: shape(p) }));
  const fills = cutout ? contours(erode(obj, w, h, 1), w, h).filter((p) => Math.abs(area(p)) > n * 0.00005).map((p) => ({ pts: smoothKeepCorners(rdp(p, 0.6), true, 1, 0.61) })) : [];
  return { ink: inkLoops, fills, edge };
}
// Marching squares op veld f met drempel T: alle gesloten randlussen (buiten en gaten), subpixel.
function march(f, w, h, T) {
  const W2 = w + 2, adj = new Map(), val = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 255 : f[y * w + x]);
  const hk = (x, y) => ((y + 1) * W2 + (x + 1)) * 2, vk = (x, y) => ((y + 1) * W2 + (x + 1)) * 2 + 1;
  const link = (a, b) => { let l = adj.get(a); if (!l) adj.set(a, (l = [])); l.push(b); l = adj.get(b); if (!l) adj.set(b, (l = [])); l.push(a); };
  for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
    const a = val(x, y), b = val(x + 1, y), c = val(x + 1, y + 1), d = val(x, y + 1);
    const k = (a < T ? 8 : 0) | (b < T ? 4 : 0) | (c < T ? 2 : 0) | (d < T ? 1 : 0);
    if (k === 0 || k === 15) continue;
    const Tp = hk(x, y), B = hk(x, y + 1), L = vk(x, y), R = vk(x + 1, y);
    switch (k) {
      case 1: case 14: link(L, B); break;
      case 2: case 13: link(B, R); break;
      case 3: case 12: link(L, R); break;
      case 4: case 11: link(Tp, R); break;
      case 6: case 9: link(Tp, B); break;
      case 7: case 8: link(Tp, L); break;
      case 5: if ((a + b + c + d) / 4 < T) { link(Tp, L); link(B, R); } else { link(Tp, R); link(L, B); } break;
      case 10: if ((a + b + c + d) / 4 < T) { link(Tp, R); link(L, B); } else { link(Tp, L); link(B, R); } break;
    }
  }
  const pt = (key) => {
    const idx = key >> 1, x = (idx % W2) - 1, y = ((idx / W2) | 0) - 1;
    if (key & 1) { const p = val(x, y), q = val(x, y + 1); return [x, y + (T - p) / (q - p)]; }
    const p = val(x, y), q = val(x + 1, y); return [x + (T - p) / (q - p), y];
  };
  const seen = new Set(), loops = [];
  for (const k0 of adj.keys()) {
    if (seen.has(k0)) continue;
    const pts = []; let prev = -1, cur = k0;
    while (!seen.has(cur)) {
      seen.add(cur); pts.push(pt(cur));
      const l = adj.get(cur), nx = l[0] !== prev || l.length < 2 ? l[0] : l[1];
      prev = cur; cur = nx === prev ? l[1] : nx;
      if (cur === undefined) break;
    }
    pts.push(pts[0]); loops.push(pts);
  }
  return loops;
}

// Masker uit de alfa (dekking): kleine spikkels weg, kleine gaatjes dicht, echte gaten blijven open.
function alphaMask(alpha, w, h) {
  const n = w * h, obj = alpha.slice(); clearBorder(obj, w, h);
  regions(obj, w, h, 1, (px) => { if (px.length < n * 0.0005) for (const i of px) obj[i] = 0; });
  regions(obj, w, h, 0, (px, edge) => { if (!edge && px.length < n * 0.002) for (const i of px) obj[i] = 1; });
  let cnt = 0; for (let i = 0; i < n; i++) cnt += obj[i];
  return cnt > n * 0.01 && cnt < n * 0.95 ? obj : null;
}
// Alle 4-verbonden gebieden met waarde val: cb(pixels, raaktDeRand).
function regions(m, w, h, val, cb) {
  const seen = new Uint8Array(w * h), st = [];
  for (let s = 0; s < m.length; s++) {
    if (seen[s] || m[s] !== val) continue;
    const px = []; let edge = false; seen[s] = 1; st.push(s);
    while (st.length) {
      const i = st.pop(), x = i % w, y = (i / w) | 0; px.push(i);
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && !seen[j] && m[j] === val) { seen[j] = 1; st.push(j); }
    }
    cb(px, edge);
  }
}
// Randen van het masker als gesloten lussen (buitenranden en gaten), langs de pixelgrenzen.
// Sluit altijd, ook bij dunne stelen en knelpunten. Punten op pixelhoeken, -0.5 om op de pixelmiddens te passen.
function contours(m, w, h) {
  const W1 = w + 1, out = new Map(), sx = [], sy = [], ex = [], ey = [], dir = [];
  const add = (ax, ay, bx, by, d) => { const id = sx.length; sx.push(ax); sy.push(ay); ex.push(bx); ey.push(by); dir.push(d); const k = ay * W1 + ax; if (!out.has(k)) out.set(k, []); out.get(k).push(id); };
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!m[y * w + x]) continue;
    if (!on(x, y - 1)) add(x, y, x + 1, y, 0);
    if (!on(x + 1, y)) add(x + 1, y, x + 1, y + 1, 1);
    if (!on(x, y + 1)) add(x + 1, y + 1, x, y + 1, 2);
    if (!on(x - 1, y)) add(x, y + 1, x, y, 3);
  }
  const used = new Uint8Array(sx.length), loops = [];
  for (let s0 = 0; s0 < sx.length; s0++) {
    if (used[s0]) continue;
    const pts = []; let e = s0;
    while (e >= 0 && !used[e]) {
      used[e] = 1; pts.push([sx[e] - 0.5, sy[e] - 0.5]);
      const cand = (out.get(ey[e] * W1 + ex[e]) || []).filter((c) => !used[c]);
      // bij een diagonaal knelpunt rechtsaf: zo blijven schuin rakende pixels aparte vormen
      e = cand.length > 1 ? (cand.find((c) => dir[c] === (dir[e] + 1) % 4) ?? cand[0]) : cand.length ? cand[0] : -1;
    }
    pts.push(pts[0]); loops.push(pts);
  }
  return loops;
}
function edgeOf(obj, w, h) {
  const e = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (obj[i] && (!obj[i - 1] || !obj[i + 1] || !obj[i - w] || !obj[i + w])) e[i] = 1;
  }
  return e;
}
const erode = (a, w, h, r) => dilate(a.map((v) => (v ? 0 : 1)), w, h, r).map((v) => (v ? 0 : 1));

// Losse stukken lijn aan elkaar knopen als hun uiteinden dicht bij elkaar liggen
// en ongeveer dezelfde kant op wijzen (de middellijn breekt bij elke aftakking).
function join(paths, gap, maxDeg) {
  const cos = Math.cos(maxDeg * Math.PI / 180), K = 6, cell = gap * 2, grid = new Map();
  const closed = (p) => p.length > 3 && p[0][0] === p.at(-1)[0] && p[0][1] === p.at(-1)[1];
  const unit = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; };
  const outEnd = (p) => unit(p[Math.max(0, p.length - 1 - K)], p.at(-1)); // richting naar buiten bij het eind
  const outStart = (p) => unit(p[Math.min(p.length - 1, K)], p[0]);
  const key = (x, y) => ((x / cell) | 0) + ',' + ((y / cell) | 0);
  paths.forEach((p, i) => { if (closed(p)) return; for (const e of [0, 1]) { const q = e ? p.at(-1) : p[0], k = key(q[0], q[1]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push([i, e]); } });
  const used = new Uint8Array(paths.length), out = [];
  const next = (p) => {
    const t = p.at(-1), d = outEnd(p), cx = (t[0] / cell) | 0, cy = (t[1] / cell) | 0; let best = null, bs = Infinity;
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) for (const [j, e] of grid.get(gx + ',' + gy) || []) {
      if (used[j]) continue;
      const q = paths[j], s = e ? q.at(-1) : q[0], dist = Math.hypot(s[0] - t[0], s[1] - t[1]); if (dist > gap) continue;
      const dj = e ? outEnd(q) : outStart(q), dot = -(d[0] * dj[0] + d[1] * dj[1]); if (dot < cos) continue;
      if (dist > 1.5) { const c = unit(t, s); if (c[0] * d[0] + c[1] * d[1] < cos) continue; }
      const sc = dist + (1 - dot) * 10; if (sc < bs) { bs = sc; best = [j, e]; }
    }
    return best;
  };
  for (let i = 0; i < paths.length; i++) {
    if (used[i]) continue; used[i] = 1;
    let p = paths[i];
    if (!closed(p)) for (let side = 0; side < 2; side++) {
      for (let nx; (nx = next(p));) { used[nx[0]] = 1; const q = paths[nx[0]]; p = p.concat(nx[1] ? q.slice().reverse() : q); }
      p = p.slice().reverse();
    }
    out.push(p);
  }
  return out;
}

// Witte rand tussen de doorzichtige achtergrond en de AI-lijn: vanaf de rand naar binnen door niet-inkt groeien (max maxK px).
function haloBand(edge, ink, obj, w, h, maxK) {
  const band = new Uint8Array(w * h); for (let i = 0; i < band.length; i++) band[i] = edge[i] && !ink[i] ? 1 : 0;
  for (let k = 0; k < maxK; k++) {
    const nb = band.slice(); let add = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!band[i] && obj[i] && !ink[i] && (band[i - 1] || band[i + 1] || band[i - w] || band[i + w])) { nb[i] = 1; add++; }
    }
    if (!add) break;
    band.set(nb);
  }
  return band;
}
// Groei vanaf de omtrek naar binnen door de inkt, zolang de hele lijn nog meegroeit
// (zo stopt het vanzelf aan de binnenkant van de buitenlijn). width = dikte van die lijn in px.
function strokeBand(edge, ink, w, h, maxK = 40) {
  let band = edge.slice(), m = 0, k = 0; for (const v of edge) m += v;
  for (; k < maxK; k++) {
    const nb = band.slice(); let add = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!band[i] && ink[i] && (band[i - 1] || band[i + 1] || band[i - w] || band[i + w])) { nb[i] = 1; add++; }
    }
    if (add < m * 0.3) break;
    band = nb;
  }
  return { band, width: k + 1 };
}
function clearBorder(E, w, h) {
  for (let x = 0; x < w; x++) { E[x] = 0; E[(h - 1) * w + x] = 0; }
  for (let y = 0; y < h; y++) { E[y * w] = 0; E[y * w + w - 1] = 0; }
}

// Object = alles wat niet vanaf de rand van het beeld bereikbaar is.
// Inkt wordt eerst R px dikker gemaakt zodat kieren in de omtrek dicht zijn (R schaalt met het beeld).
// Is het onderwerp door de beeldrand afgesneden, dan sluiten we het langs die rand.
function objectMask(ink, w, h) {
  const R0 = Math.max(3, Math.round(Math.max(w, h) * 0.005));
  // Losse schetslijnen (vaak bij Detailed) laten grote kieren: dan steeds grover dichten.
  let obj;
  for (const k of [1, 3, 8, 16]) {
    obj = objectMaskR(ink, w, h, R0 * k);
    let cnt = 0; for (let i = 0; i < obj.length; i++) cnt += obj[i];
    if (cnt >= obj.length * 0.01) break;
  }
  // Grof dichten vult ook de open ruimtes tussen bladeren. Alleen kleine stukjes (lekjes door een kier)
  // erbij houden; grote zakken tussen onderdelen blijven achtergrond.
  const fine = objectMaskR(ink, w, h, 2), n = w * h, extra = new Uint8Array(n);
  for (let i = 0; i < n; i++) extra[i] = obj[i] && !fine[i] ? 1 : 0;
  regions(extra, w, h, 1, (px) => { if (px.length > n * 0.0015) for (const i of px) obj[i] = 0; });
  return obj;
}
function objectMaskR(ink, w, h, R) {
  const n = w * h, wall = dilate(ink, w, h, R), bg = new Uint8Array(n), stack = [];
  // Randen: stuk tussen eerste en laatste inkt vlak naast de rand wordt muur (als < 90% van die rand).
  const edges = [[(k) => k, w, (k) => w + k], [(k) => (h - 1) * w + k, w, (k) => (h - 2) * w + k], [(k) => k * w, h, (k) => k * w + 1], [(k) => k * w + w - 1, h, (k) => k * w + w - 2]];
  for (const [at, len, inner] of edges) {
    let a = -1, z = -1; for (let k = 1; k < len - 1; k++) if (wall[inner(k)]) { if (a < 0) a = k; z = k; }
    if (a >= 0 && z - a < len * 0.9) for (let k = a; k <= z; k++) wall[at(k)] = 1;
  }
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const i = stack.pop();
    if (bg[i] || wall[i]) continue;
    bg[i] = 1;
    const x = i % w;
    if (x > 0) stack.push(i - 1); if (x < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w); if (i < n - w) stack.push(i + w);
  }
  // terug krimpen met R: achtergrond R px laten groeien
  const grown = dilate(bg, w, h, R), obj = new Uint8Array(n);
  for (let i = 0; i < n; i++) obj[i] = grown[i] ? 0 : 1;
  clearBorder(obj, w, h);
  return obj;
}
function dilate(src, w, h, r) {
  let a = src;
  for (let k = 0; k < r; k++) {
    const b = a.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!a[i] && (a[i - 1] || a[i + 1] || a[i - w] || a[i + w])) b[i] = 1;
    }
    a = b;
  }
  return a;
}
export function thin(E, w, h) {
  clearBorder(E, w, h);
  let pts = []; for (let i = 0; i < E.length; i++) if (E[i]) pts.push(i);
  for (let it = 0, ch = true; ch && it < 80; it++) {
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
  return E;
}
function trace(E, w, split = false) {
  const N = [-w, 1, w, -1, -w + 1, w + 1, w - 1, -w - 1], vis = new Uint8Array(E.length), paths = [];
  const deg = (i) => { let d = 0; for (const o of N) d += E[i + o]; return d; };
  const step = (c) => { for (const o of N) { const q = c + o; if (E[q] && !vis[q]) return q; } return -1; };
  // Stop op een kruispunt (3+ buren): daar beslist join() later welke stukken bij elkaar horen.
  const run = (s) => { const p = []; let c = s; for (let nx; (nx = step(c)) >= 0; c = nx) { vis[nx] = 1; p.push(nx); if (split && deg(nx) >= 3) break; } return p; };
  // Vanaf s eerst de ene kant op, dan de andere kant op (start kan midden op een lijn liggen).
  const walk = (s) => {
    vis[s] = 1;
    const p = [...run(s).reverse(), s].reverse();
    const back = run(s);
    const all = [...back.reverse(), ...p];
    const a = all[0], z = all.at(-1);
    if (all.length > 3 && N.some((o) => z + o === a)) all.push(a);
    return all.map((i) => [i % w, (i / w) | 0]);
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
// Gladmaken zonder hoeken weg te ronden: knip bij knikken > 50 graden.
function smoothKeepCorners(p, closed, iters, knik = .87) {
  if (!iters || p.length < 3) return p;
  const n = p.length, corner = (i) => {
    const a = p[i - 1] || (closed ? p[n - 2] : null), b = p[i], c = p[i + 1] || (closed ? p[1] : null);
    if (!a || !c) return true;
    const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]], lu = Math.hypot(...u), lv = Math.hypot(...v);
    if (!lu || !lv) return false;
    return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) > knik; // knik groter dan dit (standaard 50 graden) blijft scherp
  };
  const cuts = [0]; for (let i = 1; i < n - 1; i++) if (corner(i)) cuts.push(i); cuts.push(n - 1);
  if (closed && cuts.length === 2 && !corner(0)) { let q = p; for (let k = 0; k < iters; k++) q = chaikin(q, true); return q; }
  const out = [p[0]];
  for (let s = 0; s < cuts.length - 1; s++) {
    let seg = p.slice(cuts[s], cuts[s + 1] + 1);
    for (let k = 0; k < iters; k++) seg = chaikin(seg, false);
    out.push(...seg.slice(1));
  }
  return out;
}
export function plen(p) { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return l; }
function area(p) { let a = 0; for (let i = 1; i < p.length; i++) a += p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1]; return a / 2; }
