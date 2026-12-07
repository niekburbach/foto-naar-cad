// Tokens afschrijven voor AI-opdrachten (keuze Niek 7 december 2026): zonder account geen AI, met account kost het tokens.
// Tekening of illustratie 1 token, 3D-model 5 tokens (met één gratis 3D-weergave), elke volgende 3D-weergave 1 token.
// Afschrijven gebeurt vóór de AI-opdracht (Supabase-functie spend_tokens, atomair); mislukt de opdracht, dan zet
// refund_tokens het terug. Limieten tegen bots (charge_tokens, keuze Niek 7 dec): max 30 per uur per account;
// accounts die nooit betaalden max 10 per dag per internetadres en samen max 300 per dag voor de hele site. Gebruikers met unlimited = true betalen niets (dat regelt spend_tokens).
import { getUser } from './auth.js';

export const COST = { drawing: 1, illustration: 1, view: 1, '3d': 5 };
const LIMIT = {
  hour: 'You made a lot in the last hour. Please wait a bit and try again.',
  ip: 'The free tokens on this network have been used a lot today. Try again tomorrow, or buy tokens to keep going right away.',
  free: 'Free accounts have reached today\'s limit. Try again tomorrow, or buy tokens to keep going right away.',
};
const err = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

async function rpc(env, fn, args) {
  const r = await fetch(env.SUPABASE_URL + '/rest/v1/rpc/' + fn, {
    method: 'POST', headers: { apikey: env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
  });
  if (!r.ok) throw err(502, 'Your tokens could not be checked (' + r.status + '). Please try again.');
  return r.json();
}

// Geeft { ref, charged } terug, of gooit 401 (code 'login') / 402 (code 'tokens').
export async function charge(request, env, reason, { freeView = false } = {}) {
  const u = await getUser(request, env);
  if (!u?.id) throw err(401, 'Create a free account to make this.', { code: 'login' });
  if (!env.SUPABASE_SECRET_KEY) throw err(503, 'Tokens are not switched on yet (SUPABASE_SECRET_KEY is missing on the server).');
  const ref = reason + ':' + crypto.randomUUID(), cost = COST[reason];
  const ip = request.headers.get('CF-Connecting-IP') || null;
  const j = await rpc(env, 'charge_tokens', { p_user: u.id, p_amount: cost, p_reason: reason, p_ref: ref, p_free_view: freeView, p_add_free_view: reason === '3d', p_ip: ip });
  if (!j?.ok) {
    if (j?.error === 'limit') throw err(429, LIMIT[j.scope] || LIMIT.hour, { code: 'limit' });
    if (j?.error === 'not enough tokens') throw err(402, `This costs ${j.cost} ${j.cost === 1 ? 'token' : 'tokens'} and you have ${j.tokens}.`, { code: 'tokens', need: j.cost, have: j.tokens });
    throw err(502, 'Your tokens could not be checked. Please try again.');
  }
  return { ref, charged: j.charged };
}

// Tokens van een mislukte opdracht terugzetten; zelf nooit een fout gooien (de echte fout is belangrijker).
export async function refund(env, c) {
  if (!c?.ref) return;
  try { await rpc(env, 'refund_tokens', { p_ref: c.ref }); } catch { /* dan staat het in de ledger en kan het met de hand */ }
}
