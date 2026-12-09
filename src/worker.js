// Cloudflare Worker: serveert de site (map public/) en de routes /api/convert, /api/gouache, /api/3d.
// /api/convert stuurt de foto naar een AI-beeldmodel (via WaveSpeed) dat er een
// schone lijntekening van maakt, en geeft die tekening als afbeelding terug.
// De API-sleutel staat alleen hier op de server (secret WAVESPEED_API_KEY).

import { me } from './auth.js';
import { pay, payCron } from './pay.js';
import { charge, refund } from './tokens.js';
import { packs } from './packs.js';

const API = 'https://api.wavespeed.ai/api/v3';
const MAX_BYTES = 20 * 1024 * 1024;

// De AI-tekening moet al zo goed als het eindresultaat zijn: schone lijnen, geen schaduw. Dan hoeft de browser alleen over te trekken.
const NO_TONE = 'No shading, no shadows, no hatching or cross-hatching to show darkness, no stippling, no grey tones, no pencil or charcoal texture, no gradients, no filled black areas.';
const STYLE = 'Clean vector-style line art: crisp solid black lines on pure white, like a technical architectural CAD drawing or a colouring-book line drawing. ' + NO_TONE + ' Every shape is clearly defined by clean, continuous, closed contour lines that connect cleanly at corners and junctions; no sketchy double strokes, no broken or overlapping strokes. Areas between lines stay flat pure white.';
const KEEP = 'Keep the exact shape, proportions, perspective and pose. No colour, no text, no watermark.';
const WHOLE = 'Draw the ENTIRE photo edge to edge: every object, the background and everything else that is visible. Do not remove, crop or simplify the background and do not isolate a subject. Every line is the same single very thin, uniform hairline weight.';
const SUBJECT = 'Draw only the main subject; remove the background and everything around the subject completely, including any ground shadow. The outer silhouette of the subject is one continuous clean line, about twice as thick as the interior lines but still thin and uniform. Every line inside the silhouette is the same single very thin, uniform hairline weight. Fill every surface of the subject with solid, opaque pure white. Openings where the background is visible through the subject (for example between an arm and the body, between the legs and a vehicle, between spokes or chair legs) are NOT part of the subject: leave them transparent, exactly like the area outside the subject, and draw their edges as part of the outer silhouette.';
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
// Stijlvoorbeeld voor elke vectortekening (Seedream): @image 1 = foto, @image 2 = dit vel. Alleen de stijl overnemen, nooit de figuren.
const VECTOR_REF = '/stijl/vector-ref.png';
const REF_START = 'Two images are given. @image 1 is the photo to redraw; wherever this prompt says "this image" or "the image" it means @image 1. The output is an exact tracing of @image 1: the same canvas, the same framing and crop, and the subject at exactly the same position, size, scale and outline as in @image 1, so the drawing lies precisely on top of the photo when overlaid; do not move, zoom, recentre, resize or re-pose anything. @image 2 only defines the drawing style, never the layout. @image 2 is the STYLE REFERENCE sheet and is the most important guide for how the drawing must look: copy its drawing style exactly and seriously: the same line art technique, the same black outer silhouette line, the same thin interior detail lines, the same high level of detail (clothing folds, seams, buttons, hair strands and curls, fingers, faces), the same eyes drawn as outlines only, and the same solid white fill. Draw only the subject and content of @image 1, in the style of @image 2; never copy, add or include any figure, person, animal or object from @image 2. ';
const REF_END = 'Final check: the result must look like it belongs on the style reference sheet @image 2 (same line style, line weights, detail and white fill), while showing only the subject of @image 1 in its exact pose and shape, at exactly the same position and size as in @image 1 so it overlays the photo perfectly.';

