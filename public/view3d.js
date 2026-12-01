// 3D-weergave: het TRELLIS.2-model (GLB) in de pagina, vrij te draaien (ook recht van boven en onder).
// three.js en de hulpstukken worden pas geladen als je op "3D maken" klikt.
let T = null, renderer = null, scene = null, camera = null, controls = null, model = null, el = null;

async function setup(container) {
  if (renderer) return true;
  try {
    T = await import('three');
    const { OrbitControls } = await import('./vendor/jsm/controls/OrbitControls.js');
    renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    el = container;
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.outputColorSpace = T.SRGBColorSpace;
    el.append(renderer.domElement);
    scene = new T.Scene(); scene.background = new T.Color(0xf7f4ec); // licht en neutraal
    scene.add(new T.HemisphereLight(0xffffff, 0xd8d8d8, 2.4));
    const sun = new T.DirectionalLight(0xffffff, 1.2); sun.position.set(1, 2, 2); scene.add(sun);
    camera = new T.PerspectiveCamera(30, 1, 0.01, 100);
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
  renderer.setSize(el.clientWidth, el.clientHeight); camera.aspect = el.clientWidth / el.clientHeight; camera.updateProjectionMatrix(); render();
}
function render() { if (renderer) renderer.render(scene, camera); }

// GLB (als Blob) laden en recht van voren in beeld zetten. Geeft false als WebGL niet kan.
export async function show(container, glb) {
  if (!(await setup(container))) return false;
  const { GLTFLoader } = await import('./vendor/jsm/loaders/GLTFLoader.js');
  const g = await new GLTFLoader().parseAsync(await glb.arrayBuffer(), '');
  if (model) scene.remove(model);
  model = new T.Group(); model.add(g.scene);
  // TRELLIS levert het model gespiegeld t.o.v. de foto: links/rechts omdraaien (en beide kanten van de vlakken tekenen).
  g.scene.scale.x = -1;
  g.scene.traverse((m) => { if (m.isMesh) m.material.side = T.DoubleSide; });
  const box = new T.Box3().setFromObject(g.scene), size = box.getSize(new T.Vector3()), c = box.getCenter(new T.Vector3());
  g.scene.position.sub(c); // midden op de oorsprong
  scene.add(model);
  const r = Math.max(size.x, size.y, size.z);
  camera.near = r / 100; camera.far = r * 100;
  camera.position.set(0, 0, r * 2.4); controls.target.set(0, 0, 0); camera.updateProjectionMatrix(); controls.update();
  resize();
  return true;
}
export function front() { if (!camera || !model) return; const d = camera.position.length(); camera.position.set(0, 0, d); controls.target.set(0, 0, 0); controls.update(); render(); }
// Huidige weergave als PNG op wit, langste kant ±1536 px, voor de AI.
export function snapshot(long = 1536) {
  if (!renderer || !model) return Promise.resolve(null);
  const w = el.clientWidth, h = el.clientHeight, k = long / Math.max(w, h), pr = renderer.getPixelRatio();
  renderer.setPixelRatio(1); renderer.setSize(Math.round(w * k), Math.round(h * k), false);
  scene.background = new T.Color(0xffffff); render();
  const p = new Promise((ok) => renderer.domElement.toBlob(ok, 'image/png'));
  scene.background = new T.Color(0xf7f4ec); renderer.setPixelRatio(pr); renderer.setSize(w, h); render();
  return p;
}
// Klein plaatje van het model in 3/4-aanzicht (voor de kaart onderaan); de weergave zelf blijft zoals hij was.
export async function thumb(size = 240) {
  if (!renderer || !model) return null;
  const p = camera.position.clone(), d = p.length(), a = Math.PI / 5, e = Math.PI / 9;
  camera.position.set(d * Math.sin(a) * Math.cos(e), d * Math.sin(e), d * Math.cos(a) * Math.cos(e)); camera.lookAt(0, 0, 0);
  const blob = await snapshot(size);
  camera.position.copy(p); camera.lookAt(controls.target); controls.update(); render();
  return blob;
}
