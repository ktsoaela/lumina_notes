"""SQLite path and migration tests."""
from __future__ import annotations

import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import db


class DatabasePathTests(unittest.TestCase):
    def test_configured_path_takes_precedence_for_frozen_backend(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            configured_path = Path(tmpdir) / "user-data" / "database.sqlite"
            with patch.dict(os.environ, {"DATABASE_PATH": str(configured_path)}):
                with patch.object(db, "IS_FROZEN", True):
                    self.assertEqual(db._default_sqlite_path(), configured_path.resolve())

    def test_migrates_existing_frozen_database_to_configured_path(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            legacy_path = root / "backend" / "database.sqlite"
            configured_path = root / "user-data" / "database.sqlite"
            legacy_path.parent.mkdir()
            seed = sqlite3.connect(legacy_path)
            try:
                seed.execute("CREATE TABLE saved_data (value TEXT)")
                seed.execute("INSERT INTO saved_data VALUES ('preserved')")
                seed.commit()
            finally:
                seed.close()

            with patch.dict(os.environ, {"DATABASE_PATH": str(configured_path)}):
                with patch.object(db, "IS_FROZEN", True):
                    executable = legacy_path.parent / "LuminaApi.exe"
                    with patch.object(db.sys, "executable", str(executable)):
                        with patch.object(db, "SQLITE_PATH", configured_path):
                            conn = db.connect()
                            try:
                                row = conn.execute("SELECT value FROM saved_data").fetchone()
                            finally:
                                conn.close()

            self.assertEqual(row["value"], "preserved")
            self.assertTrue(legacy_path.is_file())


if __name__ == "__main__":
    unittest.main()
