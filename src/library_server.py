import json
import os
import sys
import shutil
import uuid
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, unquote

PROJECT_ROOT = Path(
    os.environ.get(
        "ANIME_LORA_HOME",
        Path(__file__).resolve().parent.parent
    )
).resolve()
SRC = PROJECT_ROOT / "src"
sys.path.insert(0, str(SRC))

from app_paths import resolve_data_root
from api import CivitaiAPI
from console_output import safe_print
from organizer import create_model_archive, safe_name, save_download_report
from downloader import download_version_assets
from page_extractor import extract_model_page
from offline_site import generate_offline_site
import generate_library as library_generator
from generate_library import generate
from franchise_catalog import (
    load_catalog, find_franchise, add_franchise, update_franchise
)
from download_jobs import DownloadJobManager
from download_control import DownloadCancelled
from library_storage import (
    configured_download_directory, canonical_library_file,
    migrate_library_index, resolve_entry_storage_path, canonical_path,
    scan_import_folder, find_import_duplicates, checkpoint_paths_for_entry,
    find_civitai_asset_duplicates, reconcile_missing_managed_entries,
    checkpoint_folder_for_entry, read_model_metadata,
    is_valid_civitai_archive
)
from external_model_page import generate_external_model_page
import library_maintenance as maintenance
from bulk_import import render_bulk_import_page
from download_center import render_download_center_page


DATA_ROOT = resolve_data_root(PROJECT_ROOT)
SETTINGS_PATH = DATA_ROOT / "config" / "settings.json"
DOWNLOADS = DATA_ROOT / "downloads"
LIBRARY_PATH = canonical_library_file(DATA_ROOT)
PAGE_CACHE_PATH = DATA_ROOT / "config" / "library_pages"
CATALOG_PATH = DATA_ROOT / "config" / "franchise_catalog.json"
CATALOG_SEED_PATH = PROJECT_ROOT / "data" / "franchise_catalog_seed.json"
DOWNLOAD_JOBS = DownloadJobManager(max_workers=1)
FOLDER_PICKER = None


def set_folder_picker(callback):
    """Register the desktop-native folder picker for the local HTTP UI."""
    global FOLDER_PICKER
    FOLDER_PICKER = callback


def choose_destination_folder():
    """Open the native folder picker through the desktop window."""
    if not callable(FOLDER_PICKER):
        raise RuntimeError("The native folder picker is not connected to the desktop window.")
    selected = FOLDER_PICKER()
    if not selected:
        return {"success": True, "cancelled": True, "destination": None}
    return {"success": True, "cancelled": False, "destination": str(selected)}


def ensure_library_entry_ids(library):
    """Assign unique, persistent IDs to legacy entries that predate stable IDs."""
    seen = set()
    changed = False
    for franchise in library.get("anime", []):
        if not isinstance(franchise, dict):
            continue
        for entry in franchise.get("characters", []):
            if not isinstance(entry, dict):
                continue
            entry_id = str(entry.get("id") or "").strip()
            if not entry_id or entry_id in seen:
                entry_id = str(uuid.uuid4())
                entry["id"] = entry_id
                changed = True
            seen.add(entry_id)
    return changed


