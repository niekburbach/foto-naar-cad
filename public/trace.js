// Van AI-lijntekening (pixels) naar vectoren. Puur rekenwerk, geen AI:
// dezelfde tekening geeft altijd hetzelfde resultaat.
//
// vectorize(gray, w, h, opts) -> { paths: [{pts, closed, layer}], fills: [{pts}] }
//   mode 'lijnen' / 'detail'          : hele foto, alles op laag LIJNEN (haarlijn)
//   mode 'omtrek' / 'omtrekdetail'    : Cutout: dikke OMTREK om het onderwerp + witte VULLING + LIJNEN (haarlijn) binnenin

export function vectorize(gray, w, h, { mode = 'lijnen', minlen = 8, smooth = 1.25, alpha = null } = {}) {
  const n = w * h, ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = gray[i] < 230 ? 1 : 0; // ruime drempel (Niek 9 dec: meer lijnen): ook lichtgrijze, dunne lijnen tellen mee
  clearBorder(ink, w, h);
  // Grote zwarte vlakken (schaduw) nooit als klodder: alleen hun rand overtrekken.
  { const core = erode(ink, w, h, 3); for (let i = 0; i < n; i++) if (core[i]) ink[i] = 0; }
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
    } else { obj = dilate(erode(objectMask(ink, w, h), w, h, 2), w, h, 2); edgeFrom = 'lijnen'; regions(obj, w, h, 1, (px) => { if (px.length < n * 0.0005) for (const i of px) obj[i] = 0; }); } // losse snippers (van dunne stelen) niet als vorm // losse lijnen die uit de vorm steken weg
    const { band } = strokeBand(edgeOf(obj, w, h), ink, w, h, maxW);
    near = dilate(band, w, h, 1); // de AI-buitenlijn zelf: daar geen binnenlijnen dubbel tekenen
    // Met alfa: elk gat telt (ook heel kleine). Kleine vormen minder gladstrijken, anders krimpen ze weg.
    outer = contours(obj, w, h).filter((p) => Math.abs(area(p)) > (edgeFrom === 'transparant' ? 3 : n * 0.00005))
      .map((p) => ({ pts: rdp(smoothPath(p, true, Math.min(2.5, Math.max(0.6, p.length / 16))), Math.min(0.25, p.length / 80)), closed: true, layer: 'OMTREK' })); // pixeltrapjes eruit, bladpunten (> 45 graden) blijven scherp
    fills = outer.map((p) => ({ pts: p.pts }));
  }

  // Kiertjes van 1-2 px in de inkt dichten, dan middellijnen.
  const skel = erode(dilate(ink, w, h, 1), w, h, 1);
  thin(skel, w, h);
  const minL = Math.max(3, minlen * ({ detail: 0.5, omtrekdetail: 0.5, omtrek: 1.5 }[mode] || 1));
  let raw = trace(skel, w, true);
  if (cutout) { // alleen binnen het onderwerp en niet bovenop de omtrek
    // Met alfa: alleen lijnen binnen het onderwerp. Zonder alfa is de vorm geschat en vallen dunne delen (stelen) erbuiten: dan alle lijnen houden.
    const inside = edgeFrom === 'transparant', keep = ([x, y]) => (!inside || obj[y * w + x]) && !near[y * w + x], cut = [];
    for (const p of raw) { let run = []; for (const q of p) { if (keep(q)) run.push(q); else { if (run.length) cut.push(run); run = []; } } if (run.length) cut.push(run); }
    raw = cut;
  }
  raw = join(raw.filter((p) => p.length > 1), 5, 35).filter((p) => plen(p) >= minL);

  const paths = raw.map((p) => {
    const closed = p.length > 3 && p[0][0] === p.at(-1)[0] && p[0][1] === p.at(-1)[1];
    const q = rdp(smoothPath(p, closed, 1 + smooth * 0.75), 0.25); // korrel eruit (standaard sigma 2,5 px), knikken > 45 graden blijven
    return { pts: q, closed, layer: 'LIJNEN' }; // alle lijnen binnen de rand: één haarlijn-dikte
  });
  return { paths: [...outer, ...paths], fills, edge: edgeFrom };
}

