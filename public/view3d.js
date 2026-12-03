// 3D-weergave: het TRELLIS.2-model (GLB) in de pagina, vrij te draaien (ook recht van boven en onder).
// three.js en de hulpstukken worden pas geladen als je op "3D maken" klikt.
let T = null, renderer = null, scene = null, camera = null, persp = null, ortho = null, controls = null, model = null, el = null, size = 1, anim = 0, rad = 0.5;

async function setup(container) {
  if (renderer) return true;
  try {
    T = await import('three');
    const { OrbitControls } = await import('./vendor/jsm/controls/OrbitControls.js');
    renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true }); // doorzichtig: de pagina schijnt erdoor
    el = container;
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.outputColorSpace = T.SRGBColorSpace;
    el.append(renderer.domElement);
    renderer.setClearColor(0x000000, 0);
    scene = new T.Scene(); // geen achtergrond: doorzichtig
    scene.add(new T.HemisphereLight(0xffffff, 0xd8d8d8, 2.4));
    const sun = new T.DirectionalLight(0xffffff, 1.2); sun.position.set(1, 2, 2); scene.add(sun);
    persp = camera = new T.PerspectiveCamera(30, 1, 0.01, 100);
    ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 100); // isometrie: evenwijdige projectie, geen perspectief
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.minPolarAngle = 0; controls.maxPolarAngle = Math.PI; // ook recht van boven en van onder
    controls.addEventListener('change', render);
    // Keuze Niek: gewoon scrollen (muiswiel, twee vingers samen omhoog/omlaag) scrolt de pagina; knijpen zoomt.
    // Touchpad-knijpen komt binnen als wheel met ctrlKey. Op een touchscreen handelen we twee vingers zelf af.
    controls.enableZoom = false; controls.touches.TWO = -1;
    const cv = renderer.domElement;
    cv.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); zoomBy(Math.exp(-e.deltaY * 0.01)); }, { passive: false });
    let t2 = null;
    const two = (e) => { const [a, b] = e.touches; return { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), y: (a.clientY + b.clientY) / 2 }; };
    const track = (e) => { t2 = e.touches.length === 2 ? two(e) : null; };
    cv.addEventListener('touchstart', track, { passive: true }); cv.addEventListener('touchend', track, { passive: true });
    cv.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 2 || !t2) return;
      const n = two(e), dd = n.d - t2.d, dy = n.y - t2.y;
      if (Math.abs(dd) > Math.abs(dy)) zoomBy(n.d / Math.max(1, t2.d)); else scrollBy(0, -dy); // afstand verandert: zoom; samen schuiven: pagina
      t2 = n;
    }, { passive: true });
    new ResizeObserver(resize).observe(el); resize();
    (function loop() { if (controls.update()) render(); requestAnimationFrame(loop); })();
    return true;
  } catch { return false; }
}
// In- of uitzoomen: perspectief = dichterbij/verder (zoals de lens-slider rekent), isometrie = camera.zoom.
function zoomBy(f) {
  if (!camera || !controls || !isFinite(f) || f <= 0) return;
  if (camera.isOrthographicCamera) { camera.zoom = Math.min(10, Math.max(0.2, camera.zoom * f)); camera.updateProjectionMatrix(); }
  else { const t = controls.target, off = camera.position.clone().sub(t), d0 = distOf(camera.fov); off.setLength(Math.min(d0 * 5, Math.max(d0 * 0.15, off.length() / f))); camera.position.copy(t).add(off); }
  controls.update(); render();
}
export { zoomBy };
function resize() {
  if (!renderer || !el.clientWidth) return;
  renderer.setSize(el.clientWidth, el.clientHeight); persp.aspect = el.clientWidth / el.clientHeight; persp.updateProjectionMatrix(); fitOrtho(); render();
}
function render() {
  if (!renderer) return;
  if (camera === persp && controls) { // dieptebereik meeschuiven met de afstand (bij een smalle lens staat de camera ver weg)
    const dd = persp.position.distanceTo(controls.target), n = Math.max(size / 100, dd - rad * 2), f = dd + rad * 4;
    if (Math.abs(n - persp.near) > 1e-6 || Math.abs(f - persp.far) > 1e-6) { persp.near = n; persp.far = f; persp.updateProjectionMatrix(); }
  }
  renderer.render(scene, camera);
}

