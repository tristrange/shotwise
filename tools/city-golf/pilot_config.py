"""Pilot configuration for the City Golf Copenhagen aerial candidate tool.

Single source of truth for the pilot area, the official Danish service
endpoints (verified against primary sources on 2026-12-14; see
docs/city-golf-aerial.md), attribution strings and detection defaults.

No credentials are ever stored here. The Datafordeler API key is read from
the DATAFORDELER_APIKEY environment variable at fetch time only.
"""

from __future__ import annotations

# --- Pilot area -------------------------------------------------------------
# City Golf Copenhagen, Center Boulevard 4, DK-2300 Koebenhavn S (approx
# 55.6394, 12.5748), per docs/caddie-geodata-dk.md and docs/caddie-city-golf.md.
PILOT_WGS84_BBOX = (12.566, 55.632, 12.584, 55.647)  # minlon, minlat, maxlon, maxlat
PILOT_EPSG25832_BBOX = (724373.92, 6170892.10, 725592.20, 6172618.68)  # minx, miny, maxx, maxy
COURSE_POINT_WGS84 = (12.5748, 55.6394)
COURSE_POINT_EPSG25832 = (724970.95, 6171743.59)
FEATURE_BBOX = (724700, 6171600, 724828, 6171728)
PILOT_CRS = "EPSG:25832"  # UTM32 ETRS89 / DVR90, native CRS of the ortho services

