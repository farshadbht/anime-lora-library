import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import library_maintenance as maintenance


class SafetensorsHealthTests(unittest.TestCase):
    def test_valid_header_is_accepted_and_invalid_header_is_reported(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            valid = root / "valid.safetensors"
            header = json.dumps({"__metadata__": {"format": "pt"}}).encode("utf-8")
            valid.write_bytes(len(header).to_bytes(8, "little") + header + b"weights")
            self.assertIsNone(maintenance._safetensors_error(valid))

            invalid = root / "invalid.safetensors"
            invalid.write_bytes(b"not a safetensors file")
            self.assertIn("header", maintenance._safetensors_error(invalid).lower())

    def test_scan_entry_reports_corrupt_and_missing_expected_assets(self):
        with tempfile.TemporaryDirectory() as temporary:
            downloads = Path(temporary)
            root = downloads / "Fixture LoRA"
            version = root / "Versions" / "v1 [101]"
            files = version / "Files"
            files.mkdir(parents=True)
            (root / "Metadata.json").write_text(json.dumps({"id": 55, "name": "Fixture LoRA"}), encoding="utf-8")
            (root / "ArchiveIndex.json").write_text(json.dumps({
                "versions": [{"id": 101, "name": "v1", "folder": "Versions/v1 [101]"}]
            }), encoding="utf-8")
            (version / "VersionMetadata.json").write_text(json.dumps({
                "id": 101,
                "files": [
                    {"name": "corrupt.safetensors"},
                    {"name": "missing.safetensors"}
                ]
            }), encoding="utf-8")
            (files / "corrupt.safetensors").write_bytes(b"partial or corrupt")
            result = maintenance.scan_entry(
                {"id": "entry-1", "name": "Fixture LoRA", "folder": "Fixture LoRA"},
                {"name": "Fixture Franchise"},
                downloads,
                api=None,
                check_remote=False
            )
            kinds = {item["issue"] for item in result["issues"]}
            self.assertIn("invalid_model_file", kinds)
            self.assertIn("missing_model_file", kinds)
            self.assertEqual(result["status"], "needs_attention")


class InPlaceRepairTests(unittest.TestCase):
    def test_update_keeps_existing_version_folder_and_old_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            downloads = Path(temporary)
            root = downloads / "Fixture LoRA"
            old_version = root / "Versions" / "Old Version [101]"
            old_files = old_version / "Files"
            old_files.mkdir(parents=True)
            old_asset = old_files / "legacy.safetensors"
            old_asset.write_bytes(b"existing older model file")
            (root / "Metadata.json").write_text(json.dumps({
                "id": 55, "name": "Fixture LoRA", "description": "<p>Old description</p>"
            }), encoding="utf-8")
            (root / "ArchiveIndex.json").write_text(json.dumps({
                "model_id": 55,
                "versions": [{
                    "id": 101, "name": "Old Version",
                    "folder": "Versions/Old Version [101]", "file_count": 1
                }]
            }), encoding="utf-8")
            entry = {
                "id": "entry-1", "name": "Fixture LoRA",
                "folder": "Fixture LoRA", "storage_path": str(root),
                "civitai_model_id": 55
            }
            remote_model = {
                "id": 55, "name": "Fixture LoRA",
                "description": "<p>Updated description</p>",
                "modelVersions": [{"id": 101, "name": "Renamed Version"}]
            }
            remote_version = {
                "id": 101, "modelId": 55, "name": "Renamed Version",
                "baseModel": "SD 1.5", "files": [], "images": [],
                "trainedWords": []
            }
            with (
                patch.object(maintenance, "CivitaiAPI") as api_class,
                patch.object(maintenance, "download_version_assets", return_value={"errors": [], "files_downloaded": []})
            ):
                api = api_class.return_value
                api.get_model.return_value = remote_model
                api.get_all_versions.return_value = [remote_version]
                result = maintenance.update_entry(
                    entry, {"name": "Fixture Franchise"}, downloads, {"api_key": ""}
                )

            archive = json.loads((root / "ArchiveIndex.json").read_text(encoding="utf-8"))
            self.assertEqual(result["versions_refreshed"], 1)
            self.assertEqual(len(archive["versions"]), 1)
            self.assertEqual(archive["versions"][0]["folder"], "Versions/Old Version [101]")
            self.assertTrue(old_asset.is_file())
            self.assertFalse((root / "Versions" / "Renamed Version [101]").exists())
            self.assertIn("Updated description", (root / "Description" / "Description.html").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
