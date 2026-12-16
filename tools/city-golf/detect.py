# /// script
# requires-python = ">=3.13"
# dependencies = ["numpy>=2.0", "pillow>=10.0", "pyproj>=3.6"]
# ///
"""Classical-CV candidate identification of green / fairway / bunker / water.

Semi-automatic, deterministic, dependency-light pipeline for the City Golf
Copenhagen pilot area. It runs on any georeferenced RGB(A) raster (optionally
with a NIR band) and emits *candidate* polygons only: every feature carries
status="candidate" and verification="unverified". Nothing here is
authoritative geometry and no hole routing is produced; a human reviews the
overlay and confirms/rejects candidates (see docs/city-golf-aerial.md and
ADR-0009: unmapped/unknown areas stay unknown, never fabricated).

Method: HSV / NDWI thresholding -> binary morphology -> connected components
-> size filters -> Moore boundary tracing -> Douglas-Peucker simplification ->
ring topology validation (invalid rings are rejected before export) ->
GeoJSON (WGS84) + georeferenced review overlay PNG (PNG text metadata plus a
world file and a CRS .prj sidecar next to the image).

Usage:
    uv run --python 3.13 tools/city-golf/detect.py detect \
        --rgb tile.png [--nir nir.png] \
        --bbox 724373.92,6170892.10,725592.20,6172618.68 --crs EPSG:25832 \
        --out candidates.geojson --overlay overlay.png
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pilot_config as cfg  # noqa: E402

CLASS_COLORS = {  # RGB overlay colors
    "green": (255, 0, 255), "fairway": (0, 255, 0),
    "bunker": (255, 200, 0), "water": (0, 120, 255),
}


# ---------------------------------------------------------------- color ----
def load_rgb(path: str | Path) -> np.ndarray:
    img = Image.open(path)
    if img.mode not in ("RGB", "RGBA"):
        img = img.convert("RGB")
    arr = np.asarray(img)
    return arr[..., :3].copy()


def load_band(path: str | Path) -> np.ndarray:
    img = Image.open(path)
    return np.asarray(img.convert("L")).copy()


def rgb_to_hsv(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Vectorized RGB->HSV. Returns h in [0,360), s,v in [0,1] (float32)."""
    a = rgb.astype(np.float32) / 255.0
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    mx = a.max(axis=2)
    mn = a.min(axis=2)
    diff = mx - mn
    v = mx
    s = np.where(mx > 0, diff / np.maximum(mx, 1e-9), 0.0)
    h = np.zeros_like(mx)
    mask = diff > 1e-9
    rc = np.where(mask, (mx - r) / np.where(mask, diff, 1), 0)
    gc = np.where(mask, (mx - g) / np.where(mask, diff, 1), 0)
    bc = np.where(mask, (mx - b) / np.where(mask, diff, 1), 0)
    h = np.where(mask & (mx == r), bc - gc, h)
    h = np.where(mask & (mx == g), 2.0 + rc - bc, h)
    h = np.where(mask & (mx == b), 4.0 + gc - rc, h)
    h = (h * 60.0) % 360.0
    h = np.where(mask, h, 0.0)
    return h.astype(np.float32), s.astype(np.float32), v.astype(np.float32)


def class_masks(rgb: np.ndarray, nir: np.ndarray | None, p: dict) -> dict[str, np.ndarray]:
    h, s, v = rgb_to_hsv(rgb)
    r = rgb[..., 0].astype(np.int16)
    g = rgb[..., 1].astype(np.int16)
    b = rgb[..., 2].astype(np.int16)
    veg = (s >= p["veg"]["s_min"]) & (v >= p["veg"]["v_min"]) & \
          (h >= p["veg"]["h_min"]) & (h <= p["veg"]["h_max"])
    green = veg & (s >= p["green"]["s_min"]) & (v <= p["green"]["v_max"])
    fairway = veg & ~green & (v >= p["fairway"]["v_min"])
    bunker = (v >= p["bunker"]["v_min"]) & (s <= p["bunker"]["s_max"]) & \
             (h >= p["bunker"]["h_min"]) & (h <= p["bunker"]["h_max"]) & (r >= b)
    if nir is not None:
        nir_f = nir.astype(np.float32)
        g_f = g.astype(np.float32)
        ndwi = (g_f - nir_f) / np.maximum(g_f + nir_f, 1e-6)
        water = (ndwi >= p["water"]["ndwi_min"]) & (v <= p["water"]["v_max"]) & (b >= r)
    else:
        w = p["water"]
        water = (b >= r + w["fallback_b_r_margin"]) & (b >= g) & (v <= w["fallback_v_max"])
    return {"green": green, "fairway": fairway, "bunker": bunker, "water": water}


