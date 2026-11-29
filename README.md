# Foto naar CAD-blok

Website die een foto omzet in een strakke lijntekening en die downloadt als DXF-blok, SVG of transparante PNG.

## Hoe het werkt
1. De browser zet de foto in een vaste verhouding (met witruimte, niet uitgerekt) en stuurt hem naar `/api/convert` (de Cloudflare Worker).
2. De server laat een AI-beeldmodel via WaveSpeed er een lijntekening van maken, met een vaste opdracht per stijl:
   - Omtrek en Silhouet: Meta Muse Image Edit (ongeveer $0,011)
   - Lijnen: Meta Muse Image Edit
   - Detail: Pruna p-image edit (ongeveer $0,010, met vaste seed)
   - Faalt een model, dan volgt Seedream 5.5 als reserve (ongeveer $0,027).
3. De browser (`public/trace.js`, zonder AI) maakt middellijnen van de tekening, sorteert ze op dikte en vindt de vorm van het object:
   - Omtrek: OMTREK (dikke lijnen), DETAILS (dunne lijnen) en VULLING (wit vlak achter de lijnen)
   - Lijnen en Detail: HOOFDLIJNEN en DETAILS
   - Silhouet: CONTOUR en zwarte VULLING
4. Export: DXF (AutoCAD 2007-formaat) als blok met basispunt, echte maat, lijndiktes per laag en solid hatch-vulling; SVG en transparante PNG.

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
