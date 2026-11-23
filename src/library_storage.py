"""Safe discovery and duplicate detection for externally stored LoRA files.

This module never moves, renames, or writes into imported source folders.
"""
import hashlib
import json
import os
import re
from pathlib import Path

CHECKPOINT_EXTENSIONS = {".safetensors", ".ckpt", ".pt", ".pth", ".bin"}
IGNORED_DIRECTORY_NAMES = {
    ".git", ".venv", "__pycache__", ".cache", "node_modules",
    "temp", "tmp", "thumbnails"
}


def canonical_path(value):
    """Return a stable, case-insensitive path key suitable for Windows."""
    return os.path.normcase(str(Path(value).expanduser().resolve(strict=False)))


def sha256_file(path, chunk_size=1024 * 1024):
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(chunk_size), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_model_metadata(directory):
    """Merge recognized metadata files, preferring fields from Metadata.json."""
    root = Path(directory)
    combined = {}
    for filename in ("Metadata.json", "ModelInfo.json", "model_info.json"):
        path = root / filename
        if not path.is_file():
            continue
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, json.JSONDecodeError):
            continue
        if isinstance(payload, dict):
            for key, value in payload.items():
                if key not in combined or combined[key] in (None, "", [], {}):
                    combined[key] = value
    return combined


def is_valid_civitai_archive(directory):
    """Return whether a folder has readable Civitai archive metadata objects."""
    root = Path(directory)
    payloads = {}
    for filename in ("Metadata.json", "ArchiveIndex.json"):
        path = root / filename
        if path.is_symlink() or not path.is_file():
            return False
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, json.JSONDecodeError):
            return False
        if not isinstance(payload, dict):
            return False
        payloads[filename] = payload

    versions = payloads["ArchiveIndex.json"].get("versions", [])
    return (
        isinstance(versions, list)
        and all(isinstance(version, dict) and version.get("id") is not None for version in versions)
    )


def _is_version_directory(name):
    return bool(re.match(
        r"^(?:v(?:ersion)?[\s._-]*\d+|version[\s._-]*.+|epoch[\s._-]*\d+|checkpoint[\s._-]*\d+)$",
        str(name or "").strip(),
        re.IGNORECASE
    ))


def _recursive_checkpoint_files(directory):
    """List checkpoints without traversing hidden, ignored, or symlinked folders."""
    found = []
    for current, directories, filenames in os.walk(directory, followlinks=False):
        current_path = Path(current)
        directories[:] = sorted(
            (
                name for name in directories
                if name.casefold() not in IGNORED_DIRECTORY_NAMES
                and not name.startswith(".")
                and not (current_path / name).is_symlink()
            ),
            key=str.casefold
        )
        for filename in filenames:
            path = current_path / filename
            if (
                not path.is_symlink()
                and path.is_file()
                and path.suffix.casefold() in CHECKPOINT_EXTENSIONS
            ):
                found.append(path)
    return sorted(found, key=lambda item: str(item).casefold())


def _checkpoint_files(directory):
    try:
        return sorted(
            (
                item for item in Path(directory).iterdir()
                if not item.is_symlink() and item.is_file()
                and item.suffix.casefold() in CHECKPOINT_EXTENSIONS
            ),
            key=lambda item: item.name.casefold()
        )
    except OSError:
        return []