# --- Official services (primary sources verified 2026-12-14) ---------------
# Access for all Datafordeler geodata services is "API-key or OAuth"; the key
# is appended as ?apikey=... (never stored in this repo). Anonymous requests
# were probed on 2026-12-14 and returned HTTP 401 (see docs/city-golf-aerial.md).
SERVICES = {
    "ortofoto_foraar_wms": {
        "title": "GeoDanmark Ortofoto foraar WMS (2025 vintage, RGBNir, EPSG:25832)",
        "page": "https://datafordeler.dk/dataoversigt/geodanmark-ortofoto/ortofoto-foraar-wms/",
        "url_template": "https://wms.datafordeler.dk/GeoDanmarkOrto/orto_foraar/1.0.0/WMS?apikey={apikey}",
        "probe_url": "https://wms.datafordeler.dk/GeoDanmarkOrto/orto_foraar/1.0.0/WMS?service=WMS&request=GetCapabilities",
        "layers": ["orto_foraar"],
        "formats": ["image/png", "image/jpeg"],
        "crs": ["EPSG:25832"],
        "access": "API-key~OAuth",
        "note": "Annual Mar 1 - May 1; standard 15 cm GSD resampled to 12.5 cm pixel; some communes 10 cm; 4-channel RGBNir 32-bit.",
    },
    "ortofoto_foraar_wmts": {
        "title": "GeoDanmark Ortofoto foraar WMTS (tiled, ~10x faster than WMS)",
        "page": "https://datafordeler.dk/dataoversigt/geodanmark-ortofoto/ortofoto-foraar-wmts/",
        "url_template": "https://wmts.datafordeler.dk/GeoDanmarkOrto/orto_foraar_wmts/1.0.0/WMTS?apikey={apikey}",
        "probe_url": "https://wmts.datafordeler.dk/GeoDanmarkOrto/orto_foraar_wmts/1.0.0/WMTS?service=WMTS&request=GetCapabilities",
        "layers": ["orto_foraar_wmts"],
        "formats": ["image/jpeg"],
        "access": "API-key~OAuth",
    },
    "ortofoto_fildownload_raster": {
        "title": "GeoDanmark Ortofoto Fildownload (Raster): GeoDKO10cm / GeoDKO12,5cm, 1x1 km GeoTIFF tiles on DDQN, via Datafordeler REST API",
        "page": "https://datafordeler.dk/dataoversigt/geodanmark-ortofoto/geodanmark-ortofoto-fildownload-raster/",
        "url_template": None,  # REST API, requires user + IT-system + API key
        "probe_url": None,
        "access": "API-key~OAuth (REST)",
        "note": "Best path for local classical CV: download the 1x1 km GeoTIFF tile(s) covering the pilot bbox once, then process offline.",
    },
    "dhm_wms": {
        "title": "DHM WMS (current height model): DHM/Terraen, DHM/Overflade, DHM/Hoejdekurver + skyggekort (hillshade)",
        "page": "https://datafordeler.dk/dataoversigt/danmarks-hoejdemodel-dhm/dhm-wms/",
        "url_template": "https://wms.datafordeler.dk/DHMNedboer/dhm/1.0.0/WMS?apikey={apikey}",
        "probe_url": "https://wms.datafordeler.dk/DHMNedboer/dhm/1.0.0/WMS?service=WMS&request=GetCapabilities",
        "layers": ["dhm_overflade_skyggekort", "dhm_terraen_skyggekort", "dhm_overflade", "dhm_terraen"],
        "formats": ["image/png", "image/jpeg"],
        "crs": ["EPSG:25832"],
        "access": "API-key~OAuth",
    },
    "dhm_2023_historik_wms": {
        "title": "DHM 2023 Historik WMS (2019-2023 archive)",
        "page": "https://datafordeler.dk/dataoversigt/danmarks-hoejdemodel-historisk-dhm/dhm-2023-historik-wms/",
        "url_template": "https://wms.datafordeler.dk/DHM2023/dhm2023/1.0.0/WMS?apikey={apikey}",
        "probe_url": "https://wms.datafordeler.dk/DHM2023/dhm2023/1.0.0/WMS?service=WMS&request=GetCapabilities",
        "layers": ["dhm2023"],
        "access": "API-key~OAuth",
    },
    "dhm_hillshade_wmts": {
        "title": "Overflade skyggekort WMTS (hillshade)",
        "page": "https://datafordeler.dk/dataoversigt/danmarks-hoejdemodel-dhm/overflade-skyggekort-wmts/",
        "url_template": "https://wmts.datafordeler.dk/DHMSkyggekort/dhm_overflade_skyggekort/1.0.0/WMTS?apikey={apikey}",
        "probe_url": "https://wmts.datafordeler.dk/DHMSkyggekort/dhm_overflade_skyggekort/1.0.0/WMTS?service=WMTS&request=GetCapabilities",
        "layers": ["dhm_overflade_skyggekort"],
        "access": "API-key~OAuth",
    },
    "skraafoto_stac_api": {
        "title": "Skraafoto STAC API v2 (oblique imagery 2017/2019/2021/2023/2025; next flight 2027); images as COG via cdn.dataforsyningen.dk/skraafoto_server",
        "page": "https://dataforsyningen.dk/data/skrfoto",
        "docs": "https://docs.dataforsyningen.dk/skraafoto",
        "api_docs": "https://github.com/SDFIdk/skraafoto_stac_public/blob/main/dokumentation.md",
        "url_template": "https://api.dataforsyningen.dk/rest/skraafoto_api/v1.0/search (header: token: {token})",
        "probe_url": "https://api.dataforsyningen.dk/rest/skraafoto_api/v1.0",
        "collections": ["skraafotos2017", "skraafotos2019", "skraafotos2021", "skraafotos2023", "skraafotos2025"],
        "access": "token required (obtained via dataforsyningen.dk registration); 401 without",
    },
}

