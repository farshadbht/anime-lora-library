import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from src.library_storage import (
    configured_download_directory,
    find_import_duplicates,
    resolve_entry_storage_path,
    scan_import_folder,
    find_civitai_asset_duplicates,
    sha256_file,
    migrate_library_index,
)
from src.franchise_catalog import (
    add_franchise,
    add_franchise_alias,
    load_catalog,
    update_franchise,
)
from src.external_model_page import generate_external_model_page
from src import library_server as library_server_module
from src import generate_library as library_generator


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

    def test_version_named_subfolders_are_grouped_into_one_model_entry(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "Model Folder"
            for version in ("v1", "Version 2"):
                folder = root / version
                folder.mkdir(parents=True)
                (folder / f"{version.replace(' ', '_')}.safetensors").write_bytes(version.encode())

            result = scan_import_folder(root)

            self.assertEqual(result["candidate_count"], 1)
            self.assertEqual(result["candidates"][0]["group_kind"], "model_folder")
            self.assertEqual(result["candidates"][0]["file_count"], 2)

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

    def test_civitai_hash_detects_matching_external_checkpoint(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            existing_root = root / "existing"
            existing_root.mkdir()
            checkpoint = existing_root / "imported.safetensors"
            checkpoint.write_bytes(b"same model bytes")
            expected_hash = sha256_file(checkpoint)
            library = {"anime": [{
                "name": "Imported",
                "characters": [{
                    "id": "imported-entry",
                    "storage_path": str(existing_root),
                    "checkpoint_files": ["imported.safetensors"]
                }]
            }]}
            model_files = [{
                "name": "same-model.safetensors",
                "sizeKB": len(b"same model bytes") / 1024,
                "hashes": {"SHA256": expected_hash}
            }]

            matches = find_civitai_asset_duplicates(model_files, library, root / "downloads")

            self.assertEqual(len(matches), 1)
            self.assertEqual(matches[0]["entry_id"], "imported-entry")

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

    def test_legacy_library_index_migrates_once_without_overwriting_new_index(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            old_path = root / "downloads" / "library.json"
            new_path = root / "config" / "library.json"
            old_path.parent.mkdir(parents=True)
            old_payload = {"anime": [{"name": "Legacy", "characters": []}]}
            old_path.write_text(json.dumps(old_payload), encoding="utf-8")

            self.assertTrue(migrate_library_index(old_path, new_path))
            self.assertEqual(json.loads(new_path.read_text(encoding="utf-8")), old_payload)

            new_payload = {"anime": [{"name": "Newer", "characters": []}]}
            new_path.write_text(json.dumps(new_payload), encoding="utf-8")
            self.assertFalse(migrate_library_index(old_path, new_path))
            self.assertEqual(json.loads(new_path.read_text(encoding="utf-8")), new_payload)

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
            self.assertEqual(entries[0]["aliases"], ["Alias One", "Alias Two", "Old Name"])

    def test_renaming_seeded_franchise_keeps_old_name_as_alias(self):
        with tempfile.TemporaryDirectory() as temporary:
            catalog = Path(temporary) / "catalog.json"
            seed = Path(temporary) / "seed.json"
            seed.write_text(json.dumps({
                "entries": [{
                    "name": "Seeded Franchise",
                    "type": "Anime / Manga",
                    "aliases": []
                }]
            }), encoding="utf-8")
            load_catalog(catalog, seed)
            update_franchise(
                catalog, "Seeded Franchise", "Renamed Franchise",
                "Anime / Manga", [], seed
            )
            entries = load_catalog(catalog, seed)
            self.assertEqual(len(entries), 1)
            self.assertEqual(entries[0]["name"], "Renamed Franchise")
            self.assertIn("Seeded Franchise", entries[0]["aliases"])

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


class ExternalImportRegistrationTests(unittest.TestCase):
    def test_import_registers_without_moving_source_files_and_skips_duplicate(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            source = base / "source"
            model_folder = source / "Character LoRA"
            model_folder.mkdir(parents=True)
            checkpoint_a = model_folder / "character_v1.safetensors"
            checkpoint_b = model_folder / "character_v2.safetensors"
            checkpoint_a.write_bytes(b"checkpoint-a")
            checkpoint_b.write_bytes(b"checkpoint-b")
            library_path = base / "config" / "library.json"
            library_path.parent.mkdir(parents=True)
            library_path.write_text(json.dumps({"anime": []}), encoding="utf-8")
            catalog_path = base / "config" / "franchise_catalog.json"
            pages = base / "config" / "library_pages"

            scan = scan_import_folder(source)
            candidate_key = scan["candidates"][0]["candidate_key"]

            with (
                patch.object(library_server_module, "LIBRARY_PATH", library_path),
                patch.object(library_server_module, "DOWNLOADS", base / "downloads"),
                patch.object(library_server_module, "CATALOG_PATH", catalog_path),
                patch.object(library_server_module, "CATALOG_SEED_PATH", base / "seed.json"),
                patch.object(library_server_module, "PAGE_CACHE_PATH", pages),
                patch.object(library_server_module, "generate") as generate_mock,
            ):
                first = library_server_module.import_external_models(
                    source, [candidate_key], "Example Anime", "Anime / Manga"
                )
                second = library_server_module.import_external_models(
                    source, [candidate_key], "Example Anime", "Anime / Manga"
                )

            self.assertEqual(first["imported_count"], 1)
            self.assertEqual(first["skipped_count"], 0)
            self.assertEqual(second["imported_count"], 0)
            self.assertEqual(second["skipped_count"], 1)
            self.assertEqual(checkpoint_a.read_bytes(), b"checkpoint-a")
            self.assertEqual(checkpoint_b.read_bytes(), b"checkpoint-b")
            saved = json.loads(library_path.read_text(encoding="utf-8"))
            entry = saved["anime"][0]["characters"][0]
            self.assertEqual(entry["storage_type"], "external")
            self.assertEqual(entry["storage_path"], str(model_folder.resolve()))
            self.assertEqual(entry["checkpoint_files"], [
                "character_v1.safetensors", "character_v2.safetensors"
            ])
            self.assertTrue((pages / entry["id"] / "index.html").is_file())
            self.assertEqual(generate_mock.call_count, 2)

    def test_external_model_page_links_to_source_files_without_copying_them(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "external"
            root.mkdir()
            checkpoint = root / "model.safetensors"
            checkpoint.write_bytes(b"model")
            image_file = root / "preview.png"
            image_file.write_bytes(b"image")
            page_path = Path(temporary) / "cache" / "entry" / "index.html"
            entry = {
                "id": "entry",
                "name": "External Model",
                "storage_path": str(root),
                "checkpoint_files": ["model.safetensors"],
                "metadata": {"creator": {"username": "creator"}, "description": "Example"}
            }

            generate_external_model_page(entry, page_path)
            page = page_path.read_text(encoding="utf-8")

            self.assertIn("/library-files/entry/model.safetensors", page)
            self.assertIn("/library-files/entry/preview.png", page)
            self.assertTrue(checkpoint.is_file())
            self.assertTrue(image_file.is_file())


    def test_external_safetensors_folder_button_is_disabled_without_safetensors(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "external"
            root.mkdir()
            checkpoint = root / "model.ckpt"
            checkpoint.write_bytes(b"model")
            page_path = Path(temporary) / "cache" / "entry" / "index.html"
            entry = {
                "id": "entry",
                "name": "External Model",
                "storage_path": str(root),
                "checkpoint_files": ["model.ckpt"],
                "metadata": {}
            }

            generate_external_model_page(entry, page_path)
            page = page_path.read_text(encoding="utf-8")

            self.assertIn('onclick="openCheckpointFolder(this)" disabled', page)

class ExternalLibraryRenderingTests(unittest.TestCase):
    def test_external_entry_renders_without_an_index_page_inside_source_folder(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            downloads = root / "downloads"
            downloads.mkdir()
            external = root / "external" / "Model Folder"
            external.mkdir(parents=True)
            (external / "model.safetensors").write_bytes(b"weights")
            (external / "preview.png").write_bytes(b"image")
            config = root / "config"
            config.mkdir()
            library_path = config / "library.json"
            library_path.write_text(json.dumps({
                "anime": [{
                    "name": "Example",
                    "characters": [{
                        "id": "entry-1",
                        "name": "Model Folder",
                        "folder": "external:entry-1",
                        "storage_type": "external",
                        "storage_path": str(external),
                        "checkpoint_files": ["model.safetensors"],
                        "metadata": {"creator": {"username": "artist"}}
                    }]
                }]
            }), encoding="utf-8")

            with (
                patch.object(library_generator, "ROOT", downloads),
                patch.object(library_generator, "CONFIG", library_path),
                patch.object(library_generator, "PROJECT_ROOT", root),
            ):
                library_generator.generate()

            main_page = (downloads / "index.html").read_text(encoding="utf-8")
            manage_page = (downloads / "manage.html").read_text(encoding="utf-8")
            self.assertIn("/library-pages/entry-1/index.html", main_page)
            self.assertIn("/library-files/entry-1/preview.png", main_page)
            self.assertIn("/library-pages/entry-1/index.html", manage_page)
            self.assertFalse((external / "index.html").exists())


class NestedArchiveDiscoveryTests(unittest.TestCase):
    def test_nested_civitai_archive_is_grouped_as_one_candidate(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            archive = root / "Downloaded Character"
            for version in ("A", "B"):
                files = archive / "Versions" / f"Version {version}" / "Files"
                files.mkdir(parents=True)
                (files / f"{version}.safetensors").write_bytes(version.encode())
            (archive / "Metadata.json").write_text(
                json.dumps({"id": 77, "name": "Downloaded Character"}),
                encoding="utf-8"
            )
            (archive / "ArchiveIndex.json").write_text(
                json.dumps({"versions": []}), encoding="utf-8"
            )

            result = scan_import_folder(root)

            self.assertEqual(result["candidate_count"], 1)
            self.assertEqual(result["candidates"][0]["group_kind"], "civitai_archive")
            self.assertEqual(result["candidates"][0]["file_count"], 2)


class ExternalFileServingSecurityTests(unittest.TestCase):
    def test_external_route_only_serves_registered_checkpoints_and_images(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            source = base / "external"
            source.mkdir()
            checkpoint = source / "model.safetensors"
            checkpoint.write_bytes(b"model")
            preview = source / "preview.png"
            preview.write_bytes(b"image")
            secret = source / "private.txt"
            secret.write_text("not for serving", encoding="utf-8")
            library_path = base / "library.json"
            library_path.write_text(json.dumps({
                "anime": [{
                    "name": "Example",
                    "characters": [{
                        "id": "entry",
                        "name": "External",
                        "storage_type": "external",
                        "storage_path": str(source),
                        "checkpoint_files": ["model.safetensors"]
                    }]
                }]
            }), encoding="utf-8")

            def allowed(path):
                handler = object.__new__(library_server_module.LibraryHandler)
                handler.path = path
                handler.headers = {}
                return handler._is_allowed_static_path()

            with (
                patch.object(library_server_module, "LIBRARY_PATH", library_path),
                patch.object(library_server_module, "DOWNLOADS", base / "downloads"),
            ):
                self.assertTrue(allowed("/library-files/entry/model.safetensors"))
                self.assertTrue(allowed("/library-files/entry/preview.png"))
                self.assertFalse(allowed("/library-files/entry/private.txt"))
                self.assertFalse(allowed("/library-files/entry/"))

class StorageMigrationAndHealthTests(unittest.TestCase):
    def test_storage_change_pins_existing_entries_and_tracks_both_roots(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            old_root = base / "old-downloads"
            old_model = old_root / "Existing Model"
            old_model.mkdir(parents=True)
            new_root = base / "new-downloads"
            settings_path = base / "config" / "settings.json"
            settings_path.parent.mkdir(parents=True)
            settings_path.write_text(json.dumps({
                "download_directory": str(old_root),
                "managed_download_directories": [str(old_root)]
            }), encoding="utf-8")
            library_path = base / "config" / "library.json"
            library_path.write_text(json.dumps({
                "anime": [{
                    "name": "Example",
                    "characters": [{"name": "Existing Model", "folder": "Existing Model"}]
                }]
            }), encoding="utf-8")

            with (
                patch.object(library_server_module, "SETTINGS_PATH", settings_path),
                patch.object(library_server_module, "LIBRARY_PATH", library_path),
                patch.object(library_server_module, "DOWNLOADS", old_root),
                patch.object(library_server_module.library_generator, "ROOT", old_root),
                patch.object(library_server_module.library_generator, "CONFIG", library_path),
                patch.object(library_server_module, "generate"),
                patch.object(library_server_module, "refresh_offline_pages"),
            ):
                result = library_server_module.update_storage_directory(str(new_root))

            saved_library = json.loads(library_path.read_text(encoding="utf-8"))
            entry = saved_library["anime"][0]["characters"][0]
            saved_settings = json.loads(settings_path.read_text(encoding="utf-8"))
            self.assertEqual(result["download_directory"], str(new_root.resolve()))
            self.assertEqual(entry["storage_path"], str(old_model.resolve()))
            self.assertTrue(entry["id"])
            self.assertIn(str(old_root.resolve()), saved_settings["managed_download_directories"])
            self.assertIn(str(new_root.resolve()), saved_settings["managed_download_directories"])
            self.assertTrue(new_root.is_dir())

    def test_health_check_reports_missing_external_checkpoint(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            model_folder = base / "external-model"
            model_folder.mkdir()
            library_path = base / "library.json"
            library_path.write_text(json.dumps({
                "anime": [{
                    "name": "Example",
                    "characters": [{
                        "id": "entry",
                        "name": "External Model",
                        "storage_type": "external",
                        "storage_path": str(model_folder),
                        "checkpoint_files": ["missing.safetensors"]
                    }]
                }]
            }), encoding="utf-8")

            pages = base / "pages" / "entry"
            pages.mkdir(parents=True)
            (pages / "index.html").write_text("<html></html>", encoding="utf-8")

            with (
                patch.object(library_server_module, "LIBRARY_PATH", library_path),
                patch.object(library_server_module, "DOWNLOADS", base / "downloads"),
                patch.object(library_server_module, "PAGE_CACHE_PATH", base / "pages"),
            ):
                result = library_server_module.library_health_check()

            self.assertEqual(result["checked_entries"], 1)
            self.assertEqual(result["issue_count"], 1)
            self.assertEqual(result["issues"][0]["issue"], "missing_checkpoint")


class FranchiseLibrarySynchronizationTests(unittest.TestCase):
    def test_franchise_rename_updates_library_section_without_changing_entries(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            library_path = base / "library.json"
            entry = {
                "id": "entry-id",
                "name": "Character",
                "folder": "Character",
                "storage_path": str(base / "Character")
            }
            library_path.write_text(json.dumps({
                "anime": [{"name": "Old Franchise", "characters": [entry]}]
            }), encoding="utf-8")
            catalog_path = base / "catalog.json"
            add_franchise(catalog_path, "Old Franchise", "Anime / Manga")

            with (
                patch.object(library_server_module, "LIBRARY_PATH", library_path),
                patch.object(library_server_module, "CATALOG_PATH", catalog_path),
                patch.object(library_server_module, "CATALOG_SEED_PATH", base / "seed.json"),
                patch.object(library_server_module, "generate"),
            ):
                result = library_server_module.edit_franchise(
                    "Old Franchise", "New Franchise", "Anime / Manga", ["Old Alias"]
                )

            saved = json.loads(library_path.read_text(encoding="utf-8"))
            self.assertEqual(saved["anime"][0]["name"], "New Franchise")
            self.assertEqual(saved["anime"][0]["characters"][0], entry)
            self.assertEqual(result["franchise"]["aliases"], ["Old Alias", "Old Franchise"])


class BulkFranchiseMoveTests(unittest.TestCase):
    def test_bulk_move_can_create_destination_and_keeps_storage_references(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            library_path = base / "library.json"
            original = {
                "anime": [
                    {"name": "Anime One", "characters": [{
                        "id": "entry-one", "name": "Character One",
                        "folder": "folder-one", "storage_path": str(base / "folder-one")
                    }]},
                    {"name": "Anime Two", "characters": [{
                        "id": "entry-two", "name": "Character Two",
                        "folder": "folder-two", "storage_path": str(base / "folder-two")
                    }]}
                ]
            }
            library_path.write_text(json.dumps(original), encoding="utf-8")
            catalog_path = base / "catalog.json"

            with (
                patch.object(library_server_module, "LIBRARY_PATH", library_path),
                patch.object(library_server_module, "CATALOG_PATH", catalog_path),
                patch.object(library_server_module, "CATALOG_SEED_PATH", base / "seed.json"),
                patch.object(library_server_module, "generate"),
            ):
                result = library_server_module.move_characters(
                    "", "New Destination", ["entry-one", "entry-two"], "Video Game"
                )

            self.assertEqual(result["moved"], ["Character One", "Character Two"])
            self.assertEqual(result["target_franchise"], "New Destination")
            saved = json.loads(library_path.read_text(encoding="utf-8"))
            destination = next(item for item in saved["anime"] if item["name"] == "New Destination")
            self.assertEqual(len(destination["characters"]), 2)
            self.assertEqual(
                [item["storage_path"] for item in destination["characters"]],
                [str(base / "folder-one"), str(base / "folder-two")]
            )


class BatchOneCorrectionTests(unittest.TestCase):
    def test_selected_model_folder_groups_direct_and_version_checkpoints(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "Model Folder"
            (root / "v1").mkdir(parents=True)
            (root / "direct.safetensors").write_bytes(b"direct")
            (root / "v1" / "version.safetensors").write_bytes(b"version")

            result = scan_import_folder(root)

            self.assertEqual(result["candidate_count"], 1)
            self.assertEqual(result["candidates"][0]["group_kind"], "model_folder")
            self.assertEqual(result["candidates"][0]["file_count"], 2)

    def test_duplicate_candidates_in_same_import_batch_are_detected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            first = root / "First"
            second = root / "Second"
            first.mkdir()
            second.mkdir()
            (first / "model.safetensors").write_bytes(b"identical weights")
            (second / "model.safetensors").write_bytes(b"identical weights")
            candidates = scan_import_folder(root)["candidates"]

            duplicates = find_import_duplicates(candidates, {"anime": []}, root / "downloads")

            self.assertEqual(len(candidates), 2)
            self.assertIn(candidates[1]["candidate_key"], duplicates)
            self.assertEqual(duplicates[candidates[1]["candidate_key"]][0]["kind"], "same_import_batch")

    def test_catalog_keeps_canonical_name_when_earlier_alias_conflicts(self):
        with tempfile.TemporaryDirectory() as temporary:
            catalog = Path(temporary) / "catalog.json"
            catalog.write_text(json.dumps({
                "entries": [
                    {"name": "Alpha", "type": "Anime / Manga", "aliases": ["Beta"]},
                    {"name": "Beta", "type": "Video Game", "aliases": []}
                ]
            }), encoding="utf-8")

            entries = load_catalog(catalog)

            self.assertEqual({entry["name"] for entry in entries}, {"Alpha", "Beta"})
            alpha = next(entry for entry in entries if entry["name"] == "Alpha")
            self.assertEqual(alpha["aliases"], [])

    def test_health_check_reports_missing_external_page_and_empty_managed_checkpoints(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            external = base / "external"
            managed = base / "managed"
            external.mkdir()
            managed.mkdir()
            (managed / "Metadata.json").write_text("{}", encoding="utf-8")
            (managed / "ArchiveIndex.json").write_text("{}", encoding="utf-8")
            (managed / "index.html").write_text("<html></html>", encoding="utf-8")
            library_path = base / "library.json"
            library_path.write_text(json.dumps({
                "anime": [{
                    "name": "Example",
                    "characters": [
                        {
                            "id": "external-entry",
                            "name": "External",
                            "storage_type": "external",
                            "storage_path": str(external),
                            "checkpoint_files": ["missing.safetensors"]
                        },
                        {
                            "id": "managed-entry",
                            "name": "Managed",
                            "storage_type": "managed",
                            "storage_path": str(managed),
                            "checkpoint_files": []
                        }
                    ]
                }]
            }), encoding="utf-8")

            with (
                patch.object(library_server_module, "LIBRARY_PATH", library_path),
                patch.object(library_server_module, "DOWNLOADS", base / "downloads"),
                patch.object(library_server_module, "PAGE_CACHE_PATH", base / "pages"),
            ):
                result = library_server_module.library_health_check()

            issue_types = {item["issue"] for item in result["issues"]}
            self.assertIn("missing_offline_page", issue_types)
            self.assertIn("missing_checkpoint", issue_types)
            self.assertIn("missing_checkpoint_reference", issue_types)

    def test_model_info_handles_valid_json_with_wrong_root_type(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            (folder / "Metadata.json").write_text("[]", encoding="utf-8")
            checkpoints, artist, metadata = library_generator.get_model_info(folder)

            self.assertEqual(checkpoints, [])
            self.assertEqual(artist, "Unknown")
            self.assertEqual(metadata, {})



if __name__ == "__main__":
    unittest.main()
