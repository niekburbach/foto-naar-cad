// Van AI-lijntekening (pixels) naar vectoren. Puur rekenwerk, geen AI:
// dezelfde tekening geeft altijd hetzelfde resultaat.
//
// vectorize(gray, w, h, opts) -> { paths: [{pts, closed, layer}], fills: [{pts}] }
//   mode 'lijnen'  : HOOFDLIJNEN (lange lijnen) + DETAILS (korte)
//   mode 'detail'  : idem, met meer korte lijntjes
//   mode 'omtrek'  : OMTREK (dikke lijnen) + DETAILS (dunne) + witte VULLING
//   mode 'silhouet': alleen de buitenvorm als gesloten CONTOUR + zwarte VULLING

export function vectorize(gray, w, h, { mode = 'lijnen', minlen = 8, smooth = 1.25 } = {}) {
  const n = w * h, ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = gray[i] < 165 ? 1 : 0;
  clearBorder(ink, w, h);

  let fills = [], paths = [];
  if (mode === 'omtrek' || mode === 'silhouet') {
    const obj = objectMask(ink, w, h);
    const edge = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (obj[i] && (!obj[i - 1] || !obj[i + 1] || !obj[i - w] || !obj[i + w])) edge[i] = 1;
    }
    thin(edge, w, h);
    const minArea = n * 0.0004;
    fills = trace(edge, w).filter((p) => p.length > 8 && p[0][0] === p.at(-1)[0] && p[0][1] === p.at(-1)[1] && Math.abs(area(p)) > minArea)
      .map((p) => ({ pts: rdp(p, 0.8) }));
    if (mode === 'silhouet') {
      paths = fills.map((f) => ({ pts: smoothKeepCorners(f.pts, true, Math.round(smooth)), closed: true, layer: 'CONTOUR' }));
      return { paths, fills: paths.map((p) => ({ pts: p.pts })) };
    }
  }

  const dist = mode === 'omtrek' ? distance(ink, w, h) : null;
  const skel = ink.slice();
  thin(skel, w, h);
  const minL = Math.max(3, mode === 'detail' ? minlen * 0.5 : minlen);
  const raw = trace(skel, w).filter((p) => p.length > 1 && plen(p) >= minL);

  // Bij 'omtrek': per pixel dik of dun (Otsu-drempel op de halve lijndikte),
  // en een lijn knippen waar hij van dik naar dun overgaat (bijv. omtrek -> nerf).
  let segs = raw.map((p) => ({ p, layer: null }));
  if (dist) {
    const all = []; for (const p of raw) for (const [x, y] of p) all.push([dist[y * w + x], 1]);
    const T = otsu(all);
    segs = [];
    for (const p of raw) {
      const f = p.map(([x, y]) => dist[y * w + x] >= T ? 1 : 0), m = f.slice(), R = 4;
      for (let i = 0; i < f.length; i++) { let s = 0, c = 0; for (let k = Math.max(0, i - R); k <= Math.min(f.length - 1, i + R); k++) { s += f[k]; c++; } m[i] = s * 2 >= c ? 1 : 0; }
      const runs = []; let st = 0;
      for (let i = 1; i <= m.length; i++) if (i === m.length || m[i] !== m[st]) { runs.push([st, i - 1, m[st]]); st = i; }
      for (let r = 0; r < runs.length; r++) if (runs.length > 1 && runs[r][1] - runs[r][0] < 8) runs[r][2] = r > 0 ? runs[r - 1][2] : runs[r + 1][2];
      const merged = []; for (const r of runs) { const l = merged.at(-1); if (l && l[2] === r[2]) l[1] = r[1]; else merged.push(r.slice()); }
      for (const [a, b, t] of merged) segs.push({ p: p.slice(Math.max(0, a - 1), b + 1), layer: t ? 'OMTREK' : 'DETAILS', whole: merged.length === 1 });
    }
  }
  const big = Math.max(w, h) * 0.05;
  paths = segs.filter(({ p }) => p.length > 1).map(({ p, layer, whole }) => {
    const closed = (whole !== false) && p.length > 3 && p[0][0] === p.at(-1)[0] && p[0][1] === p.at(-1)[1];
    let q = rdp(p, 0.6 + smooth * 0.4);
    q = rdp(smoothKeepCorners(q, closed, Math.round(smooth)), 0.25);
    return { pts: q, closed, layer: layer || (plen(p) >= big ? 'HOOFDLIJNEN' : 'DETAILS') };
  });
  return { paths, fills };
}