# ------------------------------------------------------------ morphology ----
def _shift_min_max(mask: np.ndarray, k: int, fn) -> np.ndarray:
    """Min/max filter with a k x k square kernel via shifted comparisons."""
    pad = k // 2
    padded = np.pad(mask, pad, mode="constant", constant_values=False)
    out = padded[: mask.shape[0], : mask.shape[1]].copy()
    for dr in range(k):
        for dc in range(k):
            out = fn(out, padded[dr : dr + mask.shape[0], dc : dc + mask.shape[1]])
    return out


def erode(mask: np.ndarray, k: int) -> np.ndarray:
    return _shift_min_max(mask, k, np.minimum)


def dilate(mask: np.ndarray, k: int) -> np.ndarray:
    return _shift_min_max(mask, k, np.maximum)


def open_(mask: np.ndarray, k: int) -> np.ndarray:
    return dilate(erode(mask, k), k)


def close_(mask: np.ndarray, k: int) -> np.ndarray:
    return erode(dilate(mask, k), k)


def clean_mask(mask: np.ndarray, p: dict, cls: str) -> np.ndarray:
    m = p["morph"]
    if cls == "bunker":
        return close_(open_(mask, m["bunker_open_k"]), m["bunker_open_k"])
    if cls == "water":
        return close_(open_(mask, m["open_k"]), m["water_close_k"])
    return close_(open_(mask, m["open_k"]), m["close_k"])


# --------------------------------------------------------- components -------
def block_reduce_any(mask: np.ndarray, factor: int) -> np.ndarray:
    if factor <= 1:
        return mask
    h, w = mask.shape
    ph = (-h) % factor
    pw = (-w) % factor
    m = np.pad(mask, ((0, ph), (0, pw)))
    h2, w2 = m.shape
    return m.reshape(h2 // factor, factor, w2 // factor, factor).any(axis=(1, 3))


def label_components(mask: np.ndarray) -> tuple[np.ndarray, int]:
    """Run-based two-pass union-find labeling. Returns (labels int32, count)."""
    h, w = mask.shape
    labels = np.zeros((h, w), dtype=np.int32)
    parent: list[int] = []

    def find(a: int) -> int:
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)

    prev: list[tuple[int, int, int]] = []  # (start, end, run_id) of previous row
    run_id = 0
    for r in range(h):
        row = mask[r]
        if not row.any():
            prev = []
            continue
        d = np.diff(np.concatenate(([0], row.view(np.int8), [0])))
        starts = np.flatnonzero(d == 1)
        ends = np.flatnonzero(d == -1)
        curr: list[tuple[int, int, int]] = []
        for s, e in zip(starts.tolist(), ends.tolist()):
            overlapping = [pr for pr in prev if pr[0] < e and s < pr[1]]
            if not overlapping:
                parent.append(run_id)
                rid = run_id
                run_id += 1
            else:
                rid = find(overlapping[0][2])
                for pr in overlapping[1:]:
                    union(rid, pr[2])
            labels[r, s:e] = rid + 1  # 1-based; 0 = background
            curr.append((s, e, rid))
        prev = curr
    if run_id == 0:
        return labels, 0
    roots = np.array([find(i) for i in range(run_id)], dtype=np.int32)
    uniq, compact = np.unique(roots, return_inverse=True)
    labels = np.where(labels > 0, compact[roots[np.maximum(labels - 1, 0)]] + 1, 0).astype(np.int32)
    return labels, len(uniq)


