"""Resolve the writable user-data directory independently of installed code."""

import os
from pathlib import Path


def resolve_data_root(project_root):
    configured = os.environ.get("ANIME_LORA_DATA")
    root = Path(configured).expanduser() if configured else Path(project_root)
    return root.resolve(strict=False)
