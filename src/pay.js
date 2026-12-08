// Betalen via Stripe Checkout (keuze Niek 5 december 2026). Geen Stripe-SDK: gewone API-aanroepen.
// Secrets (wrangler secret put): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SUPABASE_SECRET_KEY.
// STRIPE_MANAGED=1 (var): Stripe als merchant of record (Managed Payments); anders Stripe Tax op ons eigen account.
// Tokens bijschrijven gaat via de Supabase-functie grant_tokens: één keer per ref, dus webhook, terugkeer en cron mogen elkaar overlappen.
import { getUser } from './auth.js';
import { fulfillPack, packsCron, packRefund } from './packs.js';

// Zelfde bedragen als public/plans.js (test/pay.test.mjs controleert dat). Centen; Studio is excl. btw.
// Studio (teams) is verborgen tot teamfuncties bestaan (keuze Niek 7 december 2026); zet op true om het weer te verkopen.
export const STUDIO_OPEN = false;
export const PLANS = { Basis: { m: 499, y: 4788, t: 25 }, Pro: { m: 999, y: 9588, t: 60 }, Studio: { m: 3999, y: 38388, t: 300, excl: true } };
export const paygTokens = (n) => { let t = 15; for (let k = 1; k < n; k++) t += Math.min(15 + 2 * k, 25); return t; };
// Eigen bedrag: hele euro's, tarief van de €5-stap eronder, naar beneden afgerond (€12 = 38 tokens). Zelfde als public/plans.js.
export const paygFor = (e) => { const n = Math.floor(e / 5); return Math.floor((e * paygTokens(n)) / (5 * n)); };
const TAX_CODE = 'txcd_10000000'; // elektronisch geleverde diensten

