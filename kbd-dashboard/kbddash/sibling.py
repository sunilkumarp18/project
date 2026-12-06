"""Finding the ambient-keys checkout whose zone writer this project reuses.

Only the output sink is shared; this project never imports or starts the
screen-capture pipeline. This module adds that checkout to ``sys.path`` on
demand, so the two projects stay separate repositories but share the part
that took the longest to get right on this laptop.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path


def candidates() -> list[Path]:
    override = os.environ.get("KBD_DASHBOARD_AMBIENT_KEYS", "").strip()
    paths: list[Path] = []
    if override:
        paths.append(Path(os.path.expanduser(override)))
    project_root = Path(__file__).resolve().parent.parent
    paths.append(project_root.parent / "ambient-keys")
    return paths


def root() -> Path | None:
    for path in candidates():
        if (path / "ambientkeys").is_dir():
            return path
    return None


def available() -> bool:
    return root() is not None


def ensure() -> bool:
    """Put the checkout on ``sys.path``. Returns False when it is absent."""
    path = root()
    if path is None:
        return False
    entry = str(path)
    if entry not in sys.path:
        sys.path.insert(0, entry)
    return True
