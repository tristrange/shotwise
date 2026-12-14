# /// script
# requires-python = ">=3.13"
# dependencies = ["numpy>=2.0", "pillow>=10.0", "pyproj>=3.6"]
# ///
"""Reproducible local pipeline for City Golf Copenhagen aerial candidates.

Commands:
  probe   anonymous, lawful capability probe of the official DK services
          (writes probe-report.json with HTTP statuses; no credentials).
  fetch   WMS GetMap tiles for the pilot bbox (requires DATAFORDELER_APIKEY
          env var; imagery stays outside the repo).
  detect  classical-CV candidate detection on a local georeferenced raster
          (writes candidates.geojson + overlay.png + report.json with SHA-256).
  demo    generate a synthetic scene and run detect on it end-to-end
          (used when no imagery access exists; proves the pipeline works).

Every output path is checked to lie OUTSIDE the git checkout (paths.py).

Examples (from the repo root):
    uv run --python 3.13 tools/city-golf/pipeline.py probe
    uv run --python 3.13 tools/city-golf/pipeline.py detect \
        --rgb /path/to/private/imagery/tile.png \
        --bbox 724373.92,6170892.10,725592.20,6172618.68 --crs EPSG:25832 \
        --out-dir /path/to/private/run1
    uv run --python 3.13 tools/city-golf/pipeline.py demo --out-dir /tmp/city-golf-demo
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pilot_config as cfg  # noqa: E402
import paths  # noqa: E402
import services  # noqa: E402
import detect as det  # noqa: E402


def _versions() -> dict:
    import numpy, PIL, pyproj, platform
    return {"python": platform.python_version(), "numpy": numpy.__version__,
            "pillow": PIL.__version__, "pyproj": pyproj.__version__}


def _sha256_file(p: Path) -> str:
    import hashlib
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _report(out_dir: Path, command: str, payload: dict) -> Path:
    report = {
        "command": command,
        "ran_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "tool": "shotwise tools/city-golf",
        "versions": _versions(),
        "pilot": {
            "course": "City Golf Copenhagen, Center Boulevard 4, DK-2300 Koebenhavn S",
            "wgs84_bbox": list(cfg.PILOT_WGS84_BBOX),
            "epsg25832_bbox": list(cfg.PILOT_EPSG25832_BBOX),
            "crs": cfg.PILOT_CRS,
        },
        "license": cfg.LICENSE,
        "attribution": cfg.ATTRIBUTION_ORTHO,
        "privacy": "all outputs written outside the git checkout; imagery never committed",
        **payload,
    }
    p = out_dir / "report.json"
    p.write_text(json.dumps(report, indent=2, ensure_ascii=False, default=str) + "\n")
    return p


def cmd_probe(args) -> int:
    out_dir = paths.private_out_dir(args.out_dir)
    report = services.probe_all()
    p = out_dir / "probe-report.json"
    p.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    for name, entry in report["services"].items():
        pr = entry.get("probe", {})
        print(f"{name:30s} HTTP {pr.get('status')} {pr.get('error', '')}")
    rp = _report(out_dir, "probe", {"probe_report": str(p),
                                    "probe_sha256": _sha256_file(p),
                                    "services": {k: v.get("probe", {}).get("status") for k, v in report["services"].items()}})
    print(f"probe report: {p}\nsummary report: {rp}")
    return 0


def cmd_detect(args) -> int:
    out_dir = paths.private_out_dir(args.out_dir)
    bbox = det.parse_bbox(args.bbox)
    geojson = out_dir / "candidates.geojson"
    overlay = out_dir / "overlay.png"
    stats = det.detect_files(args.rgb, args.nir, bbox, args.crs, geojson, overlay)
    rp = _report(out_dir, "detect", {
        "inputs": {"rgb": args.rgb, "nir": args.nir, "bbox": list(bbox), "crs": args.crs},
        "outputs": {"geojson": str(geojson), "geojson_sha256": _sha256_file(geojson),
                    "overlay": str(overlay), "overlay_sha256": _sha256_file(overlay)},
        "counts": stats["counts"], "n_features": stats["n_features"],
        "params": cfg.DETECT_PARAMS,
    })
    print(f"features: {stats['counts']} (total {stats['n_features']})")
    print(f"candidates: {geojson} (sha256 {_sha256_file(geojson)[:16]}...)")
    print(f"overlay:    {overlay}")
    print(f"report:     {rp}")
    return 0


def cmd_demo(args) -> int:
    out_dir = paths.private_out_dir(args.out_dir)
    from tests.make_synthetic import build_scene
    scene_dir = out_dir / "synthetic"
    scene_dir.mkdir(parents=True, exist_ok=True)
    meta = build_scene(scene_dir)
    rgb_path = str(scene_dir / "synthetic_rgb.png")
    nir_path = str(scene_dir / "synthetic_nir.png")
    bbox = meta["bbox"]
    stats = det.detect_files(rgb_path, nir_path, bbox, meta["crs"],
                             out_dir / "candidates.geojson", out_dir / "overlay.png")
    rp = _report(out_dir, "demo", {
        "synthetic": {"dir": str(scene_dir), "meta": meta,
                      "rgb_sha256": _sha256_file(Path(rgb_path)),
                      "nir_sha256": _sha256_file(Path(nir_path))},
        "outputs": {"geojson": str(out_dir / 'candidates.geojson'),
                    "geojson_sha256": _sha256_file(out_dir / 'candidates.geojson')},
        "counts": stats["counts"], "n_features": stats["n_features"],
        "note": "synthetic scene only - proves the pipeline; not real imagery",
    })
    print(f"demo counts: {stats['counts']}")
    print(f"report: {rp}")
    return 0


def cmd_fetch(args) -> int:
    import fetch_wms
    argv = ["fetch", "--service", args.service, "--bbox", args.bbox,
            "--crs", args.crs, "--res", str(args.res), "--out-dir", args.out_dir]
    return fetch_wms.main(argv)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    pr = sub.add_parser("probe", help="anonymous capability probe (no credentials)")
    pr.add_argument("--out-dir", default=None)
    de = sub.add_parser("detect", help="run classical-CV detection on a local raster")
    de.add_argument("--rgb", required=True)
    de.add_argument("--nir", default=None)
    de.add_argument("--bbox", default=",".join(f"{v:g}" for v in cfg.PILOT_EPSG25832_BBOX))
    de.add_argument("--crs", default=cfg.PILOT_CRS)
    de.add_argument("--out-dir", default=None)
    fe = sub.add_parser("fetch", help="WMS GetMap tiles (needs DATAFORDELER_APIKEY)")
    fe.add_argument("--service", default="ortofoto_foraar_wms")
    fe.add_argument("--bbox", default=",".join(f"{v:g}" for v in cfg.PILOT_EPSG25832_BBOX))
    fe.add_argument("--crs", default=cfg.PILOT_CRS)
    fe.add_argument("--res", type=float, default=0.125)
    fe.add_argument("--out-dir", required=True)
    dm = sub.add_parser("demo", help="synthetic scene end-to-end (no imagery access)")
    dm.add_argument("--out-dir", required=True)
    args = ap.parse_args(argv)
    return {"probe": cmd_probe, "detect": cmd_detect, "fetch": cmd_fetch, "demo": cmd_demo}[args.cmd](args)


if __name__ == "__main__":
    raise SystemExit(main())
