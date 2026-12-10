# City Golf Copenhagen — targeted geometry audit

Checked 10 December 2026 against the checksum-pinned [Denmark extract](caddie-mapping.md#six-courses-checked) (`denmark-261208.osm.pbf`, MD5 `d8accf51f5bdf828af458d4b33667484`, SHA-256 `2f212d5d4e86b86d17624980733e9d7aa1beb3abf3ad1c8b4829b50824a8c84c`, replication `2026-12-08T21:21:32Z`, sequence 4995). The course is the nine-hole Pay & Play course at Center Boulevard 4, 2300 København S, adjacent to Copenhagen Driving Range (Ron Kirby design). It is **not** the Royal Golf Center Course championship course sharing the site, nor Copenhagen Golf Center in Vallensbæk or Københavns Golf Klub in Dyrehaven. Raw audit artifacts stay outside the checkout (local pilot directory); this page records findings and verification only.

## Headline finding

**The pinned OSM extract contains no mapped routing for City Golf Copenhagen.** No `leisure=golf_course` outline is tagged for it, no `golf=hole` route lines exist in the area, and no OSM object anywhere in Denmark is named "City Golf" or "Copenhagen Driving Range". The whole site is covered by the **Royal Golf Center Course** outline (OSM relation [85223330](https://www.openstreetmap.org/relation/85223330) / way [42611665](https://www.openstreetmap.org/way/42611665), bounds ≈ lon 12.5536–12.5752, lat 55.6300–55.6411), which also contains the driving range (relation [51362396](https://www.openstreetmap.org/relation/51362396) / way [25681198](https://www.openstreetmap.org/way/25681198)) and the clubhouse (relation [354416974](https://www.openstreetmap.org/relation/354416974) / way [177208487](https://www.openstreetmap.org/way/177208487)). All 8 `golf=hole` routes in the surrounding box belong to Royal (refs 15–18 plus four unreferenced), all inside that outline; 7 of 8 have tee/green endpoint matches within 10 m (way [1310457789](https://www.openstreetmap.org/way/1310457789) has none). No `golf=out_of_bounds` feature lies within 40 m of the Royal outline, and nothing golf-tagged is mapped east of Center Boulevard.

## Per-hole mapping completeness

| Hole | Par (official) | SI | Black-tee length | OSM route | OSM tee | OSM green | Completeness |
| ---: | ---: | ---: | ---: | --- | --- | --- | --- |
| 1 | 4 | 9 | 268 yd ≈ 245 m | none | none | none | scorecard metadata only |
| 2 | 4 | 2 | 251 yd ≈ 230 m | none | none | none | scorecard metadata only |
| 3 | 4 | 7 | 307 yd ≈ 281 m | none | none | none | scorecard metadata only |
| 4 | 3 | 4 | 141 yd ≈ 129 m | none | none | none | scorecard metadata only |
| 5 | 4 | 6 | 257 yd ≈ 235 m | none | none | none | scorecard metadata only |
| 6 | 3 | 3 | 161 yd ≈ 147 m | none | none | none | scorecard metadata only |
| 7 | 3 | 8 | 167 yd ≈ 153 m | none | none | none | scorecard metadata only |
| 8 | 5 | 1 | 510 yd ≈ 466 m | none | none | none | scorecard metadata only |
| 9 | 3 | 5 | 160 yd ≈ 146 m | none | none | none | scorecard metadata only |

**0 of 9 holes have reliably identifiable route/tee/green geometry in the extract.** Within a declared 250 m area around the driving range, 40 OSM features are mapped (19 bunkers, 7 fairways, 4 greens, 4 tees, 4 water of which 2 are tagged `water_hazard`, plus the clubhouse and driving range as context), but their attribution is ambiguous: they may belong to Royal holes 9/10/18, the range's practice greens, or City Golf. They are packaged unassociated with `verification: unknown` — never asserted as City Golf holes.

## Cross-check against official course information

- Official site: 9-hole Pay & Play, Ron Kirby; tee totals **Sort 2031 m** (Hcp ≤ 15), **Guld 1797 m** (≤ 20), **Sølv 1770 m** (≤ 36), **Bronze 1475 m** (≤ 54); always summer greens when weather allows. [citygolf.dk](https://citygolf.dk/forside/banen/banens-karakter-og-vision/) · [scorekort page](https://citygolf.dk/forside/banen/scorekort/) · [cphdrivingrange.dk/try-real-golf](https://www.cphdrivingrange.dk/try-real-golf) (Center Boulevard 4).
- Public scorecard facts (Offcourse; GolfPass lists the same course as "Royal Golf Club – City Golf Copenhagen Course", par 33, 2031 m; Greenfeed par 66): pars **4,4,4,3,4,3,3,5,3 = 33 out / 66 total**; tee rows 2222 / 1967 / 1938 / 1613 yd. Converting at 0.9144 m/yd gives 2031.8 / 1798.7 / 1772.3 / 1474.8 m — consistent with the official metric totals within rounding, so hole identification, par and tee distances agree across sources. Per-hole lengths above are the black-tee row converted to metres.
- Hole identification could not be cross-checked against OSM route lengths because no routes exist; that check is a limitation, not a pass.
- Scorecard facts (par, lengths, handicap) are used for cross-checking and bundle metadata only. No proprietary course map or layout image was copied.

## Local bundle

Generated with the generalized extractor (kept outside the checkout, e.g. `…/shotwise-caddie-pilot/city-golf-copenhagen.json`, 47 kB):

```sh
uv run --python 3.13 app/scripts/audit-caddie-osm.py /path/to/denmark-261208.osm.pbf \
  --course-out /path/to/local/city-golf-copenhagen.json \
  --area 12.57194,55.64016,250 \
  --course-id city-golf-copenhagen --course-name "City Golf Copenhagen" \
  --holes none --declared-holes 1-9 \
  --par 1=4,2=4,3=4,4=3,5=4,6=3,7=3,8=5,9=3
```

The bundle declares all nine holes with `status: "unmapped"` (number and par from the scorecard, recorded in the verification notes), 40 context features with OSM IDs and no hole associations, `boundary.status: "unknown"` (no polygon — the only mapped outline belongs to Royal), and full ODbL source metadata with extract checksums. It loads through the strict v1 loader (`parseCourseGeometryText` + `coursePilot`): 9 unmapped holes, 40 surfaces, 0 associations. The Lab lists the nine holes as "unmapped in extract", shows the mapped context, and withholds strategy comparison because no mapped hole exists. Nothing was fabricated to fill the gap.

## Lawful ways to supplement the missing geometry

1. **Operator permission**: ask Copenhagen Driving Range A/S / Royal Golf Club reception for permission to use their published course map or a surveyed GIS file. Do not copy proprietary maps without permission.
2. **OpenStreetMap contribution**: map the missing holes in OSM from licensed aerial imagery plus an on-site survey (lawful under OSM contributor terms and imagery permissions), then re-extract from a newer dated Geofabrik file with checksums.
3. **Public scorecards** (citygolf.dk, DGU bookgolf, Offcourse/GolfPass/Greenfeed facts) for par, lengths and handicap cross-checks only — facts, not layout geometry.
4. **Field verification**: a documented GPS walk recording tees, greens, fairways, bunkers, water and the actual playing boundary, attributed and dated, then packaged with `status` upgraded only per verified feature.

Until one of these lands, City Golf holes remain `unmapped` and any landing there classifies as **unknown** terrain — which the risk-aware optimizer now caps explicitly (see [ADR-0009](adr/0009-caddie-prediction-and-geometry.md)).

## Unresolved limitations and verification results

- OSM route/tee/green coverage for City Golf: **0/9 holes**. The 40 in-area features are attribution-ambiguous and stay `unknown`.
- Playing boundary/OB: unmapped; boundary status `unknown`. No tagged OOB within 40 m of the Royal outline.
- Water: 2 tagged `water_hazard` polygons and ordinary mapped water in the area; penalty status unresolved, as everywhere in the pilot.
- Verification: extract checksums match the published Geofabrik MD5/SHA-256; the legacy Furesø F4 bundle regenerates **byte-for-byte** from the same pinned extract with the generalized tooling; the City Golf bundle passes the strict loader and a headless-Chromium smoke test of the Lab (course + hole selection, unmapped-hole notice, context map). Unit suite 572/572, typecheck, lint and both builds pass; the Playwright e2e suite was not run (needs the local Supabase stack).
- Roadmap consequence: City Golf Copenhagen is the **primary pilot course** for planning, with Furesø F4 kept as the secondary mapped-geometry test fixture until City Golf geometry is lawfully supplemented. See [ROADMAP](ROADMAP.md#14-caddie-lab-and-pre-round-strategy).
