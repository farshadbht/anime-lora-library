import hashlib
import json
import re
import shutil
import sys
import time
from pathlib import Path
from urllib.parse import urlparse, unquote, parse_qsl, urlencode, urlunparse

import requests
from requests.exceptions import (
    ChunkedEncodingError,
    ConnectionError as RequestsConnectionError,
    RequestException,
    Timeout as RequestsTimeout,
)
from tqdm import tqdm

try:
    from .download_control import DownloadCancelled, DownloadNetworkError
except ImportError:
    from download_control import DownloadCancelled, DownloadNetworkError


CHUNK_SIZE = 256 * 1024


def _is_retryable_request_error(error, status_code=None):
    return (
        status_code in {408, 425, 429, 500, 502, 503, 504}
        or isinstance(error, (
            RequestsConnectionError,
            RequestsTimeout,
            ChunkedEncodingError
        ))
    )


def _safe_print(*values, sep=" ", end="\n", file=None, flush=False):
    """Print diagnostics without letting a legacy console encoding abort downloads."""
    stream = file if file is not None else sys.stdout
    message = sep.join(str(value) for value in values) + end
    encoding = getattr(stream, "encoding", None)
    if encoding:
        try:
            message.encode(encoding)
        except (LookupError, UnicodeEncodeError):
            message = message.encode(encoding, errors="backslashreplace").decode(encoding)
    stream.write(message)
    if flush:
        stream.flush()


def safe_filename(name, max_length=180):
    """Make a filename safe for Windows, including reserved device names."""
    name = re.sub(r'[<>:"/\\|?*]', "_", str(name))
    name = name.strip().rstrip(". ")
    if not name:
        name = "unnamed_file"

    stem = Path(name).stem
    if stem.upper() in {
        "CON", "PRN", "AUX", "NUL",
        *(f"COM{index}" for index in range(1, 10)),
        *(f"LPT{index}" for index in range(1, 10))
    }:
        name = f"_{name}"

    if len(name) > max_length:
        suffix = Path(name).suffix
        stem = name[:-len(suffix)] if suffix else name
        name = stem[:max(1, max_length - len(suffix))] + suffix
    return name


def get_image_filename(url, index):
    """Create a stable image filename using its original extension."""
    parsed = urlparse(url)
    original_name = Path(unquote(parsed.path)).name
    extension = Path(original_name).suffix.lower()
    if not extension or len(extension) > 8:
        extension = ".jpg"
    return f"image_{index:03d}{extension}"


def _sha256_file(path, download_control=None):
    digest = hashlib.sha256()
    with Path(path).open("rb") as file:
        for chunk in iter(lambda: file.read(CHUNK_SIZE), b""):
            if download_control:
                download_control.checkpoint()
            digest.update(chunk)
    return digest.hexdigest()


def _expected_hash(hashes):
    """Return a usable SHA-256 hash from Civitai's file hash dictionary."""
    if not isinstance(hashes, dict):
        return None
    for key, value in hashes.items():
        if str(key).replace("-", "").casefold() == "sha256" and value:
            return str(value).strip().casefold()
    return None


def _existing_file_matches(path, expected_size=None, expected_sha256=None, download_control=None):
    path = Path(path)
    if not path.is_file():
        return False
    if expected_size is not None and path.stat().st_size != expected_size:
        return False
    if expected_sha256:
        return _sha256_file(path, download_control).casefold() == expected_sha256.casefold()
    return True


