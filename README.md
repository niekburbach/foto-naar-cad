# Foto naar CAD-blok

Website die een foto omzet in een strakke lijntekening en die downloadt als DXF-blok, SVG of transparante PNG.

## Hoe het werkt
1. De browser stuurt de foto naar `/api/convert` (de server, een Cloudflare Worker).
2. De server stuurt hem naar het AI-beeldmodel Seedream 5.5 Edit via WaveSpeed, met een vaste prompt per stijl (Standaard, Detail, Uitsnede), en geeft de lijntekening terug.
3. De browser maakt van die tekening middellijnen, maakt ze glad zonder de hoeken af te ronden en zet ze op lagen (HOOFDLIJNEN / DETAILS, of CONTOUR bij Uitsnede).
4. Export: DXF (R12, als blok met basispunt en echte maat), SVG met curves, en PNG.

De API-sleutel staat alleen op de server. Kosten: ongeveer $0,03 per omzetting, van je WaveSpeed-tegoed.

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
