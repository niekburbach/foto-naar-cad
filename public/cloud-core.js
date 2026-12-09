// Bibliotheek per account in Supabase (tabellen items/objects/folders/folder_items/shares + bucket 'user-files').
// Spreekt dezelfde taal als de oude /api/lib-routes (KV met bibliotheekcode), zodat Make, Gallery en de illustraties
// niet anders hoeven te werken: ingelogd gaat elke /api/lib-aanroep hierheen, uitgelogd blijft alles bij het oude.
// Los van auth-client.js zodat het in Node te testen is (test/cloud.test.mjs).

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PART = { a: 'ai_path', p: 'photo_path', t: 'thumb_path' };
const ok = ({ data, error }) => { if (error) throw new Error(error.message || String(error)); return data; };
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });
const refOf = (i) => (i.kind === 'illustration' ? 'g:' : 'd:') + (i.legacy_sid || i.id);

export function makeCore(sb, uid, store = null) {
  const files = () => sb.storage.from('user-files');
  const remove = async (paths) => { paths = paths.filter(Boolean); if (paths.length) ok(await files().remove(paths)); };
  const up = async (path, blob) => ok(await files().upload(path, blob, { upsert: true, contentType: blob.type || 'application/octet-stream', cacheControl: '31536000' }));
  // Soms komt 1 upload niet aan (Firefox: 'NetworkError', het verzoek bereikt Supabase niet; vermoedelijk de firewall
  // voor Supabase die op de inhoud reageert). Dan na een korte pauze opnieuw, met een opnieuw gecodeerde afbeelding (andere bytes).
  const reencode = async (blob) => {
    if (!/^image\//.test(blob.type) || typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return blob;
    const bmp = await createImageBitmap(blob), c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0);
    return c.convertToBlob({ type: blob.type, quality: 0.8 });
  };
  const upload = async (path, blob) => {
    try { return await up(path, blob); } catch (e) {
      await new Promise((r) => setTimeout(r, 800));
      return up(path, await reencode(blob).catch(() => blob));
    }
  };
  // Nieuwe bestanden krijgen een uniek stukje in de naam: een pad verandert nooit van inhoud, dus sw.js mag het blijvend bewaren.
  const uniq = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // Alles in een keer (Supabase-functie library_bundle): tekeningen, illustraties, mappen, deellinks en 3D-modellen.
  // Gallery en Make vragen bij het laden 5 dingen tegelijk; die delen nu 1 aanroep. Na elke wijziging opnieuw (fresh).
  let snap = null, last = null, dirty = true, gen = 0;
  const bundle = () => {
    if (!snap || Date.now() - snap.at > 4000) {
      const g = gen, p = sb.rpc('library_bundle').then(ok).then((b) => { if (g === gen) { last = b; dirty = false; } return b; });
      p.catch(() => { if (snap?.p === p) snap = null; });
      snap = { at: Date.now(), p };
    }
    return snap.p;
  };
  const fresh = () => { snap = null; dirty = true; gen++; };
  // Ondertekende links ongeveer 50 minuten hergebruiken (ook over pagina's heen, localStorage): zelfde link = browsercache,
  // en er hoeft niets opnieuw ondertekend te worden.
  const SK = 'sbsign:' + uid;
  let signs = {}; try { signs = JSON.parse(store?.getItem(SK) || '{}') || {}; } catch {}
  async function signed(paths) {
    const t = Date.now(), need = [...new Set(paths.filter((p) => p && !(signs[p]?.[1] > t + 10 * 60000)))];
    if (need.length) {
      const r = ok(await files().createSignedUrls(need, 3600));
      r.forEach((x, i) => { if (x?.signedUrl) signs[x.path || need[i]] = [x.signedUrl, t + 3600000]; });
      for (const k in signs) if (!(signs[k][1] > t)) delete signs[k];
      try { store?.setItem(SK, JSON.stringify(signs)); } catch {}
    }
    return paths.map((p) => (p && signs[p]?.[0]) || '');
  }
  // Alle miniaturen (tekeningen, illustraties, 3D) samen ondertekenen: 1 aanroep voor de hele Gallery.
  let thumbsP = null, thumbsOf = null;
  const thumbs = (b) => {
    if (thumbsOf !== b) {
      thumbsOf = b;
      const ps = [...b.items.map((r) => r.thumb_path), ...b.objects.map((o) => o.glb_thumb_path)];
      thumbsP = signed(ps).then((u) => new Map(ps.map((p, i) => [p, u[i]])));
    }
    return thumbsP;
  };

  // Een tekening heet naar buiten toe nog steeds "sid" (legacy_sid); oudere rijen zonder sid hebben hun uuid.
  async function bySid(sid) {
    const b = (!dirty && last) || (await bundle().catch(() => null)), hit = b?.items.find((i) => i.legacy_sid === sid || i.id === sid);
    if (hit) return hit;
    const r = ok(await sb.from('items').select('*').eq('legacy_sid', sid).maybeSingle());
    return r || (UUID.test(sid) ? ok(await sb.from('items').select('*').eq('id', sid).maybeSingle()) : null);
  }
  // Eén object per bronfoto (glbKey): daaraan hangen de tekeningen, illustraties en het 3D-model.
  async function object(glbKey, name) {
    const get = async () => ok(await sb.from('objects').select('*').eq('glb_key', glbKey).maybeSingle());
    const o = await get(); if (o) return o;
    const r = await sb.from('objects').insert({ glb_key: glbKey, name: String(name || '').slice(0, 120) }).select().single();
    return r.error ? (await get()) || ok(r) : r.data; // tegelijk aangemaakt door een andere aanroep: die nemen
  }
  async function putItem(kind, sid, meta, parts) {
    const old = ok(await sb.from('items').select('id,ai_path,photo_path,thumb_path').eq('legacy_sid', sid).maybeSingle());
    const id = old?.id || crypto.randomUUID(), obj = meta.glbKey ? await object(meta.glbKey, meta.name) : null;
    const name = { a: 'ai', p: 'photo', t: 'thumb' }, paths = {};
    await Promise.all(Object.keys(PART).map(async (k) => {
      const f = parts[k]; if (!f) throw new Error('Part missing.');
      paths[k] = `${uid}/items/${id}/${name[k]}-${uniq()}.${EXT[f.type] || 'png'}`;
      if (k !== 't') return upload(paths[k], f);
      try { await upload(paths[k], f); } catch (e) { console.warn('thumb upload failed, using the result as thumb', e); paths[k] = null; }
    }));
    if (!paths.t) paths.t = paths.a;
    ok(await sb.from('items').upsert({
      id, legacy_sid: sid, kind, mode: String(meta.mode || 'omtrek').slice(0, 16), name: String(meta.name || 'foto').slice(0, 80),
      rect: Array.isArray(meta.rect) ? meta.rect.slice(0, 4).map(Number) : [0, 0, 1, 1], from3d: !!meta.from3d, iso: !!meta.iso,
      object_id: obj?.id ?? null, ai_path: paths.a, photo_path: paths.p, thumb_path: paths.t, created_at: new Date(+meta.date || Date.now()).toISOString(),
    }, { onConflict: 'user_id,legacy_sid' }));
    fresh();
    if (old) await remove([old.ai_path, old.photo_path, old.thumb_path]).catch(() => {}); // oude bestanden van deze tekening
    return id;
  }
  async function delObject(o) {
    if (!o) return;
    await remove([o.glb_path, o.glb_thumb_path]);
    ok(await sb.from('objects').delete().eq('id', o.id));
    fresh();
  }
  async function delItem(sid) {
    const it = await bySid(sid); if (!it) return;
    await remove([it.ai_path, it.photo_path, it.thumb_path, it.kind === 'drawing' && `${uid}/items/${it.id}/vector-100.png`]); // + overtrek voor packs (sell.html)
    ok(await sb.from('items').delete().eq('id', it.id));
    fresh();
    if (it.object_id) { // laatste tekening van deze foto weg: dan ook het object met zijn 3D-model
      const left = ok(await sb.from('items').select('id').eq('object_id', it.object_id).limit(1));
      if (!left.length) await delObject(ok(await sb.from('objects').select('*').eq('id', it.object_id).maybeSingle()));
    }
  }
  async function list(kind) {
    const b = await bundle(), rows = b.items.filter((r) => r.kind === kind), th = rows.length ? await thumbs(b) : new Map();
    return rows.map((r) => ({ sid: r.legacy_sid || r.id, date: Date.parse(r.created_at), name: r.name || '', mode: r.mode, rect: r.rect || [0, 0, 1, 1], from3d: !!r.from3d, iso: !!r.iso, glbKey: r.glb_key || '', glbUrl: '', thumbUrl: th.get(r.thumb_path) || '' }));
  }
  async function getFolders() {
    const b = await bundle(), ref = new Map(b.items.map((i) => [i.id, refOf(i)]));
    return b.folders.map((f) => ({ id: f.id, name: f.name, ...(f.pinned && { pin: true }), items: f.items.filter((id) => ref.has(id)).map((id) => ref.get(id)) }));
  }
  // De hele mappenlijst opslaan (zoals de Gallery dat doet): weg wat er niet meer in staat, de rest bijwerken.
  async function saveFolders(list) {
    if (!Array.isArray(list) || list.length > 200) throw new Error('Invalid data.');
    const its = ok(await sb.from('items').select('id,kind,legacy_sid')), idOf = new Map(its.map((i) => [refOf(i), i.id]));
    for (const f of list) if (!UUID.test(f.id)) f.id = crypto.randomUUID();
    const keep = list.map((f) => f.id), have = ok(await sb.from('folders').select('id')).map((f) => f.id);
    const gone = have.filter((id) => !keep.includes(id));
    if (gone.length) ok(await sb.from('folders').delete().in('id', gone));
    if (!list.length) return;
    ok(await sb.from('folders').upsert(list.map((f, i) => ({ id: f.id, name: String(f.name).trim().slice(0, 60) || 'Folder', pinned: !!f.pin, position: i }))));
    ok(await sb.from('folder_items').delete().in('folder_id', keep));
    const rows = list.flatMap((f) => [...new Set(f.items)].filter((r) => idOf.has(r)).map((r, i) => ({ folder_id: f.id, item_id: idOf.get(r), position: i })));
    if (rows.length) ok(await sb.from('folder_items').insert(rows));
    fresh();
  }
  // Mappen van dit apparaat (KV) erbij: zelfde naam = samenvoegen, dus opnieuw draaien maakt geen dubbele mappen.
  async function mergeFolders(kvFolders) {
    const [cur, all] = await Promise.all([getFolders(), sb.from('items').select('id,kind,legacy_sid').then(ok)]); // één keer ophalen, niet per map
    for (const f of kvFolders) {
      const sids = new Set(f.items.map((r) => r.slice(2))), mine = cur.find((c) => c.name === f.name);
      const its = all.filter((i) => sids.has(i.legacy_sid)).map(refOf);
      if (mine) mine.items = [...new Set([...mine.items, ...its])];
      else cur.push({ id: crypto.randomUUID(), name: f.name, ...(f.pin && { pin: true }), items: its });
    }
    await saveFolders(cur);
  }
  async function shares() {
    return Object.fromEntries((await bundle()).shares.map((s) => [s.folder_id || 'recent', s.token]));
  }
  async function share(folder, on) {
    const fid = folder === 'recent' ? null : folder;
    if (fid && !UUID.test(fid)) throw new Error('Unknown folder.');
    const q = () => { const b = sb.from('shares'); return (on ? b.select('token') : b.delete()); };
    const where = (b) => (fid ? b.eq('folder_id', fid) : b.is('folder_id', null));
    fresh();
    if (!on) { ok(await where(q())); return { ok: true }; }
    const has = ok(await where(q()).maybeSingle());
    if (has) return { token: has.token };
    return { token: ok(await sb.from('shares').insert({ folder_id: fid }).select('token').single()).token };
  }
  async function getObject(glbKey) {
    const b = (!dirty && last) || (await bundle().catch(() => null)), hit = b?.objects.find((o) => o.glb_key === glbKey);
    return hit || ok(await sb.from('objects').select('*').eq('glb_key', glbKey).maybeSingle());
  }
  async function putGlb(glbKey, blob, name) {
    const o = await object(glbKey, name), path = `${uid}/objects/${o.id}/model-${uniq()}.glb`;
    await upload(path, blob.type ? blob : new Blob([blob], { type: 'model/gltf-binary' }));
    ok(await sb.from('objects').update({ glb_path: path }).eq('id', o.id));
    fresh();
    if (o.glb_path && o.glb_path !== path) await remove([o.glb_path]).catch(() => {});
  }
  async function putGlbThumb(glbKey, blob) {
    const o = await object(glbKey), path = `${uid}/objects/${o.id}/model-thumb-${uniq()}.${EXT[blob.type] || 'png'}`;
    await upload(path, blob);
    ok(await sb.from('objects').update({ glb_thumb_path: path }).eq('id', o.id));
    fresh();
    if (o.glb_thumb_path && o.glb_thumb_path !== path) await remove([o.glb_thumb_path]).catch(() => {});
  }
  // Alle 3D-modellen van het account (vaste map '3D models' in de Gallery), nieuwste eerst
  async function models3d() {
    const b = await bundle(), rows = b.objects.filter((r) => r.glb_path), th = rows.length ? await thumbs(b) : new Map();
    return rows.map((r) => ({ key: r.glb_key, name: r.name || '', date: Date.parse(r.created_at) || 0, thumbUrl: (r.glb_thumb_path && th.get(r.glb_thumb_path)) || '' }));
  }
  // Alleen het 3D-model weghalen (de tekeningen van die foto blijven)
  async function delGlb(glbKey) {
    const o = await getObject(glbKey); if (!o) return;
    await remove([o.glb_path, o.glb_thumb_path]);
    ok(await sb.from('objects').update({ glb_path: null, glb_thumb_path: null }).eq('id', o.id));
    fresh();
  }
  const download = async (path) => (path ? ok(await files().download(path)) : null);

  // Vertaalt een /api/lib-aanroep (zelfde adressen en antwoorden als de Worker) naar Supabase.
  async function handle(u, init = {}, libCode = () => '') {
    const url = new URL(u, 'https://x'), p = url.pathname, m = (init.method || 'GET').toUpperCase(), q = url.searchParams;
    const code = q.get('code') || '', kind = code.startsWith('g') && code !== libCode() ? 'illustration' : 'drawing', id = q.get('id') || '';
    try {
      if (p === '/api/lib' && m === 'GET') return json({ items: await list(kind) });
      if (p === '/api/lib/folders' && m === 'GET') return json({ folders: await getFolders() });
      if (p === '/api/lib/folders' && m === 'PUT') { await saveFolders(JSON.parse(init.body).folders); return json({ ok: true }); }
      if (p === '/api/lib/shares' && m === 'GET') return json(await shares());
      if (p === '/api/lib/share' && (m === 'POST' || m === 'DELETE')) return json(await share(q.get('folder') || '', m === 'POST'));
      if (p === '/api/lib/blob' && m === 'GET') {
        const it = await bySid(id), path = it?.[PART[q.get('kind')]];
        if (!path) return json({ error: 'Not found.' }, 404);
        const b = await download(path);
        return new Response(b, { headers: { 'Content-Type': b.type || 'application/octet-stream' } });
      }
      if (p === '/api/lib/item' && m === 'DELETE') { await delItem(id); return json({ ok: true }); }
      if (p === '/api/lib/item' && m === 'PUT') {
        const fd = init.body, meta = JSON.parse(fd.get('meta') || '{}');
        await putItem(kind, id, meta, { a: fd.get('a'), p: fd.get('p'), t: fd.get('t') });
        return json({ ok: true });
      }
      return json({ error: 'Unknown address.' }, 404);
    } catch (e) { return json({ error: e.message || 'Something went wrong.' }, 500); }
  }
  return { fresh, handle, putItem, delItem, list, getFolders, saveFolders, mergeFolders, getObject, delObject, putGlb, putGlbThumb, download, models3d, delGlb };
}
