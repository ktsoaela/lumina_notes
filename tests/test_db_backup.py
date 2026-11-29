"""Tests for verified rotating SQLite backups."""
from __future__ import annotations

import sqlite3
import tempfile
import unittest
from pathlib import Path

from db_backup import create_sqlite_backup


class DatabaseBackupTests(unittest.TestCase):
    def test_backup_is_integrity_checked_and_contains_live_data(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            source_path = root / "database.sqlite"
            source = sqlite3.connect(source_path)
            source.execute("CREATE TABLE notes (content TEXT)")
            source.execute("INSERT INTO notes VALUES ('preserved')")
            source.commit()
            source.close()

            backup_path = create_sqlite_backup(source_path)

            backup = sqlite3.connect(backup_path)
            try:
                self.assertEqual(backup.execute("PRAGMA integrity_check").fetchone()[0], "ok")
                self.assertEqual(backup.execute("SELECT content FROM notes").fetchone()[0], "preserved")
            finally:
                backup.close()

    def test_backup_rotation_keeps_only_the_newest_snapshots(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            source_path = root / "database.sqlite"
            source = sqlite3.connect(source_path)
            source.execute("CREATE TABLE notes (content TEXT)")
            source.close()
            backup_dir = root / "backups"
            backup_dir.mkdir()
            for day in range(1, 10):
                (backup_dir / f"database-202601{day:02d}.sqlite").touch()

            create_sqlite_backup(source_path, backup_dir=backup_dir, keep=7)

            self.assertEqual(len(list(backup_dir.glob("database-????????.sqlite"))), 7)


if __name__ == "__main__":
    unittest.main()
