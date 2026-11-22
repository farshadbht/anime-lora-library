# Anime LoRA Library

A Windows desktop application for discovering, downloading, organizing, and browsing AI image-generation models from Civitai, with a focus on LoRA models.

## Features

- Download models and their associated files from Civitai.
- Organize downloaded models into a local library.
- Register existing LoRA folders without copying, moving, renaming, or modifying their source files.
- Automatically group checkpoints in model folders and keep loose checkpoint files as separate entries.
- Browse model descriptions, versions, images, and generation metadata offline.
- Search, filter, remove, restore, and bulk-move library entries between franchises.
- Create and edit franchises, manage aliases, and change franchise types.
- Configure the managed download directory while preserving existing archive locations.
- Detect duplicate models by canonical file path, Civitai model ID, and SHA-256 content where available.
- Run a read-only library health check for missing folders and checkpoint files.
- Archive, restore, move, and permanently delete managed library entries.
- Desktop interface built with Python and PyWebView.

## Project Structure

```text
anime-lora-library/
├── installer/
│   ├── AnimeLoRALibrary.iss
│   └── MigrateData.ps1
├── src/
│   ├── api.py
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
│   ├── page_extractor.py
│   └── test_download.py
├── requirements.txt
└── README.md
```

## Requirements

- Windows 10 or later
- Python 3.11
- A Civitai API key for authenticated downloads
- Internet connection for discovering and downloading models

## Installation

Clone the repository:

```powershell
git clone https://github.com/farshadbht/anime-lora-library.git
cd anime-lora-library
```

Create a virtual environment:

```powershell
python -m venv .venv
```

Install dependencies:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```



## Configuration

On first launch, the application initializes its local configuration and data directories.

Add your Civitai API key through the application's configuration file:

```text
config/settings.json
```

The `download_directory` setting controls where newly downloaded model archives are stored. It can be a path relative to the application folder or an absolute Windows path. The Manage Library workspace also provides a control for changing this location.

The library index is stored in `config/library.json`. On first launch, an existing legacy index at `downloads/library.json` is copied into the new location without overwriting an existing library index.

Existing managed archives remain in their original locations when the download directory changes. Their paths are retained in the library, and previous managed download directories remain available for archive restore and deletion. Imported external folders are always registered in place; their source files are never moved or modified.

**Never commit your API key or personal configuration files to GitHub.**

## Running the Application

Launch the desktop application:

```powershell
.\.venv\Scripts\python.exe .\src\desktop_app.py
```

## Building the Windows Application

The project uses PyInstaller to package the desktop application.

```powershell
.\.venv\Scripts\python.exe -m PyInstaller `
    --noconfirm `
    --clean `
    --onedir `
    --windowed `
    --name AnimeLoRALibrary `
    --collect-all webview `
    .\src\desktop_app.py
```

The packaged application will be generated inside:

```text
dist/AnimeLoRALibrary/
```

## Data and Privacy

The following directories are intended for local use and should not be committed:

- `config/` — API keys and application settings
- `downloads/` — downloaded models and library data
- `logs/` — application logs
- `.venv/` — Python virtual environment
- `dist/` and `build/` — generated build files

## License

No license has been specified yet.
