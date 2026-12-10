# /// script
# requires-python = ">=3.13"
# dependencies = ["osmium==4.3.2", "pyproj==3.8.0", "shapely==2.2.0"]
# ///
"""Audit Copenhagen-area facilities and extract local course bundles from a
local Geofabrik Denmark PBF.

Legacy single-hole mode (unchanged output):

    uv run --python 3.13 app/scripts/audit-caddie-osm.py denmark.osm.pbf \
      --bundle /tmp/furesoe-f4.json --proof /tmp/furesoe-f4.html

General multi-hole / multi-course mode:

    --course-out PATH        Write a shotwise-course-geometry bundle.
    --facility ID            Facility outline OSM way/relation id, or
    --area LON,LAT,RADIUS_M  an explicit search area (boundary stays unknown).
    --course-id / --course-name   Bundle identity (defaults from the outline).
    --holes REFS|all         Routed holes to package, by OSM route ref.
    --declared-holes LIST    Official hole ids (e.g. 1-9) to declare even when
                             no route is mapped; unmatched ones stay unmapped.
    --par ID=PAR,...         Scorecard par per hole id (metadata only, sourced
                             in the verification notes; never geometry).
    --corridor M             Feature corridor around the selected routes.
"""

import argparse
import hashlib
import json
from collections import Counter
from dataclasses import dataclass
from html import escape
from pathlib import Path

import osmium
from pyproj import Transformer
from shapely import Point, box, from_wkb, make_valid, transform
from shapely.errors import GEOSException
from shapely.geometry.base import BaseGeometry

FACILITIES = (35977420, 25477785, 26397001, 42611665, 257462494, 25316576)
FURESOE = 25477785
WATER = {"water_hazard", "lateral_water_hazard", "natural-water"}
SURFACES = {
    "fairway": ("#c7ddbd", "#8eaf82", "Fairway"),
    "tee": ("#77aa8c", "#396d56", "Tee"),
    "green": ("#85ba83", "#427b4c", "Green"),
    "bunker": ("#eee1bc", "#9d7e47", "Bunker"),
    "water_hazard": ("#9ac7d8", "#376b83", "Tagged water hazard"),
    "lateral_water_hazard": ("#9ac7d8", "#376b83", "Tagged lateral water hazard"),
    "natural-water": ("#c5dae0", "#6b8995", "Water, status unverified"),
}
# Mapped non-playing surfaces are packaged as "other" context features.
OTHER_KINDS = {"driving_range", "clubhouse", "practice", "path", "cartpath", "rough"}


@dataclass(frozen=True)
class Feature:
    osm_id: int
    kind: str
    geometry: BaseGeometry
    ref: str
    name: str
    osm_type: str


def feature_kind(tags):
    if tags.get("leisure") == "golf_course":
        return "course"
    golf = tags.get("golf")
    if golf in SURFACES or golf in {"hole", "out_of_bounds"} or golf in OTHER_KINDS:
        return golf
    if tags.get("natural") == "water" or tags.get("water"):
        return "natural-water"
    if tags.get("boundary") == "out_of_bounds":
        return "out_of_bounds"
    return None


def read_features(pbf):
    bounds = box(12.32, 55.57, 12.71, 55.94)
    project = Transformer.from_crs(4326, 25832, always_xy=True).transform
    factory = osmium.geom.WKBFactory()
    processor = osmium.FileProcessor(str(pbf)).with_locations().with_areas()
    processor.with_filter(
        osmium.filter.KeyFilter("leisure", "golf", "natural", "water", "boundary")
    )
    footprints, features = {}, []
    invalid = Counter()
    for obj in processor:
        kind = feature_kind(obj.tags)
        if kind is None:
            continue
        try:
            if obj.is_area():
                if kind == "out_of_bounds" and obj.from_way():
                    continue  # The tagged way supplies the same boundary.
                osm_id = obj.orig_id()
                osm_type = "way" if obj.from_way() else "relation"
                raw = factory.create_multipolygon(obj)
            elif obj.is_node():
                osm_type = "node"
                osm_id, raw = obj.id, factory.create_point(obj)
            elif obj.is_way() and (
                kind in {"hole", "out_of_bounds"} or not obj.is_closed()
            ):
                osm_type = "way"
                osm_id, raw = obj.id, factory.create_linestring(obj)
            else:
                continue
            geometry = from_wkb(bytes.fromhex(raw))
            if not geometry.is_valid:
                geometry = make_valid(geometry)
        except (osmium.InvalidLocationError, GEOSException, ValueError, RuntimeError):
            invalid[kind] += 1
            continue
        if not bounds.intersects(geometry):
            continue
        feature = Feature(
            osm_id,
            kind,
            transform(geometry, project, interleaved=False),
            obj.tags.get("ref", ""),
            obj.tags.get("name", ""),
            osm_type,
        )
        if kind == "course":
            if obj.is_area():
                footprints[osm_id] = feature
        else:
            features.append(feature)
    return footprints, features, invalid


