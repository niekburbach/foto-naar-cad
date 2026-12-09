// Scrollreeks op de startpagina: brommerrijder uit de gouache-header, echte foto, vijf stijlen, omgevingen, 3D.
import * as T from 'three';

const $ = (id) => document.getElementById(id);
const stage = $('stage'), scroller = $('scroll');
const K = [['gouache', 'Gouache', 'Rietveld Schröder House'], ['retro', 'Retro', 'Atomium'], ['editorial', 'Editorial', 'Pantheon'], ['aquarel', 'Watercolour', 'Sagrada Família'], ['vector', 'Vector', 'Villa Savoye']]; // vector helemaal rechts
const ED = K.findIndex(([k]) => k === 'editorial'); // ligt bovenop bij het samenkomen
$('slots').innerHTML = K.map(([k, n, b], i) => `<div class="slot" id="s${i}"><div class="env" id="e${i}"><img src="/onboarding/env-${k}.webp?v=2" alt="${b}, ${n.toLowerCase()} style" loading="${i ? 'lazy' : 'eager'}"></div><div class="char" id="c${i}"${i ? '' : ' style="display:none"'}><img src="/onboarding/brommer-${k}.webp?v=2" alt="Scooter rider, ${n}"></div><div class="bld">${b}</div><div class="lbl">${n}</div></div>`).join('');
const slots = K.map((_, i) => ({ el: $('s' + i), env: $('e' + i), ch: $('c' + i) }));
slots[ED].el.style.zIndex = 2;
const hchar = $('hchar'), photo = $('photo'), pbar = $('pbar'), cv = $('c3d'), lens = $('lens');
const caps = [...document.querySelectorAll('.cap')];
// Vijf 2D-versies vanuit de nieuwe 3D-hoek: bij scrollen snel doorbladeren.
const FLIP = [['editorial', 'Editorial'], ['gouache', 'Gouache'], ['retro', 'Retro'], ['aquarel', 'Watercolour'], ['vector', 'Vector']]; // één ronde, editorial eerst, vector als laatste
const flip = $('flip'); flip.innerHTML = FLIP.map(([k, n]) => `<img src="/onboarding/hoek-${k}.webp?v=2" alt="Scooter rider from the 3D angle, ${n}" loading="lazy">`).join('');
const flipImgs = [...flip.children];
const AR = 784 / 816; // hoogte/breedte van de brommerbeelden
const EL_END = (22 * Math.PI) / 180; // eindhoek van bovenaf, parallelle projectie
const AZ0 = -Math.PI / 2; // camera links van het model: zijaanzicht met de neus naar rechts, zoals de 2D-beelden
const EL0 = 0.14; // beginhoek van bovenaf (8°)
// waar de brommer in de beelden staat (816x784): x 57-798, y 123-768
const BX0 = 57 / 816, BX1 = 798 / 816, BY0 = 123 / 784, BY1 = 768 / 784;

const cl = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), seg = (p, a, b) => cl((p - a) / (b - a));
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2), lerp = (a, b, t) => a + (b - a) * t;
const place = (el, x, y, w, h, o = 1, extra = '') => { el.style.width = w + 'px'; if (h != null) el.style.height = h + 'px'; el.style.transform = `translate3d(${x}px,${y}px,0)${extra}`; el.style.opacity = o; };