def _candidate(root, model_folder, files, group_kind):
    resolved_root = Path(root).resolve(strict=True)
    resolved_files = [Path(item).resolve(strict=True) for item in files]
    for resolved_file in resolved_files:
        try:
            resolved_file.relative_to(resolved_root)
        except ValueError as error:
            raise ValueError("A checkpoint resolves outside the selected import folder.") from error
    identity = "\n".join(canonical_path(item) for item in resolved_files)
    key = hashlib.sha256(identity.encode("utf-8")).hexdigest()[:24]
    total_size = 0
    for item in resolved_files:
        try:
            total_size += item.stat().st_size
        except OSError:
            pass

    if group_kind == "loose_file":
        name = resolved_files[0].stem
        storage_path = resolved_files[0].parent
    else:
        name = Path(model_folder).name or Path(root).name
        storage_path = Path(model_folder).resolve(strict=True)

    metadata_name = (
        read_model_metadata(storage_path).get("name")
        if group_kind != "loose_file" else None
    )
    if metadata_name:
        normalized_name = str(metadata_name).split("/", 1)[0].strip()
        if normalized_name:
            name = normalized_name

    return {
        "candidate_key": key,
        "name": name,
        "group_kind": group_kind,
        "folder": str(storage_path),
        "storage_path": str(storage_path),
        "checkpoint_files": [
            str(item.relative_to(storage_path).as_posix())
            for item in resolved_files
        ],
        "file_paths": [str(item) for item in resolved_files],
        "file_count": len(resolved_files),
        "total_bytes": total_size,
    }