// Seedream 5.5 (1.5k) volgt de opdracht het best; Muse is de reserve als Seedream faalt.
const MODELS = {
  // "3D maken": van de foto een echt 3D-model (GLB), dat je in de browser vrij draait.
  trellis: { path: 'wavespeed-ai/trellis-2/image-to-3d', body: (prompt, imgs, o = {}) => ({ image: imgs[0], resolution: '1024', texture_size: 2048, remove_background: !o.cut }) },
  muse: { path: 'meta/muse-image/edit', body: (prompt, imgs) => ({ prompt, images: imgs, output_format: 'png' }) },
  // Cutout: doorzichtige achtergrond, dan weet de browser precies wat onderwerp is (ook gaten).
  seedream: { path: 'bytedance/seedream-v5.5/edit', body: (prompt, imgs, o) => ({ prompt, images: imgs, resolution: '1.5k', output_format: 'png', ...(o.ratio && { aspect_ratio: o.ratio }), background: o.cutout ? 'transparent' : 'opaque' }) },
};
const RATIOS = ['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16'];
// Cutout: Seedream twee keer proberen voordat Muse invalt (Muse kan geen doorzichtige achtergrond maken).
const CHAIN = { lijnen: ['seedream', 'muse'], detail: ['seedream', 'muse'], omtrek: ['seedream', 'seedream', 'muse'], omtrekdetail: ['seedream', 'seedream', 'muse'] };

// Nog niet openbaar (keuze Niek): elke reactie krijgt noindex en robots.txt verbiedt alles. Bij livegang beide weghalen
// (deze header hier en public/robots.txt). www stuurt door naar het kale domein.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === 'www.tracepaperstudio.com') return Response.redirect('https://tracepaperstudio.com' + url.pathname + url.search, 301);
    const busy = url.pathname.startsWith('/api/') && (await limited(request, env, url));
    const r = busy || (await route(request, env, url)), res = new Response(r.body, r); // kopie: headers van assets zijn niet aan te passen
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return res;
  },
  scheduled: (e, env, ctx) => ctx.waitUntil(payCron(env)), // [triggers] in wrangler.toml
};
// Tegen bots die de site overspoelen: per IP een maximum per minuut (wrangler.toml [[ratelimits]]).
// AI-routes kosten geld en zijn het strengst; schrijven (POST/PUT/DELETE) iets ruimer; de rest heel ruim.
const AI = ['/api/convert', '/api/gouache', '/api/3d'];
async function limited(request, env, url) {
  const ip = request.headers.get('CF-Connecting-IP') || 'x', p = url.pathname;
  const lim = AI.includes(p) ? env.RL_AI : request.method !== 'GET' && !p.startsWith('/api/pay/webhook') ? env.RL_WRITE : env.RL_ALL;
  if (!lim || (await lim.limit({ key: ip })).success) return null; // geen binding (lokaal): niet beperken
  return new Response(JSON.stringify({ error: 'Too many requests. Wait a minute and try again.' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '60' } });
}
// Foutantwoord; code 'login' of 'tokens' laat de site de juiste pop-up tonen.
const fail = (e) => json({ error: e.message || 'Er ging iets mis.', ...(e.code && { code: e.code, need: e.need, have: e.have }) }, e.status || 500);
async function route(request, env, url) {
  {
    if (url.pathname === '/api/me') return me(request, env);
    if (url.pathname.startsWith('/api/pay/')) {
      try {
        return await pay(request, env, url);
      } catch (e) {
        return fail(e);
      }
    }
    if (url.pathname.startsWith('/api/packs/')) {
      try {
        return await packs(request, env, url);
      } catch (e) {
        return fail(e);
      }
    }
    if (url.pathname === '/api/convert') {
      if (request.method !== 'POST') return json({ error: 'Gebruik POST.' }, 405);
      try {
        return await convert(request, env);
      } catch (e) {
        return fail(e);
      }
    }
    if (url.pathname.startsWith('/api/shared')) {
      try {
        return await shared(env, url);
      } catch (e) {
        return fail(e);
      }
    }
    if (url.pathname.startsWith('/api/lib')) {
      try {
        return await lib(request, env, url);
      } catch (e) {
        return fail(e);
      }
    }
    if (url.pathname === '/api/3d/status') {
      try {
        return await status3d(request, env, url.searchParams.get('id') || '');
      } catch (e) {
        return fail(e);
      }
    }
    if (url.pathname === '/api/3d') {
      if (request.method !== 'POST') return json({ error: 'Gebruik POST.' }, 405);
      try {
        return await make3d(request, env);
      } catch (e) {
        return fail(e);
      }
    }
    if (url.pathname === '/api/gouache') {
      if (request.method !== 'POST') return json({ error: 'Gebruik POST.' }, 405);
      try {
        return await gouache(request, env);
      } catch (e) {
        return fail(e);
      }
    }
    if (url.pathname === '/api/config') return json({ needsCode: Boolean(env.ACCESS_CODE) });
    return env.ASSETS.fetch(request);
  }
}

