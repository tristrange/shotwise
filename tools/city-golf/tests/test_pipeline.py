# /// script
# requires-python = ">=3.13"
# dependencies = ["numpy>=2.0", "pillow>=10.0", "pyproj>=3.6"]
# ///
"""Tests for the City Golf aerial candidate pipeline (synthetic imagery).

Run from the repo root:
    uv run --python 3.13 tools/city-golf/tests/test_pipeline.py
or with unittest discovery:
    uv run --python 3.13 -m unittest discover -s tools/city-golf/tests -v
"""

from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))

import pilot_config as cfg  # noqa: E402
import paths  # noqa: E402
import services  # noqa: E402
import detect as det  # noqa: E402
from tests.make_synthetic import build_scene, W, H, PX_M, BBOX, CRS  # noqa: E402


def iou(a: np.ndarray, b: np.ndarray) -> float:
    inter = np.logical_and(a, b).sum()
    union = np.logical_or(a, b).sum()
    return float(inter) / float(union) if union else 0.0


def ring_mask(ring_crs, bbox, shape) -> np.ndarray:
    """Rasterize a source-CRS ring back to a pixel mask for IoU checks."""
    from PIL import Image, ImageDraw
    minx, miny, maxx, maxy = bbox
    h, w = shape
    px_e = (maxx - minx) / w
    px_n = (maxy - miny) / h
    img = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(img)
    pts = [((x - minx) / px_e, (maxy - y) / px_n) for x, y in ring_crs]
    d.polygon(pts, fill=255)
    return np.asarray(img) > 127


class SyntheticSceneTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.scene = Path(cls.tmp.name) / "scene"
        cls.meta = build_scene(cls.scene)
        cls.rgb = det.load_rgb(cls.scene / "synthetic_rgb.png")
        cls.nir = det.load_band(cls.scene / "synthetic_nir.png")
        cls.gt = {c: np.load(cls.scene / f"gt_{c}.npy") for c in ("green", "fairway", "bunker", "water")}
        cls.features, cls.stats = det.detect_candidates(
            cls.rgb, cls.nir, BBOX, CRS, cfg.DETECT_PARAMS,
            {"rgb": {"file": "synthetic", "sha256": "n/a"}})

    def by_class(self, cls):
        return [f for f in self.features if f["class"] == cls]

    def test_greens_detected(self):
        greens = self.by_class("green")
        self.assertGreaterEqual(len(greens), 2, f"expected 2 greens, got {len(greens)}")
        gt = self.gt["green"]
        best = max(iou(ring_mask(f["ring_crs"], BBOX, (H, W)), gt) for f in greens)
        self.assertGreaterEqual(best, 0.5, "best green IoU too low")
        for f in greens:
            self.assertGreater(f["area_m2"], 60)

    def test_fairway_detected(self):
        fw = self.by_class("fairway")
        self.assertEqual(len(fw), 1, f"expected 1 fairway blob, got {len(fw)}")
        self.assertGreaterEqual(iou(ring_mask(fw[0]["ring_crs"], BBOX, (H, W)), self.gt["fairway"]), 0.4)

    def test_bunkers_detected(self):
        bk = self.by_class("bunker")
        self.assertEqual(len(bk), 2, f"expected 2 bunkers, got {len(bk)}")
        gt = self.gt["bunker"]
        for f in bk:
            self.assertGreaterEqual(iou(ring_mask(f["ring_crs"], BBOX, (H, W)), gt), 0.3)

    def test_water_detected_with_nir(self):
        wa = self.by_class("water")
        self.assertEqual(len(wa), 1, f"expected 1 water blob, got {len(wa)}")
        self.assertGreaterEqual(iou(ring_mask(wa[0]["ring_crs"], BBOX, (H, W)), self.gt["water"]), 0.5)

    def test_water_fallback_without_nir(self):
        feats, _ = det.detect_candidates(self.rgb, None, BBOX, CRS, cfg.DETECT_PARAMS, {})
        wa = [f for f in feats if f["class"] == "water"]
        self.assertEqual(len(wa), 1, "water fallback (no NIR) should still find the pond")

    def test_no_false_positives_on_plain_rough(self):
        rng = np.random.default_rng(3)
        plain = np.clip(np.array([120, 140, 90]) + rng.normal(0, 5, (H, W, 3)), 0, 255).astype(np.uint8)
        nir_plain = np.clip(180 + rng.normal(0, 5, (H, W)), 0, 255).astype(np.uint8)
        feats, _ = det.detect_candidates(plain, nir_plain, BBOX, CRS, cfg.DETECT_PARAMS, {})
        self.assertEqual(feats, [], f"plain rough must yield zero candidates, got {len(feats)}")

    def test_features_are_candidates_only(self):
        for f in self.features:
            self.assertEqual(f["class"], f["class"])  # sanity
        fc = det.to_geojson(self.features, {"rgb": {"file": "s", "sha256": "x"}}, cfg.DETECT_PARAMS)
        for feat in fc["features"]:
            self.assertEqual(feat["properties"]["status"], "candidate")
            self.assertEqual(feat["properties"]["verification"], "unverified")
            self.assertEqual(feat["geometry"]["type"], "Polygon")
            lon, lat = feat["geometry"]["coordinates"][0][0]
            self.assertTrue(8 < lon < 16 and 54 < lat < 58, "must be WGS84 Denmark")

    def test_determinism(self):
        f2, _ = det.detect_candidates(self.rgb, self.nir, BBOX, CRS, cfg.DETECT_PARAMS, {})
        a = json.dumps(det.to_geojson(self.features, {}, cfg.DETECT_PARAMS), sort_keys=True)
        b = json.dumps(det.to_geojson(f2, {}, cfg.DETECT_PARAMS), sort_keys=True)
        self.assertEqual(a, b)


