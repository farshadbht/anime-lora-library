import fs from "node:fs";
import path from "node:path";

function readJson(filePath: string): Record<string, any> {
  return JSON.parse(fs.readFileSync(filePath, "utf-8"));
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return char;
    }
  });
}

export function generateOfflineSite(modelFolder: string): string {
  const root = path.resolve(modelFolder);
  const model = readJson(path.join(root, "Metadata.json"));
  const archive = readJson(path.join(root, "ArchiveIndex.json"));

  const modelName = String(model.name || "Unknown Model");
  const creator = model.creator || {};
  const creatorName = String(creator.username || "Unknown Creator");
  const creatorAvatar = String(creator.image || "");
  const creatorUrl = `https://civitai.com/user/${encodeURIComponent(creatorName)}`;

  const descriptionPath = path.join(root, "Description", "Description.html");
  const description = fs.existsSync(descriptionPath)
    ? fs.readFileSync(descriptionPath, "utf-8")
    : "<p>No description available.</p>";

  const versionsHtml: string[] = [];
  const galleryHtml: string[] = [];

  for (const version of archive.versions || []) {
    const versionId = version.id;
    const versionName = String(version.name || "Version");
    const versionFolder = path.join(
      root,
      "Versions",
      version.folder ? path.basename(version.folder) : `${versionName} [${versionId}]`
    );

    const versionMetadataPath = path.join(versionFolder, "VersionMetadata.json");
    const versionMetadata = fs.existsSync(versionMetadataPath)
      ? readJson(versionMetadataPath)
      : {};

    const trainedWords: any[] = versionMetadata.trainedWords || [];
    const triggerWords: string[] = [];
    for (const rawWord of trainedWords) {
      const word =
        rawWord && typeof rawWord === "object"
          ? rawWord.word || rawWord.name
          : rawWord;
      if (word) {
        triggerWords.push(String(word));
      }
    }

    const triggerHtml = triggerWords
      .map((word) => `<span class="trigger-word">${escapeHtml(word)}</span>`)
      .join("");

    versionsHtml.push(
      `<option value="${escapeHtml(versionId)}">${escapeHtml(versionName)}</option>`
    );

    const imagesFolder = path.join(versionFolder, "Images");
    const metadataFolder = path.join(versionFolder, "Image_Metadata");

    const images = fs.existsSync(imagesFolder)
      ? fs
          .readdirSync(imagesFolder)
          .sort()
          .map((name) => path.join(imagesFolder, name))
          .filter((p) => fs.statSync(p).isFile())
      : [];

    const imageCards: string[] = [];
    for (let i = 0; i < images.length; i++) {
      const index = i + 1;
      const imagePath = images[i];
      const numStr = String(index).padStart(3, "0");
      const metadataPath = path.join(metadataFolder, `image_${numStr}.json`);
      const metadata = fs.existsSync(metadataPath) ? readJson(metadataPath) : {};
      const meta = metadata.meta || {};

      const prompt = escapeHtml(String(meta.prompt || "Not available"));
      const negative = escapeHtml(String(meta.negativePrompt || "Not available"));

      const details: Record<string, unknown> = {
        Seed: meta.seed ?? "N/A",
        Checkpoint: meta.Model ?? "N/A",
        Steps: meta.steps ?? "N/A",
        Sampler: meta.sampler ?? "N/A",
        "CFG Scale": meta.cfgScale ?? "N/A",
        Width: meta.width ?? "N/A",
        Height: meta.height ?? "N/A",
      };

      const detailHtml = Object.entries(details)
        .map(([k, v]) => `<div><b>${escapeHtml(k)}:</b> ${escapeHtml(v)}</div>`)
        .join("");

      const imageUrl = path.relative(root, imagePath).split(path.sep).join("/");

      imageCards.push(`
            <article class="image-card">
                <img
                    src="${escapeHtml(imageUrl)}"
                    onclick="openViewer(this.src)"
                    loading="lazy"
                >
                <div class="image-info">
                    <h3>Image ${index}</h3>
                    <details>
                        <summary>Generation Information</summary>
                        <div class="details">
                            ${detailHtml}
                        </div>
                        <div class="prompt-block">
                            <div class="prompt-heading">
                                <h4>Positive Prompt</h4>
                                <button onclick="copyPrompt(this)">Copy</button>
                            </div>
                            <pre>${prompt}</pre>
                        </div>
                        <div class="prompt-block">
                            <div class="prompt-heading">
                                <h4>Negative Prompt</h4>
                                <button onclick="copyPrompt(this)">Copy</button>
                            </div>
                            <pre>${negative}</pre>
                        </div>
                    </details>
                </div>
            </article>`);
    }

    galleryHtml.push(`
        <section class="version-content" id="version-${escapeHtml(versionId)}">
            <h2>${escapeHtml(versionName)}</h2>
            <div class="gallery">
                ${imageCards.join("")}
            </div>
            <div class="trigger-section">
                <div class="trigger-heading">
                    <h3>Trigger Words</h3>
                    <button
                        class="copy-trigger-button"
                        onclick="copyTriggerWords(this)"
                        ${triggerWords.length === 0 ? "disabled" : ""}
                    >
                        Copy All
                    </button>
                </div>
                <div class="trigger-list">
                    ${triggerHtml || "<span>No trigger words available.</span>"}
                </div>
            </div>
        </section>`);
  }

  const avatarHtml = creatorAvatar
    ? `<img class="avatar" src="${escapeHtml(creatorAvatar)}">`
    : "";
  const modelFolderName = JSON.stringify(path.basename(root));

  const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(modelName)}</title>
