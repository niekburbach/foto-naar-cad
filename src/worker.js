// Cloudflare Worker: serveert de site (map public/) en de route /api/convert.
// /api/convert stuurt de foto naar een AI-beeldmodel (WaveSpeed) dat er een
// schone lijntekening van maakt, en geeft die tekening als PNG terug.
// De API-sleutel staat alleen hier op de server (secret WAVESPEED_API_KEY).

const API = 'https://api.wavespeed.ai/api/v3';
const MODEL = 'bytedance/seedream-v5.5/edit';
const MAX_BYTES = 10 * 1024 * 1024;

const PROMPTS = {
  standaard:
    'Convert @image 1 into a clean architectural line drawing: crisp uniform black outlines on a pure white background, like a hand-inked CAD elevation. Keep the exact geometry, proportions and perspective of every object. Draw only the main edges and contours. No shading, no hatching, no textures, no grey tones, no colour, no text, no sky.',
  detail:
    'Convert @image 1 into a detailed architectural line drawing: crisp black lines on a pure white background, like a hand-inked CAD drawing. Keep the exact geometry, proportions and perspective. Include main edges plus fine detail and material texture drawn as lines (brick joints, wood grain, leaves, folds). No grey shading, no fills, no colour, no text.',
  uitsnede:
    'From @image 1, isolate only the main subject. Render it as one solid flat black silhouette on a pure white background, keeping its exact outline, proportions and pose. Remove the background and everything else completely. No inner lines, no shading, no ground shadow, no text.',
};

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
    if (url.pathname === '/api/config') {
      return json({ needsCode: Boolean(env.ACCESS_CODE) });
    }
    return env.ASSETS.fetch(request);
  },
};

async function convert(request, env) {
  if (!env.WAVESPEED_API_KEY) throw err(500, 'De server heeft nog geen WAVESPEED_API_KEY.');
  if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) {
    throw err(401, 'Verkeerde toegangscode.');
  }
  const form = await request.formData();
  const file = form.get('photo');
  const mode = PROMPTS[form.get('mode')] ? form.get('mode') : 'standaard';
  if (!file || typeof file === 'string') throw err(400, 'Geen foto ontvangen.');
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw err(400, 'Alleen PNG, JPG of WebP.');
  if (file.size > MAX_BYTES) throw err(413, 'De foto is groter dan 10 MB.');

  const auth = { Authorization: `Bearer ${env.WAVESPEED_API_KEY}` };

  // 1. Foto uploaden naar WaveSpeed (bestand blijft daar 7 dagen staan).
  const up = new FormData();
  up.append('file', file, file.name || 'foto.' + file.type.split('/')[1]);
  const upRes = await fetch(`${API}/media/upload/binary`, { method: 'POST', headers: auth, body: up });
  const upJson = await upRes.json().catch(() => ({}));
  const imageUrl = upJson?.data?.download_url;
  if (!upRes.ok || !imageUrl) throw err(502, 'Uploaden naar de AI-dienst mislukte.');

  // 2. Lijntekening laten maken (sync-modus wacht tot ~105 s op het resultaat).
  const body = {
    prompt: PROMPTS[mode].replace('@image 1', 'Image 1'),
    images: [imageUrl],
    resolution: '2k',
    output_format: 'png',
    enable_sync_mode: true,
  };
  const subRes = await fetch(`${API}/${MODEL}`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data = (await subRes.json().catch(() => ({})))?.data;
  if (!subRes.ok || !data?.id) throw err(502, 'De AI-dienst nam de opdracht niet aan.');

  // 3. Nog bezig? Dan nog even pollen (max ~90 s extra). Nooit opnieuw indienen.
  for (let i = 0; i < 45 && !isDone(data); i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const r = await fetch(`${API}/predictions/${data.id}/result`, { headers: auth });
    data = (await r.json().catch(() => ({})))?.data || data;
  }
  if (data.status !== 'completed' || !data.outputs?.length) {
    throw err(502, data.error ? 'De AI-dienst gaf een fout: ' + data.error : 'De AI-dienst was te traag. Probeer het opnieuw.');
  }

  // 4. Tekening ophalen en doorgeven aan de browser.
  const out = typeof data.outputs[0] === 'string' ? data.outputs[0] : data.outputs[0]?.url;
  const img = await fetch(out);
  if (!img.ok) throw err(502, 'Het resultaat kon niet worden opgehaald.');
  return new Response(img.body, {
    headers: { 'Content-Type': img.headers.get('Content-Type') || 'image/png', 'Cache-Control': 'no-store' },
  });
}

const isDone = (d) => ['completed', 'failed', 'cancelled', 'timeout', 'deleted'].includes(d?.status);
const err = (status, message) => Object.assign(new Error(message), { status });
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
