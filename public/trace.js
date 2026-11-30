// Van AI-lijntekening (pixels) naar vectoren. Puur rekenwerk, geen AI:
// dezelfde tekening geeft altijd hetzelfde resultaat.
//
// vectorize(gray, w, h, opts) -> { paths: [{pts, closed, layer}], fills: [{pts}] }
//   mode 'lijnen'      : hele foto, HOOFDLIJNEN (lange lijnen) + DETAILS (korte)
//   mode 'detail'      : hele foto, alles dunne DETAILS (gravure-achtig)
//   mode 'omtrek'      : Cutout: dikke OMTREK om het onderwerp + witte VULLING + dunne HOOFDLIJNEN binnenin
//   mode 'omtrekdetail': idem, met de lijnen binnenin als DETAILS

export function vectorize(gray, w, h, { mode = 'lijnen', minlen = 8, smooth = 1.25 } = {}) {
  const n = w * h, ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = gray[i] < 165 ? 1 : 0;
  clearBorder(ink, w, h);
  const cutout = mode === 'omtrek' || mode === 'omtrekdetail';
  const it = Math.round(smooth);

  // Cutout: buitenvorm uit het objectmasker = enige dikke lijn, plus witte vulling.
  let fills = [], outer = [], obj = null, near = null;
  if (cutout) {
    obj = objectMask(ink, w, h);
    const edge = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (obj[i] && (!obj[i - 1] || !obj[i + 1] || !obj[i - w] || !obj[i + w])) edge[i] = 1;
    }
    near = strokeBand(edge, ink, w, h); // de dikke buitenlijn zelf: daar geen dunne lijnen dubbel tekenen
    thin(edge, w, h);
    const minArea = n * 0.0004;
    outer = trace(edge, w).filter((p) => p.length > 8 && p[0][0] === p.at(-1)[0] && p[0][1] === p.at(-1)[1] && Math.abs(area(p)) > minArea)
      .map((p) => ({ pts: smoothKeepCorners(rdp(p, 0.8), true, it), closed: true, layer: 'OMTREK' }));
    fills = outer.map((p) => ({ pts: p.pts }));
  }

  const skel = ink.slice();
  thin(skel, w, h);
  const minL = Math.max(3, mode === 'detail' || mode === 'omtrekdetail' ? minlen * 0.5 : minlen);
  let raw = trace(skel, w);
  if (cutout) { // alleen binnen het onderwerp en niet bovenop de omtrek
    const keep = ([x, y]) => obj[y * w + x] && !near[y * w + x], cut = [];
    for (const p of raw) { let run = []; for (const q of p) { if (keep(q)) run.push(q); else { if (run.length) cut.push(run); run = []; } } if (run.length) cut.push(run); }
    raw = cut;
  }
  raw = raw.filter((p) => p.length > 1 && plen(p) >= minL);

  const big = Math.max(w, h) * 0.05;
  const layerOf = (p) => mode === 'omtrek' ? 'HOOFDLIJNEN' : mode === 'lijnen' && plen(p) >= big ? 'HOOFDLIJNEN' : 'DETAILS';
  const paths = raw.map((p) => {
    const closed = p.length > 3 && p[0][0] === p.at(-1)[0] && p[0][1] === p.at(-1)[1];
    let q = rdp(p, 0.6 + smooth * 0.4);
    q = rdp(smoothKeepCorners(q, closed, it), 0.25);
    return { pts: q, closed, layer: layerOf(p) };
  });
  return { paths: [...outer, ...paths], fills };
}

// Groei vanaf de omtrek naar binnen door de inkt, zolang de hele lijn nog meegroeit
// (zo stopt het vanzelf aan de binnenkant van de dikke buitenlijn), plus 2 px marge.
function strokeBand(edge, ink, w, h) {
  let band = edge.slice(), m = 0; for (const v of edge) m += v;
  for (let k = 0; k < 40; k++) {
    const nb = band.slice(); let add = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!band[i] && ink[i] && (band[i - 1] || band[i + 1] || band[i - w] || band[i + w])) { nb[i] = 1; add++; }
    }
    if (add < m * 0.3) break;
    band = nb;
  }
  return dilate(band, w, h, 2);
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
  let obj = objectMaskR(ink, w, h, R0), cnt = 0;
  for (let i = 0; i < obj.length; i++) cnt += obj[i];
  if (cnt < obj.length * 0.01) obj = objectMaskR(ink, w, h, R0 * 3);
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
