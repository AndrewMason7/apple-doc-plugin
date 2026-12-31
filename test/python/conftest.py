"""Pytest bootstrap for Hermes SDK offline tests."""

from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

if importlib.util.find_spec("hermes_sdk") is None:
    candidates = []
    if os.environ.get("HERMES_AGENT_DIR"):
        candidates.append(Path(os.environ["HERMES_AGENT_DIR"]))
    candidates.append(Path.home() / ".hermes" / "hermes-agent")
    for candidate in candidates:
        if (candidate / "hermes_sdk").is_dir():
            sys.path.insert(0, str(candidate))
            break