async function convert(request, env) {
  if (!env.WAVESPEED_API_KEY) throw err(503, 'The AI connection is not switched on yet (WAVESPEED_API_KEY is missing on the server).');
  if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) throw err(401, 'Wrong access code.');
  const form = await request.formData().catch(() => { throw err(400, 'No photo received.'); });
  const file = form.get('photo');
  const mode = PROMPTS[form.get('mode')] ? form.get('mode') : 'omtrek';
  const ratio = RATIOS.includes(form.get('ratio')) ? form.get('ratio') : '';
  if (!file || typeof file === 'string') throw err(400, 'No photo received.');
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw err(400, 'Only PNG, JPG or WebP.');
  if (file.size > MAX_BYTES) throw err(413, 'The photo is larger than 20 MB.');
  const from3d = form.get('route') === '3d'; // afbeelding van het gedraaide 3D-model
  // Tokens: tekening 1, weergave van het 3D-model 1 (de eerste na een nieuw 3D-model is gratis).
  const paid = await charge(request, env, from3d ? 'view' : 'drawing', { freeView: from3d });
  try {
    return await convertPaid(request, form, file, mode, ratio, from3d, env);
  } catch (e) { await refund(env, paid); throw e; }
}
async function convertPaid(request, form, file, mode, ratio, from3d, env) {
  const auth = { Authorization: `Bearer ${env.WAVESPEED_API_KEY}` };

  // 1. Afbeelding uploaden naar WaveSpeed (blijft daar 7 dagen staan).
  const images = [await upload(file, auth)];
  // Vast stijlvoorbeeld (Niek, 9 dec): 3x3 vel met overgetrokken figuren, gaat als @image 2 mee naar Seedream.
  // Ontbreekt het, dan gewoon zonder voorbeeld verder.
  const ref = await refUrl(VECTOR_REF, request, env, auth).catch(() => '');
  // Eén AI-opdracht per tekening: de foto gaat direct naar de tekenaar (geen aparte uitsnijstap vooraf).
  // Alleen een 3D-weergave heeft al een doorzichtige achtergrond.
  const cut = from3d;
  const iso = from3d && form.get('iso') === '1'; // 3D-stand in isometrie
  const fov = from3d && !iso ? +form.get('fov') || 30 : 30; // lens van de perspectief-slider (graden)
  const lens = iso ? 'Draw it as a parallel (isometric/axonometric) projection: parallel lines stay parallel, no perspective convergence. '
    : fov >= 60 ? 'Keep the strong wide-angle perspective of the image exactly: strongly converging lines and wide-angle distortion as shown. '
    : fov <= 12 ? 'Keep the flat telephoto perspective of the image: lines are almost parallel, very little convergence. ' : '';
  const bg3d = cut ? 'The input image has a transparent background: every transparent area, including the gaps between arms, legs and body, is background and not part of the subject. ' : '';
  const text = bg3d + lens + (from3d ? PROMPTS3D : PROMPTS)[mode];
  const textRef = REF_START + text + ' ' + REF_END;

  // 2. Model aanroepen; lukt het niet, dan het volgende model in de rij.
  let last = 'onbekende fout', tried = [];
  for (const key of CHAIN[mode]) {
    try {
      const withRef = ref && key === 'seedream'; // Muse (reserve) krijgt alleen de foto
      const out = await run(MODELS[key], withRef ? textRef : text, withRef ? [...images, ref] : images, auth, { ratio, cutout: mode.startsWith('omtrek') });
      const img = await fetch(out);
      if (!img.ok) throw new Error('result could not be fetched');
      return new Response(img.body, {
        headers: { 'Content-Type': img.headers.get('Content-Type') || 'image/png', 'Cache-Control': 'no-store', 'X-Model': key, 'X-Errors': encodeURIComponent(tried.join(' | ').slice(0, 300)) },
      });
    } catch (e) {
      last = e.message; tried.push(key + ': ' + last);
    }
  }
  throw err(502, 'The AI service returned no drawing (' + last + '). Please try again.');
}