const err = (status, message) => Object.assign(new Error(message), { status });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function stripe(env, path, params, extra = {}) {
  const r = await fetch('https://api.stripe.com/v1/' + path, {
    method: params ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Stripe-Version': '2026-04-22.dahlia', 'Content-Type': 'application/x-www-form-urlencoded', ...extra },
    body: params && new URLSearchParams(params),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw err(502, 'Payment service: ' + (j.error?.message || r.status));
  return j;
}

async function grant(env, user, delta, reason, ref) {
  if (!/^[0-9a-f-]{36}$/.test(user || '') || !(delta > 0)) return false;
  const r = await fetch(env.SUPABASE_URL + '/rest/v1/rpc/grant_tokens', {
    method: 'POST', headers: { apikey: env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_user: user, p_delta: delta, p_reason: reason, p_ref: ref }),
  });
  if (!r.ok) throw err(502, 'Could not add tokens (' + r.status + ').'); // Stripe probeert de webhook dan later opnieuw
  return r.json();
}

// Abonnement: per maand de tokens, ook bij een jaarabonnement (dat betaalt één keer, de cron deelt elke maand uit).
const monthsSince = (sec, now = new Date()) => { const d = new Date(sec * 1000); return (now.getUTCFullYear() - d.getUTCFullYear()) * 12 + now.getUTCMonth() - d.getUTCMonth() - (now.getUTCDate() < d.getUTCDate() ? 1 : 0); };
export async function grantSub(env, sub, now) {
  if (!['active', 'trialing'].includes(sub.status)) return;
  const it = sub.items.data[0], start = it.current_period_start, months = it.price.recurring.interval === 'year' ? 12 : 1;
  for (let k = 0; k <= Math.min(monthsSince(start, now), months - 1); k++) await grant(env, sub.metadata.user_id, +sub.metadata.tokens, 'plan', `${sub.id}:${start}:${k}`);
}
async function fulfill(env, s) {
  if (s.metadata?.kind === 'pack') return fulfillPack(env, s); // pack uit de winkel (src/packs.js)
  if (s.mode === 'payment' && s.payment_status === 'paid') await grant(env, s.metadata.user_id, +s.metadata.tokens, 'payg', s.id);
  if (s.mode === 'subscription' && s.subscription) await grantSub(env, await stripe(env, 'subscriptions/' + (s.subscription.id || s.subscription)));
}

async function checkout(request, env, url) {
  const u = await getUser(request, env);
  if (!u) throw err(401, 'Please log in first.');
  const b = await request.json().catch(() => ({}));
  const p = {
    success_url: url.origin + '/pricing?paid={CHECKOUT_SESSION_ID}', cancel_url: url.origin + '/pricing',
    client_reference_id: u.id, 'metadata[user_id]': u.id,
    'line_items[0][quantity]': 1, 'line_items[0][price_data][currency]': 'eur', 'line_items[0][price_data][product_data][tax_code]': TAX_CODE,
  };
  let tokens;
  if (b.payg) {
    const e = +b.payg; if (!Number.isInteger(e) || e < 5 || e > 500) throw err(400, 'Choose an amount from €5 to €500.');
    tokens = paygFor(e);
    Object.assign(p, { mode: 'payment', 'line_items[0][price_data][unit_amount]': e * 100, 'line_items[0][price_data][tax_behavior]': 'inclusive', 'line_items[0][price_data][product_data][name]': tokens + ' tokens' });
  } else {
    const plan = PLANS[b.plan]; if (!plan || !Object.hasOwn(PLANS, b.plan) || (b.plan === 'Studio' && !STUDIO_OPEN)) throw err(400, 'Unknown plan.');
    tokens = plan.t;
    Object.assign(p, {
      mode: 'subscription', 'line_items[0][price_data][unit_amount]': b.yearly ? plan.y : plan.m, 'line_items[0][price_data][recurring][interval]': b.yearly ? 'year' : 'month',
      'line_items[0][price_data][tax_behavior]': plan.excl ? 'exclusive' : 'inclusive', 'line_items[0][price_data][product_data][name]': `${b.plan} plan (${b.yearly ? 'yearly' : 'monthly'}), ${plan.t} tokens a month`,
      'subscription_data[metadata][user_id]': u.id, 'subscription_data[metadata][tokens]': plan.t, 'subscription_data[metadata][plan]': b.plan,
    });
  }
  p['metadata[tokens]'] = tokens;
  return json({ url: (await session(env, p, u)).url });
}

// Klant, btw en betaalmethoden: hetzelfde voor tokens, abonnementen en packs.
export async function session(env, p, u) {
  // Bestaande klant hergebruiken, zodat "Manage plan" alle abonnementen vindt.
  const c = u.email && (await stripe(env, 'customers?limit=1&email=' + encodeURIComponent(u.email))).data[0];
  if (c) p.customer = c.id; else if (u.email) p.customer_email = u.email;
  // Het account staat sinds de onboarding standaard op Managed Payments; expliciet uitzetten, anders alleen kaart + Bancontact.
  if (env.STRIPE_MANAGED === '1') p['managed_payments[enabled]'] = true;
  else {
    p['managed_payments[enabled]'] = false;
    Object.assign(p, { 'automatic_tax[enabled]': true, 'tax_id_collection[enabled]': true, billing_address_collection: 'auto' });
    if (c) Object.assign(p, { 'customer_update[address]': 'auto', 'customer_update[name]': 'auto' }); // nodig voor tax_id_collection met een bestaande klant
    if (p.mode === 'payment') Object.assign(p, { customer_creation: c ? undefined : 'always', 'invoice_creation[enabled]': true });
  }
  for (const k in p) if (p[k] === undefined) delete p[k];
  return stripe(env, 'checkout/sessions', p);
}

// Terug van Stripe: meteen bijschrijven (de webhook doet hetzelfde; dubbel kan niet).
async function confirm(request, env, url) {
  const u = await getUser(request, env);
  if (!u) throw err(401, 'Please log in first.');
  const id = url.searchParams.get('id') || '';
  if (!/^cs_[A-Za-z0-9_]{10,200}$/.test(id)) throw err(400, 'Unknown payment.');
  const s = await stripe(env, 'checkout/sessions/' + id);
  if (s.client_reference_id !== u.id) throw err(403, 'This payment belongs to another account.');
  await fulfill(env, s);
  return json({ status: s.status === 'complete' ? s.payment_status : s.status, tokens: +s.metadata.tokens, subscription: s.mode === 'subscription' });
}

async function portal(request, env, url) {
  const u = await getUser(request, env);
  if (!u?.email) throw err(401, 'Please log in first.');
  const c = (await stripe(env, 'customers?limit=1&email=' + encodeURIComponent(u.email))).data[0];
  if (!c) throw err(404, 'You have no plan yet.');
  return json({ url: (await stripe(env, 'billing_portal/sessions', { customer: c.id, return_url: url.origin + '/profile' })).url });
}

// Stripe-Signature: t=<tijd>,v1=<hmac-sha256 van "t.body" met het webhook-geheim>.
export async function verify(body, header, secret, now = Date.now()) {
  const parts = (header || '').split(','), t = parts.find((x) => x.startsWith('t='))?.slice(2);
  if (!t || Math.abs(now / 1000 - t) > 300) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  for (const v of parts.filter((x) => x.startsWith('v1='))) {
    const sig = new Uint8Array((v.slice(3).match(/../g) || []).map((h) => parseInt(h, 16)));
    if (await crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(t + '.' + body))) return true;
  }
  return false;
}
async function webhook(request, env) {
  const body = await request.text();
  if (!(await verify(body, request.headers.get('Stripe-Signature'), env.STRIPE_WEBHOOK_SECRET))) throw err(400, 'Bad signature.');
  const e = JSON.parse(body), o = e.data.object;
  if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(e.type)) await fulfill(env, o);
  if (e.type === 'charge.refunded' && o.refunded) await packRefund(env, o); // volledig terugbetaald: deel van de maker terugdraaien
  if (e.type === 'invoice.paid') { const sub = o.parent?.subscription_details?.subscription; if (sub) await grantSub(env, await stripe(env, 'subscriptions/' + sub)); }
  return json({ ok: true });
}

// Elke dag: alle lopende abonnementen langs (maandtokens van jaarabonnementen, en een gemiste webhook).
export async function payCron(env) {
  if (!env.STRIPE_SECRET_KEY) return;
  await packsCron(env).catch((e) => console.log('packs', e.message)); // openstaande uitbetalingen aan makers
  let after = '';
  for (;;) {
    const r = await stripe(env, 'subscriptions?status=active&limit=100' + (after && '&starting_after=' + after));
    for (const s of r.data) await grantSub(env, s).catch((e) => console.log('grant', s.id, e.message));
    if (!r.has_more) break;
    after = r.data.at(-1).id;
  }
}

export async function pay(request, env, url) {
  if (!env.STRIPE_SECRET_KEY || !env.SUPABASE_SECRET_KEY) throw err(503, 'Payments are not switched on yet.');
  const post = request.method === 'POST';
  if (url.pathname === '/api/pay/checkout' && post) return checkout(request, env, url);
  if (url.pathname === '/api/pay/confirm') return confirm(request, env, url);
  if (url.pathname === '/api/pay/portal' && post) return portal(request, env, url);
  if (url.pathname === '/api/pay/webhook' && post) return webhook(request, env);
  throw err(404, 'Unknown address.');
}