# ------------------------------------------------------------ contours ------
# clockwise 8-neighborhood (dr, dc)
_NB = [(-1, -1), (-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1)]


def moore_trace(mask: np.ndarray, start: tuple[int, int]) -> list[tuple[int, int]]:
    """Moore-neighbor boundary tracing with Jacob's stopping criterion."""
    h, w = mask.shape
    boundary: list[tuple[int, int]] = [start]
    # initial backtrack: pixel before start in raster order
    sr, sc = start
    if sc > 0 and mask[sr, sc - 1]:
        b = (sr, sc - 1)
    else:
        b = (sr - 1, sc - 1) if sr > 0 and sc > 0 else (sr, sc - 1) if sc > 0 else (sr - 1, sc)
    p = start
    second: tuple[int, int] | None = None
    max_iter = 8 * h * w + 16
    for _ in range(max_iter):
        pr, pc = p
        br, bc = b
        # index of backtrack direction relative to p
        try:
            bi = _NB.index((br - pr, bc - pc))
        except ValueError:
            bi = 0
        found = None
        for step in range(1, 9):
            dr, dc = _NB[(bi + step) % 8]
            nr, nc = pr + dr, pc + dc
            if 0 <= nr < h and 0 <= nc < w and mask[nr, nc]:
                found = (nr, nc)
                b = (pr + _NB[(bi + step - 1) % 8][0], pc + _NB[(bi + step - 1) % 8][1])
                break
        if found is None:
            break  # isolated pixel
        if second is None:
            second = found
        elif found == start and p == boundary[-1] and len(boundary) > 2 and found == second:
            break
        if found == start and len(boundary) > 2:
            # stop when we revisit the start pixel after having moved
            boundary.append(found)
            break
        boundary.append(found)
        p = found
    return boundary


def douglas_peucker(points: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        i0, i1 = stack.pop()
        if i1 <= i0 + 1:
            continue
        x0, y0 = points[i0]
        x1, y1 = points[i1]
        dx, dy = x1 - x0, y1 - y0
        norm = (dx * dx + dy * dy) ** 0.5
        best, best_d = -1, -1.0
        for i in range(i0 + 1, i1):
            x, y = points[i]
            if norm == 0:
                d = ((x - x0) ** 2 + (y - y0) ** 2) ** 0.5
            else:
                d = abs(dy * x - dx * y + x1 * y0 - y1 * x0) / norm
            if d > best_d:
                best, best_d = i, d
        if best_d > eps:
            keep[best] = True
            stack.append((i0, best))
            stack.append((best, i1))
    return [pt for pt, k in zip(points, keep) if k]


# ------------------------------------------------------- topology -----------
def ring_signed_area(ring: list[tuple[float, float]]) -> float:
    """Shoelace signed area of a ring (last point may repeat the first)."""
    pts = ring[:-1] if len(ring) > 1 and ring[0] == ring[-1] else ring
    # Translate first to avoid cancellation at UTM and geographic offsets.
    return sum(_orient(pts[0], pts[i], pts[i+1]) for i in range(1, len(pts)-1)) / 2


def _orient(p, q, r) -> float:
    return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])


def ring_self_intersects(ring: list[tuple[float, float]]) -> bool:
    """True if the closed ring crosses or touches itself (invalid polygon)."""
    pts = ring[:-1] if len(ring) > 1 and ring[0] == ring[-1] else ring
    m = len(pts)
    if m < 3:
        return True
    segs = [(pts[i], pts[(i + 1) % m]) for i in range(m)]
    for i in range(m):
        for j in range(i + 1, m):
            if j == i + 1 or (i == 0 and j == m - 1):
                continue  # adjacent segments share an endpoint by design
            (a, b), (c, d) = segs[i], segs[j]
            # Include collinear overlap and a vertex touching another edge.
            if any(max(a[k], b[k]) < min(c[k], d[k]) or
                   max(c[k], d[k]) < min(a[k], b[k]) for k in (0, 1)):
                continue
            o1, o2 = _orient(a, b, c), _orient(a, b, d)
            o3, o4 = _orient(c, d, a), _orient(c, d, b)
            if o1 * o2 <= 0 and o3 * o4 <= 0:
                return True
    return False