function clearBorder(E, w, h) {
  for (let x = 0; x < w; x++) { E[x] = 0; E[(h - 1) * w + x] = 0; }
  for (let y = 0; y < h; y++) { E[y * w] = 0; E[y * w + w - 1] = 0; }
}

// Object = alles wat niet vanaf de rand van het beeld bereikbaar is.
// Inkt wordt eerst 2 px dikker gemaakt zodat kleine kieren in de omtrek dicht zijn.
function objectMask(ink, w, h) {
  const n = w * h, R = 2, wall = dilate(ink, w, h, R), bg = new Uint8Array(n), stack = [];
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
  // terug krimpen met R: object = niet-achtergrond, daarna R px eroderen
  let obj = new Uint8Array(n); for (let i = 0; i < n; i++) obj[i] = bg[i] ? 0 : 1;
  const inv = new Uint8Array(n); for (let i = 0; i < n; i++) inv[i] = obj[i] ? 0 : 1;
  const grown = dilate(inv, w, h, R);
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
// Chamfer-afstand (3-4) tot de dichtstbijzijnde witte pixel, in pixels.
function distance(ink, w, h) {
  const n = w * h, d = new Float32Array(n), BIG = 1e9;
  for (let i = 0; i < n; i++) d[i] = ink[i] ? BIG : 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; if (!d[i]) continue;
    d[i] = Math.min(d[i], d[i - 1] + 3, d[i - w] + 3, d[i - w - 1] + 4, d[i - w + 1] + 4);
  }
  for (let y = h - 2; y > 0; y--) for (let x = w - 2; x > 0; x--) {
    const i = y * w + x; if (!d[i]) continue;
    d[i] = Math.min(d[i], d[i + 1] + 3, d[i + w] + 3, d[i + w + 1] + 4, d[i + w - 1] + 4);
  }
  for (let i = 0; i < n; i++) d[i] /= 3;
  return d;
}
// Otsu-drempel op [waarde, gewicht]-paren.
function otsu(pairs) {
  if (!pairs.length) return Infinity;
  const B = 64, max = Math.max(...pairs.map((p) => p[0])) || 1, hist = new Float64Array(B);
  for (const [v, wgt] of pairs) hist[Math.min(B - 1, Math.floor(v / max * (B - 1)))] += wgt;
  let tot = 0, sum = 0; for (let i = 0; i < B; i++) { tot += hist[i]; sum += i * hist[i]; }
  let wB = 0, sB = 0, best = -1, thr = B - 1;
  for (let i = 0; i < B - 1; i++) {
    wB += hist[i]; if (!wB) continue; const wF = tot - wB; if (!wF) break;
    sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = i; }
  }
  return Math.max(1.2, (thr + 1) / (B - 1) * max);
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
function trace(E, w) {
  const N = [-w, 1, w, -1, -w + 1, w + 1, w - 1, -w - 1], vis = new Uint8Array(E.length), paths = [];
  const deg = (i) => { let d = 0; for (const o of N) d += E[i + o]; return d; };
  const step = (c) => { for (const o of N) { const q = c + o; if (E[q] && !vis[q]) return q; } return -1; };
  const run = (s) => { const p = []; let c = s; for (let nx; (nx = step(c)) >= 0; c = nx) { vis[nx] = 1; p.push(nx); } return p; };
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
// Gladmaken zonder hoeken weg te ronden: knip bij knikken > 35 graden.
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
