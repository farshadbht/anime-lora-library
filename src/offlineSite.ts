import fs from "node:fs";
import path from "node:path";
import { injectEditContextMenu } from "./editContextMenu.js";

function readJson<T = Record<string, any>>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf-8")) as T;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function detailsRow(label: string, valueHtml: string): string {
  return `<tr><th scope="row">${escapeHtml(label)}</th><td>${valueHtml}</td></tr>`;
}

export interface OfflineSiteOptions {
  entryId?: string | null;
  outputPath?: string | null;
  assetUrlPrefix?: string | null;
}

export function generateOfflineSite(
  modelFolder: string,
  options: OfflineSiteOptions = {}
): string {
  const root = path.resolve(modelFolder);
  const entryId = options.entryId ?? null;
  const outputPath = options.outputPath ?? null;
  const assetUrlPrefix = options.assetUrlPrefix ?? null;

  const model = readJson<Record<string, any>>(path.join(root, "Metadata.json"));
  const archive = readJson<Record<string, any>>(path.join(root, "ArchiveIndex.json"));

  if (!model || typeof model !== "object" || Array.isArray(model) || !archive || typeof archive !== "object" || Array.isArray(archive)) {
    throw new Error("The model archive metadata is not a valid JSON object.");
  }

  const versions = archive.versions || [];
  if (
    !Array.isArray(versions) ||
    versions.some((v: any) => !v || typeof v !== "object" || v.id === undefined || v.id === null)
  ) {
    throw new Error("The model archive contains an invalid version list.");
  }

  const localEditsPath = path.join(root, "LocalEdits.json");
  let localEdits: Record<string, any> = {};
  if (fs.existsSync(localEditsPath) && fs.statSync(localEditsPath).isFile()) {
    try {
      const parsed = readJson<Record<string, any>>(localEditsPath);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        localEdits = parsed;
      }
    } catch {
      localEdits = {};
    }
  }

  const modelName = String(localEdits.display_name || model.name || "Unknown Model");
  const creator = model.creator || {};
  let creatorName = "Unknown Creator";
  let creatorAvatar = "";
  if (creator && typeof creator === "object" && !Array.isArray(creator)) {
    creatorName = String(creator.username || "Unknown Creator");
    creatorAvatar = String(creator.image || "");
  } else if (creator) {
    creatorName = String(creator);
  }
  const creatorUrl = `https://civitai.com/user/${encodeURIComponent(creatorName)}`;

  const descriptionPath = path.join(root, "Description", "Description.html");
  let description = "<p>No description available.</p>";
  try {
    if (fs.existsSync(descriptionPath) && fs.statSync(descriptionPath).isFile()) {
      description = fs.readFileSync(descriptionPath, "utf-8");
    }
  } catch {
    description = "<p>Description could not be read.</p>";
  }

  const modelStats = model.stats && typeof model.stats === "object" ? model.stats : {};
  const modelBase = Array.isArray(model.baseModels)
    ? model.baseModels
    : model.baseModels
      ? [model.baseModels]
      : [];
  const modelVersions = Array.isArray(model.modelVersions) ? model.modelVersions : [];
  const latestVersion =
    modelVersions.find((item: any) => item && typeof item === "object") || {};

  let publishedAt = String(
    model.publishedAt ||
      model.createdAt ||
      latestVersion.publishedAt ||
      latestVersion.createdAt ||
      "Unknown"
  );
  if (publishedAt !== "Unknown") {
    publishedAt = publishedAt.slice(0, 10);
  }

  const statValues: [string, unknown][] = [
    ["Downloads", modelStats.downloadCount ?? "—"],
    ["Favorites", modelStats.favoriteCount ?? "—"],
    ["Likes", modelStats.thumbsUpCount ?? modelStats.likes ?? "—"],
  ];
  const statsHtml =
    '<div class="stats-inline">' +
    statValues
      .map(
        ([label, value]) =>
          `<span class="stat-value"><strong>${escapeHtml(value)}</strong><small>${escapeHtml(label)}</small></span>`
      )
      .join("") +
    "</div>";

  const reviewCount =
    modelStats.reviewCount ?? modelStats.ratingCount ?? modelStats.commentCount;
  const reviewRating = modelStats.rating ?? modelStats.reviewRating;
  const reviewParts = [
    reviewRating,
    reviewCount !== undefined && reviewCount !== null ? `${reviewCount} reviews` : null,
  ].filter((v) => v !== null && v !== undefined && v !== "");
  const reviewText = reviewParts.length > 0 ? reviewParts.join(" · ") : "Not available";

  const modelDetailRows: string[] = [
    detailsRow("Type", escapeHtml(model.type || "Unknown")),
    detailsRow("Stats", statsHtml),
    detailsRow("Reviews", escapeHtml(reviewText)),
    detailsRow("Published", escapeHtml(publishedAt)),
  ];

  const versionsHtml: string[] = [];
  const galleryHtml: string[] = [];
  let initialVersionDetailsHtml = `<table class="details-table"><tbody>${modelDetailRows.join("")}</tbody></table>`;

  for (const version of versions) {
    const versionId = version.id;
    const versionName = String(version.name || "Version");
    const versionFolder = path.join(root, "Versions", `${versionName} [${versionId}]`);

    let versionMetadata: Record<string, any> = {};
    const versionMetadataPath = path.join(versionFolder, "VersionMetadata.json");
    try {
      if (fs.existsSync(versionMetadataPath) && fs.statSync(versionMetadataPath).isFile()) {
        const parsed = readJson(versionMetadataPath);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          versionMetadata = parsed;
        }
      }
    } catch {
      versionMetadata = {};
    }

    const trainedWords = versionMetadata.trainedWords || [];
    const triggerWords: string[] = [];
    if (Array.isArray(localEdits.custom_trigger_words) && localEdits.custom_trigger_words.length > 0) {
      for (const wordItem of localEdits.custom_trigger_words) {
        if (wordItem) triggerWords.push(String(wordItem));
      }
    } else if (Array.isArray(trainedWords)) {
      for (const wordItem of trainedWords) {
        const w =
          wordItem && typeof wordItem === "object"
            ? wordItem.word || wordItem.name
            : wordItem;
        if (w) triggerWords.push(String(w));
      }
    }

    let versionFiles: any[] = [];
    const filesMetaPath = path.join(versionFolder, "FilesMetadata.json");
    try {
      if (fs.existsSync(filesMetaPath) && fs.statSync(filesMetaPath).isFile()) {
        const parsed = readJson(filesMetaPath);
        if (Array.isArray(parsed)) versionFiles = parsed;
      } else if (Array.isArray(versionMetadata.files)) {
        versionFiles = versionMetadata.files;
      }
    } catch {
      versionFiles = Array.isArray(versionMetadata.files) ? versionMetadata.files : [];
    }

    const fileRows: string[] = [];
    let firstHashHtml = '<span class="muted">Not available</span>';
    for (const fileMeta of versionFiles) {
      if (!fileMeta || typeof fileMeta !== "object") continue;
      const fileName = String(fileMeta.name || "Unnamed file");
      let sizeKb: number | null =
        fileMeta.sizeKB !== undefined && fileMeta.sizeKB !== null
          ? Number(fileMeta.sizeKB)
          : null;
      if ((sizeKb === null || Number.isNaN(sizeKb)) && fileMeta.size !== undefined && fileMeta.size !== null) {
        const parsedSize = Number(fileMeta.size);
        sizeKb = Number.isFinite(parsedSize) ? parsedSize / 1024 : null;
      }
      const sizeText =
        sizeKb !== null && Number.isFinite(sizeKb)
          ? `${(sizeKb / 1024).toFixed(2)} MB`
          : "Size unavailable";
      const fileInfo =
        fileMeta.metadata && typeof fileMeta.metadata === "object" ? fileMeta.metadata : {};
      const fileType = fileMeta.type || fileInfo.format || "Model file";
      fileRows.push(
        `<div class="file-row"><span>${escapeHtml(fileName)}</span><span>${escapeHtml(fileType)} · ${escapeHtml(sizeText)}</span></div>`
      );

      const hashes =
        fileMeta.hashes && typeof fileMeta.hashes === "object" ? fileMeta.hashes : {};
      if (firstHashHtml.startsWith('<span class="muted"')) {
        for (const alg of ["BLAKE3", "SHA256", "AutoV2", "CRC32"]) {
          const matchKey = Object.keys(hashes).find(
            (k) => k.toLowerCase() === alg.toLowerCase() && hashes[k]
          );
          if (matchKey) {
            firstHashHtml =
              `<div class="hash-value"><span><b>${escapeHtml(alg)}</b> ` +
              `<code>${escapeHtml(hashes[matchKey])}</code></span>` +
              `<button type="button" class="copy-small" onclick="copyHash(this)">Copy</button></div>`;
            break;
          }
        }
      }
    }
    const fileRowsHtml =
      fileRows.length > 0
        ? fileRows.join("")
        : '<span class="muted">No file manifest is available for this version.</span>';

    const settings =
      versionMetadata.settings && typeof versionMetadata.settings === "object"
        ? versionMetadata.settings
        : {};
    const usageItems: string[] = [];
    for (const [key, label] of [
      ["clipSkip", "Clip Skip"],
      ["strength", "Strength"],
    ] as const) {
      const value = settings[key] !== undefined ? settings[key] : versionMetadata[key];
      if (value !== undefined && value !== null) {
        usageItems.push(
          `<span class="usage-tip">${escapeHtml(label)}: ${escapeHtml(value)}</span>`
        );
      }
    }
    const usageHtml =
      usageItems.length > 0
        ? usageItems.join(" ")
        : '<span class="muted">Not specified</span>';

    const triggerEntriesHtml = triggerWords
      .map(
        (word) =>
          `<div class="trigger-entry"><span class="trigger-value">${escapeHtml(word)}</span>` +
          `<button type="button" class="copy-small" onclick="copyTriggerWord(this)">Copy</button></div>`
      )
      .join("");
    const triggerHtml =
      `<div class="trigger-entries">${triggerEntriesHtml}</div>` +
      (triggerWords.length > 0
        ? `<button type="button" class="copy-all-trigger" onclick="copyTriggerWords(this)">Copy All</button>`
        : `<span class="muted">No trigger words available.</span>`);

    const baseModel =
      versionMetadata.baseModel || (modelBase.length > 0 ? modelBase[0] : "Unknown");
    const versionRows = [
      detailsRow("Base Model", escapeHtml(baseModel)),
      detailsRow("Usage Tips", usageHtml),
      detailsRow("Hash", firstHashHtml),
      detailsRow("Trigger Words", triggerHtml),
      detailsRow("Model Files", fileRowsHtml),
    ];
    const versionDetailsTable = `<table class="details-table"><tbody>${[
      ...modelDetailRows,
      ...versionRows,
    ].join("")}</tbody></table>`;

    if (!initialVersionDetailsHtml.includes("Base Model")) {
      initialVersionDetailsHtml = versionDetailsTable;
    }

    versionsHtml.push(`<option value="${escapeHtml(versionId)}">${escapeHtml(versionName)}</option>`);

    const imagesFolder = path.join(versionFolder, "Images");
    const metadataFolder = path.join(versionFolder, "Image_Metadata");
    let images: string[] = [];
    try {
      if (fs.existsSync(imagesFolder) && fs.statSync(imagesFolder).isDirectory()) {
        images = fs
          .readdirSync(imagesFolder)
          .sort()
          .map((name) => path.join(imagesFolder, name))
          .filter((full) => {
            try {
              const st = fs.lstatSync(full);
              return st.isFile() && !st.isSymbolicLink();
            } catch {
              return false;
            }
          });
      }
    } catch {
      images = [];
    }

    const imageCards: string[] = [];
    images.forEach((imagePath, idx) => {
      const index = idx + 1;
      const metaPath = path.join(
        metadataFolder,
        `image_${String(index).padStart(3, "0")}.json`
      );
      let metadata: Record<string, any> = {};
      if (fs.existsSync(metaPath) && fs.statSync(metaPath).isFile()) {
        try {
          const parsed = readJson(metaPath);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            metadata = parsed;
          }
        } catch {
          metadata = {};
        }
      }
      const meta =
        metadata.meta && typeof metadata.meta === "object" && !Array.isArray(metadata.meta)
          ? metadata.meta
          : {};
      const prompt = escapeHtml(meta.prompt || "Not available");
      const negative = escapeHtml(meta.negativePrompt || "Not available");
      const detailEntries: [string, unknown][] = [
        ["Seed", meta.seed ?? "N/A"],
        ["Checkpoint", meta.Model ?? "N/A"],
        ["Steps", meta.steps ?? "N/A"],
        ["Sampler", meta.sampler ?? "N/A"],
        ["CFG Scale", meta.cfgScale ?? "N/A"],
        ["Width", meta.width ?? "N/A"],
        ["Height", meta.height ?? "N/A"],
      ];
      const detailHtml = detailEntries
        .map(([key, value]) => `<div><b>${escapeHtml(key)}:</b> ${escapeHtml(value)}</div>`)
        .join("");

      const relParts = path
        .relative(root, imagePath)
        .split(/[\\/]+/)
        .filter(Boolean);
      const imageUrl =
        assetUrlPrefix && entryId
          ? `${assetUrlPrefix.replace(/\/+$/, "")}/${relParts.map(encodeURIComponent).join("/")}`
          : relParts.map(encodeURIComponent).join("/");

      imageCards.push(`
        <article class="image-card">
          <img src="${escapeHtml(imageUrl)}" onclick="openViewer(this.src)" loading="lazy" alt="">
          <div class="image-info">
            <h3>Image ${index}</h3>
            <details>
              <summary>Generation Information</summary>
              <div class="details">${detailHtml}</div>
              <div class="prompt-block">
                <div class="prompt-heading">
                  <h4>Positive Prompt</h4>
                  <button type="button" onclick="copyPrompt(this)">Copy</button>
                </div>
                <pre>${prompt}</pre>
              </div>
              <div class="prompt-block">
                <div class="prompt-heading">
                  <h4>Negative Prompt</h4>
                  <button type="button" onclick="copyPrompt(this)">Copy</button>
                </div>
                <pre>${negative}</pre>
              </div>
            </details>
          </div>
        </article>
      `);
    });

    galleryHtml.push(`
      <section class="version-content" id="version-${escapeHtml(versionId)}">
        <div class="version-details-source" hidden>${versionDetailsTable}</div>
        <h2>${escapeHtml(versionName)}</h2>
        <div class="gallery">${imageCards.join("")}</div>
      </section>
    `);
  }

  const avatarHtml = creatorAvatar
    ? `<img class="avatar" src="${escapeHtml(creatorAvatar)}" alt="">`
    : "";

  const modelFolderName = JSON.stringify(path.basename(root));
  const modelEntryId = JSON.stringify(entryId ? String(entryId) : null);

  let page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(modelName)}</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; background: #17171d; color: #eeeeF4; font-family: Arial, sans-serif; }
