# /// script
# requires-python = ">=3.13"
# dependencies = ["numpy>=2.0", "pillow>=10.0"]
# ///
"""Build a deterministic synthetic RGB+NIR scene with known ground truth.

Used by the test suite and by `pipeline.py demo` when no real imagery access
exists (Datafordeler requires a free API key; anonymous probes return 401).
The scene mimics the pilot-area feature groups: fairway strip, greens,
bunkers, a water pond, plus distractors (rough, building, asphalt path).

Colors are chosen to sit clearly inside the detect.py threshold families:
  rough (120,140,90) / fairway (150,205,120) / green (50,130,50) /
  bunker (235,225,185) / water (50,90,130, NIR 30) / building (170,170,170) /
  asphalt (100,100,100).
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

W, H = 1200, 900
PX_M = 0.125
BBOX = (724900.0, 6171600.0, 724900.0 + W * PX_M, 6171600.0 + H * PX_M)  # minx,miny,maxx,maxy
CRS = "EPSG:25832"

BACKGROUND = {"rgb": (120, 140, 90), "nir": 180}
PALETTE = {
    "fairway": {"rgb": (150, 205, 120), "nir": 170},
    "green": {"rgb": (50, 130, 50), "nir": 160},
    "bunker": {"rgb": (235, 225, 185), "nir": 200},
    "water": {"rgb": (50, 90, 130), "nir": 30},
    "building": {"rgb": (170, 170, 170), "nir": 120},
    "asphalt": {"rgb": (100, 100, 100), "nir": 100},
}

# ground-truth shapes in pixel coords (x=col, y=row)
SHAPES = {
    "fairway": [("rrect", (600, 450), (520, 90), 20.0)],
    "green": [("circle", (300, 250), 40), ("circle", (900, 650), 38)],
    "bunker": [("ellipse", (350, 300), (26, 15)), ("ellipse", (880, 600), (30, 20))],
    "water": [("circle", (760, 240), 48)],
    "building": [("rect", (950, 750), (1100, 850))],
    "asphalt": [("line", (0, 700), (1200, 760), 12)],
}


def _draw_mask(cls: str) -> np.ndarray:
    m = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(m)
    for shape in SHAPES[cls]:
        kind = shape[0]
        if kind == "circle":
            _, (cx, cy), r = shape
            d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
        elif kind == "ellipse":
            _, (cx, cy), (rx, ry) = shape
            d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=255)
        elif kind == "rect":
            _, (x0, y0), (x1, y1) = shape
            d.rectangle([x0, y0, x1, y1], fill=255)
        elif kind == "line":
            _, (x0, y0), (x1, y1), wd = shape
            d.line([x0, y0, x1, y1], fill=255, width=wd)
        elif kind == "rrect":
            _, (cx, cy), (lw, lh), deg = shape
            import math
            rad = math.radians(deg)
            cos, sin = math.cos(rad), math.sin(rad)
            pts = []
            for dx, dy in [(-lw / 2, -lh / 2), (lw / 2, -lh / 2), (lw / 2, lh / 2), (-lw / 2, lh / 2)]:
                pts.append((cx + dx * cos - dy * sin, cy + dx * sin + dy * cos))
            d.polygon(pts, fill=255)
    return np.asarray(m) > 127


def build_scene(out_dir: str | Path, seed: int = 7) -> dict:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(seed)
    gt = {cls: _draw_mask(cls) for cls in SHAPES}
    rgb = np.zeros((H, W, 3), np.uint8)
    nir = np.zeros((H, W), np.uint8)
    rgb[:] = BACKGROUND["rgb"]
    nir[:] = BACKGROUND["nir"]
    for cls, mask in gt.items():
        rgb[mask] = PALETTE[cls]["rgb"]
        nir[mask] = PALETTE[cls]["nir"]
    rgb = np.clip(rgb.astype(np.int16) + rng.normal(0, 5, rgb.shape), 0, 255).astype(np.uint8)
    nir = np.clip(nir.astype(np.int16) + rng.normal(0, 5, nir.shape), 0, 255).astype(np.uint8)
    Image.fromarray(rgb).save(out / "synthetic_rgb.png")
    Image.fromarray(nir).save(out / "synthetic_nir.png")
    np.save(out / "gt_green.npy", gt["green"])
    np.save(out / "gt_fairway.npy", gt["fairway"])
    np.save(out / "gt_bunker.npy", gt["bunker"])
    np.save(out / "gt_water.npy", gt["water"])
    meta = {"bbox": list(BBOX), "crs": CRS, "px_m": PX_M, "size": [W, H], "seed": seed,
            "note": "synthetic test scene; not real imagery"}
    (out / "scene_meta.json").write_text(json.dumps(meta, indent=2) + "\n")
    return meta


if __name__ == "__main__":
    import sys
    meta = build_scene(sys.argv[1] if len(sys.argv) > 1 else "/tmp/city-golf-synthetic")
    print(json.dumps(meta, indent=2))