// Illustratie met AI in één Seedream-opdracht (±3 cent): foto + vast stijlvoorbeeld, alleen het hoofdonderwerp schilderen,
// met echte doorzichtige achtergrond (background 'transparent'). Geen aparte uitknipstap meer (keuze Niek, 7 dec).
// Per stijl een vast stijlvoorbeeld (public/stijl/) en een vaste prompt; alleen het stijlstuk verschilt.
const SUBJECT_ONLY = 'Use only the main subject of @image 1 (the person, animal or object in focus, with everything they wear or hold) and leave out everything else: the whole background, ground, floor, water, other objects, signs and balloons. ';
const STYLES = {
  gouache: { ref: '/stijl/gouache-ref.png', prompt: SUBJECT_ONLY + 'Repaint @image 1 in exactly the painting style of @image 2. Keep the exact same subject from @image 1: same view, same pose, same silhouette, same proportions, every part and detail in the same position, size and shape, nothing added or removed. Style from @image 2: flat opaque matte gouache colour blocks with dry paper grain, no outlines, almost no shading, form given only by very thin delicate lines in a slightly darker or lighter tint of the same colour. People: eyes as tiny dots, no eyebrows, nose and ears slightly pink. Muted earthy palette, charcoal instead of black. Do not copy any people, objects, watermark or text from @image 2. Transparent background: only the subject, no ground, no shadow, no reflection.' },
  retro: { ref: '/stijl/retro-ref.png', prompt: SUBJECT_ONLY + 'Repaint @image 1 as an unmistakably retro 1950s illustration in exactly the style of @image 2. Keep the exact same subject from @image 1: same view, same pose, same silhouette, same proportions, every part in the same position, size and shape, nothing added or removed. Give it a true 1950s look: people get neatly styled 1950s hair and their clothes become matching 1950s versions of the same garments in the same colours (for example a coat becomes a 1950s wool overcoat, trousers become pleated wool trousers, shoes become polished leather shoes); vehicles, furniture and objects get 1950s finishes and details. Style from @image 2: a painted vintage magazine advertisement illustration / hand-coloured 1950s print, warm sepia-tinted light, faded warm colours (rust brown, ochre, olive and bottle green, cream, burgundy, dusty blue), visible soft gouache-like brushwork, soft film grain and printed paper texture, slightly yellowed, flat soft lighting, no modern look. Do not copy any people, objects, watermark or text from @image 2. Transparent background: only the subject, no ground, no shadow, no reflection.' },
  editorial: { ref: '/stijl/editorial-ref.png', prompt: SUBJECT_ONLY + 'Repaint @image 1 in exactly the style of @image 2. Keep the exact same subject from @image 1: same view, same pose, same silhouette, same proportions, every part and detail in the same position, size and shape, nothing added or removed. Style from @image 2: a realistic contemporary editorial photo cut-out with a soft hand-retouched, slightly painterly look, a fine grainy paper / stipple texture over everything, soft even overcast daylight, low contrast, gently washed-out and desaturated earthy colours (olive, sage, khaki, moss green, rust, terracotta, brown, cream, off-white), soft matte surfaces, realistic proportions. Keep the original colours of every part of the subject (only slightly softened to fit the style). Do not copy any people, objects, watermark or text from @image 2. Transparent background: only the subject, no ground, no shadow, no reflection.' },
  aquarel: { ref: '/stijl/aquarel-ref.png', prompt: SUBJECT_ONLY + 'Repaint @image 1 in exactly the style of @image 2. Keep the exact same subject from @image 1: same view, same pose, same silhouette, same proportions, every part and detail in the same position, size and shape, nothing added or removed. Style from @image 2: loose realistic watercolour painting, wet-in-wet washes with soft bleeding edges, visible brush strokes and pigment granulation, white paper showing through in the highlights, soft natural daylight, fresh light palette, edges fading softly. Keep the original colours of every part of the subject (only slightly softened to fit the style). Do not copy any people, objects, watermark or text from @image 2. Transparent background: only the subject, no ground, no shadow, no reflection.' },
};
async function gouache(request, env) {
  if (!env.WAVESPEED_API_KEY) throw err(503, 'The AI connection is not switched on yet (WAVESPEED_API_KEY is missing on the server).');
  if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) throw err(401, 'Wrong access code.');
  const form = await request.formData().catch(() => { throw err(400, 'No photo received.'); });
  const file = form.get('photo');
  if (!file || typeof file === 'string') throw err(400, 'No photo received.');
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw err(400, 'Only PNG, JPG or WebP.');
  if (file.size > MAX_BYTES) throw err(413, 'The photo is larger than 20 MB.');
  const paid = await charge(request, env, 'illustration'); // 1 token
  try {
    return await gouachePaid(request, env, form, file);
  } catch (e) { await refund(env, paid); throw e; }
}
async function gouachePaid(request, env, form, file) {
  const auth = { Authorization: `Bearer ${env.WAVESPEED_API_KEY}` };
  const photo = await upload(file, auth);
  const style = STYLES[form.get('style')] || STYLES.gouache;
  const images = [photo, await refUrl(style.ref, request, env, auth)];
  let out;
  try { out = await run(MODELS.seedream, style.prompt, images, auth, { cutout: true }); } catch (e) { throw err(502, 'Painting failed (' + (e.message || 'unknown') + '). Please try again.'); }
  const img = await fetch(out);
  if (!img.ok) throw err(502, 'The result could not be fetched. Please try again.');
  return new Response(img.body, { headers: { 'Content-Type': img.headers.get('Content-Type') || 'image/png', 'Cache-Control': 'no-store' } });
}

