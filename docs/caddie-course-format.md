# Caddie course geometry v1

The Lab loads a vector JSON file locally. The format is `shotwise-course-geometry`, version `1`. Its source and licence travel with the file. The loader validates identifiers and coordinate axes, translates or projects points into local metres, and checks polygon topology. The map and first-landing evaluator share those projected rings.

| Field | Contract |
| --- | --- |
| `id`, `name`, `holes` | Course identifier and display name. Each hole has a unique ID and optional number and par. A hole also has a `status`: `mapped` (default) holes must declare exactly one route, one target green and at least one tee; `unmapped` holes are declared scorecard metadata whose geometry is unknown in the source extract and must not declare route/tee/green associations. |
| `coordinates` | Projected ETRS89 / UTM 32N (`EPSG:25832`) or WGS84 / UTM 32N (`EPSG:32632`) pairs are easting, northing in metres with a declared origin. WGS84 geographic pairs are longitude, latitude in degrees and use a local east/north tangent plane at the declared origin. All points stay within 10 km of the course origin. The F4 compass uses projected grid north. |
| `source` | Extract provider, snapshot time, source URL, attribution and licence name/URL, plus optional sequence and checksums. The dated snapshot identifies the extract. V1 declares `localOnly: true`. |
| `features` | A route line, tee points or areas, green, fairway, bunker, water, other surface or explicitly mapped OB. A polygon surface consists of parts with `outer` and optional `holes`. Outer and inner edges are included. Hole interiors are removed. Disjoint parts are a union. Optional source feature IDs and verification status travel with each feature. |
| `associations` | A hole has one route, one target green and one or more tee features. Additional associations can record nearby surfaces or verified relationships. A nearby feature can apply to another hole. |
| `boundary`, `verification` | Explicit boundary status, optional boundary polygon and provenance, and separate course verification status with notes and a date if verified. The facility outline is metadata. OB classification needs a separate verified surface. Conflicting primary surfaces and uncovered areas classify as unknown. |

## Reproduce the local Furesø F4 file

Use the [checksum-pinned Denmark extract](caddie-mapping.md#six-courses-checked) and run from the repo root. Keep the output outside the checkout.

```sh
uv run --python 3.13 app/scripts/audit-caddie-osm.py /path/to/denmark-261208.osm.pbf \
  --bundle /path/to/local/furesoe-f4.json \
  --proof /path/to/local/furesoe-f4-proof.html
```

## Multi-hole and area bundles

The same script generalizes to multiple holes and to courses without a mapped facility outline:

```sh
# Any facility outline by OSM id, all routed holes (or a ref subset):
uv run --python 3.13 app/scripts/audit-caddie-osm.py /path/to/denmark-261208.osm.pbf \
  --course-out /path/to/local/koebenhavns-18.json --facility 35977420 --holes all

# Furesø Farum loop only:
uv run --python 3.13 app/scripts/audit-caddie-osm.py /path/to/denmark-261208.osm.pbf \
  --course-out /path/to/local/furesoe-f9.json --facility 25477785 --holes F1,F2,F3,F4,F5,F6,F7,F8,F9

# City Golf Copenhagen: no mapped outline or routes, so an explicit area plus
# declared scorecard holes (see the audit report):
uv run --python 3.13 app/scripts/audit-caddie-osm.py /path/to/denmark-261208.osm.pbf \
  --course-out /path/to/local/city-golf-copenhagen.json \
  --area 12.57194,55.64016,250 --course-id city-golf-copenhagen \
  --course-name "City Golf Copenhagen" --holes none --declared-holes 1-9 \
  --par 1=4,2=4,3=4,4=3,5=4,6=3,7=3,8=5,9=3
```

`--course-out` adds `--facility ID` (outline way/relation) or `--area LON,LAT,RADIUS_M`, `--holes REFS|all|none`, `--declared-holes 1-9`, `--par ID=PAR,...` and `--corridor M`. Endpoint association stays spatial (tee/green within 10 m of the route ends); corridor features keep `nearby` status. `--par` values are scorecard metadata recorded in the verification notes, never geometry. Whole-facility dumps can exceed the v1 caps (512 features / 1,536 associations), so package per loop or per hole group; the loader rejects oversized files explicitly. The legacy `--bundle` F4 output is unchanged and still reproduces byte-for-byte from the pinned extract. [City Golf Copenhagen audit](caddie-city-golf.md).

Open `/caddie.html` on Shotwise's Vite dev server. Open **Local course file** under **Shot setup**, then choose the JSON. The Lab defaults to an approach position. **Hole view** shows the route, and **Landing area** zooms to the target. Map taps move the ball, target or aim according to the selected tool. Sliders also adjust the ball along the route, the target and aim.

The pilot file is about 61 kB. It retains the 331.9 m F4 route, its endpoint-associated tee and target green, and nearby features within a 65 m route corridor. The included polygons cover 7 bunkers, 4 fairway features, 2 greens, 2 water features and 11 tees. Only one tee and one green are spatially associated to the route endpoints. The other features can include neighbouring holes. Displayed water is physical mapped water, with penalty status unresolved. There is no verified OB surface. Other landing areas can be mapped fairway even when additional hazard coverage is unknown.

## Licensing and scope

The local bundle is built from OpenStreetMap data. Its metadata and map attribute OpenStreetMap contributors and link to ODbL 1.0. No commercial course guide is copied into the dataset. Treat redistributed bundles as ODbL-derived data and keep them separate from the app and player records. Before any public use that triggers ODbL §§4.4 and 4.6, review share-alike and make a machine-readable derivative or complete alterations available under the licence. Review attribution for any published maps or screenshots. This pilot keeps geometry files and real-course screenshots local. [OSM copyright](https://www.openstreetmap.org/copyright) · [OSMF attribution guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) · [ODbL legal text](https://opendatacommons.org/licenses/odbl/1-0/).

The facility audit provides 27 routed holes with matched tee and green endpoints at Furesø and 18 at Københavns Golf Klub. Packaging could reuse the converter with a facility and hole selector and batch validation. Furesø also needs per-loop IDs and cross-hole overlap review. Københavns Golf Klub has 57 mapped bunkers and one explicit water feature. Those counts only describe the extract. The larger effort is checking current course geometry, feature membership, nearby unmapped hazards and rules with the operators. Start with one additional hole per facility to measure that review effort before estimating full-course verification. [Facility audit](caddie-mapping.md).