def validate_ring(ring) -> tuple[bool, str]:
    """Validate a linear ring for export. Returns (ok, reason)."""
    pts = [tuple(p) for p in ring]
    if len(pts) < 4:
        return False, f"ring has {len(pts)} positions, need >= 4 (3 distinct + closing)"
    if any(len(p) != 2 or not np.isfinite(p).all() for p in pts):
        return False, "invalid coordinate"
    if pts[0] != pts[-1]:
        return False, "ring is not closed (first != last)"
    body = pts[:-1]
    for k in range(len(body)):
        if body[k] == body[(k + 1) % len(body)]:
            return False, f"consecutive duplicate point at index {k}"
    if len(set(body)) != len(body):
        return False, "repeated vertex (ring touches itself)"
    if ring_self_intersects(pts):
        return False, "ring self-intersects or self-touches"
    if ring_signed_area(pts) == 0:
        return False, "ring has zero area (degenerate)"
    return True, "ok"


# ------------------------------------------------------------- detect -------
def seeded_masks(rgb: np.ndarray, seeds: list) -> dict[str, np.ndarray]:
    """Grow only the connected patch at each reviewer-selected source pixel."""
    from PIL import ImageFilter
    h, w = rgb.shape[:2]
    smooth = np.asarray(Image.fromarray(rgb).filter(ImageFilter.GaussianBlur(2)), dtype=np.float32)
    masks = {cls: np.zeros((h, w), dtype=bool) for cls in cfg.CLASSES}
    for seed in seeds:
        cls, x, y, tolerance = seed
        if (cls not in masks or type(x) is not int or type(y) is not int or
                not (0 <= x < w and 0 <= y < h and 0 < tolerance <= 100)):
            raise ValueError("Invalid seed class, column, row or RGB tolerance")
        sample = smooth[max(0,y-4):y+5, max(0,x-4):x+5]
        centre = np.median(sample, axis=(0, 1))
        delta = smooth - centre
        near = np.einsum("ijk,ijk->ij", delta, delta) <= tolerance ** 2
        labels, _ = label_components(open_(near, 5))
        label = labels[y, x]
        if label:
            masks[cls] |= labels == label
    return masks


