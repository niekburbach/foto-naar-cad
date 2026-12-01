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

Kijkhoek: met het draaibare blokje (`public/kijk.js`, three.js) kies je van welke kant het object getekend wordt (rondom per 45 graden, hoogte -30/0/30/60). Bij een andere hoek dan recht van voren draait eerst Qwen Image Edit Multiple Angles de foto (ongeveer $0,025), daarna maakt Seedream er de lijntekening van: samen ongeveer $0,05.

De DXF wordt gemaakt met @tarikjabiri/dxf (MIT-licentie) en het blokje met three.js (MIT-licentie), beide in `public/vendor/`.

## Online zetten (Cloudflare, gratis plan)
1. Maak een WaveSpeed API-sleutel aan op https://wavespeed.ai/accesskey
2. Zet deze map in een GitHub-repository.
3. Ga in Cloudflare naar Workers & Pages, kies Create, dan Import a repository, en kies de repository. De instellingen staan al in `wrangler.toml`.
4. Ga na het deployen naar Settings, dan Variables and Secrets, en voeg toe:
   - `WAVESPEED_API_KEY` (type Secret): je WaveSpeed-sleutel
   - `ACCESS_CODE` (type Secret, optioneel): een code die bezoekers moeten invullen. Zolang er nog geen betalen is, voorkomt dit dat vreemden je tegoed opmaken.
5. De site staat dan op `https://foto-naar-cad.<jouw-naam>.workers.dev`.

Of met de terminal: `npm install`, dan `npx wrangler secret put WAVESPEED_API_KEY`, dan `npx wrangler deploy`.

## Lokaal testen
Zet in `.dev.vars` de regel `WAVESPEED_API_KEY=...` en draai `npx wrangler dev`.
