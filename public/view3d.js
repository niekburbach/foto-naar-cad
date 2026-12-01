// 3D-weergave: het TRELLIS.2-model (GLB) in de pagina, vrij te draaien (ook recht van boven en onder).
// three.js en de hulpstukken worden pas geladen als je op "3D maken" klikt.
let T = null, renderer = null, scene = null, camera = null, persp = null, ortho = null, controls = null, model = null, el = null, size = 1, iso = false, anim = 0;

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
    new ResizeObserver(resize).observe(el); resize();
    (function loop() { if (controls.update()) render(); requestAnimationFrame(loop); })();
    return true;
  } catch { return false; }
}
function resize() {
  if (!renderer || !el.clientWidth) return;
  renderer.setSize(el.clientWidth, el.clientHeight); persp.aspect = el.clientWidth / el.clientHeight; persp.updateProjectionMatrix(); fitOrtho(); render();
}
function render() { if (renderer) renderer.render(scene, camera); }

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
  for (const c of [persp, ortho]) { c.near = r / 100; c.far = r * 100; c.position.set(0, 0, r * 2.4); c.updateProjectionMatrix(); }
  controls.target.set(0, 0, 0); controls.update();
  resize();
  if (iso) setIso(true, true);
  return true;
}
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

// Isometrie aan/uit. Aan: evenwijdige (orthografische) camera, één keer naar de klassieke isometrische hoek
// (45 graden opzij, 35,26 graden van boven); daarna vrij te draaien. Uit: weer perspectief, zelfde kijkrichting.
function fitOrtho() {
  if (!ortho || !el?.clientWidth) return;
  const a = el.clientWidth / el.clientHeight, hh = size * 0.62; // zelfde grootte in beeld als het perspectief op afstand 2,4
  ortho.left = -hh * a; ortho.right = hh * a; ortho.top = hh; ortho.bottom = -hh; ortho.updateProjectionMatrix();
}
export const isIso = () => iso;
export function setIso(on, snap = true) {
  iso = !!on;
  if (!camera || !controls) return;
  const from = camera, to = iso ? ortho : persp, t = controls.target, d = from.position.distanceTo(t) || size * 2.4;
  to.position.copy(from.position); to.up.copy(from.up); to.zoom = 1; to.updateProjectionMatrix(); fitOrtho();
  camera = to; controls.object = to; to.lookAt(t);
  cancelAnimationFrame(anim);
  if (iso && snap) { // vloeiend naar de isometrische hoek
    const e = Math.atan(1 / Math.SQRT2), goal = new T.Vector3(Math.sin(Math.PI / 4) * Math.cos(e), Math.sin(e), Math.cos(Math.PI / 4) * Math.cos(e)).multiplyScalar(d).add(t);
    const start = to.position.clone(), t0 = performance.now();
    const step = (now) => { const k = Math.min(1, (now - t0) / 450), s = k * k * (3 - 2 * k); to.position.lerpVectors(start, goal, s).sub(t).setLength(d).add(t); to.lookAt(t); controls.update(); render(); if (k < 1) anim = requestAnimationFrame(step); };
    anim = requestAnimationFrame(step);
  }
  controls.update(); render();
}
