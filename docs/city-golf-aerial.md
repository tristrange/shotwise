# City Golf Copenhagen — aerial imagery research and local candidate tool (Track D)

Research and implementation date: **2026-12-14** (all URLs below retrieved and
verified against primary sources that day). Scope owned by this change: new
`tools/city-golf/` and this document only. Context:
[caddie-geodata-dk.md](caddie-geodata-dk.md),
[caddie-city-golf.md](caddie-city-golf.md),
[ADR-0009](adr/0009-caddie-prediction-and-geometry.md). No hosted DB, no PR, no
push; raw imagery and tool outputs are kept **outside the git checkout**
(default private dir: sibling of the repo root, `city-golf-private/`, override
with `CITY_GOLF_PRIVATE_DIR`); `tools/city-golf/paths.py` refuses any output
path inside the repo. No paid services were used and no vendor or course
operator was contacted. No credentials exist in this environment, so no
account was created; the exact remaining free setup is in §5.

Pilot area: City Golf Copenhagen, Center Boulevard 4, DK-2300 København S
(≈ 55.6394, 12.5748); search bbox WGS84 12.566–12.584 E, 55.632–55.647 N =
EPSG:25832 ≈ 724373.92–725592.20 E, 6170892.10–6172618.68 N.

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
other catalogued endpoints. Recorded by `tools/city-golf/services.py probe`
(report: `city-golf-private/probe-report.json`, outside git):

| Request (no apikey/token) | HTTP |
|---|---|
| `wms.datafordeler.dk/GeoDanmarkOrto/orto_foraar/1.0.0/WMS?service=WMS&request=GetCapabilities` | **401** (empty body) |
| same WMS, `REQUEST=GetMap` 64×64 px EPSG:25832 over the pilot area, `LAYERS=orto_foraar` | **401** |
| `wmts.datafordeler.dk/GeoDanmarkOrto/orto_foraar_wmts/1.0.0/WMTS?service=WMTS&request=GetCapabilities` | **401** |
| `wms.datafordeler.dk/DHMNedboer/dhm/…GetCapabilities`, `DHM2023/dhm2023/…`, `DHMSkyggekort/…` WMTS | **401** each |
| `api.dataforsyningen.dk/rest/skraafoto_api/v1.0` (STAC root, no token) | **401** "Unauthorized" |
| `wms.datafordeler.dk/` root | **401** |

Conclusion: **no official Danish imagery feature group is anonymously
accessible anymore**; a free key/token (§2) is mandatory. Therefore the
detection pipeline is tested on **synthetic imagery** (§4), and real-imagery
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
- Attribution string used by the tool (`pilot_config.ATTRIBUTION_ORTHO`):
  "Indeholder data fra GeoDanmark Ortofoto og Danmarks Højdemodel,
  Klimadatastyrelsen (Dataforsyningen/Datafordeleren), licens CC BY 4.0 -
  https://dataforsyningen.dk/terms - https://datafordeler.dk".
  Skråfoto variant in `pilot_config.ATTRIBUTION_SKRAAFOTO`.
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
   `uv run --python 3.13 tools/city-golf/pipeline.py fetch --bbox 724373.92,6170892.10,725592.20,6172618.68 --res 0.125 --out-dir /path/to/city-golf-private/run`
   or — preferred for CV, because it delivers the NIR band — the 1×1 km
   GeoTIFF fildownload tiles (`GeoDKO12,5cm`) covering EPSG:25832 km squares
   724000/6171000 and 725000/6172000 via the Datafordeler REST API with the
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
raises ValueError). Tool SHA-256 (2026-12-14, files as committed):

| File | SHA-256 |
|---|---|
| tools/city-golf/README.md | 57fb529a35637d8d75727679dd62c09ceda06e2b82f4aa9dffff43a284957c78 |
| tools/city-golf/pilot_config.py | e01c2de262e4813be7d4e5f8ad24e90f89ea5132d27cbd036b521145d7961432 |
| tools/city-golf/paths.py | b0d984da93ad93a6791299a063f96050a8fe60ce7a9815979233155d3efaca22 |
| tools/city-golf/services.py | fb2b3039e6c1fe380eec1a05687e12bad1b338ec92e9a608361abf36d2e3151c |
| tools/city-golf/fetch_wms.py | 593fda7eb7e59177b4d370a6584175558395c626a4f79a18a1ad9b6af4e640e8 |
| tools/city-golf/detect.py | e1319bda0c56fea2b218b697ff24426ef430a9662c41700ab91846b9353b7f3d |
| tools/city-golf/pipeline.py | 99cab3834103de6f0a4b52b73c49f1dd1b91a5c371cb814c218a0eb3767f4b6c |
| tools/city-golf/tests/make_synthetic.py | 1a906c2b1f0857090748798acd2d19a9e4e67451c4724c256b8c855217501ea2 |
| tools/city-golf/tests/test_pipeline.py | df57f23d44bea13fc480db26824152d64240bcdd217865dd1dd82e24c0970135 |

## 7. Results and verification (2026-12-14)

- Unit tests on synthetic imagery (known ground truth): **13/13 pass**
  (`uv run --python 3.13 tools/city-golf/tests/test_pipeline.py`). Detected on
  the synthetic scene: 2 greens, 1 fairway, 2 bunkers, 1 water pond with
  IoU ≥ 0.4–0.5+ against ground truth; plain-rough control image yields **zero**
  candidates (false-positive guard); output is deterministic (identical
  GeoJSON bytes across runs); every feature carries `status: "candidate"` /
  `verification: "unverified"` and WGS84 coordinates in Denmark; the privacy
  guard raises on in-repo outputs; the fetcher refuses to run without
  `DATAFORDELER_APIKEY` and redacts keys in manifests.
- End-to-end demo run (`pipeline.py demo`, synthetic scene, outputs in
  `/tmp/city-golf-private/demo/`, outside git): counts
  `{green: 2, fairway: 1, bunker: 2, water: 1}`; report SHA-256 checks —
  `candidates.geojson` `c7834d67c5accfe4dfbf164bca32780ba3a82be77aa5ae915f45d036ca88c1a0`,
  `overlay.png` `e34705187656198e21d8fad780e46bbc42b29f272d011507699b6002c051a7b3`,
  `report.json` `18b211f80e532ea78175309fd253029b221a3d64050ca72301cc1aa618ca9ab8`;
  live probe report (`city-golf-private/probe-report.json`): all catalogued
  endpoints **401** without credentials (§3).
- No real imagery was fetched (no credentials available; §3), so **no
  detection result on the actual pilot area exists yet**.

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
- No account was created and no credentials were handled in this environment;
  the exact remaining setup is §5. No hosted DB, no PR, no push; this change
  touches only `tools/city-golf/` and this document.