// ---------- 3D ----------
let three = null, loading = false;
async function load3d() {
  if (loading) return; loading = true;
  try {
    const renderer = new T.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
    renderer.outputColorSpace = T.SRGBColorSpace; renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    const scene = new T.Scene();
    scene.add(new T.HemisphereLight(0xfffbef, 0xcfc2a0, 2.6));
    const sun = new T.DirectionalLight(0xffffff, 1.3); sun.position.set(2, 4, 3); scene.add(sun);
    const { GLTFLoader } = await import('/vendor/jsm/loaders/GLTFLoader.js');
    const g = await new GLTFLoader().loadAsync('/onboarding/brommer.glb');
    g.scene.traverse((m) => { if (m.isMesh) { m.material.side = T.DoubleSide; m.material.metalness = 0; m.material.roughness = 0.95; } });
    const box = new T.Box3().setFromObject(g.scene), c = box.getCenter(new T.Vector3()), sz = box.getSize(new T.Vector3());
    g.scene.position.sub(c); scene.add(g.scene); g.scene.updateMatrixWorld(true);
    // punten van het model, om uit te rekenen waar het op het scherm staat
    const pts = []; g.scene.traverse((m) => { if (m.isMesh) { const a = m.geometry.attributes.position, st = Math.max(1, Math.floor(a.count / 4000)); for (let i = 0; i < a.count; i += st) pts.push(new T.Vector3().fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld)); } });
    const R = sz.length() / 2;
    const persp = new T.PerspectiveCamera(30, 1, R / 100, R * 2000), ortho = new T.OrthographicCamera(-1, 1, 1, -1, R / 100, R * 2000);
    three = { renderer, scene, persp, ortho, R, pts, sz };
    frame();
  } catch (e) { console.warn('3D niet geladen', e); $('loading3d').textContent = ''; }
}
function cam3d(az, el, fov, iso, W, H) {
  const { persp, ortho, R } = three;
  const half = (R * 1.25) / Math.min(1, (W / H) * 1.3); // halve hoogte van het beeld op het model: zelfde grootte bij elke lens (dolly-zoom)
  const dir = new T.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  let cam;
  if (iso) { cam = ortho; const a = W / H; Object.assign(ortho, { top: half, bottom: -half, left: -half * a, right: half * a }); ortho.position.copy(dir).multiplyScalar(R * 6); }
  else { cam = persp; persp.fov = fov; persp.aspect = W / H; persp.position.copy(dir).multiplyScalar(half / Math.tan((fov * Math.PI) / 360)); }
  // near/far strak om het model: anders te weinig dieptenauwkeurigheid bij de telelens (2,5°) en flikkert de textuur (z-fighting)
  const d = cam.position.length(); cam.near = Math.max(d - R * 1.2, d * 0.02); cam.far = d + R * 1.2;
  cam.lookAt(0, 0, 0); cam.updateProjectionMatrix();
  return cam;
}
function draw3d(az, el, fov, iso, W, H) {
  const { renderer, scene } = three, cam = cam3d(az, el, fov, iso, W, H);
  const s = renderer.getSize(new T.Vector2()); if (s.x !== W || s.y !== H) renderer.setSize(W, H, false);
  renderer.render(scene, cam);
}

