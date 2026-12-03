// Tegel "3D model" in stap 1: het scootermodel draait langzaam rond (één rondje per ±12 s).
// Pas laden als de tegel in beeld is, stilzetten als de tab verborgen is of de tegel uit beeld; stil bij minder beweging.
const cv = document.getElementById('tile3d');
if (cv) {
  let started = false, visible = false, raf = 0, frame = null;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tick = (t) => { raf = 0; if (frame) frame(t); if (!still && visible && !document.hidden) raf = requestAnimationFrame(tick); };
  const wake = () => { if (!raf && frame && visible && !document.hidden) raf = requestAnimationFrame(tick); };
  async function start() {
    started = true;
    try {
      const T = await import('three');
      const { GLTFLoader } = await import('/vendor/jsm/loaders/GLTFLoader.js');
      const r = new T.WebGLRenderer({ canvas: cv, antialias: true, alpha: true }); r.outputColorSpace = T.SRGBColorSpace; r.setPixelRatio(Math.min(devicePixelRatio, 2));
      const sc = new T.Scene(); sc.add(new T.HemisphereLight(0xfffbef, 0xcfc2a0, 2.6)); const sun = new T.DirectionalLight(0xffffff, 1.3); sun.position.set(2, 4, 3); sc.add(sun);
      const g = await new GLTFLoader().loadAsync('/onboarding/brommer.glb');
      g.scene.traverse((m) => { if (m.isMesh) { m.material.metalness = 0; m.material.roughness = 0.95; m.material.side = T.DoubleSide; } });
      const box = new T.Box3().setFromObject(g.scene), R = box.getSize(new T.Vector3()).length() / 2; g.scene.position.sub(box.getCenter(new T.Vector3())); sc.add(g.scene);
      const cam = new T.PerspectiveCamera(30, 1, R / 50, R * 50);
      frame = (t = 0) => {
        const w = cv.clientWidth, h = cv.clientHeight; if (!w) return;
        if (r.getSize(new T.Vector2()).x !== w) r.setSize(w, h, false);
        const a = still ? -0.8 : -Math.PI / 2 + (t / 12000) * Math.PI * 2, el = 0.45, half = (R * 1.15) / Math.min(1, (w / h) * 1.2), d = half / Math.tan(Math.PI / 12);
        cam.aspect = w / h; cam.position.set(Math.sin(a) * Math.cos(el) * d, Math.sin(el) * d, Math.cos(a) * Math.cos(el) * d); cam.lookAt(0, -R * 0.05, 0); cam.updateProjectionMatrix();
        r.render(sc, cam);
      };
      cv.classList.add('on'); frame(performance.now()); wake();
    } catch (e) { console.warn('3D-tegel:', e); } // dan blijft het stilstaande plaatje staan
  }
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !started) start(); wake(); }).observe(cv.parentElement);
  document.addEventListener('visibilitychange', wake);
  new ResizeObserver(() => frame?.(performance.now())).observe(cv);
}
