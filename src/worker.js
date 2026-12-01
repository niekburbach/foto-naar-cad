// Cloudflare Worker: serveert de site (map public/) en de route /api/convert.
// /api/convert stuurt de foto naar een AI-beeldmodel (via WaveSpeed) dat er een
// schone lijntekening van maakt, en geeft die tekening als afbeelding terug.
// De API-sleutel staat alleen hier op de server (secret WAVESPEED_API_KEY).

const API = 'https://api.wavespeed.ai/api/v3';
const MAX_BYTES = 20 * 1024 * 1024;

// De AI-tekening moet al zo goed als het eindresultaat zijn: schone lijnen, geen schaduw. Dan hoeft de browser alleen over te trekken.
const NO_TONE = 'No shading, no shadows, no hatching or cross-hatching to show darkness, no stippling, no grey tones, no pencil or charcoal texture, no gradients, no filled black areas.';
const STYLE = 'Clean vector-style line art: crisp solid black lines on pure white, like a technical architectural CAD drawing or a colouring-book line drawing. ' + NO_TONE + ' Every shape is clearly defined by clean, continuous, closed contour lines that connect cleanly at corners and junctions; no sketchy double strokes, no broken or overlapping strokes. Areas between lines stay flat pure white.';
const KEEP = 'Keep the exact shape, proportions, perspective and pose. No colour, no text, no watermark.';
const WHOLE = 'Draw the ENTIRE photo edge to edge: every object, the background and everything else that is visible. Do not remove, crop or simplify the background and do not isolate a subject. Every line is the same single very thin, uniform hairline weight.';
const SUBJECT = 'Draw only the main subject; remove the background and everything around the subject completely, including any ground shadow. The outer silhouette of the subject is one continuous clean line, about twice as thick as the interior lines but still thin and uniform. Every line inside the silhouette is the same single very thin, uniform hairline weight. Fill the whole inside of the silhouette with solid, opaque pure white (every part and every gap enclosed by the subject); only the area outside the subject is transparent.';
const DETAIL = 'Very detailed: add lines for fine surface details, patterns, joints and ornament, always as clean outlines of those shapes, never as shading.';
const SIMPLE = 'Draw only the main shapes and their essential edges and folds, with few long clean lines.';
// Vanuit het 3D-model: de gekozen kijkhoek moet blijven, dus geen "perspectief en houding van de foto vasthouden".
const KEEP3D = 'Keep exactly the camera viewpoint of this image. Keep the exact shape and proportions. No colour, no text, no watermark.';
const build = (keep) => {
  const prompt = (...parts) => [NO_TONE, STYLE, ...parts, keep, NO_TONE].join(' ');
  return {
    lijnen: prompt('Convert this image into a line drawing.', WHOLE, SIMPLE),
    detail: prompt('Convert this image into a line drawing.', WHOLE, DETAIL),
    omtrek: prompt('Redraw the main subject of this image as a clean entourage line drawing.', SUBJECT, SIMPLE),
    omtrekdetail: prompt('Redraw the main subject of this image as a clean entourage line drawing.', SUBJECT, DETAIL),
  };
};
const PROMPTS = build(KEEP), PROMPTS3D = build(KEEP3D);

// Seedream 5.5 (1.5k) volgt de opdracht het best; Muse is de reserve als Seedream faalt.
const MODELS = {
  // "3D maken": van de foto een echt 3D-model (GLB), dat je in de browser vrij draait.
  trellis: { path: 'wavespeed-ai/trellis-2/image-to-3d', body: (prompt, imgs) => ({ image: imgs[0], resolution: '1024', texture_size: 2048, remove_background: true }) },
  muse: { path: 'meta/muse-image/edit', body: (prompt, imgs) => ({ prompt, images: imgs, output_format: 'png' }) },
  // Cutout: doorzichtige achtergrond, dan weet de browser precies wat onderwerp is (ook gaten).
  seedream: { path: 'bytedance/seedream-v5.5/edit', body: (prompt, imgs, o) => ({ prompt, images: imgs, resolution: '1.5k', output_format: 'png', ...(o.ratio && { aspect_ratio: o.ratio }), background: o.cutout ? 'transparent' : 'opaque' }) },
};
const RATIOS = ['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16'];
const CHAIN = { lijnen: ['seedream', 'muse'], detail: ['seedream', 'muse'], omtrek: ['seedream', 'muse'], omtrekdetail: ['seedream', 'muse'] };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/convert') {
      if (request.method !== 'POST') return json({ error: 'Gebruik POST.' }, 405);
      try {
        return await convert(request, env);
      } catch (e) {
        return json({ error: e.message || 'Er ging iets mis.' }, e.status || 500);
      }
    }
    if (url.pathname.startsWith('/api/lib')) {
      try {
        return await lib(request, env, url);
      } catch (e) {
        return json({ error: e.message || 'Er ging iets mis.' }, e.status || 500);
      }
    }
    if (url.pathname === '/api/3d/status') {
      try {
        return await status3d(request, env, url.searchParams.get('id') || '');
      } catch (e) {
        return json({ error: e.message || 'Er ging iets mis.' }, e.status || 500);
      }
    }
    if (url.pathname === '/api/3d') {
      if (request.method !== 'POST') return json({ error: 'Gebruik POST.' }, 405);
      try {
        return await make3d(request, env);
      } catch (e) {
        return json({ error: e.message || 'Er ging iets mis.' }, e.status || 500);
      }
    }
    if (url.pathname === '/api/config') return json({ needsCode: Boolean(env.ACCESS_CODE) });
    return env.ASSETS.fetch(request);
  },
};

