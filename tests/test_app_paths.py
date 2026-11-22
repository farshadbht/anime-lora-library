import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from src.app_paths import resolve_data_root


class ResolveDataRootTests(unittest.TestCase):
    def test_defaults_to_project_root_for_source_development(self):
        with patch.dict(os.environ, {}, clear=True):
            with tempfile.TemporaryDirectory() as temporary:
                self.assertEqual(resolve_data_root(temporary), Path(temporary).resolve())

    def test_uses_configured_user_data_directory(self):
        with tempfile.TemporaryDirectory() as temporary:
            configured = Path(temporary) / "user-data"
            with patch.dict(os.environ, {"ANIME_LORA_DATA": str(configured)}):
                self.assertEqual(resolve_data_root("ignored"), configured.resolve())


if __name__ == "__main__":
    unittest.main()