def scan_import_folder(folder):
    """Discover model folders recursively; root-level loose files stay separate."""
    if not isinstance(folder, (str, os.PathLike)):
        raise ValueError("Choose an existing folder to scan.")
    folder_value = str(folder).strip().strip('"').strip("'").strip()
    root = Path(folder_value).expanduser().resolve(strict=True)
    if not root.is_dir():
        raise ValueError("Choose an existing folder to scan.")

    candidates = []
    invalid_folders = []
    warnings = []
    recognized_metadata_names = {
        "metadata.json", "modelinfo.json", "model_info.json",
        "archiveindex.json", "index.html"
    }

    def has_recognized_metadata(directory):
        try:
            names = {item.name.casefold() for item in Path(directory).iterdir() if item.is_file()}
        except OSError:
            return False
        return bool(names.intersection(recognized_metadata_names))

    # A previously downloaded Civitai archive is already one logical model:
    # group checkpoint files across its version subfolders into one entry.
    if (root / "Metadata.json").is_file() and (root / "ArchiveIndex.json").is_file():
        archive_files = _recursive_checkpoint_files(root)
        if archive_files:
            archive_candidate = _candidate(root, root, archive_files, "civitai_archive")
            metadata = read_model_metadata(root)
            if metadata.get("name"):
                archive_candidate["name"] = str(metadata["name"]).split("/", 1)[0].strip()
            if not is_valid_civitai_archive(root):
                warnings.append({
                    "folder": str(root),
                    "name": root.name,
                    "reason": "Checkpoint files were found, but Civitai archive metadata is missing or invalid. The model can still be registered as an external folder."
                })
            candidates.append(archive_candidate)
            return {
                "root": str(root),
                "candidate_count": 1,
                "checkpoint_count": archive_candidate["file_count"],
                "total_bytes": archive_candidate["total_bytes"],
                "candidates": candidates,
                "invalid_folders": invalid_folders,
                "invalid_count": len(invalid_folders),
                "warnings": warnings,
                "warning_count": len(warnings),
            }
        invalid_folders.append({
            "folder": str(root),
            "name": root.name,
            "reason": "Recognized Civitai archive metadata was found, but no checkpoint files exist."
        })
        return {
            "root": str(root),
            "candidate_count": 0,
            "checkpoint_count": 0,
            "total_bytes": 0,
            "candidates": [],
            "invalid_folders": invalid_folders,
            "invalid_count": len(invalid_folders),
            "warnings": warnings,
            "warning_count": len(warnings),
        }

    if has_recognized_metadata(root) and not _recursive_checkpoint_files(root):
        invalid_folders.append({
            "folder": str(root),
            "name": root.name,
            "reason": "Recognized model metadata was found, but no checkpoint files exist."
        })

    # A selected model folder containing only version-named subfolders is
    # grouped as one entry. Root-level loose files remain separate as requested.
    root_direct_files = _checkpoint_files(root)
    root_checkpoint_children = sorted(
        (
            child for child in root.iterdir()
            if (
                child.is_dir()
                and not child.is_symlink()
                and not child.name.startswith(".")
                and child.name.casefold() not in IGNORED_DIRECTORY_NAMES
                and _recursive_checkpoint_files(child)
            )
        ),
        key=lambda item: item.name.casefold()
    )
    if (
        root_checkpoint_children
        and all(_is_version_directory(child.name) for child in root_checkpoint_children)
    ):
        version_files = [
            file_path
            for child in root_checkpoint_children
            for file_path in _recursive_checkpoint_files(child)
        ]
        if version_files:
            candidates.append(_candidate(root, root, version_files, "model_folder"))
            for file_path in root_direct_files:
                candidates.append(_candidate(root, root, [file_path], "loose_file"))
            candidates.sort(key=lambda item: (item["name"].casefold(), item["candidate_key"]))
            return {
                "root": str(root),
                "candidate_count": len(candidates),
                "checkpoint_count": sum(item["file_count"] for item in candidates),
                "total_bytes": sum(item["total_bytes"] for item in candidates),
                "candidates": candidates,
                "invalid_folders": invalid_folders,
                "invalid_count": len(invalid_folders),
                "warnings": warnings,
                "warning_count": len(warnings),
            }

    # Files placed directly in the selected folder are treated individually,
    # as requested. They are not silently combined into one model.
    for file_path in root_direct_files:
        candidates.append(_candidate(root, root, [file_path], "loose_file"))

    # A child folder containing one or more checkpoints becomes one entry.
    # Nested folders are scanned independently, so separate models stay separate.
    for current, directories, filenames in os.walk(root):
        current_path = Path(current)
        directories[:] = sorted(
            (
                name for name in directories
                if name.casefold() not in IGNORED_DIRECTORY_NAMES
                and not name.startswith(".")
                and not (current_path / name).is_symlink()
            ),
            key=str.casefold
        )
        if current_path == root:
            continue

        if (
            {name.casefold() for name in filenames}.intersection(recognized_metadata_names)
            and not _recursive_checkpoint_files(current_path)
        ):
            invalid_folders.append({
                "folder": str(current_path),
                "name": current_path.name,
                "reason": "Recognized model metadata was found, but no checkpoint files exist."
            })
            if (
                (current_path / "Metadata.json").is_file()
                and (current_path / "ArchiveIndex.json").is_file()
            ):
                directories[:] = []
                continue

        # Recognize nested Civitai archives as one model across all versions.
        if (current_path / "Metadata.json").is_file() and (current_path / "ArchiveIndex.json").is_file():
            archive_files = _recursive_checkpoint_files(current_path)
            if archive_files:
                archive_candidate = _candidate(
                    root, current_path, archive_files, "civitai_archive"
                )
                metadata = read_model_metadata(current_path)
                if metadata.get("name"):
                    archive_candidate["name"] = str(metadata["name"]).split("/", 1)[0].strip()
                if not is_valid_civitai_archive(current_path):
                    warnings.append({
                        "folder": str(current_path),
                        "name": current_path.name,
                        "reason": "Checkpoint files were found, but Civitai archive metadata is missing or invalid. The model can still be registered as an external folder."
                    })
                candidates.append(archive_candidate)
                directories[:] = []
                continue

        files = _checkpoint_files(current_path)
        version_children = [
            current_path / name for name in directories
            if (current_path / name).is_dir()
            and _recursive_checkpoint_files(current_path / name)
        ]
        if (
            version_children
            and all(_is_version_directory(child.name) for child in version_children)
        ):
            grouped_files = [
                file_path
                for child in version_children
                for file_path in _recursive_checkpoint_files(child)
            ]
            if grouped_files:
                candidates.append(_candidate(root, current_path, grouped_files, "model_folder"))
                for file_path in files:
                    candidates.append(_candidate(root, current_path, [file_path], "loose_file"))
                directories[:] = []
                continue
        if files:
            candidates.append(_candidate(root, current_path, files, "model_folder"))

    candidates.sort(key=lambda item: (item["name"].casefold(), item["candidate_key"]))
    return {
        "root": str(root),
        "candidate_count": len(candidates),
        "checkpoint_count": sum(item["file_count"] for item in candidates),
        "total_bytes": sum(item["total_bytes"] for item in candidates),
        "candidates": candidates,
        "invalid_folders": invalid_folders,
        "invalid_count": len(invalid_folders),
        "warnings": warnings,
        "warning_count": len(warnings),
    }