<style>
* { box-sizing: border-box; }
body {
    margin: 0;
    background: #17171d;
    color: #eeeef4;
    font-family: Arial, sans-serif;
}
header {
    background: #22222b;
    padding: 22px 5%;
    border-bottom: 1px solid #383842;
}
.header-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-bottom: 18px;
}
.back-button,
.open-folder-button {
    display: inline-block;
    margin-bottom: 0;
    padding: 9px 15px;
    background: #49316b;
    color: white;
    text-decoration: none;
    border-radius: 7px;
    font-size: 13px;
    transition: background 0.2s;
}
.back-button:hover { background: #68449a; }
.open-folder-button {
    background: #347e75;
    border: 0;
    cursor: pointer;
}
.open-folder-button:hover { background: #41988d; }
.folder-status {
    color: #aaa;
    font-size: 12px;
}
h1 { margin: 0 0 15px; font-size: 28px; }
.creator {
    display: flex;
    align-items: center;
    gap: 12px;
    color: #aaa;
}
.creator a { color: #c9a7ff; text-decoration: none; }
.creator a:hover { color: #e4caff; text-decoration: underline; }
.avatar {
    width: 42px;
    height: 42px;
    border-radius: 50%;
    object-fit: cover;
}
main {
    max-width: 1400px;
    margin: auto;
    padding: 25px;
}
.panel {
    background: #22222b;
    padding: 22px;
    border-radius: 10px;
    margin-bottom: 25px;
}
.description {
    line-height: 1.7;
    overflow-wrap: anywhere;
}
.description img { max-width: 100%; height: auto; }
.description a { color: #8c9eff; }
select {
    background: #30303b;
    color: white;
    border: 1px solid #555;
    padding: 12px;
    border-radius: 7px;
    min-width: 220px;
}
.gallery {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
    gap: 18px;
}
.image-card {
    background: #252530;
    border-radius: 10px;
    overflow: hidden;
}
.image-card img {
    width: 100%;
    display: block;
    cursor: zoom-in;
}
.image-info { padding: 14px; }
details { margin-top: 12px; }
summary { cursor: pointer; color: #a9b4ff; }
.details { line-height: 1.8; margin-top: 12px; }
pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: #17171d;
    padding: 12px;
    border-radius: 7px;
    font-size: 12px;
}
.trigger-section {
    background: #292438;
    padding: 16px;
    border-radius: 9px;
    margin: 20px 0;
}
.trigger-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
}
.trigger-section h3 { margin: 0; color: #c9a7ff; }
.trigger-list {
    display: flex;
    flex-wrap: wrap;
    gap: 9px;
}
.trigger-word {
    background: #49316b;
    color: #e4caff;
    padding: 7px 12px;
    border-radius: 7px;
    font-size: 13px;
}
.copy-trigger-button,
.prompt-heading button {
    background: #49316b;
    color: white;
    border: none;
    padding: 7px 13px;
    border-radius: 6px;
    cursor: pointer;
    white-space: nowrap;
}
.copy-trigger-button:hover,
.prompt-heading button:hover { background: #68449a; }
.copy-trigger-button:disabled { opacity: 0.45; cursor: not-allowed; }
.prompt-block { margin-top: 15px; }
.prompt-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
}
#viewer {
    display: none;
    position: fixed;
    inset: 0;
    background: rgba(0,0,0,.95);
    z-index: 100;
    justify-content: center;
    align-items: center;
    cursor: zoom-out;
}
#viewer img { max-width: 95%; max-height: 95%; object-fit: contain; }
.version-content { display: none; }
.version-content.active { display: block; }
footer { text-align: center; padding: 30px; color: #888; }
</style>
</head>
<body>
<header>
    <div class="header-actions">
        <a class="back-button" href="../index.html">&#8592; Back to Library</a>
        <button class="open-folder-button" type="button" onclick="openModelFolder(this)">Open LoRA Folder</button>
        <span class="folder-status" id="folder-status"></span>
    </div>
    <h1>${escapeHtml(modelName)}</h1>
    <div class="creator">
        ${avatarHtml}
        <span>
            Created by
            <a href="${escapeHtml(creatorUrl)}" target="_blank" rel="noopener noreferrer">
                <b>${escapeHtml(creatorName)}</b>
            </a>
        </span>
    </div>
</header>
<main>
    <section class="panel">
        <h2>Model Versions</h2>
        <select id="versionSelector" onchange="changeVersion(this.value)">
            ${versionsHtml.join("")}
        </select>
    </section>
    ${galleryHtml.join("")}
    <section class="panel">
        <h2>Model Description</h2>
        <div class="description">
            ${description}
        </div>
    </section>
</main>
<div id="viewer" onclick="closeViewer()">
    <img id="viewerImage" src="">
</div>
<footer>
    Offline model archive · Generated by Anime LoRA Library
</footer>
<script>
const MODEL_FOLDER = ${modelFolderName};

async function openModelFolder(button) {
    const originalText = button.textContent;
    const status = document.getElementById("folder-status");
    button.disabled = true;
    button.textContent = "Opening...";
    status.textContent = "";

    try {
        const response = await fetch("/open-folder", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ folder: MODEL_FOLDER })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.error || "Could not open the model folder.");
        }
        button.textContent = "Folder Opened";
    } catch (error) {
        status.textContent = error.message || "Could not open the model folder.";
        button.textContent = originalText;
    } finally {
        button.disabled = false;
    }
}

async function copyText(text, button) {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
        } else {
            const textarea = document.createElement("textarea");
            textarea.value = text;
            textarea.style.position = "fixed";
            textarea.style.opacity = "0";
            document.body.appendChild(textarea);
            textarea.select();
            const success = document.execCommand("copy");
            textarea.remove();
            if (!success) throw new Error("Copy failed");
        }
        const originalText = button.textContent;
        button.textContent = "Copied!";
        setTimeout(() => { button.textContent = originalText; }, 1500);
    } catch {
        button.textContent = "Copy failed";
    }
}

async function copyPrompt(button) {
    const prompt = button.closest(".prompt-block").querySelector("pre").innerText;
    await copyText(prompt, button);
}

async function copyTriggerWords(button) {
    const section = button.closest(".trigger-section");
    const words = Array.from(section.querySelectorAll(".trigger-word")).map(w => w.textContent.trim());
    const text = words.join(", ");
    if (text) await copyText(text, button);
}

function changeVersion(id) {
    document.querySelectorAll(".version-content").forEach(section => section.classList.remove("active"));
    const selected = document.getElementById("version-" + id);
    if (selected) selected.classList.add("active");
}

function openViewer(src) {
    document.getElementById("viewerImage").src = src;
    document.getElementById("viewer").style.display = "flex";
}

function closeViewer() {
    document.getElementById("viewer").style.display = "none";
}

const selector = document.getElementById("versionSelector");
if (selector && selector.options.length > 0) {
    changeVersion(selector.value);
}
</script>
</body>
</html>`;

  const output = path.join(root, "index.html");
  fs.writeFileSync(output, page, "utf-8");
  return output;
}
