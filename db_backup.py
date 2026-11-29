"""Verified, rotating backups for the local SQLite database."""
from __future__ import annotations

import os
import sqlite3
import uuid
from datetime import datetime
from pathlib import Path


BACKUP_RETENTION = 7


def create_sqlite_backup(
    database_path: Path,
    *,
    backup_dir: Path | None = None,
    keep: int = BACKUP_RETENTION,
) -> Path:
    if keep < 1:
        raise ValueError("At least one database backup must be retained")

    source_path = Path(database_path)
    if not source_path.is_file():
        raise FileNotFoundError(source_path)

    destination_dir = backup_dir or source_path.parent / "backups"
    destination_dir.mkdir(parents=True, exist_ok=True)
    date = datetime.now().astimezone().strftime("%Y%m%d")
    destination_path = destination_dir / f"database-{date}.sqlite"
    temporary_path = destination_dir / f".{destination_path.name}.{uuid.uuid4().hex}.tmp"

    source = sqlite3.connect(str(source_path), timeout=30)
    target: sqlite3.Connection | None = None
    completed = False
    try:
        target = sqlite3.connect(str(temporary_path))
        source.backup(target)
        result = target.execute("PRAGMA integrity_check").fetchone()
        if result is None or result[0] != "ok":
            raise RuntimeError(f"SQLite backup integrity check failed: {result}")
        target.close()
        target = None
        completed = True
    finally:
        source.close()
        if target is not None:
            target.close()
        if not completed and temporary_path.exists():
            temporary_path.unlink()

    os.replace(temporary_path, destination_path)
    backups = sorted(destination_dir.glob("database-????????.sqlite"), reverse=True)
    for stale_path in backups[keep:]:
        stale_path.unlink()
    return destination_path
