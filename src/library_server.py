import json
import os
import sys
import shutil
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

PROJECT_ROOT = Path(
    os.environ.get(
        "ANIME_LORA_HOME",
        Path(__file__).resolve().parent.parent
    )
).resolve()
SRC = PROJECT_ROOT / "src"
sys.path.insert(0, str(SRC))

from api import CivitaiAPI
from organizer import create_model_archive, safe_name, save_download_report
from downloader import download_version_assets
from page_extractor import extract_model_page
from offline_site import generate_offline_site
from generate_library import generate
from franchise_catalog import load_catalog, find_franchise, add_franchise
from download_jobs import DownloadJobManager


DOWNLOADS = PROJECT_ROOT / "downloads"
SETTINGS_PATH = PROJECT_ROOT / "config" / "settings.json"
LIBRARY_PATH = DOWNLOADS / "library.json"
CATALOG_PATH = PROJECT_ROOT / "config" / "franchise_catalog.json"
CATALOG_SEED_PATH = PROJECT_ROOT / "data" / "franchise_catalog_seed.json"
DOWNLOAD_JOBS = DownloadJobManager(max_workers=1)


def initialize_data():
    """Create missing application data without overwriting user files."""
    (PROJECT_ROOT / "config").mkdir(parents=True, exist_ok=True)
    DOWNLOADS.mkdir(parents=True, exist_ok=True)
    (PROJECT_ROOT / "logs").mkdir(parents=True, exist_ok=True)

    if not LIBRARY_PATH.exists():
        LIBRARY_PATH.write_text(
            json.dumps({"anime": []}, ensure_ascii=False, indent=2),
            encoding="utf-8"
        )

    # Recover archives that survived an update even if the old catalogue did not.
    recover_library_index()

    if not SETTINGS_PATH.exists():
        default_settings = {
            "api_key": "",
            "download_directory": "downloads",
            "browser": {"headless": False},
            "download": {
                "images": True,
                "model_files": True,
                "descriptions": True
            },
            "content_preferences": {"mature_content_enabled": False}
        }
        SETTINGS_PATH.write_text(
            json.dumps(default_settings, ensure_ascii=False, indent=2),
            encoding="utf-8"
        )
    else:
        current_settings = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        preferences = current_settings.setdefault("content_preferences", {})
        preferences.setdefault("mature_content_enabled", False)
        SETTINGS_PATH.write_text(
            json.dumps(current_settings, ensure_ascii=False, indent=2),
            encoding="utf-8"
        )

    # Keep the legacy library structure while adding a unified local catalog.
    current_library = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    legacy_names = [
        item.get("name") for item in current_library.get("anime", [])
        if isinstance(item, dict) and isinstance(item.get("name"), str)
    ]
    load_catalog(CATALOG_PATH, CATALOG_SEED_PATH, legacy_names)
    refresh_offline_pages()


def refresh_offline_pages():
    """Regenerate legacy model pages when they lack current application controls."""
    refreshed = 0

    if not DOWNLOADS.is_dir():
        return refreshed

    for folder in DOWNLOADS.iterdir():
        if not folder.is_dir():
            continue
        if not (folder / "Metadata.json").is_file():
            continue
        if not (folder / "ArchiveIndex.json").is_file():
            continue

        page = folder / "index.html"
        try:
            page_html = page.read_text(encoding="utf-8") if page.is_file() else ""
        except (OSError, UnicodeError):
            page_html = ""

        if 'class="open-folder-button"' in page_html:
            continue

        try:
            generate_offline_site(folder)
            refreshed += 1
        except Exception as error:
            print(f"WARNING: Could not refresh model page for {folder.name}: {error}")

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
        recovered_section.setdefault("characters", []).append({
            "name": extract_character_name(model_name),
            "folder": relative_folder
        })
        known_folders.add(relative_folder.casefold())
        if model_id is not None:
            known_model_ids.add(str(model_id))
        recovered_count += 1

        if not (folder / "index.html").is_file():
            try:
                generate_offline_site(folder)
            except Exception as error:
                print(f"WARNING: Could not recreate offline page for {folder.name}: {error}")

    if recovered_count:
        LIBRARY_PATH.write_text(
            json.dumps(library, ensure_ascii=False, indent=2),
            encoding="utf-8"
        )
        print(f"Recovered {recovered_count} local LoRA archive(s) into the library.")

    return recovered_count


