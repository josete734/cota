"""Cota's self-hosted object detection studio."""

import sys
from pathlib import Path

__version__ = "1.1.0"
USER_AGENT = f"CotaStudio/{__version__} (+https://github.com/josete734/cota)"


def support():
    """Folder for accounts, agent files and the agent log. Projects live in --data."""
    mac = Path.home() / "Library/Application Support/Cota"
    # Cota 1.0 used this folder on every system. Keep reading it where it exists.
    return mac if sys.platform == "darwin" or mac.is_dir() else Path.home() / ".cota-studio"
