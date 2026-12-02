# Public frontend video sources

## December 2, 2026 Vimeo completion

The main gallery and motion strips already used Mux, but two background reels and seven case-study films still used hard-coded Vimeo embeds. These nine placements now use the existing public Mux assets. Case studies use the shared Mux player; backgrounds use the installed native Mux video component with muted looping playback. The homepage timer, audio toggle and offscreen pause use the native video API.

| Placement | Original Vimeo ID | Existing Mux asset | Public playback ID |
| --- | --- | --- | --- |
| Homepage background / TG Reel 26 Website | 1236332256 | u2uDuy4B7QD1P700HKZplyDPSQpDXWONxWGZCaWAJL4U | RoGRP7kyNyz1G5wpyJ98qipGxdZ36KnOwblsb8FRS2g |
| Our Work background / TG Reel 2022 | 701670992 | VWNSPnEC6zwjdg8cFx4G1c01vOgvJQUbc02EvJ01cjClTY | 2SZMMKsLpu02vxK2Y02kTXG1RFoWXXSc4ZfeZ29PvUynM |
| BL Schools / Athletics | 1212086748 | agqXruKyd1WhArB00krLtmUjyILn02H8k33WOCtg02zF02I | uoX6TkmHlOlJojR5MkYbP3BfdlPV8RlXtQc8V9tCoGU |
| BL Schools / Academics | 1225354536 | 2g8ajqkliFE7V1HUCE01n01oZqZJXpu8QWXwsrcRUlODY | Bf00WTkjmKIbrG3w7rFx9voXU1WezFRLLgp5wIqZq8Tw |
| BL Schools / Sizzle Reel | 1191661277 | WnDKlg4HaeWtxlNvhQ49Gq4j01gdG4uQNIQk01wHQyLe8 | 02cr9Ed3P01o1Bxq00nQyDrk8wubJxk1MVuF01APYHcTq00Q |
| Navy Mutual / The Nest | 1204536993 | qRiW007e3WbQiLjJ3mfE901dFfEL2dLj2zX00182fStkhQ | BsqQmvs00fGeIMHpkPSJYgI8G7gUzdPczt11mtRKFV01A |
| Navy Mutual / Bedtime Drill Sergeant | 1199857515 | T2fo9zbM01Bk6RGZ3LKIi178yop025EW41yFfsNCTANJE | xJWL2KcXkfIdg600fSWC9GgZEEvIien5cHmWjS4t5pwc |
| Navy Mutual / Home Front | 1181639716 | qH3nhCXy9ROVbSEjxj7600zPN4lCttO4OmyUfPXdcuhY | iVA3S4wk02V502cD02ofk3SPLxzU5lOiwvw2Ph6yJZckbY |
| Taylor BMW / BMW Lifestyle | 1068124019 | dCYN9pAGjGFh004WsiubKvMaFBqaO102v2Ewy8NkTMr700 | oImb5K26o6ADuyWIHHaOx01i02atpq013IDMrZ02MfGA7tE |

Eight matches were verified against the live asset's embedded Vimeo ID through the TG connector. Home Front has no embedded ID: the unique existing asset matches the original library title `Navy Mutual - HomeFront HORIZ`, the horizontal format, 30-second duration and the original Vimeo still's footage (father playing hide-and-seek with children). No automatic library associations or playback-policy changes were made. All assets were already ready with public playback.

Five existing case-study stills are preserved byte-for-byte under `public/assets/case-studies/`; this removes the public pages' Vimeo image dependency while keeping their curated artwork. Mux hosts player posters. The footer's Vimeo profile link remains an ordinary outbound social link. Historical Vimeo library metadata and local-only Vimeo admin utilities are retained for archival/curation purposes; they are not public playback sources.

This is a presentation-only source replacement. Existing API and MCP video read/playback capabilities already expose the same Mux assets; no endpoints, tools, scopes, database writes or migrations are needed. Only Pages is affected; the separate MCP Worker does not need deployment or reconnection.

The Cloudflare release check asserts all nine playback IDs across the five affected exported pages, rejects Vimeo player/CDN dependencies there, and rejects Vimeo SDK/iframe sources in the migrated adapters. Local production-build browser verification played all nine films, exercised the homepage audio toggle/time display and case-study expansion/close controls, and found no player console errors. TypeScript and the full Cloudflare release check passed.

## Production verification

Pages deployment `d507d0ee` is live at https://trantergrey.com (deployment URL: https://d507d0ee.trantergrey-site-git.pages.dev). Seven public pages were fetched after deployment: homepage, Our Work, collection index, case-study index and all three case studies. All contained zero Vimeo player/CDN references. The five affected pages served the same JavaScript chunk sets as the tested export. All nine Mux HLS manifests returned valid playlists. Live browser checks confirmed homepage playback, advancing timer, mute/unmute, and pausing when scrolled offscreen; the BMW expandable player and Navy Mutual Home Front also played with decoded video frames and no console errors. All nine placements had already been exercised in the local production build.

The existing footer Vimeo social link remains; it is not a video source. No database migrations or MCP Worker deployment were performed.

## Homepage loading presentation

Pages deployment `cd5f647f` adds a homepage-only reveal: the reel starts with opacity zero, hiding its poster until the native `playing` event, then fades in over 360 ms. The Our Work background keeps its existing presentation. The full Cloudflare release check (including TypeScript) passed. Live browser verification observed the reel hidden initially, then playing at opacity one with the loading class removed and no console errors.
