// Kijkhoek kiezen: een draaibaar blokje met de foto op de voorkant (three.js, pas geladen als het nodig is).
// De gekozen stand gaat als getal naar de server; daar draait een hoekmodel de foto eerst naar die kant.
let THREE = null, renderer = null, scene = null, camera = null, cube = null, frontMat = null;
const ang = { yaw: 0, pitch: 0 };
let onChange = () => {};

const BEIGE = '#efe6cf';
function label(text) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'); x.fillStyle = BEIGE; x.fillRect(0, 0, 128, 128);
  x.strokeStyle = '#b9ab88'; x.lineWidth = 4; x.strokeRect(2, 2, 124, 124);
  x.fillStyle = '#6d6250'; x.font = '600 22px Inter, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshBasicMaterial({ map: t });
}

// Start de 3D-weergave in el. Geeft false terug als WebGL niet beschikbaar is.
export async function initKijk(el, cb) {
  onChange = cb;
  try {
    THREE = await import('./vendor/three.module.min.js');
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch { return false; }
  renderer.setPixelRatio(window.devicePixelRatio || 1);
  el.append(renderer.domElement);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50); camera.position.set(0, 0.35, 6); camera.lookAt(0, -0.1, 0);
  frontMat = new THREE.MeshBasicMaterial({ color: 0xdddddd });
  // volgorde van de vlakken in three.js: rechts, links, boven, onder, voor, achter
  cube = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 1.6), [label('Rechts'), label('Links'), label('Boven'), label('Onder'), frontMat, label('Achter')]);
  cube.add(new THREE.LineSegments(new THREE.EdgesGeometry(cube.geometry), new THREE.LineBasicMaterial({ color: 0x222222 })));
  scene.add(cube);
  const grid = new THREE.GridHelper(4, 8, 0xb9ab88, 0xd8ccb0); grid.position.y = -1.25; scene.add(grid);
  const size = () => { const w = el.clientWidth || 220; renderer.setSize(w, w); render(); };
  new ResizeObserver(size).observe(el); size();
  // slepen: links/rechts = draaien, op/neer = van boven/onder kijken
  let last = null;
  const cv = renderer.domElement;
  cv.style.touchAction = 'none';
  // ruwe hoek bijhouden tijdens het slepen; de kubus springt naar de vaste standen
  let raw = null;
  cv.addEventListener('pointerdown', (e) => { last = [e.clientX, e.clientY]; raw = { ...ang }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => { if (!last) return; raw.yaw += (e.clientX - last[0]) * 0.6; raw.pitch = Math.max(-45, Math.min(75, raw.pitch + (e.clientY - last[1]) * 0.6)); set(raw.yaw, raw.pitch); last = [e.clientX, e.clientY]; });
  ['pointerup', 'pointercancel'].forEach((t) => cv.addEventListener(t, () => { last = null; }));
  // toetsenbord: pijltjes draaien 5 graden
  cv.tabIndex = 0; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Kijkhoek-blokje: sleep of gebruik de pijltjestoetsen');
  cv.addEventListener('keydown', (e) => { const i = PITCHES.indexOf(ang.pitch), d = { ArrowLeft: [-45, 0], ArrowRight: [45, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (!d) return; e.preventDefault(); set(ang.yaw + d[0], PITCHES[Math.max(0, Math.min(PITCHES.length - 1, i + d[1]))]); });
  return true;
}
export function setPhoto(img) {
  if (!THREE || !frontMat) return;
  const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
  frontMat.map = t; frontMat.color.set(0xffffff); frontMat.needsUpdate = true;
  const ar = img.width / img.height; cube.scale.set(Math.min(1, ar), Math.min(1, 1 / ar), 1); // voorkant in de verhouding van de foto
  render();
}
// Het hoekmodel kent vaste standen: rondom in stappen van 45 graden, hoogte -30, 0, 30 of 60.
export const PITCHES = [-30, 0, 30, 60];
const wrap = (y) => { y = ((Math.round(y / 45) * 45) % 360 + 360) % 360; return y > 180 ? y - 360 : y; };
const nearest = (p) => PITCHES.reduce((a, b) => (Math.abs(b - p) < Math.abs(a - p) ? b : a));
export function set(yaw, pitch) {
  const y = wrap(yaw), p = nearest(pitch);
  if (y === ang.yaw && p === ang.pitch) return;
  ang.yaw = y; ang.pitch = p;
  render(); onChange(ang);
}
export const angles = () => ({ ...ang });
export const turned = () => Boolean(ang.yaw || ang.pitch);
export function text({ yaw, pitch } = ang) {
  if (!yaw && !pitch) return 'Recht van voren';
  const kant = (r) => (r ? 'rechts' : 'links');
  const h = { 45: 'schuin ' + kant(yaw > 0), 90: 'zijkant ' + kant(yaw > 0), 135: 'schuin achter ' + kant(yaw > 0), 180: 'achterkant' }[Math.abs(yaw)];
  const a = []; if (h) a.push(h); if (pitch) a.push(Math.abs(pitch) + '° van ' + (pitch > 0 ? 'boven' : 'onder'));
  return a.join(' · ');
}
function render() {
  if (!renderer) return;
  cube.rotation.set(THREE.MathUtils.degToRad(ang.pitch), THREE.MathUtils.degToRad(-ang.yaw), 0); // camera naar rechts = rechterkant in beeld; daarna kantelen
  renderer.render(scene, camera);
}