// Masker uit de alfa (dekking): kleine spikkels weg, kleine gaatjes dicht, echte gaten blijven open.
function alphaMask(alpha, w, h) {
  const n = w * h, obj = alpha.slice(); clearBorder(obj, w, h);
  regions(obj, w, h, 1, (px) => { if (px.length < n * 0.0005) for (const i of px) obj[i] = 0; });
  regions(obj, w, h, 0, (px, edge) => { if (!edge && px.length < 4) for (const i of px) obj[i] = 1; }); // elk echt gat blijft open, ook heel kleine; alleen losse ruispixels dicht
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
export function objectMaskR(ink, w, h, R) {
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
// Korrel weg: punten langs de lijn Gaussisch middelen (sigma in px). Knikken > 45 graden en open
// uiteinden blijven vast, zodat bladpunten en kartels scherp blijven.
function smoothPath(p, closed, sigma, cornerDeg = 45) {
  let pts = closed ? p.slice(0, -1) : p;
  const n = pts.length;
  if (n < 5) return p;
  const k = Math.max(2, Math.round(sigma * 1.5)), cosT = Math.cos(cornerDeg * Math.PI / 180);
  const at = (i) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const cs = new Float32Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    if (!closed && (i < k || i > n - 1 - k)) continue;
    const a = at(i - k), b = pts[i], c = at(i + k), ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1], l = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    if (l) cs[i] = (ux * vx + uy * vy) / l;
  }
  const corners = []; // per groepje knikpunten alleen de scherpste
  for (let i = 0; i < n; i++) {
    if (cs[i] >= cosT) continue;
    let j = i, best = i; while (j + 1 < n && cs[j + 1] < cosT) { j++; if (cs[j] < cs[best]) best = j; }
    corners.push(best); i = j;
  }
  // Gesloten lus met hoeken: laten beginnen bij een hoek, dan is het een open stuk met vaste uiteinden.
  let open = !closed;
  if (closed && corners.length) { const c0 = corners[0]; pts = [...pts.slice(c0), ...pts.slice(0, c0), pts[c0]]; for (let i = 0; i < corners.length; i++) corners[i] = (corners[i] - c0 + n) % n; open = true; }
  const m = pts.length, fixed = new Uint8Array(m);
  for (const c of corners) fixed[c] = 1;
  if (open) { fixed[0] = fixed[m - 1] = 1; }
  const lo = new Int32Array(m), hi = new Int32Array(m);
  for (let i = 0, last = 0; i < m; i++) { if (fixed[i]) last = i; lo[i] = last; }
  for (let i = m - 1, nxt = m - 1; i >= 0; i--) { if (fixed[i]) nxt = i; hi[i] = nxt; }
  const get = (i) => (open ? pts[i] : pts[((i % m) + m) % m]);
  const R = Math.ceil(sigma * 3), w = []; for (let j = -R; j <= R; j++) w.push(Math.exp(-(j * j) / (2 * sigma * sigma)));
  const out = [];
  for (let i = 0; i < m; i++) {
    if (fixed[i]) { out.push(pts[i]); continue; }
    let sx = 0, sy = 0, sw = 0;
    for (let j = -R; j <= R; j++) { const q = get(open ? Math.max(lo[i], Math.min(hi[i], i + j)) : i + j), ww = w[j + R]; sx += q[0] * ww; sy += q[1] * ww; sw += ww; }
    out.push([sx / sw, sy / sw]);
  }
  if (closed && !open) out.push(out[0]);
  return out;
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
export function plen(p) { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return l; }
function area(p) { let a = 0; for (let i = 1; i < p.length; i++) a += p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1]; return a / 2; }