// Rechthoek (x, y, breedte) voor een brommerbeeld dat precies over het 3D-model in de beginstand valt.
let tKey = '', tRect = null;
function target3d(W, H) {
  const key = W + 'x' + H; if (key === tKey) return tRect;
  const cam = cam3d(AZ0, EL0, 30, false, W, H); cam.updateMatrixWorld();
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const v = new T.Vector3();
  for (const q of three.pts) { v.copy(q).project(cam); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
  const L = ((x0 + 1) / 2) * W, Rt = ((x1 + 1) / 2) * W, Tp = ((1 - y1) / 2) * H, B = ((1 - y0) / 2) * H;
  const w = ((Rt - L) / (BX1 - BX0) + (B - Tp) / ((BY1 - BY0) * AR)) / 2;
  tKey = key; return (tRect = [(L + Rt) / 2 - (w * (BX0 + BX1)) / 2, (Tp + B) / 2 - (w * AR * (BY0 + BY1)) / 2, w]);
}

// ---------- schaduw van de brommer in de header ----------
// Licht komt van links: schaduwen vallen naar rechts, plat en iets naar achteren, net als bij de mensen op het gras.
// De kleur volgt de ondergrond: koel donkergroen op het gras, warm grijsbruin op het pad.
const GV = 764 / 784, WR = 216 / 816, WF = 716 / 816, WM = (WR + WF) / 2; // wielen raken de grond op 97,4%; achter- en voorwiel
const ROT = 4.8; // evenwijdig aan de rand van pad en gras (gemeten in de header)
const shadowCv = $('hshadow'); let shKey = '';
function buildShadow(W, H, ix, iy, iw, ih, sx, sy, sw) {
  const bg = document.querySelector('#hero img.bg'), bi = hchar.querySelector('img');
  if (!bg.complete || !bg.naturalWidth || !bi.complete || !bi.naturalWidth) return;
  const key = [W, H, sx | 0, sy | 0, sw | 0].join(); if (key === shKey) return;
  try {
    const sh = sw * AR, px = sx + sw * WM, py = sy + sh * GV, k = 0.6, s = 0.09, r = (ROT * Math.PI) / 180;
    const m = document.createElement('canvas'); m.width = W; m.height = H; const mc = m.getContext('2d');
    const ground = () => { mc.setTransform(1, 0, 0, 1, 0, 0); mc.translate(px, py); mc.rotate(r); mc.translate(-px, -py); }; // zelfde kanteling als de brommer
    // 1. slagschaduw: het silhouet plat op de grond gelegd, naar rechts (licht van links)
    mc.filter = 'blur(1px)';
    for (let j = -2; j <= 2; j++) { ground(); mc.translate(0, j * sw * 0.008); mc.transform(1, 0, -k, s, k * py, py * (1 - s)); mc.drawImage(bi, sx, sy, sw, sh); }
    // 2. contactschaduw: donker precies onder de banden, zacht ertussen
    ground(); mc.fillStyle = '#000';
    mc.filter = 'blur(1.5px)';
    for (const f of [WR, WF]) { mc.beginPath(); mc.ellipse(sx + sw * f - sw * 0.008, py + sw * 0.004, sw * 0.068, sw * 0.011, 0, 0, 7); mc.fill(); }
    mc.filter = 'blur(3px)'; mc.globalAlpha = 0.55;
    mc.beginPath(); mc.ellipse(px - sw * 0.02, py + sw * 0.002, sw * 0.3, sw * 0.016, 0, 0, 7); mc.fill(); mc.globalAlpha = 1;
    const bx = Math.max(0, Math.floor(sx - 30)), by = Math.max(0, Math.floor(sy + sh * 0.5));
    const bw = Math.min(W, Math.ceil(sx + sw + k * sh + 60)) - bx, bh = Math.min(H, Math.ceil(py + sw * 0.15 + 30)) - by;
    if (bw <= 0 || bh <= 0) return;
    shadowCv.width = W; shadowCv.height = H; shadowCv.style.width = W + 'px'; shadowCv.style.height = H + 'px';
    const c = shadowCv.getContext('2d', { willReadFrequently: true });
    c.drawImage(bg, ix, iy, iw, ih);
    const B = c.getImageData(bx, by, bw, bh), M = mc.getImageData(bx, by, bw, bh).data, d = B.data;
    const GR = [0.74, 0.81, 0.88], PA = [0.83, 0.8, 0.82]; // pad: gemeten aan de schaduwen van de wandelaars op het pad; gras even veel lichter gemaakt
    for (let i = 0; i < d.length; i += 4) {
      const a = Math.min(1, M[i + 3] / 255);
      if (a < 0.01) { d[i + 3] = 0; continue; }
      const t = cl((d[i + 1] - d[i] + 20) / 35); // groen > rood = gras
      d[i] *= lerp(PA[0], GR[0], t); d[i + 1] *= lerp(PA[1], GR[1], t); d[i + 2] *= lerp(PA[2], GR[2], t); d[i + 3] = a * 255;
    }
    c.clearRect(0, 0, W, H); c.putImageData(B, bx, by);
    shKey = key;
  } catch (e) { console.warn('schaduw', e); shKey = key; }
}
for (const im of [document.querySelector('#hero img.bg'), hchar.querySelector('img')]) im.addEventListener('load', () => { shKey = ''; frame(); });

// ---------- scène rond de scooter ----------
// Vectortekeningen (door de vectortool van de site gehaald, zelfde hoek als de vector-scooter) op een onzichtbaar raster op de grond, in de richting van de scooter.
// h = echte hoogte in meters, ar = breedte/hoogte van het beeld; de voeten staan onderaan in het midden.
const sceneSvg = $('scene'), tailSvg = $('sceneTail'); let tailEnd = 0;
const PEOPLE = [['man-koffer', 1.8, 0.475], ['ouderen', 1.7, 0.612], ['jongen-rent', 1.35, 0.598], ['vriendinnen', 1.7, 0.622], ['kinderwagen', 1.7, 0.695], ['tiener', 1.75, 0.36], ['vader-kind', 2.25, 0.391], ['kinderen-bal', 1.3, 1.021], ['vrouw-tas', 1.7, 0.469], ['stel', 1.8, 0.655], ['jogger', 1.7, 0.5], ['vrouw-hond', 1.7, 0.761]];
const GREEN = [['boom-rond', 4.2, 0.724], ['kamerplant', 1.1, 0.87], ['boom-rond', 4.8, 0.724], ['struik', 0.9, 1.1], ['olijf', 3.4, 0.99], ['gras', 1.2, 0.76], ['den', 4.6, 0.803], ['palm', 3.8, 1.076]]; // bomen iets kleiner dan echt, anders overheersen ze
const GRID = 3.6; // meter tussen knooppunten
const NODES = [];
for (let i = -7; i <= 7; i++) for (let j = -7; j <= 7; j++) if (i || j) NODES.push({ i, j, dist: Math.hypot(i, j) + ((i * 7 + j * 13) % 5) * 0.01 });
NODES.sort((a, b) => a.dist - b.dist); // van binnen naar buiten
const ROTY = -Math.PI / 4; // raster staat net zo gedraaid als de scooter
const rot = (x, z) => [x * Math.cos(ROTY) - z * Math.sin(ROTY), x * Math.sin(ROTY) + z * Math.cos(ROTY)];
let sceneKey = '', scenePlan = [];
function planScene(W, H, P, pxm) {
  // welke tekening op welk knooppunt, zonder overlap; per schermgrootte één keer uitrekenen
  const key = [W, H, pxm | 0].join(); if (key === sceneKey) return scenePlan;
  const [sx, sy] = P(0, 0, 0), boxes = [[sx - 1.2 * pxm, sy - 2 * pxm, sx + 1.2 * pxm, sy + 0.2 * pxm]]; // plek van de scooter
  const plan = []; let pi = 0, gi = 0;
  { // lopende kat op het knooppunt vlak achter de scooter (in beeld er recht boven)
    const [x, z] = rot(GRID, -GRID), [gx, gy, dep] = P(x, 0, z), h = 0.9 * pxm, w = h * 0.892, b = [gx - w / 2, gy - h, gx + w / 2, gy];
    boxes.push(b); plan.push({ name: 'kat', x: b[0], y: b[1], w, h, dep, row: -2 });
  }
  for (const n of NODES) {
    if (n.i === 1 && n.j === -1) continue; // daar loopt de kat
    const [x, z] = rot(n.i * GRID, n.j * GRID), [gx, gy, dep] = P(x, 0, z);
    if (gx < -W * 0.1 || gx > W * 1.1 || gy < 0 || gy > H * 1.5) continue; // ver buiten beeld (half in beeld mag); onder het beeld loopt de scène door in #tail
    // om en om: twee keer mensen, één keer groen; past de eerste keus niet, dan de volgende uit dezelfde of de andere lijst
    const wantGreen = plan.length % 3 === 2, m = 0.15 * pxm;
    const tries = [...(wantGreen ? GREEN : PEOPLE).map((_, q) => [wantGreen, q]), ...(wantGreen ? PEOPLE : GREEN).map((_, q) => [!wantGreen, q])];
    let pick = null;
    for (const [g, q] of tries) {
      const list = g ? GREEN : PEOPLE, [name, hm, ar] = list[((g ? gi : pi) + q) % list.length];
      const h = hm * pxm, w = h * ar, b = [gx - w / 2, gy - h, gx + w / 2, gy];
      if (b[0] < Math.max(W * 0.3, 420) && b[1] < H * 0.36) continue; // vrij houden onder de tekst linksboven
      if (boxes.some((o) => b[0] < o[2] + m && b[2] > o[0] - m && b[1] < o[3] + m && b[3] > o[1] - m)) continue; // geen overlap
      pick = { g, q, name, w, h, b }; break;
    }
    if (!pick) continue;
    const { name, w, h, b } = pick; boxes.push(b);
    if (pick.g) gi += pick.q + 1; else pi += pick.q + 1;
    plan.push({ name, x: b[0], y: b[1], w, h, dep, row: n.j - n.i, gx }); // row: rij in beeld, 0 = rij van de scooter, hoger = lager in beeld
  }
  { // keuze Niek: rennende jongen (links naast de scooter) en struik (rechtsonder) wisselen van plek
    const pick = (n, row, far) => plan.filter((o) => o.name === n && o.row === row).sort((p, q) => far * (q.gx - p.gx))[0];
    const a = pick('jongen-rent', 0, -1), b = pick('struik', 2, 1), size = { 'jongen-rent': [1.35, 0.598], struik: [0.9, 1.102] };
    if (a && b) for (const [o, n] of [[a, 'struik'], [b, 'jongen-rent']]) {
      const h = size[n][0] * pxm, w = h * size[n][1], fy = o.y + o.h - (n === 'struik' ? 0.45 * pxm : 0); Object.assign(o, { name: n, x: o.gx - w / 2, y: fy - h, w, h }); // struik iets hoger (keuze Niek)
    }
  }
  plan.forEach((o, k) => (o.k = k)); plan.sort((a, b) => a.dep - b.dep); // achterste eerst
  sceneKey = key; return (scenePlan = plan);
}
function drawScene(W, H, halfV, zs, t) {
  sceneSvg.style.opacity = t > 0 ? 1 : 0;
  if (!three || t <= 0) return;
  const { sz, R } = three, az = AZ0 + Math.PI * 2 + Math.PI / 4, el = EL_END;
  const d = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  const rv = [d[2], 0, -d[0]], rl = Math.hypot(rv[0], rv[2]); rv[0] /= rl; rv[2] /= rl; // rechts = up x d
  const uv = [d[1] * rv[2] - d[2] * rv[1], d[2] * rv[0] - d[0] * rv[2], d[0] * rv[1] - d[1] * rv[0]]; // omhoog = d x rechts
  const M = Math.max(sz.x, sz.z) / 1.85, s = (H / (2 * R * halfV)) * zs; // wereld per meter, pixels per wereld
  const dl = Math.hypot(d[0], d[2]), dh = [d[0] / dl, d[2] / dl]; // horizontaal naar de kijker toe
  const P = (x, y, z) => { const wx = (x * rv[0] + z * dh[0]) * M, wz = (x * rv[2] + z * dh[1]) * M, wy = y * M - sz.y / 2; return [W / 2 + s * (wx * rv[0] + wz * rv[2]), H / 2 - s * (wx * uv[0] + wy * uv[1] + wz * uv[2]), wx * d[0] + wz * d[2]]; };
  const plan = planScene(W, H, P, s * M), N = plan.length || 1;
  if (sceneSvg.dataset.key !== sceneKey) { // elementen alleen opnieuw maken als het plan verandert
    sceneSvg.innerHTML = tailSvg.innerHTML = plan.map((o) => `<image href="/onboarding/scene/${o.name.includes('.') ? o.name : o.name + '.svg'}?v=8" x="${o.x}" width="${o.w}" height="${o.h}"/>`).join('');
    sceneSvg.dataset.key = sceneKey;
  }
  const TAIL_ROWS = 3; // keuze Niek: de scène stopt na de derde rij onder de scooter
  let bottom = 0; for (const o of plan) if (o.row <= TAIL_ROWS) bottom = Math.max(bottom, o.y + o.h);
  tailEnd = bottom;
  plan.forEach((o, i) => {
    if (o.row > TAIL_ROWS) { sceneSvg.children[i].setAttribute('opacity', 0); tailSvg.children[i].setAttribute('opacity', 0); return; }
    const st = (o.k / N) * 0.7, a = ease(seg(t, st, st + 0.3)), y = o.y + (1 - a) * 14;
    for (const im of [sceneSvg.children[i], tailSvg.children[i]]) { im.setAttribute('y', y); im.setAttribute('opacity', a); }
  });
}

// ---------- scroll ----------
function frame() {
  const W = stage.clientWidth, H = stage.clientHeight, narrow = W < 640;
  const tot = scroller.offsetHeight - H, q = cl(-scroller.getBoundingClientRect().top / Math.max(1, tot));
  const p = q * 1.09; // de oude reeks loopt tot p = 1, daarna uitzoomen en de scène; meteen daarna verder scrollen (keuze Niek)
  $('hint').style.opacity = 1 - seg(p, 0.005, 0.03);
  if (p > 0.25 && !loading) load3d();

  // header-afbeelding: cover, onderkant uitgelijnd
  const IA = 2400 / 1350; let iw, ih; if (W / H > IA) { iw = W; ih = W / IA; } else { ih = H; iw = H * IA; }
  const ix = (W - iw) / 2, iy = H - ih;
  // keuze Niek: de brommer begint direct bij de eerste scrolltik te bewegen (snelle start, zachte landing)
  const lift = 1 - (1 - seg(p, 0, 0.14)) ** 3;
  const hero = $('hero'); hero.style.opacity = 1 - seg(p, 0.08, 0.17); hero.style.transform = `scale(${1 + lift * 0.06})`; hero.style.transformOrigin = '75% 90%';
  const hs = $('hspot'); hs.style.opacity = hero.style.opacity; document.querySelector('.h-title').style.opacity = hero.style.opacity; // lichte vlek ligt over de brommer heen

  // rij met vijf kaarten
  const pad = Math.max(W * 0.03, 16), gap = cl(W * 0.012, 8, 18);
  // smal scherm: 3 + 2 kaarten in twee rijen, breed: vijf naast elkaar
  const cw = narrow ? (W - 2 * pad - 2 * gap) / 3 : Math.min((W - 2 * pad - 4 * gap) / 5, H * 0.5 * 0.75), chh = cw / 0.75;
  const x0 = (W - 5 * cw - 4 * gap) / 2, y0 = H - chh - Math.max(80, H * 0.13);
  const slotXY = (i) => {
    if (!narrow) return [x0 + i * (cw + gap), y0];
    const r = i < 3 ? 0 : 1, n = r ? 2 : 3, c = r ? i - 3 : i, rx = (W - n * cw - (n - 1) * gap) / 2;
    return [rx + c * (cw + gap), Math.max(H * 0.3, 200) + r * (chh + 36)];
  };
  const charIn = (i) => { const w = cw * 0.94, [sx0, sy0] = slotXY(i); return [sx0 + (cw - w) / 2, sy0 + chh * 0.96 - w * AR, w]; };

  // brommer: op het pad -> opgetild -> groot -> naar kaart 1
  // staat op het pad tussen het rennende kind en het liggende stel; schaal = volwassenen op het gras
  const sw = ih * 0.178 / AR, sx = cl(ix + iw * 0.505 - sw * WM, 8, W - sw - 8), sy = iy + ih * 0.893 - sw * AR * GV;
  if (lift < 1) buildShadow(W, H, ix, iy, iw, ih, sx, sy, sw);
  shadowCv.style.opacity = 1 - cl(lift * 6);
  const bw = Math.min(narrow ? W * 0.8 : W * 0.4, H * 0.5 / AR), bx = narrow ? (W - bw) / 2 : W * 0.6 - bw / 2, by = narrow ? H * 0.55 - bw * AR / 2 : H * 0.54 - bw * AR / 2;
  const row = ease(seg(p, 0.35, 0.45)), merge = ease(seg(p, 0.6, 0.66));
  const [tx, ty, tw] = charIn(0);
  let x = lerp(sx, bx, lift), y = lerp(sy, by, lift) - Math.sin(lift * Math.PI) * H * 0.08, w = lerp(sw, bw, lift);
  x = lerp(x, tx, row); y = lerp(y, ty, row); w = lerp(w, tw, row);
  // samenkomen: alles gaat naar de plek van het 3D-model, editorial ligt bovenop en gaat er exact in over
  const tg = three ? target3d(W, H) : [W / 2 - w / 2, H * 0.5 - (w * AR) / 2, w];
  const fade = seg(p, 0.6, 0.665), edOut = seg(p, 0.67, 0.69);
  // in de header: verf/papiertextuur en iets warmere, zachtere kleuren zodat hij in de gouache past
  const paint = lift < 1 && row < 1 ? `url(#paint) saturate(${lerp(0.82, 1, lift)}) sepia(${lerp(0.14, 0, lift)}) contrast(${lerp(0.92, 1, lift)}) brightness(${lerp(1.03, 1, lift)}) ` : '';
  hchar.style.filter = (paint + (lift > 0 && lift < 1 ? `drop-shadow(0 ${30 * Math.sin(lift * Math.PI)}px 18px rgba(29,29,27,.28))` : '')) || 'none';
  place(hchar, lerp(x, tg[0], merge), lerp(y, tg[1], merge), lerp(w, tg[2], merge), null, 1 - fade, ` rotate(${ROT * (1 - lift) + Math.sin(lift * Math.PI) * -5}deg)`);

  // echte foto schuift eroverheen en weer weg
  const pin = ease(seg(p, 0.2, 0.26)), pout = ease(seg(p, 0.3, 0.34));
  place(photo, bx, by, bw, bw * AR, pin > 0 && pout < 1 ? 1 : 0);
  photo.style.clipPath = `inset(0 ${(1 - pin) * 100}% 0 ${pout * 100}%)`;
  pbar.style.height = '100%'; pbar.style.left = `calc(${(pout > 0 ? pout : pin) * 100}% - 1.5px)`;
  pbar.style.opacity = (pin > 0 && pin < 1) || (pout > 0 && pout < 1) ? 1 : 0;

  // kaarten: 1 staat al, 2-5 schuiven van rechts, dan groeit de omgeving
  const env = ease(seg(p, 0.48, 0.58));
  slots.forEach((s, i) => {
    const r = i ? ease(seg(p, 0.35 + i * 0.015, 0.44 + i * 0.015)) : row;
    const [px, py] = slotXY(i);
    // kaart groeit zo dat het figuur erin precies op het 3D-model valt
    const w2 = cw * 0.94, lx = (cw - w2) / 2, ly = chh * 0.96 - w2 * AR, f = tg[2] / w2;
    const sx2 = lerp(i ? lerp(W + 30 + i * cw * 0.35, px, r) : px, tg[0] - f * lx, merge), sy2 = lerp(py, tg[1] - f * ly, merge);
    place(s.el, sx2, sy2, cw, chh, (i ? (r > 0 ? 1 : 0) : row > 0 ? 1 : 0) * (1 - (i === ED ? edOut : fade)), ` scale(${lerp(1, f, merge)})`);
    s.env.style.clipPath = `circle(${env * 95}% at 50% 74%)`; s.env.style.opacity = 1 - fade;
    // keuze Niek: tijdens het samenkomen vervagen de randen van de rechthoeken langzaam (zachte rand groeit mee)
    if (merge > 0) {
      const F = (merge * 28).toFixed(2) + '%', g = (d) => `linear-gradient(${d},transparent,#000 ${F},#000 calc(100% - ${F}),transparent)`;
      const m = `${g('to right')},${g('to bottom')}`;
      s.env.style.maskImage = s.env.style.webkitMaskImage = m; s.env.style.maskComposite = 'intersect'; s.env.style.webkitMaskComposite = 'source-in';
    } else if (s.env.style.maskImage) { s.env.style.maskImage = s.env.style.webkitMaskImage = ''; }
    if (i) { s.ch.style.width = w2 + 'px'; s.ch.style.transform = `translate3d(${lx}px,${ly}px,0)`; }
    const lo = 1 - seg(p, 0.6, 0.62);
    s.el.querySelector('.lbl').style.opacity = r * lo;
    s.el.querySelector('.bld').style.opacity = env * lo;
  });

  // teksten
  for (const c of caps) { const a = +c.dataset.a, b = +c.dataset.b, o = Math.min(seg(p, a, a + 0.02), 1 - seg(p, b - 0.02, b)); c.style.opacity = o; c.style.transform = `translateY(${(1 - o) * 14}px)`; }

  // 3D: verschijnt, draait (altijd van bovenaf), dolly-zoom naar groothoek, dan terug naar isometrie in een nieuwe hoek
  const a3 = ease(seg(p, 0.65, 0.67)); // onder editorial, die daarna wegvaagt
  cv.style.opacity = a3; $('loading3d').style.opacity = a3 && !three ? 1 : 0;
  const orbit = ease(seg(p, 0.69, 0.8)), wide = ease(seg(p, 0.7, 0.79)), snap = ease(seg(p, 0.8, 0.87));
  let fov = lerp(30, 100, wide); fov = lerp(fov, 2.5, snap);
  const iso = p >= 0.87;
  const az = AZ0 + lerp(0, Math.PI * 2, orbit) + snap * (Math.PI / 4); // nieuwe hoek: schuin voor-rechts
  // één rondje waarin de camera over het model vliegt: omhoog tot bijna recht boven (86°) en weer terug; eindhoek 22° (keuze Niek), nooit van onder
  const el = lerp(lerp(EL0, EL_END, snap), 1.5, Math.sin(Math.PI * orbit));
  lens.style.opacity = seg(p, 0.66, 0.69) * (1 - seg(p, 0.97, 1));
  lens.querySelector('b').textContent = iso ? 'Axonometric' : Math.round(fov) + '°';
  lens.querySelector('span').textContent = iso ? 'parallel projection' : fov > 70 ? 'wide angle' : fov < 12 ? 'telephoto' : 'lens';
  // doorbladeren: één ronde door de vijf stijlen, eindigt en blijft op vector.
  // De beelden zijn gemaakt van een render met precies deze camera, dus ze liggen exact op het 3D-model:
  // in het beeld (704x840) staat het midden van het model op (361.8, 383.2), en 1 R = 590.3 px.
  const fo = seg(p, 0.875, 0.895), fl = seg(p, 0.9, 0.98) * (FLIP.length - 1);
  const zoom = ease(seg(p, 1.0, 1.06)), zs = lerp(1, 0.55, zoom); // uitzoomen aan het eind
  const halfV = (1.25 / Math.min(1, (W / H) * 1.3)), k = (H / (2 * halfV)) / 590.3 * zs;
  flip.style.width = 704 * k + 'px'; flip.style.height = 840 * k + 'px';
  const dy = zoom * H * 0.06; // scène iets lager, onder de tekst
  flip.style.transform = `translate(${W / 2 - 361.8 * k}px,${H / 2 + dy - 383.2 * k}px)`; flip.style.opacity = fo;
  const fi = Math.floor(fl), fr = ease(cl((fl - fi) * 3 - 1)); // korte overvloeier aan het eind van elke stap
  flipImgs.forEach((im, i) => { im.style.opacity = i === fi ? 1 : i === fi + 1 ? fr : 0; });
  const shown = fr > 0.5 && fi + 1 < FLIP.length ? fi + 1 : fi;
  if (fo > 0) { lens.querySelector('b').textContent = FLIP[shown][1]; lens.querySelector('span').textContent = 'from the new angle'; }
  cv.style.opacity = a3 * (1 - fo);
  if (three && a3 > 0) draw3d(az, el, fov, iso, W, H);
  tailSvg.style.top = -H + 'px'; tailSvg.style.height = H * 1.6 + 'px'; // zelfde coördinaten als het podium, één scherm hoger
  drawScene(W, H + 2 * dy, halfV * (1 + 2 * dy / H), zs, seg(p, 1.02, 1.085)); // midden dy lager, zelfde schaal
  if (tailEnd) $('tail').style.height = Math.max(0, tailEnd - H + 40) + 'px'; // vervolg-vlak eindigt net onder de laatste rij
}
let raf = 0; const req = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; frame(); }); };
addEventListener('scroll', req, { passive: true });
const ro = new ResizeObserver(req); ro.observe(stage);
frame();
if ('requestIdleCallback' in window) requestIdleCallback(() => setTimeout(load3d, 2500)); else setTimeout(load3d, 4000);
