// Packs verkopen (december 2026). Makers uploaden hun bestanden zelf naar Supabase (bucket pack-files, privé; voorbeelden in
// pack-previews, openbaar) en sturen het pack in; Niek keurt het goed (rpc review_pack). Kopers betalen via Stripe Checkout op het
// platformaccount; daarna gaat het deel van de maker met een aparte Stripe Connect-overboeking (transfer) naar diens eigen
// Stripe-account (Express). Heeft de maker nog geen uitbetaalaccount, dan blijft de overboeking 'pending' en gaat ze alsnog
// zodra het account klaar is (bij terugkomst van de Stripe-onboarding en elke nacht via de cron).
// Het deel van de maker = (bedrag - btw) x (100 - FEE_PCT)%. De maker betaalt de Stripe-betaalkosten (makerPayFees) en de uitbetaalkosten (payoutFee).
import { getUser } from './auth.js';
import { stripe, session } from './pay.js';

export const FEE_PCT = 20; // commissie van Tracepaper Studio in procenten (Niek 8 dec: 20%). Gratis packs (prijs 0) gaan via rpc buy_pack.
export const sellerShare = (amount, tax) => Math.floor(((amount - tax) * (100 - FEE_PCT)) / 100);
// Landen waar Stripe Connect-overboekingen vanaf een Nederlands platform kunnen (EER, VK, Zwitserland).
export const COUNTRIES = ['AT', 'BE', 'BG', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GB', 'GR', 'HR', 'HU', 'IE', 'IT', 'LI', 'LT', 'LU', 'LV', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'];

