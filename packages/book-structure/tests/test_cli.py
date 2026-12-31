import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


class ExportCliTests(unittest.TestCase):
    def test_japanese_output_path_with_western_windows_stdout(self):
        with TemporaryDirectory() as directory:
            source = Path(directory) / "epub-files.json"
            source.write_text("[]", encoding="utf-8")
            output = Path(directory) / "文学 試験𠮷.epub"
            result = subprocess.run(
                [sys.executable, "-m", "book_structure", "epub",
                 "--input", str(source), "--output", str(output)],
                cwd=Path(__file__).resolve().parents[1],
                env={**os.environ, "PYTHONIOENCODING": "cp1252"},
                capture_output=True, timeout=30,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(result.stdout), {"ok": True, "output": str(output)})
            self.assertTrue(output.is_file())