// GLB (als Blob) laden en recht van voren in beeld zetten. Geeft false als WebGL niet kan.
export async function show(container, glb) {
  if (!(await setup(container))) return false;
  const { GLTFLoader } = await import('./vendor/jsm/loaders/GLTFLoader.js');
  const g = await new GLTFLoader().parseAsync(await glb.arrayBuffer(), '');
  if (model) scene.remove(model);
  model = new T.Group(); model.add(g.scene);
  // Standaard glTF: voorkant naar +z, dus de camera op +z ziet het model zoals op de foto (gecontroleerd met het opa-model).
  g.scene.traverse((m) => { if (m.isMesh) m.material.side = T.DoubleSide; });
  const box = new T.Box3().setFromObject(g.scene), sz = box.getSize(new T.Vector3()), c = box.getCenter(new T.Vector3());
  g.scene.position.sub(c); // midden op de oorsprong
  scene.add(model);
  const r = (size = Math.max(sz.x, sz.y, sz.z));
  rad = sz.length() / 2; // straal van de bol om het model
  persp.fov = 30; for (const c of [persp, ortho]) { c.near = r / 100; c.far = r * 100; c.zoom = 1; c.position.set(0, 0, distOf(30)); c.updateProjectionMatrix(); } // past precies in beeld; de lens volgt hieronder
  controls.target.set(0, 0, 0); controls.update();
  resize();
  setPersp(pv, true); // lens van de slider toepassen (isometrie: meteen naar de isometrische hoek)
  return true;
}
export const getModel = () => model; // voor de Rhino-export
export function front() { if (!camera || !model) return; const d = camera.position.length(); camera.position.set(0, 0, d); controls.target.set(0, 0, 0); controls.update(); render(); }
// Huidige weergave als PNG (voor de AI op wit, langste kant ±1536 px; met white=false doorzichtig).
export function snapshot(long = 1536, white = true) {
  if (!renderer || !model) return Promise.resolve(null);
  const w = el.clientWidth, h = el.clientHeight, k = long / Math.max(w, h), pr = renderer.getPixelRatio();
  renderer.setPixelRatio(1); renderer.setSize(Math.round(w * k), Math.round(h * k), false);
  if (white) scene.background = new T.Color(0xffffff); render(); // voor de AI op wit; het kaartje doorzichtig
  const p = new Promise((ok) => renderer.domElement.toBlob(ok, 'image/png'));
  scene.background = null; renderer.setPixelRatio(pr); renderer.setSize(w, h); render();
  return p;
}
// Klein plaatje van het model in 3/4-aanzicht (voor de kaart onderaan); de weergave zelf blijft zoals hij was.
export async function thumb(size = 240) {
  if (!renderer || !model) return null;
  const p = camera.position.clone(), d = p.length(), a = Math.PI / 5, e = Math.PI / 9;
  camera.position.set(d * Math.sin(a) * Math.cos(e), d * Math.sin(e), d * Math.cos(a) * Math.cos(e)); camera.lookAt(0, 0, 0);
  const blob = await snapshot(size, false);
  camera.position.copy(p); camera.lookAt(controls.target); controls.update(); render();
  return blob;
}

// Perspectief-slider: 0 = isometrie (evenwijdige camera), 1..100 = perspectief van tele (smalle hoek) tot groothoek.
// Het model blijft even groot in beeld: bij een bredere lens schuift de camera dichterbij (dolly-zoom).
// Zelf in- of uitzoomen blijft behouden. Bij het bereiken van isometrie draait de camera één keer naar de
// klassieke isometrische hoek (45 graden opzij, 35,26 graden van boven); daarna vrij te draaien.
function fitOrtho() {
  if (!ortho || !el?.clientWidth) return;
  const a = el.clientWidth / el.clientHeight, hh = Math.max(size * 0.62, rad); // precies de grens van het perspectief bij een heel smalle lens: geen sprong
  ortho.left = -hh * a; ortho.right = hh * a; ortho.top = hh; ortho.bottom = -hh; ortho.updateProjectionMatrix();
}
let pv = 47; // ±30 graden, de oude standaardlens
const fovOf = (v) => Math.max(0.2, 90 * Math.pow(v / 100, 1.5)); // 0..90 graden (verticaal); vlak bij 0 vrijwel evenwijdig, dus naadloos naar isometrie
// afstand: model even groot in beeld, maar nooit zo dichtbij dat het buiten beeld valt (bol om het model blijft in beeld)
const distOf = (fov) => { const h = (fov * Math.PI) / 360; return Math.max((size * 0.62) / Math.tan(h), rad / Math.sin(h)); };
export const getPersp = () => pv;
export const isIso = () => pv === 0;
export const fovNow = () => (pv === 0 ? 0 : fovOf(pv));
export function setPersp(v, snap = false) {
  v = Math.max(0, Math.min(100, +v || 0));
  pv = v;
  if (!camera || !controls) return;
  const t = controls.target, from = camera;
  const zf = from.isOrthographicCamera ? 1 / (from.zoom || 1) : from.position.distanceTo(t) / distOf(from.fov);
  const dir = from.position.clone().sub(t).normalize();
  cancelAnimationFrame(anim);
  if (v === 0) {
    ortho.zoom = 1 / zf; ortho.position.copy(dir).multiplyScalar(size * 2.4).add(t); ortho.up.copy(from.up); fitOrtho(); camera = ortho;
  } else {
    persp.fov = fovOf(v); persp.zoom = 1; persp.position.copy(dir).multiplyScalar(distOf(persp.fov) * zf).add(t); persp.up.copy(from.up); persp.updateProjectionMatrix(); camera = persp;
  }
  controls.object = camera; camera.lookAt(t); controls.update(); render();
  if (v === 0 && snap) snapIso(); // alleen bij het openen van een model, niet tijdens het schuiven
}
function snapIso() { // vloeiend naar de isometrische hoek
  const c = camera, t = controls.target, d = c.position.distanceTo(t), e = Math.atan(1 / Math.SQRT2);
  const goal = new T.Vector3(Math.sin(Math.PI / 4) * Math.cos(e), Math.sin(e), Math.cos(Math.PI / 4) * Math.cos(e)).multiplyScalar(d).add(t);
  const start = c.position.clone(), t0 = performance.now();
  const step = (now) => { const k = Math.min(1, (now - t0) / 450), s = k * k * (3 - 2 * k); c.position.lerpVectors(start, goal, s).sub(t).setLength(d).add(t); c.lookAt(t); controls.update(); render(); if (k < 1) anim = requestAnimationFrame(step); };
  anim = requestAnimationFrame(step);
}