def download_file(
    session,
    url,
    destination,
    description="Downloading",
    expected_size=None,
    expected_sha256=None,
    return_status=False,
    progress_callback=None,
    download_control=None
):
    """Download atomically, supporting validated resume, pause and cancel."""
    if not url:
        raise ValueError("Download URL is missing.")

    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    partial = destination.with_name(destination.name + ".part")

    def checkpoint():
        if download_control:
            download_control.checkpoint()

    checkpoint()
    if destination.exists():
        if _existing_file_matches(destination, expected_size, expected_sha256, download_control):
            _safe_print(f"Already present; available validation checks passed: {destination.name}")
            if progress_callback:
                existing_size = destination.stat().st_size
                progress_callback({
                    "stage": "downloading",
                    "message": f"{destination.name} is already present.",
                    "asset_name": destination.name,
                    "downloaded_bytes": existing_size,
                    "total_bytes": expected_size or existing_size,
                    "speed_bytes_per_second": 0,
                    "asset_completed": True,
                    "asset_already_present": True
                })
            return (destination, False) if return_status else destination
        _safe_print(f"Existing file failed validation; downloading again: {destination.name}")
        # Keep the previous file until a fully downloaded replacement is ready.

    retry_attempt = 0
    while True:
        checkpoint()
        existing_size = partial.stat().st_size if partial.exists() else 0
        if expected_size is not None and existing_size > expected_size:
            partial.unlink()
            existing_size = 0

        if existing_size and expected_size is not None and existing_size == expected_size:
            if _existing_file_matches(partial, expected_size, expected_sha256, download_control):
                checkpoint()
                __import__('os').replace(partial, destination)
                _safe_print(f"Recovered completed partial download: {destination.name}")
                return (destination, True) if return_status else destination
            partial.unlink()
            existing_size = 0

        if download_control:
            download_control.checkpoint()
        if expected_size is not None:
            remaining_bytes = max(0, expected_size - existing_size)
            try:
                free_bytes = shutil.disk_usage(destination.parent).free
            except OSError as error:
                raise OSError(f"Could not check free disk space for {destination.parent}: {error}") from error
            safety_margin = min(16 * 1024 * 1024, max(1024 * 1024, int(remaining_bytes * 0.01)))
            if free_bytes < remaining_bytes + safety_margin:
                raise OSError(
                    f"Not enough free disk space for {destination.name}. "
                    f"Need about {remaining_bytes / (1024 ** 3):.2f} GB plus a safety margin; "
                    f"only {free_bytes / (1024 ** 3):.2f} GB is available."
                )

        headers = {"Range": f"bytes={existing_size}-"} if existing_size else {}
        paused_mid_response = False
        range_total = None
        try:
            with session.get(url, headers=headers, stream=True, timeout=(30, 30)) as response:
                if response.status_code == 416 and existing_size:
                    content_range = response.headers.get("Content-Range", "")
                    match = re.match(r"bytes\s+\*/(\d+)$", content_range.strip(), re.I)
                    reported_total = int(match.group(1)) if match else None
                    if (
                        reported_total is not None
                        and reported_total == existing_size
                        and (expected_size is None or reported_total == expected_size)
                        and _existing_file_matches(partial, expected_size, expected_sha256, download_control)
                    ):
                        checkpoint()
                        __import__('os').replace(partial, destination)
                        _safe_print(f"Recovered completed partial download: {destination.name}")
                        return (destination, True) if return_status else destination
    
                response.raise_for_status()
                if existing_size and response.status_code == 206:
                    content_range = response.headers.get("Content-Range", "")
                    match = re.match(r"bytes\s+(\d+)-(\d+)/(\d+|\*)$", content_range.strip(), re.I)
                    if not match or int(match.group(1)) != existing_size:
                        raise IOError(
                            f"Server returned an invalid resume range for {destination.name}: "
                            f"{content_range or 'missing Content-Range'}"
                        )
                    mode = "ab"
                    downloaded = existing_size
                    range_total = int(match.group(3)) if match.group(3).isdigit() else None
                elif response.status_code == 206:
                    raise IOError(
                        f"Server returned partial content without a resume request for {destination.name}."
                    )
                else:
                    mode = "wb"
                    downloaded = 0
                    range_total = None
    
                content_length = response.headers.get("Content-Length")
                response_length = int(content_length) if content_length and content_length.isdigit() else None
                total = range_total or (
                    downloaded + response_length if response_length is not None else expected_size
                )
                started_at = time.monotonic()
                session_start_bytes = downloaded
                if progress_callback:
                    progress_callback({
                        "stage": "downloading",
                        "message": f"Downloading {destination.name}...",
                        "asset_name": destination.name,
                        "downloaded_bytes": downloaded,
                        "total_bytes": total,
                        "speed_bytes_per_second": 0
                    })
    
                with partial.open(mode) as file:
                    with tqdm(
                        total=total,
                        initial=downloaded,
                        unit="B",
                        unit_scale=True,
                        desc=description,
                        leave=True,
                        ascii=True
                    ) as progress:
                        for chunk in response.iter_content(CHUNK_SIZE):
                            if download_control:
                                download_control.raise_if_cancelled()
                            if not chunk:
                                continue
                            file.write(chunk)
                            progress.update(len(chunk))
                            downloaded += len(chunk)
                            if progress_callback:
                                elapsed = max(time.monotonic() - started_at, 0.001)
                                session_bytes = downloaded - session_start_bytes
                                progress_callback({
                                    "stage": "downloading",
                                    "message": f"Downloading {destination.name}...",
                                    "asset_name": destination.name,
                                    "downloaded_bytes": downloaded,
                                    "total_bytes": total,
                                    "speed_bytes_per_second": int(session_bytes / elapsed)
                                })
                            if download_control:
                                download_control.raise_if_cancelled()
                                if download_control.pause_requested:
                                    paused_mid_response = True
                                    break
                    file.flush()
    
        except RequestException as error:
            if download_control:
                download_control.raise_if_cancelled()
            response = getattr(error, "response", None)
            status_code = getattr(response, "status_code", None)
            retryable = _is_retryable_request_error(error, status_code)
            if status_code in {401, 403}:
                raise DownloadNetworkError(
                    f"Download authorization was rejected (HTTP {status_code}). "
                    "Verify the saved Civitai API key is valid and that your account is allowed to download this model."
                ) from error
            if not retryable:
                raise
            if retry_attempt >= 3:
                raise DownloadNetworkError(
                    f"Download could not recover after 3 retries: {error}"
                ) from error
            retry_attempt += 1
            retry_after = None
            if response is not None:
                try:
                    retry_after = float(response.headers.get("Retry-After", ""))
                except (TypeError, ValueError):
                    retry_after = None
            delay = min(30, max(0, retry_after if retry_after is not None else 2 ** retry_attempt))
            if progress_callback:
                progress_callback({
                    "stage": "retrying",
                    "message": (
                        f"Temporary network/server error for {destination.name}. "
                        f"Retry {retry_attempt} of 3 in {delay:g}s..."
                    ),
                    "asset_name": destination.name,
                    "retry_attempt": retry_attempt,
                    "retry_limit": 3
                })
            retry_deadline = time.monotonic() + delay
            while time.monotonic() < retry_deadline:
                checkpoint()
                time.sleep(min(0.25, retry_deadline - time.monotonic()))
            continue
        if paused_mid_response:
            # Release the HTTP response; resume with Range from the .part size.
            checkpoint()
            continue
        break

    checkpoint()
    actual_size = partial.stat().st_size
    target_size = expected_size if expected_size is not None else range_total
    if target_size is not None and actual_size != target_size:
        raise IOError(
            f"Size validation failed for {destination.name}: "
            f"expected {target_size} bytes, received {actual_size} bytes. "
            "The partial file was retained for a possible retry."
        )
    if expected_sha256:
        actual_hash = _sha256_file(partial, download_control)
        if actual_hash.casefold() != expected_sha256.casefold():
            partial.unlink(missing_ok=True)
            raise IOError(
                f"SHA-256 validation failed for {destination.name}; "
                "the invalid partial file was removed."
            )

    checkpoint()
    __import__('os').replace(partial, destination)
    if progress_callback:
        progress_callback({
            "stage": "downloading",
            "message": f"Finished {destination.name}.",
            "asset_name": destination.name,
            "downloaded_bytes": actual_size,
            "total_bytes": target_size or actual_size,
            "speed_bytes_per_second": 0,
            "asset_completed": True
        })
    return (destination, True) if return_status else destination