def detect_candidates(rgb: np.ndarray, nir: np.ndarray | None, bbox, crs: str,
                      params: dict, source: dict) -> tuple[list[dict], dict]:
    """Run detection. bbox = (minx, miny, maxx, maxy) in *crs*.

    Returns (features, stats). Features are dicts with pixel-space geometry
    plus geo coordinates in *crs*; conversion to WGS84 happens in to_geojson.
    """
    p = params
    h, w = rgb.shape[:2]
    minx, miny, maxx, maxy = bbox
    px_e = (maxx - minx) / w
    px_n = (maxy - miny) / h
    px_area = px_e * px_n

    masks = seeded_masks(rgb, p["seeds"]) if "seeds" in p else class_masks(rgb, nir, p)
    stats: dict = {"image": [w, h], "px_m": [px_e, px_n], "counts": {}, "rejected": []}
    features: list[dict] = []
    rejected: list[dict] = stats["rejected"]
    for cls in cfg.CLASSES:
        cleaned = clean_mask(masks[cls], p, cls)
        factor = max(1, int(np.ceil(max(cleaned.shape) / p["max_work_dim"])))
        work = block_reduce_any(cleaned, factor)
        labels, n = label_components(work)
        amin, amax = p["area_m2"][cls]
        sizes = np.bincount(labels.ravel())
        for lab in range(1, n + 1):
            n_work = int(sizes[lab])
            n_full = n_work * factor * factor
            area_m2 = n_full * px_area
            if area_m2 < amin or area_m2 > amax:
                continue
            comp = labels == lab
            rs, cs = np.nonzero(comp)
            fill = n_work / max(1, (rs.max() - rs.min() + 1) * (cs.max() - cs.min() + 1))
            if fill < p["min_fill"]:
                continue
            # boundary trace on the working-resolution component
            sub = comp
            start = (int(rs[0]), int(cs[0]))
            trace = moore_trace(sub, start)
            if len(trace) < 3:
                r0, r1, c0, c1 = rs.min(), rs.max(), cs.min(), cs.max()
                ring_work = [(r0, c0), (r0, c1), (r1, c1), (r1, c0)]
            else:
                ring_work = trace
            pts = [(c, r) for r, c in ring_work]  # (x=col, y=row)
            simplified = douglas_peucker([(float(x), float(y)) for x, y in pts], p["simplify_eps_px"])
            if len(simplified) < 3:
                simplified = [(float(x), float(y)) for x, y in pts]
            # scale working coords back to full-res pixel coords, then to CRS
            ring = []
            for x, y in simplified:
                fx = (x * factor + min(w, (x + 1) * factor)) / 2
                fy = (y * factor + min(h, (y + 1) * factor)) / 2
                ring.append((minx + fx * px_e, maxy - fy * px_n))
            if ring[0] != ring[-1]:
                ring.append(ring[0])
            # Reject invalid topology BEFORE the candidate can be exported.
            ok, reason = validate_ring(ring)
            if not ok:
                rejected.append({"class": cls, "reason": reason,
                                 "area_m2": round(area_m2, 1), "n_points": len(ring)})
                continue
            if ring_signed_area(ring) < 0:
                ring.reverse()  # RFC 7946 exterior winding
            # shape_score: fill ratio + component compactness proxy, clipped
            conf = float(np.clip(0.6 * fill + 0.4 * min(1.0, n_work / 50.0), 0.0, 1.0))
            features.append({
                "class": cls,
                "ring_crs": ring,
                "crs": crs,
                "area_m2": round(area_m2, 1),
                "n_pixels": n_full,
                "shape_score": round(conf, 3),
                "bbox_crs": [minx + cs.min() * factor * px_e, maxy - min(h, (rs.max()+1) * factor) * px_n,
                             minx + min(w, (cs.max() + 1) * factor) * px_e, maxy - (rs.min()) * factor * px_n],
            })
    # kept candidates per class
    stats["counts"] = {cls: sum(1 for f in features if f["class"] == cls) for cls in cfg.CLASSES}
    features.sort(key=lambda f: (f["class"], -f["area_m2"]))
    for i, f in enumerate(features):
        f["id"] = f"{f['class']}-{i + 1:03d}"
    stats["source"] = source
    return features, stats


def to_geojson(features: list[dict], source: dict, params: dict) -> dict:
    """Build a WGS84 (RFC 7946) FeatureCollection; candidates only."""
    from pyproj import Transformer
    fc: dict = {
        "type": "FeatureCollection",
        "generator": "shotwise tools/city-golf/detect.py (classical CV, deterministic)",
        "status_note": ("Semi-automatic CANDIDATES only - not authoritative geometry, "
                        "no hole routing; human review required before any use."),
        "license": source.get("imagery_license"),
        "attribution": source.get("imagery_attribution"),
        "source": source,
        "params": params,
        "features": [],
    }
    for f in features:
        tr = Transformer.from_crs(f["crs"], "EPSG:4326", always_xy=True)
        ok, reason = validate_ring(f["ring_crs"])
        if not ok:
            raise ValueError(f"invalid source ring: {reason}")
        ring = [list(tr.transform(x, y)) for x, y in f["ring_crs"]]
        ok, reason = validate_ring([tuple(pt) for pt in ring])
        if not ok:
            # hard invariant: invalid topology is never exported
            raise ValueError(f"refusing to export feature {f.get('id')} ({f['class']}): {reason}")
        fc["features"].append({
            "type": "Feature",
            "id": f["id"],
            "geometry": {"type": "Polygon", "coordinates": [ring]},
            "properties": {
                "class": f["class"],
                "status": "candidate",
                "verification": "unverified",
                "shape_score": f["shape_score"],
                "area_m2": f["area_m2"],
                "n_pixels": f["n_pixels"],
                "source_crs": f["crs"],
                "bbox_source_crs": [round(v, 2) for v in f["bbox_crs"]],
                "method": ("seeded RGB region growing" if "seeds" in params else
                           "classical-cv (HSV/NDWI thresholds + morphology + connected components)"),
            },
        })
    return fc