def _entry_checkpoint_paths(entry, managed_root):
    """Yield known checkpoint paths for managed and imported library entries."""
    stored = entry.get("checkpoint_files")
    storage_path = entry.get("storage_path")
    if isinstance(stored, list) and storage_path:
        base = Path(storage_path)
        for item in stored:
            if not isinstance(item, str):
                continue
            candidate = Path(item)
            if not candidate.is_absolute():
                candidate = base / candidate
            yield candidate
        return

    folder = entry.get("folder")
    if isinstance(folder, str) and folder:
        path = Path(folder)
        if not path.is_absolute():
            path = Path(managed_root) / path
        files_root = path / "Versions"
        if files_root.is_dir():
            for candidate in files_root.glob("*/Files/*"):
                if candidate.is_file() and candidate.suffix.casefold() in CHECKPOINT_EXTENSIONS:
                    yield candidate


def _entry_model_id(entry, managed_root):
    if entry.get("civitai_model_id") is not None:
        return str(entry["civitai_model_id"])
    storage = entry.get("storage_path")
    folder = Path(storage) if storage else Path(entry.get("folder", ""))
    if not folder.is_absolute():
        folder = Path(managed_root) / folder
    payload = read_model_metadata(folder)
    value = (
        payload.get("id")
        or payload.get("modelId")
        or payload.get("model_id")
    )
    return str(value) if value is not None else None


def find_import_duplicates(candidates, library, managed_root):
    """Find duplicates against the library and earlier candidates in this batch."""
    existing_paths = {}
    existing_by_size = {}
    existing_model_ids = {}

    for franchise in library.get("anime", []):
        for entry in franchise.get("characters", []):
            entry_id = entry.get("id") or entry.get("folder")
            model_id = _entry_model_id(entry, managed_root)
            if model_id:
                existing_model_ids.setdefault(model_id, []).append(entry_id)
            for file_path in _entry_checkpoint_paths(entry, managed_root):
                try:
                    resolved = file_path.resolve(strict=True)
                    if not resolved.is_file():
                        continue
                    existing_paths[canonical_path(resolved)] = entry_id
                    existing_by_size.setdefault(resolved.stat().st_size, []).append(
                        (resolved, entry_id)
                    )
                except OSError:
                    continue

    hash_cache = {}

    def cached_hash(path):
        key = canonical_path(path)
        if key not in hash_cache:
            hash_cache[key] = sha256_file(path)
        return hash_cache[key]

    duplicate_map = {}
    batch_paths = {}
    batch_by_size = {}
    batch_model_ids = {}

    for candidate in candidates:
        matches = []
        for file_path in candidate["file_paths"]:
            path = Path(file_path)
            key = canonical_path(path)
            if key in existing_paths:
                matches.append({"kind": "same_path", "entry": existing_paths[key]})
                continue
            if key in batch_paths:
                matches.append({
                    "kind": "same_import_batch",
                    "entry": batch_paths[key]["candidate_key"],
                    "name": batch_paths[key]["name"]
                })
                continue
            try:
                size = path.stat().st_size
            except OSError:
                continue

            found = False
            for existing_path, entry_id in existing_by_size.get(size, []):
                try:
                    if cached_hash(path) == cached_hash(existing_path):
                        matches.append({"kind": "same_content", "entry": entry_id})
                        found = True
                        break
                except OSError:
                    continue

            if not found:
                for prior_path, prior_candidate in batch_by_size.get(size, []):
                    try:
                        if cached_hash(path) == cached_hash(prior_path):
                            matches.append({
                                "kind": "same_import_batch",
                                "entry": prior_candidate["candidate_key"],
                                "name": prior_candidate["name"]
                            })
                            found = True
                            break
                    except OSError:
                        continue

        metadata = read_model_metadata(candidate["storage_path"])
        model_id = (
            metadata.get("id")
            or metadata.get("modelId")
            or metadata.get("model_id")
        )
        model_id = str(model_id) if model_id is not None else None

        if model_id and model_id in existing_model_ids:
            matches.append({
                "kind": "same_civitai_model",
                "entry": existing_model_ids[model_id][0]
            })
        elif model_id and model_id in batch_model_ids:
            prior = batch_model_ids[model_id]
            matches.append({
                "kind": "same_import_batch",
                "entry": prior["candidate_key"],
                "name": prior["name"]
            })

        # De-duplicate repeated matches from multi-checkpoint candidates.
        unique_matches = []
        seen_matches = set()
        for match in matches:
            marker = (match.get("kind"), str(match.get("entry")))
            if marker not in seen_matches:
                unique_matches.append(match)
                seen_matches.add(marker)
        if unique_matches:
            duplicate_map[candidate["candidate_key"]] = unique_matches

        for file_path in candidate["file_paths"]:
            path = Path(file_path)
            try:
                resolved = path.resolve(strict=True)
                batch_paths[canonical_path(resolved)] = candidate
                batch_by_size.setdefault(resolved.stat().st_size, []).append(
                    (resolved, candidate)
                )
            except OSError:
                continue
        if model_id:
            batch_model_ids.setdefault(model_id, candidate)

    return duplicate_map


