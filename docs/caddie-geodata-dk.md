# Danish open geodata for City Golf Copenhagen mapping (Track D research)

Primary-source research, 2026-12-11 (retrieval date). Purpose: lawful sources to
supplement the missing 9-hole OSM routing for the Caddie Lab pilot course via a
**desktop mapping workflow** (QGIS). No vendor or course-operator contact. Do not
copy proprietary course maps; do not fabricate geometry. Direct Overpass calls were
blocked from the research environment, so OSM object-level coverage is evidenced
via indexed OSM-derived sources and flagged UNVERIFIED at raw-object level.

**Location correction:** City Golf Copenhagen is at Center Boulevard 4, DK-2300
København S (Ørestad, Amager, next to Bella Center), ≈ 55.6394, 12.5748 —
https://citygolf.dk/en/kontakt/ . Search bbox ≈ 55.632–55.647, 12.566–12.584.
The course is a 9-hole par-33 Pay & Play designed by Ron Kirby (citygolf.dk/en/,
citygolf.dk/forside/banen/). No open geometry license exists on the operator's site
or third-party platforms (hole19, mScorecard, GolfPass, BlueTees, DGU/GolfBox all
proprietary or no open download) — reference only, never copied.

## Lawful sources (verdicts)

| Source | What | License | Verdict |
|---|---|---|---|
| DATAforsyningen / Datafordeler ortofoto (forår) — WMS `https://wms.datafordeler.dk/GeoDanmarkOrto/orto_foraar/1.0.0/WMS?apikey=…`, WMTS `https://wmts.datafordeler.dk/GeoDanmarkOrto/orto_foraar_wmts/1.0.0/WMTS?apikey=…` layer `orto_foraar_wmts`; dataset pages dataforsyningen.dk/data/981, /2776 | Aerial imagery, annual (Mar–May), 12.5 cm GSD (10 cm in some communes), RGBNir, EPSG:25832; 2025 vintage latest. Skråfoto (oblique, 2017/2019/2021/2023/2025 vintages) at skraafoto.dataforsyningen.dk | **CC BY 4.0** (free geographic data; attribution mandatory; private and commercial use allowed) — dataforsyningen.dk/terms | Yes — Primary layer for digitizing; needs a free API key (MitID or e-mail) |
| Danmarks Højdedata (DHM 2023) — WMS `https://wms.datafordeler.dk/DHM2023/dhm2023/1.0.0/WMS?apikey=…` (`dhm_overflade_skyggekort` hillshade); dataforsyningen.dk/data/928, /930 | 0.4 m grid, 0.15 m horizontal / 0.05 m vertical accuracy | CC BY 4.0 | Yes — Terrain/slope context in QGIS |
| Skærmkortet / TOP10DK vector topo — WMTS `https://wmts.datafordeler.dk/DKskaermkort/topo_skaermkort_daempet/1.0.0/wmts?apikey=…`; downloads via download.kortforsyningen.dk | Paths, water, landuse, buildings | CC BY 4.0 | Yes — Base map context |
| OpenStreetMap (Overpass/QuickOSM; JOSM for editing) | Base features around the course; golf tagging schema `leisure=golf_course`, `golf=hole` (tee→green line), `golf=green|tee|bunker` (wiki.openstreetmap.org) | ODbL 1.0 (attribution + share-alike for databases) | Yes — Base layer; **no `golf=hole` routing for City Golf Copenhagen exists in OSM** (consistent with the repo premise; UNVERIFIED at raw-object level) — must be digitized |
| Copernicus Sentinel-2 | 10/20/60 m imagery | Free, full and open (Reg. (EU) 1159/2013; CC BY 4.0 mapping) | Yes — lawful but too coarse for holes — context only |
| Facilitetsdatabasen (Idrættens Analyseinstitut) — idan.dk, Excel downloads, API by request | Facility register incl. "golfhuller" sub-features; open with mandatory source credit (not a formal CC license) | Attribution-based Danish terms | Yes — Facility coordinates; hole-level content for this course UNVERIFIED |
| Københavns Kommune open data (data.kk.dk) | Sports-facility datasets; often CC BY 4.0/CC0 | CC BY 4.0/CC0 | Yes — context |
| DGU/GolfBox | Course rating, slope, hole lengths — **no open download** | proprietary | No — reference only |
| citygolf.dk maps/scorecard, hole19 etc. | Proprietary course maps | all rights reserved | No — do not copy |

## Recommended desktop workflow (QGIS, EPSG:25832)

1. New QGIS project in EPSG:25832 (matches ortho/DHM). Add the Dataforsyningen
   plugin (docs.dataforsyningen.dk/qgis-plugin) or WMS/WMTS connections: ortofoto
   WMTS (12.5 cm), skærmkort WMTS, DHM hillshade WMS; optional skråfoto STAC.
2. QuickOSM/Overpass extract over the bbox → base features (highways, water,
   landuse, existing leisure).
3. On the ortho, digitize: course outline (`leisure=golf_course`), per-hole
   tee→green lines (`golf=hole`), greens/tees/bunkers, water hazards, paths;
   measure hole lengths with the QGIS measure tool; sanity-check against the
   public par-33 (lengths are not open data — DGU/GolfBox only).
4. Export GeoJSON (EPSG:4326) / GeoPackage → transform into the supported
   `shotwise-course-geometry` **v1** course file (see
   [docs/caddie-course-format.md](caddie-course-format.md)): `holes[].id`
   (unique; `status: "mapped"` holes must declare exactly one route, one target
   green and at least one tee via `associations`), geometry in top-level
   `features` (route lines, tee/green polygons, hazards), `coordinates` as
   EPSG:25832/32632 metres or WGS84 lon/lat with a declared origin, and a
   `source` block carrying provider, snapshot time, attribution and licence
   (CC BY 4.0 for the ortho, ODbL if any OSM-derived geometry is kept,
   `localOnly: true`). Do NOT emit ad-hoc `holes: [{n, tee, green, route,
   length_m}]` shapes — the Lab loader (`app/src/domain/caddie/course.ts`)
   rejects them.
5. Keep attribution: "Indeholder data fra Klimadatastyrelsen og GeoDanmark,
   Skærmkort/Ortofoto, CC BY 4.0 — dataforsyningen.dk" + "© OpenStreetMap
   contributors, ODbL". Optionally contribute digitized holes back to OSM via JOSM
   (ODbL share-alike).

## Explicit gaps

- No open dataset contains the 9-hole routing/geometry; it must be digitized from
  12.5 cm ortho — tee/green positions and routing are interpretation, not
  authoritative geometry.
- Par, hole lengths, slope, course rating: DGU/GolfBox only (no open download)
  or proprietary scorecards — cite as reference, never copy.
- Datafordeler web services require a free account/API key.
- OSM-derived geometry carries ODbL share-alike if redistributed as a database.