def initialize_data():
    """Create app data and migrate the legacy library index without losing entries."""
    global DOWNLOADS, LIBRARY_PATH
    config_directory = DATA_ROOT / "config"
    config_directory.mkdir(parents=True, exist_ok=True)
    (DATA_ROOT / "logs").mkdir(parents=True, exist_ok=True)

    if not SETTINGS_PATH.exists():
        current_settings = {
            "api_key": "",
            "download_directory": "downloads",
            "comfyui_lora_directory": "",
            "browser": {"headless": False},
            "download": {
                "images": True,
                "model_files": True,
                "descriptions": True
            },
            "content_preferences": {"mature_content_enabled": False}
        }
    else:
        current_settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        current_settings.setdefault("content_preferences", {}).setdefault(
            "mature_content_enabled", False
        )
        current_settings.setdefault("download_directory", "downloads")
        current_settings.setdefault("comfyui_lora_directory", "")

    DOWNLOADS = configured_download_directory(DATA_ROOT, current_settings)
    managed_roots = current_settings.setdefault("managed_download_directories", [])
    if not isinstance(managed_roots, list):
        managed_roots = []
        current_settings["managed_download_directories"] = managed_roots
    if str(DOWNLOADS) not in managed_roots:
        managed_roots.append(str(DOWNLOADS))
    LIBRARY_PATH = canonical_library_file(DATA_ROOT)
    migrate_library_index(DATA_ROOT / "downloads" / "library.json", LIBRARY_PATH)
    SETTINGS_PATH.write_text(
        json.dumps(current_settings, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )
    library_generator.ROOT = DOWNLOADS
    library_generator.CONFIG = LIBRARY_PATH

    # Keep the legacy library structure while adding a unified local catalog.
    current_library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    # Give legacy entries stable IDs so detail pages and actions can find them.
    repaired_entry_ids = ensure_library_entry_ids(current_library)
    if repaired_entry_ids:
        LIBRARY_PATH.write_text(
            json.dumps(current_library, ensure_ascii=False, indent=2),
            encoding="utf-8"
        )
    reconciliation_roots = [DOWNLOADS]
    for configured_root in current_settings.get("managed_download_directories", []):
        try:
            candidate_root = Path(configured_root).expanduser().resolve(strict=False)
            if candidate_root not in reconciliation_roots:
                reconciliation_roots.append(candidate_root)
        except (TypeError, OSError):
            continue
    repaired_entries = reconcile_missing_managed_entries(
        current_library, reconciliation_roots
    )
    if repaired_entries:
        LIBRARY_PATH.write_text(
            json.dumps(current_library, ensure_ascii=False, indent=2),
            encoding="utf-8"
        )
        safe_print(f"Reconnected {repaired_entries} managed LoRA folder(s).")
    legacy_names = [
        item.get("name") for item in current_library.get("anime", [])
        if isinstance(item, dict) and isinstance(item.get("name"), str)
    ]
    load_catalog(CATALOG_PATH, CATALOG_SEED_PATH, legacy_names)
    recover_library_index()
    refresh_offline_pages()


def refresh_offline_pages():
    """Refresh registered pages and stale local index pages deterministically."""

    refreshed = 0
    library = (
        json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
        if LIBRARY_PATH.is_file() else {"anime": []}
    )

    registered_entries = []
    for entry in _library_entries(library):
        try:
            folder = resolve_entry_storage_path(entry, DOWNLOADS).resolve(strict=False)
        except (OSError, ValueError):
            continue
        registered_entries.append((folder, entry))

    def is_archive(folder):
        return folder.is_dir() and is_valid_civitai_archive(folder)

    processed_folders = set()
    for folder, entry in registered_entries:
        processed_folders.add(str(folder.resolve(strict=False)).casefold())
        entry_id = str(entry["id"]) if entry.get("id") else None
        try:
            if entry.get("storage_type") == "external":
                if entry_id and folder.is_dir():
                    page_path = PAGE_CACHE_PATH / entry_id / "index.html"
                    page_html = ""
                    if page_path.is_file():
                        try:
                            page_html = page_path.read_text(encoding="utf-8")
                        except (OSError, UnicodeError):
                            page_html = ""
                    if ("Open Safetensors Folder" not in page_html or "openCheckpointFolder" not in page_html
                        or "copy-checkpoint-button" not in page_html
                        or "copyCheckpointToFolder" not in page_html
                        or 'class="details-table"' not in page_html
                        or 'class="trigger-entries"' not in page_html
                        or 'fetch("/select-destination-folder"' not in page_html
                        or 'fetch("/app-settings")' not in page_html
                        or "settings.comfyui_lora_directory" not in page_html
                        or 'data-layout-position="after-gallery" data-trigger-style="purple-v1" data-image-layout="aligned-v1" data-comfyui-remove="tracked-v1"' not in page_html):
                        generate_external_model_page(entry, page_path)
                        refreshed += 1
                continue

            if not is_archive(folder):
                continue

            if (entry.get("page_cache") or entry.get("storage_path")) and entry_id:
                page_path = PAGE_CACHE_PATH / entry_id / "index.html"
                if page_path.is_file():
                    try:
                        cached_html = page_path.read_text(encoding="utf-8")
                    except (OSError, UnicodeError):
                        cached_html = ""
                    expected_id = json.dumps(entry_id)
                    if (
                        f"const MODEL_ENTRY_ID = {expected_id};" in cached_html
                        and ('href="/downloads/index.html"' in cached_html or 'href="../index.html"' in cached_html)
                        and "open-checkpoint-button" in cached_html
                        and "copy-checkpoint-button" in cached_html
                        and 'class="details-table"' in cached_html
                        and 'class="trigger-entries"' in cached_html
                        and 'fetch("/select-destination-folder"' in cached_html
                        and 'fetch("/app-settings")' in cached_html
                        and "settings.comfyui_lora_directory" in cached_html
                        and 'data-layout-position="after-gallery" data-trigger-style="purple-v1" data-image-layout="aligned-v1" data-comfyui-remove="tracked-v1"' in cached_html
                    ):
                        continue
                generate_offline_site(
                    folder,
                    entry_id=entry_id,
                    output_path=page_path,
                    asset_url_prefix=f"/library-files/{entry_id}/"
                )
                refreshed += 1
                continue

            page_path = folder / "index.html"
            page_html = ""
            if page_path.is_file():
                try:
                    page_html = page_path.read_text(encoding="utf-8")
                except (OSError, UnicodeError):
                    page_html = ""

                # Existing non-application pages belong to the archive owner.
                # Registered model folders may contain pages generated by older
                # application versions whose JavaScript markers differ. The
                # visible app navigation is also a reliable ownership marker:
                # refresh those pages instead of mistaking them for user pages.
                app_generated = (
                    (
                        "const MODEL_FOLDER =" in page_html
                        and "const MODEL_ENTRY_ID =" in page_html
                    )
                    or (
                        "Back to Library" in page_html
                        and "Open LoRA Folder" in page_html
                    )
                )
                if not app_generated:
                    continue

                expected_id = json.dumps(entry_id)
                if (
                    f"const MODEL_ENTRY_ID = {expected_id};" in page_html
                    and ('href="/downloads/index.html"' in page_html or 'href="../index.html"' in page_html)
                    and "open-checkpoint-button" in page_html
                    and "copy-checkpoint-button" in page_html
                    and 'class="details-table"' in page_html
                    and 'class="trigger-entries"' in page_html
                    and 'fetch("/select-destination-folder"' in page_html
                    and 'data-layout-position="after-gallery" data-trigger-style="purple-v1" data-image-layout="aligned-v1" data-comfyui-remove="tracked-v1"' in page_html
                ):
                    continue

            generate_offline_site(folder, entry_id=entry_id)
            refreshed += 1
        except Exception as error:
            safe_print(f"WARNING: Could not refresh model page for {folder.name}: {error}")
    # Refresh legacy index pages only inside the managed downloads directory.
    # Externally registered folders are handled above and are never rewritten.
    try:
        candidates = sorted(DOWNLOADS.iterdir(), key=lambda item: item.name.casefold())
    except OSError:
        candidates = []
    for folder in candidates:
        if not folder.is_dir():
            continue
        folder_key = str(folder.resolve(strict=False)).casefold()
        if folder_key in processed_folders:
            continue
        if not (folder / "Metadata.json").is_file() or not (folder / "ArchiveIndex.json").is_file():
            continue
        page_path = folder / "index.html"
        if not page_path.is_file():
            continue
        try:
            page_html = page_path.read_text(encoding="utf-8")
        except (OSError, UnicodeError):
            continue
        if ("open-folder-button" in page_html and "open-checkpoint-button" in page_html
                and "copy-checkpoint-button" in page_html
                and 'fetch("/select-destination-folder"' in page_html
                and 'data-layout-position="after-gallery" data-trigger-style="purple-v1" data-image-layout="aligned-v1" data-comfyui-remove="tracked-v1"' in page_html):
            continue
        try:
            generate_offline_site(folder)
            refreshed += 1
        except Exception as error:
            safe_print(f"WARNING: Could not refresh legacy model page for {folder.name}: {error}")

    return refreshed

def mature_content_enabled(settings):
    preferences = settings.get("content_preferences") or {}
    return preferences.get("mature_content_enabled") is True


def update_content_preference(enabled, age_confirmed=False):
    if enabled is True and age_confirmed is not True:
        raise ValueError("You must confirm that you are 18 or older before enabling mature content.")
    settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    preferences = settings.setdefault("content_preferences", {})
    preferences["mature_content_enabled"] = enabled is True
    SETTINGS_PATH.write_text(
        json.dumps(settings, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )
    return {"success": True, "mature_content_enabled": preferences["mature_content_enabled"]}


def save_civitai_api_key(api_key):
    """Save a user's Civitai key locally without returning or logging the secret."""
    if not isinstance(api_key, str) or not api_key.strip():
        raise ValueError("Enter a Civitai API key before saving.")
    api_key = api_key.strip()
    if len(api_key) > 512:
        raise ValueError("The API key is unexpectedly long.")
    settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    settings["api_key"] = api_key
    SETTINGS_PATH.write_text(json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"success": True, "api_key_configured": True}


def clear_civitai_api_key():
    """Remove the locally stored Civitai key while preserving other settings."""
    settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    settings["api_key"] = ""
    SETTINGS_PATH.write_text(json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"success": True, "api_key_configured": False}


def test_civitai_api_key(api_key=None):
    """Validate a supplied or saved key using Civitai's authenticated /me endpoint."""
    if api_key is None or not str(api_key).strip():
        settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        api_key = settings.get("api_key", "")
    if not isinstance(api_key, str) or not api_key.strip():
        raise ValueError("No API key is configured. Enter a key or save one first.")
    if len(api_key.strip()) > 512:
        raise ValueError("The API key is unexpectedly long.")
    api = CivitaiAPI(api_key.strip())
    try:
        response = api.session.get(f"{api.base_url}/me", timeout=30)
    except Exception:
        raise RuntimeError("Could not connect to Civitai. Check your internet connection and try again.") from None
    if response.status_code == 401:
        raise ValueError("Civitai rejected this API key. Check it and try again.")
    if response.status_code == 403:
        raise ValueError("Civitai denied this key. Check its permissions or create a full-access key.")
    if response.status_code != 200:
        raise RuntimeError(f"Civitai returned HTTP {response.status_code} while validating the key.")
    try:
        account = response.json()
    except Exception:
        raise RuntimeError("Civitai returned an unexpected response while validating the key.") from None
    username = account.get("username") if isinstance(account, dict) else None
    return {"success": True, "valid": True, "username": str(username or "Civitai account")}


def extract_character_name(model_name):
    """Extract the leading character name from a Civitai model title."""
    name = str(model_name or "Unknown Character").strip()
    name = name.lstrip("#").strip()

    separators = [" (", " - ", " | "]
    positions = [name.find(separator) for separator in separators]
    positions = [position for position in positions if position > 0]

    if positions:
        name = name[:min(positions)]

    return name.strip(" #-\\t") or "Unknown Character"




def recover_library_index():
    """Register valid local archives missing from library.json without duplicates."""
    try:
        library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, UnicodeError):
        library = {"anime": []}

    sections = library.setdefault("anime", [])
    if not isinstance(sections, list):
        sections = []
        library["anime"] = sections

    known_folders = set()
    known_model_ids = set()
    for section in sections:
        if not isinstance(section, dict):
            continue
        for character in section.get("characters", []):
            if not isinstance(character, dict):
                continue
            folder_name = str(character.get("folder", "")).replace("\\", "/")
            if folder_name:
                known_folders.add(folder_name.casefold())
                metadata_path = DOWNLOADS / folder_name / "Metadata.json"
                if metadata_path.is_file():
                    try:
                        model_id = json.loads(metadata_path.read_text(encoding="utf-8")).get("id")
                        if model_id is not None:
                            known_model_ids.add(str(model_id))
                    except (OSError, json.JSONDecodeError, UnicodeError, AttributeError):
                        pass

    recovered_section = next(
        (
            section for section in sections
            if isinstance(section, dict)
            and str(section.get("name", "")).casefold() == "recovered loras"
        ),
        None
    )
    recovered_count = 0
    for folder in sorted(DOWNLOADS.iterdir(), key=lambda item: item.name.casefold()):
        if not folder.is_dir() or not (folder / "Metadata.json").is_file():
            continue
        if not (folder / "ArchiveIndex.json").is_file() and not (folder / "Versions").is_dir():
            continue

        relative_folder = folder.relative_to(DOWNLOADS).as_posix()
        if relative_folder.casefold() in known_folders:
            continue

        try:
            metadata = json.loads((folder / "Metadata.json").read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError, UnicodeError):
            continue
        if not isinstance(metadata, dict):
            continue

        model_id = metadata.get("id")
        if model_id is not None and str(model_id) in known_model_ids:
            continue

        if recovered_section is None:
            recovered_section = {"name": "Recovered LoRAs", "characters": []}
            sections.append(recovered_section)

        model_name = str(metadata.get("name") or folder.name)
        recovered_entry_id = str(uuid.uuid4())
        recovered_section.setdefault("characters", []).append({
            "id": recovered_entry_id,
            "name": extract_character_name(model_name),
            "folder": relative_folder
        })
        known_folders.add(relative_folder.casefold())
        if model_id is not None:
            known_model_ids.add(str(model_id))
        recovered_count += 1

        if not (folder / "index.html").is_file():
            try:
                generate_offline_site(folder, entry_id=recovered_entry_id)
            except Exception as error:
                safe_print(f"WARNING: Could not recreate offline page for {folder.name}: {error}")

    if recovered_count:
        LIBRARY_PATH.write_text(
            json.dumps(library, ensure_ascii=False, indent=2),
            encoding="utf-8"
        )
        safe_print(f"Recovered {recovered_count} local LoRA archive(s) into the library.")

    return recovered_count


def add_character(url, anime_name, franchise_type=None, progress_callback=None, character_name=None, download_control=None):
    def report(stage, message, **details):
        if download_control:
            download_control.checkpoint()
        if progress_callback:
            progress_callback({
                "stage": stage,
                "message": message,
                **details
            })

    if not url or not anime_name:
        raise ValueError("Both the Civitai URL and franchise/source are required.")

    existing_library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    catalog_entries = load_catalog(
        CATALOG_PATH, CATALOG_SEED_PATH,
        [item.get("name") for item in existing_library.get("anime", [])]
    )
    franchise_entry = find_franchise(catalog_entries, anime_name)
    if franchise_entry is None:
        franchise_entry = add_franchise(
            CATALOG_PATH, anime_name, franchise_type, CATALOG_SEED_PATH
        )
    anime_name = franchise_entry["name"]

    settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))

    # Missing settings retain the previous behavior: download/save everything.
    download_settings = settings.get("download") or {}
    download_options = {
        "images": bool(download_settings.get("images", True)),
        "model_files": bool(download_settings.get("model_files", True)),
        "descriptions": bool(download_settings.get("descriptions", True))
    }

    api = CivitaiAPI(
        settings.get("api_key"),
        mature_content=mature_content_enabled(settings)
    )

    print("\n" + "=" * 55)
    print("ADDING NEW CHARACTER")
    print("=" * 55)

    report("fetching", "Retrieving model information from Civitai...")
    result = api.get_model_from_url(url)
    model = result["model"]
    report(
        "extracting",
        "Model information received. Extracting additional webpage details...",
        model_name=model.get("name", "Unknown Model")
    )
    versions = result["versions"]
    selected_version_id = result.get("selected_version_id")

    # Page extraction supplements API data; a blocked/dynamic page never
    # prevents the API-backed model archive from being created.
    page_metadata = extract_model_page(
        url, model_data=model, versions=versions
    )
    page_metadata["api_gallery_image_errors"] = (
        result.get("gallery_image_errors") or {}
    )
    safe_print("Civitai webpage extraction:", page_metadata.get("fetch_status"))
    if page_metadata.get("error"):
        safe_print("Webpage extraction note:", page_metadata["error"])

    report(
        "preparing",
        "Preparing the local LoRA archive...",
        model_name=model.get("name", "Unknown Model")
    )
    model_id = model.get("id")
    model_name = model.get("name", "Unknown Model")

    # Prevent adding a model already present in the library.
    for anime in library.get("anime", []):
        for character in anime.get("characters", []):
            try:
                existing_folder = resolve_entry_storage_path(character, DOWNLOADS)
            except (ValueError, OSError):
                existing_folder = DOWNLOADS / character.get("folder", "")
            metadata_path = existing_folder / "Metadata.json"

            if metadata_path.exists():
                metadata = json.loads(
                    metadata_path.read_text(encoding="utf-8")
                )
                if metadata.get("id") == model_id:
                    raise ValueError(
                        f"{model_name} is already in the library "
                        f"under {anime['name']}."
                    )

    if not versions:
        raise ValueError("No model versions were returned by Civitai.")

    if download_options["model_files"]:
        civitai_files = [
            model_file
            for version in versions
            for model_file in version.get("files", [])
            if isinstance(model_file, dict)
        ]
        file_duplicates = find_civitai_asset_duplicates(
            civitai_files, library, DOWNLOADS
        )
        if file_duplicates:
            first = file_duplicates[0]
            raise ValueError(
                "A checkpoint with identical SHA-256 content is already registered "
                f"under {first.get('franchise') or 'another franchise'} "
                f"({first.get('filename') or 'matching file'}). "
                "The new model was not downloaded."
            )

    # All model archives belong to the selected application directory.
    download_directory = DOWNLOADS

    root = create_model_archive(
        model,
        versions,
        download_directory,
        save_descriptions=download_options["descriptions"],
        page_metadata=page_metadata,
        gallery_images_by_version=result.get("gallery_images_by_version")
    )

    all_results = []

    for version_index, version in enumerate(versions, 1):
        folder_name = (
            f"{safe_name(version.get('name', 'Version'))}"
            f" [{version.get('id')}]"
        )

        version_folder = root / "Versions" / folder_name

        report(
            "downloading",
            f"Downloading version {version_index} of {len(versions)}: {version.get('name', 'Version')}",
            version_index=version_index,
            version_total=len(versions),
            version_name=version.get("name", "Version")
        )
        results = download_version_assets(
            api,
            version,
            version_folder,
            download_options=download_options,
            progress_callback=progress_callback,
            download_control=download_control
        )
        results["version_id"] = version.get("id")
        results["version_name"] = version.get("name")
        all_results.append(results)

    report("finalizing", "Downloads finished. Saving reports and generating offline pages...")
    download_report = save_download_report(
        root, all_results, download_options,
        selected_version_id=selected_version_id
    )

    # Cancellation is still safe until the model is registered in the library.
    if download_control:
        download_control.checkpoint()

    # Generate the character's offline page with a stable library entry ID.
    library_entry_id = str(uuid.uuid4())
    character_page = generate_offline_site(root, entry_id=library_entry_id)
    generate_offline_site(
        root,
        entry_id=library_entry_id,
        output_path=PAGE_CACHE_PATH / library_entry_id / "index.html",
        asset_url_prefix=f"/library-files/{library_entry_id}/"
    )

    # Find or create the anime section.
    anime_entry = next(
        (
            item for item in library.get("anime", [])
            if item["name"].strip().casefold() == anime_name.strip().casefold()
        ),
        None
    )

    if anime_entry is None:
        anime_entry = {
            "name": anime_name.strip(),
            "characters": []
        }
        library.setdefault("anime", []).append(anime_entry)

    relative_folder = root.relative_to(DOWNLOADS).as_posix()

    model_character_name = extract_character_name(model_name)
    bookmark_character_name = str(character_name or "").strip()
    has_english_bookmark_name = any("A" <= char <= "Z" or "a" <= char <= "z" for char in bookmark_character_name)
    has_english_model_name = any("A" <= char <= "Z" or "a" <= char <= "z" for char in model_character_name)
    character_name = (
        bookmark_character_name if has_english_bookmark_name
        else model_character_name if has_english_model_name
        else bookmark_character_name or model_character_name
    )

    anime_entry["characters"].append({
        "id": library_entry_id,
        "name": character_name,
        "folder": relative_folder,
        "storage_type": "managed",
        "storage_path": str(root.resolve()),
        "page_cache": True,
        "civitai_model_id": model_id,
        "checkpoint_files": [
            path.relative_to(root).as_posix()
            for path in sorted((root / "Versions").glob("*/Files/*"))
            if path.is_file()
        ]
    })

    if download_control:
        download_control.checkpoint()
        download_control.seal()

    LIBRARY_PATH.write_text(
        json.dumps(library, indent=4, ensure_ascii=False),
        encoding="utf-8"
    )

    # Regenerate the main library page.
    report("finalizing", "Refreshing the local library...")
    generate()

    total_files = sum(len(item["files_downloaded"]) for item in all_results)
    total_images = sum(len(item["images_downloaded"]) for item in all_results)
    total_files_present = sum(len(item.get("files_already_present", [])) for item in all_results)
    total_images_present = sum(len(item.get("images_already_present", [])) for item in all_results)
    total_errors = sum(len(item["errors"]) for item in all_results)

    return {
        "success": True,
        "model": model_name,
        "anime": anime_entry["name"],
        "franchise": anime_entry["name"],
        "franchise_type": franchise_entry["type"],
        "versions": len(versions),
        "selected_version_id": selected_version_id,
        "all_model_versions_included": True,
        "files": total_files,
        "images": total_images,
        "files_already_present": total_files_present,
        "images_already_present": total_images_present,
        "errors": total_errors,
        "error_details": [
            error
            for item in all_results
            for error in item.get("errors", [])
        ],
        "files_skipped": sum(item["files_skipped"] for item in all_results),
        "images_skipped": sum(item["images_skipped"] for item in all_results),
        "download_options": download_options,
        "download_report": str(download_report),
        "webpage_extraction": page_metadata.get("fetch_status"),
        "character_page": str(character_page),
        "library_page": str(DOWNLOADS / "index.html")
    }