const err = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Supabase met de service key (omzeilt RLS; alleen hier op de server).
async function db(env, path, init = {}) {
  const r = await fetch(env.SUPABASE_URL + path, {
    ...init,
    headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: 'Bearer ' + env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (!r.ok) throw err(502, 'Database error (' + r.status + ').');
  return r.status === 204 ? null : r.json();
}
const one = async (env, path) => (await db(env, path))[0] || null;
const getPack = (env, id) => one(env, `/rest/v1/packs?id=eq.${id}&select=*`);
const getSeller = (env, uid) => one(env, `/rest/v1/sellers?user_id=eq.${uid}&select=*`);
const isAdmin = async (env, uid) => !!(await one(env, `/rest/v1/admins?user_id=eq.${uid}&select=user_id`));
const bought = async (env, pack, uid) => !!(await one(env, `/rest/v1/pack_purchases?pack_id=eq.${pack}&buyer=eq.${uid}&select=id`));

async function needUser(request, env) {
  const u = await getUser(request, env);
  if (!u?.id) throw err(401, 'Please log in first.', { code: 'login' });
  return u;
}

// ===== Kopen =====
async function checkout(request, env, url) {
  const u = await needUser(request, env);
  const b = await request.json().catch(() => ({}));
  if (!UUID.test(b.pack || '')) throw err(400, 'Unknown pack.');
  const p = await getPack(env, b.pack);
  if (!p || p.status !== 'live') throw err(404, 'This pack is not for sale.');
  if (p.seller === u.id) throw err(400, 'This is your own pack. You can download it from Sell your pack.');
  if (await bought(env, p.id, u.id)) throw err(409, 'You already own this pack.', { code: 'owned' });
  if (!(p.price_cents >= 200)) throw err(400, 'This pack is free. Click Get for free.');
  const s = await session(env, {
    mode: 'payment', client_reference_id: u.id,
    success_url: url.origin + '/packs?bought={CHECKOUT_SESSION_ID}', cancel_url: url.origin + '/packs?pack=' + p.id,
    'metadata[kind]': 'pack', 'metadata[pack_id]': p.id, 'metadata[user_id]': u.id,
    'payment_intent_data[transfer_group]': 'pack:' + p.id, 'payment_intent_data[metadata][pack_id]': p.id,
    'line_items[0][quantity]': 1, 'line_items[0][price_data][currency]': 'eur', 'line_items[0][price_data][unit_amount]': p.price_cents,
    'line_items[0][price_data][tax_behavior]': 'inclusive', 'line_items[0][price_data][product_data][tax_code]': 'txcd_10000000',
    'line_items[0][price_data][product_data][name]': `${p.name} (drawing pack by ${p.seller_name || 'a maker'})`,
  }, u);
  return json({ url: s.url });
}

// Na betaling (webhook of terugkeer): koop vastleggen en de maker uitbetalen. Mag vaker gebeuren (één keer per sessie).
export async function fulfillPack(env, s) {
  if (s.mode !== 'payment' || s.payment_status !== 'paid') return null;
  const pack = s.metadata.pack_id, buyer = s.metadata.user_id;
  if (!UUID.test(pack || '') || !UUID.test(buyer || '')) return null;
  const pi = s.payment_intent && (await stripe(env, 'payment_intents/' + (s.payment_intent.id || s.payment_intent)));
  const amount = s.amount_total, tax = s.total_details?.amount_tax || 0;
  const rec = await db(env, '/rest/v1/rpc/record_pack_purchase', { method: 'POST', body: JSON.stringify({
    p_pack: pack, p_buyer: buyer, p_session: s.id, p_charge: pi?.latest_charge?.id || pi?.latest_charge || null,
    p_amount: amount, p_tax: tax, p_seller_cents: sellerShare(amount, tax), p_fee: FEE_PCT,
  }) });
  // Uitbetalen doet de maker zelf (/api/packs/payout), niet meer per verkoop.
  return rec;
}

// Kijkt bij Stripe of het account geld mag ontvangen, en onthoudt dat.
async function ready(env, sel) {
  const a = await stripe2(env, `accounts/${sel.stripe_account}?include=configuration.recipient`);
  const c = a.configuration?.recipient?.capabilities?.stripe_balance || {};
  const ok = c.stripe_transfers?.status === 'active' && (!c.payouts || c.payouts.status === 'active');
  if (ok !== sel.payouts_ready) await db(env, `/rest/v1/sellers?user_id=eq.${sel.user_id}`, { method: 'PATCH', body: JSON.stringify({ payouts_ready: ok, updated_at: new Date().toISOString() }) });
  return ok;
}

// Stripe Accounts v2 (JSON). v1 POST /v1/accounts is niet meer toegestaan voor nieuwe Connect-integraties.
async function stripe2(env, path, body, extra = {}) {
  const r = await fetch('https://api.stripe.com/v2/core/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Stripe-Version': '2026-11-18.endive', ...(body && { 'Content-Type': 'application/json' }), ...extra },
    body: body && JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.log('stripe v2', path, r.status, JSON.stringify(j.error || j)); throw err(502, 'Payment service: ' + (j.error?.message || r.status)); }
  return j;
}

// De maker kiest zelf wanneer hij uitbetaald wordt (Niek 9 dec 2026): alle wachtende verkopen in één overboeking.
// De Stripe Connect-kosten (€2 per actieve maand + 0,25% + €0,10 per uitbetaling) gaan er bij elke uitbetaling af.
export const PAYOUT_FIXED = 210, PAYOUT_PCT = 0.25, PAYOUT_MIN = 100, CLEAR_DAYS = 7;
export const payoutFee = (total) => PAYOUT_FIXED + Math.ceil((total * PAYOUT_PCT) / 100);
// Verkopen jonger dan CLEAR_DAYS houdt Stripe nog vast op het platformsaldo; die wachten nog even.
async function pendingFor(env, uid) {
  const cut = Date.now() - CLEAR_DAYS * 864e5;
  const all = await db(env, `/rest/v1/pack_purchases?transfer_status=eq.pending&seller_cents=gt.0&seller=eq.${uid}&select=*&order=created_at&limit=1000`);
  return { all, cleared: all.filter((r) => new Date(r.created_at).getTime() < cut) };
}
// Stripe-betaalkosten van een verkoop: de maker betaalt ze volledig (Niek 9 dec 2026).
async function makerPayFees(env, recs) {
  let n = 0;
  for (const r of recs) {
    if (!r.charge_id) continue;
    const ch = await stripe(env, `charges/${r.charge_id}?expand[]=balance_transaction`);
    n += ch.balance_transaction?.fee || 0;
  }
  return n;
}
async function payoutSeller(env, uid, recs) {
  const sel = await getSeller(env, uid);
  if (!sel?.stripe_account || !(await ready(env, sel))) throw err(409, 'Set up payouts first.');
  const total = recs.reduce((n, r) => n + r.seller_cents, 0), payFee = await makerPayFees(env, recs), amount = total - payFee - payoutFee(total - payFee);
  if (amount < PAYOUT_MIN) throw err(409, 'Not enough to pay out yet. After the payout fee at least €1 must be left.');
  const ids = recs.map((r) => r.id).sort();
  const t = await stripe(env, 'transfers', {
    amount, currency: 'eur', destination: sel.stripe_account, transfer_group: 'payout:' + uid,
    'metadata[purchases]': String(ids.length), 'metadata[gross_cents]': String(total), 'metadata[fee_cents]': String(total - amount), 'metadata[pay_fee_cents]': String(payFee),
  }, { 'Idempotency-Key': 'pack-payout-' + uid + '-' + ids[0] + '-' + ids.length });
  await db(env, `/rest/v1/pack_purchases?id=in.(${ids.join(',')})`, { method: 'PATCH', body: JSON.stringify({ transfer_id: t.id, transfer_status: 'paid' }) });
  return { amount, fee: total - amount };
}
async function payoutNow(request, env) {
  const u = await needUser(request, env);
  const { cleared } = await pendingFor(env, u.id);
  if (!cleared.length) throw err(409, 'Nothing to pay out yet. Sales can be paid out ' + CLEAR_DAYS + ' days after they are made.');
  return json(await payoutSeller(env, u.id, cleared));
}
// Volledig terugbetaalde koop: overboeking aan de maker terugdraaien (of nooit meer doen).
export async function packRefund(env, charge) {
  const rec = await one(env, `/rest/v1/pack_purchases?charge_id=eq.${encodeURIComponent(charge.id)}&select=*`);
  if (!rec || rec.transfer_status === 'reversed') return;
  if (rec.transfer_status === 'paid' && rec.transfer_id) { // één overboeking bevat meerdere verkopen: alleen het deel van deze koop terug
    const t = await stripe(env, 'transfers/' + rec.transfer_id);
    const amt = Math.min(rec.seller_cents, t.amount - (t.amount_reversed || 0));
    if (amt > 0) await stripe(env, `transfers/${rec.transfer_id}/reversals`, { amount: amt }, { 'Idempotency-Key': 'pack-reversal-' + rec.id });
  }
  await db(env, `/rest/v1/pack_purchases?id=eq.${rec.id}`, { method: 'PATCH', body: JSON.stringify({ transfer_status: 'reversed' }) });
}
export const packsCron = async () => {}; // geen automatische uitbetalingen meer: de maker kiest zelf

async function confirm(request, env, url) {
  const u = await needUser(request, env);
  const id = url.searchParams.get('id') || '';
  if (!/^cs_[A-Za-z0-9_]{10,200}$/.test(id)) throw err(400, 'Unknown payment.');
  const s = await stripe(env, 'checkout/sessions/' + id);
  if (s.client_reference_id !== u.id || s.metadata?.kind !== 'pack') throw err(403, 'This payment belongs to another account.');
  const rec = await fulfillPack(env, s);
  const p = await getPack(env, s.metadata.pack_id);
  return json({ status: rec ? 'paid' : s.payment_status, pack: p && { id: p.id, name: p.name } });
}

// ===== Downloaden: kopers, de maker zelf en Niek (keuren) krijgen tijdelijke links naar elk bestand. =====
async function download(request, env, url) {
  const u = await needUser(request, env);
  const id = url.searchParams.get('pack') || '';
  if (!UUID.test(id)) throw err(400, 'Unknown pack.');
  const p = await getPack(env, id);
  if (!p) throw err(404, 'Pack not found.');
  if (p.seller !== u.id && !(await bought(env, id, u.id)) && !(await isAdmin(env, u.id))) throw err(403, 'Buy this pack first.');
  const files = await db(env, `/rest/v1/pack_files?pack_id=eq.${id}&select=name,path&order=position,created_at`);
  if (!files.length) return json({ name: p.name, files: [] });
  const signed = await db(env, '/storage/v1/object/sign/pack-files', { method: 'POST', body: JSON.stringify({ expiresIn: 3600, paths: files.map((f) => f.path) }) });
  return json({ name: p.name, files: files.map((f, i) => ({ name: f.name, url: signed[i]?.signedURL ? env.SUPABASE_URL + '/storage/v1' + signed[i].signedURL : null })) });
}

// ===== Uitbetalen instellen (Stripe Connect, Express-dashboard) =====
async function payouts(request, env, url) {
  const u = await needUser(request, env);
  const b = await request.json().catch(() => ({}));
  let sel = await getSeller(env, u.id);
  if (!sel?.stripe_account) {
    const country = String(b.country || '').toUpperCase();
    if (!COUNTRIES.includes(country)) throw err(400, 'Choose the country where you live or where your business is.');
    if (b.agree !== true) throw err(400, 'Please agree to the seller terms first.');
    // Recipient-accounts (separate charges & transfers) vereisen fees+losses bij het platform; vereist Marketplace + platform-verliesrisico in Stripe Platform profile.
    const base = {
      ...(u.email && { contact_email: u.email }),
      identity: { country: country.toLowerCase() },
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
      metadata: { user_id: u.id, seller_terms: '2026-12-09' }, // akkoord met verkoopvoorwaarden (terms#packs) van die datum
      include: ['configuration.recipient'],
    };
    const tries = [['express', 'application', 'application'], ['express', 'application', 'stripe']];
    let a, first;
    for (const [dashboard, fees, losses] of tries) {
      try {
        a = await stripe2(env, 'accounts', { ...base, dashboard, defaults: { responsibilities: { fees_collector: fees, losses_collector: losses } } },
          { 'Idempotency-Key': `seller-v2-${dashboard}-${fees}-${losses}-${u.id}-${country}` });
        break;
      } catch (e) { first ??= e; }
    }
    if (!a) throw first;
    await db(env, '/rest/v1/sellers', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ user_id: u.id, stripe_account: a.id, country, payouts_ready: false }) });
    sel = { user_id: u.id, stripe_account: a.id, payouts_ready: false };
  }
  if (sel.payouts_ready && (await ready(env, sel))) return json({ url: (await stripe(env, `accounts/${sel.stripe_account}/login_links`, {}).catch(() => ({ url: 'https://dashboard.stripe.com/' }))).url });
  const link = await stripe2(env, 'account_links', { account: sel.stripe_account, use_case: { type: 'account_onboarding', account_onboarding: {
    refresh_url: url.origin + '/sell?payouts=retry', return_url: url.origin + '/sell?payouts=done' } } });
  return json({ url: link.url });
}
// ===== Automatische keuring (Niek 9 dec 2026): AI keurt goed, alleen twijfelgevallen gaan naar Niek =====
// Workers AI (gemma-3, zelfde als /api/size). Elk voorbeeldplaatje + naam/omschrijving. Twijfel of fout = blijft in review.
const REVIEW_MODEL = '@cf/google/gemma-3-12b-it';
const REVIEW_IMG = 'You check an image that a seller wants to sell in a pack of drawings, illustrations or 3D models on a design website for architects and designers. '
  + 'Answer ONLY with JSON: {"ok": true or false, "reason": "max 8 words"}. Set ok to false if the image shows ANY of: a brand logo, trademark or readable brand name; '
  + 'a well-known copyrighted character or artwork (cartoon or game characters, famous paintings, film stills); nudity or sexual content; violence, weapons aimed at people, gore; '
  + 'hate symbols; a clearly recognisable famous person; readable personal data (names, phone numbers, addresses, plates); text that is the main subject. '
  + 'Ordinary people, plants, trees, furniture, vehicles without logos, buildings and scenes are fine. If you are not sure, set ok to false.';