def _session_for_model_download(api, url):
    """Prepare a safe download session and carry Civitai auth through file redirects.

    Civitai's download endpoint redirects to external file hosts. Requests strips
    Authorization headers on cross-host redirects, so Civitai download URLs need
    the token query parameter. Never attach that token to non-Civitai hosts.
    """
    parsed = urlparse(str(url or ""))
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise ValueError("Model download URLs must use HTTPS.")

    hostname = parsed.hostname.lower()
    trusted_hosts = {
        "civitai.com",
        "www.civitai.com",
        "civitai.red",
        "www.civitai.red",
        "image.civitai.com"
    }
    trusted = hostname in trusted_hosts
    session = requests.Session()
    source_headers = getattr(getattr(api, "session", None), "headers", {})
    session.headers.update({
        key: value for key, value in source_headers.items()
        if str(key).casefold() != "authorization"
    })
    if not session.headers.get("User-Agent"):
        session.headers["User-Agent"] = "CivitaiLoRADownloader/1.0"

    source_cookies = getattr(getattr(api, "session", None), "cookies", None)
    if source_cookies is not None:
        session.cookies.update(source_cookies)

    download_url = str(url)
    authorization = source_headers.get("Authorization") if hasattr(source_headers, "get") else None
    if trusted and authorization:
        scheme, _, token = str(authorization).partition(" ")
        if scheme.casefold() == "bearer" and token.strip():
            query = [
                (key, value) for key, value in parse_qsl(parsed.query, keep_blank_values=True)
                if key.casefold() != "token"
            ]
            query.append(("token", token.strip()))
            download_url = urlunparse(parsed._replace(query=urlencode(query)))

    return session, session, download_url