async function convert(request, env) {
  if (!env.WAVESPEED_API_KEY) throw err(503, 'De AI-koppeling staat nog niet aan (WAVESPEED_API_KEY ontbreekt op de server).');
  if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) throw err(401, 'Verkeerde toegangscode.');
  const form = await request.formData().catch(() => { throw err(400, 'Geen foto ontvangen.'); });
  const file = form.get('photo');
  const mode = PROMPTS[form.get('mode')] ? form.get('mode') : 'omtrek';
  const ratio = RATIOS.includes(form.get('ratio')) ? form.get('ratio') : '';
  if (!file || typeof file === 'string') throw err(400, 'Geen foto ontvangen.');
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw err(400, 'Alleen PNG, JPG of WebP.');
  if (file.size > MAX_BYTES) throw err(413, 'De foto is groter dan 20 MB.');
  const from3d = form.get('route') === '3d'; // afbeelding van het gedraaide 3D-model
  const auth = { Authorization: `Bearer ${env.WAVESPEED_API_KEY}` };

  // 1. Afbeelding uploaden naar WaveSpeed (blijft daar 7 dagen staan).
  const images = [await upload(file, auth)];
  const text = (from3d ? PROMPTS3D : PROMPTS)[mode];

  // 2. Model aanroepen; lukt het niet, dan het volgende model in de rij.
  let last = 'onbekende fout';
  for (const key of CHAIN[mode]) {
    try {
      const out = await run(MODELS[key], text, images, auth, { ratio, cutout: mode.startsWith('omtrek') });
      const img = await fetch(out);
      if (!img.ok) throw new Error('resultaat niet op te halen');
      return new Response(img.body, {
        headers: { 'Content-Type': img.headers.get('Content-Type') || 'image/png', 'Cache-Control': 'no-store', 'X-Model': key },
      });
    } catch (e) {
      last = e.message;
    }
  }
  throw err(502, 'De AI-dienst gaf geen tekening terug (' + last + '). Probeer het opnieuw.');
}

async function upload(f, auth) {
  const up = new FormData(); up.append('file', f, f.name || 'foto.' + f.type.split('/')[1]);
  const r = await fetch(`${API}/media/upload/binary`, { method: 'POST', headers: auth, body: up });
  const u = (await r.json().catch(() => ({})))?.data?.download_url;
  if (!r.ok || !u) throw err(502, 'Uploaden naar de AI-dienst mislukte.');
  return u;
}