def make_overlay(rgb: np.ndarray, features: list[dict], bbox, alpha: float = 0.45) -> np.ndarray:
    """RGBA overlay with translucent fills + solid boundaries per class."""
    from PIL import ImageDraw
    minx, miny, maxx, maxy = bbox
    h, w = rgb.shape[:2]
    px_e = (maxx - minx) / w
    px_n = (maxy - miny) / h
    base = Image.fromarray(rgb).convert("RGBA")
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    for f in features:
        col = CLASS_COLORS[f["class"]]
        ring = [((x - minx) / px_e, (maxy - y) / px_n) for x, y in f["ring_crs"]]
        draw.polygon(ring, fill=col + (int(255 * alpha),), outline=col + (255,), width=2)
    out = Image.alpha_composite(base, layer)
    return np.asarray(out.convert("RGB"))


# ------------------------------------------------- georeferenced overlay -----
# ESRI world-file suffix per raster format; generic .wld fallback.
WORLD_SUFFIX = {".png": ".pgw", ".jpg": ".jgw", ".jpeg": ".jgw",
                ".tif": ".tfw", ".tiff": ".tfw", ".bmp": ".bpw"}


def world_file_path(img_path: str | Path) -> Path:
    p = Path(img_path)
    return p.with_suffix(WORLD_SUFFIX.get(p.suffix.lower(), ".wld"))


def world_file_lines(bbox, shape) -> list[str]:
    """Six-line ESRI world file for a north-up raster.

    Lines: pixel width (x), row rotation, column rotation, pixel height (y,
    negative for north-up), x center of the top-left pixel, y center of the
    top-left pixel. All in the raster's CRS (bbox units).
    """
    minx, miny, maxx, maxy = bbox
    h, w = shape
    px_e = (maxx - minx) / w
    px_n = (maxy - miny) / h
    return [f"{px_e:.12f}", "0.0", "0.0", f"{-px_n:.12f}",
            f"{minx + px_e / 2.0:.12f}", f"{maxy - px_n / 2.0:.12f}"]