const REVIEW_TXT = 'You check the name and description of a pack of drawings sold on a design website. Answer ONLY with JSON: {"ok": true or false, "reason": "max 8 words"}. '
  + 'Set ok to false if the text contains brand or trademark names, names of famous people or copyrighted characters, insults, sexual or hateful words, links, e-mail addresses, phone numbers, '
  + 'or anything that is not a normal description of drawings. If you are not sure, set ok to false.';
const aiJson = (out) => {
  const t = String(out?.response ?? out?.choices?.[0]?.message?.content ?? ''), m = t.match(/\{[\s\S]*?\}/);
  try { const j = JSON.parse(m[0]); return { ok: j.ok === true, reason: String(j.reason || '').slice(0, 80) }; } catch { return { ok: false, reason: 'unclear AI answer' }; }
};
async function aiImage(env, url) {
  const r = await fetch(url);
  if (!r.ok) return { ok: false, reason: 'preview missing' };
  const buf = new Uint8Array(await r.arrayBuffer());
  let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const type = (r.headers.get('content-type') || 'image/webp').split(';')[0];
  return aiJson(await env.AI.run(REVIEW_MODEL, { max_tokens: 80, messages: [{ role: 'system', content: REVIEW_IMG },
    { role: 'user', content: [{ type: 'text', text: 'Check this image.' }, { type: 'image_url', image_url: { url: `data:${type};base64,${btoa(s)}` } }] }] }));
}
async function aiText(env, p) {
  return aiJson(await env.AI.run(REVIEW_MODEL, { max_tokens: 80, messages: [{ role: 'system', content: REVIEW_TXT },
    { role: 'user', content: `Name: ${String(p.name || '').slice(0, 200)}\nDescription: ${String(p.description || '').slice(0, 1500)}` }] }));
}
async function autoReview(request, env) {
  const u = await needUser(request, env);
  const b = await request.json().catch(() => ({}));
  if (!UUID.test(b.pack || '')) throw err(400, 'Unknown pack.');
  const p = await getPack(env, b.pack);
  if (!p || p.seller !== u.id) throw err(404, 'Pack not found.');
  if (p.status !== 'review') return json({ status: p.status });
  const files = await db(env, `/rest/v1/pack_files?pack_id=eq.${p.id}&select=preview_path&order=position`);
  const urls = files.filter((f) => f.preview_path).map((f) => `${env.SUPABASE_URL}/storage/v1/object/public/pack-previews/${f.preview_path}`);
  const res = [];
  try {
    res.push(await aiText(env, p));
    for (let i = 0; i < urls.length; i += 5) res.push(...(await Promise.all(urls.slice(i, i + 5).map((x) => aiImage(env, x)))));
  } catch (e) { console.log('autoreview', p.id, e.message); res.push({ ok: false, reason: 'AI check failed' }); }
  const bad = res.filter((r) => !r.ok);
  const at = `/rest/v1/packs?id=eq.${p.id}&status=eq.review`;
  if (urls.length && !bad.length) {
    await db(env, at, { method: 'PATCH', body: JSON.stringify({ status: 'live', review_note: null, published_at: new Date().toISOString() }) });
    return json({ status: 'live' });
  }
  const note = 'AI: ' + [...new Set(bad.map((r) => r.reason || 'unsure'))].join('; ');
  await db(env, at, { method: 'PATCH', body: JSON.stringify({ review_note: note.slice(0, 500) }) });
  return json({ status: 'review' });
}
async function payoutStatus(request, env) {
  const u = await needUser(request, env);
  const sel = await getSeller(env, u.id);
  if (!sel?.stripe_account) return json({ account: false, ready: false });
  const ok = await ready(env, sel);
  const { all, cleared } = await pendingFor(env, u.id), sum = (l) => l.reduce((n, r) => n + r.seller_cents, 0);
  const c = sum(cleared), pf = c ? await makerPayFees(env, cleared) : 0;
  return json({ account: true, ready: ok, country: sel.country, pending_cents: sum(all), cleared_cents: c, fee_cents: c ? pf + payoutFee(c - pf) : 0, min_cents: PAYOUT_MIN, clear_days: CLEAR_DAYS });
}

