# /// script
# requires-python = ">=3.13"
# dependencies = ["numpy>=2.0", "pillow>=10.0", "pyproj>=3.6"]
# ///
"""Tests for the City Golf aerial candidate pipeline (synthetic imagery).

Run from the repo root:
    uv run --python 3.13 tools/city-golf/tests/test_pipeline.py
or with unittest discovery:
    uv run --python 3.13 --with numpy,pillow,pyproj -m unittest discover -s tools/city-golf/tests -v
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

    def test_local_prompt_excludes_disconnected_lookalike(self):
        image = np.zeros((100, 160, 3), dtype=np.uint8)
        image[20:80, 10:60] = image[20:80, 100:150] = [155, 166, 152]
        params = dict(cfg.DETECT_PARAMS, seeds=[["green", 35, 40, 16]])
        features, stats = det.detect_candidates(image, None, (0, 0, 160, 100), CRS, params, {})
        self.assertEqual(stats["counts"]["green"], 1)
        self.assertLess(features[0]["bbox_crs"][2], 80)
        with self.assertRaises(ValueError):
            det.seeded_masks(image, [["green", -1, 0, 10]])

    def test_prompt_file_bound_to_source_hash_and_extent(self):
        import pipeline
        rgb = self.scene / "synthetic_rgb.png"
        prompts = self.scene / "prompts.json"
        for sha, error in [("wrong", "image"), (hashlib.sha256(rgb.read_bytes()).hexdigest(), "extent")]:
            prompts.write_text(json.dumps({"sha256": sha, "bbox": [1,2,3,4], "crs": CRS}))
            with self.assertRaisesRegex(SystemExit, error):
                pipeline.main(["detect", "--seeds", str(prompts), "--rgb", str(rgb),
                               "--bbox", ",".join(map(str,BBOX)), "--out-dir", str(self.scene)])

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

    def test_connection_errors_do_not_echo_authenticated_url(self):
        import fetch_wms
        from unittest.mock import patch
        with patch("urllib.request.OpenerDirector.open", side_effect=OSError("apikey=SECRET123")):
            with self.assertRaises(SystemExit) as exc:
                fetch_wms.http_get_bytes("https://example.org/?apikey=SECRET123")
            self.assertNotIn("SECRET123", str(exc.exception))

    def test_successful_fetch_retains_redacted_provenance(self):
        import fetch_wms
        import io
        from PIL import Image
        from unittest.mock import patch
        buf = io.BytesIO()
        Image.new("RGB", (16, 16)).save(buf, "PNG")
        with tempfile.TemporaryDirectory() as tmp, patch.object(
                fetch_wms, "http_get_bytes", return_value=(200, buf.getvalue(), "image/png")):
            bbox = (724700,6171600,724702,6171602)
            result = fetch_wms.fetch_tiles("ortofoto_foraar_wms", bbox, CRS, 0.125, Path(tmp), "SECRET123")
            self.assertNotIn("SECRET123", (Path(tmp) / "fetch-manifest.json").read_text())
            self.assertEqual(result["attribution"], cfg.ATTRIBUTION_ORTHO)
            self.assertEqual(result["tiles"][0]["bbox"], list(bbox))
            with self.assertRaises(SystemExit):
                fetch_wms.fetch_tiles("ortofoto_foraar_wms", bbox, CRS, 0.25, Path(tmp), "SECRET123")

    def test_redact_hides_key(self):
        import fetch_wms
        url = "https://wms.datafordeler.dk/x/WMS?apikey=SECRET123&service=WMS"
        r = fetch_wms.redact(url)
        self.assertNotIn("SECRET123", r)
        self.assertIn("<redacted>", r)


class CoordinateTransformTest(unittest.TestCase):
    """Source-CRS -> WGS84 coordinate transformations used at export."""

    def test_known_pilot_point_transform(self):
        from pyproj import Transformer
        tr = Transformer.from_crs(cfg.PILOT_CRS, "EPSG:4326", always_xy=True)
        lon, lat = tr.transform(*cfg.COURSE_POINT_EPSG25832)
        elon, elat = cfg.COURSE_POINT_WGS84
        self.assertAlmostEqual(lon, elon, places=4)
        self.assertAlmostEqual(lat, elat, places=4)

    def test_roundtrip_25832_4326(self):
        from pyproj import Transformer
        fwd = Transformer.from_crs(cfg.PILOT_CRS, "EPSG:4326", always_xy=True)
        back = Transformer.from_crs("EPSG:4326", cfg.PILOT_CRS, always_xy=True)
        x, y = cfg.COURSE_POINT_EPSG25832
        x2, y2 = back.transform(*fwd.transform(x, y))
        self.assertAlmostEqual(x, x2, places=6)
        self.assertAlmostEqual(y, y2, places=6)

    def test_geojson_rings_match_source_transform(self):
        from pyproj import Transformer
        with tempfile.TemporaryDirectory() as tmp:
            scene = Path(tmp) / "scene"
            meta = build_scene(scene)
            rgb = det.load_rgb(scene / "synthetic_rgb.png")
            nir = det.load_band(scene / "synthetic_nir.png")
            feats, _ = det.detect_candidates(rgb, nir, tuple(meta["bbox"]), meta["crs"],
                                             cfg.DETECT_PARAMS, {})
            self.assertGreater(len(feats), 0)
            fc = det.to_geojson(feats, {}, cfg.DETECT_PARAMS)
            tr = Transformer.from_crs(meta["crs"], "EPSG:4326", always_xy=True)
            minx, miny, maxx, maxy = meta["bbox"]
            self.assertEqual(len(fc["features"]), len(feats))
            for f, feat in zip(feats, fc["features"]):
                ring = feat["geometry"]["coordinates"][0]
                self.assertEqual(len(ring), len(f["ring_crs"]))
                for (x, y), (lon, lat) in zip(f["ring_crs"], ring):
                    elon, elat = tr.transform(x, y)
                    self.assertAlmostEqual(lon, elon, places=9)
                    self.assertAlmostEqual(lat, elat, places=9)
                    self.assertTrue(minx - 1e-6 <= x <= maxx + 1e-6)
                    self.assertTrue(miny - 1e-6 <= y <= maxy + 1e-6)


class InvalidRingTest(unittest.TestCase):
    """Invalid ring topology must be rejected before candidate export."""

    SQ = [(0.0, 0.0), (10.0, 0.0), (10.0, 10.0), (0.0, 10.0), (0.0, 0.0)]

    def test_rejects_vertex_on_edge_and_nonfinite_coordinates(self):
        for x in (2, float("nan"), float("inf")):
            ring = [(0, 0), (4, 0), (4, 4), (x, 0), (0, 4), (0, 0)]
            self.assertFalse(det.validate_ring(ring)[0])

    def test_small_geographic_ring_is_not_degenerate(self):
        ring = [(12.5 + x/1e6, 55.6 + y/1e6) for x, y in self.SQ]
        self.assertTrue(det.validate_ring(ring)[0])

    def test_valid_square_accepted(self):
        ok, reason = det.validate_ring(self.SQ)
        self.assertTrue(ok, reason)
        self.assertAlmostEqual(det.ring_signed_area(self.SQ), 100.0)

    def test_unclosed_rejected(self):
        ok, reason = det.validate_ring(self.SQ[:-1])
        self.assertFalse(ok)
        self.assertIn("closed", reason)

    def test_too_few_points_rejected(self):
        ok, _ = det.validate_ring([(0.0, 0.0), (1.0, 0.0), (0.0, 0.0)])
        self.assertFalse(ok)

    def test_zero_area_rejected(self):
        ok, reason = det.validate_ring([(0.0, 0.0), (5.0, 0.0), (10.0, 0.0), (0.0, 0.0)])
        self.assertFalse(ok)
        self.assertIn("zero area", reason)

    def test_consecutive_duplicate_rejected(self):
        ring = [(0.0, 0.0), (0.0, 0.0), (10.0, 0.0), (10.0, 10.0), (0.0, 10.0), (0.0, 0.0)]
        ok, reason = det.validate_ring(ring)
        self.assertFalse(ok)
        self.assertIn("duplicate", reason)

    def test_repeated_vertex_rejected(self):
        pinch = [(0.0, 0.0), (5.0, 5.0), (10.0, 0.0), (5.0, 5.0), (0.0, 10.0), (0.0, 0.0)]
        ok, reason = det.validate_ring(pinch)
        self.assertFalse(ok)
        self.assertIn("repeated vertex", reason)

    def test_bowtie_self_intersection_rejected(self):
        bowtie = [(0.0, 0.0), (10.0, 10.0), (10.0, 0.0), (0.0, 10.0), (0.0, 0.0)]
        self.assertTrue(det.ring_self_intersects(bowtie))
        ok, reason = det.validate_ring(bowtie)
        self.assertFalse(ok)
        self.assertIn("self-intersect", reason)

    def test_to_geojson_refuses_invalid_ring(self):
        bad = {"id": "green-001", "class": "green", "crs": cfg.PILOT_CRS,
               "ring_crs": [(724700.0, 6171700.0), (724710.0, 6171710.0),
                            (724710.0, 6171700.0), (724700.0, 6171710.0),
                            (724700.0, 6171700.0)],
               "area_m2": 100.0, "n_pixels": 100, "shape_score": 0.5,
               "bbox_crs": [724700.0, 6171700.0, 724710.0, 6171710.0]}
        with self.assertRaises(ValueError):
            det.to_geojson([bad], {}, cfg.DETECT_PARAMS)

    def test_exported_geojson_contains_only_valid_rings(self):
        with tempfile.TemporaryDirectory() as tmp:
            scene = Path(tmp) / "scene"
            meta = build_scene(scene)
            out = Path(tmp) / "out"
            det.detect_files(str(scene / "synthetic_rgb.png"), str(scene / "synthetic_nir.png"),
                             tuple(meta["bbox"]), meta["crs"],
                             out / "candidates.geojson", out / "overlay.png")
            fc = json.loads((out / "candidates.geojson").read_text())
            self.assertGreater(len(fc["features"]), 0)
            for feat in fc["features"]:
                ring = [tuple(p) for p in feat["geometry"]["coordinates"][0]]
                ok, reason = det.validate_ring(ring)
                self.assertTrue(ok, f"{feat['id']}: {reason}")
                self.assertEqual(feat["properties"]["status"], "candidate")
                self.assertEqual(feat["properties"]["verification"], "unverified")


class GeoreferencedOverlayTest(unittest.TestCase):
    """Review overlay is georeferenced: world file + CRS sidecar + PNG metadata."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.scene = Path(cls.tmp.name) / "scene"
        cls.meta = build_scene(cls.scene)
        cls.out = Path(cls.tmp.name) / "out"
        cls.rgb_path = cls.scene / "synthetic_rgb.png"
        cls.nir_path = cls.scene / "synthetic_nir.png"
        cls.overlay = cls.out / "review" / "overlay.png"
        cls.stats = det.detect_files(str(cls.rgb_path), str(cls.nir_path),
                                     tuple(cls.meta["bbox"]), cls.meta["crs"],
                                     cls.out / "candidates.geojson", cls.overlay)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_world_file_path_suffixes(self):
        self.assertEqual(det.world_file_path(Path("a/b.png")).suffix, ".pgw")
        self.assertEqual(det.world_file_path(Path("a/b.jpg")).suffix, ".jgw")
        self.assertEqual(det.world_file_path(Path("a/b.tif")).suffix, ".tfw")
        self.assertEqual(det.world_file_path(Path("a/b.xyz")).suffix, ".wld")

    def test_world_file_values_match_geotransform(self):
        pgw = det.world_file_path(self.overlay)
        self.assertTrue(pgw.is_file())
        vals = [float(x) for x in pgw.read_text().split()[:6]]
        minx, miny, maxx, maxy = self.meta["bbox"]
        w, h = self.meta["size"]
        px_e = (maxx - minx) / w
        px_n = (maxy - miny) / h
        self.assertAlmostEqual(vals[0], px_e, places=9)
        self.assertEqual(vals[1], 0.0)
        self.assertEqual(vals[2], 0.0)
        self.assertAlmostEqual(vals[3], -px_n, places=9)
        self.assertAlmostEqual(vals[4], minx + px_e / 2.0, places=6)
        self.assertAlmostEqual(vals[5], maxy - px_n / 2.0, places=6)

    def test_prj_sidecar_is_source_crs_wkt(self):
        from pyproj import CRS
        prj = self.overlay.with_suffix(".prj")
        self.assertTrue(prj.is_file())
        self.assertEqual(CRS.from_wkt(prj.read_text().strip()).to_epsg(), 25832)

    def test_png_metadata_preserves_status_provenance_attribution(self):
        from PIL import Image
        img = Image.open(self.overlay)
        self.assertEqual(img.info.get("status"), "candidate")
        self.assertEqual(img.info.get("verification"), "unverified")
        self.assertEqual(img.info.get("crs"), cfg.PILOT_CRS)
        self.assertEqual(img.info.get("license"), cfg.LICENSE)
        self.assertEqual(img.info.get("attribution"), cfg.ATTRIBUTION_ORTHO)
        self.assertEqual(img.info.get("source_rgb_sha256"),
                         hashlib.sha256(self.rgb_path.read_bytes()).hexdigest())
        self.assertEqual(img.info.get("source_nir_sha256"),
                         hashlib.sha256(self.nir_path.read_bytes()).hexdigest())
        self.assertIn("CANDIDATE", img.info.get("note", ""))

    def test_stats_list_all_output_files_with_sha(self):
        ov = self.stats["outputs"]["overlay"]
        overlay = self.overlay.resolve()
        self.assertEqual(ov["file"], str(overlay))
        self.assertEqual(ov["world_file"]["file"], str(det.world_file_path(overlay)))
        self.assertEqual(ov["crs_prj"]["file"], str(overlay.with_suffix(".prj")))
        for key in ("file", "world_file", "crs_prj"):
            entry = ov[key] if key != "file" else ov
            p = Path(entry["file"])
            self.assertTrue(p.is_file(), str(p))
            self.assertEqual(entry["sha256"], hashlib.sha256(p.read_bytes()).hexdigest())
        gj = self.stats["outputs"]["geojson"]
        self.assertEqual(gj["sha256"], hashlib.sha256((self.out / "candidates.geojson").read_bytes()).hexdigest())

    def test_geojson_preserves_provenance_and_attribution(self):
        fc = json.loads((self.out / "candidates.geojson").read_text())
        self.assertEqual(fc["license"], cfg.LICENSE)
        self.assertEqual(fc["attribution"], cfg.ATTRIBUTION_ORTHO)
        self.assertEqual(fc["source"]["rgb"]["sha256"],
                         hashlib.sha256(self.rgb_path.read_bytes()).hexdigest())
        self.assertEqual(fc["source"]["nir"]["sha256"],
                         hashlib.sha256(self.nir_path.read_bytes()).hexdigest())
        self.assertEqual(fc["source"]["crs"], cfg.PILOT_CRS)
        self.assertEqual(fc["source"]["bbox"], list(self.meta["bbox"]))
        for feat in fc["features"]:
            self.assertEqual(feat["properties"]["status"], "candidate")
            self.assertEqual(feat["properties"]["verification"], "unverified")