def report(course, features):
    footprint = course.geometry
    nearby = [f for f in features if footprint.covers(f.geometry.centroid)]
    routing = [
        f for f in nearby if f.kind == "hole" and f.geometry.geom_type == "LineString"
    ]
    counts = Counter(f.kind for f in nearby)
    tees = [f for f in nearby if f.kind == "tee"]
    greens = [f for f in nearby if f.kind == "green"]
    return {
        "facility": course.name,
        "osm_way_id": course.osm_id,
        "routes": len(routing),
        "route_refs": dict(Counter(f.ref for f in routing)),
        "route_names": sorted(f.name for f in routing if f.name),
        "tee_areas": sum(
            f.geometry.geom_type in {"Polygon", "MultiPolygon"} for f in tees
        ),
        "tee_points": sum(f.geometry.geom_type == "Point" for f in tees),
        "greens": counts["green"],
        "fairways": counts["fairway"],
        "bunkers": counts["bunker"],
        "tagged_water": counts["water_hazard"] + counts["lateral_water_hazard"],
        "ordinary_water": counts["natural-water"],
        "tee_endpoints": sum(
            any(f.geometry.distance(Point(h.geometry.coords[0])) <= 10 for f in tees)
            for h in routing
        ),
        "green_endpoints": sum(
            any(f.geometry.distance(Point(h.geometry.coords[-1])) <= 10 for f in greens)
            for h in routing
        ),
        "adjacent_water": sum(
            f.kind in WATER
            and footprint.intersects(f.geometry)
            and not footprint.covers(f.geometry.centroid)
            for f in features
        ),
        "tagged_oob_within_40m": sum(
            f.kind == "out_of_bounds" and footprint.distance(f.geometry) <= 40
            for f in features
        ),
    }


def furesoe_route(course, features):
    routes = [
        f
        for f in features
        if f.kind == "hole" and f.ref == "F4" and f.geometry.geom_type == "LineString"
        and course.geometry.covers(f.geometry.centroid)
    ]
    if len(routes) != 1:
        raise ValueError(f"Expected one Furesø F4 route, found {len(routes)}")
    return routes[0]