// Het stijlvoorbeeld moet een directe, openbare afbeeldings-URL zijn. tracepaperstudio.com zit achter Cloudflare Access,
// dus WaveSpeed kreeg een inlogpagina i.p.v. de PNG ("link is a web page"). Daarom het bestand zelf uploaden naar WaveSpeed
// en die link 6 dagen bewaren in KV (WaveSpeed bewaart uploads 7 dagen).
async function refUrl(path, request, env, auth) {
  const key = 'ref:' + path, cached = await env.LIB.get(key);
  if (cached) return cached;
  const a = await env.ASSETS.fetch(new Request(new URL(path, request.url)));
  if (!a.ok) throw err(500, 'Style example missing.');
  const u = await upload(new File([await a.arrayBuffer()], path.split('/').pop(), { type: 'image/png' }), auth);
  await env.LIB.put(key, u, { expirationTtl: 6 * 86400 });
  return u;
}

async function upload(f, auth) {
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[f.type] || 'png'; // extensie altijd gelijk aan de inhoud
  const up = new FormData(); up.append('file', f, 'foto.' + ext);
  const r = await fetch(`${API}/media/upload/binary`, { method: 'POST', headers: auth, body: up });
  const u = (await r.json().catch(() => ({})))?.data?.download_url;
  if (!r.ok || !u) throw err(502, 'Uploading to the AI service failed.');
  return u;
}