def configured_download_directory(project_root, settings):
    """Resolve the configured managed-download directory safely."""
    project_root = Path(project_root).resolve()
    raw_value = (settings or {}).get("download_directory") or "downloads"
    if not isinstance(raw_value, str) or not raw_value.strip():
        raise ValueError("The download directory must be a valid folder path.")
    cleaned_value = raw_value.strip().strip('"').strip("'").strip()
    if not cleaned_value:
        raise ValueError("The download directory must be a valid folder path.")
    configured = Path(cleaned_value).expanduser()
    if not configured.is_absolute():
        configured = project_root / configured
    resolved = configured.resolve(strict=False)
    resolved.mkdir(parents=True, exist_ok=True)
    if not resolved.is_dir():
        raise ValueError("The configured download location is not a directory.")
    return resolved


def canonical_library_file(project_root):
    """Keep the library index with application configuration, not model storage."""
    return Path(project_root).resolve() / "config" / "library.json"


def resolve_entry_storage_path(entry, managed_root):
    """Resolve a library entry's folder without assuming it lives under downloads."""
    stored = entry.get("storage_path")
    if isinstance(stored, str) and stored.strip():
        return Path(stored).expanduser().resolve(strict=False)
    folder = entry.get("folder")
    if not isinstance(folder, str) or not folder.strip():
        raise ValueError("The library entry has no storage location.")
    candidate = Path(folder).expanduser()
    if candidate.is_absolute():
        return candidate.resolve(strict=False)
    return (Path(managed_root) / candidate).resolve(strict=False)


