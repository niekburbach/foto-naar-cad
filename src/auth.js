// Inloggen loopt via Supabase Auth (Google, Microsoft, Facebook, e-mail + wachtwoord); de browser regelt de sessie.
// De server kijkt alleen wie er is: de browser stuurt "Authorization: Bearer <access_token>" mee en Supabase controleert dat token.

const cache = new Map(); // token -> { user, until }: niet bij elke API-aanroep opnieuw Supabase vragen

// De ingelogde Supabase-gebruiker (met id, email, user_metadata, app_metadata) of null. Voor latere functies (tokens, sync).
export async function getUser(request, env) {
  const token = (request.headers.get('Authorization') || '').match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || !env.SUPABASE_URL) return null;
  const hit = cache.get(token);
  if (hit && hit.until > Date.now()) return hit.user;
  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + token } }).catch(() => null);
  if (!r) return null; // netwerkfout: niet onthouden
  const user = r.ok ? await r.json() : null;
  if (cache.size > 1000) cache.clear();
  cache.set(token, { user, until: Date.now() + 60_000 });
  return user;
}

// GET /api/me
export async function me(request, env) {
  const u = await getUser(request, env);
  const md = u?.user_metadata || {};
  return new Response(JSON.stringify({
    user: u && { id: u.id, email: u.email || '', name: md.full_name || md.name || '', picture: md.avatar_url || md.picture || '', provider: u.app_metadata?.provider || '' },
  }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
