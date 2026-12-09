// Ingelogd = je werk staat bij je account (Supabase) en is op elk apparaat hetzelfde. Uitgelogd blijft alles zoals het was
// (bibliotheekcode in KV + IndexedDB in deze browser). site.js laadt dit bestand; pagina's gebruiken window.libFetch e.d.
import { supabase as sb } from '/auth-client.js';
import { makeCore } from '/cloud-core.js';

let uid = null, core = null, profileRow = null, profileLoaded = Promise.resolve();
const PREF = { profileName: 'display_name', prefUnit: 'pref_unit', persp: 'persp' }; // localStorage-sleutel -> kolom in profiles
const SET = ['traceDetail']; // localStorage-sleutel -> veld in profiles.settings (jsonb); traceDetail: standaard detail van de vectortekenaar (0-100)
const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch {} } };
const emit = (name) => dispatchEvent(new Event(name));

export const ready = sb.auth.getSession().then(({ data }) => {
  uid = data.session?.user?.id || null;
  core = uid ? makeCore(sb, uid, localStorage) : null;
  window.cloudUser = uid;
  // Een ander account (of uitloggen) = een andere bibliotheek: de pagina opnieuw laden is het eenvoudigst en veiligst.
  sb.auth.onAuthStateChange((_e, s) => { if ((s?.user?.id || null) !== uid) setTimeout(() => location.reload(), 50); });
  if (uid) start(data.session.user);
}).catch(() => {});

export const user = () => uid;
export const dbName = async () => { await ready; return uid ? 'foto-naar-cad:' + uid : 'foto-naar-cad'; }; // elke account een eigen snelle kopie
export async function libFetch(u, init) { await ready; return core ? core.handle(u, init, libCode) : fetch(u, init); }
const libCode = () => window.libCode?.() || '';
const need = async () => { await ready; if (!core) throw new Error('Not logged in.'); return core; };
export const putGlb = async (key, blob, name) => (await need()).putGlb(key, blob, name);
export const putGlbThumb = async (key, blob) => (await need()).putGlbThumb(key, blob);
export async function getGlb(key) { const c = await need(), o = await c.getObject(key); return o?.glb_path ? c.download(o.glb_path) : null; }
export async function getGlbThumb(key) { const c = await need(), o = await c.getObject(key); return o?.glb_thumb_path ? c.download(o.glb_thumb_path) : null; }
export async function has3d(key) { const c = await need(); return !!(await c.getObject(key))?.glb_path; }
export async function deleteObject(key) { const c = await need(); await c.delObject(await c.getObject(key)); }
export async function models3d() { return (await need()).models3d(); }
export async function delGlb(key) { return (await need()).delGlb(key); }
export async function objects3d() { await need(); const { data } = await sb.from('objects').select('glb_key').not('glb_thumb_path', 'is', null); return (data || []).map((o) => o.glb_key); }

// ---------- profiel: naam, eenheid, perspectief en akkoord met de voorwaarden bij het account ----------
export async function profile() { await ready; await profileLoaded; return profileRow; }
export async function savePref(k, v) {
  ls.set(k, v);
  await ready; if (!uid || (!PREF[k] && !SET.includes(k))) return;
  if (SET.includes(k)) { await profileLoaded; const { data } = await sb.from('profiles').update({ settings: { ...(profileRow?.settings || {}), [k]: v === '' || v == null ? null : +v } }).eq('id', uid).select().single(); if (data) profileRow = data; return; }
  const val = k === 'persp' ? (v === '' || v == null ? null : +v) : v || null;
  const { data } = await sb.from('profiles').update({ [PREF[k]]: val }).eq('id', uid).select().single();
  if (data) profileRow = data;
}
async function loadProfile(u) {
  const { data } = await sb.from('profiles').select('*').eq('id', uid).maybeSingle();
  if (!data) return;
  profileRow = data;
  const patch = {}, md = u.user_metadata || {}, terms = ls.get('termsAccepted');
  if (!data.display_name && (md.full_name || md.name)) patch.display_name = String(md.full_name || md.name).slice(0, 80);
  if (!data.terms_accepted_at && (terms || md.terms_accepted_at)) patch.terms_accepted_at = terms || md.terms_accepted_at;
  if (Object.keys(patch).length) { const r = await sb.from('profiles').update(patch).eq('id', uid).select().single(); if (r.data) profileRow = r.data; }
  if (terms && !md.terms_accepted_at) sb.auth.updateUser({ data: { terms_accepted_at: terms } }).catch(() => {});
  applyProfile();
}
function applyProfile() {
  for (const [k, col] of Object.entries(PREF)) if (profileRow[col] != null && profileRow[col] !== '') ls.set(k, profileRow[col]);
  for (const k of SET) if (profileRow.settings?.[k] != null) ls.set(k, profileRow.settings[k]);
  emit('cloud:prefs');
}