def write_proof(output, course, features, timestamp):
    nearby = [f for f in features if course.geometry.covers(f.geometry.centroid)]
    route = furesoe_route(course, nearby)
    corridor = route.geometry.buffer(38)
    left, bottom, right, top = corridor.bounds
    width, height = right - left, top - bottom

    def points(coordinates):
        return " ".join(f"{e - left:.2f},{top - n:.2f}" for e, n in coordinates)

    def rings(geometry):
        if geometry.geom_type == "Polygon":
            return [geometry.exterior, *geometry.interiors]
        return [ring for part in getattr(geometry, "geoms", ()) for ring in rings(part)]

    layers, legend = [], []
    for kind, (fill, stroke, label) in SURFACES.items():
        paths = []
        for f in nearby:
            if f.kind != kind or not corridor.intersects(f.geometry):
                continue
            path = " ".join(f"M {points(ring.coords)} Z" for ring in rings(f.geometry))
            if path:
                paths.append(
                    f'<path d="{path}" fill="{fill}" stroke="{stroke}" stroke-width=".6" '
                    f'fill-rule="evenodd"><title>{label} · OSM {f.osm_id}</title></path>'
                )
        if paths:
            layers.extend(paths)
            legend.append(f'<span><i style="background:{fill}"></i>{label}</span>')

    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(
        f"""<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Furesø F4 · Geometry study</title>
<style>
body {{font:16px/1.5 system-ui;color:var(--foreground,#18362e);margin:0}}
main {{max-width:680px;margin:auto}} h1 {{font-size:clamp(23px,6vw,36px);margin:8px 0}}
p {{margin:6px 0 14px}} svg {{width:100%;height:auto;background:#e8eee1;border-radius:12px}}
a {{color:var(--primary,#18553f)}} footer {{font-size:13px}} .legend {{display:flex;flex-wrap:wrap;gap:12px;font-size:13px}}
.legend i {{display:inline-block;width:11px;height:11px;margin-right:4px;border:1px solid #687768;border-radius:2px}}
</style>
<main><h1>Furesø Golfklub · F4</h1>
<p>Farum loop · North up · {route.geometry.length:.0f} m mapped route</p>
<svg viewBox="0 0 {width:.2f} {height:.2f}" role="img" aria-label="Furesø F4 routing and nearby mapped course features">
{"".join(layers)}
<polyline points="{points(route.geometry.coords)}" fill="none" stroke="#1e5b46" stroke-width="1.1" stroke-dasharray="3 2" />
<path d="M 8 {height - 12:.2f} h 25 M 8 {height - 14:.2f} v 4 M 33 {height - 14:.2f} v 4" stroke="#18362e" stroke-width=".9"/>
<text x="8" y="{height - 5:.2f}" font-size="5" fill="#18362e">25 m</text>
</svg>
<p class="legend">{"".join(legend)}</p>
<footer>© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> ·
<a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a> ·
<a href="https://download.geofabrik.de/europe/denmark.html">Geofabrik Denmark</a> ·
{escape(timestamp)} · <a href="https://www.openstreetmap.org/way/{route.osm_id}">F4 routing feature</a>.
The crop can include neighbouring holes. Confirm current hazards and boundaries with the course.</footer></main></html>
""",
        encoding="utf-8",
    )
    return {
        "path": str(output),
        "way": route.osm_id,
        "route_metres": round(route.geometry.length, 2),
    }


def polygon_parts(geometry):
    if geometry.geom_type == "Polygon":
        return [{"outer": list(geometry.exterior.coords),
                 "holes": [list(ring.coords) for ring in geometry.interiors]}]
    return [part for item in getattr(geometry, "geoms", ())
            for part in polygon_parts(item)]


def osm_ref(feature):
    return {"type": feature.osm_type, "id": feature.osm_id}


def bundle_feature_geometry(feature):
    if feature.kind == "tee" and feature.geometry.geom_type == "Point":
        return {"point": (feature.geometry.x, feature.geometry.y)}
    parts = polygon_parts(feature.geometry)
    return {"polygon": parts} if parts else None


def feature_role(feature):
    if feature.kind in WATER:
        return "water"
    if feature.kind in OTHER_KINDS:
        return "other"
    return feature.kind


def hole_number(hole_id):
    return int(hole_id) if hole_id.isdigit() else None


def parse_holes_arg(value):
    if value in ("all", "none"):
        return value
    return [part.strip() for part in value.split(",") if part.strip()]


def parse_declared_arg(value):
    ids = []
    for part in value.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            lo, hi = part.split("-", 1)
            ids.extend(str(n) for n in range(int(lo), int(hi) + 1))
        else:
            ids.append(part)
    return ids


def parse_par_arg(value):
    pars = {}
    for part in value.split(","):
        part = part.strip()
        if part:
            key, par = part.split("=", 1)
            pars[key.strip()] = int(par)
    return pars