def _model_file_destination(files_folder, model_file, index, used_names):
    """Prefer Civitai's original filename and disambiguate collisions safely."""
    original_name = model_file.get("name") or f"model_{index}.bin"
    filename = safe_filename(Path(unquote(str(original_name))).name)
    if filename in used_names:
        file_id = model_file.get("id")
        stem = Path(filename).stem
        suffix = Path(filename).suffix
        filename = safe_filename(f"{stem} [{file_id or index}]{suffix}")
        counter = 2
        while filename in used_names:
            filename = safe_filename(f"{stem} [{file_id or index}] ({counter}){suffix}")
            counter += 1
    used_names.add(filename)
    return files_folder / filename


def download_version_assets(
    api, version, version_folder, download_options=None, progress_callback=None,
    download_control=None
):
    """
    Download selected assets for one model version.

    download_options supports model_files and images. Missing options default
    to True for backwards compatibility with older callers.
    """
    options = {"model_files": True, "images": True}
    if isinstance(download_options, dict):
        options.update({
            key: bool(download_options[key])
            for key in options
            if key in download_options
        })

    version_folder = Path(version_folder)
    files_folder = version_folder / "Files"
    images_folder = version_folder / "Images"

    results = {
        "files_downloaded": [],
        "images_downloaded": [],
        "files_already_present": [],
        "images_already_present": [],
        "errors": [],
        "files_skipped": 0,
        "images_skipped": 0
    }

    version_name = version.get("name", "Version")
    version_id = version.get("id")

    def report_asset_progress(event, asset_type):
        if download_control:
            download_control.checkpoint()
        if progress_callback:
            progress_callback({
                **event,
                "asset_type": asset_type,
                "version_name": version_name
            })

    _safe_print(f"\n========== {version_name} ==========")

    if options["model_files"]:
        files_folder.mkdir(parents=True, exist_ok=True)
        _safe_print("\nDownloading model files...")
        used_names = set()

        for index, model_file in enumerate(version.get("files", []), 1):
            if download_control:
                download_control.checkpoint()
            destination = _model_file_destination(
                files_folder, model_file, index, used_names
            )
            try:
                download_url = model_file.get("downloadUrl")
                expected_size = None
                if model_file.get("sizeKB") is not None:
                    expected_size = int(round(float(model_file["sizeKB"]) * 1024))
                expected_sha256 = _expected_hash(model_file.get("hashes"))

                download_session, temporary_session, download_url = _session_for_model_download(
                    api, download_url
                )
                try:
                    path, was_downloaded = download_file(
                        download_session,
                        download_url,
                        destination,
                        description=f"Model {index}",
                        expected_size=expected_size,
                        expected_sha256=expected_sha256,
                        return_status=True,
                        progress_callback=lambda event: report_asset_progress(
                            event, "model"
                        ),
                        download_control=download_control
                    )
                finally:
                    if temporary_session is not None:
                        temporary_session.close()

                key = "files_downloaded" if was_downloaded else "files_already_present"
                results[key].append(str(path))
            except (DownloadCancelled, DownloadNetworkError):
                raise
            except Exception as error:
                message = f"Model file {destination.name}: {error}"
                _safe_print(f"ERROR: {message}")
                results["errors"].append(message)
    else:
        results["files_skipped"] = len(version.get("files", []))
        _safe_print("\nModel file downloads disabled in settings.")

    if options["images"]:
        images_folder.mkdir(parents=True, exist_ok=True)
        _safe_print("\nDownloading gallery images...")
        image_session = requests.Session()
        image_session.headers.update({"User-Agent": "CivitaiLoRADownloader/1.0"})

        try:
            for index, image in enumerate(version.get("images", []), 1):
                if download_control:
                    download_control.checkpoint()
                url = image.get("url")
                if not url:
                    results["errors"].append(f"Image {index}: URL missing")
                    continue

                destination = images_folder / get_image_filename(url, index)
                source_manifest = (
                    version_folder / "Image_Metadata"
                    / f"image_{index:03d}_source.json"
                )
                try:
                    previous_url = None
                    if source_manifest.is_file():
                        try:
                            previous_url = json.loads(
                                source_manifest.read_text(encoding="utf-8")
                            ).get("url")
                        except (OSError, json.JSONDecodeError):
                            previous_url = None

                    # If the gallery image at this position changed, remove
                    # its old generated filename as well as any stale partial.
                    if previous_url != url:
                        for old_file in images_folder.glob(f"image_{index:03d}.*"):
                            if old_file.is_file():
                                old_file.unlink()
                    partial = destination.with_name(destination.name + ".part")
                    if partial.exists() and previous_url != url:
                        partial.unlink()

                    path, was_downloaded = download_file(
                        image_session,
                        url,
                        destination,
                        description=f"Image {index}",
                        return_status=True,
                        progress_callback=lambda event: report_asset_progress(
                            event, "image"
                        ),
                        download_control=download_control
                    )
                    source_manifest.parent.mkdir(parents=True, exist_ok=True)
                    source_manifest.write_text(
                        json.dumps(
                            {"url": url, "filename": destination.name},
                            ensure_ascii=False,
                            indent=2
                        ),
                        encoding="utf-8"
                    )
                    key = "images_downloaded" if was_downloaded else "images_already_present"
                    results[key].append(str(path))
                except (DownloadCancelled, DownloadNetworkError):
                    raise
                except Exception as error:
                    message = f"Image {index}: {error}"
                    _safe_print(f"ERROR: {message}")
                    results["errors"].append(message)
        finally:
            image_session.close()
    else:
        results["images_skipped"] = len(version.get("images", []))
        _safe_print("\nImage downloads disabled in settings.")

    _safe_print(f"\nVersion {version_id} download summary:")
    _safe_print(f"Files downloaded: {len(results['files_downloaded'])}")
    _safe_print(f"Files already present: {len(results['files_already_present'])}")
    _safe_print(f"Images downloaded: {len(results['images_downloaded'])}")
    _safe_print(f"Images already present: {len(results['images_already_present'])}")
    _safe_print(f"Files skipped: {results['files_skipped']}")
    _safe_print(f"Images skipped: {results['images_skipped']}")
    _safe_print(f"Errors: {len(results['errors'])}")

    return results
