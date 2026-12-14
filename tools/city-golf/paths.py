"""Privacy guard: imagery and tool outputs must stay outside the git checkout.

Default private root is a sibling of the repository root (outside git), or
the directory named by the CITY_GOLF_PRIVATE_DIR environment variable. Every
writer in this package funnels through ensure_outside_repo(), which refuses
any path that resolves inside the repository working tree. Nothing under
tools/city-golf/ ever writes imagery, candidates or reports into the repo.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path


def repo_root() -> Path:
    """Git working-tree root containing this package (tools/city-golf/...)."""
    here = Path(__file__).resolve()
    try:
        out = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            cwd=here.parent, capture_output=True, text=True, check=True,
        )
        return Path(out.stdout.strip()).resolve()
    except Exception:
        # Fallback: this file lives at <root>/tools/city-golf/paths.py
        return here.parents[2].resolve()


def private_root() -> Path:
    env = os.environ.get("CITY_GOLF_PRIVATE_DIR")
    if env:
        return Path(env).expanduser().resolve()
    return (repo_root().parent / "city-golf-private").resolve()


def ensure_outside_repo(path: str | os.PathLike) -> Path:
    """Resolve *path* and refuse it if it lies inside the git working tree."""
    p = Path(path).expanduser().resolve()
    root = repo_root()
    try:
        p.relative_to(root)
    except ValueError:
        return p
    raise ValueError(
        f"refusing to write inside the git checkout: {p} (repo root {root}). "
        "Imagery and outputs are private; use the private dir "
        f"({private_root()}) or set CITY_GOLF_PRIVATE_DIR."
    )


def private_out_dir(out_dir: str | os.PathLike | None) -> Path:
    """Resolve an output directory, defaulting to the private root."""
    target = Path(out_dir).expanduser() if out_dir else private_root()
    target = ensure_outside_repo(target)
    target.mkdir(parents=True, exist_ok=True)
    return target.resolve()