def _civitai_preview_url(image):
    """Return a browser-ready Civitai CDN URL for a website-search image."""
    if not isinstance(image, dict):
        return None

    value = image.get("url")
    if not isinstance(value, str) or not value.strip():
        return None

    value = value.strip()
    if value.startswith(("https://", "http://")):
        return value

    # Civitai's website-search index can return only the asset UUID instead
    # of the complete CDN URL. The imagecache endpoint accepts this UUID
    # with a requested preview width.
    import re
    if re.fullmatch(
        r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
        value,
        re.IGNORECASE
    ):
        return (
            "https://imagecache.civitai.com/"
            f"xG1nkqKTMzGDvpLrqFT7WA/{value}/width=450"
        )

    return None


def _civitai_preview_urls(images):
    """Collect distinct usable preview URLs so the UI can fall back on image errors."""
    if not isinstance(images, list):
        return []

    urls = []
    for image in images:
        url = _civitai_preview_url(image)
        if url and url not in urls:
            urls.append(url)
    return urls


def get_civitai_model_previews(model_id):
    """Fetch a model's canonical version images as a last-resort preview fallback."""
    try:
        model_id = int(model_id)
    except (TypeError, ValueError):
        raise ValueError("The Civitai model ID is invalid.")
    if model_id <= 0:
        raise ValueError("The Civitai model ID is invalid.")

    settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    api = CivitaiAPI(
        settings.get("api_key"),
        mature_content=mature_content_enabled(settings)
    )
    model = api.get_model(model_id)
    if not isinstance(model, dict) or model.get("id") != model_id:
        raise ValueError("Civitai returned an unexpected model for this preview request.")

    candidates = []
    for version in model.get("modelVersions") or []:
        if isinstance(version, dict):
            candidates.extend(_civitai_preview_urls(version.get("images") or []))

    return {"success": True, "previews": list(dict.fromkeys(candidates))[:30]}


