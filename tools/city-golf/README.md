# tools/city-golf — aerial candidate identification for City Golf Copenhagen

Local, reproducible, semi-automatic identification of **candidate**
green / fairway / bunker / water polygons for the City Golf Copenhagen pilot
area (Center Boulevard 4, DK-2300 København S), using classical computer
vision on official Danish open aerial imagery. Full evidence, licence and
limitations: [docs/city-golf-aerial.md](../../docs/city-golf-aerial.md). Context:
[docs/caddie-geodata-dk.md](../../docs/caddie-geodata-dk.md),
[docs/caddie-city-golf.md](../../docs/caddie-city-golf.md),
[ADR-0009](../../docs/adr/0009-caddie-prediction-and-geometry.md).

## What it does / does not do

- Emits **candidates only** (`status: "candidate"`, `verification:
  "unverified"`) as WGS84 GeoJSON + a georeferenced review overlay PNG. The
  overlay is written with an ESRI world file (`.pgw`) and a CRS sidecar
  (`.prj`, WKT) next to the image, and carries status/verification/provenance
  (source SHA-256)/licence/attribution as PNG text metadata, so it can be
  reviewed in any GIS and its non-authoritative status travels with it.
  Rings with invalid topology (unclosed, degenerate, self-intersecting) are
  **rejected before export** and listed in the run report. A human confirms
  or rejects each candidate. It never emits hole routing, tee/green
  association or authoritative geometry — unknowns stay unknown (ADR-0009).
- Imagery and all outputs are written **outside the git checkout** (default
  private dir: sibling of the repo root `city-golf-private/`, override with
  `CITY_GOLF_PRIVATE_DIR`). `paths.ensure_outside_repo()` refuses any output
  path inside the repo.
- No credentials are stored in the repo. The Datafordeler API key is read
  only from the `DATAFORDELER_APIKEY` env var and is redacted in manifests.
- No paid services, no vendor/operator contact, no hosted DB.

## Layout

| File | Purpose |
|---|---|
| `pilot_config.py` | Pilot bbox, verified service endpoints, licence/attribution, CV thresholds |
| `paths.py` | Private-output guard (refuses writes inside the git checkout) |
| `services.py` | Anonymous, lawful capability probe of the official endpoints (records HTTP status) |
| `fetch_wms.py` | WMS GetMap tile fetch with env-var key; writes imagery + redacted manifest |
| `detect.py` | Classical CV: HSV/NDWI thresholds → morphology → components → contours → ring validation → GeoJSON + georeferenced overlay (PNG + `.pgw` world file + `.prj` CRS sidecar) |
| `pipeline.py` | Orchestrator: `probe` / `fetch` / `detect` / `demo`, SHA-256 report per run |
| `tests/` | Synthetic-scene generator + unittest suite (no real imagery needed) |

## Run (from the repo root)

```sh
# tests (synthetic imagery; no credentials needed)
uv run --python 3.13 tools/city-golf/tests/test_pipeline.py

# anonymous probe of official endpoints (lawful, no credentials)
uv run --python 3.13 tools/city-golf/pipeline.py probe

# end-to-end demo on a synthetic scene
uv run --python 3.13 tools/city-golf/pipeline.py demo --out-dir /tmp/city-golf-demo

# real imagery, after free key setup (see docs/city-golf-aerial.md):
export DATAFORDELER_APIKEY=...        # never commit this
uv run --python 3.13 tools/city-golf/pipeline.py fetch \
    --bbox 724700,6171600,724828,6171728 --res 0.125 \
    --out-dir /path/to/private/dir
uv run --python 3.13 tools/city-golf/pipeline.py detect \
    --rgb /path/to/private/dir/imagery/ortofoto_foraar_wms/tile_00_00.png \
    --bbox 724700,6171600,724828,6171728 --crs EPSG:25832 --out-dir /path/to/private/run
```

Imagery licence: GeoDanmark Ortofoto / DHM / Skråfoto via
Dataforsyningen/Datafordeleren (Klimadatastyrelsen), **CC BY 4.0** — attribution
string in `pilot_config.ATTRIBUTION_ORTHO`. Derivatives allowed with
attribution; keep raw imagery and outputs private outside git.
