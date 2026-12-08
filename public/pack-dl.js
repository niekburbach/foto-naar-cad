// Een gekocht (of eigen) pack downloaden: de server geeft tijdelijke links, de browser haalt alles op en maakt er één zip van.
import { supabase } from '/auth-client.js';
import { zip } from '/zip.js';

export async function downloadPack(id, say = () => {}) {
  const { data } = await supabase.auth.getSession();
  const r = await fetch('/api/packs/download?pack=' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + (data?.session?.access_token || '') } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'The download did not work. Please try again.');
  if (!j.files.length) throw new Error('This pack has no files yet.');
  const seen = new Set(), entries = [];
  for (const [i, f] of j.files.entries()) {
    say(`Downloading ${i + 1} of ${j.files.length}…`);
    const res = f.url && (await fetch(f.url));
    if (!res?.ok) throw new Error('A file could not be downloaded. Please try again.');
    let name = f.name, n = 2;
    while (seen.has(name)) name = f.name.replace(/(\.[^.]*)?$/, ` (${n++})$1`);
    seen.add(name);
    entries.push([name, new Uint8Array(await res.arrayBuffer())]);
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(zip(entries)), download: j.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() + '.zip' });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  say('Downloaded.');
}