def select_routes(area, features, holes_arg, facility=None):
    """Routed hole lines inside the area, filtered by ref when requested."""
    if facility is not None:
        inside = lambda g: facility.geometry.covers(g.centroid)  # noqa: E731
    else:
        inside = lambda g: area.covers(g.centroid) or area.intersects(g)  # noqa: E731
    routes = [
        f for f in features
        if f.kind == "hole" and f.geometry.geom_type == "LineString" and inside(f.geometry)
    ]
    if holes_arg in ("all", "none"):
        return routes if holes_arg == "all" else []
    wanted = set(holes_arg)
    selected = [f for f in routes if f.ref in wanted]
    missing = sorted(wanted - {f.ref for f in selected})
    if missing:
        raise ValueError(f"No routed hole with ref {missing} inside the selected area")
    return selected


def write_course_bundle(output, features, source, *, area=None, facility=None,
                        course_id, course_name, routes, declared, pars,
                        corridor_m, include_other=False, hole_numbers=None):
    """Build a shotwise-course-geometry v1 bundle.

    Mapped holes come from `routes` (each needs a tee within 10 m of its start
    and a polygon green within 10 m of its end). Declared holes without a
    matching route are emitted as unmapped metadata (number/par only).
    `include_other` adds non-playing mapped context (driving range, clubhouse,
    paths, OB); the legacy F4 writer keeps it off for byte-stable output.
    """
    allowed_kinds = set(SURFACES) | (OTHER_KINDS | {"out_of_bounds"} if include_other else set())
    hole_ids = [r.ref or f"route-{r.osm_id}" for r in routes]
    corridors = {hid: r.geometry.buffer(corridor_m) for hid, r in zip(hole_ids, routes)}
    corridor = (
        corridors[hole_ids[0]] if hole_ids else area
    )
    for hid in hole_ids[1:]:
        corridor = corridor.union(corridors[hid])
    if hole_ids:
        first = routes[0].geometry.coords[0]
        origin = {"easting": first[0], "northing": first[1]}
    else:
        centre = area.centroid
        origin = {"easting": centre.x, "northing": centre.y}

    bundle_features = []
    associations = []

    def add(feature, role, geometry, assocs=()):
        feature_id = f"{feature.osm_type}/{feature.osm_id}"
        bundle_features.append({
            "id": feature_id, "role": role, "geometry": geometry,
            "osm": osm_ref(feature),
            **({"hazard": feature.kind != "natural-water"} if role == "water" else {}),
        })
        for hole, assoc_role, status in assocs:
            associations.append({
                "hole": hole, "role": assoc_role, "feature": feature_id, "status": status,
            })

    for route, hid in zip(routes, hole_ids):
        add(route, "route", {"line": list(route.geometry.coords)}, [(hid, "route", "mapped")])

    # Endpoint targets per hole, resolved before the single candidate pass.
    ends = {hid: Point(r.geometry.coords[-1]) for hid, r in zip(hole_ids, routes)}
    starts = {hid: Point(r.geometry.coords[0]) for hid, r in zip(hole_ids, routes)}
    candidates = sorted(
        (f for f in features if f.kind in allowed_kinds and corridor.intersects(f.geometry)),
        key=lambda f: (f.kind, f.osm_type, f.osm_id),
    )
    targets = {}
    for hid in hole_ids:
        plausible = [
            f for f in candidates if f.kind == "green"
            and f.geometry.distance(ends[hid]) <= 10 and polygon_parts(f.geometry)
        ]
        if not plausible:
            raise ValueError(f"No polygon green within 10 m of the {hid} route end")
        targets[hid] = min(plausible, key=lambda f: (f.geometry.distance(ends[hid]), f.osm_id))
    for hid in hole_ids:
        if not any(
            f.kind == "tee" and f.geometry.distance(starts[hid]) <= 10 for f in candidates
        ):
            raise ValueError(f"No mapped tee within 10 m of the {hid} route start")

    for f in candidates:
        role = feature_role(f)
        geometry = bundle_feature_geometry(f)
        if geometry is None:
            continue
        target_hole = next((hid for hid in hole_ids if f == targets[hid]), None)
        if target_hole is not None:
            add(f, role, geometry, [(target_hole, "target-green", "mapped")])
            continue
        if f.kind == "tee":
            matched = [hid for hid in hole_ids if f.geometry.distance(starts[hid]) <= 10]
            if matched:
                add(f, role, geometry, [(hid, "tee", "mapped") for hid in matched])
                continue
        if role in {"fairway", "bunker", "water"}:
            matched = [hid for hid in hole_ids if corridors[hid].intersects(f.geometry)]
            if matched:
                add(f, role, geometry, [(hid, role, "nearby") for hid in matched])
                continue
        add(f, role, geometry)

    holes = []
    for hid in hole_ids:
        hole = {"id": hid}
        number = (hole_numbers or {}).get(hid) or hole_number(hid)
        if number:
            hole["number"] = number
        if hid in pars:
            hole["par"] = pars[hid]
        holes.append(hole)
    for hid in declared:
        if hid in hole_ids:
            continue
        hole = {"id": hid, "status": "unmapped"}
        number = hole_number(hid)
        if number:
            hole["number"] = number
        if hid in pars:
            hole["par"] = pars[hid]
        holes.append(hole)
    if not holes:
        raise ValueError("Bundle needs at least one declared hole")

    notes = []
    if hole_ids:
        notes.append(
            "Endpoint association is spatial. Fairway, bunker and water features intersect a "
            f"{corridor_m:g} m routing corridor."
        )
    if facility is not None:
        notes.append(
            "Nearby features may belong to other holes. Coverage, penalty areas and playing "
            "boundaries need field verification."
        )
    else:
        notes.append(
            "Features in the declared area may belong to this course, its practice facilities "
            "or the adjacent Royal Golf Center Course sharing this site. Coverage, penalty "
            "areas and playing boundaries need field verification."
        )
    if facility is not None:
        boundary = {
            "status": "unknown", "polygon": polygon_parts(facility.geometry),
            "osm": osm_ref(facility), "note": "Mapped facility outline. Playing boundary unknown.",
        }
    else:
        boundary = {
            "status": "unknown",
            "note": "No mapped facility outline for this course in the extract; the search "
                    "area is explicit. Playing boundary unknown.",
        }
        notes.append(
            f"Features are the mapped OSM features intersecting the declared search area "
            f"(centre {area.centroid.x:.1f}E {area.centroid.y:.1f}N EPSG:25832); "
            "attribution to this course is unverified."
        )
    unmapped = [h["id"] for h in holes if h.get("status") == "unmapped"]
    if unmapped:
        notes.append(
            "Holes " + ", ".join(unmapped) + " are declared from the official scorecard but "
            "have no mapped route, tee or green in this extract; their geometry is unknown, "
            "not fabricated."
        )
    if pars:
        notes.append(
            "Par values are scorecard metadata supplied with --par (official course site and "
            "public scorecards); they are not OSM geometry."
        )

    bundle = {
        "format": "shotwise-course-geometry", "version": 1,
        "id": course_id, "name": course_name,
        "coordinates": {
            "system": "projected", "crs": "EPSG:25832",
            "axes": "easting-northing", "units": "metre",
            "origin": origin,
        },
        "source": source, "holes": holes,
        "features": bundle_features, "associations": associations,
        "boundary": boundary,
        "verification": {"status": "unverified", "notes": notes},
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(bundle, separators=(",", ":"), ensure_ascii=False) + "\n"
    output.write_text(data, encoding="utf-8")
    return {
        "path": str(output), "holes": {h["id"]: h.get("status", "mapped") for h in holes},
        "bytes": len(data.encode("utf-8")),
        "surfaces": dict(Counter(f["role"] for f in bundle_features)),
        "routes_metres": {r.ref or str(r.osm_id): round(r.geometry.length, 2) for r in routes},
    }


def write_bundle(output, course, features, source):
    """Legacy Furesø F4 single-hole bundle (kept byte-for-byte reproducible)."""
    route = furesoe_route(course, features)
    result = write_course_bundle(
        output, features, source, facility=course, course_id="furesoe-golfklub",
        course_name="Furesø Golfklub", routes=[route], declared=[], pars={},
        corridor_m=65, include_other=False, hole_numbers={"F4": 4},
    )
    return {
        "path": str(output), "way": route.osm_id,
        "route_metres": round(route.geometry.length, 2),
        "bytes": result["bytes"], "surfaces": result["surfaces"],
    }

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path, help="Local Denmark .osm.pbf file")
    parser.add_argument(
        "--proof", type=Path, help="Optional offline F4 HTML output path"
    )
    parser.add_argument("--bundle", type=Path, help="Optional local-only F4 course JSON output path")
    parser.add_argument(
        "--course-out", type=Path,
        help="General course bundle output (multi-hole / area mode)",
    )
    parser.add_argument("--facility", type=int, default=None,
                        help="Facility outline OSM way/relation id for --course-out")
    parser.add_argument("--area", default=None,
                        help="Explicit search area LON,LAT,RADIUS_M for --course-out "
                             "(used when --facility is absent)")
    parser.add_argument("--course-id", default=None, help="Bundle id for --course-out")
    parser.add_argument("--course-name", default=None, help="Bundle name for --course-out")
    parser.add_argument("--holes", default="all",
                        help="Route refs to package (comma separated) or 'all'")
    parser.add_argument("--declared-holes", default="",
                        help="Official hole ids to declare, e.g. '1-9' (unmapped without a route)")
    parser.add_argument("--par", default="", help="Par per hole id, e.g. '1=4,2=4'")
    parser.add_argument("--corridor", type=float, default=65,
                        help="Feature corridor in metres around selected routes")
    parser.add_argument("--source-url", default="https://download.geofabrik.de/europe/denmark/denmark-261208.osm.pbf",
                        help="URL of the supplied extract for bundle provenance")
    args = parser.parse_args()
    with osmium.io.Reader(str(args.pbf)) as reader:
        header = reader.header()
        timestamp = header.get("osmosis_replication_timestamp")
        sequence = header.get("osmosis_replication_sequence_number")
    footprints, features, invalid = read_features(args.pbf)
    if missing := sorted(set(FACILITIES) - footprints.keys()):
        parser.error(f"Missing facility outline ways: {missing}")
    result = {
        "replication_timestamp": timestamp,
        "replication_sequence": sequence,
        "unreadable_geometries_in_extract": dict(invalid),
        "facilities": [report(footprints[id_], features) for id_ in FACILITIES],
    }
    if args.proof:
        result["proof"] = write_proof(
            args.proof, footprints[FURESOE], features, timestamp
        )
    if args.bundle or args.course_out:
        with args.pbf.open("rb") as pbf:
            digest = hashlib.file_digest(pbf, "sha256").hexdigest()
        source = {
            "provider": "Geofabrik Denmark OpenStreetMap extract",
            "snapshot": timestamp, "url": args.source_url, "sequence": int(sequence),
            "checksums": {"sha256": digest}, "localOnly": True,
            "attribution": "© OpenStreetMap contributors",
            "attributionUrl": "https://www.openstreetmap.org/copyright",
            "license": {"id": "ODbL 1.0", "url": "https://opendatacommons.org/licenses/odbl/1-0/"},
        }
        if args.bundle:
            result["bundle"] = write_bundle(args.bundle, footprints[FURESOE], features, source)
        if args.course_out:
            facility = None
            area = None
            if args.facility:
                if args.facility not in footprints:
                    parser.error(f"Facility outline {args.facility} not found in extract")
                facility = footprints[args.facility]
                area = facility.geometry
                course_id = args.course_id or f"osm-{args.facility}"
                course_name = args.course_name or facility.name or course_id
            else:
                if not args.area:
                    parser.error("--course-out needs --facility or --area")
                lon, lat, radius = (float(v) for v in args.area.split(","))
                project = Transformer.from_crs(4326, 25832, always_xy=True).transform
                centre = transform(Point(lon, lat), project, interleaved=False)
                area = centre.buffer(radius)
                course_id = args.course_id or f"area-{lon:.5f}-{lat:.5f}"
                course_name = args.course_name or course_id
            routes = select_routes(area, features, parse_holes_arg(args.holes), facility)
            result["course"] = write_course_bundle(
                args.course_out, features, source, area=area, facility=facility,
                course_id=course_id, course_name=course_name, routes=routes,
                declared=parse_declared_arg(args.declared_holes),
                pars=parse_par_arg(args.par), corridor_m=args.corridor,
                include_other=True,
            )
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