// ---------- live bijwerken: andere apparaten zien nieuwe en verwijderde tekeningen meteen ----------
function live() {
  let t = 0; const changed = () => { core?.fresh(); clearTimeout(t); t = setTimeout(() => emit('cloud:change'), 400); };
  const ch = sb.channel('lib-' + uid);
  // Realtime filtert verwijderingen niet (ze komen van iedereen, alleen met de sleutel): alleen reageren op ids van dit account.
  const mine = new Set(), add = (rows) => rows?.forEach((r) => mine.add(r.id));
  for (const table of ['items', 'objects', 'folders']) sb.from(table).select('id').then(({ data }) => add(data)); // RLS: alleen eigen rijen
  for (const table of ['items', 'objects', 'folders', 'folder_items']) {
    for (const event of ['INSERT', 'UPDATE']) ch.on('postgres_changes', { event, schema: 'public', table, filter: 'user_id=eq.' + uid }, (p) => { add([p.new]); changed(); });
    ch.on('postgres_changes', { event: 'DELETE', schema: 'public', table }, (p) => { if (mine.has(p.old?.id ?? p.old?.folder_id)) changed(); });
  }
  ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: 'id=eq.' + uid }, (p) => { profileRow = p.new; applyProfile(); });
  ch.subscribe();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') emit('cloud:change'); });
}

function start(u) {
  profileLoaded = loadProfile(u).catch(() => {});
  live();
  offerImport().catch(() => {});
}