def add_character(url, anime_name, franchise_type=None, progress_callback=None):
    def report(stage, message, **details):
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
    print("Civitai webpage extraction:", page_metadata.get("fetch_status"))
    if page_metadata.get("error"):
        print("Webpage extraction note:", page_metadata["error"])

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
            existing_folder = DOWNLOADS / character["folder"]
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
            progress_callback=progress_callback
        )
        results["version_id"] = version.get("id")
        results["version_name"] = version.get("name")
        all_results.append(results)

    report("finalizing", "Downloads finished. Saving reports and generating offline pages...")
    download_report = save_download_report(
        root, all_results, download_options,
        selected_version_id=selected_version_id
    )

    # Generate the character's offline page, including its back button.
    character_page = generate_offline_site(root)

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

    character_name = extract_character_name(model_name)

    anime_entry["characters"].append({
        "name": character_name,
        "folder": relative_folder
    })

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
    """Accept only a direct, valid character archive inside downloads."""
    if not isinstance(folder_name, str) or not folder_name.strip():
        raise ValueError("Select an archive.")

    if folder_name in (".", "..") or "/" in folder_name or "\\" in folder_name:
        raise ValueError("Invalid archive folder name.")

    downloads_root = DOWNLOADS.resolve()
    target = (downloads_root / folder_name).resolve()

    if target.parent != downloads_root or target == downloads_root:
        raise ValueError("The selected folder is outside the archive directory.")

    if not target.is_dir():
        raise ValueError("Archive folder does not exist.")

    if not (target / "Metadata.json").is_file():
        raise ValueError("This folder is not a recognized character archive.")

    if not (target / "ArchiveIndex.json").is_file():
        raise ValueError("Archive index is missing.")

    return target


def open_archive_folder(folder_name):
    """Open one validated model archive in Windows File Explorer."""
    target = validate_archive_folder(folder_name)

    if not hasattr(os, "startfile"):
        raise RuntimeError("Opening model folders is supported on Windows.")

    os.startfile(str(target))
    return {"success": True}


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
            for item in category.get("characters", [])
        ):
            raise ValueError("This character is already in the library.")

    metadata = json.loads(
        (target / "Metadata.json").read_text(encoding="utf-8")
    )
    raw_name = str(metadata.get("name") or target.name)
    model_name = raw_name.split("/", 1)[0].strip()
    character_name = extract_character_name(model_name)

    anime_entry.setdefault("characters", []).append({
        "name": character_name,
        "folder": folder_name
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
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=()"
        )
        super().end_headers()

    def _is_allowed_static_path(self):
        """Allow static requests only inside the downloads directory."""
        request_path = urlparse(self.path).path

        if not (
            request_path == "/downloads"
            or request_path.startswith("/downloads/")
        ):
            return False

        try:
            requested_file = Path(
                super().translate_path(self.path)
            ).resolve()
            requested_file.relative_to(DOWNLOADS.resolve())
            return True
        except (OSError, ValueError):
            return False

    def do_GET(self):
        parsed_url = urlparse(self.path)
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
                "mature_content_enabled": mature_content_enabled(settings)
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
            "/search-models",
            "/model-previews",
            "/content-preference",
            "/remove-character",
            "/restore-character",
            "/delete-character",
            "/move-character",
            "/open-folder"
        ):
            self.send_error(404)
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 10000:
                raise ValueError("Request is too large.")

            data = json.loads(self.rfile.read(length).decode("utf-8"))

            if route == "/open-folder":
                result = open_archive_folder(data.get("folder", ""))
            elif route == "/start-download":
                job_id = DOWNLOAD_JOBS.submit(
                    add_character,
                    data.get("url", "").strip(),
                    data.get("anime", "").strip(),
                    data.get("franchise_type")
                )
                result = {
                    "success": True,
                    "job_id": job_id,
                    "message": "Download job queued."
                }
            elif route == "/add-character":
                result = add_character(
                    data.get("url", "").strip(),
                    data.get("anime", "").strip(),
                    data.get("franchise_type")
                )
            elif route == "/content-preference":
                result = update_content_preference(
                    data.get("enabled") is True,
                    data.get("age_confirmed") is True
                )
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
            print(f"\nERROR: {error}")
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