def reconcile_missing_managed_entries(library, managed_roots):
    """Reconnect missing managed entries only when one archive matches globally.

    Civitai model IDs are the stable identity. If the same model exists in
    multiple managed roots, recovery refuses to guess. External entries are
    deliberately excluded.
    """
    roots = []
    for value in managed_roots or []:
        try:
            root = Path(value).expanduser().resolve(strict=False)
        except (TypeError, OSError):
            continue
        if root not in roots and root.is_dir():
            roots.append(root)

    if not roots:
        return 0

    locations_by_model_id = {}
    for root in roots:
        for current, directories, filenames in os.walk(root):
            directories[:] = sorted(
                (name for name in directories
                 if name.casefold() not in IGNORED_DIRECTORY_NAMES
                 and not name.startswith(".")),
                key=str.casefold
            )
            if "Metadata.json" not in filenames:
                continue
            if (
                not is_valid_civitai_archive(current)
                or not _recursive_checkpoint_files(current)
            ):
                directories[:] = []
                continue
            try:
                metadata = json.loads((Path(current) / "Metadata.json").read_text(encoding="utf-8"))
            except (OSError, UnicodeError, json.JSONDecodeError):
                directories[:] = []
                continue
            model_id = metadata.get("id") if isinstance(metadata, dict) else None
            if model_id is not None and str(model_id).strip():
                version_ids = set()
                archive_index_path = Path(current) / "ArchiveIndex.json"
                if archive_index_path.is_file():
                    try:
                        archive_index = json.loads(
                            archive_index_path.read_text(encoding="utf-8")
                        )
                        if isinstance(archive_index, dict):
                            archive_versions = archive_index.get("versions", [])
                            if isinstance(archive_versions, list):
                                version_ids = {
                                    str(version["id"])
                                    for version in archive_versions
                                    if isinstance(version, dict) and version.get("id") is not None
                                }
                    except (OSError, UnicodeError, json.JSONDecodeError):
                        pass
                locations_by_model_id.setdefault(str(model_id).strip(), []).append(
                    (root, Path(current).resolve(strict=False), version_ids)
                )
            # Metadata.json marks an archive root; don't treat its versions as separate models.
            directories[:] = []

    def has_managed_checkpoint(folder, entry):
        folder = Path(folder)
        if not folder.is_dir():
            return False
        stored_files = entry.get("checkpoint_files")
        if isinstance(stored_files, list):
            for value in stored_files:
                if not isinstance(value, str):
                    continue
                candidate = Path(value)
                if not candidate.is_absolute():
                    candidate = folder / candidate
                try:
                    resolved = candidate.resolve(strict=True)
                    resolved.relative_to(folder.resolve(strict=True))
                except (OSError, ValueError):
                    continue
                if resolved.is_file() and resolved.suffix.casefold() in CHECKPOINT_EXTENSIONS:
                    return True
        return bool(_recursive_checkpoint_files(folder))

    repaired = 0
    for franchise in library.get("anime", []):
        for entry in franchise.get("characters", []):
            if entry.get("storage_type") == "external":
                continue

            stored_path = entry.get("storage_path")
            stored_candidate = (
                Path(stored_path).expanduser()
                if isinstance(stored_path, str) and stored_path.strip()
                else None
            )
            if stored_candidate is not None and has_managed_checkpoint(stored_candidate, entry):
                continue

            selected = None
            folder_value = entry.get("folder")
            if isinstance(folder_value, str) and folder_value.strip():
                folder_candidate = Path(folder_value).expanduser()
                if folder_candidate.is_absolute():
                    if has_managed_checkpoint(folder_candidate, entry):
                        stale_stored_path = (
                            stored_candidate is not None
                            and not has_managed_checkpoint(stored_candidate, entry)
                        )
                        if stale_stored_path:
                            containing_roots = []
                            resolved_folder = folder_candidate.resolve(strict=False)
                            for managed_root in roots:
                                try:
                                    resolved_folder.relative_to(managed_root)
                                    containing_roots.append(managed_root)
                                except ValueError:
                                    continue
                            if containing_roots:
                                root = max(containing_roots, key=lambda item: len(item.parts))
                                selected = (root, resolved_folder)
                        if selected is None:
                            continue
                else:
                    existing_locations = []
                    for managed_root in roots:
                        candidate_path = (managed_root / folder_candidate).resolve(strict=False)
                        if has_managed_checkpoint(candidate_path, entry):
                            existing_locations.append((managed_root, candidate_path))

                    current_root_match = next(
                        (
                            location for location in existing_locations
                            if location[0] == roots[0]
                        ),
                        None
                    )
                    stale_stored_path = (
                        stored_candidate is not None
                        and not has_managed_checkpoint(stored_candidate, entry)
                    )
                    if current_root_match is not None:
                        if stale_stored_path:
                            selected = current_root_match
                        else:
                            # The active download root already resolves this legacy entry.
                            continue
                    elif len(existing_locations) == 1:
                        # A unique match in another configured managed root is safe to adopt.
                        selected = existing_locations[0]
                    elif len(existing_locations) > 1:
                        # Multiple copies share this relative folder name; do not guess.
                        continue

            if selected is None:
                metadata = entry.get("metadata")
                metadata = metadata if isinstance(metadata, dict) else {}
                model_id = (
                    entry.get("civitai_model_id")
                    or metadata.get("id")
                    or metadata.get("modelId")
                    or metadata.get("model_id")
                )
                if model_id is None:
                    continue

                matching_archives = locations_by_model_id.get(
                    str(model_id).strip(), []
                )
                matches = sorted(
                    {path for _candidate_root, path, _versions in matching_archives},
                    key=lambda item: str(item).casefold()
                )

                if len(matches) > 1:
                    expected_versions = set()
                    stored_checkpoints = entry.get("checkpoint_files")
                    if isinstance(stored_checkpoints, list):
                        for value in stored_checkpoints:
                            if isinstance(value, str):
                                expected_versions.update(
                                    re.findall(r"\[(\d+)\]", value)
                                )
                    stored_version_ids = entry.get("version_ids")
                    if isinstance(stored_version_ids, list):
                        expected_versions.update(
                            str(value) for value in stored_version_ids if value is not None
                        )
                    if expected_versions:
                        version_matches = {
                            path
                            for _candidate_root, path, version_ids in matching_archives
                            if expected_versions.issubset(version_ids)
                        }
                        if len(version_matches) == 1:
                            matches = sorted(
                                version_matches,
                                key=lambda item: str(item).casefold()
                            )

                # Overlapping configured roots may discover the same physical path.
                # Deduplicate that path, but never choose between distinct copies.
                if len(matches) != 1:
                    continue

                target = matches[0]
                containing_roots = []
                for candidate_root in roots:
                    try:
                        target.relative_to(candidate_root)
                        containing_roots.append(candidate_root)
                    except ValueError:
                        continue
                if not containing_roots:
                    continue
                root = max(containing_roots, key=lambda item: len(item.parts))
                selected = (root, target)

            root, target = selected
            try:
                relative = target.relative_to(root)
            except ValueError:
                continue
            entry["storage_path"] = str(target)
            entry["folder"] = relative.as_posix()
            entry["storage_type"] = "managed"

            stored = entry.get("checkpoint_files")
            valid_stored = []
            if isinstance(stored, list):
                for value in stored:
                    if not isinstance(value, str):
                        continue
                    candidate = Path(value)
                    if not candidate.is_absolute():
                        candidate = target / candidate
                    try:
                        candidate.resolve(strict=True).relative_to(target)
                    except (OSError, ValueError):
                        continue
                    if candidate.is_file() and candidate.suffix.casefold() in CHECKPOINT_EXTENSIONS:
                        valid_stored.append(value)
            if not valid_stored:
                discovered = _recursive_checkpoint_files(target)
                entry["checkpoint_files"] = [
                    path.relative_to(target).as_posix() for path in discovered
                ]
            else:
                entry["checkpoint_files"] = valid_stored
            repaired += 1
    return repaired


