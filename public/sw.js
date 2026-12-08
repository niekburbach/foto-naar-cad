// Service worker: onthoudt foto's en zware bestanden, zodat een pagina waar je net was meteen laadt.
// - Vaste site-afbeeldingen, 3D-modellen en vendor-bestanden: meteen uit de cache, op de achtergrond verversen.
// - Foto's uit je account (Supabase Storage): uit de cache, nooit opnieuw downloaden (unieke bestandsnamen).
// HTML, JS, CSS en /api gaan gewoon over het netwerk, zodat een nieuwe versie direct zichtbaar is.
const STATIC = 'tp-static-v1', USER = 'tp-user'; // USER wordt bij uitloggen geleegd (auth-client.js)
const MAX = 300; // shortcut: simpelweg de oudste eruit boven dit aantal, geen LRU; genoeg voor een galerij

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== STATIC && k !== USER) await caches.delete(k);
  await self.clients.claim();
})()));

const trim = async (c) => { const ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - MAX))) await c.delete(k); };

self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === location.origin && /^\/(onboarding|stijl|packs|vendor)\/|\.(webp|png|jpe?g|svg|glb|wasm)$/i.test(u.pathname)) {
    e.respondWith((async () => {
      // Meteen uit de cache tonen en op de achtergrond verversen: een vervangen afbeelding (zelfde naam) komt zo toch door.
      const c = await caches.open(STATIC), hit = await c.match(r);
      const fresh = fetch(r).then((res) => { if (res.ok && !res.redirected) return c.put(r, res.clone()).then(() => trim(c)).then(() => res); return res; });
      if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
      return fresh;
    })());
    return;
  }
  // Supabase Storage: ondertekende links krijgen elke keer een nieuw token, dus sleutel = pad zonder query.
  if (u.hostname.endsWith('.supabase.co') && /^\/storage\/v1\/object\/(sign|authenticated|public)\//.test(u.pathname)) {
    const key = u.origin + u.pathname;
    e.respondWith((async () => {
      const c = await caches.open(USER), hit = await c.match(key);
      // Bestanden van je account hebben een unieke naam die nooit van inhoud verandert (cloud-core.js): niet opnieuw downloaden.
      if (hit) return hit;
      // Een img-element vraagt no-cors (ondoorzichtig, niet te controleren); Supabase staat CORS toe, dus netjes als cors ophalen
      return fetch(r.mode === 'no-cors' ? new Request(r.url, { mode: 'cors', credentials: 'omit' }) : r).then((res) => { if (res.ok) return c.put(key, res.clone()).then(() => trim(c)).then(() => res); return res; });
    })());
  }
});