// Voor 3D: Seedream knipt het hoofdonderwerp uit met een echte doorzichtige achtergrond (geen aparte background-remover meer,
// keuze Niek 7 dec). Twee pogingen; lukt het niet, dan de gewone foto en knipt TRELLIS zelf.
async function isolate(url, auth) {
  for (let i = 0; i < 2; i++) { try { const u = await run(MODELS.seedream, ISOLATE, [url], auth, { cutout: true }); if (u) return u; } catch { /* nog een keer */ } }
  return null;
}
const ISOLATE = 'Keep only the main subject (the person, animal or object in focus, with everything they wear or hold) exactly as in the photo: same pose, proportions, colours, lighting and position in the frame. Remove everything else, including balloons, signs, other objects, the ground, floor, water and the whole background. Transparent background: only the subject, no ground, no shadow, no reflection. Keep it photographic: do not redraw, restyle or add anything.';
// "3D maken": originele foto -> TRELLIS.2 (ongeveer 20 cent, ±1 minuut). Geeft meteen een opdracht-id terug.
async function make3d(request, env) {
  if (!env.WAVESPEED_API_KEY) throw err(503, 'The AI connection is not switched on yet (WAVESPEED_API_KEY is missing on the server).');
  if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) throw err(401, 'Wrong access code.');
  const form = await request.formData().catch(() => { throw err(400, 'No photo received.'); });
  const file = form.get('photo');
  if (!file || typeof file === 'string') throw err(400, 'No photo received.');
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw err(400, 'Only PNG, JPG or WebP.');
  if (file.size > MAX_BYTES) throw err(413, 'The photo is larger than 20 MB.');
  const paid = await charge(request, env, '3d'); // 5 tokens, met één gratis weergave
  let id;
  try {
    id = await start3d(file, env);
  } catch (e) { await refund(env, paid); throw e; }
  // Mislukt TRELLIS later, dan zet status3d de tokens terug; daarvoor de ref een dag bewaren.
  if (env.LIB && paid.ref) await env.LIB.put('job3d:' + id, paid.ref, { expirationTtl: 86400 }).catch(() => {});
  return json({ id });
}
async function start3d(file, env) {
  const auth = { Authorization: `Bearer ${env.WAVESPEED_API_KEY}` };
  let url = await upload(file, auth), cut = false;
  const iso = await isolate(url, auth);
  if (iso) { url = iso; cut = true; }
  // Niet wachten: de browser vraagt elke paar seconden de status op (zo loopt de verbinding nooit te lang).
  const res = await fetch(`${API}/${MODELS.trellis.path}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(MODELS.trellis.body('', [url], { cut })) });
  const id = (await res.json().catch(() => ({})))?.data?.id;
  if (!res.ok || !id) throw err(502, 'Making the 3D model could not start (' + res.status + '). Please try again.');
  return id;
}
async function status3d(request, env, id) {
  if (!env.WAVESPEED_API_KEY) throw err(503, 'The AI connection is not switched on yet.');
  if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) throw err(401, 'Wrong access code.');
  if (!/^[0-9a-f]{16,64}$/i.test(id)) throw err(400, 'Unknown task.');
  const r = await fetch(`${API}/predictions/${id}/result`, { headers: { Authorization: `Bearer ${env.WAVESPEED_API_KEY}` } });
  const d = (await r.json().catch(() => ({})))?.data;
  if (!r.ok || !d) throw err(502, 'The status of the 3D model could not be checked.');
  const o = d.outputs?.[0], glb = typeof o === 'string' ? o : o?.url;
  if (d.status === 'completed' && glb) return json({ status: 'completed', glb });
  if (['failed', 'cancelled', 'timeout', 'deleted'].includes(d.status)) {
    const ref = env.LIB && (await env.LIB.get('job3d:' + id));
    if (ref) { await refund(env, { ref }); await env.LIB.delete('job3d:' + id); }
    return json({ status: 'failed', error: d.error || d.status, refunded: !!ref });
  }
  return json({ status: d.status || 'processing' });
}

async function run(model, prompt, images, auth, opts) {
  const res = await fetch(`${API}/${model.path}`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...model.body(prompt, images, opts), enable_sync_mode: true }),
  });
  const j = await res.json().catch(() => ({})); let data = j?.data;
  if (!res.ok || !data?.id) throw new Error('task refused (' + res.status + (j?.message ? ': ' + String(j.message).slice(0, 160) : '') + ')');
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

// Gedeeld mapje bekijken (alleen-lezen, zonder bibliotheekcode): lijst en afbeeldingen (tekening en miniatuur, geen foto).
async function shared(env, url) {
  if (!env.LIB) throw err(503, 'The library is not switched on yet.');
  const t = url.searchParams.get('t') || '';
  if (!/^[a-z0-9]{24}$/.test(t)) throw err(404, 'This link does not work (any more).');
  const s = JSON.parse((await env.LIB.get('share:' + t)) || 'null');
  if (!s || !LIB_CODE.test(s.code)) throw err(404, 'This link does not work (any more).');
  const libs = { d: s.code, g: ('g' + s.code).slice(0, 48) };
  const list = async (k) => { const out = []; let cursor; do { const r = await env.LIB.list({ prefix: 'lib:' + libs[k] + ':m:', cursor }); for (const x of r.keys) if (x.metadata) out.push({ ...x.metadata, ref: k + ':' + x.metadata.sid }); cursor = r.list_complete ? null : r.cursor; } while (cursor); return out; };
  let name = 'All', refs = null;
  if (s.folder !== 'recent') {
    const f = (JSON.parse((await env.LIB.get('lib:' + s.code + ':folders')) || '{"folders":[]}').folders || []).find((x) => x.id === s.folder);
    if (!f) throw err(404, 'This folder no longer exists.');
    name = f.name; refs = new Set(f.items);
  }
  const items = (await Promise.all([list('d'), list('g')])).flat().filter((m) => !refs || refs.has(m.ref));
  if (url.pathname === '/api/shared') return json({ name, items: items.map(({ ref, mode, from3d, date }) => ({ ref, mode, from3d: !!from3d, date })) });
  if (url.pathname === '/api/shared/blob') {
    const ref = url.searchParams.get('ref') || '', kind = url.searchParams.get('kind');
    if (!['a', 't'].includes(kind) || !items.some((m) => m.ref === ref)) throw err(404, 'Not found.');
    const [k, id] = ref.split(':');
    const { value, metadata } = await env.LIB.getWithMetadata('lib:' + libs[k] + ':' + kind + ':' + id, 'stream');
    if (!value) throw err(404, 'Not found.');
    return new Response(value, { headers: { 'Content-Type': metadata?.type || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600' } });
  }
  throw err(404, 'Unknown address.');
}

const err = (status, message) => Object.assign(new Error(message), { status });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

// ===== Bibliotheek: tekeningen blijvend bewaren in Workers KV =====
// Alles staat onder een bibliotheekcode (lang, willekeurig, gemaakt in de browser). Wie de code niet weet, ziet niets;
// er is geen openbare lijst. Is ACCESS_CODE gezet, dan is die ook nodig.
// Sleutels: lib:<code>:m:<id> (gegevens in de metadata), :a: AI-tekening, :p: foto, :t: voorbeeldje.
const LIB_CODE = /^[a-z0-9]{24,48}$/, LIB_ID = /^[a-z0-9-]{6,48}$/, LIB_KINDS = { a: 8, p: 8, t: 0.5 }, LIB_MAX = 400;
async function lib(request, env, url) {
  if (!env.LIB) throw err(503, 'The library is not switched on yet.');
  if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) throw err(401, 'Wrong access code.');
  const code = url.searchParams.get('code') || '', p = 'lib:' + code + ':';
  if (!LIB_CODE.test(code)) throw err(400, 'Invalid library code.');
  const id = url.searchParams.get('id') || '';
  if (url.pathname === '/api/lib' && request.method === 'GET') {
    const items = []; let cursor;
    do { const r = await env.LIB.list({ prefix: p + 'm:', cursor }); for (const k of r.keys) if (k.metadata) items.push(k.metadata); cursor = r.list_complete ? null : r.cursor; } while (cursor);
    return json({ items });
  }
  // Mapjes (Gallery en Make): één lijst per bibliotheekcode. Items: 'd:<id>' tekening, 'g:<id>' illustratie.
  if (url.pathname === '/api/lib/folders') {
    if (request.method === 'GET') return json(JSON.parse((await env.LIB.get(p + 'folders')) || '{"folders":[]}'));
    if (request.method === 'PUT') {
      const body = await request.text(); if (body.length > 200000) throw err(413, 'Too many folders.');
      let d; try { d = JSON.parse(body); } catch { throw err(400, 'Invalid data.'); }
      const ok = Array.isArray(d?.folders) && d.folders.length <= 200 && d.folders.every((f) => f && /^[a-z0-9]{4,24}$/.test(f.id) && typeof f.name === 'string' && f.name.trim().length >= 1 && f.name.length <= 60 && (f.pin === undefined || typeof f.pin === 'boolean')
        && Array.isArray(f.items) && f.items.length <= 2000 && f.items.every((s) => typeof s === 'string' && /^[dg]:[a-z0-9-]{6,48}$/.test(s)));
      if (!ok) throw err(400, 'Invalid data.');
      await env.LIB.put(p + 'folders', JSON.stringify({ folders: d.folders.map(({ id, name, items, pin }) => ({ id, name: name.trim(), items: [...new Set(items)], ...(pin && { pin: true }) })) }));
      return json({ ok: true });
    }
  }
  // Delen: alleen-lezen link naar één mapje (of Recent). share:<token> = { code, folder }; lijst per bibliotheek in :shares.
  if (url.pathname === '/api/lib/shares' && request.method === 'GET') return json(JSON.parse((await env.LIB.get(p + 'shares')) || '{}'));
  if (url.pathname === '/api/lib/share') {
    const folder = url.searchParams.get('folder') || '', shares = JSON.parse((await env.LIB.get(p + 'shares')) || '{}');
    if (folder !== 'recent' && !/^[a-z0-9]{4,24}$/.test(folder)) throw err(400, 'Unknown folder.');
    if (request.method === 'POST') {
      if (!shares[folder]) {
        const token = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
        await env.LIB.put('share:' + token, JSON.stringify({ code, folder })); shares[folder] = token;
        await env.LIB.put(p + 'shares', JSON.stringify(shares));
      }
      return json({ token: shares[folder] });
    }
    if (request.method === 'DELETE') {
      if (shares[folder]) { await env.LIB.delete('share:' + shares[folder]); delete shares[folder]; await env.LIB.put(p + 'shares', JSON.stringify(shares)); }
      return json({ ok: true });
    }
  }
  if (!LIB_ID.test(id)) throw err(400, 'Invalid drawing.');
  if (url.pathname === '/api/lib/blob' && request.method === 'GET') {
    const kind = url.searchParams.get('kind');
    if (!LIB_KINDS[kind]) throw err(400, 'Unknown part.');
    const { value, metadata } = await env.LIB.getWithMetadata(p + kind + ':' + id, 'stream');
    if (!value) throw err(404, 'Not found.');
    return new Response(value, { headers: { 'Content-Type': metadata?.type || 'application/octet-stream', 'Cache-Control': 'private, max-age=86400' } });
  }
  if (url.pathname === '/api/lib/item' && request.method === 'DELETE') {
    await Promise.all(['m', ...Object.keys(LIB_KINDS)].map((k) => env.LIB.delete(p + k + ':' + id)));
    return json({ ok: true });
  }
  if (url.pathname === '/api/lib/item' && request.method === 'PUT') {
    const form = await request.formData().catch(() => { throw err(400, 'No data received.'); });
    let meta; try { meta = JSON.parse(form.get('meta') || ''); } catch { throw err(400, 'Invalid data.'); }
    meta = { sid: id, date: +meta.date || Date.now(), name: String(meta.name || 'foto').slice(0, 80), mode: String(meta.mode || 'omtrek').slice(0, 16), rect: Array.isArray(meta.rect) ? meta.rect.slice(0, 4).map(Number) : [0, 0, 1, 1], from3d: !!meta.from3d, iso: !!meta.iso, glbKey: String(meta.glbKey || '').slice(0, 160), glbUrl: /^https:\/\/d2h7xmz5gqybh9\.cloudfront\.net\/[\w./-]+\.glb$/.test(meta.glbUrl || '') ? meta.glbUrl : '' };
    if (JSON.stringify(meta).length > 1000) throw err(400, 'Data too large.');
    const n = (await env.LIB.list({ prefix: p + 'm:', limit: LIB_MAX })).keys.length;
    if (n >= LIB_MAX) throw err(409, 'Your library is full (' + LIB_MAX + ' drawings). Delete a few first.');
    for (const [k, mb] of Object.entries(LIB_KINDS)) {
      const f = form.get(k);
      if (!f || typeof f === 'string') throw err(400, 'Part missing.');
      if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > mb * 1024 * 1024) throw err(413, 'Part too large or not an image.');
      await env.LIB.put(p + k + ':' + id, await f.arrayBuffer(), { metadata: { type: f.type } });
    }
    await env.LIB.put(p + 'm:' + id, '1', { metadata: meta });
    return json({ ok: true });
  }
  throw err(404, 'Unknown address.');
}