def checkpoint_folder_for_entry(entry, managed_root, version_id=None):
    """Return the directory containing a model's .safetensors checkpoint(s)."""
    files = []
    entry_root = resolve_entry_storage_path(entry, managed_root).resolve(strict=False)
    for path in checkpoint_paths_for_entry(entry, managed_root):
        try:
            resolved = Path(path).resolve(strict=True)
            resolved.relative_to(entry_root)
        except (OSError, ValueError):
            continue
        if not resolved.is_file() or resolved.suffix.casefold() != ".safetensors":
            continue
        if version_id is not None and not any(f"[{version_id}]" in part for part in resolved.parts):
            continue
        files.append(resolved)
    if not files:
        if version_id is not None:
            raise ValueError(f"No .safetensors files were found for version {version_id}.")
        raise ValueError("No existing .safetensors files were found for this LoRA.")
    parents = sorted({path.parent for path in files}, key=lambda item: str(item).casefold())
    if len(parents) == 1:
        return parents[0]
    try:
        common = Path(os.path.commonpath([str(parent) for parent in parents]))
    except ValueError:
        common = resolve_entry_storage_path(entry, managed_root)
    if not common.is_dir():
        common = resolve_entry_storage_path(entry, managed_root)
    return common

def migrate_library_index(old_path, new_path):
    """Copy the legacy library index once; never overwrite an existing new index."""
    old_path = Path(old_path)
    new_path = Path(new_path)
    if new_path.exists():
        return False
    new_path.parent.mkdir(parents=True, exist_ok=True)
    if old_path.is_file():
        payload = json.loads(old_path.read_text(encoding="utf-8"))
    else:
        payload = {"anime": []}
    temporary = new_path.with_suffix(new_path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )
    temporary.replace(new_path)
    return True


