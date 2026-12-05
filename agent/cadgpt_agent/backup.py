"""Timestamped sibling backup and rollback helpers for native CAD files."""
from __future__ import annotations

from pathlib import Path
import shutil
import time


def create_timestamped_backup(target_path: Path) -> Path | None:
    """Create a collision-free timestamped sibling `.bak` copy if `target_path` is an existing file.

    Returns the backup Path if created, or None if `target_path` does not exist.
    """
    if not target_path.is_file():
        return None
    ts = int(time.time())
    backup_path = target_path.parent / f"{target_path.name}.{ts}.bak"
    counter = 1
    while backup_path.exists():
        backup_path = target_path.parent / f"{target_path.name}.{ts}_{counter}.bak"
        counter += 1
    shutil.copy2(target_path, backup_path)
    return backup_path


def restore_backup(backup_path: Path | None, target_path: Path | None) -> bool:
    """Restore `target_path` from `backup_path` when both are valid. Returns True if restored."""
    if backup_path is None or target_path is None or not backup_path.is_file():
        return False
    shutil.copy2(backup_path, target_path)
    return True
