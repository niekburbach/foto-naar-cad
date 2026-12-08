// Generatorpagina (vector.html) als wizard: 1 Style, 2 Photo, 3 Result, 4 Export.
// app.js (vector en 3D) en gouache.js (vier stijlen) doen het werk; zij melden gen:photo, gen:result en gen:3d.
// De stand staat in data-attributen op <main id="gen">; de CSS toont per stand wat nodig is.
const $ = (id) => document.getElementById(id);
const gen = $('gen'), file = $('file'), STYLES = ['gouache', 'retro', 'editorial', 'aquarel'];
const NAMES = { '3d': '3D model', vector: 'Vector', gouache: 'Gouache', retro: 'Retro', editorial: 'Editorial', aquarel: 'Watercolour' };
let mode = 'vector', picked = false, step = 1, hasResult = false, has3d = false; // picked: in stap 1 is nog niets gekozen
const engine = () => (STYLES.includes(mode) ? 'style' : mode === '3d' ? '3d' : 'vec');
const view3d = () => document.body.classList.contains('view3d');

function title() {
  const style = engine() === 'style';
  if (step === 1) return 'What do you want to <span>make?</span>';
  if (step === 2) return view3d() ? 'Turn it to your <span>angle.</span>' : 'Add your <span>photo.</span>';
  if (step === 3) return style ? 'Your <span>illustration.</span>' : 'Your <span>drawing.</span>';
  if (gen.dataset.exp === '3d') return 'Download your <span>3D model.</span>';
  return style ? 'Download your <span>image.</span>' : 'Download your <span>block.</span>';
}
// welke knoppen in de zwevende balk staan, per stand (altijd één rij)
function pills() {
  const e = engine(), v = view3d(), photo = gen.hasAttribute('data-photo');
  if (v) return step === 2 || step === 3 ? ['persp', 'dl3d', 'other', 'conv'] : [];
  const angle = has3d ? 'to3d' : 'angle'; // bestaat er al een 3D-model van deze foto, dan '3D' in plaats van 'Different angle'
  if (step === 2) { if (!photo) return []; return e === 'style' ? ['clear', 'other', 'g-ai'] : e === '3d' ? ['clear', 'other', has3d ? 'to3d' : 'make3d'] : ['clear', angle, 'other', 'go']; }
  if (step === 3) return e === 'style' ? ['other', 'toExport'] : ['fDetail', angle, 'other', 'toExport'];
  return [];
}
// korte uitleg achter het i-knopje, per stap en stijl
function info() {
  const e = engine(), n = NAMES[mode];
  if (view3d()) return 'Turn the model with your mouse or finger; straight from above works too. "Convert this angle" draws this view in ' + (e === 'style' ? n : 'vector') + '. "Download 3D model" gives you Rhino, OBJ or GLB.';
  if (step === 2) return e === 'style' ? 'The AI cuts out your subject and paints it in ' + n + ', with a transparent background. Ready in about 30 to 50 seconds.'
    : e === '3d' ? 'We build a 3D model of the subject (5 tokens, about a minute). Then turn it to any angle, convert that view or download the model.'
    : 'We cut out the main subject and draw it as clean lines (1 token). "Different angle" first makes a 3D model (5 tokens), so you can turn it before drawing.';
  if (step === 3) return e === 'style' ? 'Drag the slider over the image to compare it with your photo. Pick another style with the style button to paint the same photo again.'
    : 'Drag the slider over the drawing to compare it with your photo. Detail: lower removes short bits, 0% keeps only the outline.';
  return '';
}
function render() {
  gen.dataset.step = step; gen.dataset.mode = engine();
  $('gtitle').innerHTML = title();
  $('s1name').textContent = step > 1 ? NAMES[mode] : 'Style';
  for (const b of $('steps').children) {
    const s = +b.dataset.s;
    b.className = s < step ? 'done' : s === step ? 'now' : '';
    b.querySelector('em').textContent = s < step ? '✓' : s;
    b.disabled = s === step || (s > step && !(s === 3 && hasResult) && !(s === 4 && hasResult));
  }
  const show = pills(); if (show.length) show.push('info');
  $('infoTxt').textContent = info();
  for (const el of $('float').children) el.hidden = !show.includes(el.id);
  $('float').hidden = !show.length;
  const key = show.join(); if (key && key !== render.last) swap($('float')); render.last = key; // balk wisselt zacht van inhoud
  $('g-ai').textContent = 'Make ' + NAMES[mode].toLowerCase();
  $('other').textContent = NAMES[mode] + ' ▾';
  $('conv').innerHTML = 'Convert<span class="t"> this angle' + (engine() === 'style' ? ' · ' + NAMES[mode] : '') + '</span>';
  for (const b of $('picker').children) b.setAttribute('aria-pressed', String(picked && b.dataset.mode === mode));
  $('pickInfo').textContent = picked ? NAMES[mode] + ' · ' + (mode === '3d' ? '5 tokens' : '1 token') : 'Pick what you want to make.';
  $('next').disabled = !picked;
}
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const swap = (el) => { el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap'); }; // korte inkomende beweging opnieuw afspelen
function go(s, exp) {
  const from = step; step = s; gen.dataset.exp = exp || '';
  render(); dispatchEvent(new Event('resize'));
  if (from === s) return;
  swap($('gtitle')); swap($('steps'));
  if (s === 1) { $('picker').classList.remove('leave'); swap($('picker')); }
  if (s === 2 || (s === 3 && from > 3)) for (const id of ['stage', 'g-stage']) swap($(id));
}
// Overgang 1→2: de gekozen tegel groeit vanaf zijn plek tot het hele werkvlak, de andere tegels vervagen; daarna het sleepvlak.
function fly(btn) {
  if (reduce) return go(2);
  const r = btn.getBoundingClientRect(), g = document.createElement('div'), c = btn.cloneNode(true), to = document.querySelector('.gleft').getBoundingClientRect();
  g.className = 'picker ghost'; c.removeAttribute('aria-pressed'); c.querySelector('canvas')?.remove(); g.append(c); // in een .picker, zodat de tegel zijn opmaak houdt
  Object.assign(g.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  document.body.append(g); btn.classList.add('chosen'); $('picker').classList.add('leave');
  requestAnimationFrame(() => requestAnimationFrame(() => Object.assign(g.style, { left: to.left + 'px', top: to.top + 'px', width: to.width + 'px', height: to.height + 'px', borderRadius: '24px' })));
  setTimeout(() => { btn.classList.remove('chosen'); go(2); g.style.opacity = '0'; }, 620);
  setTimeout(() => g.remove(), 1000);
}
function choose(m) {
  mode = m; picked = true; if (STYLES.includes(m)) window.gouacheStyle?.(m);
  history.replaceState(null, '', location.pathname + '?mode=' + m);
  render(); feedStyle();
}

$('picker').onclick = (e) => { const b = e.target.closest('button'); if (!b || $('picker').classList.contains('leave')) return; choose(b.dataset.mode); fly(b); }; // kiezen = meteen naar stap 2
$('next').onclick = () => go(2);
$('steps').onclick = (e) => { const b = e.target.closest('button'); if (b && !b.disabled) go(+b.dataset.s); };
// stijlknop in de balk: popup met de zes stijlen (muis erover, klik/tik, of Enter); kiezen maakt nog niets
const menu = $('smenu'), other = $('other'); let closeT = 0;
function openMenu(on) {
  clearTimeout(closeT); if (on) openInfo(false); menu.hidden = !on; other.setAttribute('aria-expanded', String(on));
  for (const b of menu.children) { b.hidden = view3d() && b.dataset.mode === '3d'; b.setAttribute('aria-checked', String(b.dataset.mode === mode)); }
}
other.onclick = () => openMenu(menu.hidden);
other.onmouseenter = () => openMenu(true);
for (const el of [other, menu]) { el.onmouseleave = () => { closeT = setTimeout(() => openMenu(false), 250); }; }
menu.onmouseenter = () => clearTimeout(closeT);
menu.onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  choose(b.dataset.mode); openMenu(false); other.focus();
  if (!view3d() && step === 3) go(2); // nieuwe stijl: terug naar de foto met de "Make …"-knop
};
const ipop = $('infoPop'), ib = $('info');
const openInfo = (on) => { ipop.hidden = !on; ib.setAttribute('aria-expanded', String(on)); if (on) openMenu(false); };
ib.onclick = () => openInfo(ipop.hidden);
addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if (!menu.hidden) { openMenu(false); other.focus(); } if (!ipop.hidden) { openInfo(false); ib.focus(); } });
addEventListener('pointerdown', (e) => {
  if (!menu.hidden && !menu.contains(e.target) && e.target !== other) openMenu(false);
  if (!ipop.hidden && !ipop.contains(e.target) && e.target !== ib) openInfo(false);
});
// schilderstijl gekozen maar gouache.js heeft de foto nog niet (bv. teruggehaald uit Recent): die van app.js doorgeven
function feedStyle() { const f = window.appFile?.(); if (engine() === 'style' && f && !window.gouacheHasPhoto?.()) window.gouacheSource?.(f, f.name.replace(/\.[^.]+$/, '')); }
// "Convert this angle": vector met app.js; een schilderstijl krijgt de stand van het 3D-model als foto en schildert die
$('conv').onclick = async () => {
  if (engine() !== 'style') return $('go').click();
  $('conv').disabled = true;
  try { const blob = await window.snap3d(); window.leave3d(); await window.gouacheSource(blob, 'angle'); $('g-ai').click(); }
  catch (e) { $('msg').textContent = 'Could not use this angle: ' + e.message; } finally { $('conv').disabled = false; }
};
$('toExport').onclick = () => go(4);
// terugpijl: één stap terug; Export zonder resultaat (3D-model downloaden vanuit stap 2) gaat terug naar Photo
$('back').onclick = () => { if (step > 1) go(step === 4 && !hasResult ? 2 : step - 1); };
$('dl3d').onclick = () => go(4, '3d');
// 3D-export: eigen maatveld, doorgegeven aan de velden die app.js voor Rhino en OBJ leest
for (const b of document.querySelectorAll('[data-3d]')) b.onclick = () => { $('bw').value = $('bw3').value; $('unit').value = $('unit3').value; window.download3d?.(b.dataset['3d']); };
$('angle').onclick = () => $('b3d').click(); // 3D-model van het object (5 tokens), daarna draaien en opnieuw tekenen
$('make3d').onclick = () => $('b3d').click();
$('to3d').onclick = () => { window.show3d?.(); go(2); };
const check3d = async () => { has3d = !!(await window.has3d?.().catch(() => false)); render(); };
// opnieuw beginnen met dezelfde keuze: de pagina schoon laden is het simpelst en zeker
const restart = () => { location.href = location.pathname + '?mode=' + mode; };
$('clear').onclick = restart;
// "Add to folder" in Export: eigen mapjes (op de server bij je bibliotheekcode) aan/uit, of een nieuw mapje
const fm = $('fmenu'), fb = $('addFolder'); let fl = null;
const refNow = async () => (engine() === 'style' ? window.gouacheRef?.() : await window.currentRef?.());
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function drawFolders() {
  const r = await refNow();
  if (!r) { fm.innerHTML = '<p class="mute" style="margin:6px 8px;font-size:14px">Not saved yet. Try again in a moment.</p>'; return; }
  fm.innerHTML = fl.map((f) => `<button type="button" role="menuitemcheckbox" data-f="${f.id}" aria-checked="${f.items.includes(r)}">${esc(f.name)}</button>`).join('') + '<button type="button" role="menuitem" data-new="1">＋ New folder</button>';
  fm.dataset.ref = r;
}
fb.onclick = async () => {
  const on = fm.hidden; fm.hidden = !on; fb.setAttribute('aria-expanded', String(on)); $('fmsg').textContent = '';
  if (!on) return;
  fm.innerHTML = '<p class="mute" style="margin:6px 8px;font-size:14px">Loading…</p>';
  try { fl = await window.folders.load(); await drawFolders(); } catch (e) { fm.innerHTML = '<p class="mute" style="margin:6px 8px;font-size:14px">' + esc(e.message) + '</p>'; }
};
fm.onclick = async (e) => {
  const b = e.target.closest('button'); if (!b) return; const r = fm.dataset.ref;
  if (b.dataset.new) {
    fm.insertAdjacentHTML('beforeend', '<form><input maxlength="60" placeholder="Folder name" aria-label="Folder name" autocomplete="off"><button class="k dark" type="submit">Add</button></form>');
    b.remove(); const form = fm.querySelector('form'); form.querySelector('input').focus();
    form.onsubmit = async (ev) => { ev.preventDefault(); const n = form.querySelector('input').value.trim(); if (!n) return; fl.push({ id: window.folders.newId(), name: n, items: [r] }); await saveF('Added to ' + n + '.'); };
    return;
  }
  if (!b.dataset.f) return;
  const f = fl.find((x) => x.id === b.dataset.f); const has = f.items.includes(r);
  f.items = has ? f.items.filter((x) => x !== r) : [...f.items, r];
  await saveF((has ? 'Removed from ' : 'Added to ') + f.name + '.');
};
async function saveF(t) { try { await window.folders.save(fl); $('fmsg').textContent = t; await drawFolders(); } catch (e) { $('fmsg').textContent = e.message; } }
$('another').onclick = restart;

