import fs from "node:fs";
import path from "node:path";
import { injectEditContextMenu } from "./editContextMenu.js";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function localFileUrl(entryId: string, relativePath: string): string {
  const parts = relativePath
    .split(/[\\/]+/)
    .filter(Boolean)
    .map((part) => encodeURIComponent(part));
  return `/library-files/${encodeURIComponent(entryId)}/${parts.join("/")}`;
}

function collectImagesSorted(root: string): string[] {
  const results: string[] = [];
  function walk(dir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        results.push(fullPath);
      }
    }
  }
  walk(root);
  return results.sort().slice(0, 120);
}

export function generateExternalModelPage(
  entry: Record<string, any>,
  pagePath: string
): string {
  const root = fs.realpathSync(String(entry.storage_path || ""));
  const entryId = String(entry.id || "");
  const metadata =
    entry.metadata && typeof entry.metadata === "object" && !Array.isArray(entry.metadata)
      ? entry.metadata
      : {};
  const modelName = String(entry.name || metadata.name || path.basename(root));
  const creator = metadata.creator || {};
  const creatorName =
    creator && typeof creator === "object" ? creator.username || "Unknown" : String(creator);

  const checkpointFiles: string[] = Array.isArray(entry.checkpoint_files)
    ? entry.checkpoint_files
    : [];
  const checkpointCards: string[] = [];
  let safetensorsFound = false;

  for (const relative of checkpointFiles) {
    try {
      const candidate = path.isAbsolute(relative) ? relative : path.join(root, relative);
      const realCandidate = fs.realpathSync(candidate);
      const rel = path.relative(root, realCandidate);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
      const stat = fs.statSync(realCandidate);
      const ext = path.extname(realCandidate).toLowerCase();
      if (ext === ".safetensors") safetensorsFound = true;
      const url = localFileUrl(entryId, rel);
      const sizeStr =
        stat.size >= 1024 ** 3
          ? `${(stat.size / 1024 ** 3).toFixed(2)} GB`
          : `${(stat.size / 1024 ** 2).toFixed(1)} MB`;
      checkpointCards.push(
        `<li><a href="${escapeHtml(url)}" download>${escapeHtml(path.basename(realCandidate))}</a><span>${escapeHtml(sizeStr)}</span></li>`
      );
    } catch {
      continue;
    }
  }

  const imageFiles = collectImagesSorted(root);
  const imageCards: string[] = [];
  for (const imagePath of imageFiles) {
    try {
      const realImage = fs.realpathSync(imagePath);
      const rel = path.relative(root, realImage);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
      const url = localFileUrl(entryId, rel);
      imageCards.push(
        `<a class="image-card" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><img loading="lazy" src="${escapeHtml(url)}" alt=""></a>`
      );
    } catch {
      continue;
    }
  }

  let description = metadata.description || "No description was found in this folder.";
  if (typeof description !== "string") {
    description = JSON.stringify(description, null, 2);
  }

  const stats = metadata.stats && typeof metadata.stats === "object" ? metadata.stats : {};
  let baseModels = metadata.baseModels ?? metadata.base_models ?? [];
  if (!Array.isArray(baseModels)) baseModels = baseModels ? [baseModels] : [];

  const modelVersions: any[] = Array.isArray(metadata.modelVersions) ? metadata.modelVersions : [];
  const latestVersion =
    modelVersions.length > 0 && modelVersions[0] && typeof modelVersions[0] === "object"
      ? modelVersions[0]
      : {};
  const versionSettings =
    latestVersion.settings && typeof latestVersion.settings === "object"
      ? latestVersion.settings
      : {};

  const usageItems: string[] = [];
  if (versionSettings.clipSkip !== undefined && versionSettings.clipSkip !== null) {
    usageItems.push(`Clip Skip: ${versionSettings.clipSkip}`);
  }
  if (versionSettings.strength !== undefined && versionSettings.strength !== null) {
    usageItems.push(`Strength: ${versionSettings.strength}`);
  }
  const usageTips = usageItems.length > 0 ? usageItems.join(", ") : "Not specified";

  const versionFiles: any[] = Array.isArray(latestVersion.files) ? latestVersion.files : [];
  let hashText = "Not available";
  for (const modelFile of versionFiles) {
    const hashes =
      modelFile && typeof modelFile === "object" && modelFile.hashes && typeof modelFile.hashes === "object"
        ? modelFile.hashes
        : {};
    for (const alg of ["BLAKE3", "SHA256", "AutoV2", "CRC32"]) {
      if (hashes[alg]) {
        hashText = `${alg}: ${hashes[alg]}`;
        break;
      }
    }
    if (hashText !== "Not available") break;
  }

  const reviewCount = stats.reviewCount ?? stats.ratingCount ?? stats.commentCount;
  const reviewRating = stats.rating ?? stats.reviewRating;
  const reviewParts = [
    reviewRating,
    reviewCount !== undefined && reviewCount !== null ? `${reviewCount} reviews` : null,
  ].filter((v) => v !== null && v !== undefined && v !== "");
  const reviews = reviewParts.length > 0 ? reviewParts.join(" · ") : "Not available";

  const detailRows: [string, unknown][] = [
    ["Type", metadata.type || "Unknown"],
    [
      "Published",
      String(
        metadata.publishedAt ||
          metadata.createdAt ||
          latestVersion.publishedAt ||
          latestVersion.createdAt ||
          "Unknown"
      ).slice(0, 10),
    ],
    ["Last updated", String(metadata.updatedAt || "Unknown").slice(0, 10)],
    ["Base Model", baseModels.map(String).join(", ") || "Unknown"],
    ["Downloads", stats.downloadCount ?? "Unknown"],
    ["Likes", stats.thumbsUpCount ?? stats.likes ?? "Unknown"],
    ["Favorites", stats.favoriteCount ?? "Unknown"],
    ["Reviews", reviews],
    ["Usage Tips", usageTips],
    ["Hash", hashText],
  ];

  const trainedWords = metadata.trainedWords || metadata.trained_words || [];
  const triggerWords: string[] = [];
  if (Array.isArray(trainedWords)) {
    for (const item of trainedWords) {
      const word = item && typeof item === "object" ? item.word || item.name : item;
      if (word) triggerWords.push(String(word));
    }
  }

  const triggerEntriesHtml = triggerWords
    .map(
      (word) =>
        `<div class="trigger-entry"><span class="trigger-value">${escapeHtml(word)}</span><button type="button" onclick="copyWord(this)">Copy</button></div>`
    )
    .join("");
  const triggerHtml =
    `<div class="trigger-entries">${triggerEntriesHtml}</div>` +
    (triggerWords.length > 0
      ? `<button type="button" class="copy-all-trigger" onclick="copyAllWords(this)">Copy All</button>`
      : `<span class="muted">No trigger words were found.</span>`);

  const detailsRowsHtml =
    detailRows
      .filter(([, value]) => value !== null && value !== undefined && value !== "")
      .map(
        ([label, value]) =>
          `<tr><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`
      )
      .join("") + `<tr><th scope="row">Trigger Words</th><td>${triggerHtml}</td></tr>`;
  const detailsHtml = `<table class="details-table"><tbody>${detailsRowsHtml}</tbody></table>`;

  let page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(modelName)}</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#17171d;color:#eeeef4;font:14px Arial,sans-serif}
