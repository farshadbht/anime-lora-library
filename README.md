# Anime LoRA Library

A Windows desktop application for discovering, downloading, importing, organizing, and browsing AI image-generation models from Civitai, with a focus on LoRA models.

## Features

- Search Civitai and download model versions, checkpoints, images, and descriptions.
- Monitor all active and recent downloads in a central Download Center, including downloads started from individual LoRA pages or bookmark imports.
- Pause, resume, or cancel individual downloads; control all queued/active jobs in a bookmark-import batch.
- Resume interrupted transfers from safe partial files, retry temporary network errors and Civitai rate limits, validate known file sizes and SHA-256 hashes, and check available disk space before large transfers.
- Distinguish clean completion, completion with asset errors, cancellation, and failure instead of presenting every finished job as a successful download.
- Organize downloaded models into a local library and browse their information offline.
- Register existing LoRA folders without copying, moving, renaming, or modifying source files.
- Scan managed downloads or user-selected folders, preview duplicates, and report recognized metadata folders that have no checkpoint files.
- Automatically reconnect missing managed archives only when a unique Civitai model match is found across configured roots.
- Keep generated pages for registered archives in the application cache so existing source-folder pages are not overwritten.
- Automatically group checkpoints in model folders and keep loose checkpoint files as separate entries.
- Recover model names and identifiers from Civitai Metadata.json and recognized ModelInfo.json files.
- Open each model's archive folder or the exact folder containing its .safetensors checkpoint(s), including the selected version.
- Search, filter, remove, restore, and bulk-move library entries between franchises.
- Create and edit franchises, manage aliases, and change franchise types.
- Configure the managed download directory while preserving existing archive locations.
- Detect duplicates by canonical file path, Civitai model ID, and SHA-256 content where available.
- Run a read-only library health check for missing folders and checkpoint files.
- Open the local folder containing each model's checkpoints, images, and metadata.
- Manage the Civitai API key from the application's Settings workspace.

## Requirements

### For end users

- Windows 10 or later (64-bit)
- Internet connection for Civitai discovery and downloads
- A Civitai API key for downloads that require authentication

The packaged installer includes the Python runtime and application dependencies. End users do not need to install Python separately.

### For development and building

- Windows 10 or later (64-bit)
- Python 3.11
- Inno Setup 6 (required only to compile the installer)

## Installation (end users)

1. Download the latest AnimeLoRALibrarySetup.exe from the project's GitHub Releases page when a release is published.
2. Run the installer. It installs the application for the current Windows user and creates Start Menu and Desktop shortcuts.
3. If you have an older installation, select its folder on the installer's migration page. When upgrading in place, the installer also detects the previous installation folder automatically.
4. Launch Anime LoRA Library from the Start Menu or Desktop.

On first launch, the application creates its user-data folders automatically. For packaged installations, settings, the library index, downloaded archives, and logs are stored separately from the application binaries under:

    %LOCALAPPDATA%\Anime LoRA Library\

Uninstalling the application does not delete this user-data directory. Reinstalling or upgrading copies files from a selected/previous installation only when the destination does not already contain them; existing destination files are not overwritten by the migration script. The migration also updates library and settings paths that pointed inside the old installation folder, while leaving imported model folders outside that folder unchanged.

## Configure your Civitai API key

You can configure the key after installing the application; it is not required before installation.

1. Sign in to https://civitai.com/.
2. Open https://civitai.com/user/account and locate the API Keys section.
3. Create or copy your API key.
4. Open Anime LoRA Library and select Settings on the main page.
5. Paste the key into Civitai API key, select Save Key, then select Test Connection.

The Civitai API Key page also lets you show the text while entering it, replace the saved key, or remove it. Public browsing may work without a key; authenticated downloads require a valid key when Civitai or a model creator requires authentication.

**Key storage and privacy:** the key is stored locally as plain text in config/settings.json inside the user-data directory (for packaged installations, %LOCALAPPDATA%\Anime LoRA Library\config\settings.json). The app masks the input by default and does not send the saved key back to the browser UI, but the file itself is not encrypted. Protect your Windows account and do not share, upload, or commit this file. The key is sent to Civitai in the HTTP Authorization header for authenticated API requests; it is not sent to this project's GitHub repository.

## Build the Windows installer from source

1. Install Python 3.11 and Inno Setup 6.
2. Clone the repository and open PowerShell in its root directory:

~~~powershell
git clone https://github.com/farshadbht/anime-lora-library.git
cd anime-lora-library
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-build.txt
.\scripts\build_windows.ps1
~~~

3. The build script creates the PyInstaller application folder in dist/AnimeLoRALibrary/ and compiles the Inno Setup installer to:

~~~text
installer_output/AnimeLoRALibrarySetup.exe
~~~

The build script does not include personal settings, API keys, downloaded models, or logs in the installer.

## Run from source (development)

~~~powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe .\src\desktop_app.py
~~~

When running from source, the default user-data directory is the repository root, so the development config/, downloads/, and logs/ folders remain separate from packaged-user data. The ANIME_LORA_DATA environment variable can override the data directory in either mode; use an absolute path.

## Project structure

~~~text
anime-lora-library/
├── installer/
│   ├── AnimeLoRALibrary.iss
│   └── MigrateData.ps1
├── data/
│   └── franchise_catalog_seed.json
├── scripts/
│   └── build_windows.ps1
├── src/
│   ├── api.py
│   ├── download_center.py
│   ├── download_control.py
│   ├── app_paths.py
│   ├── desktop_app.py
│   ├── downloader.py
│   ├── download_jobs.py
│   ├── external_model_page.py
│   ├── franchise_catalog.py
│   ├── generate_library.py
│   ├── inspect_model.py
│   ├── library_server.py
│   ├── library_storage.py
│   ├── offline_site.py
│   ├── organizer.py
│   └── page_extractor.py
├── tests/
│   ├── test_api_key_settings.py
│   ├── test_app_paths.py
│   ├── test_library_storage.py
│   ├── test_portable_library.py
│   └── test_regressions.py
├── requirements.txt
├── requirements-build.txt
└── README.md
~~~

## Data and privacy

The following are local user data and should never be committed to GitHub:

- config/settings.json — Civitai API key and application settings
- config/library.json and config/franchise_catalog.json — local library and franchise catalog
- downloads/ — downloaded model archives (development mode)
- logs/ — application logs
- .venv/, build/, dist/, and installer_output/ — local environments and build outputs

The packaged app stores its user data in %LOCALAPPDATA%\Anime LoRA Library\; the source-development app defaults to the repository root.

## License

No license has been specified yet.