// "3D maken": originele foto -> TRELLIS.2 (ongeveer 20 cent, ±1 minuut). Geeft meteen een opdracht-id terug.
async function make3d(request, env) {
  if (!env.WAVESPEED_API_KEY) throw err(503, 'De AI-koppeling staat nog niet aan (WAVESPEED_API_KEY ontbreekt op de server).');
  if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) throw err(401, 'Verkeerde toegangscode.');
  const form = await request.formData().catch(() => { throw err(400, 'Geen foto ontvangen.'); });
  const file = form.get('photo');
  if (!file || typeof file === 'string') throw err(400, 'Geen foto ontvangen.');
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw err(400, 'Alleen PNG, JPG of WebP.');
  if (file.size > MAX_BYTES) throw err(413, 'De foto is groter dan 20 MB.');
  const auth = { Authorization: `Bearer ${env.WAVESPEED_API_KEY}` };
  const url = await upload(file, auth);
  // Niet wachten: de browser vraagt elke paar seconden de status op (zo loopt de verbinding nooit te lang).
  const res = await fetch(`${API}/${MODELS.trellis.path}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(MODELS.trellis.body('', [url])) });
  const id = (await res.json().catch(() => ({})))?.data?.id;
  if (!res.ok || !id) throw err(502, 'Het 3D-model maken kon niet starten (' + res.status + '). Probeer het opnieuw.');
  return json({ id });
}
async function status3d(request, env, id) {
  if (!env.WAVESPEED_API_KEY) throw err(503, 'De AI-koppeling staat nog niet aan.');
  if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) throw err(401, 'Verkeerde toegangscode.');
  if (!/^[0-9a-f]{16,64}$/i.test(id)) throw err(400, 'Onbekende opdracht.');
  const r = await fetch(`${API}/predictions/${id}/result`, { headers: { Authorization: `Bearer ${env.WAVESPEED_API_KEY}` } });
  const d = (await r.json().catch(() => ({})))?.data;
  if (!r.ok || !d) throw err(502, 'De status van het 3D-model is niet op te vragen.');
  const o = d.outputs?.[0], glb = typeof o === 'string' ? o : o?.url;
  if (d.status === 'completed' && glb) return json({ status: 'completed', glb });
  if (['failed', 'cancelled', 'timeout', 'deleted'].includes(d.status)) return json({ status: 'failed', error: d.error || d.status });
  return json({ status: d.status || 'processing' });
}

async function run(model, prompt, images, auth, opts) {
  const res = await fetch(`${API}/${model.path}`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...model.body(prompt, images, opts), enable_sync_mode: true }),
  });
  let data = (await res.json().catch(() => ({})))?.data;
  if (!res.ok || !data?.id) throw new Error('opdracht geweigerd (' + res.status + ')');
  // Nog bezig? Pollen tot ~90 s. Nooit opnieuw indienen (dat kost dubbel).
  for (let i = 0; i < 45 && !['completed', 'failed', 'cancelled', 'timeout', 'deleted'].includes(data?.status); i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const r = await fetch(`${API}/predictions/${data.id}/result`, { headers: auth });
    data = (await r.json().catch(() => ({})))?.data || data;
  }
  if (data.status !== 'completed' || !data.outputs?.length) throw new Error(data.error || 'status ' + data.status);
  const o = data.outputs[0];
  return typeof o === 'string' ? o : o?.url;
}

const err = (status, message) => Object.assign(new Error(message), { status });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

// ===== Bibliotheek: tekeningen blijvend bewaren in Workers KV =====
// Alles staat onder een bibliotheekcode (lang, willekeurig, gemaakt in de browser). Wie de code niet weet, ziet niets;
// er is geen openbare lijst. Is ACCESS_CODE gezet, dan is die ook nodig.
// Sleutels: lib:<code>:m:<id> (gegevens in de metadata), :a: AI-tekening, :p: foto, :t: voorbeeldje.
const LIB_CODE = /^[a-z0-9]{24,48}$/, LIB_ID = /^[a-z0-9-]{6,48}$/, LIB_KINDS = { a: 8, p: 8, t: 0.5 }, LIB_MAX = 400;
// Eenmalige import van eerdere AI-tekeningen uit WaveSpeed (link met token; hier staat alleen de hash van het token).
const IMPORT_HASH = '9e71cb5bdbc9c54082ac49324a5f53a4d945db29faa6354ce031a099755bc725';
const IMPORT = [
  ['0524a525127f4a49a2adc8c306c8f62c', '2026-12-01T09:33:18Z', '202612010933-bad4e179-dfaa-433d-a26a-d4128eb6ddfd.png'],
  ['13b623c7f4434dbb8a6f506bc7af1531', '2026-12-01T09:30:54Z', '202612010931-5ad288bf-7e7c-4cfa-a544-9044e47360ea.png'],
  ['763d14e9a80d4dda892e0486f231a90b', '2026-12-01T00:26:25Z', '202612010026-839cbe68-2e74-48df-8c81-e4d041564d68.png'],
  ['5f0b1a8874aa4996b8c1e86e3b6362dd', '2026-12-01T00:04:42Z', '202612010005-11d7be78-d7bb-48c8-a264-fce1a15e67e9.png'],
  ['6fd54399fb9348a2a678f75388cc2886', '2026-12-01T00:02:14Z', '202612010002-8e3c2501-4e06-4c86-9c09-4e800cefc651.png'],
  ['7b4e2abb21664ef6b0dc86ffaed4178d', '2026-11-30T23:54:44Z', '202611302355-8c0a874c-869c-472a-9d6b-5a61f5ee713a.png'],
  ['4789fd7742c14ec7aa36d45f2ac8e998', '2026-11-30T23:53:29Z', '202611302353-40311362-abb8-4206-a85d-1a147f67f447.png'],
  ['ce933d52edab4fc6b5349d76fac1d5ca', '2026-11-30T23:15:33Z', '202611302315-eb44983e-8a03-46df-92bc-6c5e928bef51.png'],
  ['220f2a54815a4121a1bdbc0c2496902d', '2026-11-30T23:13:45Z', '202611302314-0d7ba813-87fd-43ad-b1c7-7232cc6889d6.png'],
  ['5b971cebd9684e9ca5a31badf64ef328', '2026-11-30T23:08:58Z', '202611302309-a287cf05-527f-47f1-88fd-a9e0b48b2699.png'],
  ['13069b8dc22541a2a6bfc313261abfe8', '2026-11-30T23:03:15Z', '202611302303-77e34a6d-9772-47d5-a9c2-b16322a87ef9.png'],
  ['ee28f9de8bca4552a7372e0ba98f03ed', '2026-11-30T22:54:17Z', '202611302254-7fbe6693-3a05-40c6-9822-1c46a847eca1.png'],
  ['bd6d2ec864fb45e1811d3b9ed36f0868', '2026-11-30T22:45:19Z', '202611302245-4432ef2a-cf6a-47ce-aa4c-df4ec5771579.png'],
  ['9c7ed6c15d5246eb924847fa304054cc', '2026-11-30T22:44:25Z', '202611302244-3c016879-e75b-4cec-b402-edf5a938f769.png'],
  ['5094a79906574ba9a9513b4412c5f15f', '2026-11-30T22:42:34Z', '202611302242-1b8506fe-72fe-424e-a01b-54745e5728c4.png'],
];
async function lib(request, env, url) {
  if (!env.LIB) throw err(503, 'De bibliotheek staat nog niet aan.');
  if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) throw err(401, 'Verkeerde toegangscode.');
  if (url.pathname === '/api/lib/import') {
    const t = url.searchParams.get('token') || '';
    const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (h !== IMPORT_HASH) throw err(403, 'Deze importlink klopt niet.');
    return json({ items: IMPORT.map(([id, date, file]) => ({ sid: 'ws-' + id, date, url: 'https://d2h7xmz5gqybh9.cloudfront.net/output/' + file })) });
  }
  const code = url.searchParams.get('code') || '', p = 'lib:' + code + ':';
  if (!LIB_CODE.test(code)) throw err(400, 'Ongeldige bibliotheekcode.');
  const id = url.searchParams.get('id') || '';
  if (url.pathname === '/api/lib' && request.method === 'GET') {
    const items = []; let cursor;
    do { const r = await env.LIB.list({ prefix: p + 'm:', cursor }); for (const k of r.keys) if (k.metadata) items.push(k.metadata); cursor = r.list_complete ? null : r.cursor; } while (cursor);
    return json({ items });
  }
  if (!LIB_ID.test(id)) throw err(400, 'Ongeldige tekening.');
  if (url.pathname === '/api/lib/blob' && request.method === 'GET') {
    const kind = url.searchParams.get('kind');
    if (!LIB_KINDS[kind]) throw err(400, 'Onbekend onderdeel.');
    const { value, metadata } = await env.LIB.getWithMetadata(p + kind + ':' + id, 'stream');
    if (!value) throw err(404, 'Niet gevonden.');
    return new Response(value, { headers: { 'Content-Type': metadata?.type || 'application/octet-stream', 'Cache-Control': 'private, max-age=86400' } });
  }
  if (url.pathname === '/api/lib/item' && request.method === 'DELETE') {
    await Promise.all(['m', ...Object.keys(LIB_KINDS)].map((k) => env.LIB.delete(p + k + ':' + id)));
    return json({ ok: true });
  }
  if (url.pathname === '/api/lib/item' && request.method === 'PUT') {
    const form = await request.formData().catch(() => { throw err(400, 'Geen gegevens ontvangen.'); });
    let meta; try { meta = JSON.parse(form.get('meta') || ''); } catch { throw err(400, 'Ongeldige gegevens.'); }
    meta = { sid: id, date: +meta.date || Date.now(), name: String(meta.name || 'foto').slice(0, 80), mode: String(meta.mode || 'omtrek').slice(0, 16), rect: Array.isArray(meta.rect) ? meta.rect.slice(0, 4).map(Number) : [0, 0, 1, 1], from3d: !!meta.from3d, glbKey: String(meta.glbKey || '').slice(0, 160) };
    if (JSON.stringify(meta).length > 1000) throw err(400, 'Gegevens te groot.');
    const n = (await env.LIB.list({ prefix: p + 'm:', limit: LIB_MAX })).keys.length;
    if (n >= LIB_MAX) throw err(409, 'Je bibliotheek is vol (' + LIB_MAX + ' tekeningen). Verwijder er eerst een paar.');
    for (const [k, mb] of Object.entries(LIB_KINDS)) {
      const f = form.get(k);
      if (!f || typeof f === 'string') throw err(400, 'Onderdeel ontbreekt.');
      if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > mb * 1024 * 1024) throw err(413, 'Onderdeel te groot of geen afbeelding.');
      await env.LIB.put(p + k + ':' + id, await f.arrayBuffer(), { metadata: { type: f.type } });
    }
    await env.LIB.put(p + 'm:' + id, '1', { metadata: meta });
    return json({ ok: true });
  }
  throw err(404, 'Onbekend adres.');
}