// ===== Pack vullen: alleen items uit de eigen Gallery (Niek, 8 dec). Illustraties 5-25 per pack, 3D-modellen 1-5; niet gemengd.
// De server kopieert het bestand uit user-files naar pack-files (en het voorbeeldje naar pack-previews); makers kunnen zelf niets uploaden.
export const LIMITS = { illustration: [5, 25], model: [1, 5] };
const EDITABLE = ['draft', 'rejected', 'hidden'];
async function copyObj(env, from, toBucket, to) {
  const r = await fetch(env.SUPABASE_URL + '/storage/v1/object/copy', { method: 'POST', headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: 'Bearer ' + env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bucketId: 'user-files', sourceKey: from, destinationBucket: toBucket, destinationKey: to }) });
  return r.ok;
}
async function addItem(request, env) {
  const u = await needUser(request, env);
  const b = await request.json().catch(() => ({}));
  if (!UUID.test(b.pack || '') || !UUID.test(b.id || '') || !['illustration', 'model'].includes(b.kind)) throw err(400, 'Unknown item.');
  const p = await getPack(env, b.pack);
  if (!p || p.seller !== u.id) throw err(404, 'Pack not found.');
  if (!EDITABLE.includes(p.status)) throw err(409, 'Take the pack out of review or the shop first.');
  let src, thumb, name, ext;
  if (b.kind === 'model') {
    const o = await one(env, `/rest/v1/objects?id=eq.${b.id}&user_id=eq.${u.id}&select=name,glb_path,glb_thumb_path`);
    if (!o?.glb_path) throw err(404, 'This 3D model is not in your Gallery.');
    src = o.glb_path; thumb = o.glb_thumb_path; name = o.name || '3D model'; ext = 'glb';
  } else {
    const i = await one(env, `/rest/v1/items?id=eq.${b.id}&user_id=eq.${u.id}&select=name,kind,ai_path,thumb_path`);
    if (!i?.ai_path) throw err(404, 'This image is not in your Gallery.');
    src = i.ai_path; thumb = i.thumb_path; name = i.name || 'illustration'; ext = (i.ai_path.split('.').pop() || 'png').toLowerCase();
    // vectortekening: de overtrek op 100% die sell.html net naast de tekening zette, nooit de ruwe AI-tekening
    if (i.kind === 'drawing') { src = `${u.id}/items/${b.id}/vector-100.png`; ext = 'png'; }
  }
  const rows = await db(env, `/rest/v1/pack_files?pack_id=eq.${p.id}&select=kind,source_id`);
  if (rows.some((r) => r.source_id === b.id)) throw err(409, 'This item is already in the pack.');
  if (rows.some((r) => r.kind && r.kind !== b.kind)) throw err(409, 'A pack holds either illustrations or 3D models, not both.');
  const max = LIMITS[b.kind][1];
  if (rows.filter((r) => r.kind === b.kind).length >= max) throw err(409, b.kind === 'model' ? `A pack can have at most ${max} 3D models.` : `A pack can have at most ${max} illustrations.`);
  const fid = crypto.randomUUID(), path = `${u.id}/${p.id}/${fid}.${ext}`;
  if (!(await copyObj(env, src, 'pack-files', path))) throw err(502, 'Could not copy this item. Please try again.');
  let preview_path = null;
  if (thumb) { const pv = `${u.id}/${p.id}/${fid}.${(thumb.split('.').pop() || 'png').toLowerCase()}`; if (await copyObj(env, thumb, 'pack-previews', pv)) preview_path = pv; }
  const safe = String(name).replace(/[^\w .\-]+/g, '').trim().slice(0, 100) || 'item';
  const [row] = await db(env, '/rest/v1/pack_files', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
    pack_id: p.id, seller: u.id, name: `${safe}.${ext}`, path, preview_path, position: rows.length, kind: b.kind, source_id: b.id }) });
  return json(row);
}

export async function packs(request, env, url) {
  if (!env.SUPABASE_SECRET_KEY) throw err(503, 'The shop is not switched on yet.');
  const post = request.method === 'POST', path = url.pathname;
  if (path === '/api/packs/download') return download(request, env, url);
  if (path === '/api/packs/add' && post) return addItem(request, env);
  if (!env.STRIPE_SECRET_KEY) throw err(503, 'Payments are not switched on yet.');
  if (path === '/api/packs/checkout' && post) return checkout(request, env, url);
  if (path === '/api/packs/confirm') return confirm(request, env, url);
  if (path === '/api/packs/payouts' && post) return payouts(request, env, url);
  if (path === '/api/packs/payouts') return payoutStatus(request, env);
  if (path === '/api/packs/payout' && post) return payoutNow(request, env);
  if (path === '/api/packs/autoreview' && post) return autoReview(request, env);
  throw err(404, 'Unknown address.');
}