header { background: #22222b; padding: 22px 5%; border-bottom: 1px solid #383842; }
.header-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 14px; }
.back-button, .open-folder-button { display: inline-block; margin-bottom: 0; padding: 9px 15px; background: #49316b; color: white; text-decoration: none; border-radius: 7px; font-size: 13px; transition: background 0.2s; }
.back-button:hover, .open-folder-button:hover { background: #68449a; }
.open-folder-button { padding: 9px 15px; background: #347e75; color: white; border: 0; border-radius: 7px; font-size: 13px; cursor: pointer; transition: background 0.2s; }
.open-folder-button:hover { background: #41988d; }
.open-checkpoint-button { padding: 9px 15px; background: #49316b; color: white; border: 0; border-radius: 7px; font-size: 13px; cursor: pointer; }
.open-checkpoint-button:hover { background: #68449a; }
.copy-checkpoint-button { padding: 9px 15px; background: #347e75; color: white; border: 0; border-radius: 7px; font-size: 13px; cursor: pointer; }
.copy-checkpoint-button:hover { background: #41988d; }
.remove-comfyui-button { padding: 9px 15px; background: #633b49; color: #ffe5ec; border: 1px solid #865064; border-radius: 7px; font-size: 13px; cursor: pointer; }
.remove-comfyui-button:hover { background: #7a4658; }
.remove-comfyui-button:disabled { opacity: .55; cursor: wait; }
.action-status { margin: 0 0 12px; color: #d8c2f4; font-size: 12px; white-space: pre-wrap; }
.action-status:empty { display: none; }
h1 { margin: 0 0 15px; font-size: 28px; }
.creator { display: flex; align-items: center; gap: 12px; color: #aaa; }
.creator a { color: #c9a7ff; text-decoration: none; }
.creator a:hover { color: #e4caff; text-decoration: underline; }
.avatar { width: 42px; height: 42px; border-radius: 50%; object-fit: cover; }
main { max-width: 1400px; margin: auto; padding: 25px; }
.panel { background: #22222b; padding: 22px; border-radius: 10px; margin-bottom: 25px; }
.model-overview { margin-top: 14px; display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(340px, .85fr); gap: 20px; align-items: start; }
.model-overview > .panel { min-width: 0; height: 100%; }
.description-panel .description { line-height: 1.7; overflow-wrap: anywhere; }
.description-panel .description img { max-width: 100%; height: auto; }
.details-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 12px; }
.details-table th, .details-table td { padding: 10px 8px; border-bottom: 1px solid #383842; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
.details-table th { width: 112px; color: #aaa; font-weight: 500; }
.details-table tr:last-child th, .details-table tr:last-child td { border-bottom: 0; }
.stats-inline { display: flex; flex-wrap: wrap; gap: 8px; }
.stat-value { display: flex; flex-direction: column; gap: 2px; min-width: 72px; padding: 6px 8px; border-radius: 6px; background: #292934; }
.stat-value strong { font-size: 13px; color: #eee; }
.stat-value small { color: #999; font-size: 10px; }
.usage-tip { display: inline-block; padding: 5px 8px; margin: 0 5px 4px 0; border-radius: 6px; background: #293d45; color: #9ee3e6; }
.hash-value { display: flex; align-items: flex-start; gap: 8px; justify-content: space-between; }
.hash-value code { overflow-wrap: anywhere; color: #ccc; font-size: 10px; }
.trigger-entries { display: flex; flex-direction: column; gap: 7px; }
.trigger-entry { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 7px 8px; border-radius: 7px; background: #49316b; color: #e4caff; }
.trigger-value { min-width: 0; overflow-wrap: anywhere; line-height: 1.5; }
.copy-small, .copy-all-trigger { flex: 0 0 auto; background: #68449a; color: #fff; border: 0; border-radius: 5px; padding: 5px 9px; cursor: pointer; font-size: 10px; }
.copy-all-trigger { margin-top: 8px; }
.version-details-source { display: none; }
.muted { color: #999; font-size: 12px; }
@media (max-width: 900px) { .model-overview { grid-template-columns: 1fr; } }
.description { line-height: 1.7; overflow-wrap: anywhere; }
.description img { max-width: 100%; height: auto; }
.description a { color: #8c9eff; }
select { background: #30303b; color: white; border: 1px solid #555; padding: 12px; border-radius: 7px; min-width: 220px; }
.gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 18px; }
.image-card { display: flex; flex-direction: column; height: 100%; background: #252530; border-radius: 10px; overflow: hidden; }
.image-card img { width: 100%; height: 260px; flex: 0 0 260px; object-fit: contain; background: #17171d; display: block; cursor: zoom-in; }
.image-info { display: flex; flex: 1 1 auto; flex-direction: column; padding: 14px; }
.image-info > details { margin-top: auto; }
details { margin-top: 12px; }
summary { cursor: pointer; color: #a9b4ff; }
.details { line-height: 1.8; margin-top: 12px; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; background: #17171d; padding: 12px; border-radius: 7px; font-size: 12px; }
.prompt-block { margin-top: 15px; }
.prompt-heading { display: flex; align-items: center; justify-content: space-between; }
.prompt-heading button { background: #49316b; color: white; border: none; padding: 7px 13px; border-radius: 6px; cursor: pointer; white-space: nowrap; }
.prompt-heading button:hover { background: #68449a; }
#viewer { display: none; position: fixed; inset: 0; background: rgba(0,0,0,.95); z-index: 100; justify-content: center; align-items: center; cursor: zoom-out; }
#viewer img { max-width: 95%; max-height: 95%; object-fit: contain; }
.version-content { display: none; }
.version-content.active { display: block; }
footer { text-align: center; padding: 30px; color: #888; }
.modal-backdrop { position: fixed; inset: 0; z-index: 500; background: rgba(10,10,16,.78); display: none; align-items: center; justify-content: center; padding: 16px; }
.modal-backdrop.open { display: flex; }
.modal-box { width: 100%; max-width: 440px; background: #22222b; border: 1px solid #51465f; border-radius: 10px; padding: 20px; box-shadow: 0 18px 40px #000a; }
.modal-box h3 { margin: 0 0 8px; font-size: 16px; color: #eee; }
.modal-box p { margin: 0 0 16px; color: #bbb; font-size: 12px; line-height: 1.6; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; }
.modal-actions button { border: 0; border-radius: 6px; padding: 9px 14px; color: white; cursor: pointer; }
</style>
</head>
<body>
<header>
  <div class="header-actions">
    <a class="back-button" href="/downloads/index.html">&#8592; Back to Library</a>
    <button class="open-folder-button" type="button" onclick="openModelFolder(this)">Open LoRA Folder</button>
    <button class="open-checkpoint-button" type="button" onclick="openCheckpointFolder(this)">Open Safetensors Folder</button>
    <button class="copy-checkpoint-button" type="button" onclick="copyCheckpointToFolder(this)">Copy Safetensors to Folder</button>
    <button class="remove-comfyui-button" type="button" onclick="removeCheckpointFromComfyUI(this)">Remove from ComfyUI</button>
  </div>
  <div id="action-status" class="action-status" role="status"></div>
  <h1>${escapeHtml(modelName)}</h1>
  <div class="creator">
    ${avatarHtml}
    <span>Created by <a href="${escapeHtml(creatorUrl)}" target="_blank" rel="noopener noreferrer"><b>${escapeHtml(creatorName)}</b></a></span>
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
  <section class="model-overview" data-layout-position="after-gallery" data-trigger-style="purple-v1" data-image-layout="aligned-v1" data-comfyui-remove="tracked-v1">
    <section class="panel description-panel">
      <h2>Model Description</h2>
      ${localEdits.custom_notes ? `<div class="panel" style="background:#292934;margin-bottom:14px"><h3>Curator Notes</h3><div style="white-space:pre-wrap">${escapeHtml(localEdits.custom_notes)}</div></div>` : ""}
      <div class="description">${description}</div>
    </section>
    <aside class="panel model-details-panel">
      <h2>Model Details</h2>
      <div id="selectedVersionDetails">${initialVersionDetailsHtml}</div>
    </aside>
  </section>
</main>
<div id="viewer" onclick="closeViewer()">
  <img id="viewerImage" src="" alt="">
</div>
<div id="modal" class="modal-backdrop" role="dialog" aria-modal="true">
  <div class="modal-box">
    <h3 id="modal-title">Confirm</h3>
    <p id="modal-message"></p>
    <div class="modal-actions">
      <button type="button" id="modal-no" style="background:#302a3a">Cancel</button>
      <button type="button" id="modal-yes" style="background:#633b49">Confirm</button>
    </div>
  </div>
</div>
<footer>Offline model archive · Generated by Civitai Downloader</footer>
<script>
const MODEL_FOLDER = ${modelFolderName};
const MODEL_ENTRY_ID = ${modelEntryId};
if (window.location.protocol === "file:") {
  document.querySelector(".back-button").href = "../index.html";
} else {
  document.querySelector(".back-button").href = "/downloads/index.html";
}
function showActionStatus(msg) {
  document.getElementById("action-status").textContent = msg || "";
}
function showConfirm(title, message) {
  return new Promise(resolve => {
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-message").textContent = message;
    const modal = document.getElementById("modal");
    modal.classList.add("open");
    const cleanup = ans => {
      modal.classList.remove("open");
      document.getElementById("modal-yes").removeEventListener("click", onYes);
      document.getElementById("modal-no").removeEventListener("click", onNo);
      resolve(ans);
    };
    const onYes = () => cleanup(true);
    const onNo = () => cleanup(false);
    document.getElementById("modal-yes").addEventListener("click", onYes);
    document.getElementById("modal-no").addEventListener("click", onNo);
  });
}
async function openModelFolder(button) {
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "Opening...";
  try {
    const response = await fetch("/open-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder: MODEL_FOLDER, entry_id: MODEL_ENTRY_ID })
    });
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error || "Could not open the model folder.");
    }
    button.textContent = "Folder Opened";
    showActionStatus("");
  } catch (error) {
    showActionStatus(error.message || "Could not open the model folder.");
    button.textContent = originalText;
  } finally {
    button.disabled = false;
  }
}
async function openCheckpointFolder(button) {
  const originalText = button.textContent;
  const selector = document.getElementById("versionSelector");
  const versionId = selector ? selector.value : null;
  button.disabled = true;
  button.textContent = "Opening...";
  try {
    const response = await fetch("/open-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folder: MODEL_FOLDER,
        entry_id: MODEL_ENTRY_ID,
        target: "checkpoints",
        version_id: versionId
      })
    });
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error || "Could not open the safetensors folder.");
    }
    button.textContent = "Folder Opened";
    showActionStatus("");
  } catch (error) {
    showActionStatus(error.message || "Could not open the safetensors folder.");
    button.textContent = originalText;
  } finally {
    button.disabled = false;
  }
}
async function selectCopyDestinationFolder() {
  const response = await fetch("/select-destination-folder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({})
  });
  const result = await response.json();
  if (!response.ok || !result.success) {
    throw new Error(result.error || "Configure your ComfyUI LoRA folder in Settings first.");
  }
  return result.cancelled ? null : result.destination;
}
async function copyCheckpointToFolder(button) {
  let destination = null;
  try {
    const settingsResponse = await fetch("/app-settings");
    const settings = await settingsResponse.json();
    if (!settingsResponse.ok || !settings.success) {
      throw new Error(settings.error || "Could not read the saved destination.");
    }
    destination = String(settings.comfyui_lora_directory || "").trim();
    if (!destination) destination = await selectCopyDestinationFolder();
  } catch (error) {
    showActionStatus(error.message || "Could not load the saved destination.");
    return;
  }
  if (destination === null || !String(destination).trim()) return;
  const originalText = button.textContent;
  const selector = document.getElementById("versionSelector");
  const versionId = selector ? selector.value : null;
  button.disabled = true;
  button.textContent = "Copying...";
  try {
    const response = await fetch("/copy-checkpoint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entry_id: MODEL_ENTRY_ID,
        destination: String(destination).trim(),
        version_id: versionId
      })
    });
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error || "Could not copy the SafeTensors file.");
    }
    showActionStatus(result.message + "\\nFiles: " + (result.copied || []).join(", ") + "\\nDestination: " + result.destination);
    button.textContent = "Copied!";
  } catch (error) {
    showActionStatus(error.message || "Could not copy the SafeTensors file.");
    button.textContent = originalText;
  } finally {
    button.disabled = false;
  }
}
async function removeCheckpointFromComfyUI(button) {
  let destination = "";
  try {
    const settingsResponse = await fetch("/app-settings");
    const settings = await settingsResponse.json();
    if (!settingsResponse.ok || !settings.success) {
      throw new Error(settings.error || "Could not read the saved ComfyUI destination.");
    }
    destination = String(settings.comfyui_lora_directory || "").trim();
    if (!destination) destination = await selectCopyDestinationFolder();
    if (destination === null) return;
    if (!String(destination).trim()) {
      showActionStatus("Choose a ComfyUI LoRA folder in Settings first.");
      return;
    }
  } catch (error) {
    showActionStatus(error.message || "Could not read the saved ComfyUI destination.");
    return;
  }
  const ok = await showConfirm(
    "Remove from ComfyUI",
    "Remove the checkpoint files copied for this LoRA from the configured ComfyUI folder? The original downloaded archive will not be touched."
  );
  if (!ok) return;
  const oldText = button.textContent;
  button.disabled = true;
  button.textContent = "Removing...";
  try {
    const response = await fetch("/remove-comfyui-copy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entry_id: MODEL_ENTRY_ID, destination })
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Could not remove the ComfyUI copies.");
    const removed = (result.removed || []).join(", ");
    const missing = (result.missing || []).length
      ? "\\nAlready missing: " + result.missing.join(", ") : "";
    showActionStatus(result.message + (removed ? "\\nFiles: " + removed : "") + missing + "\\nDestination: " + result.destination);
    button.textContent = "Removed!";
  } catch (error) {
    showActionStatus(error.message || "Could not remove the ComfyUI copies.");
    button.textContent = oldText;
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
async function copyTriggerWord(button) {
  const value = button.closest(".trigger-entry")?.querySelector(".trigger-value")?.textContent?.trim() || "";
  if (value) await copyText(value, button);
}
async function copyHash(button) {
  const value = button.closest(".hash-value")?.querySelector("code")?.textContent?.trim() || "";
  if (value) await copyText(value, button);
}
async function copyTriggerWords(button) {
  const section = button.closest("td") || button.parentElement;
  const words = Array.from(section.querySelectorAll(".trigger-value")).map(w => w.textContent.trim());
  const text = words.join(", ");
  if (text) await copyText(text, button);
}
function changeVersion(id) {
  document.querySelectorAll(".version-content").forEach(section => {
    section.classList.remove("active");
  });
  const selected = document.getElementById("version-" + id);
  if (selected) {
    selected.classList.add("active");
    const source = selected.querySelector(".version-details-source");
    const target = document.getElementById("selectedVersionDetails");
    if (source && target) target.innerHTML = source.innerHTML;
  }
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

  page = injectEditContextMenu(page);
  const output = outputPath ? path.resolve(outputPath) : path.join(root, "index.html");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, page, "utf-8");
  return output;
}
