# City Golf Copenhagen — aerial imagery research and local candidate tool (Track D)

Checked 2026-12-14. See the [earlier investigation](caddie-city-golf.md) and [ADR 0009](adr/0009-caddie-prediction-and-geometry.md). Keep all inputs and outputs outside git. The default 128 m test square (724700,6171600,724828,6171728 in EPSG:25832) covers an unassociated green in the local context extract, [way 518692711](https://www.openstreetmap.org/way/518692711) © OpenStreetMap contributors. This locates a feature group only. Ownership, hole and routing are unknown.

Pilot area: City Golf Copenhagen, Center Boulevard 4, DK-2300 København S
(≈ 55.6394, 12.5748); search bbox WGS84 12.566–12.584 E, 55.632–55.647 N =
EPSG:25832 ≈ 724373.92–725592.20 E, 6170892.10–6172618.68 N.

## C3.3 · Real pilot, 16 December 2026

**Local Lab only.** Five bounded GetMap images succeeded after the production key became active. The [official WMS catalogue](https://datafordeler.dk/dataoversigt/geodanmark-ortofoto/ortofoto-foraar-wms/) and authenticated capabilities identified spring 2025 as the latest listed year. Exact flight dates are unknown. The [KDS terms](https://datafordeler.dk/vejledning/brugervilkaar/kds-geografiske-data/) expressly include GeoDanmark Ortofoto and permit adaptation with attribution under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Credit Klimadatastyrelsen and GeoDanmark, retain links and identify classification and manual edits. Keep the redacted manifest with the original PNG, hash, projected bounds, dimensions and acquisition time. The snapshot time records retrieval, not flight time.

The initial 128 m square matched the unassociated central green, water to its west, flanking bunkers and two clipped neighbouring greens. It cannot establish the course or hole. Two 0.5 m context views located the range, road, canal and adjacent courses. Two overlapping 0.125 m views covered the eastern green and then the full approach. The selected approach extent was 724360,6171752,724616,6171944 in EPSG:25832. No OSM polygons or proprietary map imagery enter the local Lab file.

### What detection got right and wrong

The synthetic HSV thresholds returned **zero features** on both detailed test areas. The spring turf is pale, sand is nearly neutral and the pond is dark brown. The fallback assumes blue water. A local colour sample and connected region growing worked better. Seven prompts on the initial tile yielded three green regions, three sand regions and one open-water patch. Two green outlines run into the east crop and the shore is incomplete. On the approach tile five prompts yielded the target green, both nearby bunkers and two open-water patches. No obvious wrong class among these chosen patches. This is a visual check of prompted positives, without a measured false-positive rate or recall. Unprompted areas are not surveyed.

The green contour leaked into the southeast fringe and had notches. Review replaced it along the visible mowing transition. Both bunker outlines were usable. Dark pixels missed the entire vegetated arm across the line of play. The separate v1 file keeps only visible open water as water and gives the surrounding basin an unknown surface with cutouts for those patches. No distinct fairway edge could be confirmed on this par 3. Uncovered turf, rules, OB and penalty boundaries remain unknown. Unknown landings can dominate the demonstration.

### Identity and scope

The [official scorecard](https://citygolf.dk/forside/banen/scorekort/) identifies the ninth as the closing par 3. Its position relative to the distinctive hooked pond, canal, preceding green and two greenside bunkers matches the wider orthophoto. The visible rectangular mat gives a 129.1 m eastward line to the estimated green centre. The scorecard lists 146, 124, 124 and 89 m. No tee colour, current markers or pin are inferred. This is a desk-reviewed simulation starting point. Keep overall verification unverified. No field inspection or human sign-off is claimed.

The separate private course passes the v1 parser and surface checks. In the development Lab, open **Local course file**, choose the reviewed JSON and inspect **Map target & source**. Only 9 has a route. The optional Playwright check uses `CADDIE_CITY_PILOT` set to the absolute path of this file. Simulated shots remain synthetic. Neither the file nor the imagery goes into Pages.

### Repeatable review

1. Preserve the source and create a private JSON prompt file with `sha256` of the PNG, `bbox` as four projected numbers, `crs` equal to `EPSG:25832` and `seeds` as one to 64 arrays of class, column, row and RGB Euclidean tolerance. Pixels are zero-based from the upper left. Add `--seeds /private/path/prompts.json` to the detect command below. This mode grows only connected patches containing a prompt. It uses smoothed RGB, not NIR. Prompts are tied to the exact raster and extent. Start with an interior point and check the outline before increasing tolerance.
2. Keep the PNG overlay, PGW and PRJ together. In QGIS assign EPSG:25832 to the raster if prompted and open the WGS84 GeoJSON. [QGIS editing](https://docs.qgis.org/3.44/en/docs/user_manual/working_with_vector/editing_geometry_attributes.html) supplies snapping, reshape, vertex editing and capture. Save a separate projected GeoPackage for review. Keep candidate IDs, source hash, decision, corrected type, hole evidence, reviewer and date. Reject edge fragments or retrieve a complete view. Draw missing boundaries only where visible. Check validity and overlaps. A custom editor is unnecessary.
3. Recheck the separate [v1 course](caddie-course-format.md) through the Lab loader. Confirm the selected route starts at a reviewed tee and ends inside the target green. Check unknown landings and every unmapped selection. A valid ring alone cannot establish feature identity.
4. For the other eight, test 8 and 1 against the shared landmarks first, then the shorter 4, 6 and 7 before 2, 3 and 5. Compare the sequence, neighbouring greens, scorecard distances and independent visible tee evidence. Require review of the entire landing area before promotion. Mixed vegetation, clipped outlines and varying turf prevented reliable unattended expansion in this pilot. Leave unsupported holes unmapped.

The sections below record the initial investigation before authentication.

## 1. Current official Danish imagery endpoints (primary sources, verified 2026-12-14)

The agency branding has changed since the earlier research note: the services
are now operated under **Klimadatastyrelsen** ("DMI, Kort og Grunddata") and
the catalogue moved to **datafordeler.dk** ("Den moderniserede Datafordeler",
rolled out from 1 April 2026). All geodata services require **API-key or
OAuth**; anonymous requests return HTTP 401 (§3).

| Feature group | Endpoint (key appended as `?apikey=…`) | Format / CRS | Source page |
|---|---|---|---|
| Ortofoto forår WMS (2025 vintage; annual Mar 1–May 1; standard 15 cm GSD resampled to **12.5 cm** pixel, some communes 10 cm; 4-channel **RGBNir** 32-bit, UTM32_ETRS89/DVR90 **EPSG:25832**) | `https://wms.datafordeler.dk/GeoDanmarkOrto/orto_foraar/1.0.0/WMS?apikey=…`, layer `orto_foraar`, GetMap e.g. `…&VERSION=1.3.0&REQUEST=GetMap&BBOX=minx,miny,maxx,maxy&CRS=EPSG:25832&WIDTH=…&HEIGHT=…&FORMAT=image/png&LAYERS=orto_foraar` | PNG/JPEG, EPSG:25832 | https://datafordeler.dk/dataoversigt/geodanmark-ortofoto/ortofoto-foraar-wms/ |
| Ortofoto forår WMTS (tiled, ~10× faster) | `https://wmts.datafordeler.dk/GeoDanmarkOrto/orto_foraar_wmts/1.0.0/WMTS?apikey=…`, layer `orto_foraar_wmts` | JPEG | https://datafordeler.dk/dataoversigt/geodanmark-ortofoto/ortofoto-foraar-wmts/ (Web-Mercator variant also listed) |
| Ortofoto fildownload (raster) — **best for local CV**: datasets `GeoDKO10cm` / `GeoDKO12,5cm`, **1×1 km GeoTIFF tiles** on DDQN, via Datafordeler REST API | REST API; needs user + IT-system + API key | GeoTIFF (RGBNir) | https://datafordeler.dk/dataoversigt/geodanmark-ortofoto/geodanmark-ortofoto-fildownload-raster/ |
| DHM WMS (current height model; Terræn/Overflade/Højdekurver + skyggekort/hillshade) | `https://wms.datafordeler.dk/DHMNedboer/dhm/1.0.0/WMS?apikey=…`, e.g. layer `dhm_overflade_skyggekort` | PNG/JPEG, EPSG:25832 | https://datafordeler.dk/dataoversigt/danmarks-hoejdemodel-dhm/dhm-wms/ |
| DHM 2023 historik WMS (2019–2023 archive) | `https://wms.datafordeler.dk/DHM2023/dhm2023/1.0.0/WMS?apikey=…`, layer `dhm2023` | PNG/JPEG | https://datafordeler.dk/dataoversigt/danmarks-hoejdemodel-historisk-dhm/dhm-2023-historik-wms/ |
| Overflade skyggekort WMTS (hillshade) | `https://wmts.datafordeler.dk/DHMSkyggekort/dhm_overflade_skyggekort/1.0.0/WMTS?apikey=…` | JPEG | https://datafordeler.dk/dataoversigt/danmarks-hoejdemodel-dhm/overflade-skyggekort-wmts/ |
| Skråfoto (oblique; vintages 2017/2019/2021/2023/**2025**, next flight 2027; 5 images per position; ~5 m direct, ~0.5 m aerotriangulated accuracy) | STAC API v2 `https://api.dataforsyningen.dk/rest/skraafoto_api/v1.0` (`token` header; collections `skraafotos2017`…`skraafotos2025`); images as COG via `https://cdn.dataforsyningen.dk/skraafoto_server`; viewer https://skraafoto.dataforsyningen.dk | STAC/COG | https://dataforsyningen.dk/data/skrfoto · https://docs.dataforsyningen.dk/skraafoto · https://github.com/SDFIdk/skraafoto_stac_public/blob/main/dokumentation.md |

Note vs. the earlier note in [caddie-geodata-dk.md](caddie-geodata-dk.md): the
DHM service path changed from `DHM2023/dhm2023` (historik, still live) to
`DHMNedboer/dhm` for the current model; the ortofoto WMS/WMTS paths are
unchanged. Exact layer lists should be confirmed from GetCapabilities once a
key is in place.

## 2. Authentication

All Datafordeler geodata services (WMS/WMTS/WCS, REST fildownload, GraphQL,
WFS) and the Skråfoto STAC API require a key/token. Free account (no cost for
the CC BY 4.0 "frie geografiske data"):

1. Go to **https://portal.datafordeler.dk/** and create a user with **e-mail +
   password or MitID**. Production and test are separate environments — create
   the user in each environment you need.
2. Log in to **Datafordeler Administration**, create an **IT-system**, then
   under it an **API key** (or OAuth shared secret).
3. Use the key as `?apikey=<key>` on WMS/WMTS URLs, for the REST fildownload
   API, or as the `token` header for the Skråfoto STAC API.

Guides (primary): https://datafordeler.dk/vejledning/brugeradgang/brugeroprettelse/
and https://datafordeler.dk/media/jajckqtc/guide-til-brugeroprettelse-paa-datafordeler-administration.pdf ;
https://portal.datafordeler.dk/ .
This repo never stores the key: `fetch_wms.py` reads only the
`DATAFORDELER_APIKEY` env var and redacts it (`<redacted>`) in manifests.

## 3. No-credential attempt (lawful) — result

On 2026-12-14, from this environment, one feature group was probed **without
any credentials** (plain anonymous GETs; no auth bypass, no key guessing, no
imagery downloaded): the **GeoDanmarkOrto ortofoto-forår** group plus the
other catalogued endpoints. Capability checks recorded by `tools/city-golf/services.py probe`
(report: `city-golf-private/probe-report.json`, outside git):

| Request (no apikey/token) | HTTP |
|---|---|
| `wms.datafordeler.dk/GeoDanmarkOrto/orto_foraar/1.0.0/WMS?service=WMS&request=GetCapabilities` | **401** (empty body) |
| same WMS, `REQUEST=GetMap` 64×64 px EPSG:25832 over the pilot area, `LAYERS=orto_foraar` | **401** |
| `wmts.datafordeler.dk/GeoDanmarkOrto/orto_foraar_wmts/1.0.0/WMTS?service=WMTS&request=GetCapabilities` | **401** |
| `wms.datafordeler.dk/DHMNedboer/dhm/…GetCapabilities`, `DHM2023/dhm2023/…`, `DHMSkyggekort/…` WMTS | **401** each |
| `api.dataforsyningen.dk/rest/skraafoto_api/v1.0` (STAC root, no token) | **401** "Unauthorized" |
| `wms.datafordeler.dk/` root | **401** |

Conclusion: **the tested endpoints rejected anonymous access**; a free key/token (§2) is mandatory. Therefore the
detection pipeline is tested on **synthetic imagery** (§7), and real-imagery
runs remain a documented, reproducible next step once a key exists.

## 4. Attribution and derivative permission (verified)

- Data owner for ortofoto/DHM/skråfoto: **Klimadatastyrelsen / GeoDanmark**,
  distributed via Dataforsyningen/Datafordeleren under **CC BY 4.0**
  (Creative Commons Attribution 4.0 International,
  https://creativecommons.org/licenses/by/4.0/ ).
  https://dataforsyningen.dk/terms states for these data: "Du må frit: Dele -
  kopiere og videredistribuere … også kommercielle. Tilpasse - remixe, ændre og
  bygge videre …" — i.e. **sharing, adaptation/derivatives and commercial use
  are allowed with attribution**; CC BY 4.0 has **no share-alike** obligation,
  but changes must be indicated and the source credited.
- GeoDanmark grunddata terms (https://www.geodanmark.dk/home/vejledninger/vilkaar-for-data-anvendelse/
  and the PDF "Vilkår for brug af frie geografiske data (GeoDanmark grunddata)"
  at dataforsyningen.dk/asset/PDF/rettigheder_vilkaar/) grant a "verdenomspændende,
  gratis, ikke-eksklusiv, og i øvrigt ubegrænset brugsret" under CC BY 4.0.
- Use [@geodanmark](https://www.geodanmark.dk/home/vejledninger/vilkaar-for-data-anvendelse/), credit GeoDanmark Ortofoto and Klimadatastyrelsen, link CC BY 4.0, identify Shotwise image classification and retain the acquisition manifest. Restrict real inputs to this source. Synthetic output has no imagery licence claim.
- Consequence respected here: derived candidate geometry may be produced and
  kept under CC BY 4.0 with attribution, but **raw imagery stays private
  outside git** (repo hygiene, not a licence requirement), and candidate
  outputs are not asserted as authoritative.

## 5. Remaining precise free-account setup (not done here — no credentials in this environment)

1. https://portal.datafordeler.dk/ → create user (e-mail/password or MitID) in
   the **Production** environment.
2. Datafordeler Administration → create **IT-system** → create **API key**.
   Free for the CC BY 4.0 services; no application/approval needed for these.
3. `export DATAFORDELER_APIKEY=<key>` (session-local; never commit).
4. Fetch the pilot area, either tiled WMS:
   `uv run --python 3.13 tools/city-golf/pipeline.py fetch --bbox 724700,6171600,724828,6171728 --res 0.125 --out-dir /path/to/city-golf-private/run`
   or — preferred for CV, because it delivers the NIR band — the 1×1 km
   GeoTIFF fildownload tiles (`GeoDKO12,5cm`) covering EPSG:25832 km square
   724000/6171000 via the Datafordeler REST API with the
   same API key.
5. Run detection: `uv run --python 3.13 tools/city-golf/pipeline.py detect --rgb <tile> [--nir <band>] --bbox <tile bbox> --crs EPSG:25832 --out-dir <private run dir>`.
6. For oblique context: obtain a token via dataforsyningen.dk registration and
   query `https://api.dataforsyningen.dk/rest/skraafoto_api/v1.0/search`
   (POST, `token` header, `collections: ["skraafotos2025"]`, bbox around
   12.5748, 55.6394).

## 6. Implementation — `tools/city-golf/`

Reproducible, deterministic, classical CV (no ML model, no hosted anything):
HSV / NDWI threshold families for green / fairway / bunker / water → binary
morphology (open/close) → run-based connected-component labeling → min/max
area filters (m²) → Moore boundary tracing → Douglas-Peucker → WGS84 GeoJSON
plus a review overlay PNG. Every feature is emitted with `status: "candidate"`,
`verification: "unverified"` — **no hole routing, no tee/green association, no
authoritative geometry**; per ADR-0009 unknowns stay unknown. Commands:
`pipeline.py probe | fetch | detect | demo`, `services.py probe`,
`fetch_wms.py fetch`, `detect.py detect`; tests:
`uv run --python 3.13 tools/city-golf/tests/test_pipeline.py`.
All outputs go through `paths.ensure_outside_repo()` (refuses writes inside the
checkout — verified live: `detect --out tools/city-golf/candidates.geojson`
raises ValueError).

## 7. Results and verification (2026-12-14)

- All 14 synthetic tests passed. The demo located two greens, a fairway, two bunkers and water. Plain rough produced no candidates. The shape score is a heuristic, with no calibrated probability. Outputs include source hashes and are for manual review only. That version did not check topology. The current detector checks candidate rings and the Lab independently validates course surfaces.
- The initial run used synthetic imagery. See C3.3 above for the subsequent authenticated review.

## 8. Limitations and open constraints (remain unknown — not fabricated)

- Thresholds in `pilot_config.DETECT_PARAMS` are starting values tuned only on
  synthetic colors; they must be tuned on the 2025 forår ortho and reviewed by
  a human (semi-automatic by design). Season (Mar–May, leaf-off), shadows,
  wetness and mowing patterns will shift HSV/NDWI responses.
- WMS/WMTS GetMap returns RGB(A) JPEG/PNG; the **NIR band** reliably comes
  from the GeoTIFF fildownload — the water detector uses NDWI when NIR is
  present and a blue-dominant fallback otherwise (both tested).
- Candidates are pixel-level polygons at 12.5/10 cm GSD: suitable to *locate*
  features for human digitizing, **not** authoritative geometry. No hole
  routing, tee/green association, OB or penalty status is produced or
  implied; City Golf holes remain `unmapped` until lawfully supplemented
  ([caddie-city-golf.md](caddie-city-golf.md)). Any future use must respect
  CC BY 4.0 attribution (§4) and keep raw imagery private outside git.
- Skråfoto accuracy (~5 m direct / ~0.5 m aerotriangulated) is context only.
- DHM hillshade can later disambiguate bunkers/greens by local relief; not yet
  wired in (endpoint verified, key required).
