import json
import tempfile
import unittest
from pathlib import Path

from src.library_storage import (
    configured_download_directory,
    find_import_duplicates,
    resolve_entry_storage_path,
    scan_import_folder,
)
from src.franchise_catalog import (
    add_franchise,
    add_franchise_alias,
    load_catalog,
    update_franchise,
)


class ExternalImportDiscoveryTests(unittest.TestCase):
    def test_root_level_checkpoints_are_individual_and_child_folder_is_grouped(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "loose_a.safetensors").write_bytes(b"a")
            (root / "loose_b.safetensors").write_bytes(b"b")
            model = root / "Character LoRA"
            model.mkdir()
            (model / "v1.safetensors").write_bytes(b"c")
            (model / "v2.safetensors").write_bytes(b"d")

            result = scan_import_folder(root)

            self.assertEqual(result["candidate_count"], 3)
            self.assertEqual(result["checkpoint_count"], 4)
            loose = [item for item in result["candidates"] if item["group_kind"] == "loose_file"]
            grouped = [item for item in result["candidates"] if item["group_kind"] == "model_folder"]
            self.assertEqual(len(loose), 2)
            self.assertEqual(len(grouped), 1)
            self.assertEqual(grouped[0]["file_count"], 2)
            self.assertEqual(grouped[0]["name"], "Character LoRA")

    def test_existing_civitai_archive_is_one_candidate_across_versions(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "Existing LoRA"
            files = root / "Versions" / "Version A [1]" / "Files"
            files.mkdir(parents=True)
            (files / "a.safetensors").write_bytes(b"a")
            files2 = root / "Versions" / "Version B [2]" / "Files"
            files2.mkdir(parents=True)
            (files2 / "b.safetensors").write_bytes(b"b")
            (root / "Metadata.json").write_text(
                json.dumps({"id": 123, "name": "Existing LoRA"}),
                encoding="utf-8"
            )
            (root / "ArchiveIndex.json").write_text(
                json.dumps({"versions": [{"id": 1}, {"id": 2}]}),
                encoding="utf-8"
            )

            result = scan_import_folder(root)

            self.assertEqual(result["candidate_count"], 1)
            self.assertEqual(result["candidates"][0]["group_kind"], "civitai_archive")
            self.assertEqual(result["candidates"][0]["file_count"], 2)
            self.assertEqual(result["candidates"][0]["name"], "Existing LoRA")

    def test_duplicate_detection_uses_canonical_path_and_same_size_hash(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            existing_root = root / "existing"
            existing_root.mkdir()
            existing_file = existing_root / "model.safetensors"
            existing_file.write_bytes(b"same checkpoint bytes")
            candidate_root = root / "candidate"
            candidate_root.mkdir()
            candidate_file = candidate_root / "copy.safetensors"
            candidate_file.write_bytes(b"same checkpoint bytes")
            candidate = {
                "candidate_key": "candidate",
                "storage_path": str(candidate_root),
                "file_paths": [str(candidate_file)],
            }
            library = {"anime": [{
                "name": "Example",
                "characters": [{
                    "id": "existing-entry",
                    "storage_type": "external",
                    "storage_path": str(existing_root),
                    "checkpoint_files": ["model.safetensors"],
                }]
            }]}

            duplicates = find_import_duplicates([candidate], library, root / "managed")

            self.assertEqual(duplicates["candidate"][0]["kind"], "same_content")

    def test_civitai_model_id_is_detected_as_duplicate(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            existing_root = root / "existing"
            existing_root.mkdir()
            (existing_root / "Metadata.json").write_text(
                json.dumps({"id": 456}), encoding="utf-8"
            )
            candidate_root = root / "candidate"
            candidate_root.mkdir()
            (candidate_root / "Metadata.json").write_text(
                json.dumps({"id": 456}), encoding="utf-8"
            )
            candidate_file = candidate_root / "new.safetensors"
            candidate_file.write_bytes(b"new model")
            candidate = {
                "candidate_key": "model-id",
                "storage_path": str(candidate_root),
                "file_paths": [str(candidate_file)],
            }
            library = {"anime": [{
                "name": "Example",
                "characters": [{
                    "id": "old-entry",
                    "storage_path": str(existing_root),
                    "checkpoint_files": [],
                }]
            }]}

            duplicates = find_import_duplicates([candidate], library, root / "managed")

            self.assertEqual(duplicates["model-id"][0]["kind"], "same_civitai_model")

    def test_configured_download_directory_resolves_relative_and_absolute_paths(self):
        with tempfile.TemporaryDirectory() as temporary:
            project = Path(temporary) / "app"
            project.mkdir()
            relative = configured_download_directory(project, {"download_directory": "models"})
            self.assertEqual(relative, (project / "models").resolve())
            absolute_target = Path(temporary) / "external-models"
            absolute = configured_download_directory(
                project, {"download_directory": str(absolute_target)}
            )
            self.assertEqual(absolute, absolute_target.resolve())

    def test_entry_storage_path_supports_external_paths_and_legacy_relative_paths(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            managed = root / "downloads"
            external = root / "other-drive" / "models"
            external.mkdir(parents=True)
            self.assertEqual(
                resolve_entry_storage_path({"folder": "old-model"}, managed),
                (managed / "old-model").resolve()
            )
            self.assertEqual(
                resolve_entry_storage_path({"storage_path": str(external)}, managed),
                external.resolve()
            )


class FranchiseEditingTests(unittest.TestCase):
    def test_rename_and_alias_update_preserves_catalog_entry(self):
        with tempfile.TemporaryDirectory() as temporary:
            catalog = Path(temporary) / "catalog.json"
            add_franchise(catalog, "Old Name", "Anime / Manga")
            result = update_franchise(
                catalog, "Old Name", "New Name", "Video Game", ["Alias One", "Alias Two"]
            )
            self.assertEqual(result["previous_name"], "Old Name")
            self.assertEqual(result["entry"]["name"], "New Name")
            self.assertEqual(result["entry"]["type"], "Video Game")
            entries = load_catalog(catalog)
            self.assertEqual(entries[0]["aliases"], ["Alias One", "Alias Two"])

    def test_alias_cannot_collide_with_another_franchise(self):
        with tempfile.TemporaryDirectory() as temporary:
            catalog = Path(temporary) / "catalog.json"
            add_franchise(catalog, "First", "Anime / Manga")
            add_franchise(catalog, "Second", "Video Game")
            with self.assertRaisesRegex(ValueError, "already belongs"):
                add_franchise_alias(catalog, "First", "Second")

    def test_rename_cannot_take_another_franchises_name(self):
        with tempfile.TemporaryDirectory() as temporary:
            catalog = Path(temporary) / "catalog.json"
            add_franchise(catalog, "First", "Anime / Manga")
            add_franchise(catalog, "Second", "Video Game")
            with self.assertRaisesRegex(ValueError, "already uses"):
                update_franchise(catalog, "First", "Second", "Anime / Manga", [])


if __name__ == "__main__":
    unittest.main()
