// Eén Supabase-client voor de hele site (sessie in localStorage). Openbare waarden, zelfde als in wrangler.toml.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

export const SUPABASE_URL = 'https://fvvanjqcpzpmbhopjohk.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_3oGyyAin9k1gz88HF6cq5w_U3-lHCNx';
export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);


// Uitgelogd: de foto's van dit account uit de service-worker-cache halen (gedeelde computer)
supabase.auth.onAuthStateChange((e) => { if (e !== 'SIGNED_OUT') return; if (self.caches) caches.delete('tp-user'); for (const k of Object.keys(localStorage)) if (k.startsWith('sbsign:')) localStorage.removeItem(k); });
