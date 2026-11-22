import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from src.app_paths import resolve_data_root
from src import library_server
from src import generate_library as library_generator


class ResolveDataRootTests(unittest.TestCase):
    def test_defaults_to_project_root_for_source_development(self):
        with patch.dict(os.environ, {"ANIME_LORA_DATA": ""}):
            with tempfile.TemporaryDirectory() as temporary:
                self.assertEqual(resolve_data_root(temporary), Path(temporary).resolve())

    def test_uses_configured_user_data_directory(self):
        with tempfile.TemporaryDirectory() as temporary:
            configured = Path(temporary) / "user-data"
            with patch.dict(os.environ, {"ANIME_LORA_DATA": str(configured)}):
                self.assertEqual(resolve_data_root("ignored"), configured.resolve())

    def test_initialize_data_creates_settings_and_library_under_data_root(self):
        with tempfile.TemporaryDirectory() as temporary:
            data_root = Path(temporary) / "user-data"
            config = data_root / "config"
            with (
                patch.object(library_server, "DATA_ROOT", data_root),
                patch.object(library_server, "DOWNLOADS", data_root / "downloads"),
                patch.object(library_server, "LIBRARY_PATH", config / "library.json"),
                patch.object(library_server, "SETTINGS_PATH", config / "settings.json"),
                patch.object(library_server, "CATALOG_PATH", config / "franchise_catalog.json"),
                patch.object(library_server, "refresh_offline_pages", return_value=0),
                patch.object(library_generator, "ROOT", data_root / "downloads"),
                patch.object(library_generator, "CONFIG", config / "library.json"),
            ):
                library_server.initialize_data()

            self.assertTrue((config / "settings.json").is_file())
            self.assertTrue((config / "library.json").is_file())
            self.assertTrue((data_root / "downloads").is_dir())
            self.assertTrue((data_root / "logs").is_dir())


if __name__ == "__main__":
    unittest.main()