header{padding:22px 5%;background:#22222b;border-bottom:1px solid #383842}
main{max-width:1200px;margin:25px auto;padding:0 4%}
a{color:#c9a7ff}
.actions{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px}
button,.back{border:0;border-radius:6px;padding:10px 14px;background:#49316b;color:white;text-decoration:none;cursor:pointer}
button:disabled{opacity:.5;cursor:not-allowed}
button.copy-checkpoint-button{background:#347e75}
button.copy-checkpoint-button:hover:not(:disabled){background:#41988d}
.action-status{margin:0 0 12px;color:#d8c2f4;font-size:12px;white-space:pre-wrap;min-height:0}
.action-status:empty{display:none}
.panel{background:#22222b;border:1px solid #383842;border-radius:9px;padding:18px;margin-bottom:16px}
h1{margin:0 0 8px}
.muted{color:#999;font-size:12px}
ul{list-style:none;padding:0;margin:0}
li{display:flex;justify-content:space-between;gap:15px;padding:12px 0;border-bottom:1px solid #383842}
li:last-child{border:0}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px}
.image-card{display:flex;flex-direction:column;height:100%;min-width:0;align-self:stretch}
.image-card img{width:100%;height:260px;flex:0 0 260px;object-fit:contain;background:#17171d;border-radius:6px}
.overview{margin-top:14px;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(340px,.85fr);gap:16px;align-items:start}
.overview>.panel{min-width:0;height:100%}
.remove-comfyui-button{background:#633b49;color:#ffe5ec;border:1px solid #865064}
.remove-comfyui-button:hover:not(:disabled){background:#7a4658}
.description{white-space:normal;line-height:1.7;overflow-wrap:anywhere}
.details-table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px}
.details-table th,.details-table td{padding:10px 8px;border-bottom:1px solid #383842;text-align:left;vertical-align:top;overflow-wrap:anywhere}
.details-table th{width:112px;color:#999;font-weight:500}
.trigger-entries{display:flex;flex-direction:column;gap:7px}
.trigger-entry{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:7px 8px;border-radius:7px;background:#49316b;color:#e4caff}
.trigger-value{min-width:0;overflow-wrap:anywhere;line-height:1.5}
.trigger-entry button,.copy-all-trigger{flex:0 0 auto;background:#68449a;color:#fff;border:0;border-radius:5px;padding:5px 9px;cursor:pointer;font-size:10px}
.copy-all-trigger{margin-top:8px}
.modal-backdrop{position:fixed;inset:0;z-index:500;background:rgba(10,10,16,.78);display:none;align-items:center;justify-content:center;padding:16px}
.modal-backdrop.open{display:flex}
.modal-box{width:100%;max-width:440px;background:#22222b;border:1px solid #51465f;border-radius:10px;padding:20px;box-shadow:0 18px 40px #000a}
.modal-box h3{margin:0 0 8px;font-size:16px;color:#eee}
.modal-box p{margin:0 0 16px;color:#bbb;font-size:12px;line-height:1.6}
.modal-actions{display:flex;justify-content:flex-end;gap:8px}
@media(max-width:900px){.overview{grid-template-columns:1fr}}
</style>
</head>
<body>
<header>
  <div class="actions">
    <a class="back" href="/downloads/index.html">&larr; Back to Library</a>
    <button type="button" onclick="openFolder(this)">Open LoRA Folder</button>
    <button type="button" onclick="openCheckpointFolder(this)" ${safetensorsFound ? "" : "disabled"}>Open Safetensors Folder</button>
    <button class="copy-checkpoint-button" type="button" onclick="copyCheckpointToFolder(this)" ${safetensorsFound ? "" : "disabled"}>Copy Safetensors to Folder</button>
    <button class="remove-comfyui-button" type="button" onclick="removeCheckpointFromComfyUI(this)" ${safetensorsFound ? "" : "disabled"}>Remove from ComfyUI</button>
  </div>
  <div id="action-status" class="action-status" role="status"></div>
  <h1>${escapeHtml(modelName)}</h1>
  <div class="muted">Created by ${escapeHtml(creatorName)} · Externally registered (files remain in original location)</div>
</header>
<main>
  <section class="panel"><h2>Checkpoint files</h2><ul>${checkpointCards.join("") || "<li>No checkpoint files found.</li>"}</ul></section>
  <section class="panel"><h2>Images</h2><div class="gallery">${imageCards.join("") || '<span class="muted">No local images found.</span>'}</div></section>
  <section class="overview" data-layout-position="after-gallery" data-trigger-style="purple-v1" data-image-layout="aligned-v1" data-comfyui-remove="tracked-v1">
    <section class="panel"><h2>Model Description</h2><div class="description">${escapeHtml(description)}</div></section>
    <section class="panel"><h2>Model Details</h2>${detailsHtml}</section>
  </section>
</main>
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
<script>
const ENTRY_ID=${JSON.stringify(entryId)};
function showActionStatus(msg){document.getElementById("action-status").textContent=msg||"";}
function showConfirm(title,message){
  return new Promise(resolve=>{
    document.getElementById("modal-title").textContent=title;
    document.getElementById("modal-message").textContent=message;
    const modal=document.getElementById("modal");
    modal.classList.add("open");
    const cleanup=ans=>{
      modal.classList.remove("open");
      document.getElementById("modal-yes").removeEventListener("click",onYes);
      document.getElementById("modal-no").removeEventListener("click",onNo);
      resolve(ans);
    };
    const onYes=()=>cleanup(true);
    const onNo=()=>cleanup(false);
    document.getElementById("modal-yes").addEventListener("click",onYes);
    document.getElementById("modal-no").addEventListener("click",onNo);
  });
}
async function copyWord(button){
  const value=button.closest(".trigger-entry")?.querySelector(".trigger-value")?.textContent?.trim()||"";
  if(!value)return;
  try{await navigator.clipboard.writeText(value);const old=button.textContent;button.textContent="Copied";setTimeout(()=>button.textContent=old,900);}
  catch(error){showActionStatus("Could not copy this trigger word: "+error.message);}
}
async function copyAllWords(button){
  const cell=button.closest("td")||button.parentElement;
  const value=Array.from(cell.querySelectorAll(".trigger-value")).map(item=>item.textContent.trim()).join(", ");
  if(!value)return;
  try{await navigator.clipboard.writeText(value);const old=button.textContent;button.textContent="Copied";setTimeout(()=>button.textContent=old,900);}
  catch(error){showActionStatus("Could not copy trigger words: "+error.message);}
}
async function openFolder(button){
  const old=button.textContent;button.disabled=true;button.textContent="Opening...";
  try{
    const response=await fetch("/open-folder",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({entry_id:ENTRY_ID})});
    const result=await response.json();
    if(!response.ok||!result.success)throw new Error(result.error||"Could not open folder.");
    button.textContent="Folder Opened";showActionStatus("");
  }catch(error){showActionStatus(error.message);button.textContent=old;}
  finally{button.disabled=false;}
}
async function openCheckpointFolder(button){
  const old=button.textContent;button.disabled=true;button.textContent="Opening...";
  try{
    const response=await fetch("/open-folder",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({entry_id:ENTRY_ID,target:"checkpoints"})});
    const result=await response.json();
    if(!response.ok||!result.success)throw new Error(result.error||"Could not open the safetensors folder.");
    button.textContent="Folder Opened";showActionStatus("");
  }catch(error){showActionStatus(error.message);button.textContent=old;}
  finally{button.disabled=false;}
}
async function selectCopyDestinationFolder(){
  const response=await fetch("/select-destination-folder",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({})});
  const result=await response.json();
  if(!response.ok||!result.success)throw new Error(result.error||"Could not open the folder picker.");
  return result.cancelled?null:result.destination;
}
async function copyCheckpointToFolder(button){
  let destination=null;
  try{
    const settingsResponse=await fetch("/app-settings");const settings=await settingsResponse.json();
    if(!settingsResponse.ok||!settings.success)throw new Error(settings.error||"Could not read the saved destination.");
    destination=String(settings.comfyui_lora_directory||"").trim();
    if(!destination)destination=await selectCopyDestinationFolder();
  }catch(error){showActionStatus(error.message||"Configure your ComfyUI LoRA folder in Settings first.");return;}
  if(destination===null||!String(destination).trim())return;
  const old=button.textContent;button.disabled=true;button.textContent="Copying...";
  try{
    const response=await fetch("/copy-checkpoint",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({entry_id:ENTRY_ID,destination:String(destination).trim()})});
    const result=await response.json();
    if(!response.ok||!result.success)throw new Error(result.error||"Could not copy the SafeTensors file.");
    showActionStatus(result.message+"\\nFiles: "+(result.copied||[]).join(", ")+"\\nDestination: "+result.destination);
    button.textContent="Copied!";
  }catch(error){showActionStatus(error.message);button.textContent=old;}
  finally{button.disabled=false;}
}
async function removeCheckpointFromComfyUI(button){
  let destination="";
  try{
    const settingsResponse=await fetch("/app-settings");const settings=await settingsResponse.json();
    if(!settingsResponse.ok||!settings.success)throw new Error(settings.error||"Could not read the saved ComfyUI destination.");
    destination=String(settings.comfyui_lora_directory||"").trim();
    if(!destination)destination=await selectCopyDestinationFolder();
    if(destination===null)return;
    if(!String(destination).trim()){showActionStatus("Choose a ComfyUI LoRA folder in Settings first.");return;}
  }catch(error){showActionStatus(error.message||"Could not read the saved ComfyUI destination.");return;}
  const ok=await showConfirm("Remove from ComfyUI","Remove the checkpoint files copied for this LoRA from the configured ComfyUI folder? The original downloaded archive will not be touched.");
  if(!ok)return;
  const old=button.textContent;button.disabled=true;button.textContent="Removing...";
  try{
    const response=await fetch("/remove-comfyui-copy",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({entry_id:ENTRY_ID,destination})});
    const result=await response.json();
    if(!response.ok||!result.success)throw new Error(result.error||"Could not remove the ComfyUI copies.");
    const removed=(result.removed||[]).join(", "),missing=(result.missing||[]).length?"\\nAlready missing: "+result.missing.join(", "):"";
    showActionStatus(result.message+(removed?"\\nFiles: "+removed:"")+missing+"\\nDestination: "+result.destination);
    button.textContent="Removed!";
  }catch(error){showActionStatus(error.message||"Could not remove the ComfyUI copies.");button.textContent=old;}
  finally{button.disabled=false;}
}
</script>
</body>
</html>`;

  page = injectEditContextMenu(page);
  fs.mkdirSync(path.dirname(pagePath), { recursive: true });
  fs.writeFileSync(pagePath, page, "utf-8");
  return pagePath;
}
