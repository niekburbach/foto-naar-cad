// Kijkhoek kiezen: een draaibaar blokje met de foto op de voorkant (three.js, pas geladen als het nodig is).
// Het blokje gaat als tweede beeld mee naar de AI, samen met de hoek in woorden.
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
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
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
  // ruwe hoek bijhouden tijdens het slepen; de kubus zelf springt in stappen van 5 graden
  let raw = null;
  cv.addEventListener('pointerdown', (e) => { last = [e.clientX, e.clientY]; raw = { ...ang }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => { if (!last) return; raw.yaw = Math.max(-180, Math.min(180, raw.yaw + (e.clientX - last[0]) * 0.6)); raw.pitch = Math.max(-90, Math.min(90, raw.pitch + (e.clientY - last[1]) * 0.6)); set(raw.yaw, raw.pitch); last = [e.clientX, e.clientY]; });
  ['pointerup', 'pointercancel'].forEach((t) => cv.addEventListener(t, () => { last = null; }));
  // toetsenbord: pijltjes draaien 5 graden
  cv.tabIndex = 0; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Kijkhoek-blokje: sleep of gebruik de pijltjestoetsen');
  cv.addEventListener('keydown', (e) => { const d = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key]; if (!d) return; e.preventDefault(); set(ang.yaw + d[0], ang.pitch + d[1]); });
  return true;
}
export function setPhoto(img) {
  if (!THREE || !frontMat) return;
  const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
  frontMat.map = t; frontMat.color.set(0xffffff); frontMat.needsUpdate = true;
  const ar = img.width / img.height; cube.scale.set(Math.min(1, ar), Math.min(1, 1 / ar), 1); // voorkant in de verhouding van de foto
  render();
}
export function set(yaw, pitch) {
  const step = (v) => Math.round(v / 5) * 5 || 0; // stappen van 5 graden
  const y = step(Math.max(-180, Math.min(180, yaw))), p = step(Math.max(-90, Math.min(90, pitch)));
  if (y === ang.yaw && p === ang.pitch) return;
  ang.yaw = y; ang.pitch = p;
  render(); onChange(ang);
}
export const angles = () => ({ ...ang });
export const turned = () => Boolean(ang.yaw || ang.pitch);
export function text({ yaw, pitch } = ang) {
  if (!yaw && !pitch) return 'Recht van voren';
  const a = []; if (yaw) a.push(Math.abs(yaw) + '° naar ' + (yaw > 0 ? 'rechts' : 'links')); if (pitch) a.push(Math.abs(pitch) + '° van ' + (pitch > 0 ? 'boven' : 'onder'));
  return 'Draai ' + a.join(' · ');
}
function render() {
  if (!renderer) return;
  cube.rotation.set(THREE.MathUtils.degToRad(ang.pitch), THREE.MathUtils.degToRad(ang.yaw), 0); // eerst om de verticale as, dan kantelen
  renderer.render(scene, camera);
}
// Het blokje als PNG op wit, voor de AI.
export function snapshot() {
  if (!renderer) return Promise.resolve(null);
  scene.background = new THREE.Color(0xffffff); render();
  const p = new Promise((ok) => renderer.domElement.toBlob(ok, 'image/png'));
  scene.background = null; render();
  return p;
}
