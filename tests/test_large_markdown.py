"""Unit tests for large Markdown page content limits in app.py."""
from __future__ import annotations

import unittest
from pydantic import ValidationError

import app as lumina_app


class LargeMarkdownLimitTests(unittest.TestCase):
    def test_page_content_max_supports_at_least_20mb(self) -> None:
        self.assertGreaterEqual(lumina_app.PAGE_CONTENT_MAX, 20_000_000)

    def test_page_create_and_update_accept_multi_megabyte_markdown(self) -> None:
        large_md = "# Large Log\n\n" + ("entry line\n" * 300_000)  # ~3.3 MB
        self.assertGreater(len(large_md), 2_000_000)
        created = lumina_app.PageCreate(
            id="page-large-1",
            sectionId="sec-1",
            title="Large Log",
            content=large_md,
        )
        updated = lumina_app.PageUpdate(title="Large Log", content=large_md)
        self.assertEqual(len(created.content), len(large_md))
        self.assertEqual(len(updated.content), len(large_md))

    def test_page_create_rejects_content_above_configured_limit(self) -> None:
        oversized = "x" * (lumina_app.PAGE_CONTENT_MAX + 1)
        with self.assertRaises(ValidationError):
            lumina_app.PageCreate(
                id="page-too-big",
                sectionId="sec-1",
                title="Too Big",
                content=oversized,
            )


if __name__ == "__main__":
    unittest.main()
