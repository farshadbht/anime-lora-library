import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import library_maintenance as maintenance
import generate_library as library_generator
from offline_site import generate_offline_site
from external_model_page import generate_external_model_page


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

    def test_scan_entry_detects_same_version_file_changed_on_civitai(self):
        with tempfile.TemporaryDirectory() as temporary:
            downloads = Path(temporary)
            root = downloads / "Fixture LoRA"
            version = root / "Versions" / "v1 [101]"
            files = version / "Files"
            files.mkdir(parents=True)
            header = json.dumps({"__metadata__": {"format": "pt"}}).encode("utf-8")
            asset = files / "weights.safetensors"
            asset.write_bytes(len(header).to_bytes(8, "little") + header + b"weights")
            (root / "Metadata.json").write_text(json.dumps({
                "id": 55, "name": "Fixture LoRA", "updatedAt": "2026-01-01T00:00:00Z"
            }), encoding="utf-8")
            (root / "ArchiveIndex.json").write_text(json.dumps({
                "versions": [{"id": 101, "name": "v1", "folder": "Versions/v1 [101]"}]
            }), encoding="utf-8")
            (version / "VersionMetadata.json").write_text(json.dumps({
                "id": 101, "files": [{"name": "weights.safetensors"}]
            }), encoding="utf-8")

            class FakeApi:
                def get_model(self, model_id):
                    return {
                        "id": model_id,
                        "updatedAt": "2026-01-01T00:00:00Z",
                        "modelVersions": [{"id": 101}]
                    }

                def get_all_versions(self, _model):
                    return [{
                        "id": 101,
                        "files": [{
                            "name": "weights.safetensors",
                            "sizeKB": asset.stat().st_size / 1024,
                            "hashes": {"SHA256": "0" * 64}
                        }]
                    }]

            result = maintenance.scan_entry(
                {"id": "entry-1", "name": "Fixture LoRA", "folder": "Fixture LoRA"},
                {"name": "Fixture Franchise"}, downloads,
                api=FakeApi(), check_remote=True
            )
            self.assertIn("outdated_model_file", {item["issue"] for item in result["issues"]})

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


    def test_scan_library_can_check_only_selected_entry_ids(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            downloads = root / "downloads"
            downloads.mkdir()
            entries = []
            for entry_id, name in (("one", "First LoRA"), ("two", "Second LoRA")):
                model_root = downloads / name
                model_root.mkdir()
                (model_root / "Metadata.json").write_text(
                    json.dumps({"id": entry_id, "name": name}), encoding="utf-8"
                )
                (model_root / "ArchiveIndex.json").write_text(
                    json.dumps({"versions": []}), encoding="utf-8"
                )
                entries.append({
                    "id": entry_id, "name": name, "folder": name,
                    "storage_type": "managed"
                })
            library_path = root / "library.json"
            library_path.write_text(json.dumps({
                "anime": [{"name": "Fixture Franchise", "characters": entries}]
            }), encoding="utf-8")
            settings_path = root / "settings.json"
            settings_path.write_text(json.dumps({}), encoding="utf-8")

            result = maintenance.scan_library(
                library_path, downloads, settings_path,
                check_remote=False, entry_ids=["two"]
            )

            self.assertEqual(result["checked_entries"], 1)
            self.assertEqual([item["entry_id"] for item in result["entries"]], ["two"])
            self.assertEqual(result["entries"][0]["name"], "Second LoRA")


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


class OfflineDetailsTests(unittest.TestCase):
    def test_model_and_version_details_and_individual_trigger_copy_are_rendered(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "Fixture LoRA"
            version = root / "Versions" / "v1 [101]"
            version.mkdir(parents=True)
            (root / "Metadata.json").write_text(json.dumps({
                "id": 55, "name": "Fixture LoRA", "type": "LORA",
                "publishedAt": "2025-01-02T00:00:00Z",
                "updatedAt": "2026-01-02T00:00:00Z",
                "baseModels": ["SD 1.5"],
                "stats": {"downloadCount": 100, "thumbsUpCount": 12},
                "creator": {"username": "fixture"}
            }), encoding="utf-8")
            (root / "ArchiveIndex.json").write_text(json.dumps({
                "versions": [{"id": 101, "name": "v1"}]
            }), encoding="utf-8")
            (version / "VersionMetadata.json").write_text(json.dumps({
                "id": 101, "name": "v1", "baseModel": "SD 1.5",
                "createdAt": "2025-01-02T00:00:00Z",
                "trainedWords": [{"word": "fixture_trigger"}, {"word": "second trigger phrase"}],
                "settings": {"clipSkip": 1, "strength": 1},
                "files": [{
                    "name": "fixture.safetensors", "sizeKB": 1024,
                    "type": "Model", "metadata": {"format": "SafeTensor"},
                    "hashes": {"BLAKE3": "abc123fixturehash"}
                }]
            }), encoding="utf-8")

            page_path = generate_offline_site(root)
            page = page_path.read_text(encoding="utf-8")
            self.assertIn('class="model-overview"', page)
            self.assertIn("description-panel", page)
            self.assertIn("model-details-panel", page)
            self.assertIn("Model Description", page)
            self.assertIn("Model Details", page)
            self.assertIn('class="details-table"', page)
            self.assertIn("Model Files", page)
            self.assertIn("fixture.safetensors", page)
            self.assertIn("1.00 MB", page)
            self.assertIn("Published", page)
            self.assertIn("Base Model", page)
            self.assertIn("Usage Tips", page)
            self.assertIn("BLAKE3", page)
            self.assertIn("fixture_trigger", page)
            self.assertIn("second trigger phrase", page)
            self.assertIn('class="copy-small" onclick="copyTriggerWord(this)"', page)
            self.assertIn("copyTriggerWords(this)", page)
            self.assertIn("Copy All", page)
            self.assertIn("selectedVersionDetails", page)


class ExternalDetailsLayoutTests(unittest.TestCase):
    def test_external_page_uses_side_by_side_description_and_details_with_copy_per_phrase(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "External LoRA"
            root.mkdir()
            checkpoint = root / "external.safetensors"
            checkpoint.write_bytes(b"fixture weights")
            metadata = {
                "type": "LORA",
                "publishedAt": "2025-02-03T00:00:00Z",
                "baseModels": ["SD 1.5"],
                "stats": {"downloadCount": 20, "thumbsUpCount": 4},
                "trainedWords": ["first phrase", "second phrase"]
            }
            page_path = root / "index.html"
            generate_external_model_page({
                "id": "external-1", "name": "External LoRA",
                "storage_path": str(root), "checkpoint_files": ["external.safetensors"],
                "metadata": metadata
            }, page_path)
            page = page_path.read_text(encoding="utf-8")
            self.assertIn('class="overview"', page)
            self.assertIn('class="details-table"', page)
            self.assertIn("Model Description", page)
            self.assertIn("Model Details", page)
            self.assertIn("first phrase", page)
            self.assertIn("second phrase", page)
            self.assertIn("copyWord(this)", page)
            self.assertIn("copyAllWords(this)", page)


class MainLibraryMetadataColumnsTests(unittest.TestCase):
    def test_columns_show_civitai_metadata_and_combined_safetensors_size(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            downloads = root / "downloads"
            model = downloads / "Fixture LoRA"
            (model / "Versions" / "v1" / "Files").mkdir(parents=True)
            (model / "Versions" / "v2" / "Files").mkdir(parents=True)
            (model / "index.html").write_text("<html></html>", encoding="utf-8")
            (model / "Metadata.json").write_text(json.dumps({
                "id": 55, "name": "Fixture LoRA",
                "publishedAt": "2025-04-03T10:00:00Z",
                "creator": {"username": "fixture-author"},
                "baseModels": ["SD 1.5"],
                "stats": {"downloadCount": 1234, "thumbsUpCount": 56}
            }), encoding="utf-8")
            (model / "Versions" / "v1" / "Files" / "one.safetensors").write_bytes(b"a" * (1024 * 1024))
            (model / "Versions" / "v2" / "Files" / "two.safetensors").write_bytes(b"b" * (2 * 1024 * 1024))
            config = root / "config" / "library.json"
            config.parent.mkdir(parents=True)
            config.write_text(json.dumps({
                "anime": [{
                    "name": "Fixture Franchise",
                    "characters": [{
                        "id": "fixture-entry", "name": "Fixture LoRA",
                        "folder": "Fixture LoRA"
                    }]
                }]
            }), encoding="utf-8")
            (root / "config" / "settings.json").write_text("{}", encoding="utf-8")

            with (
                patch.object(library_generator, "ROOT", downloads),
                patch.object(library_generator, "CONFIG", config),
                patch.object(library_generator, "PROJECT_ROOT", root),
                patch.object(library_generator, "resolve_data_root", lambda _project: root)
            ):
                library_generator.generate()

            page = (downloads / "index.html").read_text(encoding="utf-8")
            self.assertIn("Published", page)
            self.assertIn("Downloads", page)
            self.assertIn("Likes", page)
            self.assertIn("Size (MB)", page)
            self.assertIn('data-published="2025-04-03"', page)
            self.assertIn('data-downloads="1234"', page)
            self.assertIn('data-likes="56"', page)
            self.assertIn('<span class="size-mb">3.0</span>', page)
            self.assertNotIn('class="entry-maintenance-button"', page)
            self.assertNotIn('class="maintenance-entry-select"', page)
            self.assertNotIn('data-resize="8"', page)


if __name__ == "__main__":
    unittest.main(verbosity=2)
