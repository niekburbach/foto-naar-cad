// Cloudflare Worker: serveert de site (map public/) en de route /api/convert.
// /api/convert stuurt de foto naar een AI-beeldmodel (via WaveSpeed) dat er een
// schone lijntekening van maakt, en geeft die tekening als afbeelding terug.
// De API-sleutel staat alleen hier op de server (secret WAVESPEED_API_KEY).

const API = 'https://api.wavespeed.ai/api/v3';
const MAX_BYTES = 10 * 1024 * 1024;
const SEED = 1234; // vaste seed waar het model dat ondersteunt: zelfde foto, zelfde tekening

const RULES = 'Keep the exact shape, proportions, perspective and pose. No shading, no grey tones, no colour, no text, no watermark.';
const PROMPTS = {
  lijnen: 'Convert this photo into a clean architectural line drawing: crisp uniform black outlines on a pure white background, like a hand-inked CAD elevation. Draw only the main edges and contours, no textures. ' + RULES,
  detail: 'Convert this entire photo, including the background, into a highly detailed fine-line drawing like an engraving: many thin black lines of uniform weight on a pure white background. Draw every edge plus fine detail, ornaments, patterns and material texture (brick joints, wood grain, leaves, folds). No fills. ' + RULES,
  omtrek: 'Redraw only the main subject of this photo as a clean architectural entourage line drawing. Every part (each leaf, stem, flower, pot, limb, object part) gets its own bold, thick, closed black outline. Inside, draw only the main structural lines. Use few, long, clean continuous lines. No hatching, no patterns, no texture on clothing or surfaces, no stippling. Only the essential folds and edges. Everything inside the outlines is pure white. Remove the background completely: pure white background, no floor, no wall, no ground shadow. ' + RULES,
};
PROMPTS.omtrekdetail = PROMPTS.omtrek.replace(' Inside, draw only the main structural lines. Use few, long, clean continuous lines. No hatching, no patterns, no texture on clothing or surfaces, no stippling. Only the essential folds and edges.', ' Inside, add fine interior detail lines (veins, folds, grooves, ornaments) as very thin black lines. Use clean continuous lines, no hatching, no stippling.');

// Per stand het goedkoopste model dat in onze test goed genoeg was, met Seedream als reserve.
const MODELS = {
  muse: { path: 'meta/muse-image/edit', body: (prompt, img) => ({ prompt, images: [img], output_format: 'png' }) },
  pruna: { path: 'pruna-ai/p-image/edit', body: (prompt, img) => ({ prompt, images: [img], output_format: 'png', seed: SEED }) },
  seedream: { path: 'bytedance/seedream-v5.5/edit', body: (prompt, img) => ({ prompt, images: [img], resolution: '1.5k', output_format: 'png' }) },
};
const CHAIN = { lijnen: ['muse', 'seedream'], detail: ['pruna', 'seedream'], omtrek: ['muse', 'seedream'], omtrekdetail: ['muse', 'seedream'] };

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
    if (url.pathname === '/api/config') return json({ needsCode: Boolean(env.ACCESS_CODE) });
    return env.ASSETS.fetch(request);
  },
};

async function convert(request, env) {
  if (!env.WAVESPEED_API_KEY) throw err(503, 'De AI-koppeling staat nog niet aan (WAVESPEED_API_KEY ontbreekt op de server).');
  if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) throw err(401, 'Verkeerde toegangscode.');
  const form = await request.formData();
  const file = form.get('photo');
  const mode = PROMPTS[form.get('mode')] ? form.get('mode') : 'omtrek';
  if (!file || typeof file === 'string') throw err(400, 'Geen foto ontvangen.');
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw err(400, 'Alleen PNG, JPG of WebP.');
  if (file.size > MAX_BYTES) throw err(413, 'De foto is groter dan 10 MB.');

  const auth = { Authorization: `Bearer ${env.WAVESPEED_API_KEY}` };

  // 1. Foto uploaden naar WaveSpeed (blijft daar 7 dagen staan).
  const up = new FormData();
  up.append('file', file, file.name || 'foto.' + file.type.split('/')[1]);
  const upRes = await fetch(`${API}/media/upload/binary`, { method: 'POST', headers: auth, body: up });
  const imageUrl = (await upRes.json().catch(() => ({})))?.data?.download_url;
  if (!upRes.ok || !imageUrl) throw err(502, 'Uploaden naar de AI-dienst mislukte.');

  // 2. Model aanroepen; lukt het niet, dan het volgende model in de rij.
  let last = 'onbekende fout';
  for (const key of CHAIN[mode]) {
    try {
      const out = await run(MODELS[key], PROMPTS[mode], imageUrl, auth);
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

async function run(model, prompt, imageUrl, auth) {
  const res = await fetch(`${API}/${model.path}`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...model.body(prompt, imageUrl), enable_sync_mode: true }),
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
