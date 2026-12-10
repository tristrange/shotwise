# /// script
# requires-python = ">=3.13"
# dependencies = ["osmium==4.3.2", "pyproj==3.8.0", "shapely==2.2.0"]
# ///
"""Audit six Copenhagen-area facilities from a local Geofabrik Denmark PBF."""

import argparse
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


@dataclass(frozen=True)
class Feature:
    osm_id: int
    kind: str
    geometry: BaseGeometry
    ref: str
    name: str


def feature_kind(tags):
    if tags.get("leisure") == "golf_course":
        return "course"
    golf = tags.get("golf")
    if golf in SURFACES or golf in {"hole", "out_of_bounds"}:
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
                raw = factory.create_multipolygon(obj)
            elif obj.is_node():
                osm_id, raw = obj.id, factory.create_point(obj)
            elif obj.is_way() and (
                kind in {"hole", "out_of_bounds"} or not obj.is_closed()
            ):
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
        )
        if kind == "course":
            if obj.is_area() and obj.from_way():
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


def write_proof(output, course, features, timestamp):
    nearby = [f for f in features if course.geometry.covers(f.geometry.centroid)]
    routes = [
        f
        for f in nearby
        if f.kind == "hole" and f.ref == "F4" and f.geometry.geom_type == "LineString"
    ]
    if len(routes) != 1:
        raise ValueError(f"Expected one Furesø F4 route, found {len(routes)}")
    route = routes[0]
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path, help="Local Denmark .osm.pbf file")
    parser.add_argument(
        "--proof", type=Path, help="Optional offline F4 HTML output path"
    )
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
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
