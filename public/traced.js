// De vectortekenaar van de site (trace.js) als gedeelde stappen: AI-lijntekening -> grijswaarden -> paden -> SVG/PNG.
// Keuze Niek (9 dec): een vectortekening wordt nooit als ruwe AI-uitvoer getoond, overal (Gallery, gedeelde map, downloads)
// staat de eigen overtrek op 100% detail. Make, de Gallery en de gedeelde pagina gebruiken dit bestand.
import { vectorize } from './trace.js';

export const MAXD = 2400; // de AI-tekening op (bijna) volle resolutie overtrekken: minder korrel
// Standaard detail voor nieuwe vectoren: instelling op de profielpagina (localStorage, ingelogd ook in profiles.settings)
export function defaultDetail() {
  let v = null; try { v = localStorage.getItem('traceDetail'); } catch {}
  return v !== null && v !== '' && +v >= 0 && +v <= 100 ? Math.round(+v) : 100;
}
export const open = (pts, closed) => (closed && pts.length > 2 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1] ? pts.slice(0, -1) : pts);
// Vloeiende kromme door de (al gladgemaakte) punten: Catmull-Rom als kubische Béziers.
export function curve(p, closed) {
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
// AI-tekening -> grijswaarden op wit (+ dekking als vorm, als de AI een doorzichtige, wit gevulde figuur gaf)
export function grayOf(src) {
  const s = Math.min(1, MAXD / Math.max(src.width, src.height)), w = Math.round(src.width * s), h = Math.round(src.height * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h), a = new Uint8Array(w * h); let clear = 0;
  for (let i = 0, j = 0; i < g.length; i++, j += 4) { const al = d[j + 3] / 255; g[i] = al * (.299 * d[j] + .587 * d[j + 1] + .114 * d[j + 2]) + (1 - al) * 255; a[i] = d[j + 3] > 128 ? 1 : 0; clear += 1 - a[i]; }
  // Alleen een bruikbare alfa als het onderwerp echt wit gevuld is; anders de vorm uit de lijnen halen.
  let solid = 0, light = 0; for (let i = 0; i < g.length; i++) if (a[i]) { solid++; if (g[i] > 200) light++; }
  return { w, h, gray: g, alpha: clear > g.length * 0.01 && light > solid * 0.35 ? a : null };
}
// Detail in procenten: 100% houdt alles, lager laat steeds langere korte stukjes weg, 0% laat alle binnenlijnen weg
export function traceGray(g, detail = 100, mode = 'omtrek') {
  const p = detail / 100, res = vectorize(g.gray, g.w, g.h, { alpha: g.alpha, mode, minlen: 60 * (1 - p) ** 2, smooth: 2 });
  if (!p) res.paths = res.paths.filter((q) => q.layer !== 'LIJNEN');
  return res;
}
// Witte vulling, haarlijnen binnenin en de buitenrand (1 px), breedtes gelijk bij zoomen.
export const linesSvg = (res, hw = 0.35, hc = '#222') => (res.fills.length ? '<path d="' + res.fills.map((f) => curve(f.pts, true)).join('') + '" fill="#fff" fill-rule="evenodd"/>' : '')
  + ['LIJNEN', 'OMTREK'].map((L) => { const d = res.paths.filter((p) => p.layer === L).map((p) => curve(p.pts, p.closed)).join(''); return d ? '<path d="' + d + '" fill="none" stroke="' + (L === 'OMTREK' ? '#000' : hc) + '" stroke-width="' + (L === 'OMTREK' ? 1 : hw) + '" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>' : ''; }).join('');
// Omtrek en haarlijn in pixels van het bestand (u = 1 bestandspixel in tekeningeenheden).
export function paintLines(x, res, u, omtrekPx, hairPx, hairColor) {
  const P = (list, close) => new Path2D(list.map((p) => curve(p.pts, close || p.closed)).join(''));
  x.fillStyle = '#fff'; x.fill(P(res.fills, true), 'evenodd'); x.lineCap = x.lineJoin = 'round';
  for (const [L, wpx, col] of [['LIJNEN', hairPx, hairColor], ['OMTREK', omtrekPx, '#000']]) { const ps = res.paths.filter((p) => p.layer === L); if (ps.length) { x.lineWidth = wpx * u; x.strokeStyle = col; x.stroke(P(ps)); } }
}
export function bounds(res, w, h) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { pts } of [...res.paths, ...res.fills]) for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return x0 === Infinity ? [0, 0, w, h] : [x0, y0, x1, y1];
}
// PNG zoals de PNG-download in Make: bijgesneden op de tekening, op 2x, buitenrand 2 px, haarlijn 0,7 px
export function pngOf(res, w, h) {
  const [x0, y0, x1, y1] = bounds(res, w, h), k = 2, m = 8, c = document.createElement('canvas');
  c.width = Math.ceil((x1 - x0 + 2 * m) * k); c.height = Math.ceil((y1 - y0 + 2 * m) * k);
  const x = c.getContext('2d'); x.translate((m - x0) * k, (m - y0) * k); x.scale(k, k);
  paintLines(x, res, 1 / k, 2, 0.7, '#222');
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
// Hele beeldvlak van de AI-tekening als SVG (zelfde verhouding als de foto, dus de vergelijk-schuif past erop)
export const frameSvg = (res, w, h) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '">' + linesSvg(res) + '</svg>';

// Een opgeslagen vectortekening als overtrek op 100%: { svg, png } (Blobs). Bewaard in de cache van deze browser
// (tp-user: wordt bij uitloggen geleegd), zodat de Gallery niet bij elke keer openen opnieuw overtrekt.
const CACHE = 'tp-user', ckey = (key, ext) => location.origin + '/__traced/v1/' + encodeURIComponent(key) + '.' + ext;
const busy = new Map();
export async function cachedSvg(key) {
  try { const r = await (await caches.open(CACHE)).match(ckey(key, 'svg')); return r ? r.blob() : null; } catch { return null; }
}
export function tracedItem(key, getAi) {
  if (!busy.has(key)) busy.set(key, (async () => {
    let c = null; try { c = await caches.open(CACHE); } catch { /* geen cache (bv. privévenster): gewoon overtrekken */ }
    const [s, p] = c ? await Promise.all([c.match(ckey(key, 'svg')), c.match(ckey(key, 'png'))]) : [];
    if (s && p) return { svg: await s.blob(), png: await p.blob() };
    const blob = await getAi(), bmp = await createImageBitmap(blob), g = grayOf(bmp), res = traceGray(g, 100);
    const svg = new Blob([frameSvg(res, g.w, g.h)], { type: 'image/svg+xml' }), png = await pngOf(res, g.w, g.h);
    if (c) await Promise.all([c.put(ckey(key, 'svg'), new Response(svg)), c.put(ckey(key, 'png'), new Response(png))]).catch(() => {});
    return { svg, png };
  })().finally(() => busy.delete(key)));
  return busy.get(key);
}