class SeparationTest(unittest.TestCase):
    """Detection outputs (incl. overlay sidecars) must stay outside the git checkout."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.scene = Path(cls.tmp.name) / "scene"
        cls.meta = build_scene(cls.scene)
        cls.rgb = str(cls.scene / "synthetic_rgb.png")
        cls.nir = str(cls.scene / "synthetic_nir.png")

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def _run(self, out_geojson, out_overlay):
        return det.detect_files(self.rgb, self.nir, tuple(self.meta["bbox"]), self.meta["crs"],
                                out_geojson, out_overlay)

    def test_all_outputs_and_sidecars_outside_repo(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "run"
            stats = self._run(out / "candidates.geojson", out / "review" / "overlay.png")
            root = paths.repo_root()
            files = [Path(stats["outputs"]["geojson"]["file"]),
                     Path(stats["outputs"]["overlay"]["file"]),
                     Path(stats["outputs"]["overlay"]["world_file"]["file"]),
                     Path(stats["outputs"]["overlay"]["crs_prj"]["file"])]
            self.assertEqual(len(files), 4)
            for p in files:
                self.assertTrue(p.is_file(), str(p))
                with self.assertRaises(ValueError):
                    p.resolve().relative_to(root)
                paths.ensure_outside_repo(p)  # must not raise

    def test_overlay_inside_repo_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                self._run(Path(tmp) / "c.geojson",
                          paths.repo_root() / "tools" / "city-golf" / "overlay.png")

    def test_geojson_inside_repo_refused(self):
        with self.assertRaises(ValueError):
            self._run(paths.repo_root() / "tools" / "city-golf" / "c.geojson", None)


if __name__ == "__main__":
    unittest.main(verbosity=2)
