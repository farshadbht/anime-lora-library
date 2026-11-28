
import json
import html
from pathlib import Path
from urllib.parse import quote


def read_json(path):
    with open(path, "r", encoding="utf-8") as file:
        return json.load(file)


def generate_offline_site(model_folder, entry_id=None, output_path=None, asset_url_prefix=None):
    root = Path(model_folder)

    model = read_json(root / "Metadata.json")
    archive = read_json(root / "ArchiveIndex.json")
    if not isinstance(model, dict) or not isinstance(archive, dict):
        raise ValueError("The model archive metadata is not a valid JSON object.")
    versions = archive.get("versions", [])
    if not isinstance(versions, list) or any(
        not isinstance(version, dict) or version.get("id") is None
        for version in versions
    ):
        raise ValueError("The model archive contains an invalid version list.")

    model_name = str(model.get("name") or "Unknown Model")
    creator = model.get("creator") or {}
    if isinstance(creator, dict):
        creator_name = str(creator.get("username") or "Unknown Creator")
        creator_avatar = str(creator.get("image") or "")
    else:
        creator_name = str(creator)
        creator_avatar = ""

    # Build the creator's Civitai profile URL
    creator_url = (
        f"https://civitai.com/user/{quote(str(creator_name), safe='')}"
    )

    description_path = root / "Description" / "Description.html"

    try:
        description = (
            description_path.read_text(encoding="utf-8")
            if description_path.is_file()
            else "<p>No description available.</p>"
        )
    except (OSError, UnicodeError):
        description = "<p>Description could not be read.</p>"

    model_stats = model.get("stats") if isinstance(model.get("stats"), dict) else {}
    model_base = model.get("baseModels") or []
    if not isinstance(model_base, list):
        model_base = [model_base]
    model_versions = model.get("modelVersions") if isinstance(model.get("modelVersions"), list) else []
    latest_version = next(
        (item for item in model_versions if isinstance(item, dict)), {}
    )
    published_at = str(
        model.get("publishedAt")
        or model.get("createdAt")
        or latest_version.get("publishedAt")
        or latest_version.get("createdAt")
        or "Unknown"
    )
    if published_at != "Unknown":
        published_at = published_at[:10]

    def details_row(label, value):
        return (
            f'<tr><th scope="row">{html.escape(str(label))}</th>'
            f'<td>{value}</td></tr>'
        )

    model_detail_rows = [
        details_row("Type", html.escape(str(model.get("type") or "Unknown"))),
        details_row("Published", html.escape(published_at))
    ]
    stat_values = [
        ("Downloads", model_stats.get("downloadCount", "—")),
        ("Favorites", model_stats.get("favoriteCount", "—")),
        ("Likes", model_stats.get("thumbsUpCount", model_stats.get("likes", "—")))
    ]
    stats_html = '<div class="stats-inline">' + "".join(
        f'<span class="stat-value"><strong>{html.escape(str(value))}</strong><small>{html.escape(label)}</small></span>'
        for label, value in stat_values
    ) + '</div>'
    model_detail_rows.insert(1, details_row("Stats", stats_html))
    review_count = model_stats.get("reviewCount") or model_stats.get("ratingCount") or model_stats.get("commentCount")
    review_rating = model_stats.get("rating") or model_stats.get("reviewRating")
    review_text = " · ".join(
        str(value) for value in (review_rating, f"{review_count} reviews" if review_count is not None else None)
        if value not in (None, "")
    ) or "Not available"
    model_detail_rows.insert(2, details_row("Reviews", html.escape(review_text)))

    versions_html = []
    initial_version_details_html = '<table class="details-table"><tbody>' + "".join(model_detail_rows) + '</tbody></table>'
    gallery_html = []

    for version in archive.get("versions", []):

        version_id = version["id"]
        version_name = str(version.get("name") or "Version")

        version_folder = root / "Versions" / (
            f"{version_name} [{version_id}]"
        )

        # Load version metadata
        version_metadata_path = version_folder / "VersionMetadata.json"

        try:
            version_metadata = read_json(version_metadata_path) if version_metadata_path.is_file() else {}
            if not isinstance(version_metadata, dict):
                version_metadata = {}
        except (OSError, UnicodeError, json.JSONDecodeError):
            version_metadata = {}

        # Trigger words are represented as independently copyable phrases.
        trained_words = version_metadata.get("trainedWords") or []
        trigger_words = []
        for word in trained_words if isinstance(trained_words, list) else []:
            if isinstance(word, dict):
                word = word.get("word") or word.get("name")
            if word:
                trigger_words.append(str(word))

        version_files = version_metadata.get("files") or read_json(version_folder / "FilesMetadata.json") if (version_folder / "FilesMetadata.json").is_file() else (version_metadata.get("files") or [])
        if not isinstance(version_files, list):
            version_files = []
        file_rows = []
        first_hash_html = '<span class="muted">Not available</span>'
        for file_meta in version_files:
            if not isinstance(file_meta, dict):
                continue
            file_name = str(file_meta.get("name") or "Unnamed file")
            size_kb = file_meta.get("sizeKB")
            if size_kb is None and file_meta.get("size") is not None:
                try: size_kb = float(file_meta["size"]) / 1024
                except (TypeError, ValueError): size_kb = None
            size_text = f"{float(size_kb) / 1024:.2f} MB" if size_kb is not None else "Size unavailable"
            file_info = file_meta.get("metadata") if isinstance(file_meta.get("metadata"), dict) else {}
            file_type = file_meta.get("type") or file_info.get("format") or "Model file"
            file_rows.append(
                f'<div class="file-row"><span>{html.escape(file_name)}</span><span>{html.escape(str(file_type))} · {html.escape(size_text)}</span></div>'
            )
            hashes = file_meta.get("hashes") if isinstance(file_meta.get("hashes"), dict) else {}
            if first_hash_html.startswith('<span class="muted"'):
                preferred_hash = next(
                    ((name, value) for name in ("BLAKE3", "SHA256", "AutoV2", "CRC32")
                     for key, value in hashes.items() if str(key).casefold() == name.casefold() and value),
                    None
                )
                if preferred_hash:
                    algorithm, hash_value = preferred_hash
                    first_hash_html = (
                        f'<div class="hash-value"><span><b>{html.escape(algorithm)}</b> '
                        f'<code>{html.escape(str(hash_value))}</code></span>'
                        f'<button type="button" class="copy-small" onclick="copyHash(this)">Copy</button></div>'
                    )
        file_rows_html = "".join(file_rows) if file_rows else '<span class="muted">No file manifest is available for this version.</span>'

        settings = version_metadata.get("settings") if isinstance(version_metadata.get("settings"), dict) else {}
        usage_items = []
        for key, label in (("clipSkip", "Clip Skip"), ("strength", "Strength")):
            value = settings.get(key, version_metadata.get(key))
            if value is not None:
                usage_items.append(f'<span class="usage-tip">{html.escape(label)}: {html.escape(str(value))}</span>')
        usage_html = " ".join(usage_items) if usage_items else '<span class="muted">Not specified</span>'

        trigger_entries_html = "".join(
            f'<div class="trigger-entry"><span class="trigger-value">{html.escape(word)}</span>'
            f'<button type="button" class="copy-small" onclick="copyTriggerWord(this)">Copy</button></div>'
            for word in trigger_words
        )
        trigger_html = (
            '<div class="trigger-entries">' + trigger_entries_html + '</div>'
            + (f'<button type="button" class="copy-all-trigger" onclick="copyTriggerWords(this)">Copy All</button>' if trigger_words else '<span class="muted">No trigger words available.</span>')
        )
        base_model = version_metadata.get("baseModel") or (model_base[0] if model_base else "Unknown")
        version_rows = [
            details_row("Base Model", html.escape(str(base_model))),
            details_row("Usage Tips", usage_html),
            details_row("Hash", first_hash_html),
            details_row("Trigger Words", trigger_html),
            details_row("Model Files", file_rows_html)
        ]
        version_details_table = (
            '<table class="details-table"><tbody>' +
            "".join(model_detail_rows + version_rows) +
            '</tbody></table>'
        )
        if "Base Model" not in initial_version_details_html:
            initial_version_details_html = version_details_table

        # Version selector
        versions_html.append(
            f'<option value="{version_id}">'
            f'{html.escape(version_name)}</option>'
        )

        # Image directories
        images_folder = version_folder / "Images"
        metadata_folder = version_folder / "Image_Metadata"

        try:
            images = sorted(
                path for path in images_folder.iterdir()
                if path.is_file() and not path.is_symlink()
            ) if images_folder.is_dir() else []
        except OSError:
            images = []

        image_cards = []

        # Generate individual image cards
        for index, image_path in enumerate(images, 1):

            metadata_path = metadata_folder / f"image_{index:03d}.json"

            metadata = {}

            if metadata_path.is_file():
                try:
                    loaded_metadata = read_json(metadata_path)
                    metadata = loaded_metadata if isinstance(loaded_metadata, dict) else {}
                except (OSError, UnicodeError, json.JSONDecodeError):
                    metadata = {}

            meta = metadata.get("meta") or {}
            if not isinstance(meta, dict):
                meta = {}

            prompt = html.escape(
                str(meta.get("prompt") or "Not available")
            )

            negative = html.escape(
                str(meta.get("negativePrompt") or "Not available")
            )

            details = {
                "Seed": meta.get("seed", "N/A"),
                "Checkpoint": meta.get("Model", "N/A"),
                "Steps": meta.get("steps", "N/A"),
                "Sampler": meta.get("sampler", "N/A"),
                "CFG Scale": meta.get("cfgScale", "N/A"),
                "Width": meta.get("width", "N/A"),
                "Height": meta.get("height", "N/A"),
            }

            detail_html = "".join(
                f"<div><b>{html.escape(str(key))}:</b> "
                f"{html.escape(str(value))}</div>"
                for key, value in details.items()
            )

            image_relative = image_path.relative_to(root)
            if asset_url_prefix and entry_id:
                image_url = asset_url_prefix.rstrip("/") + "/" + "/".join(
                    quote(part, safe="") for part in image_relative.parts
                )
            else:
                image_url = image_relative.as_posix()

            image_cards.append(f"""
            <article class="image-card">

                <img
                    src="{html.escape(image_url, quote=True)}"
                    onclick="openViewer(this.src)"
                    loading="lazy"
                >

                <div class="image-info">

                    <h3>Image {index}</h3>

                    <details>
                        <summary>Generation Information</summary>

                        <div class="details">
                            {detail_html}
                        </div>

                        <div class="prompt-block">

                            <div class="prompt-heading">
                                <h4>Positive Prompt</h4>
                                <button onclick="copyPrompt(this)">Copy</button>
                            </div>

                            <pre>{prompt}</pre>

                        </div>

                        <div class="prompt-block">

                            <div class="prompt-heading">
                                <h4>Negative Prompt</h4>
                                <button onclick="copyPrompt(this)">Copy</button>
                            </div>

                            <pre>{negative}</pre>

                        </div>

                    </details>

                </div>
            </article>
            """)

        # Each version keeps a hidden details-table template for the selector.
        gallery_html.append(f"""
        <section class="version-content" id="version-{version_id}">
            <div class="version-details-source" hidden>{version_details_table}</div>
            <h2>{html.escape(version_name)}</h2>
            <div class="gallery">
                {''.join(image_cards)}
            </div>
        </section>
        """)

    # Creator avatar
    avatar_html = ""

    if creator_avatar:
        avatar_html = (
            f'<img class="avatar" '
            f'src="{html.escape(creator_avatar, quote=True)}">'
        )

    # Keep the folder name as data for the local folder-opening endpoint.
    model_folder_name = json.dumps(root.name)
    model_entry_id = json.dumps(str(entry_id) if entry_id else None)

    # Generate complete HTML page
    page = f"""<!DOCTYPE html>
<html lang="en">

<head>

<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">

<title>{html.escape(model_name)}</title>

<style>

* {{
    box-sizing: border-box;
}}

body {{
    margin: 0;
    background: #17171d;
    color: #eeeeF4;
    font-family: Arial, sans-serif;
}}

header {{
    background: #22222b;
    padding: 22px 5%;
    border-bottom: 1px solid #383842;
}}

.header-actions {{
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-bottom: 18px;
}}

.back-button,
.open-folder-button {{
    display: inline-block;
    margin-bottom: 0;
    padding: 9px 15px;
    background: #49316b;
    color: white;
    text-decoration: none;
    border-radius: 7px;
    font-size: 13px;
    transition: background 0.2s;
}}

.back-button:hover,
.open-folder-button:hover {{
    background: #68449a;
}}

.open-folder-button {{
    padding: 9px 15px;
    background: #347e75;
    color: white;
    border: 0;
    border-radius: 7px;
    font-size: 13px;
    cursor: pointer;
    transition: background 0.2s;
}}

.open-folder-button:hover {{
    background: #41988d;
}}

.open-checkpoint-button {{
    padding: 9px 15px;
    background: #49316b;
    color: white;
    border: 0;
    border-radius: 7px;
    font-size: 13px;
    cursor: pointer;
}}
.open-checkpoint-button:hover {{ background: #68449a; }}

.copy-checkpoint-button {{
    padding: 9px 15px;
    background: #347e75;
    color: white;
    border: 0;
    border-radius: 7px;
    font-size: 13px;
    cursor: pointer;
}}
.copy-checkpoint-button:hover {{ background: #41988d; }}

h1 {{
    margin: 0 0 15px;
    font-size: 28px;
}}

.creator {{
    display: flex;
    align-items: center;
    gap: 12px;
    color: #aaa;
}}

.creator a {{
    color: #c9a7ff;
    text-decoration: none;
}}

.creator a:hover {{
    color: #e4caff;
    text-decoration: underline;
}}

.avatar {{
    width: 42px;
    height: 42px;
    border-radius: 50%;
    object-fit: cover;
}}

main {{
    max-width: 1400px;
    margin: auto;
    padding: 25px;
}}

.panel {{
    background: #22222b;
    padding: 22px;
    border-radius: 10px;
    margin-bottom: 25px;
}}

.model-overview {{
    margin-top:14px;
    display:grid;
    grid-template-columns:minmax(0, 1.15fr) minmax(340px, .85fr);
    gap:20px;
    align-items:start;
}}
.model-overview > .panel {{ min-width:0; height:100%; }}
.remove-comfyui-button {{ background:#633b49; color:#ffe5ec; border:1px solid #865064; }}
.remove-comfyui-button:hover {{ background:#7a4658; }}
.remove-comfyui-button:disabled {{ opacity:.55; cursor:wait; }}
.description-panel .description {{ line-height:1.7; overflow-wrap:anywhere; }}
.description-panel .description img {{ max-width:100%; height:auto; }}
.details-table {{ width:100%; border-collapse:collapse; table-layout:fixed; font-size:12px; }}
.details-table th,.details-table td {{ padding:10px 8px; border-bottom:1px solid #383842; text-align:left; vertical-align:top; overflow-wrap:anywhere; }}
.details-table th {{ width:112px; color:#aaa; font-weight:500; }}
.details-table tr:last-child th,.details-table tr:last-child td {{ border-bottom:0; }}
.stats-inline {{ display:flex; flex-wrap:wrap; gap:8px; }}
.stat-value {{ display:flex; flex-direction:column; gap:2px; min-width:72px; padding:6px 8px; border-radius:6px; background:#292934; }}
.stat-value strong {{ font-size:13px; color:#eee; }}
.stat-value small {{ color:#999; font-size:10px; }}
.usage-tip {{ display:inline-block; padding:5px 8px; margin:0 5px 4px 0; border-radius:6px; background:#293d45; color:#9ee3e6; }}
.hash-value {{ display:flex; align-items:flex-start; gap:8px; justify-content:space-between; }}
.hash-value code {{ overflow-wrap:anywhere; color:#ccc; font-size:10px; }}
.trigger-entries {{ display:flex; flex-direction:column; gap:7px; }}
.trigger-entry {{ display:flex; align-items:flex-start; justify-content:space-between; gap:8px; padding:7px 8px; border-radius:7px; background:#49316b; color:#e4caff; }}
.trigger-value {{ min-width:0; overflow-wrap:anywhere; line-height:1.5; }}
.copy-small,.copy-all-trigger {{ flex:0 0 auto; background:#68449a; color:#fff; border:0; border-radius:5px; padding:5px 9px; cursor:pointer; font-size:10px; }}
.copy-all-trigger {{ margin-top:8px; }}
.version-details-source {{ display:none; }}
@media (max-width: 900px) {{
    .model-overview {{ grid-template-columns:1fr; }}
}}

.description {{
    line-height: 1.7;
    overflow-wrap: anywhere;
}}

.description img {{
    max-width: 100%;
    height: auto;
}}

.description a {{
    color: #8c9eff;
}}

select {{
    background: #30303b;
    color: white;
    border: 1px solid #555;
    padding: 12px;
    border-radius: 7px;
    min-width: 220px;
}}

.gallery {{
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
    gap: 18px;
}}

.image-card {{
    display:flex;
    flex-direction:column;
    height:100%;
    background: #252530;
    border-radius: 10px;
    overflow: hidden;
}}

.image-card img {{
    width: 100%;
    height:260px;
    flex:0 0 260px;
    object-fit:contain;
    background:#17171d;
    display: block;
    cursor: zoom-in;
}}

.image-info {{
    display:flex;
    flex:1 1 auto;
    flex-direction:column;
    padding: 14px;
}}

.image-info > details {{
    margin-top:auto;
}}

details {{
    margin-top: 12px;
}}

summary {{
    cursor: pointer;
    color: #a9b4ff;
}}

.details {{
    line-height: 1.8;
    margin-top: 12px;
}}

pre {{
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: #17171d;
    padding: 12px;
    border-radius: 7px;
    font-size: 12px;
}}

 .version-details {{ background:#1d1d26; border:1px solid #383842; border-radius:8px; padding:15px; margin:14px 0 18px; }}
.version-details h3 {{ margin:0 0 12px; color:#d8c2f4; font-size:15px; }}
.version-details h4 {{ margin:16px 0 8px; color:#aaa; font-size:12px; }}
.detail-grid {{ display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:9px; }}
.detail-item {{ display:flex; flex-direction:column; gap:5px; padding:10px; background:#292934; border-radius:6px; min-width:0; }}
.detail-item span {{ color:#999; font-size:11px; }}
.detail-item strong {{ color:#eee; font-size:12px; overflow-wrap:anywhere; }}
.file-list {{ display:flex; flex-direction:column; gap:6px; }}
.file-row {{ display:flex; justify-content:space-between; gap:12px; padding:8px 10px; background:#292934; border-radius:5px; font-size:11px; }}
.file-row span:last-child {{ color:#aaa; text-align:right; }}
.trigger-section {{
    background: #292438;
    padding: 16px;
    border-radius: 9px;
    margin: 20px 0;
}}

.trigger-heading {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
}}

.trigger-section h3 {{
    margin: 0;
    color: #c9a7ff;
}}

.trigger-list {{
    display: flex;
    flex-wrap: wrap;
    gap: 9px;
}}

 .trigger-word {{
    background: #49316b;
    color: #e4caff;
    padding: 7px 12px;
    border:0;
    border-radius: 7px;
    font-size: 13px;
    cursor:pointer;
}}
.trigger-word:hover {{ background:#68449a; }}

.copy-trigger-button,
.prompt-heading button {{
    background: #49316b;
    color: white;
    border: none;
    padding: 7px 13px;
    border-radius: 6px;
    cursor: pointer;
    white-space: nowrap;
}}

.copy-trigger-button:hover,
.prompt-heading button:hover {{
    background: #68449a;
}}

.copy-trigger-button:disabled {{
    opacity: 0.45;
    cursor: not-allowed;
}}

.prompt-block {{
    margin-top: 15px;
}}

.prompt-heading {{
    display: flex;
    align-items: center;
    justify-content: space-between;
}}

#viewer {{
    display: none;
    position: fixed;
    inset: 0;
    background: rgba(0,0,0,.95);
    z-index: 100;
    justify-content: center;
    align-items: center;
    cursor: zoom-out;
}}

#viewer img {{
    max-width: 95%;
    max-height: 95%;
    object-fit: contain;
}}

.version-content {{
    display: none;
}}

.version-content.active {{
    display: block;
}}

footer {{
    text-align: center;
    padding: 30px;
    color: #888;
}}

</style>

</head>

<body>

<header>

    <div class="header-actions">
        <a class="back-button" href="../index.html">&#8592; Back to Library</a>
        <button class="open-folder-button" type="button"
                onclick="openModelFolder(this)">Open LoRA Folder</button>
        <button class="open-checkpoint-button" type="button"
                onclick="openCheckpointFolder(this)">Open Safetensors Folder</button>
        <button class="copy-checkpoint-button" type="button"
                onclick="copyCheckpointToFolder(this)">Copy Safetensors to Folder</button>
        <button class="remove-comfyui-button" type="button"
                onclick="removeCheckpointFromComfyUI(this)">Remove from ComfyUI</button>
    </div>

    <h1>{html.escape(model_name)}</h1>

    <div class="creator">
        {avatar_html}
        <span>
            Created by
            <a href="{html.escape(creator_url, quote=True)}"
               target="_blank"
               rel="noopener noreferrer">
                <b>{html.escape(creator_name)}</b>
            </a>
        </span>
    </div>

</header>

<main>

    <section class="panel">

        <h2>Model Versions</h2>

        <select id="versionSelector" onchange="changeVersion(this.value)">
            {''.join(versions_html)}
        </select>

    </section>

    {''.join(gallery_html)}

    <section class="model-overview" data-layout-position="after-gallery" data-trigger-style="purple-v1" data-image-layout="aligned-v1" data-comfyui-remove="tracked-v1">
        <section class="panel description-panel">
            <h2>Model Description</h2>
            <div class="description">{description}</div>
        </section>
        <aside class="panel model-details-panel">
            <h2>Model Details</h2>
            <div id="selectedVersionDetails">{initial_version_details_html}</div>
        </aside>
    </section>

</main>

<div id="viewer" onclick="closeViewer()">
    <img id="viewerImage" src="">
</div>

<footer>
    Offline model archive · Generated by Civitai Downloader
</footer>

<script>

const MODEL_FOLDER = {model_folder_name};
const MODEL_ENTRY_ID = {model_entry_id};
if (window.location.protocol === "file:") {{
    document.querySelector(".back-button").href = "../index.html";
}} else {{
    document.querySelector(".back-button").href = "/downloads/index.html";
}}

async function openModelFolder(button) {{
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = "Opening...";

    try {{
        const response = await fetch("/open-folder", {{
            method: "POST",
            headers: {{ "Content-Type": "application/json" }},
            body: JSON.stringify({{ folder: MODEL_FOLDER, entry_id: MODEL_ENTRY_ID }})
        }});
        const result = await response.json();

        if (!response.ok || !result.success) {{
            throw new Error(result.error || "Could not open the model folder.");
        }}

        button.textContent = "Folder Opened";
    }} catch (error) {{
        alert(error.message || "Could not open the model folder.");
        button.textContent = originalText;
    }} finally {{
        button.disabled = false;
    }}
}}

async function openCheckpointFolder(button) {{
    const originalText = button.textContent;
    const selector = document.getElementById("versionSelector");
    const versionId = selector ? selector.value : null;
    button.disabled = true;
    button.textContent = "Opening...";
    try {{
        const response = await fetch("/open-folder", {{
            method: "POST",
            headers: {{ "Content-Type": "application/json" }},
            body: JSON.stringify({{
                folder: MODEL_FOLDER,
                entry_id: MODEL_ENTRY_ID,
                target: "checkpoints",
                version_id: versionId
            }})
        }});
        const result = await response.json();
        if (!response.ok || !result.success) {{
            throw new Error(result.error || "Could not open the safetensors folder.");
        }}
        button.textContent = "Folder Opened";
    }} catch (error) {{
        alert(error.message || "Could not open the safetensors folder.");
        button.textContent = originalText;
    }} finally {{
        button.disabled = false;
    }}
}}

async function selectCopyDestinationFolder() {{
    const response = await fetch("/select-destination-folder", {{
        method: "POST",
        headers: {{ "Content-Type": "application/json" }},
        body: JSON.stringify({{}})
    }});
    const result = await response.json();
    if (!response.ok || !result.success) {{
        throw new Error(result.error || "Could not open the Windows folder picker.");
    }}
    return result.cancelled ? null : result.destination;
}}

async function copyCheckpointToFolder(button) {{
    let destination = null;
    try {{
        const settingsResponse = await fetch("/app-settings");
        const settings = await settingsResponse.json();
        if (!settingsResponse.ok || !settings.success) {{
            throw new Error(settings.error || "Could not read the saved destination.");
        }}
        destination = String(settings.comfyui_lora_directory || "").trim();
        if (!destination) destination = await selectCopyDestinationFolder();
    }} catch (error) {{
        alert(error.message || "Could not load the saved destination or open the folder picker.");
        return;
    }}
    if (destination === null) return;
    if (!String(destination).trim()) return;

    const originalText = button.textContent;
    const selector = document.getElementById("versionSelector");
    const versionId = selector ? selector.value : null;
    button.disabled = true;
    button.textContent = "Copying...";
    try {{
        const response = await fetch("/copy-checkpoint", {{
            method: "POST",
            headers: {{ "Content-Type": "application/json" }},
            body: JSON.stringify({{
                entry_id: MODEL_ENTRY_ID,
                destination: String(destination).trim(),
                version_id: versionId
            }})
        }});
        const result = await response.json();
        if (!response.ok || !result.success) {{
            throw new Error(result.error || "Could not copy the SafeTensors file.");
        }}
        alert(result.message + "\\nFiles: " + (result.copied || []).join(", ") + "\\nDestination: " + result.destination);
        button.textContent = "Copied!";
    }} catch (error) {{
        alert(error.message || "Could not copy the SafeTensors file.");
        button.textContent = originalText;
    }} finally {{
        button.disabled = false;
    }}
}}

async function removeCheckpointFromComfyUI(button) {{
    let destination = "";
    try {{
        const settingsResponse = await fetch("/app-settings");
        const settings = await settingsResponse.json();
        if (!settingsResponse.ok || !settings.success) {{
            throw new Error(settings.error || "Could not read the saved ComfyUI destination.");
        }}
        destination = String(settings.comfyui_lora_directory || "").trim();
        if (!destination) destination = await selectCopyDestinationFolder();
        if (destination === null) return;
        if (!String(destination).trim()) {{
            alert("Choose a ComfyUI LoRA folder first.");
            return;
        }}
    }} catch (error) {{
        alert(error.message || "Could not read the saved ComfyUI destination.");
        return;
    }}
    if (!confirm("Remove the checkpoint files copied for this LoRA from the configured ComfyUI folder? The original downloaded archive will not be touched.")) return;
    const oldText = button.textContent;
    button.disabled = true;
    button.textContent = "Removing...";
    try {{
        const response = await fetch("/remove-comfyui-copy", {{
            method: "POST",
            headers: {{ "Content-Type": "application/json" }},
            body: JSON.stringify({{ entry_id: MODEL_ENTRY_ID, destination }})
        }});
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error || "Could not remove the ComfyUI copies.");
        const removed = (result.removed || []).join(", ");
        const missing = (result.missing || []).length
            ? "\\nAlready missing: " + result.missing.join(", ") : "";
        alert(result.message + (removed ? "\\nFiles: " + removed : "") + missing + "\\nDestination: " + result.destination);
        button.textContent = "Removed!";
    }} catch (error) {{
        alert(error.message || "Could not remove the ComfyUI copies.");
        button.textContent = oldText;
    }} finally {{
        button.disabled = false;
    }}
}}

async function copyText(text, button) {{

    try {{

        if (navigator.clipboard && window.isSecureContext) {{

            await navigator.clipboard.writeText(text);

        }} else {{

            const textarea = document.createElement("textarea");

            textarea.value = text;
            textarea.style.position = "fixed";
            textarea.style.opacity = "0";

            document.body.appendChild(textarea);
            textarea.select();

            const success = document.execCommand("copy");

            textarea.remove();

            if (!success) {{
                throw new Error("Copy failed");
            }}

        }}

        const originalText = button.textContent;

        button.textContent = "Copied!";

        setTimeout(() => {{
            button.textContent = originalText;
        }}, 1500);

    }} catch (error) {{

        button.textContent = "Copy failed";

    }}

}}

async function copyPrompt(button) {{

    const prompt = button
        .closest(".prompt-block")
        .querySelector("pre").innerText;

    await copyText(prompt, button);

}}

async function copyTriggerWord(button) {{
    const value = button.closest(".trigger-entry")?.querySelector(".trigger-value")?.textContent?.trim() || "";
    if (value) await copyText(value, button);
}}

async function copyHash(button) {{
    const value = button.closest(".hash-value")?.querySelector("code")?.textContent?.trim() || "";
    if (value) await copyText(value, button);
}}

async function copyTriggerWords(button) {{

    const section = button.closest("td") || button.parentElement;

    const words = Array.from(
        section.querySelectorAll(".trigger-value")
    ).map(word => word.textContent.trim());

    const text = words.join(", ");

    if (text) {{
        await copyText(text, button);
    }}

}}

function changeVersion(id) {{

    document.querySelectorAll(".version-content").forEach(section => {{
        section.classList.remove("active");
    }});

    const selected = document.getElementById("version-" + id);

    if (selected) {{
        selected.classList.add("active");
        const source = selected.querySelector(".version-details-source");
        const target = document.getElementById("selectedVersionDetails");
        if (source && target) target.innerHTML = source.innerHTML;
    }}

}}

function openViewer(src) {{

    document.getElementById("viewerImage").src = src;

    document.getElementById("viewer").style.display = "flex";

}}

function closeViewer() {{

    document.getElementById("viewer").style.display = "none";

}}

const selector = document.getElementById("versionSelector");

if (selector.options.length > 0) {{
    changeVersion(selector.value);
}}

</script>

</body>
</html>
"""

    output = Path(output_path) if output_path is not None else root / "index.html"

    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(page, encoding="utf-8")

    return output


if __name__ == "__main__":

    import sys

    if len(sys.argv) > 1:
        folder = Path(sys.argv[1])
    else:
        folder = Path(input("Model folder: ").strip().strip('"'))

    result = generate_offline_site(folder)

    print("\nOffline website created:")
    print(result)
