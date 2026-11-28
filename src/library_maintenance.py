"""Non-destructive library health checks and in-place Civitai archive repair."""
import hashlib
import json
from pathlib import Path

from api import CivitaiAPI
from library_storage import resolve_entry_storage_path
from organizer import safe_name, save_description
from downloader import download_version_assets


def _read_json(path, fallback=None):
    try:
        value = json.loads(Path(path).read_text(encoding="utf-8"))
        return value if isinstance(value, (dict, list)) else fallback
    except (OSError, UnicodeError, json.JSONDecodeError):
        return fallback


def _write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(path)


def _sha256(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _safetensors_error(path, expected_size=None, expected_hash=None):
    """Return a validation error, or None when the local file passes checks."""
    path = Path(path)
    try:
        size = path.stat().st_size
        if size <= 8:
            return "File is empty or too small to contain a Safetensors header."
        if expected_size is not None and size != expected_size:
            return f"Size mismatch: expected {expected_size:,} bytes, found {size:,}."
        if expected_hash:
            actual = _sha256(path)
            if actual.casefold() != str(expected_hash).casefold():
                return "SHA-256 hash does not match Civitai's file metadata."
        with path.open("rb") as stream:
            header_length = int.from_bytes(stream.read(8), "little", signed=False)
            if header_length <= 1 or header_length > min(size - 8, 100 * 1024 * 1024):
                return "Safetensors header length is invalid."
            header = json.loads(stream.read(header_length).decode("utf-8"))
            if not isinstance(header, dict):
                return "Safetensors header is not a JSON object."
        return None
    except (OSError, UnicodeError, ValueError, json.JSONDecodeError) as error:
        return f"Could not validate Safetensors file: {error}"


def _entry_model_id(entry, root):
    metadata = _read_json(Path(root) / "Metadata.json", {})
    if isinstance(metadata, dict):
        model_id = metadata.get("id")
        if model_id:
            return model_id
    return entry.get("civitai_model_id") or entry.get("model_id")


def scan_entry(entry, franchise, downloads, api=None, check_remote=True):
    root = resolve_entry_storage_path(entry, downloads)
    issues = []
    result = {
        "entry_id": str(entry.get("id") or entry.get("folder") or ""),
        "name": entry.get("name") or root.name,
        "franchise": franchise.get("name"),
        "path": str(root),
        "issues": issues,
        "status": "healthy"
    }

    def issue(kind, path=None, details=None):
        item = {"issue": kind}
        if path is not None:
            item["path"] = str(path)
        if details:
            item["details"] = str(details)
        issues.append(item)

    if not root.is_dir():
        issue("missing_folder", root)
        result["status"] = "needs_attention"
        return result

    external = entry.get("storage_type") == "external"
    metadata = _read_json(root / "Metadata.json", {})
    archive = _read_json(root / "ArchiveIndex.json", {})
    if not external:
        if not isinstance(metadata, dict):
            issue("missing_or_invalid_metadata", root / "Metadata.json")
        if not isinstance(archive, dict):
            issue("missing_or_invalid_archive_index", root / "ArchiveIndex.json")

    version_records = archive.get("versions", []) if isinstance(archive, dict) else []
    version_by_id = {
        str(item.get("id")): item for item in version_records
        if isinstance(item, dict) and item.get("id") is not None
    }
    expected_paths = set()
    for version_id, record in version_by_id.items():
        relative = record.get("folder")
        if relative:
            version_root = root / Path(relative)
        else:
            version_root = root / "Versions" / f"{safe_name(record.get('name') or 'Version')} [{version_id}]"
        version_metadata = _read_json(version_root / "VersionMetadata.json", {})
        files = version_metadata.get("files", []) if isinstance(version_metadata, dict) else []
        files_manifest = _read_json(version_root / "FilesMetadata.json", [])
        if not isinstance(files, list) or not files:
            files = files_manifest if isinstance(files_manifest, list) else []
        for file_meta in files:
            if not isinstance(file_meta, dict):
                continue
            name = file_meta.get("name")
            if not name:
                continue
            target = version_root / "Files" / Path(str(name)).name
            expected_paths.add(str(target.resolve(strict=False)).casefold())
            expected_size = None
            try:
                if file_meta.get("sizeKB") is not None:
                    expected_size = int(round(float(file_meta["sizeKB"]) * 1024))
                elif file_meta.get("size") is not None:
                    expected_size = int(file_meta["size"])
            except (TypeError, ValueError, OverflowError):
                expected_size = None
            hashes = file_meta.get("hashes") or {}
            expected_hash = None
            if isinstance(hashes, dict):
                expected_hash = next((v for k, v in hashes.items()
                                      if str(k).replace("-", "").casefold() == "sha256" and v), None)
            if not target.is_file():
                issue("missing_model_file", target, f"Version {version_id}")
            elif target.suffix.casefold() == ".safetensors":
                error = _safetensors_error(target, expected_size, expected_hash)
                if error:
                    issue("invalid_model_file", target, error)

    # Imported/external entries may not have Civitai manifests. Still validate
    # every local Safetensors file and report unfinished partial downloads.
    try:
        local_files = list(root.rglob("*.safetensors"))
        local_files += list(root.rglob("*.SAFETENSORS"))
        for path in local_files:
            if path.is_file() and str(path.resolve(strict=False)).casefold() not in expected_paths:
                error = _safetensors_error(path)
                if error:
                    issue("invalid_model_file", path, error)
        for path in root.rglob("*.part"):
            if path.is_file():
                issue("incomplete_download", path, "A partial download is present; it was not removed.")
    except OSError as error:
        issue("file_scan_error", root, error)

    model_id = _entry_model_id(entry, root)
    if check_remote and model_id and api is not None:
        try:
            remote = api.get_model(model_id)
            remote_versions = api.get_all_versions(remote)
            remote_ids = {
                str(item.get("id")) for item in remote_versions
                if isinstance(item, dict) and item.get("id") is not None
            }
            local_ids = set(version_by_id)
            missing_versions = sorted(remote_ids - local_ids)
            if missing_versions:
                issue("outdated_versions", root / "ArchiveIndex.json",
                      "Civitai has newer/unarchived version IDs: " + ", ".join(missing_versions))
            for remote_version in remote_versions:
                version_id = str(remote_version.get("id"))
                local_record = version_by_id.get(version_id)
                if not local_record:
                    continue
                relative = local_record.get("folder")
                version_root = root / Path(relative) if relative else (
                    root / "Versions" / f"{safe_name(local_record.get('name') or 'Version')} [{version_id}]"
                )
                for remote_file in remote_version.get("files") or []:
                    if not isinstance(remote_file, dict) or not remote_file.get("name"):
                        continue
                    target = version_root / "Files" / Path(str(remote_file["name"])).name
                    if not target.is_file():
                        issue("missing_model_file", target, f"Version {version_id}; file is listed by Civitai.")
                        continue
                    expected_size = None
                    try:
                        if remote_file.get("sizeKB") is not None:
                            expected_size = int(round(float(remote_file["sizeKB"]) * 1024))
                        elif remote_file.get("size") is not None:
                            expected_size = int(remote_file["size"])
                    except (TypeError, ValueError, OverflowError):
                        expected_size = None
                    hashes = remote_file.get("hashes") or {}
                    expected_hash = next((value for key, value in hashes.items()
                                          if str(key).replace("-", "").casefold() == "sha256" and value), None) if isinstance(hashes, dict) else None
                    if expected_size is not None and target.stat().st_size != expected_size:
                        issue("outdated_model_file", target,
                              f"Version {version_id}; Civitai now reports {expected_size:,} bytes.")
                    elif expected_hash and _sha256(target).casefold() != str(expected_hash).casefold():
                        issue("outdated_model_file", target,
                              f"Version {version_id}; SHA-256 differs from the current Civitai file.")
                    elif target.suffix.casefold() == ".safetensors":
                        error = _safetensors_error(target)
                        if error:
                            issue("invalid_model_file", target, error)
            local_updated = (metadata or {}).get("updatedAt") if isinstance(metadata, dict) else None
            if remote.get("updatedAt") and local_updated and remote["updatedAt"] != local_updated:
                issue("metadata_outdated", root / "Metadata.json",
                      f"Local updatedAt {local_updated}; Civitai updatedAt {remote['updatedAt']}.")
        except Exception as error:
            issue("source_check_failed", root, error)

    result["status"] = "needs_attention" if issues else "healthy"
    return result


def scan_library(library_path, downloads, settings_path, entry_id=None, check_remote=True, entry_ids=None):
    library = _read_json(library_path, {"anime": []})
    settings = _read_json(settings_path, {}) or {}
    api = None
    if check_remote:
        api = CivitaiAPI(settings.get("api_key") or None, mature_content=(
            (settings.get("content_preferences") or {}).get("mature_content_enabled") is True
        ))
    results = []
    requested_ids = {str(value) for value in (entry_ids or []) if value not in (None, "")}
    if entry_id not in (None, ""):
        requested_ids.add(str(entry_id))
    for franchise in library.get("anime", []):
        for entry in franchise.get("characters", []):
            key = str(entry.get("id") or entry.get("folder") or entry.get("name") or "")
            if requested_ids and key not in requested_ids:
                continue
            try:
                results.append(scan_entry(entry, franchise, downloads, api, check_remote))
            except Exception as error:
                results.append({
                    "entry_id": key, "name": entry.get("name") or entry.get("folder"),
                    "franchise": franchise.get("name"), "path": "",
                    "status": "needs_attention",
                    "issues": [{"issue": "scan_failed", "details": str(error)}]
                })
    issues = [
        {"entry_id": item["entry_id"], "name": item["name"],
         "franchise": item["franchise"], **problem}
        for item in results for problem in item["issues"]
    ]
    return {
        "success": True,
        "checked_entries": len(results),
        "healthy_entries": sum(item["status"] == "healthy" for item in results),
        "issue_count": len(issues),
        "issues": issues,
        "entries": results
    }


def update_entry(entry, franchise, downloads, settings, progress_callback=None, download_control=None):
    """Refresh one Civitai archive in place; never removes archived versions."""
    root = resolve_entry_storage_path(entry, downloads)
    model_id = _entry_model_id(entry, root)
    if not model_id:
        raise ValueError("This entry has no Civitai model ID; local health checks are still available.")
    if entry.get("storage_type") == "external":
        raise ValueError("Externally registered folders are not modified by Civitai repair.")
    api = CivitaiAPI(settings.get("api_key"), mature_content=(
        (settings.get("content_preferences") or {}).get("mature_content_enabled") is True
    ))
    model = api.get_model(model_id)
    if not isinstance(model, dict) or str(model.get("id")) != str(model_id):
        raise ValueError("Civitai returned a different model ID; the archive was not changed.")
    versions = api.get_all_versions(model)
    if not versions:
        raise RuntimeError("Civitai returned no model versions; the archive was not changed.")

    old_archive = _read_json(root / "ArchiveIndex.json", {}) or {}
    old_records = old_archive.get("versions", []) if isinstance(old_archive, dict) else []
    records = {str(item.get("id")): dict(item) for item in old_records
               if isinstance(item, dict) and item.get("id") is not None}
    completed = []
    errors = []
    for index, version in enumerate(versions, 1):
        if download_control:
            download_control.checkpoint()
        version_id = version.get("id")
        if version_id is None:
            errors.append("Civitai returned a version without an ID.")
            continue
        existing_record = records.get(str(version_id), {})
        existing_folder = existing_record.get("folder") if isinstance(existing_record, dict) else None
        version_folder_name = f"{safe_name(version.get('name') or 'Version')} [{version_id}]"
        version_folder = root / "Versions" / version_folder_name
        if isinstance(existing_folder, str) and existing_folder.strip():
            candidate = (root / Path(existing_folder)).resolve(strict=False)
            try:
                candidate.relative_to(root.resolve(strict=False))
                version_folder = candidate
            except ValueError:
                pass
        version_folder.mkdir(parents=True, exist_ok=True)
        version_folder_name = version_folder.name
        files_folder = version_folder / "Files"
        files_folder.mkdir(parents=True, exist_ok=True)
        _write_json(version_folder / "VersionMetadata.json", version)
        _write_json(version_folder / "VersionInfo.json", {
            "id": version_id, "name": version.get("name"),
            "baseModel": version.get("baseModel"),
            "createdAt": version.get("createdAt"),
            "updatedAt": version.get("updatedAt"),
            "trainedWords": version.get("trainedWords") or []
        })
        _write_json(version_folder / "FilesMetadata.json", version.get("files") or [])
        description = version.get("description") or ""
        description_dir = version_folder / "Description"
        description_dir.mkdir(parents=True, exist_ok=True)
        save_description(description_dir, str(description))
        words = version.get("trainedWords") or []
        (version_folder / "TriggerWords.txt").write_text(
            "\n".join(str(item.get("word") or item.get("name") or "") if isinstance(item, dict) else str(item)
                      for item in words if item), encoding="utf-8"
        )
        download_result = download_version_assets(
            api, version, version_folder,
            download_options={"model_files": True, "images": False},
            progress_callback=progress_callback,
            download_control=download_control
        )
        if download_result.get("errors"):
            errors.extend(download_result["errors"])
        records[str(version_id)] = {
            **records.get(str(version_id), {}),
            "id": version_id, "name": version.get("name"),
            "baseModel": version.get("baseModel"),
            "folder": (Path("Versions") / version_folder_name).as_posix(),
            "image_count": len(version.get("images") or []),
            "file_count": len(version.get("files") or [])
        }
        completed.append(str(version_id))

    # Only publish refreshed model metadata after Civitai returned a valid model
    # and every version was fetched. Existing version records remain in place.
    _write_json(root / "Metadata.json", model)
    _write_json(root / "ModelInfo.json", {
        "id": model.get("id"), "name": model.get("name"),
        "type": model.get("type"), "creator": model.get("creator"),
        "baseModels": model.get("baseModels") or [],
        "publishedAt": model.get("publishedAt"), "updatedAt": model.get("updatedAt"),
        "stats": model.get("stats") or {}
    })
    description_dir = root / "Description"
    description_dir.mkdir(parents=True, exist_ok=True)
    save_description(description_dir, str(model.get("description") or ""))
    merged_records = sorted(records.values(), key=lambda item: (
        str(item.get("createdAt") or ""), str(item.get("id") or "")
    ))
    _write_json(root / "ArchiveIndex.json", {
        **(old_archive if isinstance(old_archive, dict) else {}),
        "model_id": model.get("id"), "name": model.get("name"),
        "creator": model.get("creator"), "type": model.get("type"),
        "all_model_versions_included": True,
        "version_count": len(merged_records), "versions": merged_records
    })
    checkpoint_files = sorted(
        path.relative_to(root).as_posix()
        for path in (root / "Versions").rglob("Files/*.safetensors")
        if path.is_file()
    ) if (root / "Versions").is_dir() else []
    entry["checkpoint_files"] = checkpoint_files
    entry["civitai_model_id"] = model.get("id")
    return {
        "entry_id": str(entry.get("id") or entry.get("folder")),
        "name": entry.get("name") or model.get("name"),
        "versions_refreshed": len(completed),
        "versions_preserved": len(records) - len(completed),
        "files_downloaded": 0,
        "errors": errors
    }
