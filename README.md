# Foto naar CAD-blok

Website die een foto omzet in een strakke lijntekening en die downloadt als DXF-blok, SVG of transparante PNG.

## Hoe het werkt
1. De browser zet de foto in een vaste verhouding (met witruimte, niet uitgerekt) en stuurt hem naar `/api/convert` (de Cloudflare Worker).
2. De server laat een AI-beeldmodel via WaveSpeed er een lijntekening van maken. Er zijn twee vinkjes, Detailed en Cutout (Cutout staat standaard aan):
   - geen vinkje (`lijnen`): hele foto, strakke lijnen
   - Detailed (`detail`): hele foto, veel fijne dunne lijnen
   - Cutout (`omtrek`): alleen het onderwerp, achtergrond weg, hoofdlijnen
   - Detailed + Cutout (`omtrekdetail`): alleen het onderwerp, met fijne details binnenin
   Alle stijlen gebruiken ByteDance Seedream 5.5 Edit op 1.5k (ongeveer $0,027 per omzetting). Lukt dat niet, dan probeert de server Meta Muse Image Edit als reserve.
3. De browser (`public/trace.js`, zonder AI) maakt middellijnen van de tekening (aan elkaar geknoopt over kruisingen, korrel weggemiddeld, als vloeiende curves) en, bij Cutout, de buitenrand uit de doorzichtige achtergrond (of uit de lijnen als die ontbreekt), met een witte vulling waarin gaten open blijven.
4. Downloaden als SVG, transparante PNG of DXF: OMTREK (buitenrand, 0,18 mm), LIJNEN (binnenin, 0,05 mm), VULLING (wit). "DXF gevuld" tekent de buitenrand bovendien als gevulde band.

3D: na het omzetten staat rechtsonder een knop "3D". Die laat TRELLIS.2 van de originele foto een 3D-model maken (GLB, ongeveer $0,20, ±1 minuut), dat je in de browser vrij draait (`public/view3d.js`, three.js met OrbitControls en GLTFLoader), ook recht van boven. "Omzetten vanuit deze 3D-stand" maakt van die stand een nieuwe AI-tekening en vectortekening (Seedream, ±$0,027). Het model wordt per foto bewaard in deze browser, zodat een volgende stand niets extra kost.

De DXF wordt gemaakt met @tarikjabiri/dxf (MIT-licentie) en de 3D-weergave met three.js (MIT-licentie), beide in `public/vendor/`.

## Online zetten (Cloudflare, gratis plan)
1. Maak een WaveSpeed API-sleutel aan op https://wavespeed.ai/accesskey
2. Zet deze map in een GitHub-repository.
3. Ga in Cloudflare naar Workers & Pages, kies Create, dan Import a repository, en kies de repository. De instellingen staan al in `wrangler.toml`.
4. Ga na het deployen naar Settings, dan Variables and Secrets, en voeg toe:
   - `WAVESPEED_API_KEY` (type Secret): je WaveSpeed-sleutel
   - `ACCESS_CODE` (type Secret, optioneel): een code die bezoekers moeten invullen. Zolang er nog geen betalen is, voorkomt dit dat vreemden je tegoed opmaken.
5. De site staat dan op `https://tracepaperstudio.com` (eigen domein in wrangler.toml; workers.dev staat uit).

Of met de terminal: `npm install`, dan `npx wrangler secret put WAVESPEED_API_KEY`, dan `npx wrangler deploy`.

## Lokaal testen
Zet in `.dev.vars` de regel `WAVESPEED_API_KEY=...` en draai `npx wrangler dev`.
