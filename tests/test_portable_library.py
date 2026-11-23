import json
import tempfile
import unittest
from pathlib import Path

from src.library_storage import (
    checkpoint_folder_for_entry,
    reconcile_missing_managed_entries,
    scan_import_folder,
    find_import_duplicates,
)


class PortableLibraryTests(unittest.TestCase):
    def _make_archive(self, root, model_id=123, version_id=456, filename="sample.safetensors"):
        archive = Path(root) / "Renamed Archive Folder"
        files = archive / "Versions" / f"Version Name [{version_id}]" / "Files"
        files.mkdir(parents=True)
        (archive / "Metadata.json").write_text(
            json.dumps({"id": model_id, "name": "Sample Model"}), encoding="utf-8"
        )
        (archive / "ArchiveIndex.json").write_text(
            json.dumps({"versions": [{"id": version_id}]}), encoding="utf-8"
        )
        (files / filename).write_bytes(b"checkpoint")
        return archive, files / filename

    def test_reconnects_missing_managed_entry_using_civitai_model_id(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "downloads"
            root.mkdir()
            archive, _checkpoint = self._make_archive(root)
            entry = {
                "id": "entry-1",
                "name": "Sample",
                "folder": "Old Folder Name",
                "storage_type": "managed",
                "storage_path": str(Path(temporary) / "old-pc" / "downloads" / "Old Folder Name"),
                "civitai_model_id": 123,
                "checkpoint_files": ["Versions/Version Name [456]/Files/sample.safetensors"],
            }
            library = {"anime": [{"name": "Example", "characters": [entry]}]}
            repaired = reconcile_missing_managed_entries(library, [root])
            self.assertEqual(repaired, 1)
            self.assertTrue(Path(entry["storage_path"]).samefile(archive))
            self.assertEqual(entry["folder"], "Renamed Archive Folder")
            self.assertEqual(entry["storage_type"], "managed")
            self.assertTrue((Path(entry["storage_path"]) / entry["checkpoint_files"][0]).is_file())

    def test_recovery_ignores_stale_empty_folder_when_model_moved(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "downloads"
            root.mkdir()
            archive, _ = self._make_archive(root)
            stale_folder = root / "Old Folder"
            stale_folder.mkdir()
            entry = {
                "id": "entry-stale-folder",
                "folder": "Old Folder",
                "storage_type": "managed",
                "storage_path": str(stale_folder),
                "civitai_model_id": 123,
                "checkpoint_files": ["missing.safetensors"]
            }
            library = {"anime": [{"name": "Example", "characters": [entry]}]}

            repaired = reconcile_missing_managed_entries(library, [root])

            self.assertEqual(repaired, 1)
            self.assertEqual(Path(entry["storage_path"]), archive.resolve())
            self.assertEqual(entry["folder"], "Renamed Archive Folder")
            self.assertTrue(
                (Path(entry["storage_path"]) / entry["checkpoint_files"][0]).is_file()
            )

    def test_does_not_rewrite_external_entries(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "downloads"
            root.mkdir()
            self._make_archive(root)
            old_path = Path(temporary) / "external" / "kept-here"
            entry = {
                "id": "entry-external", "name": "Sample",
                "folder": "external:entry-external", "storage_type": "external",
                "storage_path": str(old_path), "civitai_model_id": 123,
            }
            library = {"anime": [{"name": "Example", "characters": [entry]}]}
            self.assertEqual(reconcile_missing_managed_entries(library, [root]), 0)
            self.assertEqual(entry["storage_path"], str(old_path))

    def test_ambiguous_model_id_is_not_guessed(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "downloads"
            (root / "one").mkdir(parents=True)
            (root / "two").mkdir(parents=True)
            self._make_archive(root / "one")
            self._make_archive(root / "two")
            old_path = Path(temporary) / "old" / "model"
            entry = {
                "id": "entry-ambiguous", "folder": "old-model",
                "storage_type": "managed", "storage_path": str(old_path),
                "civitai_model_id": 123,
            }
            library = {"anime": [{"name": "Example", "characters": [entry]}]}
            self.assertEqual(reconcile_missing_managed_entries(library, [root]), 0)
            self.assertEqual(entry["storage_path"], str(old_path))

    def test_recovery_refuses_same_model_id_in_different_managed_roots(self):
        with tempfile.TemporaryDirectory() as temporary:
            first_root = Path(temporary) / "first"
            second_root = Path(temporary) / "second"
            first_root.mkdir()
            second_root.mkdir()
            first_archive, _ = self._make_archive(first_root)
            second_archive, _ = self._make_archive(second_root)
            entry = {
                "id": "entry-duplicate",
                "folder": "old-folder",
                "storage_type": "managed",
                "storage_path": str(Path(temporary) / "old-pc" / "archive"),
                "civitai_model_id": 123,
            }
            library = {"anime": [{"name": "Example", "characters": [entry]}]}

            repaired = reconcile_missing_managed_entries(
                library, [first_root, second_root]
            )

            self.assertEqual(repaired, 0)
            self.assertEqual(
                entry["storage_path"],
                str(Path(temporary) / "old-pc" / "archive")
            )
            self.assertTrue(first_archive.is_dir())
            self.assertTrue(second_archive.is_dir())

    def test_version_id_disambiguates_duplicate_model_archives(self):
        with tempfile.TemporaryDirectory() as temporary:
            first_root = Path(temporary) / "first"
            second_root = Path(temporary) / "second"
            first_root.mkdir()
            second_root.mkdir()
            matching_archive, _ = self._make_archive(first_root, version_id=456)
            self._make_archive(second_root, version_id=999)
            entry = {
                "id": "entry-version-match",
                "folder": "old-folder",
                "storage_type": "managed",
                "storage_path": str(Path(temporary) / "old-pc" / "archive"),
                "civitai_model_id": 123,
                "checkpoint_files": [
                    "Versions/Version Name [456]/Files/sample.safetensors"
                ]
            }
            library = {"anime": [{"name": "Example", "characters": [entry]}]}

            repaired = reconcile_missing_managed_entries(
                library, [first_root, second_root]
            )

            self.assertEqual(repaired, 1)
            self.assertEqual(Path(entry["storage_path"]), matching_archive.resolve())
            self.assertEqual(entry["folder"], "Renamed Archive Folder")

    def test_relative_legacy_folder_reconnects_to_unique_secondary_managed_root(self):
        with tempfile.TemporaryDirectory() as temporary:
            first_root = Path(temporary) / "first"
            second_root = Path(temporary) / "second"
            first_root.mkdir()
            existing = second_root / "Legacy Folder"
            existing.mkdir(parents=True)
            (existing / "model.safetensors").write_bytes(b"weights")
            entry = {
                "id": "entry-relative",
                "folder": "Legacy Folder",
                "storage_type": "managed",
            }
            library = {"anime": [{"name": "Example", "characters": [entry]}]}

            repaired = reconcile_missing_managed_entries(
                library, [first_root, second_root]
            )

            self.assertEqual(repaired, 1)
            self.assertEqual(Path(entry["storage_path"]), existing.resolve())
            self.assertEqual(entry["folder"], "Legacy Folder")
            self.assertTrue(existing.is_dir())

    def test_duplicate_detection_uses_modelinfo_model_id(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            existing_root = root / "existing"
            candidate_root = root / "candidate"
            existing_root.mkdir()
            candidate_root.mkdir()
            (existing_root / "ModelInfo.json").write_text(
                json.dumps({"modelId": 789}), encoding="utf-8"
            )
            (candidate_root / "ModelInfo.json").write_text(
                json.dumps({"model_id": 789}), encoding="utf-8"
            )
            checkpoint = candidate_root / "candidate.safetensors"
            checkpoint.write_bytes(b"checkpoint")
            candidate = {
                "candidate_key": "modelinfo",
                "storage_path": str(candidate_root),
                "file_paths": [str(checkpoint)]
            }
            library = {"anime": [{
                "name": "Example",
                "characters": [{
                    "id": "existing-model",
                    "storage_type": "external",
                    "storage_path": str(existing_root),
                    "checkpoint_files": []
                }]
            }]}

            duplicates = find_import_duplicates(
                [candidate], library, root / "downloads"
            )

            self.assertEqual(
                duplicates["modelinfo"][0]["kind"],
                "same_civitai_model"
            )

    def test_relative_legacy_folder_is_not_guessed_when_roots_have_same_name(self):
        with tempfile.TemporaryDirectory() as temporary:
            first_root = Path(temporary) / "first"
            second_root = Path(temporary) / "second"
            first = first_root / "Legacy Folder"
            second = second_root / "Legacy Folder"
            first.mkdir(parents=True)
            second.mkdir(parents=True)
            (first / "model.safetensors").write_bytes(b"first")
            (second / "model.safetensors").write_bytes(b"second")
            entry = {
                "id": "entry-relative-ambiguous",
                "folder": "Legacy Folder",
                "storage_type": "managed",
            }
            library = {"anime": [{"name": "Example", "characters": [entry]}]}

            repaired = reconcile_missing_managed_entries(
                library, [first_root, second_root]
            )

            self.assertEqual(repaired, 0)
            self.assertNotIn("storage_path", entry)

    def test_scanner_warns_on_invalid_archive_metadata_but_keeps_checkpoints_importable(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "Broken Metadata Archive"
            files = root / "Versions" / "Version A [11]" / "Files"
            files.mkdir(parents=True)
            (files / "model.safetensors").write_bytes(b"weights")
            (root / "Metadata.json").write_text("{broken", encoding="utf-8")
            (root / "ArchiveIndex.json").write_text(
                json.dumps({"versions": []}), encoding="utf-8"
            )

            result = scan_import_folder(root)

            self.assertEqual(result["candidate_count"], 1)
            self.assertEqual(result["candidates"][0]["group_kind"], "civitai_archive")
            self.assertEqual(result["invalid_count"], 0)
            self.assertEqual(result["warning_count"], 1)
            self.assertIn("metadata is missing or invalid", result["warnings"][0]["reason"])

    def test_root_loose_checkpoints_stay_separate_from_versioned_model(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "Library Folder"
            root.mkdir()
            (root / "loose_a.safetensors").write_bytes(b"loose")
            for version in ("Version 1", "Version 2"):
                folder = root / version
                folder.mkdir()
                (folder / f"{version.replace(' ', '_')}.safetensors").write_bytes(
                    version.encode()
                )

            result = scan_import_folder(root)

            self.assertEqual(result["candidate_count"], 2)
            self.assertEqual(result["checkpoint_count"], 3)
            grouped = next(
                candidate for candidate in result["candidates"]
                if candidate["group_kind"] == "model_folder"
            )
            loose = next(
                candidate for candidate in result["candidates"]
                if candidate["group_kind"] == "loose_file"
            )
            self.assertEqual(grouped["file_count"], 2)
            self.assertEqual(loose["name"], "loose_a")
            self.assertEqual(loose["file_count"], 1)

    def test_scanner_reports_recognized_metadata_without_checkpoints(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            invalid = root / "Metadata Only Model"
            invalid.mkdir()
            (invalid / "ModelInfo.json").write_text(
                json.dumps({"name": "Metadata Only Model", "modelId": 789}),
                encoding="utf-8"
            )

            result = scan_import_folder(root)

            self.assertEqual(result["candidate_count"], 0)
            self.assertEqual(result["invalid_count"], 1)
            self.assertEqual(result["invalid_folders"][0]["name"], "Metadata Only Model")
            self.assertIn("no checkpoint", result["invalid_folders"][0]["reason"])

    def test_scanner_ignores_hidden_and_temporary_checkpoint_folders(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            visible = root / "Visible Model"
            visible.mkdir()
            (visible / "visible.safetensors").write_bytes(b"visible")
            hidden = root / ".cache"
            hidden.mkdir()
            (hidden / "hidden.safetensors").write_bytes(b"hidden")
            ignored = root / "temp"
            ignored.mkdir()
            (ignored / "temporary.safetensors").write_bytes(b"temporary")

            result = scan_import_folder(root)

            self.assertEqual(result["candidate_count"], 1)
            self.assertEqual(result["candidates"][0]["name"], "Visible Model")

    def test_checkpoint_folder_resolves_selected_version(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "archive"
            first = root / "Versions" / "Version A [111]" / "Files"
            second = root / "Versions" / "Version B [222]" / "Files"
            first.mkdir(parents=True)
            second.mkdir(parents=True)
            (first / "first.safetensors").write_bytes(b"first")
            (second / "second.safetensors").write_bytes(b"second")
            entry = {
                "storage_path": str(root),
                "checkpoint_files": [
                    "Versions/Version A [111]/Files/first.safetensors",
                    "Versions/Version B [222]/Files/second.safetensors",
                ],
            }
            self.assertTrue(checkpoint_folder_for_entry(entry, root, "222").samefile(second))

    def test_checkpoint_folder_finds_common_folder_for_all_versions(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "archive"
            first = root / "Versions" / "Version A [111]" / "Files"
            second = root / "Versions" / "Version B [222]" / "Files"
            first.mkdir(parents=True)
            second.mkdir(parents=True)
            (first / "first.safetensors").write_bytes(b"first")
            (second / "second.safetensors").write_bytes(b"second")
            entry = {
                "storage_path": str(root),
                "checkpoint_files": [
                    "Versions/Version A [111]/Files/first.safetensors",
                    "Versions/Version B [222]/Files/second.safetensors",
                ],
            }
            self.assertTrue(checkpoint_folder_for_entry(entry, root).samefile(root / "Versions"))


if __name__ == "__main__":
    unittest.main()
