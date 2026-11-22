# Anime LoRA Library

Anime LoRA Library is a Windows desktop application for discovering, downloading, importing, and organizing Civitai LoRA models in a local library. It also supports checkpoint files and associated model images and metadata.

The project is intended to be distributed to end users as a **compiled Windows application**, not as an open-source software package. The repository is currently private, and no public installer release is announced here.

## What it does

- Search Civitai and download model versions, selected model files, images, and supported page information.
- Keep a browsable local library of downloaded and imported models.
- Register existing model folders without copying, moving, renaming, or modifying their source files.
- Group checkpoint files inside model folders and register loose checkpoint files as individual entries.
- Organize entries by franchise, manage aliases, and bulk-reassign entries.
- Configure the managed download directory while preserving references to external model folders.
- Detect duplicates using canonical paths, Civitai model IDs, and SHA-256 hashes where available.
- Check for missing model folders and checkpoint files.
- Open a model's associated folder directly from its library page.
- Configure and test a Civitai API key from the Settings workspace.

## End-user installation

A packaged Windows installer is the intended end-user distribution format. **There is no public release link yet.** When an installer is published, download it from the project's official release location and follow the included installation instructions.

The packaged application includes its Python runtime and application dependencies. End users do not need to install Python separately.

### System requirements

- Windows 10 or later, 64-bit
- Internet connection for Civitai discovery and downloads
- A Civitai API key for downloads that require authentication

## Configure your Civitai API key

The key can be configured after installation; it is not required to install or launch the application.

1. Sign in to [Civitai](https://civitai.com/).
2. Open [Civitai account settings](https://civitai.com/user/account) and find the API Keys section.
3. Create or copy an API key.
4. Open Anime LoRA Library and select **Settings** on the main page.
5. Enter the key, select **Save Key**, and then select **Test Connection**.

The settings page allows you to show the key while entering it, replace it, or remove it. Public browsing may work without a key. Authenticated downloads require a valid key when Civitai or a model creator requires authentication.

**Important key-storage detail:** the application stores the key locally as plain text in `config/settings.json`. In a packaged installation, this file is under:

```text
%LOCALAPPDATA%\Anime LoRA Library\config\settings.json
```

The settings UI masks the key by default and does not return the saved key to the browser UI, but the file itself is not encrypted. Protect your Windows account and do not share, upload, or commit this file. The application sends the key in an HTTP Authorization header to its trusted Civitai API/download hosts for authenticated requests. It does not send the key to this project's GitHub repository.

## Where your data is stored

For packaged installations, application data is kept separately from the installed program files:

```text
%LOCALAPPDATA%\Anime LoRA Library\
├── config\
│   ├── settings.json
│   ├── library.json
│   ├── franchise_catalog.json
│   └── library_pages\
├── downloads\
└── logs\
```

The exact files present depend on how you use the application. Imported model folders can remain elsewhere on your computer; the library stores references to those locations rather than moving the files.

Uninstalling the application is designed to preserve the user-data directory. Back up your library and downloaded models separately before uninstalling Windows or deleting application data.

When upgrading from an older installation, the installer can migrate configuration, library data, downloads, and logs. It copies files only when the destination does not already contain them, and updates paths that point inside the old installation directory. Imported folders outside that directory are intended to remain at their original locations. Always keep a backup before performing a migration.

## Network and privacy

The application uses network access for Civitai discovery, API requests, connection testing, and downloads. Model files and images may be served from Civitai or other hosting/CDN domains. The Civitai API key is only intended for authenticated requests to the application's trusted Civitai hosts; it is not needed for unrelated external download hosts.

Your settings, library index, logs, and managed downloads are stored locally on your computer. This does not mean the application is fully offline: online discovery and downloads require network access. See [Privacy](docs/PRIVACY.md) for more detail.

## Third-party content and software

Anime LoRA Library is an independent project and is not affiliated with, endorsed by, or sponsored by Civitai.

Model weights, checkpoints, images, prompts, and other creator-provided content remain subject to the terms and licenses supplied by their respective creators or hosting services. Downloading content does not transfer ownership or grant rights beyond those terms.

The application uses third-party Python packages and other software components, each of which remains subject to its own license. See [Licensing](docs/LICENSING.md). A complete bundled-dependency license inventory and final end-user license are release tasks; do not assume this README replaces them.

## Proprietary distribution

The project is intended to be proprietary software distributed in compiled binary form. Repository access, where granted, does not by itself grant permission to redistribute, resell, sublicense, publish, or create derivative distributions of the application. The precise end-user terms are still to be finalized and supplied with a public release.

See [Licensing and distribution policy](docs/LICENSING.md).

## Maintainer information

The source tree and build scripts are maintained for development and release engineering. They are not the intended end-user installation route.

### Build the Windows installer

Maintainers building from source need:

- Windows 10 or later, 64-bit
- Python 3.11
- Inno Setup 6

From the repository root in PowerShell:

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-build.txt
.\scripts\build_windows.ps1
```

The build script creates the PyInstaller application folder in `dist/AnimeLoRALibrary/` and the installer at `installer_output/AnimeLoRALibrarySetup.exe`.

The build does not intentionally include personal settings, API keys, downloaded models, or logs. Review the build output before distributing it.

### Run from source for development

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe .\src\desktop_app.py
```

When running from source, the default data directory is the repository root. The `ANIME_LORA_DATA` environment variable can override the data directory in either mode; use an absolute path.

### Keep local data out of Git

Do not commit API keys, personal settings, library indexes, downloaded models, logs, virtual environments, or build outputs. The repository's `.gitignore` excludes the principal local-data and build paths, but review `git status` before every commit.

## Support and feedback

Use the repository's issue templates for reproducible bug reports and feature suggestions when issue reporting is available. Do not include API keys, private model files, personal data, or other secrets in issues or attachments.

Before reporting a problem, include the application version, Windows version, steps to reproduce, expected behavior, and relevant redacted log excerpts.