def checkpoint_paths_for_entry(entry, managed_root):
    """Return checkpoint paths for an entry, supporting both legacy and imported rows."""
    stored = entry.get("checkpoint_files")
    if isinstance(stored, list) and stored:
        root = resolve_entry_storage_path(entry, managed_root)
        paths = []
        for value in stored:
            if not isinstance(value, str):
                continue
            path = Path(value)
            if not path.is_absolute():
                path = root / path
            paths.append(path.resolve(strict=False))
        return paths

    root = resolve_entry_storage_path(entry, managed_root)
    versions = root / "Versions"
    if not versions.is_dir():
        return []
    return sorted(
        path for path in versions.glob("*/Files/*")
        if path.is_file() and path.suffix.casefold() in CHECKPOINT_EXTENSIONS
    )


def find_civitai_asset_duplicates(model_files, library, managed_root):
    """Match Civitai SHA-256 values against imported and managed checkpoint files."""
    existing_by_size = {}
    for franchise in library.get("anime", []):
        for entry in franchise.get("characters", []):
            entry_id = entry.get("id") or entry.get("folder")
            for path in _entry_checkpoint_paths(entry, managed_root):
                try:
                    resolved = path.resolve(strict=True)
                    if resolved.is_file():
                        existing_by_size.setdefault(resolved.stat().st_size, []).append(
                            (resolved, entry_id, franchise.get("name"))
                        )
                except OSError:
                    continue

    duplicates = []
    hash_cache = {}
    for model_file in model_files or []:
        if not isinstance(model_file, dict):
            continue
        hashes = model_file.get("hashes")
        if not isinstance(hashes, dict):
            continue
        expected_hash = next(
            (
                str(value).strip().casefold()
                for key, value in hashes.items()
                if str(key).replace("-", "").casefold() == "sha256" and value
            ),
            None
        )
        if not expected_hash:
            continue
        try:
            expected_size = int(round(float(model_file.get("sizeKB")) * 1024))
        except (TypeError, ValueError):
            continue

        # Civitai reports sizeKB as a rounded value on some model records.
        possible_sizes = range(max(0, expected_size - 16), expected_size + 17)
        for size in possible_sizes:
            for existing_path, entry_id, franchise_name in existing_by_size.get(size, []):
                key = canonical_path(existing_path)
                if key not in hash_cache:
                    try:
                        hash_cache[key] = sha256_file(existing_path).casefold()
                    except OSError:
                        hash_cache[key] = None
                if hash_cache[key] == expected_hash:
                    record = {
                        "filename": model_file.get("name"),
                        "entry_id": entry_id,
                        "franchise": franchise_name,
                        "path": str(existing_path)
                    }
                    if record not in duplicates:
                        duplicates.append(record)
    return duplicates
