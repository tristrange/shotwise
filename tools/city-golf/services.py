# /// script
# requires-python = ">=3.13"
# dependencies = []
# ///
"""Probe the official Danish imagery services without credentials (lawful).

Sends plain, unauthenticated GET requests (GetCapabilities / API root) to the
public endpoints listed in pilot_config.SERVICES and records the HTTP status.
This is a capability probe only: no key is guessed, no auth is bypassed, no
imagery is downloaded. As of 2026-12-14 every probed geodata endpoint answers
HTTP 401 without a key/token (see docs/city-golf-aerial.md).

Usage:
    uv run --python 3.13 tools/city-golf/services.py probe [--out probe-report.json]
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pilot_config as cfg  # noqa: E402
import paths  # noqa: E402

TIMEOUT_S = 20


def http_get(url: str, timeout: int = TIMEOUT_S, headers: dict | None = None) -> dict:
    req = urllib.request.Request(url, headers=headers or {"User-Agent": "shotwise-city-golf-probe/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read(4096)
            return {"url": url, "status": resp.status, "bytes_read": len(body),
                    "content_type": resp.headers.get("Content-Type", "")}
    except urllib.error.HTTPError as e:
        body = e.read(4096)
        return {"url": url, "status": e.code, "bytes_read": len(body),
                "content_type": e.headers.get("Content-Type", "") if e.headers else "",
                "body_snippet": body[:200].decode("utf-8", "replace")}
    except Exception as e:  # network errors are recorded, not fatal
        return {"url": url, "status": None, "error": f"{type(e).__name__}: {e}"}


def probe_all(opener=http_get) -> dict:
    """Probe every service that has a probe_url. *opener* is injectable for tests."""
    results = {}
    for name, svc in cfg.SERVICES.items():
        entry = {"title": svc["title"], "page": svc.get("page"), "access": svc.get("access")}
        if svc.get("probe_url"):
            entry["probe"] = opener(svc["probe_url"])
        else:
            entry["probe"] = {"url": None, "status": None,
                              "note": "no anonymous probe URL (REST API / login-gated)"}
        results[name] = entry
    return {
        "probed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "auth": "none (anonymous, lawful capability probe; no credentials used or bypassed)",
        "services": results,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("probe", nargs="?", default="probe", help="command: probe")
    ap.add_argument("--out", default=None, help="output JSON path (must be outside the repo; default: private dir)")
    args = ap.parse_args(argv)

    report = probe_all()
    out = paths.private_out_dir(args.out) / "probe-report.json" if not args.out else paths.ensure_outside_repo(args.out)
    if args.out:
        out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    for name, entry in report["services"].items():
        p = entry.get("probe", {})
        print(f"{name:32s} status={p.get('status')} {p.get('error', '')}")
    print(f"probe report written to {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