def write_georeferenced_overlay(rgb: np.ndarray, features: list[dict], bbox, crs: str,
                                out_png: str | Path, source: dict) -> dict:
    """Write the review overlay PNG plus world-file and CRS sidecars.

    The PNG carries candidate status, verification, provenance (source hashes)
    and licence/attribution as text metadata, so a reviewer opening the image
    alone still sees that it is non-authoritative candidate output. The .pgw
    world file and .prj WKT sidecar georeference the image in *crs* so it can
    be stacked with the WGS84 GeoJSON in any GIS. All paths are forced outside
    the git checkout. Returns an output descriptor with SHA-256 per file.
    """
    import paths
    from PIL.PngImagePlugin import PngInfo
    from pyproj import CRS

    out_png = paths.ensure_outside_repo(out_png)
    out_png.parent.mkdir(parents=True, exist_ok=True)
    ov = make_overlay(rgb, features, bbox)
    pnginfo = PngInfo()
    pnginfo.add_text("generator", "shotwise tools/city-golf/detect.py (classical CV, deterministic)")
    pnginfo.add_text("status", "candidate")
    pnginfo.add_text("verification", "unverified")
    pnginfo.add_text("crs", crs)
    pnginfo.add_text("license", str(source.get("imagery_license") or "n/a (synthetic test scene)"))
    pnginfo.add_text("attribution", str(source.get("imagery_attribution") or "Synthetic test scene"))
    if source.get("rgb"):
        pnginfo.add_text("source_rgb_sha256", str(source["rgb"]["sha256"]))
    if source.get("nir"):
        pnginfo.add_text("source_nir_sha256", str(source["nir"]["sha256"]))
    pnginfo.add_text("note", "Review overlay of CANDIDATE polygons only - not authoritative "
                             "geometry, no hole routing; human review required before any use.")
    Image.fromarray(ov).save(out_png, pnginfo=pnginfo)

    wld = paths.ensure_outside_repo(world_file_path(out_png))
    wld.write_text("\n".join(world_file_lines(bbox, rgb.shape[:2])) + "\n")
    prj = paths.ensure_outside_repo(out_png.with_suffix(".prj"))
    prj.write_text(CRS.from_user_input(crs).to_wkt() + "\n")

    def entry(p: Path) -> dict:
        return {"file": str(p), "sha256": sha256_bytes(p.read_bytes())}
    return {"file": str(out_png), "sha256": sha256_bytes(out_png.read_bytes()),
            "world_file": entry(wld), "crs_prj": entry(prj),
            "crs": crs, "bbox": list(bbox)}


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def detect_files(rgb_path: str, nir_path: str | None, bbox, crs: str, out_geojson: str | Path,
                 out_overlay: str | Path | None, params: dict | None = None, *, synthetic=False) -> dict:
    import paths
    out_geojson = paths.ensure_outside_repo(out_geojson)
    if out_overlay is not None:
        out_overlay = paths.ensure_outside_repo(out_overlay)
        out_overlay.parent.mkdir(parents=True, exist_ok=True)
    if crs != cfg.PILOT_CRS or not np.isfinite(bbox).all() or bbox[0]>=bbox[2] or bbox[1]>=bbox[3]:
        raise SystemExit("Expected positive EPSG:25832 extent")
    params = params or cfg.DETECT_PARAMS
    rgb = load_rgb(rgb_path)
    nir = load_band(nir_path) if nir_path else None
    if nir is not None and nir.shape != rgb.shape[:2]:
        raise SystemExit(f"NIR shape {nir.shape} != RGB shape {rgb.shape[:2]}")
    source = {
        "rgb": {"file": str(rgb_path), "sha256": sha256_bytes(Path(rgb_path).read_bytes())},
        "nir": ({"file": str(nir_path), "sha256": sha256_bytes(Path(nir_path).read_bytes())}
                if nir_path else None),
        "bbox": list(bbox), "crs": crs,
        "synthetic": synthetic,
        "imagery_license": None if synthetic else cfg.LICENSE,
        "imagery_attribution": "Synthetic test scene" if synthetic else cfg.ATTRIBUTION_ORTHO,
        "note": "Raw imagery is kept outside the git checkout; only candidate metadata may be committed, and only after human review.",
    }
    features, stats = detect_candidates(rgb, nir, bbox, crs, params, source)
    fc = to_geojson(features, source, params)
    out_geojson = Path(out_geojson)
    out_geojson.parent.mkdir(parents=True, exist_ok=True)
    gj_bytes = (json.dumps(fc, indent=2, ensure_ascii=False) + "\n").encode()
    out_geojson.write_bytes(gj_bytes)
    overlay_info = None
    if out_overlay is not None:
        overlay_info = write_georeferenced_overlay(rgb, features, bbox, crs, Path(out_overlay), source)
    stats["outputs"] = {
        "geojson": {"file": str(out_geojson), "sha256": sha256_bytes(gj_bytes)},
        "overlay": overlay_info,
    }
    stats["n_features"] = len(features)
    stats["n_rejected"] = len(stats.get("rejected", []))
    return stats


def parse_bbox(s: str):
    parts = [float(x) for x in s.split(",")]
    if len(parts) != 4:
        raise SystemExit("--bbox must be minx,miny,maxx,maxy")
    return tuple(parts)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("detect")
    d.add_argument("--rgb", required=True)
    d.add_argument("--nir", default=None)
    d.add_argument("--bbox", required=True, help="minx,miny,maxx,maxy in --crs")
    d.add_argument("--crs", default=cfg.PILOT_CRS)
    d.add_argument("--out", required=True, help="candidates GeoJSON path (outside the repo)")
    d.add_argument("--overlay", default=None, help="overlay PNG path (outside the repo)")
    args = ap.parse_args(argv)

    import paths
    out = paths.ensure_outside_repo(args.out)
    overlay = paths.ensure_outside_repo(args.overlay) if args.overlay else None
    stats = detect_files(args.rgb, args.nir, parse_bbox(args.bbox), args.crs, out, overlay)
    print(json.dumps({k: v for k, v in stats.items() if k != "source"}, indent=2, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
