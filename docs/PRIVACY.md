# Privacy and local data

This document describes the application's current data-handling design. It is not a guarantee that all network activity is limited to the examples below; the services and hosts involved can vary with the Civitai content you access.

## Data stored on your computer

For packaged Windows installations, the application stores its working data under:

```text
%LOCALAPPDATA%\Anime LoRA Library\
```

This can include:

- `config/settings.json`: application settings and the Civitai API key.
- `config/library.json` and `config/franchise_catalog.json`: library records and franchise organization.
- `config/library_pages/`: generated local pages for imported model entries.
- `downloads/`: downloaded model files, images, metadata, and related pages.
- `logs/`: application logs.

The source-development version defaults to the repository root unless `ANIME_LORA_DATA` overrides it.

Imported model folders may remain in other locations. The library records their paths; registering an existing folder is designed not to copy, move, rename, or modify the source files.

## Civitai API key

The API key is stored locally as plain text in `config/settings.json`; it is not encrypted by the application. The settings screen masks the key by default and avoids returning the saved key value to the browser UI.

For authenticated Civitai requests, the application sends the key in an HTTP Authorization header to trusted Civitai hosts. The downloader is designed not to forward the Civitai credential to unrelated external download hosts. Do not share your settings file, upload it to support tickets, or commit it to source control.

If you believe your key has been exposed, revoke it in your Civitai account and create a replacement.

## Network activity

Network access is used for features such as:

- Searching and retrieving model information from Civitai.
- Testing a Civitai API key.
- Downloading model files and images.
- Retrieving content hosted by Civitai or external model/image hosting and CDN providers.

A model's download URL may point to a host other than Civitai. The application may therefore contact third-party hosts when you choose to download that content. The API key is intended only for trusted Civitai hosts, not those unrelated external hosts.

The application also runs a local web interface for its desktop UI. This local interface is part of the desktop application and is not a public website.

## Logs and support requests

Logs can contain operational details such as file paths, model names, and error messages. Review and redact logs before sharing them. Never share API keys, authorization headers, private model files, or personal information in public issue reports.

## Backups, migration, and uninstall

Back up your library index, settings, downloaded model files, and any externally stored model folders that you want to keep. Uninstalling the packaged application is designed to leave the user-data directory in place. Migration copies files into the new data location without overwriting files already present there.

## User responsibilities

- Keep Windows and your user account protected.
- Restrict access to the local application-data directory.
- Do not commit or share `config/settings.json`.
- Revoke and replace exposed API keys.
- Review third-party model licenses and hosting terms before using or redistributing downloaded content.