addEventListener('gen:photo', () => { gen.setAttribute('data-photo', ''); hasResult = false; has3d = false; if (step !== 2) go(2); else render(); check3d(); });
addEventListener('gen:result', () => {
  gen.setAttribute('data-photo', ''); const fresh = step === 2; hasResult = true; go(3); check3d();
  if (fresh && !reduce) (engine() === 'style' ? window.gouacheSweep : window.sweepCmp)?.(); // 2→3: tekening schuift over de foto tot de vergelijk-schuif
});
addEventListener('gen:3d', () => { has3d = true; go(2); });
new MutationObserver(render).observe(document.body, { attributes: true, attributeFilter: ['class'] }); // view3d van app.js

// slepen naar of klikken op een werkvlak: de foto gaat via #file naar beide scripts
for (const st of document.querySelectorAll('.stage')) {
  st.addEventListener('dragover', (e) => { e.preventDefault(); st.classList.add('drag'); });
  st.addEventListener('dragleave', () => st.classList.remove('drag'));
  st.addEventListener('drop', (e) => { e.preventDefault(); st.classList.remove('drag'); if (!e.dataTransfer.files.length) return; file.files = e.dataTransfer.files; file.dispatchEvent(new Event('change')); });
  st.querySelector('.empty').addEventListener('click', () => file.click());
}
// gouache.js tekent alleen opnieuw bij resize; tijdens de export-overgang verandert alleen zijn vak
new ResizeObserver(() => dispatchEvent(new Event('resize'))).observe($('g-stage'));

// "Make 3D" en "Different angle" volgen de knoppen van app.js (aan zodra er een foto is)
const sync = () => { $('make3d').disabled = $('angle').disabled = $('go').disabled || $('b3d').disabled; };
for (const id of ['go', 'b3d']) new MutationObserver(sync).observe($(id), { attributes: true, attributeFilter: ['disabled'] });
sync();

// binnenkomen met een gekozen tegel (/make, footer, oude /gouache-links): stap 1 overslaan
const q = new URLSearchParams(location.search), start = q.get('mode') || q.get('style') || (location.hash === '#3d' ? '3d' : '');
if (NAMES[start]) { choose(start); go(2); } else go(1); // via Make: niets voorgekozen
