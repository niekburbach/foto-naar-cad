// Generatorpagina (vector.html): zes tegels kiezen wat je maakt. De foto (#file) is gedeeld tussen app.js (vector en 3D)
// en gouache.js (vier stijlen); de body-klasse m-vec / m-3d / m-style bepaalt wat zichtbaar is.
const body = document.body, file = document.getElementById('file'), STYLES = ['gouache', 'retro', 'editorial', 'aquarel'];
function choose(m) {
  const style = STYLES.includes(m);
  body.classList.toggle('m-vec', m === 'vector'); body.classList.toggle('m-3d', m === '3d'); body.classList.toggle('m-style', style);
  for (const b of document.querySelectorAll('#picker button')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
  if (style) window.gouacheStyle?.(m);
  history.replaceState(null, '', location.pathname + '?mode=' + m);
  dispatchEvent(new Event('resize')); // gouache tekent opnieuw nu zijn werkvlak zichtbaar is
}
document.getElementById('picker').onclick = (e) => { const b = e.target.closest('button'); if (b) choose(b.dataset.mode); };
const q = new URLSearchParams(location.search), start = q.get('mode') || q.get('style') || (location.hash === '#3d' ? '3d' : 'vector');
choose(document.querySelector(`#picker [data-mode="${CSS.escape(start)}"]`) ? start : 'vector');

// slepen naar of klikken op een werkvlak: de foto gaat via #file naar beide scripts
for (const st of document.querySelectorAll('.stage')) {
  st.addEventListener('dragover', (e) => { e.preventDefault(); st.classList.add('drag'); });
  st.addEventListener('dragleave', () => st.classList.remove('drag'));
  st.addEventListener('drop', (e) => { e.preventDefault(); st.classList.remove('drag'); if (!e.dataTransfer.files.length) return; file.files = e.dataTransfer.files; file.dispatchEvent(new Event('change')); });
  st.querySelector('.empty').addEventListener('click', () => file.click());
}

// "Make 3D" in het paneel start het 3D-maken van app.js; aan zodra er een foto is (ook een teruggezette)
const mk = document.getElementById('make3d'), b3d = document.getElementById('b3d'), go = document.getElementById('go');
mk.onclick = () => b3d.click();
const sync = () => { mk.disabled = go.disabled || b3d.disabled; };
new MutationObserver(sync).observe(go, { attributes: true, attributeFilter: ['disabled'] });
new MutationObserver(sync).observe(b3d, { attributes: true, attributeFilter: ['disabled'] });
sync();