def search_civitai_models(
    query, cursor=None, model_type="LORA", filters=None
):
    """Search Civitai's documented model API, preserving its native text relevance."""
    filters = filters if isinstance(filters, dict) else {}

    settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    mature_enabled = mature_content_enabled(settings)
    api = CivitaiAPI(settings.get("api_key"), mature_content=mature_enabled)

    base_models = filters.get("base_models")
    if isinstance(base_models, str):
        base_models = [
            value.strip() for value in base_models.split(",") if value.strip()
        ]

    # Do not pass a sort parameter: Civitai's API then keeps Meilisearch's
    # native text relevance ranking. Its cursor is opaque and must be forwarded
    # unchanged so every "Load more" page continues the same ranked search.
    payload = api.search_models(
        query=query,
        cursor=cursor,
        # Keep each relevance-ranked batch small: secondary sorting should
        # not pull weak matches from deep in a broad 100-item batch to the top.
        # Load More fetches the next cursor batch when the user wants more.
        limit=20,
        model_type=model_type,
        base_models=base_models,
        include_nsfw=mature_enabled,
        supports_generation=filters.get("supports_generation") is True,
        tag=filters.get("tag"),
        username=filters.get("username"),
        from_platform=filters.get("from_platform") is True,
        early_access=filters.get("early_access") is True
    )

    site_root = "https://civitai.red" if mature_enabled else "https://civitai.com"
    items = []
    for model in payload.get("items", []):
        if not isinstance(model, dict):
            continue

        stats = model.get("stats") or {}
        creator = model.get("creator") or {}
        versions = model.get("modelVersions") or []
        latest = versions[0] if versions and isinstance(versions[0], dict) else {}
        all_images = [
            image
            for version in versions
            if isinstance(version, dict)
            for image in (version.get("images") or [])
            if isinstance(image, dict)
        ]
        preview_candidates = _civitai_preview_urls(all_images)
        model_id = model.get("id")
        username = creator.get("username") or "Unknown"
        tags = model.get("tags") or []
        image_count = stats.get(
            "imageCount",
            stats.get("imagesCount", len(all_images))
        )

        items.append({
            "id": model_id,
            "name": model.get("name") or "Unknown model",
            "type": model.get("type") or "Unknown",
            "creator": username,
            "creatorUrl": (
                f"{site_root}/user/{creator.get('username')}"
                if creator.get("username") else None
            ),
            "baseModel": latest.get("baseModel") or "Base model unavailable",
            "downloads": stats.get("downloadCount") or 0,
            "likes": stats.get("thumbsUpCount") or 0,
            "buzz": stats.get("tippedAmountCount") or 0,
            "comments": stats.get("commentCount") or 0,
            "favorites": (
                stats.get("collectedCount")
                if stats.get("collectedCount") is not None
                else stats.get("favoriteCount") or 0
            ),
            "imagesCount": image_count or 0,
            "rating": stats.get("rating"),
            "ratingCount": stats.get("ratingCount") or 0,
            "createdAt": (
                latest.get("publishedAt")
                or model.get("publishedAt")
                or model.get("createdAt")
                or model.get("lastVersionAt")
            ),
            "url": f"{site_root}/models/{model_id}",
            "preview": preview_candidates[0] if preview_candidates else None,
            "previews": preview_candidates,
            "tags": [tag for tag in tags if isinstance(tag, str) and tag],
            "updatedAt": model.get("lastVersionAt")
        })

    metadata = payload.get("metadata") or {}
    return {
        "success": True,
        "items": items,
        "nextCursor": metadata.get("nextCursor"),
        "totalItems": payload.get("totalItems"),
        "matureContentEnabled": mature_enabled,
        "searchSource": "civitai_api_v1_models_query"
    }




def _library_entries(library=None):
    library = library or json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    return [
        entry
        for franchise in library.get("anime", [])
        for entry in franchise.get("characters", [])
    ]


def _find_library_entry(entry_id, library=None):
    return next(
        (entry for entry in _library_entries(library)
         if str(entry.get("id") or entry.get("folder")) == str(entry_id)),
        None
    )


def scan_external_models(folder):
    """Scan a user-selected folder and return only fields needed for review."""
    scanned = scan_import_folder(folder)
    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    duplicates = find_import_duplicates(
        scanned["candidates"], library, DOWNLOADS
    )
    candidates = []
    for candidate in scanned["candidates"]:
        matches = duplicates.get(candidate["candidate_key"], [])
        candidates.append({
            "candidate_key": candidate["candidate_key"],
            "name": candidate["name"],
            "group_kind": candidate["group_kind"],
            "file_count": candidate["file_count"],
            "total_bytes": candidate["total_bytes"],
            "duplicates": matches,
            "is_duplicate": bool(matches)
        })
    return {
        "root": scanned["root"],
        "candidate_count": scanned["candidate_count"],
        "checkpoint_count": scanned["checkpoint_count"],
        "total_bytes": scanned["total_bytes"],
        "candidates": candidates,
        "invalid_folders": scanned.get("invalid_folders", []),
        "invalid_count": scanned.get("invalid_count", 0),
        "warnings": scanned.get("warnings", []),
        "warning_count": scanned.get("warning_count", 0)
    }