class PipelineFilesTest(unittest.TestCase):
    def test_detect_files_writes_sha_report(self):
        with tempfile.TemporaryDirectory() as tmp:
            scene = Path(tmp) / "scene"
            meta = build_scene(scene)
            out = Path(tmp) / "out"
            stats = det.detect_files(str(scene / "synthetic_rgb.png"), str(scene / "synthetic_nir.png"),
                                     tuple(meta["bbox"]), meta["crs"],
                                     out / "candidates.geojson", out / "review" / "overlay.png")
            self.assertTrue((out / "review" / "overlay.png").is_file())
            gj = out / "candidates.geojson"
            self.assertTrue(gj.exists())
            self.assertEqual(stats["outputs"]["geojson"]["sha256"],
                             hashlib.sha256(gj.read_bytes()).hexdigest())
            fc = json.loads(gj.read_text())
            self.assertEqual(fc["type"], "FeatureCollection")
            self.assertGreater(len(fc["features"]), 0)
            self.assertEqual(fc["license"], cfg.LICENSE)

    def test_fetch_rejects_error_documents_before_writing(self):
        import fetch_wms
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as tmp, patch.object(fetch_wms, "http_get_bytes", return_value=(200, b"<xml>secret</xml>", "text/xml")):
            with self.assertRaises(SystemExit) as exc:
                fetch_wms.fetch_tiles("ortofoto_foraar_wms", cfg.FEATURE_BBOX, CRS, 0.125, Path(tmp), "secret")
            self.assertNotIn("secret", str(exc.exception))
            self.assertEqual(list(Path(tmp).iterdir()), [])

    def test_privacy_guard(self):
        root = paths.repo_root()
        with self.assertRaises(ValueError):
            paths.ensure_outside_repo(root / "tools" / "city-golf" / "x.png")
        with self.assertRaises(ValueError):
            paths.ensure_outside_repo(root / "docs" / "out.geojson")
        outside = paths.ensure_outside_repo(Path(tempfile.gettempdir()) / "cg-ok.png")
        self.assertEqual(outside, (Path(tempfile.gettempdir()) / "cg-ok.png").resolve())
        self.assertNotEqual(paths.private_root(), paths.repo_root())
        try:
            paths.private_root().relative_to(paths.repo_root())
            self.fail("private root must be outside the repo")
        except ValueError:
            pass

    def test_probe_structure_with_stub_opener(self):
        def fake(url, timeout=20, headers=None):
            return {"url": url, "status": 401, "bytes_read": 0, "content_type": ""}
        report = services.probe_all(opener=fake)
        self.assertIn("services", report)
        self.assertEqual(report["services"]["ortofoto_foraar_wms"]["probe"]["status"], 401)
        for name, svc in cfg.SERVICES.items():
            if svc.get("probe_url"):
                self.assertNotIn("apikey", svc["probe_url"])
                self.assertTrue(svc["probe_url"].startswith("https://"))

    def test_fetch_refuses_without_key(self):
        import fetch_wms
        import os
        old = os.environ.pop("DATAFORDELER_APIKEY", None)
        try:
            with self.assertRaises(SystemExit) as ctx:
                fetch_wms.main(["fetch", "--out-dir", tempfile.mkdtemp()])
            self.assertIn("DATAFORDELER_APIKEY", str(ctx.exception))
        finally:
            if old:
                os.environ["DATAFORDELER_APIKEY"] = old

    def test_redact_hides_key(self):
        import fetch_wms
        url = "https://wms.datafordeler.dk/x/WMS?apikey=SECRET123&service=WMS"
        r = fetch_wms.redact(url)
        self.assertNotIn("SECRET123", r)
        self.assertIn("<redacted>", r)


if __name__ == "__main__":
    unittest.main(verbosity=2)
