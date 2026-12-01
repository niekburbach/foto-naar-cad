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
const prompt = (...parts) => [NO_TONE, STYLE, ...parts, KEEP, NO_TONE].join(' ');
// Andere kijkhoek: het tweede beeld is een draaibaar blokje met de foto op de voorkant.
const PROMPTS = {
  lijnen: prompt('Convert this photo into a line drawing.', WHOLE, SIMPLE),
  detail: prompt('Convert this photo into a line drawing.', WHOLE, DETAIL),
  omtrek: prompt('Redraw the main subject of this photo as a clean entourage line drawing.', SUBJECT, SIMPLE),
  omtrekdetail: prompt('Redraw the main subject of this photo as a clean entourage line drawing.', SUBJECT, DETAIL),
};

// Seedream 5.5 (1.5k) volgt de opdracht het best; Muse is de reserve als Seedream faalt.
const MODELS = {
  // Stap 1 bij een andere kijkhoek: dit model draait de camera echt om het object (vaste standen).
  angle: { path: 'wavespeed-ai/qwen-image/edit-multiple-angles', body: (prompt, imgs, o) => ({ prompt, images: imgs, horizontal_angle: o.h, vertical_angle: o.v, distance: 1, output_format: 'png' }) },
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
  // Kijkhoek: afronden op de standen die het hoekmodel kent (45 graden rond, -30/0/30/60 hoogte).
  const num = (k) => Number(form.get(k)) || 0;
  const h = (((Math.round(num('yaw') / 45) * 45) % 360) + 360) % 360;
  const v = [-30, 0, 30, 60].reduce((x, y) => (Math.abs(y - num('pitch')) < Math.abs(x - num('pitch')) ? y : x));
  const turned = Boolean(h || v);

  const auth = { Authorization: `Bearer ${env.WAVESPEED_API_KEY}` };

  // 1. Foto uploaden naar WaveSpeed (blijft daar 7 dagen staan).
  const upload = async (f, name) => {
    const up = new FormData(); up.append('file', f, name);
    const r = await fetch(`${API}/media/upload/binary`, { method: 'POST', headers: auth, body: up });
    const u = (await r.json().catch(() => ({})))?.data?.download_url;
    if (!r.ok || !u) throw err(502, 'Uploaden naar de AI-dienst mislukte.');
    return u;
  };
  let images = [await upload(file, file.name || 'foto.' + file.type.split('/')[1])], rotated = '';
  // 1b. Andere kijkhoek: eerst de foto draaien met het hoekmodel. Mislukt dat, dan een duidelijke fout (niet stilletjes het vooraanzicht).
  if (turned) {
    try { rotated = await run(MODELS.angle, 'Keep the same object with the same proportions and details, on a plain light background.', images, auth, { h, v }); }
    catch (e) { throw err(502, 'Het draaien naar de gekozen kijkhoek mislukte (' + e.message + '). Probeer het opnieuw of kies recht van voren.'); }
    images = [rotated];
  }
  const text = PROMPTS[mode];

  // 2. Model aanroepen; lukt het niet, dan het volgende model in de rij.
  let last = 'onbekende fout';
  for (const key of CHAIN[mode]) {
    try {
      const out = await run(MODELS[key], text, images, auth, { ratio: turned ? '' : ratio, cutout: mode.startsWith('omtrek') }); // gedraaid: verhouding van de gedraaide foto volgen
      const img = await fetch(out);
      if (!img.ok) throw new Error('resultaat niet op te halen');
      return new Response(img.body, {
        headers: { 'Content-Type': img.headers.get('Content-Type') || 'image/png', 'Cache-Control': 'no-store', 'X-Model': key, 'X-View': turned ? h + ',' + v : '0,0', ...(rotated && { 'X-Rotated-Url': rotated }) },
      });
    } catch (e) {
      last = e.message;
    }
  }
  throw err(502, 'De AI-dienst gaf geen tekening terug (' + last + '). Probeer het opnieuw.');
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