def import_external_models(folder, candidate_keys, anime_name, franchise_type=None):
    """Register selected external models without copying or modifying their files."""
    if not isinstance(candidate_keys, list) or not candidate_keys:
        raise ValueError("Select at least one model folder or checkpoint.")
    if not anime_name:
        raise ValueError("Choose a franchise before importing.")

    scanned = scan_import_folder(folder)
    selected_keys = {str(value) for value in candidate_keys}
    candidates = [
        item for item in scanned["candidates"]
        if item["candidate_key"] in selected_keys
    ]
    if len(candidates) != len(selected_keys):
        raise ValueError("The selected import list changed. Scan the folder again.")

    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    duplicates = find_import_duplicates(candidates, library, DOWNLOADS)
    skipped = [
        {
            "name": candidate["name"],
            "reason": "Duplicate detected",
            "matches": duplicates[candidate["candidate_key"]]
        }
        for candidate in candidates
        if candidate["candidate_key"] in duplicates
    ]
    if len(skipped) == len(candidates):
        # Keep the library's generated index synchronized without creating
        # an empty franchise or rewriting the library data.
        generate()
        return {
            "success": True,
            "imported": [],
            "skipped": skipped,
            "imported_count": 0,
            "skipped_count": len(skipped),
            "files_were_moved": False
        }

    catalog = load_catalog(
        CATALOG_PATH, CATALOG_SEED_PATH,
        [item.get("name") for item in library.get("anime", [])]
    )
    franchise = find_franchise(catalog, anime_name)
    if franchise is None:
        franchise = add_franchise(
            CATALOG_PATH, anime_name, franchise_type, CATALOG_SEED_PATH
        )
    anime_entry = next(
        (item for item in library.get("anime", [])
         if item["name"].casefold() == franchise["name"].casefold()),
        None
    )
    if anime_entry is None:
        anime_entry = {"name": franchise["name"], "characters": []}
        library.setdefault("anime", []).append(anime_entry)

    imported = []
    settings = (
        json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        if SETTINGS_PATH.is_file() else {}
    )
    configured_roots = settings.get("managed_download_directories", [])
    if not isinstance(configured_roots, list):
        configured_roots = []
    managed_roots = [DOWNLOADS.resolve(strict=False)]
    for configured_root in configured_roots:
        try:
            resolved_root = Path(configured_root).expanduser().resolve(strict=False)
            if resolved_root not in managed_roots:
                managed_roots.append(resolved_root)
        except (TypeError, OSError):
            continue

    for candidate in candidates:
        key = candidate["candidate_key"]
        if key in duplicates:
            continue

        entry_id = str(uuid.uuid4())
        storage_root = Path(candidate["storage_path"]).resolve(strict=True)
        metadata = read_model_metadata(storage_root)

        containing_roots = []
        for managed_root in managed_roots:
            try:
                storage_root.relative_to(managed_root)
                containing_roots.append(managed_root)
            except ValueError:
                continue
        managed_root = (
            max(containing_roots, key=lambda item: len(item.parts))
            if containing_roots else None
        )
        is_managed_archive = (
            managed_root is not None
            and is_valid_civitai_archive(storage_root)
        )

        if is_managed_archive:
            relative_storage = storage_root.relative_to(managed_root)
            entry = {
                "id": entry_id,
                "name": candidate["name"],
                "folder": relative_storage.as_posix(),
                "storage_type": "managed",
                "storage_path": str(storage_root),
                "checkpoint_files": candidate["checkpoint_files"],
                "civitai_model_id": (
                    metadata.get("id")
                    or metadata.get("modelId")
                    or metadata.get("model_id")
                ),
                "page_cache": True
            }
            page_path = PAGE_CACHE_PATH / entry_id / "index.html"
            generate_offline_site(
                storage_root,
                entry_id=entry_id,
                output_path=page_path,
                asset_url_prefix=f"/library-files/{entry_id}/"
            )
        else:
            entry = {
                "id": entry_id,
                "name": candidate["name"],
                "folder": "external:" + entry_id,
                "storage_type": "external",
                "storage_path": str(storage_root),
                "checkpoint_files": candidate["checkpoint_files"],
                "civitai_model_id": (
                    metadata.get("id")
                    or metadata.get("modelId")
                    or metadata.get("model_id")
                ),
                "metadata": {
                    "name": metadata.get("name", candidate["name"]),
                    "description": (
                        metadata.get("description")
                        or metadata.get("modelDescription")
                        or ""
                    ),
                    "creator": metadata.get("creator") or metadata.get("author") or {},
                    "baseModels": metadata.get("baseModels") or metadata.get("base_models") or []
                }
            }
            page_path = PAGE_CACHE_PATH / entry_id / "index.html"
            generate_external_model_page(entry, page_path)
        anime_entry.setdefault("characters", []).append(entry)
        imported.append(entry["name"])

    LIBRARY_PATH.write_text(
        json.dumps(library, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )
    generate()
    return {
        "success": True,
        "imported": imported,
        "skipped": skipped,
        "imported_count": len(imported),
        "skipped_count": len(skipped),
        "files_were_moved": False
    }



def run_library_maintenance(action, entry_id=None, progress_callback=None, download_control=None, entry_ids=None):
    """Background worker for the main-page library health and repair controls."""
    action = str(action or "").strip().lower()
    if action not in {"check", "update"}:
        raise ValueError("Choose either a health check or an update.")
    if action == "check":
        if progress_callback:
            progress_callback({
                "stage": "checking",
                "message": "Checking every registered LoRA in the library..."
            })
        result = maintenance.scan_library(
            LIBRARY_PATH, DOWNLOADS, SETTINGS_PATH,
            entry_id=entry_id, entry_ids=entry_ids, check_remote=True
        )
        if download_control:
            download_control.checkpoint()
        return result

    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    selected = []
    requested_ids = {
        str(value) for value in (entry_ids or [])
        if value not in (None, "")
    }
    if entry_id not in (None, ""):
        requested_ids.add(str(entry_id))
    for franchise in library.get("anime", []):
        for entry in franchise.get("characters", []):
            key = str(entry.get("id") or entry.get("folder") or entry.get("name") or "")
            if not requested_ids or key in requested_ids:
                selected.append((entry, franchise))
    if requested_ids and len(selected) != len(requested_ids):
        raise ValueError("The selected LoRA is no longer registered in the library.")

    results = []
    for index, (entry, franchise) in enumerate(selected, 1):
        if download_control:
            download_control.checkpoint()
        if progress_callback:
            progress_callback({
                "stage": "updating",
                "message": f"Updating {entry.get('name') or entry.get('folder')} ({index}/{len(selected)})...",
                "progress_percent": round((index - 1) * 100 / max(1, len(selected)), 1)
            })
        try:
            if entry.get("storage_type") == "external":
                results.append({
                    "entry_id": str(entry.get("id") or entry.get("folder") or ""),
                    "name": entry.get("name") or entry.get("folder"),
                    "success": True,
                    "skipped": True,
                    "message": "External folders are checked locally but are not modified by Civitai updates."
                })
                continue
            result = maintenance.update_entry(
                entry, franchise, DOWNLOADS, settings,
                progress_callback=progress_callback,
                download_control=download_control
            )
            result["success"] = not bool(result.get("errors"))
            results.append(result)
            root = resolve_entry_storage_path(entry, DOWNLOADS)
            entry_id_value = str(entry.get("id") or "")
            if entry_id_value:
                generate_offline_site(
                    root, entry_id=entry_id_value,
                    output_path=PAGE_CACHE_PATH / entry_id_value / "index.html",
                    asset_url_prefix=f"/library-files/{entry_id_value}/"
                )
            else:
                generate_offline_site(root)
        except DownloadCancelled:
            # Cancellation must escape the per-entry error handler so the job
            # manager can mark the entire library operation as cancelled.
            raise
        except Exception as error:
            results.append({
                "entry_id": str(entry.get("id") or entry.get("folder") or ""),
                "name": entry.get("name") or entry.get("folder"),
                "success": False, "error": str(error)
            })

    LIBRARY_PATH.write_text(
        json.dumps(library, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    generate()
    failed = sum(not item.get("success") for item in results)
    skipped = sum(bool(item.get("skipped")) for item in results)
    updated = sum(bool(item.get("success")) and not item.get("skipped") for item in results)
    return {
        "success": failed == 0,
        "updated_entries": updated,
        "skipped_entries": skipped,
        "failed_entries": failed,
        "results": results
    }


def library_health_check(entry_id=None):
    """Report missing folders, pages, metadata, and checkpoint references."""
    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    issues = []
    checked = 0

    def add_issue(entry, franchise, issue, path=None, details=None):
        item = {
            "entry_id": entry.get("id") or entry.get("folder"),
            "name": entry.get("name"),
            "franchise": franchise.get("name"),
            "issue": issue
        }
        if path is not None:
            item["path"] = str(path)
        if details:
            item["details"] = str(details)
        issues.append(item)

    requested_entry_id = str(entry_id) if entry_id not in (None, "") else None
    for franchise in library.get("anime", []):
        for entry in franchise.get("characters", []):
            current_entry_id = str(entry.get("id") or entry.get("folder") or entry.get("name") or "")
            if requested_entry_id and current_entry_id != requested_entry_id:
                continue
            checked += 1
            try:
                root = resolve_entry_storage_path(entry, DOWNLOADS)
                if not root.is_dir():
                    add_issue(
                        entry, franchise,
                        "missing_folder" if not root.exists() else "invalid_location",
                        root
                    )
                    continue

                external = entry.get("storage_type") == "external"
                if not external:
                    for filename, issue_name in (
                        ("Metadata.json", "missing_metadata"),
                        ("ArchiveIndex.json", "missing_archive_index")
                    ):
                        required_path = root / filename
                        if not required_path.is_file():
                            add_issue(entry, franchise, issue_name, required_path)
                            continue
                        try:
                            payload = json.loads(required_path.read_text(encoding="utf-8"))
                            if not isinstance(payload, dict):
                                raise ValueError("Expected a JSON object.")
                        except (OSError, UnicodeError, json.JSONDecodeError, ValueError) as error:
                            add_issue(
                                entry, franchise,
                                "invalid_metadata" if filename == "Metadata.json" else "invalid_archive_index",
                                required_path, error
                            )

                entry_id = entry.get("id")
                uses_page_cache = (
                    external or (
                        entry_id and (
                            entry.get("page_cache") or entry.get("storage_path")
                        )
                    )
                )
                page_path = (
                    PAGE_CACHE_PATH / str(entry_id) / "index.html"
                    if uses_page_cache and entry_id
                    else root / "index.html"
                )
                if not page_path.is_file():
                    add_issue(entry, franchise, "missing_offline_page", page_path)

                checkpoints = checkpoint_paths_for_entry(entry, DOWNLOADS)
                if not checkpoints:
                    add_issue(entry, franchise, "missing_checkpoint_reference", root)

                resolved_root = root.resolve(strict=False)
                for checkpoint in checkpoints:
                    resolved_checkpoint = checkpoint.resolve(strict=False)
                    try:
                        resolved_checkpoint.relative_to(resolved_root)
                    except ValueError:
                        add_issue(
                            entry, franchise, "invalid_checkpoint_reference",
                            resolved_checkpoint, "Checkpoint reference escapes the model folder."
                        )
                        continue
                    if not resolved_checkpoint.is_file():
                        add_issue(entry, franchise, "missing_checkpoint", resolved_checkpoint)

                # Include manifest-level checks so the Settings report also catches
                # corrupt Safetensors headers, missing version files, and partial downloads.
                deep_report = maintenance.scan_entry(
                    entry, franchise, DOWNLOADS, api=None, check_remote=False
                )
                existing_issue_keys = {
                    (item.get("issue"), item.get("path")) for item in issues
                }
                for problem in deep_report.get("issues", []):
                    issue_name = problem.get("issue")
                    if issue_name not in {
                        "missing_model_file", "invalid_model_file",
                        "incomplete_download", "file_scan_error"
                    }:
                        continue
                    issue_path = problem.get("path")
                    key = (issue_name, issue_path)
                    if key in existing_issue_keys:
                        continue
                    add_issue(
                        entry, franchise, issue_name, issue_path,
                        problem.get("details")
                    )
                    existing_issue_keys.add(key)

            except (OSError, ValueError) as error:
                add_issue(entry, franchise, "invalid_location", details=error)

    return {
        "success": True,
        "checked_entries": checked,
        "issue_count": len(issues),
        "issues": issues
    }


def update_comfyui_lora_directory(path):
    """Save or clear the user's default ComfyUI LoRA destination."""
    if not isinstance(path, str):
        raise ValueError("Enter a valid ComfyUI LoRA folder.")
    cleaned = path.strip().strip('"').strip("'").strip()
    if cleaned:
        candidate = Path(cleaned).expanduser()
        try:
            candidate = candidate.resolve(strict=True)
        except OSError:
            raise ValueError("The selected ComfyUI folder does not exist. Choose an existing folder.") from None
        if not candidate.is_dir():
            raise ValueError("The ComfyUI destination must be a folder.")
        cleaned = str(candidate)

    settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    settings["comfyui_lora_directory"] = cleaned
    SETTINGS_PATH.write_text(
        json.dumps(settings, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )
    return {"success": True, "comfyui_lora_directory": cleaned}


def update_storage_directory(path):
    """Change the managed download root while pinning existing entries to their old paths."""
    global DOWNLOADS
    if not isinstance(path, str) or not path.strip():
        raise ValueError("Enter a valid download directory.")
    settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    settings["download_directory"] = str(path).strip().strip('"').strip("'").strip()
    new_root = configured_download_directory(DATA_ROOT, settings)
    managed_roots = settings.setdefault("managed_download_directories", [])
    if not isinstance(managed_roots, list):
        managed_roots = []
        settings["managed_download_directories"] = managed_roots
    for known_root in (str(DOWNLOADS.resolve()), str(new_root.resolve())):
        if known_root not in managed_roots:
            managed_roots.append(known_root)

    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    for franchise in library.get("anime", []):
        for entry in franchise.get("characters", []):
            if not entry.get("storage_path"):
                legacy = Path(entry.get("folder", ""))
                old_path = legacy if legacy.is_absolute() else DOWNLOADS / legacy
                entry["storage_path"] = str(old_path.resolve(strict=False))
                entry.setdefault("storage_type", "managed")
            if not entry.get("id"):
                entry["id"] = str(uuid.uuid4())

    LIBRARY_PATH.write_text(
        json.dumps(library, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )
    SETTINGS_PATH.write_text(
        json.dumps(settings, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )
    DOWNLOADS = new_root
    library_generator.ROOT = DOWNLOADS
    library_generator.CONFIG = LIBRARY_PATH
    refresh_offline_pages()
    generate()
    return {"success": True, "download_directory": str(DOWNLOADS)}




def create_franchise(name, franchise_type):
    existing = find_franchise(
        load_catalog(CATALOG_PATH, CATALOG_SEED_PATH), name
    )
    if existing is not None:
        raise ValueError("That franchise or alias already exists. Use Edit to modify it.")
    entry = add_franchise(
        CATALOG_PATH, name, franchise_type, CATALOG_SEED_PATH
    )
    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    if not any(
        item.get("name", "").casefold() == entry["name"].casefold()
        for item in library.get("anime", [])
    ):
        library.setdefault("anime", []).append({
            "name": entry["name"],
            "characters": []
        })
        LIBRARY_PATH.write_text(
            json.dumps(library, ensure_ascii=False, indent=2),
            encoding="utf-8"
        )
    generate()
    return {"success": True, "franchise": entry}


def edit_franchise(current_name, new_name, franchise_type, aliases):
    """Edit catalog data and keep the library's franchise section in sync."""
    result = update_franchise(
        CATALOG_PATH, current_name, new_name, franchise_type,
        aliases, CATALOG_SEED_PATH
    )
    previous_name = result["previous_name"]
    if previous_name != result["entry"]["name"]:
        library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
        for franchise in library.get("anime", []):
            if franchise["name"].casefold() == previous_name.casefold():
                franchise["name"] = result["entry"]["name"]
        LIBRARY_PATH.write_text(
            json.dumps(library, ensure_ascii=False, indent=2),
            encoding="utf-8"
        )
    generate()
    return {"success": True, "franchise": result["entry"]}


def move_characters(source_name, target_name, entry_ids, target_type=None):
    """Move selected entries across one or more source franchises."""
    if not isinstance(entry_ids, list) or not entry_ids:
        raise ValueError("Select at least one character.")
    if not target_name:
        raise ValueError("Choose or enter a destination franchise.")

    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    selected_ids = list(dict.fromkeys(str(value) for value in entry_ids))
    selected = []
    for entry_id in selected_ids:
        match = next(
            (
                (franchise, entry)
                for franchise in library.get("anime", [])
                for entry in franchise.get("characters", [])
                if str(entry.get("id") or entry.get("folder")) == entry_id
            ),
            None
        )
        if match is None:
            raise ValueError("One or more selected characters are no longer in the library.")
        selected.append(match)

    catalog = load_catalog(CATALOG_PATH, CATALOG_SEED_PATH)
    destination_catalog = find_franchise(catalog, target_name)
    if destination_catalog is None:
        if not target_type:
            raise ValueError("Choose a type when creating a new destination franchise.")
        destination_catalog = add_franchise(
            CATALOG_PATH, target_name, target_type, CATALOG_SEED_PATH
        )
    target_name = destination_catalog["name"]
    destination = next(
        (item for item in library.get("anime", [])
         if item["name"].casefold() == target_name.casefold()),
        None
    )
    if destination is None:
        destination = {"name": target_name, "characters": []}
        library.setdefault("anime", []).append(destination)

    if all(franchise is destination for franchise, _entry in selected):
        raise ValueError("All selected characters are already in the destination franchise.")

    destination_ids = {
        str(item.get("id") or item.get("folder"))
        for item in destination.get("characters", [])
    }
    moving = [
        (franchise, entry) for franchise, entry in selected
        if franchise is not destination
    ]
    if any(
        str(entry.get("id") or entry.get("folder")) in destination_ids
        for _franchise, entry in moving
    ):
        raise ValueError("A selected character already exists in the destination.")

    source_names = []
    for franchise, entry in moving:
        franchise["characters"].remove(entry)
        destination.setdefault("characters", []).append(entry)
        if franchise["name"] not in source_names:
            source_names.append(franchise["name"])

    LIBRARY_PATH.write_text(
        json.dumps(library, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )
    generate()
    return {
        "success": True,
        "moved": [entry["name"] for _franchise, entry in moving],
        "source_franchises": source_names,
        "target_franchise": destination["name"]
    }

def remove_character(anime_name, folder_name):
    """Remove a character from the library without deleting its archive."""
    if not anime_name or not folder_name:
        raise ValueError("Select an anime and a character.")

    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))

    anime_entry = next(
        (
            item for item in library.get("anime", [])
            if item["name"].strip().casefold() == anime_name.strip().casefold()
        ),
        None
    )

    if anime_entry is None:
        raise ValueError("Anime category not found.")

    characters = anime_entry.get("characters", [])

    character = next(
        (item for item in characters if item.get("folder") == folder_name),
        None
    )

    if character is None:
        raise ValueError("Character not found in this anime category.")

    character_name = character["name"]
    characters.remove(character)

    LIBRARY_PATH.write_text(
        json.dumps(library, indent=4, ensure_ascii=False),
        encoding="utf-8"
    )

    # Remove only the generated app-owned page cache; external source files stay untouched.
    if (
        character.get("id")
        and (
            character.get("storage_type") == "external"
            or character.get("page_cache")
            or character.get("storage_path")
        )
    ):
        shutil.rmtree(PAGE_CACHE_PATH / str(character["id"]), ignore_errors=True)

    generate()

    return {
        "success": True,
        "character": character_name,
        "anime": anime_entry["name"],
        "archive_preserved": True
    }




def move_character(source_anime, target_anime, folder_name):
    """Move a character between anime categories without touching its archive."""
    if not source_anime or not target_anime or not folder_name:
        raise ValueError("Select the character, its current anime, and destination anime.")

    if source_anime.strip().casefold() == target_anime.strip().casefold():
        raise ValueError("The destination must be a different anime.")

    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    categories = library.get("anime", [])

    source = next(
        (item for item in categories
         if item["name"].strip().casefold() == source_anime.strip().casefold()),
        None
    )
    destination = next(
        (item for item in categories
         if item["name"].strip().casefold() == target_anime.strip().casefold()),
        None
    )

    if source is None:
        raise ValueError("The character's current anime category was not found.")
    if destination is None:
        raise ValueError("The destination anime category was not found.")

    character = next(
        (item for item in source.get("characters", [])
         if item.get("folder") == folder_name),
        None
    )

    if character is None:
        raise ValueError("Character not found in the selected anime.")

    if any(
        item.get("folder") == folder_name
        for item in destination.get("characters", [])
    ):
        raise ValueError("This character is already in the destination anime.")

    source["characters"].remove(character)
    destination.setdefault("characters", []).append(character)

    LIBRARY_PATH.write_text(
        json.dumps(library, indent=4, ensure_ascii=False),
        encoding="utf-8"
    )

    generate()

    return {
        "success": True,
        "character": character["name"],
        "source_anime": source["name"],
        "target_anime": destination["name"],
        "archive_preserved": True
    }


def validate_archive_folder(folder_name):
    """Accept only a direct model archive inside a registered managed root."""
    if not isinstance(folder_name, str) or not folder_name.strip():
        raise ValueError("Select an archive.")

    supplied = Path(folder_name).expanduser()
    if supplied.is_absolute():
        target = supplied.resolve(strict=False)
    else:
        if folder_name in (".", "..") or "/" in folder_name or "\\" in folder_name:
            raise ValueError("Invalid archive folder name.")
        target = (DOWNLOADS / folder_name).resolve(strict=False)

    settings = (
        json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        if SETTINGS_PATH.is_file() else {}
    )
    roots = [DOWNLOADS.resolve(strict=False)]
    for value in settings.get("managed_download_directories", []):
        try:
            root = Path(value).expanduser().resolve(strict=False)
            if root not in roots:
                roots.append(root)
        except (TypeError, OSError):
            continue

    if not any(target.parent == root for root in roots):
        raise ValueError("The selected folder is outside registered managed download locations.")
    if not target.is_dir():
        raise ValueError("Archive folder does not exist.")
    if not (target / "Metadata.json").is_file():
        raise ValueError("This folder is not a recognized character archive.")
    if not (target / "ArchiveIndex.json").is_file():
        raise ValueError("Archive index is missing.")
    return target

def open_archive_folder(folder_name="", entry_id=None, target_kind="model", version_id=None):
    """Open a model archive or the directory containing its safetensors."""
    entry = _find_library_entry(entry_id) if entry_id else None

    if target_kind == "checkpoints":
        if entry is None:
            target_root = validate_archive_folder(folder_name)
            entry = {"storage_path": str(target_root)}
        target = checkpoint_folder_for_entry(entry, DOWNLOADS, version_id)
    elif entry is not None:
        target = resolve_entry_storage_path(entry, DOWNLOADS)
        if not target.is_dir():
            target = target.parent
    elif entry_id:
        target = validate_archive_folder(folder_name)
    else:
        matches = []
        entries = _library_entries() if LIBRARY_PATH.is_file() else []
        for candidate_entry in entries:
            try:
                candidate = resolve_entry_storage_path(candidate_entry, DOWNLOADS)
                if candidate.name.casefold() == str(folder_name).casefold():
                    matches.append(candidate)
            except (OSError, ValueError):
                continue
        if len(matches) == 1:
            target = matches[0]
        elif len(matches) > 1:
            raise ValueError("More than one library folder has this name. Reopen it from the library page.")
        else:
            target = validate_archive_folder(folder_name)

    if not target.is_dir():
        raise ValueError("The requested folder is not available.")
    if not hasattr(os, "startfile"):
        raise RuntimeError("Opening model folders is supported on Windows.")
    os.startfile(str(target))
    return {"success": True}


COMFYUI_COPY_MANIFEST = ".anime_lora_library_copies.json"


def _load_comfyui_copy_manifest(destination_path):
    manifest_path = destination_path / COMFYUI_COPY_MANIFEST
    try:
        payload = json.loads(manifest_path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, UnicodeError, json.JSONDecodeError):
        raise ValueError(
            "The ComfyUI copy tracking file is unreadable. No files were removed."
        ) from None
    if not isinstance(payload, dict):
        raise ValueError("The ComfyUI copy tracking file is invalid. No files were removed.")
    return payload


def _save_comfyui_copy_manifest(destination_path, manifest):
    manifest_path = destination_path / COMFYUI_COPY_MANIFEST
    temporary_path = manifest_path.with_name(manifest_path.name + ".tmp")
    temporary_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )
    temporary_path.replace(manifest_path)


def remove_safetensors_from_comfyui(entry_id, destination=""):
    """Remove only checkpoint copies previously recorded by this application."""
    if not isinstance(destination, str) or not destination.strip():
        settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        destination = str(settings.get("comfyui_lora_directory") or "").strip()
    if not destination:
        raise ValueError("Set your ComfyUI LoRA folder in Settings first.")

    destination_path = Path(destination.strip().strip('"').strip("'")).expanduser()
    try:
        destination_path = destination_path.resolve(strict=True)
    except OSError:
        raise ValueError("The configured ComfyUI folder does not exist.") from None
    if not destination_path.is_dir():
        raise ValueError("The configured ComfyUI path is not a folder.")

    entry = _find_library_entry(entry_id)
    if entry is None:
        raise ValueError("The selected LoRA is no longer registered in the library.")

    manifest = _load_comfyui_copy_manifest(destination_path)
    entry_key = str(entry_id)
    record = manifest.get(entry_key)
    if not isinstance(record, dict):
        raise ValueError(
            "No app-tracked ComfyUI copies were found for this LoRA in the configured folder. "
            "Only files copied by this app version can be safely removed."
        )

    tracked_names = record.get("files", [])
    if not isinstance(tracked_names, list):
        raise ValueError("The tracking record for this LoRA is invalid. No files were removed.")

    removed = []
    missing = []
    for filename in dict.fromkeys(tracked_names):
        if not isinstance(filename, str) or not filename or Path(filename).name != filename:
            continue
        if Path(filename).suffix.casefold() != ".safetensors":
            continue
        target = (destination_path / filename).resolve(strict=False)
        if target.parent != destination_path:
            continue
        try:
            if target.is_file():
                target.unlink()
                removed.append(filename)
            else:
                missing.append(filename)
        except OSError as error:
            raise RuntimeError(
                f"Could not remove '{filename}': {error}. Remaining tracking data was preserved."
            ) from None

    manifest.pop(entry_key, None)
    _save_comfyui_copy_manifest(destination_path, manifest)
    return {
        "success": True,
        "removed": removed,
        "missing": missing,
        "destination": str(destination_path),
        "message": (
            f"Removed {len(removed)} ComfyUI checkpoint copy/copies."
            if removed else "No tracked checkpoint files were present to remove."
        )
    }


def copy_safetensors_to_folder(entry_id, destination, version_id=None):
    """Copy the selected LoRA version's SafeTensors files without modifying originals."""
    if not isinstance(destination, str) or not destination.strip():
        settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        destination = str(settings.get("comfyui_lora_directory") or "").strip()
    if not destination:
        raise ValueError(
            "No default ComfyUI LoRA folder is saved. Set one in Settings or choose a folder."
        )

    entry = _find_library_entry(entry_id)
    if entry is None:
        raise ValueError("The selected LoRA is no longer registered in the library.")

    if not isinstance(destination, str) or not destination.strip():
        raise ValueError("Enter the destination folder path.")

    destination_path = Path(destination.strip().strip('"').strip("'")).expanduser()
    try:
        destination_path = destination_path.resolve(strict=True)
    except OSError:
        raise ValueError("The destination folder does not exist. Check the path and try again.") from None
    if not destination_path.is_dir():
        raise ValueError("The destination path is not a folder.")

    try:
        entry_root = resolve_entry_storage_path(entry, DOWNLOADS).resolve(strict=True)
    except (OSError, ValueError):
        raise ValueError("The selected LoRA's source folder is no longer available.") from None

    selected_files = []
    for candidate in checkpoint_paths_for_entry(entry, DOWNLOADS):
        try:
            source = Path(candidate).resolve(strict=True)
            source.relative_to(entry_root)
        except (OSError, ValueError):
            continue
        if not source.is_file() or source.suffix.casefold() != ".safetensors":
            continue
        if version_id not in (None, "") and not any(
            f"[{version_id}]" in part for part in source.parts
        ):
            continue
        selected_files.append(source)

    selected_files = sorted(set(selected_files), key=lambda item: str(item).casefold())
    if not selected_files:
        if version_id not in (None, ""):
            raise ValueError(f"No .safetensors file was found for version {version_id}.")
        raise ValueError("No .safetensors files were found for this LoRA.")

    # Give ComfyUI-friendly names while preserving the original archive files.
    metadata = entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {}
    try:
        loaded = json.loads((entry_root / "Metadata.json").read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            metadata = loaded
    except (OSError, UnicodeError, json.JSONDecodeError):
        pass
    creator = metadata.get("creator") or {}
    creator_name = (
        creator.get("username") if isinstance(creator, dict) else str(creator)
    ) or "Unknown Creator"
    character_name = entry.get("name") or metadata.get("name") or entry_root.name

    # Preflight every destination before copying anything. Never overwrite user files.
    manifest = _load_comfyui_copy_manifest(destination_path)
    entry_key = str(entry_id)
    entry_record = manifest.get(entry_key)
    if not isinstance(entry_record, dict):
        entry_record = {"name": str(entry.get("name") or entry_root.name), "files": []}
    tracked_names = set(
        name for name in entry_record.get("files", [])
        if isinstance(name, str)
    )
    targets = []
    seen_names = set()
    already_present = []
    for index, source in enumerate(selected_files, 1):
        version_folder = (
            source.parent.parent
            if source.parent.name.casefold() == "files"
            and source.parent.parent != entry_root
            else None
        )
        version_metadata = {}
        if version_folder is not None:
            try:
                loaded = json.loads(
                    (version_folder / "VersionMetadata.json").read_text(encoding="utf-8")
                )
                if isinstance(loaded, dict):
                    version_metadata = loaded
            except (OSError, UnicodeError, json.JSONDecodeError):
                version_metadata = {}
        version_name = str(
            version_metadata.get("name")
            or (version_folder.name if version_folder is not None else "Original")
        ).strip()
        base_name = safe_name(
            f"{character_name} - {creator_name} - {version_name or 'Version'}",
            max_length=150
        )
        if len(selected_files) > 1:
            base_name = safe_name(f"{base_name} - {source.stem}", max_length=170)
        target_name = f"{base_name}{source.suffix.lower()}"
        if target_name.casefold() in seen_names:
            target_name = f"{base_name} - {index}{source.suffix.lower()}"
        seen_names.add(target_name.casefold())
        target = destination_path / target_name

        try:
            if target.resolve(strict=True) == source:
                already_present.append(target.name)
                continue
        except OSError:
            pass

        if target.exists():
            if target.name in tracked_names and target.is_file():
                already_present.append(target.name)
                continue
            raise FileExistsError(
                f"'{target.name}' already exists in the destination and is not tracked "
                "as a copy of this LoRA. No files were overwritten."
            )
        targets.append((source, target))

    copied = []
    try:
        for source, target in targets:
            shutil.copy2(source, target)
            copied.append(target.name)
        recorded_names = list(dict.fromkeys(
            list(tracked_names) + copied + already_present
        ))
        manifest[entry_key] = {
            "name": str(entry.get("name") or character_name),
            "files": recorded_names
        }
        _save_comfyui_copy_manifest(destination_path, manifest)
    except Exception:
        for filename in copied:
            try:
                (destination_path / filename).unlink(missing_ok=True)
            except OSError:
                pass
        raise

    return {
        "success": True,
        "destination": str(destination_path),
        "copied": copied,
        "already_present": already_present,
        "message": (
            f"Copied {len(copied)} SafeTensors file(s) to the selected folder."
            if copied else "The selected SafeTensors file(s) are already in that folder."
        )
    }


def restore_character(folder_name, anime_name):
    """Restore an existing archive to an anime category without downloading."""
    if not anime_name or not anime_name.strip():
        raise ValueError("Select an anime category.")

    target = validate_archive_folder(folder_name)
    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))

    anime_entry = next(
        (
            item for item in library.get("anime", [])
            if item["name"].strip().casefold() == anime_name.strip().casefold()
        ),
        None
    )

    if anime_entry is None:
        raise ValueError("Anime category not found.")

    for category in library.get("anime", []):
        if any(
            item.get("folder") == folder_name
            or (
                item.get("storage_path")
                and Path(item["storage_path"]).resolve(strict=False) == target
            )
            for item in category.get("characters", [])
        ):
            raise ValueError("This character is already in the library.")

    metadata = json.loads(
        (target / "Metadata.json").read_text(encoding="utf-8")
    )
    raw_name = str(metadata.get("name") or target.name)
    model_name = raw_name.split("/", 1)[0].strip()
    character_name = extract_character_name(model_name)

    try:
        stored_folder = target.relative_to(DOWNLOADS.resolve()).as_posix()
    except ValueError:
        stored_folder = str(target)
    restored_entry_id = str(uuid.uuid4())
    generate_offline_site(target, entry_id=restored_entry_id)
    anime_entry.setdefault("characters", []).append({
        "id": restored_entry_id,
        "name": character_name,
        "folder": stored_folder,
        "storage_type": "managed",
        "storage_path": str(target),
        "civitai_model_id": (
                    metadata.get("id")
                    or metadata.get("modelId")
                    or metadata.get("model_id")
                ),
        "checkpoint_files": [
            path.relative_to(target).as_posix()
            for path in sorted((target / "Versions").glob("*/Files/*"))
            if path.is_file()
        ]
    })

    LIBRARY_PATH.write_text(
        json.dumps(library, indent=4, ensure_ascii=False),
        encoding="utf-8"
    )
    generate()

    return {
        "success": True,
        "character": character_name,
        "anime": anime_entry["name"]
    }


def delete_character_forever(folder_name):
    """Permanently delete one validated archive and remove library references."""
    target = validate_archive_folder(folder_name)

    metadata = json.loads(
        (target / "Metadata.json").read_text(encoding="utf-8")
    )
    raw_name = str(metadata.get("name") or target.name)
    model_name = raw_name.split("/", 1)[0].strip()
    character_name = extract_character_name(model_name)

    library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))

    # Delete only after validation. Never accept a path supplied by the browser.
    shutil.rmtree(target)

    for category in library.get("anime", []):
        category["characters"] = [
            item for item in category.get("characters", [])
            if item.get("folder") != folder_name
            and (
                not item.get("storage_path")
                or Path(item["storage_path"]).resolve(strict=False) != target
            )
        ]

    LIBRARY_PATH.write_text(
        json.dumps(library, indent=4, ensure_ascii=False),
        encoding="utf-8"
    )
    generate()

    return {
        "success": True,
        "character": character_name,
        "permanently_deleted": True
    }



class LibraryHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PROJECT_ROOT), **kwargs)

    def end_headers(self):
        # Detail pages and the library UI are regenerated by the app. Avoid
        # browsers retaining an older cached page after an application update.
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=()"
        )
        super().end_headers()

    def translate_path(self, path):
        parsed = urlparse(path)
        request_path = unquote(parsed.path)
        if request_path == "/app-assets/app_logo.png":
            return str((PROJECT_ROOT / "assets" / "app_logo.png").resolve(strict=False))
        if request_path.startswith("/downloads/") or request_path == "/downloads":
            relative = request_path[len("/downloads"):].lstrip("/")
            return str((DOWNLOADS / relative).resolve(strict=False))
        for prefix in ("/library-files/", "/_library/"):
            if request_path.startswith(prefix):
                parts = request_path[len(prefix):].split("/")
                if len(parts) < 2:
                    return str(PROJECT_ROOT / "__invalid_library_path__")
                entry = _find_library_entry(parts[0])
                if entry is None:
                    return str(PROJECT_ROOT / "__invalid_library_path__")
                root = resolve_entry_storage_path(entry, DOWNLOADS)
                return str((root.joinpath(*parts[1:])).resolve(strict=False))
        if request_path.startswith("/library-pages/"):
            relative = request_path[len("/library-pages/"):]
            return str((PAGE_CACHE_PATH / relative).resolve(strict=False))
        return super().translate_path(path)

    def _is_allowed_static_path(self):
        """Serve app pages and only registered files from external model folders."""
        request_path = unquote(urlparse(self.path).path)
        origin = self.headers.get("Origin")
        if origin and origin != "http://127.0.0.1:8765":
            return False

        try:
            requested_file = Path(self.translate_path(self.path)).resolve(strict=False)
            if request_path == "/app-assets/app_logo.png":
                expected_logo = (PROJECT_ROOT / "assets" / "app_logo.png").resolve(strict=False)
                return requested_file == expected_logo and requested_file.is_file()

            if request_path == "/downloads" or request_path.startswith("/downloads/"):
                requested_file.relative_to(DOWNLOADS.resolve())
                return True

            if request_path.startswith("/library-pages/"):
                requested_file.relative_to(PAGE_CACHE_PATH.resolve())
                return requested_file.is_file()

            if request_path.startswith("/_library/"):
                parts = request_path.split("/")
                if len(parts) < 4 or not requested_file.is_file():
                    return False
                entry = _find_library_entry(parts[2])
                if entry is None:
                    return False
                requested_file.relative_to(
                    resolve_entry_storage_path(entry, DOWNLOADS).resolve()
                )
                return True

            if request_path.startswith("/library-files/"):
                parts = request_path.split("/")
                if len(parts) < 4 or not requested_file.is_file():
                    return False
                entry = _find_library_entry(parts[2])
                if entry is None:
                    return False
                root = resolve_entry_storage_path(entry, DOWNLOADS).resolve()
                requested_file.relative_to(root)
                checkpoint_files = {
                    canonical_path(path)
                    for path in checkpoint_paths_for_entry(entry, DOWNLOADS)
                }
                if canonical_path(requested_file) in checkpoint_files:
                    return True
                return requested_file.suffix.casefold() in {
                    ".png", ".jpg", ".jpeg", ".webp", ".gif"
                }
        except (OSError, ValueError):
            return False
        return False

    def do_GET(self):
        parsed_url = urlparse(self.path)
        if parsed_url.path == "/downloads":
            body = render_download_center_page().encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        if parsed_url.path == "/bulk-import":
            body = render_bulk_import_page().encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        if parsed_url.path == "/download-status":
            job_id = parse_qs(parsed_url.query).get("job_id", [""])[0]
            job = DOWNLOAD_JOBS.get(job_id)
            if job is None:
                self.send_json(404, {
                    "success": False,
                    "error": "Download job was not found."
                })
            else:
                self.send_json(200, {"success": True, "job": job})
            return
        if parsed_url.path == "/download-jobs":
            self.send_json(200, {
                "success": True,
                "jobs": DOWNLOAD_JOBS.list()
            })
            return
        if parsed_url.path == "/app-settings":
            settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
            self.send_json(200, {
                "success": True,
                "mature_content_enabled": mature_content_enabled(settings),
                "api_key_configured": bool(str(settings.get("api_key") or "").strip()),
                "download_directory": str(DOWNLOADS),
                "comfyui_lora_directory": str(settings.get("comfyui_lora_directory") or "")
            })
            return
        if not self._is_allowed_static_path():
            self.send_error(404, "File not found.")
            return
        super().do_GET()

    def do_HEAD(self):
        if not self._is_allowed_static_path():
            self.send_error(404, "File not found.")
            return
        super().do_HEAD()

    def do_POST(self):
        route = urlparse(self.path).path

        # Reject requests originating from other websites.
        origin = self.headers.get("Origin")
        if origin != "http://127.0.0.1:8765":
            self.send_json(403, {
                "success": False,
                "error": "Forbidden: invalid request origin."
            })
            return

        if route not in (
            "/add-character",
            "/start-download",
            "/download-control",
            "/search-models",
            "/model-previews",
            "/content-preference",
            "/api-key",
            "/remove-character",
            "/restore-character",
            "/delete-character",
            "/move-character",
            "/open-folder",
            "/copy-checkpoint",
            "/remove-comfyui-copy",
            "/select-destination-folder",
            "/scan-import",
            "/import-models",
            "/storage-settings",
            "/comfyui-settings",
            "/library-health",
            "/library-maintenance",
            "/edit-franchise",
            "/create-franchise",
            "/move-characters"
        ):
            self.send_error(404)
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            # Bulk library operations send lists of entry IDs, never model files.
            if length > 1000000:
                raise ValueError("Request is too large.")

            data = json.loads(self.rfile.read(length).decode("utf-8"))

            if route == "/select-destination-folder":
                result = choose_destination_folder()
            elif route == "/open-folder":
                result = open_archive_folder(
                    data.get("folder", ""), data.get("entry_id"),
                    data.get("target", "model"), data.get("version_id")
                )
            elif route == "/copy-checkpoint":
                result = copy_safetensors_to_folder(
                    data.get("entry_id"),
                    data.get("destination", ""),
                    data.get("version_id")
                )
            elif route == "/remove-comfyui-copy":
                result = remove_safetensors_from_comfyui(
                    data.get("entry_id"), data.get("destination", "")
                )
            elif route == "/scan-import":
                result = scan_external_models(data.get("folder", ""))
            elif route == "/import-models":
                result = import_external_models(
                    data.get("folder", ""),
                    data.get("candidate_keys", []),
                    data.get("anime", "").strip(),
                    data.get("franchise_type")
                )
            elif route == "/storage-settings":
                result = update_storage_directory(data.get("download_directory", ""))
            elif route == "/comfyui-settings":
                result = update_comfyui_lora_directory(data.get("comfyui_lora_directory", ""))
            elif route == "/library-health":
                result = library_health_check(data.get("entry_id"))
            elif route == "/library-maintenance":
                action = data.get("action", "check")
                job_id = DOWNLOAD_JOBS.submit(
                    run_library_maintenance, action, data.get("entry_id"),
                    entry_ids=data.get("entry_ids")
                )
                result = {"success": True, "job_id": job_id, "message": "Library maintenance job queued."}
            elif route == "/edit-franchise":
                result = edit_franchise(
                    data.get("current_name", ""),
                    data.get("name", ""),
                    data.get("type", ""),
                    data.get("aliases", [])
                )
            elif route == "/create-franchise":
                result = create_franchise(
                    data.get("name", ""),
                    data.get("type", "")
                )
            elif route == "/move-characters":
                result = move_characters(
                    data.get("source_franchise", ""),
                    data.get("target_franchise", ""),
                    data.get("entry_ids", []),
                    data.get("target_type")
                )
            elif route in ("/start-download", "/add-character"):
                job_id = DOWNLOAD_JOBS.submit(
                    add_character,
                    data.get("url", "").strip(),
                    data.get("anime", "").strip(),
                    data.get("franchise_type"),
                    character_name=data.get("character_name")
                )
                result = {
                    "success": True,
                    "job_id": job_id,
                    "message": "Download job queued."
                }
            elif route == "/download-control":
                job = DOWNLOAD_JOBS.control(
                    data.get("job_id"),
                    data.get("action")
                )
                result = {"success": True, "job": job}
            elif route == "/content-preference":
                result = update_content_preference(
                    data.get("enabled") is True,
                    data.get("age_confirmed") is True
                )
            elif route == "/api-key":
                action = data.get("action", "test")
                if action == "save":
                    result = save_civitai_api_key(data.get("api_key", ""))
                elif action == "clear":
                    result = clear_civitai_api_key()
                elif action == "test":
                    result = test_civitai_api_key(data.get("api_key"))
                else:
                    raise ValueError("Unsupported API key action.")
            elif route == "/search-models":
                result = search_civitai_models(
                    data.get("query", "").strip(),
                    data.get("cursor"),
                    data.get("model_type", "LORA"),
                    data.get("filters")
                )
            elif route == "/model-previews":
                result = get_civitai_model_previews(data.get("model_id"))
            elif route == "/remove-character":
                result = remove_character(
                    data.get("anime", "").strip(),
                    data.get("folder", "").strip()
                )
            elif route == "/restore-character":
                result = restore_character(
                    data.get("folder", ""),
                    data.get("anime", "")
                )
            elif route == "/delete-character":
                result = delete_character_forever(
                    data.get("folder", "")
                )
            else:
                result = move_character(
                    data.get("source_anime", "").strip(),
                    data.get("target_anime", "").strip(),
                    data.get("folder", "").strip()
                )

            self.send_json(200, result)

        except Exception as error:
            safe_print(f"\nERROR: {error}")
            self.send_json(400, {
                "success": False,
                "error": str(error)
            })

    def send_json(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")

        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    initialize_data()
    address = ("127.0.0.1", 8765)

    server = ThreadingHTTPServer(address, LibraryHandler)

    print("\n======================================")
    print("       ANIME LIBRARY MANAGER")
    print("======================================")
    print("Open this address in your browser:")
    print("http://127.0.0.1:8765/downloads/index.html")
    print("\nKeep this PowerShell window open while using it.")
    print("Press Ctrl+C to stop the server.")
    print("======================================\n")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping library manager...")
    finally:
        server.server_close()