// ---------- eenmalig: werk dat op dit apparaat staat (oude bibliotheekcode + 3D-modellen) naar het account ----------
const access = () => ({ 'x-access-code': ls.get('accessCode') || '' });
const kvCodes = () => { const c = ls.get('libcode') || ''; return /^[a-z0-9]{24,48}$/.test(c) ? { drawing: c, illustration: 'g' + c.slice(0, 47) } : null; };
const kv = async (path, q) => { const r = await fetch(path + '?' + new URLSearchParams(q), { headers: access() }); if (!r.ok) throw new Error('Library not reachable (' + r.status + ').'); return r; };
function anonDb() { // de IndexedDB van uitgelogd werken; bestaat hij niet, dan niets
  return new Promise((done) => {
    const r = indexedDB.open('foto-naar-cad');
    r.onsuccess = () => done(r.result); r.onerror = () => done(null);
    r.onupgradeneeded = () => { r.transaction.abort(); done(null); };
  });
}
const idbAll = (d, store) => new Promise((done) => {
  if (!d || !d.objectStoreNames.contains(store)) return done([]);
  const t = d.transaction(store), s = t.objectStore(store), k = s.getAllKeys(), v = s.getAll();
  t.oncomplete = () => done(k.result.map((key, i) => [key, v.result[i]])); t.onerror = () => done([]);
});
async function deviceWork() {
  const codes = kvCodes(), d = await anonDb(), out = { kv: [], local: [], glb: await idbAll(d, 'glb'), thumbs: await idbAll(d, 'obj3d'), folders: [] };
  out.local = (await idbAll(d, 'recent')).map(([, it]) => it).filter((it) => !it.sid); // nooit in de bibliotheek gekomen
  d?.close();
  if (codes) for (const [kind, code] of Object.entries(codes)) {
    try { out.kv.push(...(await (await kv('/api/lib', { code })).json()).items.map((m) => ({ ...m, kind, code }))); } catch { /* bibliotheek niet bereikbaar */ }
  }
  if (codes) try { out.folders = (await (await kv('/api/lib/folders', { code: codes.drawing })).json()).folders || []; } catch {}
  return out;
}
async function offerImport() {
  const key = 'importChoice:' + uid;
  if (ls.get(key)) return;
  const work = await deviceWork();
  const have = new Set(((await sb.from('items').select('legacy_sid')).data || []).map((i) => i.legacy_sid));
  const todo = work.kv.filter((m) => !have.has(m.sid)).length + work.local.length + work.glb.length;
  if (!todo) return;
  const box = document.createElement('div'); box.className = 'cimp'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Add drawings to your account');
  box.innerHTML = `<style>.cimp{position:fixed;right:16px;bottom:16px;z-index:60;max-width:min(380px,calc(100vw - 32px));background:#fbf4e0;color:#1d1d1b;border-radius:14px;padding:16px 18px;box-shadow:0 14px 36px -14px rgba(29,29,27,.45);font:15px/1.4 Outfit,system-ui,sans-serif}
.cimp p{margin:0 0 12px}.cimp div{display:flex;gap:8px;flex-wrap:wrap}.cimp button{font:inherit;font-weight:500;border:0;border-radius:9px;padding:8px 14px;cursor:pointer;background:#f5ecd2;color:#1d1d1b}
.cimp button:hover{background:#fff}.cimp button:focus{outline:none}.cimp button:focus-visible{background:#efe3c2;text-decoration:underline}.cimp .go{background:#1d1d1b;color:#f5ecd2}.cimp .go:hover{background:#1d1d1b}</style>
<p>Add the drawings on this device to your account?</p><div><button class="go" type="button">Add</button><button type="button">Not now</button></div>`;
  document.body.append(box);
  const [add, later] = box.querySelectorAll('button'), say = (t) => { box.querySelector('p').textContent = t; };
  later.onclick = () => { ls.set(key, 'later'); box.remove(); };
  add.onclick = async () => {
    add.disabled = later.disabled = true; later.hidden = add.hidden = true;
    try { await importDevice(work, have, say); ls.set(key, 'added'); say('Done. Everything from this device is now in your account.'); emit('cloud:change'); }
    catch (e) { say('Copying stopped: ' + e.message + ' Reload the page to try again.'); }
    setTimeout(() => box.remove(), 5000);
  };
}
async function importDevice(work, have, say) {
  const kvItems = work.kv.filter((m) => !have.has(m.sid)), total = kvItems.length + work.local.length + work.glb.length;
  let n = 0; const step = () => say('Copying ' + ++n + ' of ' + total + '…');
  for (const m of kvItems) {
    step();
    const part = async (k) => (await kv('/api/lib/blob', { code: m.code, id: m.sid, kind: k })).blob();
    const [a, p, t] = await Promise.all([part('a'), part('p'), part('t')]);
    await core.putItem(m.kind, m.sid, m, { a, p, t });
  }
  for (const it of work.local) { step(); await core.putItem('drawing', 'local-' + it.id + '-' + it.date, it, { a: it.ai, p: it.photo, t: it.thumb }); }
  if (work.folders.length) await core.mergeFolders(work.folders);
  const thumbs = new Map(work.thumbs);
  for (const [key, glb] of work.glb) {
    step();
    const o = await core.getObject(key);
    if (!o?.glb_path) await core.putGlb(key, glb, String(key).split('|')[0]);
    if (thumbs.get(key) && !o?.glb_thumb_path) await core.putGlbThumb(key, thumbs.get(key));
  }
}

// ---------- gedeelde map (/shared?t=…): eerst bij de accounts kijken, anders is het een oude link (KV) ----------
export async function sharedFolder(token) {
  const { data, error } = await sb.rpc('get_share', { p_token: token });
  if (error || !data) return null;
  const its = data.items || [], paths = its.flatMap((i) => [i.thumb_path, i.ai_path]);
  const urls = paths.length ? (await sb.storage.from('user-files').createSignedUrls(paths, 3600)).data || [] : [];
  return { name: data.folder || 'All', items: its.map((i, k) => ({ mode: i.mode, from3d: false, date: Date.parse(i.created_at), t: urls[2 * k]?.signedUrl, a: urls[2 * k + 1]?.signedUrl })) };
}

// ---------- voor de profielpagina ----------
export async function account() {
  await ready; if (!uid) return null;
  const u = (await sb.auth.getSession()).data.session?.user, md = u?.user_metadata || {};
  return { email: u?.email || '', picture: md.avatar_url || md.picture || '', provider: u?.app_metadata?.provider || 'email' };
}
export const signOut = () => sb.auth.signOut();
