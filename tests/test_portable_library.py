import json
import tempfile
import unittest
from pathlib import Path

from src.library_storage import (
    checkpoint_folder_for_entry,
    reconcile_missing_managed_entries,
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
