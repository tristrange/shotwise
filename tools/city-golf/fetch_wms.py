# /// script
# requires-python = ">=3.13"
# dependencies = []
# ///
"""Fetch GeoDanmark ortofoto tiles for the pilot area from Datafordeler WMS.

The API key is read ONLY from the DATAFORDELER_APIKEY environment variable,
is sent as the ?apikey= query parameter required by the service, and is never
written to disk: manifests record "apikey=<redacted>". All outputs (imagery,
manifests) go to a directory outside the git checkout (see paths.py).

Without DATAFORDELER_APIKEY the fetch refuses to run; use services.py probe
for the anonymous capability probe instead.

Free key setup (see docs/city-golf-aerial.md): portal.datafordeler.dk ->
create user (e-mail or MitID) -> Datafordeler Administration -> IT-system ->
API key. Then:  export DATAFORDELER_APIKEY=...

Usage:
    uv run --python 3.13 tools/city-golf/fetch_wms.py fetch \
        --bbox 724700,6171600,724828,6171728 --res 0.125 \
        --out-dir /path/to/private/dir
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import struct
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pilot_config as cfg  # noqa: E402
import paths  # noqa: E402

TIMEOUT_S = 60
MAX_TILE_PX = 2048  # keep WMS GetMap tiles modest; the service caps sizes anyway


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def redact(url: str) -> str:
    parts = urllib.parse.urlsplit(url)
    q = urllib.parse.parse_qsl(parts.query, keep_blank_values=True)
    q = [(k, "<redacted>" if k.lower() in ("apikey", "token") else v) for k, v in q]
    query = urllib.parse.urlencode(
        q, quote_via=lambda s, safe, encoding=None, errors=None: urllib.parse.quote(s, safe=safe + "<>"))
    return urllib.parse.urlunsplit(parts._replace(query=query))


def getmap_url(base_template: str, apikey: str, bbox, crs: str, width: int, height: int,
               layer: str, fmt: str) -> str:
    base = base_template.format(apikey=urllib.parse.quote(apikey, safe=""))
    minx, miny, maxx, maxy = bbox
    params = {
        "SERVICE": "WMS", "VERSION": "1.3.0", "REQUEST": "GetMap",
        "BBOX": f"{minx},{miny},{maxx},{maxy}", "CRS": crs,
        "WIDTH": str(width), "HEIGHT": str(height),
        "STYLES": "", "FORMAT": fmt, "LAYERS": layer,
    }
    return base + ("&" if "?" in base else "?") + urllib.parse.urlencode(params)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def http_get_bytes(url: str, timeout: int = TIMEOUT_S) -> tuple[int, bytes, str]:
    req = urllib.request.Request(url, headers={"User-Agent": "shotwise-city-golf-fetch/1.0"})
    try:
        with urllib.request.build_opener(NoRedirect).open(req, timeout=timeout) as resp:
            return resp.status, resp.read(), resp.headers.get("Content-Type", "")
    except urllib.error.HTTPError as e:
        e.close()
        return e.code, b"", ""
    except (OSError, ValueError):
        raise SystemExit("WMS connection failed. Check service availability.") from None


def fetch_tiles(service_name: str, bbox, crs: str, res: float, out_dir: Path,
                apikey: str, max_tile_px: int = MAX_TILE_PX) -> dict:
    svc = cfg.SERVICES[service_name]
    if not svc.get("url_template"):
        raise SystemExit(f"service {service_name} has no direct WMS URL template")
    minx, miny, maxx, maxy = bbox
    width_m = maxx - minx
    height_m = maxy - miny
    if not all(map(math.isfinite, bbox)) or crs != cfg.PILOT_CRS or not (0.1 <= res <= 10 and 1 <= max_tile_px <= MAX_TILE_PX and width_m > 0 and height_m > 0):
        raise SystemExit("Expected positive EPSG:25832 extent and valid resolution")
    tile_m = max_tile_px * res
    nx = max(1, int(-(-width_m // tile_m)))
    ny = max(1, int(-(-height_m // tile_m)))
    if nx * ny > 64:
        raise SystemExit("Limit requests to 64 tiles")
    fmt = svc["formats"][0]
    layer = svc["layers"][0]
    manifest = {
        "service": service_name, "title": svc["title"], "page": svc["page"],
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "auth": "DATAFORDELER_APIKEY env var, sent as apikey query param, redacted here",
        "crs": crs, "res_m": res, "bbox": list(bbox), "layer": layer, "format": fmt,
        "catalogue_vintage": 2025, "tile_capture_date": None,
        "license": cfg.LICENSE, "attribution": cfg.ATTRIBUTION_ORTHO,
        "tiles": [],
    }
    for iy in range(ny):
        for ix in range(nx):
            t_minx = minx + ix * tile_m
            t_maxx = min(t_minx + tile_m, maxx)
            t_maxy = maxy - iy * tile_m
            t_miny = max(t_maxy - tile_m, miny)
            w = max(1, int(round((t_maxx - t_minx) / res)))
            h = max(1, int(round((t_maxy - t_miny) / res)))
            url = getmap_url(svc["url_template"], apikey, (t_minx, t_miny, t_maxx, t_maxy),
                             crs, w, h, layer, fmt)
            status, body, ctype = http_get_bytes(url)
            name = f"tile_{iy:02d}_{ix:02d}.{'png' if fmt == 'image/png' else 'jpg'}"
            if status != 200 or ctype.split(";")[0] != fmt or not body.startswith(b"\x89PNG\r\n\x1a\n"):
                raise SystemExit(f"WMS returned no PNG (HTTP {status}). Check key, extent and layer.")
            if (len(body) < 33 or body[12:16] != b"IHDR" or
                    struct.unpack(">II", body[16:24]) != (w, h)):
                raise SystemExit("WMS image dimensions differ from requested extent.")
            tpath = paths.ensure_outside_repo(out_dir / name)
            tpath.write_bytes(body)
            manifest["tiles"].append({
                "file": name, "url_redacted": redact(url), "http_status": status,
                "content_type": ctype, "bytes": len(body), "sha256": sha256_file(tpath),
                "bbox": [t_minx, t_miny, t_maxx, t_maxy], "width_px": w, "height_px": h,
            })
            print(f"tile {name}: HTTP {status}, {len(body)} bytes, {ctype}")
    manifest_path = paths.ensure_outside_repo(out_dir / "fetch-manifest.json")
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    print(f"manifest written to {manifest_path}")
    return manifest


def parse_bbox(s: str) -> tuple[float, float, float, float]:
    parts = [float(x) for x in s.split(",")]
    if len(parts) != 4:
        raise SystemExit("--bbox must be minx,miny,maxx,maxy")
    return tuple(parts)  # type: ignore[return-value]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch", help="fetch WMS GetMap tiles (requires DATAFORDELER_APIKEY)")
    f.add_argument("--service", default="ortofoto_foraar_wms", choices=[k for k, v in cfg.SERVICES.items() if k == "ortofoto_foraar_wms"])
    f.add_argument("--bbox", default=",".join(str(v) for v in cfg.FEATURE_BBOX))
    f.add_argument("--crs", default=cfg.PILOT_CRS)
    f.add_argument("--res", type=float, default=0.125, help="metres per pixel (12.5 cm ortho)")
    f.add_argument("--max-tile-px", type=int, default=MAX_TILE_PX)
    f.add_argument("--out-dir", default=None, help="private output dir (outside the repo)")
    args = ap.parse_args(argv)

    if args.cmd == "fetch":
        apikey = os.environ.get("DATAFORDELER_APIKEY", "").strip()
        if not apikey:
            raise SystemExit(
                "DATAFORDELER_APIKEY is not set; refusing to fetch. Free key setup: "
                "https://portal.datafordeler.dk/ -> user (e-mail or MitID) -> "
                "IT-system -> API key. See docs/city-golf-aerial.md. "
                "For an anonymous capability probe run services.py probe instead."
            )
        out_dir = paths.private_out_dir(args.out_dir) / "imagery" / args.service
        out_dir.mkdir(parents=True, exist_ok=True)
        fetch_tiles(args.service, parse_bbox(args.bbox), args.crs, args.res, out_dir, apikey, args.max_tile_px)
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