# --- Free account / key setup (primary sources) ----------------------------
ACCOUNT_SETUP = {
    "portal": "https://portal.datafordeler.dk/",
    "admin_guide": "https://datafordeler.dk/vejledning/brugeradgang/brugeroprettelse/",
    "guide_pdf": "https://datafordeler.dk/media/jajckqtc/guide-til-brugeroprettelse-paa-datafordeler-administration.pdf",
    "steps": [
        "1. Create a user on Datafordeler Administration (https://portal.datafordeler.dk/) with e-mail/password or MitID. Production and test are separate environments; create the user in each environment you need.",
        "2. Log in and create an IT-system (\"IT-system\") in Administration.",
        "3. Under the IT-system create an API key (or OAuth shared secret). This is free for the frie geografiske data (CC BY 4.0) services.",
        "4. Append the key to service URLs as ?apikey=<key> (WMS/WMTS) or use it for the REST fildownload API. For Skraafoto STAC API obtain a token via dataforsyningen.dk and send it as the 'token' header.",
        "5. Never commit the key: this repo reads it only from the DATAFORDELER_APIKEY environment variable at fetch time.",
    ],
}

# --- License / attribution (primary sources) --------------------------------
LICENSE = "CC BY 4.0 (Creative Commons Attribution 4.0 International)"
LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/"
TERMS_URL = "https://dataforsyningen.dk/terms"
TERMS_PDF = "https://dataforsyningen.dk/asset/PDF/rettigheder_vilkaar/Vilk%C3%A5r%20for%20frie%20geografiske%20data%20og%20CC%20BY%204_0%20licens.pdf"
GEODANMARK_TERMS = "https://www.geodanmark.dk/home/vejledninger/vilkaar-for-data-anvendelse/"
ATTRIBUTION_ORTHO = (
    "@geodanmark https://www.geodanmark.dk/home/vejledninger/vilkaar-for-data-anvendelse/ - GeoDanmark Ortofoto, "
    "Klimadatastyrelsen (Dataforsyningen/Datafordeleren), licens CC BY 4.0 - "
    "https://creativecommons.org/licenses/by/4.0/ - image classification by Shotwise"
)
ATTRIBUTION_SKRAAFOTO = (
    "Indeholder data fra Skraafoto, Klimadatastyrelsen (Dataforsyningen), "
    "licens CC BY 4.0 - https://dataforsyningen.dk/data/skrfoto"
)
DERIVATIVE_NOTE = (
    "CC BY 4.0 permits copying, redistribution, adaptation and commercial use "
    "(derivatives) provided attribution is given and changes are indicated; "
    "no share-alike obligation. GeoDanmark grunddata terms grant a worldwide, "
    "free, non-exclusive, unlimited right of use under CC BY 4.0. Verified on "
    "dataforsyningen.dk/terms and geodanmark.dk on 2026-12-14."
)

# --- Classical CV defaults ---------------------------------------------------
# Thresholds are starting points for the 2025 foraar ortho (12.5/10 cm RGBNir).
# They are deliberately simple, deterministic and human-reviewable; the tool
# only ever emits status="candidate" features, never authoritative geometry.
DETECT_PARAMS = {
    "veg": {"s_min": 0.30, "v_min": 0.20, "h_min": 70.0, "h_max": 170.0},
    # mown green: saturated, darker turf
    "green": {"s_min": 0.50, "v_max": 0.70},
    # fairway: brighter, less saturated turf (within vegetation, not green)
    "fairway": {"v_min": 0.65},
    # bunker: bright, low-saturation sand (R >= B)
    "bunker": {"v_min": 0.70, "s_max": 0.35, "h_min": 15.0, "h_max": 70.0},
    # water with NIR: NDWI high; without NIR: blue-dominant and dark
    "water": {"ndwi_min": 0.30, "v_max": 0.80, "b_r_margin": 0,
              "fallback_b_r_margin": 20, "fallback_v_max": 0.75},
    "morph": {"open_k": 5, "close_k": 5, "bunker_open_k": 3, "water_close_k": 7},
    "area_m2": {"green": (60, 3000), "fairway": (400, 200000),
                "bunker": (15, 3000), "water": (40, 500000)},
    "min_fill": 0.25,
    "max_work_dim": 2048,   # downsample masks for labeling/tracing above this
    "simplify_eps_px": 2.0,  # Douglas-Peucker tolerance in working pixels
}
CLASSES = ("green", "fairway", "bunker", "water")
