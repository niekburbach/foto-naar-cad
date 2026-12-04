// Tegel "3D model" in stap 1: het scootermodel draait langzaam rond (één rondje per ±12 s).
// Even groot en even hoog als de getekende scooters in de andere tegels (keuze Niek), bij elke draaihoek zonder afsnijden.
// Pas laden als de tegel in beeld is, stilzetten als de tab verborgen is of de tegel uit beeld; stil bij minder beweging.
const cv = document.getElementById('tile3d');
// zichtbaar deel van de hoek-*.webp beelden (gemeten): 5–95% van de breedte, 4,5–95,5% van de hoogte
const SUBJ = { x0: 0.05, x1: 0.95, y0: 0.045, y1: 0.955 };
// keuze Niek (4 dec): even hoog als de getekende scooters; alleen kleiner als het model anders buiten de tegel zou steken
const FITW = 0.94;
if (cv) {
  let started = false, visible = false, raf = 0, frame = null;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tick = (t) => { raf = 0; if (frame) frame(t); if (!still && visible && !document.hidden) raf = requestAnimationFrame(tick); };
  const wake = () => { if (!raf && frame && visible && !document.hidden) raf = requestAnimationFrame(tick); };
  // waar staat de getekende scooter in een andere tegel (als deel van de tegel)?
  function target() {
    const img = document.querySelector('#picker button:not([data-mode="3d"]) img.c'); if (!img || !img.naturalWidth) return null;
    const t = img.parentElement.getBoundingClientRect(), r = img.getBoundingClientRect(); if (!t.height) return null;
    const s = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight), w = img.naturalWidth * s, h = img.naturalHeight * s;
    const L = r.left + (r.width - w) / 2, Tp = r.top + (r.height - h) / 2;
    return { H: (h * (SUBJ.y1 - SUBJ.y0)) / t.height, W: (w * (SUBJ.x1 - SUBJ.x0)) / t.width, bottom: (Tp + h * SUBJ.y1 - t.top) / t.height };
  }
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
      g.scene.updateMatrixWorld(true);
      const pts = []; // een steekproef van de hoekpunten, om de echte omtrek bij elke draaihoek te meten
      g.scene.traverse((m) => { if (!m.isMesh) return; const p = m.geometry.attributes.position, step = Math.max(1, Math.floor(p.count / 1500)); for (let i = 0; i < p.count; i += step) pts.push(new T.Vector3().fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld)); });
      const cam = new T.PerspectiveCamera(30, 1, R / 50, R * 50), EL = 0.45, ang = (t) => (still ? -0.8 : -Math.PI / 2 + (t / 12000) * Math.PI * 2);
      const place = (a, d) => { cam.position.set(Math.sin(a) * Math.cos(EL) * d, Math.sin(EL) * d, Math.cos(a) * Math.cos(EL) * d); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); };
      // grootste uitslag (in beeldcoördinaten -1..1, bij beeldverhouding 1) over een heel rondje, op afstand d
      function extents(d) {
        cam.aspect = 1; cam.clearViewOffset(); cam.updateProjectionMatrix(); const e = { top: 0, bot: 0, x: 0 }, v = new T.Vector3();
        for (let k = 0; k < 36; k++) { place(still ? ang(0) : (k / 36) * Math.PI * 2, d); for (const p of pts) { v.copy(p).project(cam); e.top = Math.max(e.top, v.y); e.bot = Math.max(e.bot, -v.y); e.x = Math.max(e.x, Math.abs(v.x)); } }
        return e;
      }
      let fit = null, fitKey = '';
      function refit(w, h) {
        const tg = target() || { H: 0.73, W: 0.86, bottom: 0.92 }, asp = w / h;
        let d = R * 8, e = extents(d), k = 1;
        for (let i = 0; i < 3; i++) { k = Math.min((2 * tg.H) / (e.top + e.bot), (FITW * asp) / e.x); d /= k; e = extents(d); } // twee keer bijstellen: perspectief
        k = Math.min((2 * tg.H) / (e.top + e.bot), (FITW * asp) / e.x); d /= k; e = extents(d);
        fit = { d, shift: 2 * tg.bottom - 1 - e.bot }; // naar beneden schuiven tot de onderkant gelijk ligt met de andere tegels
      }
      frame = (t = 0) => {
        const w = cv.clientWidth, h = cv.clientHeight; if (!w) return;
        if (r.getSize(new T.Vector2()).x !== w || r.getSize(new T.Vector2()).y !== h) r.setSize(w, h, false);
        const key = w + 'x' + h; if (key !== fitKey) { refit(w, h); fitKey = key; }
        cam.aspect = w / h; cam.updateProjectionMatrix(); place(ang(t), fit.d);
        cam.setViewOffset(w, h, 0, (-fit.shift * h) / 2, w, h);
        r.render(sc, cam);
      };
      cv.classList.add('on'); frame(performance.now()); wake();
    } catch (e) { console.warn('3D-tegel:', e); } // dan blijft het stilstaande plaatje staan
  }
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !started) start(); wake(); }).observe(cv.parentElement);
  document.addEventListener('visibilitychange', wake);
  new ResizeObserver(() => frame?.(performance.now())).observe(cv);
}
