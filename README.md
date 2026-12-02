# Anime LoRA Library

A self-hosted and standalone desktop-ready web application for discovering, organizing, archiving, and browsing Civitai LoRA models locally.

## Features

- **Dynamic Library Studio**: Filter, sort, inspect separated LoRA Details and LoRA Description sections, edit metadata inline, update/repair individual LoRAs, and export any LoRA entry as a `.zip` archive to any chosen file location or folder.
- **Download Center & Search**: Search Civitai models, queue background downloads (`.safetensors` model weights, metadata, and preview images enabled by default; 18+ mature content unchecked by default), and pause/resume/cancel jobs.
- **Bulk & Offline Imports**: Import existing local folders with automatic category detection, upload browser `.zip` or folder trees, or paste raw Civitai API JSON when outbound Civitai access is restricted.
- **Manage & Settings**: Run the Main Library Health Check & Repair/Update All suite from Settings, manage franchises and archives, configure ComfyUI folder copies, Civitai API keys, and optional HTTP/HTTPS proxy settings.
- **Standalone Windows `.exe` & Setup Installer**: Single-file Windows x64 portable (`AnimeLoRALibrary.exe`) and GUI setup installer (`AnimeLoRALibrarySetup.exe`) with embedded assets and catalog seed.
- **Smart Multilingual Search**: Automatic character & native name discovery across English, Japanese, Simplified Chinese, and Traditional Chinese using free public anime/game databases (AniList, Bangumi, Wikidata) with optional `GEMINI_API_KEY` enhancement.

## Option A: Install via the Windows Setup `.exe`

1. Download `AnimeLoRALibrarySetup.exe` from **GitHub Releases** (automatically built by `.github/workflows/build-installer.yml`) or from **Manage & Settings → Overview** in the running app (`/download-windows-exe?variant=setup`), or build it locally with `npm run build:setup`.
2. Double-click `AnimeLoRALibrarySetup.exe`. If Windows SmartScreen appears for an unsigned build, choose **More info → Run anyway**.
3. Follow the installer wizard (or run `AnimeLoRALibrary.exe` directly in any writable folder for portable mode).
4. The app starts on `http://127.0.0.1:3000` and stores `config/` and `downloads/` in `%LOCALAPPDATA%\AnimeLoRALibrary` (installed mode) or beside the `.exe` (portable mode).

## Option B: Install & Run From Source

### Requirements

- Node.js 22+
- Bun 1.4+ (optional, required only if cross-compiling `.exe` with `npm run build:exe` / `npm run build:setup`)

### Setup & Run

```bash
npm install
npm run dev
```

Then open `http://localhost:3000` in your browser.

### Verification & Windows Build

```bash
npm run build
npm run build:exe
npm run build:setup
```

`npm run build:setup` outputs `dist/AnimeLoRALibrarySetup.exe` and `npm run build:exe` outputs `dist/AnimeLoRALibrary.exe`. (These binaries are ~116 MB, so GitHub Actions publishes them to **GitHub Releases** instead of normal Git commits, which have a 100 MB file limit.)

### Environment Variables

- `PORT`: Server port (default: `3000`).
- `GEMINI_API_KEY`: Optional Gemini API key for server-side AI multilingual character research.
- `ANIME_LORA_DATA_DIR`: Override where `config/`, `downloads/`, and `logs/` are stored.
- `CIVITAI_API_KEY`: Optional Civitai API token fallback if not saved in Settings.
- `CIVITAI_PROXY_URL`: Optional outbound HTTP/HTTPS proxy URL.
