# Foto naar CAD-blok

Website die een foto omzet in een strakke lijntekening en die downloadt als DXF-blok, SVG of transparante PNG.

## Hoe het werkt
1. De browser zet de foto in een vaste verhouding (met witruimte, niet uitgerekt) en stuurt hem naar `/api/convert` (de Cloudflare Worker).
2. De server laat een AI-beeldmodel via WaveSpeed er een lijntekening van maken. Er zijn twee vinkjes, Detailed en Cutout (Cutout staat standaard aan):
   - geen vinkje (`lijnen`): hele foto, strakke lijnen. Meta Muse Image Edit (ongeveer $0,011)
   - Detailed (`detail`): hele foto, veel fijne dunne lijnen. Pruna p-image edit (ongeveer $0,010, met vaste seed)
   - Cutout (`omtrek`): alleen het onderwerp, achtergrond weg, hoofdlijnen. Meta Muse Image Edit
   - Detailed + Cutout (`omtrekdetail`): alleen het onderwerp, met fijne details binnenin. Meta Muse Image Edit
   Lukt een model niet, dan probeert de server Seedream 5.5 als reserve.
3. De browser (`public/trace.js`, zonder AI) maakt middellijnen van de tekening en, bij Cutout, de vorm van het onderwerp:
   - Cutout: OMTREK (zwarte buitenrand, 0,25 mm), VULLING (wit vlak achter het onderwerp) en dunne grijze lijnen binnenin: HOOFDLIJNEN (0,15 mm) of, met Detailed, DETAILS (0,13 mm)
   - Zonder Cutout: HOOFDLIJNEN en DETAILS, zonder vulling
4. Downloaden als DXF-blok, SVG of transparante PNG.

De DXF wordt gemaakt met @tarikjabiri/dxf (MIT-licentie, `public/vendor/`).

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
