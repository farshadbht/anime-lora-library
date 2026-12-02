import fs from "node:fs";
import path from "node:path";
import { injectEditContextMenu } from "./editContextMenu.js";
import { FRANCHISE_TYPES, loadCatalog } from "./franchiseCatalog.js";
import { isSubPath } from "./libraryStorage.js";
import { ensureSeedCatalogFile, resolveProjectAndDataRoots } from "./runtimePaths.js";

const { projectRoot: PROJECT_ROOT, dataRoot: initialDataRoot } = resolveProjectAndDataRoots();
let DATA_ROOT = initialDataRoot;
let ROOT = path.join(DATA_ROOT, "downloads");
let CONFIG = path.join(DATA_ROOT, "config", "library.json");

export function setLibraryPaths(
  downloadsRoot: string,
  libraryFilePath: string,
  dataRootPath?: string
): void {
  ROOT = path.resolve(downloadsRoot);
  CONFIG = path.resolve(libraryFilePath);
  if (dataRootPath) {
    DATA_ROOT = path.resolve(dataRootPath);
  }
}

export function getLibraryPaths() {
  return {
    root: ROOT,
    config: CONFIG,
    dataRoot: DATA_ROOT,
    projectRoot: PROJECT_ROOT,
  };
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonForHtml(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function localUrl(relativePath: string): string {
  return relativePath
    .split(/[\\/]+/)
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join("/");
}

export function characterFolder(
  character: Record<string, any>,
  downloadsRoot = ROOT
): string {
  const stored = character.storage_path;
  if (typeof stored === "string" && stored.trim()) {
    return path.resolve(stored.trim());
  }
  const folder = String(character.folder || "");
  return path.isAbsolute(folder) ? path.resolve(folder) : path.resolve(downloadsRoot, folder);
}

function isEntryInsideDownloadRoot(
  character: Record<string, any>,
  downloadsRoot = ROOT
): boolean {
  return isSubPath(characterFolder(character, downloadsRoot), path.resolve(downloadsRoot));
}

export function characterPageUrl(
  character: Record<string, any>,
  downloadsRoot = ROOT
): string {
  const rawId = character.id;
  const entryId = rawId ? encodeURIComponent(String(rawId)) : "";
  if (entryId) {
    return `/lora/${entryId}`;
  }
  if (character.storage_path && !isEntryInsideDownloadRoot(character, downloadsRoot)) {
    return `/_library/${entryId}/index.html`;
  }
  const folder = String(character.folder || "");
  if (path.isAbsolute(folder)) {
    return `/_library/${entryId}/index.html`;
  }
  return `/downloads/${localUrl(path.join(folder, "index.html"))}`;
}

export function characterFileUrl(
  character: Record<string, any>,
  filePath: string,
  downloadsRoot = ROOT
): string {
  if (
    character.storage_type === "external" ||
    (character.storage_path && !isEntryInsideDownloadRoot(character, downloadsRoot))
  ) {
    const root = characterFolder(character, downloadsRoot);
    const relative = path.relative(root, path.resolve(filePath));
    return `/library-files/${encodeURIComponent(String(character.id || ""))}/${localUrl(relative)}`;
  }
  const relative = path.relative(path.resolve(downloadsRoot), path.resolve(filePath));
  return `/downloads/${localUrl(relative)}`;
}

function walkFilesSorted(
  dir: string,
  predicate: (filePath: string) => boolean
): string[] {
  const results: string[] = [];
  function walk(current: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && predicate(fullPath)) {
        results.push(fullPath);
      }
    }
  }
  walk(dir);
  return results.sort();
}

function getModelInfo(
  folder: string,
  character?: Record<string, any>
): { checkpoints: string[]; artist: string; metadata: Record<string, any> } {
  const cleanLabels = (values: unknown): string[] => {
    if (!Array.isArray(values)) return [];
    return values
      .filter(
        (v) =>
          (typeof v === "string" || typeof v === "number") && String(v).trim() !== ""
      )
      .map((v) => String(v).trim());
  };

  const creatorName = (data: Record<string, any>): string => {
    const creator = data.creator;
    if (creator && typeof creator === "object" && !Array.isArray(creator)) {
      return String(creator.username || "Unknown");
    }
    return creator ? String(creator) : "Unknown";
  };

  let data: any = null;
  const metadataPath = path.join(folder, "Metadata.json");
  if (fs.existsSync(metadataPath) && fs.statSync(metadataPath).isFile()) {
    try {
      data = JSON.parse(fs.readFileSync(metadataPath, "utf-8"));
    } catch {
      data = character?.metadata ?? {};
    }
  } else {
    data = character?.metadata ?? {};
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    data = {};
  }

  let checkpoints = cleanLabels(data.baseModels);
  if (checkpoints.length === 0 && character && Array.isArray(character.checkpoint_files)) {
    checkpoints = character.checkpoint_files
      .filter((v: any) => typeof v === "string" && v.trim() !== "")
      .map((v: string) => path.basename(v));
  }

  if (checkpoints.length === 0) {
    const versionsFolder = path.join(folder, "Versions");
    if (fs.existsSync(versionsFolder) && fs.statSync(versionsFolder).isDirectory()) {
      for (const entry of fs.readdirSync(versionsFolder, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const versionFile = path.join(versionsFolder, entry.name, "VersionMetadata.json");
        if (!fs.existsSync(versionFile)) continue;
        try {
          const vData = JSON.parse(fs.readFileSync(versionFile, "utf-8"));
          if (vData && typeof vData === "object") {
            const base = vData.baseModel;
            if (
              (typeof base === "string" || typeof base === "number") &&
              String(base).trim() !== ""
            ) {
              const label = String(base).trim();
              if (!checkpoints.includes(label)) checkpoints.push(label);
            }
          }
        } catch {
          continue;
        }
      }
    }
  }

  return {
    checkpoints,
    artist: creatorName(data),
    metadata: data,
  };
}

export function generateLibrary(): {
  franchises: number;
  characters: number;
  output: string;
} {
  const data = fs.existsSync(CONFIG)
    ? (JSON.parse(fs.readFileSync(CONFIG, "utf-8")) as { anime: any[] })
    : { anime: [] };
  const settingsPath = path.join(DATA_ROOT, "config", "settings.json");
  let settings: Record<string, any> = {};
  if (fs.existsSync(settingsPath)) {
    try {
      settings = JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
    } catch {
      settings = {};
    }
  }

  const downloadDirectory = ROOT;
  const managedRoots: string[] = [path.resolve(ROOT)];
  if (Array.isArray(settings.managed_download_directories)) {
    for (const configuredRoot of settings.managed_download_directories) {
      if (typeof configuredRoot !== "string" || !configuredRoot.trim()) continue;
      const resolved = path.resolve(configuredRoot.trim());
      if (!managedRoots.includes(resolved)) {
        managedRoots.push(resolved);
      }
    }
  }

  const catalogPath = path.join(DATA_ROOT, "config", "franchise_catalog.json");
  const catalogSeedPath = ensureSeedCatalogFile(PROJECT_ROOT, DATA_ROOT);
  const franchiseCatalog = loadCatalog(
    catalogPath,
    catalogSeedPath,
    (data.anime || []).map((item) => item?.name)
  );
  const franchiseTypes = new Map<string, string>();
  for (const item of franchiseCatalog) {
    franchiseTypes.set(item.name.toLowerCase(), item.type);
  }
  const franchiseCatalogJson = safeJsonForHtml(franchiseCatalog);

  const animeSections: string[] = [];
  let totalCharacters = 0;

  for (const anime of data.anime || []) {
    const characterRows: string[] = [];
    let validCount = 0;

    for (const character of anime.characters || []) {
      const folder = characterFolder(character);
      const indexPage = path.join(folder, "index.html");
      const versionsFolder = path.join(folder, "Versions");

      if (!fs.existsSync(indexPage) && character.storage_type !== "external") {
        console.warn(`WARNING: Missing index.html: ${folder}`);
        continue;
      }

      const { checkpoints, artist, metadata } = getModelInfo(folder, character);
      const checkpointText = checkpoints.length > 0 ? checkpoints.join(" / ") : "Unknown";
      const stats =
        metadata.stats && typeof metadata.stats === "object" ? metadata.stats : {};
      const modelVersions = Array.isArray(metadata.modelVersions)
        ? metadata.modelVersions
        : [];
      const latestVersion =
        modelVersions.find((item: any) => item && typeof item === "object") || {};
      const publishedAt = String(
        metadata.publishedAt ||
          metadata.createdAt ||
          latestVersion.publishedAt ||
          latestVersion.createdAt ||
          ""
      );
      const publishedText = publishedAt ? publishedAt.slice(0, 10) : "Unknown";
      const downloadCount = Number(stats.downloadCount || 0);
      const likeCount = Number(stats.thumbsUpCount ?? stats.likes ?? 0);

      let safetensorsBytes = 0;
      const safetensorsFiles = walkFilesSorted(
        folder,
        (f) => path.extname(f).toLowerCase() === ".safetensors"
      );
      for (const sf of safetensorsFiles) {
        try {
          safetensorsBytes += fs.statSync(sf).size;
        } catch {
          // ignore
        }
      }
      const sizeMb = safetensorsBytes / (1024 * 1024);

      let images: string[] = [];
      const imgPredicate = (f: string) =>
        [".png", ".jpg", ".jpeg", ".webp"].includes(path.extname(f).toLowerCase());
      if (fs.existsSync(versionsFolder) && fs.statSync(versionsFolder).isDirectory()) {
        images = walkFilesSorted(versionsFolder, imgPredicate);
      } else if (character.storage_type === "external" && fs.existsSync(folder)) {
        images = walkFilesSorted(folder, imgPredicate);
      }

      let previewHtml = "";
      if (images.length > 0) {
        const imageUrl =
          character.storage_type === "external" ||
          (character.storage_path && !isEntryInsideDownloadRoot(character))
            ? characterFileUrl(character, images[0])
            : localUrl(path.relative(path.resolve(ROOT), path.resolve(images[0])));
        previewHtml = `<img class="hover-preview" src="${escapeHtml(imageUrl)}" alt="" loading="lazy">`;
      }

      const link = characterPageUrl(character);
      const searchText = `${character.name} ${anime.name} ${checkpointText} ${artist}`.toLowerCase();
      const characterKey = String(character.id || character.folder || character.name);

      characterRows.push(`
        <div class="character-row"
             data-character="${escapeHtml(characterKey)}"
             data-name="${escapeHtml(character.name)}"
             data-checkpoint="${escapeHtml(checkpointText)}"
             data-author="${escapeHtml(artist)}"
             data-published="${escapeHtml(publishedText)}"
             data-downloads="${downloadCount}"
             data-likes="${likeCount}"
             data-size="${safetensorsBytes}"
             data-search="${escapeHtml(searchText)}">
          <a class="character-name" href="${escapeHtml(link)}">${escapeHtml(character.name)}</a>
          <span class="checkpoint">${escapeHtml(checkpointText)}</span>
          <span class="artist">${escapeHtml(artist)}</span>
          <span class="published">${escapeHtml(publishedText)}</span>
          <span class="downloads">${downloadCount.toLocaleString("en-US")}</span>
          <span class="likes">${likeCount.toLocaleString("en-US")}</span>
          <span class="size-mb">${sizeMb.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</span>
          ${previewHtml}
        </div>
      `);
      validCount += 1;
      totalCharacters += 1;
    }

    if (characterRows.length === 0) continue;

    animeSections.push(`
      <details class="anime-section" data-franchise="${escapeHtml(anime.name)}">
        <summary>
          <span class="anime-title">${escapeHtml(anime.name)}</span>
          <span class="franchise-type-label">${escapeHtml(franchiseTypes.get(String(anime.name).toLowerCase()) || "Other")}</span>
          <span class="count">${validCount}</span>
        </summary>
        <div class="category-maintenance-toolbar">
          <button type="button" data-category-maintenance="check">Check Health for All</button>
          <button type="button" class="update" data-category-maintenance="update">Repair / Update All</button>
          <span class="category-maintenance-status" aria-live="polite">Actions apply only to this category.</span>
        </div>
        <div class="table-scroll">
          <div class="column-headings">
            <button type="button" class="column-sort" data-sort="name">Character <span class="sort-indicator"></span><i class="column-resizer" data-resize="1"></i></button>
            <button type="button" class="column-sort" data-sort="checkpoint">Checkpoint <span class="sort-indicator"></span><i class="column-resizer" data-resize="2"></i></button>
            <button type="button" class="column-sort" data-sort="author">Author <span class="sort-indicator"></span><i class="column-resizer" data-resize="3"></i></button>
            <button type="button" class="column-sort" data-sort="published">Published <span class="sort-indicator"></span><i class="column-resizer" data-resize="4"></i></button>
            <button type="button" class="column-sort" data-sort="downloads">Downloads <span class="sort-indicator"></span><i class="column-resizer" data-resize="5"></i></button>
            <button type="button" class="column-sort" data-sort="likes">Likes <span class="sort-indicator"></span><i class="column-resizer" data-resize="6"></i></button>
            <button type="button" class="column-sort" data-sort="size">Size (MB) <span class="sort-indicator"></span><i class="column-resizer" data-resize="7"></i></button>
          </div>
          <div class="character-list">${characterRows.join("")}</div>
        </div>
      </details>
    `);
  }

  const manageEntries: Record<string, any>[] = [];
  for (const anime of data.anime || []) {
    const characters: Record<string, any>[] = [];
    for (const character of anime.characters || []) {
      const characterFolderPath = characterFolder(character);
      const versionsFolder = path.join(characterFolderPath, "Versions");
      const imgPredicate = (f: string) =>
        [".png", ".jpg", ".jpeg", ".webp"].includes(path.extname(f).toLowerCase());

      let previewFiles: string[] = [];
      if (fs.existsSync(versionsFolder) && fs.statSync(versionsFolder).isDirectory()) {
        previewFiles = walkFilesSorted(versionsFolder, imgPredicate);
      } else if (character.storage_type === "external" && fs.existsSync(characterFolderPath)) {
        previewFiles = walkFilesSorted(characterFolderPath, imgPredicate);
      }

      let preview: string | null = null;
      if (previewFiles.length > 0) {
        if (
          character.storage_type === "external" ||
          (character.storage_path && !isEntryInsideDownloadRoot(character))
        ) {
          preview = characterFileUrl(character, previewFiles[0]);
        } else {
          preview = `/downloads/${localUrl(
            path.relative(path.resolve(ROOT), path.resolve(previewFiles[0]))
          )}`;
        }
      }

      let checkpointValues: string[] = Array.isArray(character.checkpoint_files)
        ? character.checkpoint_files
        : [];
      if (checkpointValues.length === 0 && fs.existsSync(versionsFolder)) {
        checkpointValues = walkFilesSorted(
          versionsFolder,
          (f) =>
            path.extname(f).toLowerCase() === ".safetensors" &&
            path.basename(path.dirname(f)) === "Files"
        );
      }

      let hasSafetensors = false;
      for (const checkpointValue of checkpointValues) {
        const candidate = path.isAbsolute(checkpointValue)
          ? checkpointValue
          : path.join(characterFolderPath, checkpointValue);
        try {
          if (
            fs.existsSync(candidate) &&
            fs.statSync(candidate).isFile() &&
            path.extname(candidate).toLowerCase() === ".safetensors"
          ) {
            hasSafetensors = true;
            break;
          }
        } catch {
          continue;
        }
      }

      characters.push({
        id: character.id || character.folder,
        name: character.name,
        folder: character.folder,
        location: character.storage_path || character.folder,
        storage_type: character.storage_type || "managed",
        preview,
        has_safetensors: hasSafetensors,
        url: characterPageUrl(character),
      });
    }

    manageEntries.push({
      anime: anime.name,
      type: franchiseTypes.get(String(anime.name).toLowerCase()) || "Other",
      characters,
    });
  }

  const manageData = safeJsonForHtml(manageEntries);
  const franchiseManageData = safeJsonForHtml(
    franchiseCatalog.map((item) => ({
      name: item.name,
      type: item.type,
      aliases: item.aliases || [],
      count: manageEntries
        .filter((entry) => entry.anime.toLowerCase() === item.name.toLowerCase())
        .reduce((sum, entry) => sum + entry.characters.length, 0),
    }))
  );

  const manageAnimeOptions = (data.anime || [])
    .filter((anime) => Array.isArray(anime.characters) && anime.characters.length > 0)
    .map(
      (anime) =>
        `<option value="${escapeHtml(anime.name)}">${escapeHtml(anime.name)} · ${escapeHtml(
          franchiseTypes.get(String(anime.name).toLowerCase()) || "Other"
        )}</option>`
    )
    .join("");

  const libraryFolders = new Set<string>();
  for (const anime of data.anime || []) {
    for (const character of anime.characters || []) {
      libraryFolders.add(path.resolve(characterFolder(character)).toLowerCase());
    }
  }

  const archivedModels: { name: string; folder: string; in_library: boolean }[] = [];
  const seenArchives = new Set<string>();
  for (const managedRoot of managedRoots) {
    if (!fs.existsSync(managedRoot) || !fs.statSync(managedRoot).isDirectory()) continue;
    const dirs = fs
      .readdirSync(managedRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    for (const dir of dirs) {
      const resolvedFolder = path.resolve(managedRoot, dir.name);
      const folderKey = resolvedFolder.toLowerCase();
      if (seenArchives.has(folderKey)) continue;
      const metaPath = path.join(resolvedFolder, "Metadata.json");
      const archiveIndexPath = path.join(resolvedFolder, "ArchiveIndex.json");
      if (!fs.existsSync(metaPath) || !fs.existsSync(archiveIndexPath)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
        const rawName = String(meta?.name || dir.name);
        const displayName = rawName.split("/", 1)[0].trim() || dir.name;
        archivedModels.push({
          name: displayName,
          folder: resolvedFolder,
          in_library: libraryFolders.has(folderKey),
        });
        seenArchives.add(folderKey);
      } catch {
        continue;
      }
    }
  }

  const archiveOptions = archivedModels
    .map(
      (item) =>
        `<option value="${escapeHtml(item.folder)}">${escapeHtml(item.name)}${
          item.in_library ? " · IN LIBRARY" : " · ARCHIVED"
        }</option>`
    )
    .join("");
  const archiveData = safeJsonForHtml(archivedModels);

  const restoreAnimeOptions = (data.anime || [])
    .map(
      (anime) =>
        `<option value="${escapeHtml(anime.name)}">${escapeHtml(anime.name)} · ${escapeHtml(
          franchiseTypes.get(String(anime.name).toLowerCase()) || "Other"
        )}</option>`
    )
    .join("");

  const franchiseTypeOptions = FRANCHISE_TYPES.map(
    (kind) => `<option value="${escapeHtml(kind)}">${escapeHtml(kind)}</option>`
  ).join("");

  const characterCount = manageEntries.reduce(
    (sum, item) => sum + item.characters.length,
    0
  );
  const unassignedCount = archivedModels.filter((item) => !item.in_library).length;

  let managePage = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Manage Library</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; background: #17171d; color: #eeeef4; font-family: Arial, sans-serif; font-size: 14px; }
header { background: #22222b; border-bottom: 1px solid #383842; padding: 22px 4%; }
.header-inner { max-width: 1100px; margin: auto; display: flex; align-items: center; justify-content: space-between; gap: 15px; }
h1 { margin: 0 0 5px; font-size: 23px; }
.subtitle { color: #999; font-size: 12px; }
.header-brand { display: flex; align-items: center; gap: 16px; min-width: 0; }
.app-logo { display: block; width: auto; height: 58px; max-width: 150px; object-fit: contain; }
.header-copy { min-width: 0; }
.back-link { color: #d8c2f4; text-decoration: none; background: #302a3a; border: 1px solid #51465f; border-radius: 7px; padding: 10px 14px; white-space: nowrap; }
.back-link:hover { background: #40344f; }
main { max-width: 1100px; margin: 30px auto; padding: 0 4%; }
.intro { color: #aaa; margin: 0 0 22px; line-height: 1.6; }
.panel { background: #22222b; border: 1px solid #383842; border-radius: 10px; padding: 22px; margin-bottom: 20px; box-shadow: 0 8px 25px #0002; }
.panel h2 { margin: 0 0 8px; font-size: 17px; }
.panel-description { color: #999; font-size: 12px; line-height: 1.6; margin: 0 0 18px; }
.remove-panel { border-top: 3px solid #bd727d; }
.remove-panel h2 { color: #e6a0a0; }
.archive-panel { border-top: 3px solid #a77bea; }
.archive-panel h2 { color: #c9a7ff; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr auto; gap: 10px; }
select { min-width: 0; padding: 11px; background: #17171d; border: 1px solid #494956; border-radius: 6px; color: white; font-size: 13px; }
button { padding: 11px 16px; border: 0; border-radius: 6px; color: white; cursor: pointer; font-size: 12px; font-weight: bold; white-space: nowrap; }
button:disabled { opacity: .4; cursor: not-allowed; }
.remove-button { background: #843f4b; }
.remove-button:hover:not(:disabled) { background: #a34f5d; }
.restore-button { background: #68449a; }
.restore-button:hover:not(:disabled) { background: #8059b5; }
.delete-button { background: #9b2525; }
.delete-button:hover:not(:disabled) { background: #bd3030; }
.status { margin-top: 14px; color: #aaa; font-size: 12px; line-height: 1.6; white-space: pre-wrap; }
.status a { color: #c9a7ff; }
.warning { margin-top: 16px; padding: 12px 14px; background: #30272a; border: 1px solid #594044; border-radius: 6px; color: #d5a4a4; font-size: 12px; line-height: 1.6; }
.move-panel { border-top: 3px solid #65a9a0; }
.move-panel h2 { color: #8ed4c9; }
.move-actions { display: grid; grid-template-columns: repeat(5,minmax(0,1fr)) auto; gap: 10px; }
.move-button { background: #347e75; }
.move-button:hover:not(:disabled) { background: #41988d; }
.move-actions input,.move-actions select{min-width:0;padding:10px;background:#17171d;border:1px solid #494956;border-radius:6px;color:white;font-size:12px}
.archive-actions { display: grid; grid-template-columns: 1fr 1fr auto auto; gap: 10px; }
footer { text-align: center; padding: 25px; color: #666; font-size: 11px; }
.workspace{display:grid;grid-template-columns:190px minmax(0,1fr);gap:18px;align-items:start}
.manage-nav{position:sticky;top:16px;display:grid;gap:5px;padding:9px;background:#20202a;border:1px solid #383842;border-radius:10px}
.manage-nav button{display:flex;align-items:center;gap:10px;width:100%;padding:11px;background:transparent;color:#b9b9c5;text-align:left;border:1px solid transparent;border-radius:7px;font-size:12px}
.manage-nav button:hover{background:#2a2935;color:#eee}
.manage-nav button.active{background:#352d42;border-color:#5b4b70;color:#e0c9ff}
.manage-nav .nav-icon{width:18px;text-align:center;font-size:15px}
.workspace-content{min-width:0}
.view-section{display:none}
.view-section.active{display:block}
.overview-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin-bottom:16px}
.overview-stat{padding:15px;background:#282632;border:1px solid #3c3948;border-radius:9px}
.overview-stat strong{display:block;font-size:23px;color:#e3d2fa;margin-bottom:5px}
.overview-stat span{color:#999;font-size:11px}
.overview-heading{margin:0 0 13px;font-size:17px}
.overview-note{padding:14px 16px;background:#22222b;border:1px solid #383842;border-radius:9px;color:#aaa;font-size:12px;line-height:1.65}
.inventory-toolbar{display:flex;gap:9px;margin-bottom:13px;flex-wrap:wrap}
.inventory-toolbar input,.inventory-toolbar select,.catalog-search{min-width:0;padding:11px;background:#17171d;border:1px solid #494956;border-radius:6px;color:#eee;font-size:12px}
.inventory-toolbar input{flex:1;min-width:190px}
.inventory-toolbar select{min-width:170px}
.bulk-toolbar{display:grid;grid-template-columns:auto minmax(160px,1fr) minmax(180px,1fr) auto;gap:8px;align-items:center;margin:0 0 13px;padding:10px;background:#20202a;border:1px solid #383842;border-radius:8px;color:#aaa;font-size:11px}
.bulk-toolbar input,.bulk-toolbar select{min-width:0;padding:9px;background:#17171d;border:1px solid #494956;border-radius:6px;color:#eee;font-size:11px}
.inventory-select{display:flex;align-items:center;gap:6px;margin-bottom:7px;color:#aaa;font-size:10px}
.inventory-select input{accent-color:#9b76c8}
@media(max-width:760px){.bulk-toolbar{grid-template-columns:1fr 1fr}.bulk-toolbar span{grid-column:1/-1}}
.inventory-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:11px}
.inventory-card{overflow:hidden;background:#22222b;border:1px solid #383842;border-radius:9px;min-width:0}
.inventory-card img,.inventory-card-placeholder{display:block;width:100%;height:135px;object-fit:contain;background:#17171d}
.inventory-card-placeholder{display:grid;place-items:center;color:#777;font-size:28px}
.inventory-card-body{padding:10px}
.inventory-card-title{display:block;color:#e2d1fa;font-weight:bold;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.inventory-card-meta{margin-top:6px;color:#999;font-size:10px;line-height:1.5}
.inventory-card-actions{margin-top:9px}
.inventory-card-actions a{color:#c9a7ff;font-size:11px;text-decoration:none}
.inventory-card-actions button{display:inline-block;margin:7px 0 0;padding:6px 8px;border:1px solid #51465f;border-radius:5px;background:#302a3a;color:#d8c2f4;font-size:10px;cursor:pointer}
.inventory-card-actions button:disabled{opacity:.4;cursor:not-allowed}
.inventory-empty{padding:24px;text-align:center;color:#999;background:#20202a;border:1px dashed #494956;border-radius:8px}
.inventory-pagination{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:13px;color:#999;font-size:11px}
.inventory-pagination button{background:#393044;color:#ddd}
.franchise-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:9px}
.franchise-card{padding:13px;background:#22222b;border:1px solid #383842;border-radius:8px}
.franchise-card strong{display:block;color:#e0d0f5;font-size:13px;margin-bottom:7px}
.franchise-card span{color:#999;font-size:11px}
.franchise-card .franchise-count{float:right;color:#c9a7ff}
.catalog-search{width:100%;margin-bottom:11px}
.storage-row{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:9px}
.storage-row input,.import-footer input,.import-footer select{min-width:0;padding:11px;background:#17171d;border:1px solid #494956;border-radius:6px;color:#eee;font-size:12px}
.import-footer{display:grid;grid-template-columns:minmax(0,1fr) minmax(190px,1fr) auto;gap:9px;margin-top:14px}
.import-candidate{display:flex;align-items:center;gap:10px;padding:11px;background:#20202a;border:1px solid #383842;border-radius:7px}
.import-candidate input{width:17px;height:17px}
.import-candidate-main{min-width:0;flex:1}
.import-candidate strong{display:block;overflow-wrap:anywhere}
.import-candidate small{display:block;color:#999;margin-top:4px}
.import-candidate.duplicate{border-color:#8b5c35}
.import-candidate .duplicate-label{color:#e5b47a}
.franchise-card{position:relative;padding-right:85px}
.franchise-edit{position:absolute;right:10px;top:10px;padding:6px 9px;background:#393044;color:#e2d1fa;font-size:10px}
.health-actions{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}
.health-actions .update{background:#347e75}
.setting-toggle{display:flex;align-items:flex-start;gap:10px;color:#ddd;font-size:13px;line-height:1.5;cursor:pointer}
.setting-toggle input{margin-top:3px;width:16px;height:16px;accent-color:#9a72d0;cursor:pointer}
.modal-backdrop{position:fixed;inset:0;z-index:500;background:rgba(10,10,16,.78);display:none;align-items:center;justify-content:center;padding:16px}
.modal-backdrop.open{display:flex}
.modal-box{width:100%;max-width:460px;background:#22222b;border:1px solid #51465f;border-radius:10px;padding:20px;box-shadow:0 18px 40px #000a}
.modal-box h3{margin:0 0 10px;font-size:16px;color:#eee}
.modal-box p{margin:0 0 14px;color:#bbb;font-size:12px;line-height:1.6;white-space:pre-wrap}
.modal-field{display:flex;flex-direction:column;gap:6px;margin-bottom:12px}
.modal-field label{font-size:11px;color:#bbb}
.modal-field input,.modal-field select{width:100%;padding:10px;background:#17171d;border:1px solid #494956;border-radius:6px;color:#eee;font-size:13px}
.modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}
@media(max-width:650px){.storage-row,.import-footer{grid-template-columns:1fr}.import-candidate{align-items:flex-start}.franchise-card{padding-right:13px}.franchise-edit{position:static;margin-top:8px}}
@media(max-width:900px){.workspace{grid-template-columns:1fr}.manage-nav{position:static;grid-template-columns:repeat(6,minmax(0,1fr))}.manage-nav button{justify-content:center;padding:10px 5px}.manage-nav .nav-label{display:none}.overview-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:520px){.inventory-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.inventory-card img,.inventory-card-placeholder{height:105px}}
@media (max-width: 760px) { .form-grid, .archive-actions, .move-actions { grid-template-columns: 1fr; } .header-inner { align-items: flex-start; flex-direction: column; }}
</style>
</head>
<body>
<header>
  <div class="header-inner">
    <div class="header-brand">
      <img class="app-logo" src="/app-assets/app_logo.png" alt="Anime LoRA Library">
      <div class="header-copy">
        <h1>Manage Library</h1>
        <div class="subtitle">Organize characters, restore archives, and manage storage</div>
      </div>
    </div>
    <a class="back-link" href="index.html">&#8592; Back to Library</a>
  </div>
</header>
<main>
  <p class="intro">Your collection, organized in one place. Browse characters and franchises, manage archive membership, and maintain downloaded files.</p>
  <div class="workspace">
    <nav class="manage-nav" aria-label="Library management sections">
      <button type="button" class="active" data-view="overview"><span class="nav-icon">&#9638;</span><span class="nav-label">Overview</span></button>
      <button type="button" data-view="characters"><span class="nav-icon">&#9635;</span><span class="nav-label">Characters</span></button>
      <button type="button" data-view="franchises"><span class="nav-icon">&#9672;</span><span class="nav-label">Franchises</span></button>
      <button type="button" data-view="archives"><span class="nav-icon">&#9636;</span><span class="nav-label">Archives</span></button>
      <button type="button" data-view="import"><span class="nav-icon">&#8679;</span><span class="nav-label">Import</span></button>
      <button type="button" data-view="settings"><span class="nav-icon">&#9881;</span><span class="nav-label">Settings</span></button>
    </nav>
    <div class="workspace-content">
      <section class="view-section active" id="view-overview">
        <h2 class="overview-heading">Library overview</h2>
        <div class="overview-grid">
          <div class="overview-stat"><strong>${characterCount}</strong><span>Characters in library</span></div>
          <div class="overview-stat"><strong>${franchiseCatalog.length}</strong><span>Franchises in catalog</span></div>
          <div class="overview-stat"><strong>${archivedModels.length}</strong><span>Downloaded archives</span></div>
          <div class="overview-stat"><strong>${unassignedCount}</strong><span>Archives outside library</span></div>
        </div>
        <div class="overview-note"><strong>Quick guide</strong><br>Characters lets you browse the collection and open character pages. Franchises shows your unified source catalog. Archives contains restore and permanent-delete controls. Import registers existing folders without moving their files.</div>
        <section class="panel" style="margin-top:16px">
          <h2>Managed download location</h2>
          <p class="panel-description">New Civitai downloads are saved here. Existing library entries keep their current locations when this setting changes.</p>
          <div class="storage-row"><input id="download-directory" type="text" value="${escapeHtml(downloadDirectory)}" placeholder="/path/to/downloads"><button class="restore-button" id="browse-storage-button" type="button">Browse</button><button class="restore-button" id="save-storage-button" type="button">Save Location</button></div>
          <div class="status" id="storage-status">Current managed download location.</div>
        </section>
        <section class="panel">
          <h2>Library health</h2>
          <p class="panel-description">Check or repair every LoRA registered in the library. These actions apply to the entire library and do not require selecting individual entries.</p>
          <div class="health-actions"><button class="restore-button" id="health-check-button" type="button">Check Health for All</button><button class="restore-button update" id="health-repair-all-button" type="button">Repair / Update All</button></div>
          <div class="status" id="health-status" aria-live="polite">Library-wide jobs run in the background. You can leave Settings safely.</div>
          <p class="panel-description">Track progress, pause, resume, or cancel any active job in the <a href="/downloads" style="color:#c9a7ff">Download Center</a>.</p>
        </section>
      </section>
      <section class="view-section" id="view-characters">
        <h2 class="overview-heading">Character collection</h2>
        <div class="inventory-toolbar"><input type="search" id="inventory-search" placeholder="Search characters, franchises, or folders..."><select id="inventory-franchise"><option value="">All franchises</option></select></div>
        <div class="bulk-toolbar"><span id="bulk-selection-count">0 selected</span><input id="bulk-target-franchise" type="text" placeholder="Move selected to franchise..."><select id="bulk-target-type"><option value="">Choose type if new...</option>${franchiseTypeOptions}</select><button class="move-button" id="bulk-move-button" type="button" disabled>Move Selected</button></div>
        <div class="inventory-grid" id="inventory-grid"></div><div class="inventory-pagination" id="inventory-pagination"></div>
        <section class="panel remove-panel" style="margin-top:18px">
          <h2>Remove from library</h2><p class="panel-description">This removes the character listing only. Downloaded archives and files remain safe.</p>
          <form class="form-grid" id="remove-character-form"><select id="remove-anime" required><option value="">Select franchise...</option>${manageAnimeOptions}</select><select id="remove-character" required disabled><option value="">Select character...</option></select><button class="remove-button" type="submit" id="remove-button" disabled>Remove Character</button></form>
          <div class="status" id="remove-status">Your downloaded archives are preserved when you remove a character here.</div>
        </section>
        <section class="panel move-panel"><h2>Move Character</h2><p class="panel-description">Move a character between franchises without changing downloaded files.</p>
          <div class="move-actions"><select id="move-source-anime"><option value="">From franchise...</option></select><select id="move-character" disabled><option value="">Select character...</option></select><select id="move-target-anime" disabled><option value="">Existing destination...</option></select><input id="move-new-franchise" type="text" placeholder="Or new destination..."><select id="move-new-franchise-type"><option value="">Type if new...</option>${franchiseTypeOptions}</select><button class="move-button" type="button" id="move-button" disabled>Move Character</button></div>
          <div class="status" id="move-status">Archive, LoRA files, images, and metadata remain untouched.</div>
        </section>
      </section>
      <section class="view-section" id="view-franchises">
        <h2 class="overview-heading">Franchise &amp; source catalog</h2><p class="panel-description">Edit franchise names, types and aliases. Renaming a franchise also updates its library section.</p>
        <button class="restore-button" type="button" id="create-franchise-button" style="margin-bottom:12px">+ Create Franchise</button>
        <input class="catalog-search" type="search" id="franchise-search" placeholder="Find a franchise or alias..."><div class="franchise-grid" id="franchise-grid"></div><div class="inventory-empty" id="franchise-empty" hidden>No matching franchises.</div>
        <div class="status" id="franchise-status">Use Edit on a franchise card to change its name, type or aliases.</div>
      </section>
      <section class="view-section" id="view-import">
        <h2 class="overview-heading">Import existing LoRAs</h2>
        <p class="panel-description">Register existing model folders without copying, moving, renaming or modifying their source files. Enter a local folder path and scan it first.</p>
        <section class="panel">
          <div class="storage-row"><input id="import-folder" type="text" value="${escapeHtml(ROOT)}" placeholder="/path/to/models"><button class="restore-button" id="browse-import-button" type="button">Browse</button><button class="restore-button" id="scan-download-button" type="button" data-folder="${escapeHtml(ROOT)}">Scan Download Folder</button><button class="restore-button" id="scan-import-button" type="button">Scan Folder</button></div>
          <div class="status" id="import-status">Folder scanning is local. Root-level loose checkpoints become individual entries; checkpoint files grouped inside a child model folder become one entry.</div>
          <div id="import-candidates" style="display:grid;gap:8px;margin-top:12px"></div>
          <div class="import-footer" id="import-footer" hidden>
            <input id="import-franchise" type="text" placeholder="Franchise / source name">
            <select id="import-franchise-type"><option value="">Choose type if creating a new franchise...</option>${franchiseTypeOptions}</select>
            <button class="move-button" id="import-selected-button" type="button">Import Selected</button>
          </div>
        </section>
      </section>
      <section class="view-section" id="view-archives">
        <h2 class="overview-heading">Archives &amp; trash</h2>
        <section class="panel archive-panel"><h2>Restore or permanently delete</h2><p class="panel-description">Restore an existing archive to your library, or permanently delete an archive and all its contents.</p>
          <div class="archive-actions"><select id="archive-character"><option value="">Select an archived character...</option>${archiveOptions}</select><select id="restore-anime"><option value="">Restore into franchise...</option>${restoreAnimeOptions}</select><button class="restore-button" type="button" id="restore-button" disabled>Restore to Library</button><button class="delete-button" type="button" id="delete-forever-button" disabled>Delete Forever</button></div>
          <div class="status" id="archive-status">Restoring does not download anything again. Permanent deletion cannot be undone.</div>
          <div class="warning">Permanent deletion removes the selected archive folder, including LoRA files, images, descriptions, metadata, and its offline character page. You will be asked to confirm twice.</div>
        </section>
      </section>
      <section class="view-section" id="view-settings">
        <h2 class="overview-heading">Settings</h2>
        <section class="panel">
          <h2>Download preferences</h2>
          <p class="panel-description">Control whether Civitai downloads and repairs include large model weight files (.safetensors / .ckpt) or keep only metadata and preview images.</p>
          <label class="setting-toggle">
            <input type="checkbox" id="download-model-files-toggle">
            <span>Download model weight files (.safetensors / .ckpt)</span>
          </label>
          <div class="status" id="download-model-files-status" role="status">Loading download preferences...</div>
        </section>
        <section class="panel">
          <h2>Default ComfyUI LoRA folder</h2>
          <p class="panel-description">Choose the ComfyUI models/loras folder once. The Copy Safetensors action will use this destination automatically. You can change or clear it at any time.</p>
          <div class="storage-row"><input id="comfyui-lora-directory" type="text" placeholder="Select your ComfyUI/models/loras folder" autocomplete="off"><button class="restore-button" id="browse-comfyui-lora-button" type="button">Browse</button><button class="move-button" id="save-comfyui-lora-button" type="button">Save Default</button><button class="remove-button" id="clear-comfyui-lora-button" type="button">Clear</button></div>
          <div class="status" id="comfyui-lora-status">Loading saved destination...</div>
        </section>
        <section class="panel">
          <h2>Civitai API Key</h2>
          <p class="panel-description">A key is needed for authenticated downloads. You can add, replace, test or remove it at any time. The key is stored locally in your settings file and is never displayed again after saving.</p>
          <div style="display:flex;gap:9px;flex-wrap:wrap;align-items:center">
            <input id="api-key-input" type="password" autocomplete="new-password" spellcheck="false" placeholder="Paste your Civitai API key" style="flex:1;min-width:220px;padding:11px;background:#17171d;border:1px solid #494956;border-radius:6px;color:white;font-size:13px">
            <button class="restore-button" id="api-key-visibility" type="button">Show</button>
          </div>
          <div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:12px">
            <button class="move-button" id="api-key-save" type="button">Save Key</button>
            <button class="restore-button" id="api-key-test" type="button">Test Connection</button>
            <button class="remove-button" id="api-key-clear" type="button">Remove Key</button>
          </div>
          <div class="status" id="api-key-status" role="status">Checking whether an API key is configured...</div>
          <p class="panel-description" style="margin-top:14px;margin-bottom:0">To create a key, sign in to <a href="https://civitai.com/user/account" target="_blank" rel="noopener noreferrer" style="color:#d8c2f4">Civitai account settings</a> and find the API Keys section. Keep the key private. It is stored as plain text in your local settings file, so protect that file and do not share it.</p>
        </section>
      </section>
    </div>
  </div>
</main>
<footer>Personal Offline LoRA Library</footer>
<div id="confirm-modal" class="modal-backdrop" role="dialog" aria-modal="true">
  <div class="modal-box">
    <h3 id="confirm-modal-title">Confirm</h3>
    <p id="confirm-modal-body"></p>
    <div class="modal-actions">
      <button type="button" id="confirm-modal-no" style="background:#302a3a">Cancel</button>
      <button type="button" id="confirm-modal-yes" class="restore-button">Confirm</button>
    </div>
  </div>
</div>
<div id="franchise-modal" class="modal-backdrop" role="dialog" aria-modal="true">
  <div class="modal-box">
    <h3 id="franchise-modal-title">Franchise</h3>
    <div class="modal-field"><label for="franchise-modal-name">Franchise / source name</label><input id="franchise-modal-name" type="text"></div>
    <div class="modal-field"><label for="franchise-modal-type">Franchise type</label><select id="franchise-modal-type">${franchiseTypeOptions}</select></div>
    <div class="modal-field" id="franchise-modal-aliases-wrap"><label for="franchise-modal-aliases">Aliases (comma-separated)</label><input id="franchise-modal-aliases" type="text"></div>
    <div class="modal-actions">
      <button type="button" id="franchise-modal-cancel" style="background:#302a3a">Cancel</button>
      <button type="button" id="franchise-modal-save" class="restore-button">Save</button>
    </div>
  </div>
</div>
<div id="delete-modal" class="modal-backdrop" role="dialog" aria-modal="true">
  <div class="modal-box">
    <h3>Permanent Deletion Warning</h3>
    <p id="delete-modal-body"></p>
    <div class="modal-field"><label for="delete-modal-input">Type DELETE to confirm permanent erasure</label><input id="delete-modal-input" type="text" autocomplete="off"></div>
    <div class="modal-actions">
      <button type="button" id="delete-modal-cancel" style="background:#302a3a">Cancel</button>
      <button type="button" id="delete-modal-confirm" class="delete-button" disabled>Delete Forever</button>
    </div>
  </div>
</div>
<script type="application/json" id="manage-data">${manageData}</script>
<script type="application/json" id="archive-data">${archiveData}</script>
<script type="application/json" id="franchise-data">${franchiseManageData}</script>
<script>
const manageData = JSON.parse(document.getElementById("manage-data").textContent);
const archiveData = JSON.parse(document.getElementById("archive-data").textContent);
const franchiseData = JSON.parse(document.getElementById("franchise-data").textContent);
function showConfirmModal(title, body, danger = false) {
  return new Promise(resolve => {
    document.getElementById("confirm-modal-title").textContent = title;
    document.getElementById("confirm-modal-body").textContent = body;
    const yesBtn = document.getElementById("confirm-modal-yes");
    yesBtn.className = danger ? "remove-button" : "restore-button";
    const modal = document.getElementById("confirm-modal");
    modal.classList.add("open");
    const done = answer => {
      modal.classList.remove("open");
      yesBtn.removeEventListener("click", onYes);
      document.getElementById("confirm-modal-no").removeEventListener("click", onNo);
      resolve(answer);
    };
    const onYes = () => done(true);
    const onNo = () => done(false);
    yesBtn.addEventListener("click", onYes);
    document.getElementById("confirm-modal-no").addEventListener("click", onNo);
  });
}
function showFranchiseModal(options) {
  return new Promise(resolve => {
    document.getElementById("franchise-modal-title").textContent = options.title;
    const nameInput = document.getElementById("franchise-modal-name");
    const typeSelect = document.getElementById("franchise-modal-type");
    const aliasesWrap = document.getElementById("franchise-modal-aliases-wrap");
    const aliasesInput = document.getElementById("franchise-modal-aliases");
    nameInput.value = options.name || "";
    typeSelect.value = options.type || "Anime / Manga";
    aliasesWrap.style.display = options.showAliases ? "flex" : "none";
    aliasesInput.value = options.aliases || "";
    const modal = document.getElementById("franchise-modal");
    modal.classList.add("open");
    nameInput.focus();
    const saveBtn = document.getElementById("franchise-modal-save");
    const cancelBtn = document.getElementById("franchise-modal-cancel");
    const done = payload => {
      modal.classList.remove("open");
      saveBtn.removeEventListener("click", onSave);
      cancelBtn.removeEventListener("click", onCancel);
      resolve(payload);
    };
    const onSave = () => {
      const n = nameInput.value.trim();
      if (!n) { nameInput.focus(); return; }
      done({ name: n, type: typeSelect.value, aliases: aliasesInput.value });
    };
    const onCancel = () => done(null);
    saveBtn.addEventListener("click", onSave);
    cancelBtn.addEventListener("click", onCancel);
  });
}
function showDeleteModal(targetName) {
  return new Promise(resolve => {
    document.getElementById("delete-modal-body").textContent =
      "You are about to permanently delete: " + targetName +
      "\\n\\nThis removes the entire archive folder, including all LoRA files, images, descriptions, metadata and its offline page. This cannot be undone.";
    const input = document.getElementById("delete-modal-input");
    const confirmBtn = document.getElementById("delete-modal-confirm");
    const cancelBtn = document.getElementById("delete-modal-cancel");
    input.value = "";
    confirmBtn.disabled = true;
    const modal = document.getElementById("delete-modal");
    modal.classList.add("open");
    input.focus();
    const onInput = () => { confirmBtn.disabled = input.value.trim() !== "DELETE"; };
    const done = answer => {
      modal.classList.remove("open");
      input.removeEventListener("input", onInput);
      confirmBtn.removeEventListener("click", onConfirm);
      cancelBtn.removeEventListener("click", onCancel);
      resolve(answer);
    };
    const onConfirm = () => done(input.value.trim() === "DELETE");
    const onCancel = () => done(false);
    input.addEventListener("input", onInput);
    confirmBtn.addEventListener("click", onConfirm);
    cancelBtn.addEventListener("click", onCancel);
  });
}
function activateManageView(view) {
  const button = document.querySelector('.manage-nav button[data-view="' + view + '"]');
  if (!button) return false;
  document.querySelectorAll(".manage-nav button").forEach(item => item.classList.toggle("active", item === button));
  document.querySelectorAll(".view-section").forEach(section => section.classList.toggle("active", section.id === "view-" + view));
  return true;
}
document.querySelectorAll(".manage-nav button").forEach(button => {
  button.addEventListener("click", () => activateManageView(button.dataset.view));
});
const requestedView = new URLSearchParams(window.location.search).get("view");
if (requestedView === "settings" && activateManageView(requestedView)) {
  document.title = "Settings";
  document.querySelector("header h1").textContent = "Settings";
  document.querySelector("header .subtitle").textContent = "Manage application preferences and destinations";
  document.querySelector("main > .intro").hidden = true;
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}
const allCharacters = manageData.flatMap(entry => entry.characters.map(character => ({...character, anime:entry.anime, type:entry.type}))).sort((a,b) => (a.name+a.anime).localeCompare(b.name+b.anime));
const inventorySearch = document.getElementById("inventory-search");
const inventoryFranchise = document.getElementById("inventory-franchise");
const inventoryGrid = document.getElementById("inventory-grid");
const inventoryPagination = document.getElementById("inventory-pagination");
let inventoryPage = 0;
const inventoryPageSize = 48;
const selectedCharacterIds = new Set();
const bulkMoveButton = document.getElementById("bulk-move-button");
function updateBulkSelection(){
  document.getElementById("bulk-selection-count").textContent = selectedCharacterIds.size + " selected";
  bulkMoveButton.disabled = selectedCharacterIds.size === 0 || !document.getElementById("bulk-target-franchise").value.trim();
}
manageData.forEach(entry => {
  const option = document.createElement("option");
  option.value = entry.anime;
  option.textContent = entry.anime + " · " + entry.type;
  inventoryFranchise.appendChild(option);
});
function renderInventory() {
  const q = inventorySearch.value.trim().toLowerCase(), f = inventoryFranchise.value;
  const filtered = allCharacters.filter(x => (!f || x.anime === f) && (!q || [x.name, x.anime, x.folder, x.location].join(" ").toLowerCase().includes(q)));
  const pages = Math.max(1, Math.ceil(filtered.length / inventoryPageSize));
  inventoryPage = Math.min(inventoryPage, pages - 1);
  const shown = filtered.slice(inventoryPage * inventoryPageSize, (inventoryPage + 1) * inventoryPageSize);
  inventoryGrid.innerHTML = "";
  if (!shown.length) { inventoryGrid.innerHTML = '<div class="inventory-empty">No characters match your search.</div>'; }
  shown.forEach(x => {
    const card = document.createElement("article"); card.className = "inventory-card";
    const media = x.preview ? '<img loading="lazy" src="' + x.preview.replace(/"/g, "&quot;") + '" alt="">' : '<div class="inventory-card-placeholder">&#9635;</div>';
    card.innerHTML = media + '<div class="inventory-card-body"><label class="inventory-select"><input type="checkbox" class="inventory-entry-check" value="' + escapeHtml(x.id) + '"> Select for bulk move</label><a class="inventory-card-title" href="' + x.url.replace(/"/g, "&quot;") + '">' + escapeHtml(x.name) + '</a><div class="inventory-card-meta">' + escapeHtml(x.anime) + '<br>' + escapeHtml(x.type) + '<br>' + escapeHtml(x.storage_type === "external" ? "External: " + x.location : x.folder) + '</div><div class="inventory-card-actions"><a href="' + x.url.replace(/"/g, "&quot;") + '">Open character page &nearr;</a><button type="button" class="open-safetensors-folder" ' + (x.has_safetensors ? '' : 'disabled') + '>Open Safetensors Folder</button></div></div>';
    const entryCheck = card.querySelector(".inventory-entry-check");
    entryCheck.checked = selectedCharacterIds.has(String(x.id));
    entryCheck.addEventListener("change", () => { if (entryCheck.checked) selectedCharacterIds.add(String(x.id)); else selectedCharacterIds.delete(String(x.id)); updateBulkSelection(); });
    const checkpointButton = card.querySelector(".open-safetensors-folder");
    checkpointButton.addEventListener("click", async event => {
      event.preventDefault(); event.stopPropagation();
      if (checkpointButton.disabled) return;
      const originalText = checkpointButton.textContent;
      checkpointButton.disabled = true; checkpointButton.textContent = "Opening...";
      try {
        const response = await fetch("/open-folder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entry_id: x.id, target: "checkpoints" }) });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error || "Could not open the Safetensors folder.");
        checkpointButton.textContent = "Folder Opened";
      } catch (error) {
        document.getElementById("move-status").textContent = error.message;
        checkpointButton.textContent = originalText;
      } finally { checkpointButton.disabled = false; }
    });
    inventoryGrid.appendChild(card);
  });
  inventoryPagination.innerHTML = "";
  const label = document.createElement("span");
  label.textContent = filtered.length ? "Showing " + (inventoryPage * inventoryPageSize + 1) + "–" + Math.min((inventoryPage + 1) * inventoryPageSize, filtered.length) + " of " + filtered.length + " characters" : "0 characters";
  const controls = document.createElement("div"), prev = document.createElement("button"), next = document.createElement("button");
  prev.textContent = "Previous"; prev.disabled = inventoryPage === 0; prev.addEventListener("click", () => { inventoryPage--; renderInventory(); });
  next.textContent = "Next"; next.disabled = inventoryPage >= pages - 1; next.addEventListener("click", () => { inventoryPage++; renderInventory(); });
  controls.append(prev, next); inventoryPagination.append(label, controls);
}
inventorySearch.addEventListener("input", () => { inventoryPage = 0; renderInventory(); });
inventoryFranchise.addEventListener("change", () => { inventoryPage = 0; renderInventory(); });
renderInventory();
document.getElementById("bulk-target-franchise").addEventListener("input", updateBulkSelection);
bulkMoveButton.addEventListener("click", async () => {
  const target_franchise = document.getElementById("bulk-target-franchise").value.trim();
  const target_type = document.getElementById("bulk-target-type").value;
  if (!target_franchise || !selectedCharacterIds.size) return;
  const ok = await showConfirmModal(
    "Bulk Move Characters",
    "Move " + selectedCharacterIds.size + " selected character(s) to " + target_franchise + "?\\n\\nDownloaded files will remain untouched."
  );
  if (!ok) return;
  bulkMoveButton.disabled = true;
  const status = document.getElementById("move-status"); status.textContent = "Moving selected characters...";
  try {
    const response = await fetch("/move-characters", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target_franchise, entry_ids: Array.from(selectedCharacterIds), target_type }) });
    const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || "Bulk move failed.");
    status.textContent = result.moved.length + " character(s) moved to " + result.target_franchise + ". Downloaded files were not changed. Refreshing...";
    setTimeout(() => window.location.reload(), 1100);
  } catch (error) { status.textContent = "ERROR: " + error.message; updateBulkSelection(); }
});
const franchiseGrid = document.getElementById("franchise-grid"), franchiseEmpty = document.getElementById("franchise-empty");
async function editFranchise(item) {
  const modalResult = await showFranchiseModal({
    title: "Edit Franchise",
    name: item.name,
    type: item.type,
    aliases: (item.aliases || []).join(", "),
    showAliases: true
  });
  if (!modalResult) return;
  const status = document.getElementById("franchise-status");
  try {
    const response = await fetch("/edit-franchise", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ current_name: item.name, name: modalResult.name, type: modalResult.type, aliases: modalResult.aliases.split(",").map(v => v.trim()).filter(Boolean) }) });
    const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || "Update failed.");
    status.textContent = "Updated " + result.franchise.name + ". Refreshing..."; setTimeout(() => window.location.reload(), 900);
  } catch (error) { status.textContent = "ERROR: " + error.message; }
}
function renderFranchises() {
  const q = document.getElementById("franchise-search").value.trim().toLowerCase();
  const matches = franchiseData.filter(x => [x.name, x.type, ...(x.aliases || [])].join(" ").toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  franchiseGrid.innerHTML = "";
  matches.forEach(x => {
    const card = document.createElement("article"); card.className = "franchise-card";
    card.innerHTML = '<span class="franchise-count">' + x.count + ' characters</span><strong>' + escapeHtml(x.name) + '</strong><span>' + escapeHtml(x.type) + ((x.aliases || []).length ? ' · ' + x.aliases.length + ' aliases' : '') + '</span><br><button type="button" class="franchise-edit">Edit</button>';
    card.querySelector("button").addEventListener("click", () => editFranchise(x));
    franchiseGrid.appendChild(card);
  });
  franchiseEmpty.hidden = matches.length > 0;
}
document.getElementById("franchise-search").addEventListener("input", renderFranchises);
renderFranchises();
async function chooseFolderInto(input, statusElement) {
  try {
    const response = await fetch("/select-destination-folder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Enter the folder path directly in the text box.");
    if (!result.cancelled && result.destination) input.value = result.destination;
  } catch (error) {
    if (statusElement) statusElement.textContent = error.message;
  }
}
document.getElementById("browse-storage-button").addEventListener("click", () => chooseFolderInto(document.getElementById("download-directory"), document.getElementById("storage-status")));
document.getElementById("browse-import-button").addEventListener("click", () => chooseFolderInto(document.getElementById("import-folder"), document.getElementById("import-status")));
document.getElementById("browse-comfyui-lora-button").addEventListener("click", () => chooseFolderInto(document.getElementById("comfyui-lora-directory"), document.getElementById("comfyui-lora-status")));
const modelFilesToggle = document.getElementById("download-model-files-toggle");
const modelFilesStatus = document.getElementById("download-model-files-status");
async function loadDownloadPreferences() {
  try {
    const response = await fetch("/app-settings");
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Could not load settings.");
    const enabled = result.download_model_files !== false;
    modelFilesToggle.checked = enabled;
    modelFilesStatus.textContent = enabled
      ? "Model weight file downloads are ON by default. Civitai downloads and repairs will include .safetensors / .ckpt files."
      : "Model weight file downloads are OFF. Civitai downloads keep metadata and preview images only.";
  } catch (error) { modelFilesStatus.textContent = "ERROR: " + error.message; }
}
modelFilesToggle.addEventListener("change", async () => {
  const enabled = modelFilesToggle.checked;
  modelFilesToggle.disabled = true;
  modelFilesStatus.textContent = "Saving download preference...";
  try {
    const response = await fetch("/download-preferences", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model_files: enabled }) });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Could not save download preference.");
    modelFilesStatus.textContent = enabled
      ? "Saved. Civitai downloads and repairs will now include .safetensors / .ckpt weight files."
      : "Saved. Civitai downloads will now skip weight files and save metadata and preview images only.";
  } catch (error) {
    modelFilesToggle.checked = !enabled;
    modelFilesStatus.textContent = "ERROR: " + error.message;
  } finally { modelFilesToggle.disabled = false; }
});
loadDownloadPreferences();
const comfyuiLoraInput = document.getElementById("comfyui-lora-directory");
const comfyuiLoraStatus = document.getElementById("comfyui-lora-status");
async function loadComfyUiLoraDestination() {
  try {
    const response = await fetch("/app-settings"); const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Could not load settings.");
    comfyuiLoraInput.value = result.comfyui_lora_directory || "";
    comfyuiLoraStatus.textContent = comfyuiLoraInput.value ? "Default destination saved. Copy actions will use this folder automatically." : "No default destination saved yet. Enter your ComfyUI models/loras folder path.";
  } catch (error) { comfyuiLoraStatus.textContent = "ERROR: " + error.message; }
}
async function saveComfyUiLoraDestination(value) {
  const saveButton = document.getElementById("save-comfyui-lora-button"), clearButton = document.getElementById("clear-comfyui-lora-button");
  saveButton.disabled = true; clearButton.disabled = true; comfyuiLoraStatus.textContent = value ? "Saving default destination..." : "Clearing default destination...";
  try {
    const response = await fetch("/comfyui-settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ comfyui_lora_directory: value }) });
    const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || "Could not save the destination.");
    comfyuiLoraInput.value = result.comfyui_lora_directory || "";
    comfyuiLoraStatus.textContent = comfyuiLoraInput.value ? "Saved. Copy Safetensors will now use this folder automatically." : "Default destination cleared.";
  } catch (error) { comfyuiLoraStatus.textContent = "ERROR: " + error.message; }
  finally { saveButton.disabled = false; clearButton.disabled = false; }
}
document.getElementById("save-comfyui-lora-button").addEventListener("click", () => saveComfyUiLoraDestination(comfyuiLoraInput.value.trim()));
document.getElementById("clear-comfyui-lora-button").addEventListener("click", () => saveComfyUiLoraDestination(""));
loadComfyUiLoraDestination();
const storageInput = document.getElementById("download-directory");
const storageButton = document.getElementById("save-storage-button");
const storageStatus = document.getElementById("storage-status");
storageButton.addEventListener("click", async () => {
  const download_directory = storageInput.value.trim(); if (!download_directory) return;
  storageButton.disabled = true; storageStatus.textContent = "Saving location...";
  try {
    const response = await fetch("/storage-settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ download_directory }) });
    const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || "Could not save location.");
    storageInput.value = result.download_directory; storageStatus.textContent = "Saved. New downloads will use this location. Existing files remain where they are. Refreshing...";
    setTimeout(() => window.location.reload(), 1000);
  } catch (error) { storageStatus.textContent = "ERROR: " + error.message; } finally { storageButton.disabled = false; }
});
async function startLibraryWideMaintenance(action, button) {
  const status = document.getElementById("health-status");
  const buttons = [document.getElementById("health-check-button"), document.getElementById("health-repair-all-button")];
  if (action === "update") {
    const ok = await showConfirmModal(
      "Repair / Update All",
      "Repair/update all registered LoRAs that have a Civitai source? Existing archived versions are preserved; invalid files are replaced only after a successful download."
    );
    if (!ok) return;
  }
  buttons.forEach(item => item.disabled = true);
  const oldText = button.textContent;
  button.textContent = action === "check" ? "Starting..." : "Queueing...";
  status.textContent = action === "check" ? "Queueing a library-wide health check..." : "Queueing a library-wide repair/update...";
  try {
    const response = await fetch("/library-maintenance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, entry_id: null, entry_ids: null }) });
    const started = await response.json();
    if (!response.ok || !started.success || !started.job_id) throw new Error(started.error || "Could not queue library maintenance.");
    status.textContent = (action === "check" ? "Health check" : "Repair/update") + " queued successfully. It will continue while you browse other pages. Open the Download Center to monitor or control it.";
    const link = document.createElement("a"); link.href = "/downloads"; link.textContent = " Open Download Center"; status.appendChild(link);
  } catch (error) {
    status.textContent = "ERROR: " + error.message;
  } finally {
    buttons.forEach(item => item.disabled = false);
    button.textContent = oldText;
  }
}
document.getElementById("health-check-button").addEventListener("click", event => startLibraryWideMaintenance("check", event.currentTarget));
document.getElementById("health-repair-all-button").addEventListener("click", event => startLibraryWideMaintenance("update", event.currentTarget));
const apiKeyInput = document.getElementById("api-key-input");
const apiKeyStatus = document.getElementById("api-key-status");
const apiKeySave = document.getElementById("api-key-save");
const apiKeyTest = document.getElementById("api-key-test");
const apiKeyClear = document.getElementById("api-key-clear");
const apiKeyVisibility = document.getElementById("api-key-visibility");
let apiKeyConfigured = false;
async function loadApiKeyStatus() {
  try {
    const response = await fetch("/app-settings"); const result = await response.json();
    if (!response.ok || !result.success) throw new Error("Could not load application settings.");
    apiKeyConfigured = result.api_key_configured === true;
    apiKeyStatus.textContent = apiKeyConfigured
      ? "A Civitai API key is saved locally. For security, its value is not shown here."
      : "No API key is configured. You can still browse public model information; authenticated downloads may require a key.";
  } catch (error) { apiKeyStatus.textContent = "ERROR: " + error.message; }
}
apiKeyVisibility.addEventListener("click", () => {
  const showing = apiKeyInput.type === "text";
  apiKeyInput.type = showing ? "password" : "text";
  apiKeyVisibility.textContent = showing ? "Show" : "Hide";
});
async function sendApiKeyAction(action) {
  const api_key = apiKeyInput.value.trim();
  const response = await fetch("/api-key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, api_key }) });
  const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || "API key operation failed."); return result;
}
apiKeySave.addEventListener("click", async () => {
  if (!apiKeyInput.value.trim()) { apiKeyStatus.textContent = "Enter a new key before saving."; return; }
  apiKeySave.disabled = true; apiKeyStatus.textContent = "Saving the API key locally...";
  try { await sendApiKeyAction("save"); apiKeyInput.value = ""; apiKeyConfigured = true; apiKeyStatus.textContent = "API key saved. Test the connection to verify it."; }
  catch (error) { apiKeyStatus.textContent = "ERROR: " + error.message; } finally { apiKeySave.disabled = false; }
});
apiKeyTest.addEventListener("click", async () => {
  apiKeyTest.disabled = true; apiKeyStatus.textContent = "Contacting Civitai to validate the key...";
  try { const result = await sendApiKeyAction("test"); apiKeyStatus.textContent = "Connection successful. Authenticated as " + result.username + "."; }
  catch (error) { apiKeyStatus.textContent = "ERROR: " + error.message; } finally { apiKeyTest.disabled = false; }
});
apiKeyClear.addEventListener("click", async () => {
  if (!apiKeyConfigured && !apiKeyInput.value.trim()) { apiKeyStatus.textContent = "No saved API key to remove."; return; }
  const ok = await showConfirmModal("Remove API Key", "Remove the saved Civitai API key from this computer?", true);
  if (!ok) return;
  apiKeyClear.disabled = true; apiKeyStatus.textContent = "Removing the saved key...";
  try { await sendApiKeyAction("clear"); apiKeyInput.value = ""; apiKeyConfigured = false; apiKeyStatus.textContent = "Saved API key removed. Public browsing remains available."; }
  catch (error) { apiKeyStatus.textContent = "ERROR: " + error.message; } finally { apiKeyClear.disabled = false; }
});
loadApiKeyStatus();
let importCandidates = [];
const importFolder = document.getElementById("import-folder"), importStatus = document.getElementById("import-status");
const importList = document.getElementById("import-candidates"), importFooter = document.getElementById("import-footer");
const scanImportButton = document.getElementById("scan-import-button"), importSelectedButton = document.getElementById("import-selected-button");
const scanDownloadButton = document.getElementById("scan-download-button");
scanDownloadButton.addEventListener("click", () => { importFolder.value = scanDownloadButton.dataset.folder || importFolder.value; scanImportButton.click(); });
function formatBytes(bytes) {
  if (bytes < 1024) return bytes + " B";
  const units = ["KB", "MB", "GB", "TB"]; let value = bytes / 1024, index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
  return value.toFixed(1) + " " + units[index];
}
scanImportButton.addEventListener("click", async () => {
  const folder = importFolder.value.trim(); if (!folder) return;
  scanImportButton.disabled = true; importStatus.textContent = "Scanning folders..."; importList.innerHTML = ""; importFooter.hidden = true;
  try {
    const response = await fetch("/scan-import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folder }) });
    const result = await response.json(); if (!response.ok || !result.candidates) throw new Error(result.error || "Folder scan failed.");
    importCandidates = result.candidates;
    const invalidFolders = result.invalid_folders || [];
    const warnings = result.warnings || [];
    const duplicateCount = importCandidates.filter(c => c.is_duplicate).length;
    importStatus.textContent = importCandidates.length + " model candidate(s), " + result.checkpoint_count + " checkpoint file(s), " + formatBytes(result.total_bytes) + ", " + duplicateCount + " duplicate(s), " + invalidFolders.length + " invalid folder(s), " + warnings.length + " metadata warning(s).";
    importCandidates.forEach(candidate => {
      const label = document.createElement("label"); label.className = "import-candidate" + (candidate.is_duplicate ? " duplicate" : "");
      const checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.value = candidate.candidate_key; checkbox.checked = !candidate.is_duplicate; checkbox.disabled = candidate.is_duplicate;
      const main = document.createElement("span"); main.className = "import-candidate-main";
      const title = document.createElement("strong"); title.textContent = candidate.name;
      const detail = document.createElement("small"); detail.textContent = candidate.file_count + " checkpoint file(s) · " + formatBytes(candidate.total_bytes) + " · " + (candidate.group_kind === "loose_file" ? "Loose checkpoint" : "Model folder");
      main.append(title, detail);
      if (candidate.is_duplicate) { const dup = document.createElement("small"); dup.className = "duplicate-label"; dup.textContent = "Duplicate: " + candidate.duplicates.map(i => i.kind.replaceAll("_", " ")).join(", "); main.append(dup); }
      label.append(checkbox, main); importList.appendChild(label);
    });
    invalidFolders.forEach(f => {
      const item = document.createElement("div"); item.className = "import-candidate";
      const main = document.createElement("span"); main.className = "import-candidate-main";
      const title = document.createElement("strong"); title.textContent = f.name || f.folder || "Unrecognized folder";
      const detail = document.createElement("small"); detail.textContent = f.reason || "No usable checkpoint files were found.";
      main.append(title, detail); item.appendChild(main); importList.appendChild(item);
    });
    warnings.forEach(w => {
      const item = document.createElement("div"); item.className = "import-candidate";
      const main = document.createElement("span"); main.className = "import-candidate-main";
      const title = document.createElement("strong"); title.textContent = "Metadata warning: " + (w.name || w.folder || "Model folder");
      const detail = document.createElement("small"); detail.textContent = w.reason || "Some metadata could not be read.";
      main.append(title, detail); item.appendChild(main); importList.appendChild(item);
    });
    importFooter.hidden = !importCandidates.some(c => !c.is_duplicate);
  } catch (error) { importStatus.textContent = "ERROR: " + error.message; importCandidates = []; }
  finally { scanImportButton.disabled = false; }
});
importSelectedButton.addEventListener("click", async () => {
  const folder = importFolder.value.trim(), anime = document.getElementById("import-franchise").value.trim();
  const candidate_keys = Array.from(importList.querySelectorAll('input[type="checkbox"]:checked')).map(input => input.value);
  const franchise_type = document.getElementById("import-franchise-type").value;
  if (!candidate_keys.length || !anime) { importStatus.textContent = "Select at least one non-duplicate entry and enter a franchise name."; return; }
  importSelectedButton.disabled = true; importStatus.textContent = "Registering selected models...";
  try {
    const response = await fetch("/import-models", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folder, candidate_keys, anime, franchise_type }) });
    const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || "Import failed.");
    importStatus.textContent = result.imported_count + " model(s) registered. " + result.skipped_count + " duplicate(s) skipped. Original files were not moved or modified. Refreshing...";
    setTimeout(() => window.location.reload(), 1200);
  } catch (error) { importStatus.textContent = "ERROR: " + error.message; }
  finally { importSelectedButton.disabled = false; }
});
document.getElementById("create-franchise-button").addEventListener("click", async () => {
  const modalResult = await showFranchiseModal({
    title: "Create Franchise",
    name: "",
    type: "Anime / Manga",
    showAliases: false
  });
  if (!modalResult) return;
  const status = document.getElementById("franchise-status");
  try {
    const response = await fetch("/create-franchise", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: modalResult.name, type: modalResult.type }) });
    const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || "Creation failed.");
    status.textContent = "Created " + result.franchise.name + ". Refreshing..."; setTimeout(() => window.location.reload(), 900);
  } catch (error) { status.textContent = "ERROR: " + error.message; }
});
const animeSelect = document.getElementById("remove-anime");
const characterSelect = document.getElementById("remove-character");
const removeButton = document.getElementById("remove-button");
const removeStatus = document.getElementById("remove-status");
function updateCharacterOptions() {
  const selectedAnime = manageData.find(item => item.anime === animeSelect.value);
  characterSelect.innerHTML = '<option value="">Select character...</option>';
  if (selectedAnime) {
    selectedAnime.characters.forEach(character => {
      const option = document.createElement("option");
      option.value = character.folder;
      option.textContent = character.name;
      characterSelect.appendChild(option);
    });
  }
  characterSelect.disabled = !selectedAnime || selectedAnime.characters.length === 0;
  removeButton.disabled = true;
}
animeSelect.addEventListener("change", updateCharacterOptions);
characterSelect.addEventListener("change", () => { removeButton.disabled = !characterSelect.value; });
document.getElementById("remove-character-form").addEventListener("submit", async event => {
  event.preventDefault();
  const anime = animeSelect.value;
  const folder = characterSelect.value;
  const character = characterSelect.options[characterSelect.selectedIndex].textContent;
  if (!folder) return;
  const ok = await showConfirmModal(
    "Remove Character",
    'Are you sure you want to remove "' + character + '" from "' + anime + '"?\\n\\nIts downloaded files and archive will NOT be deleted.',
    true
  );
  if (!ok) return;
  removeButton.disabled = true; removeButton.textContent = "Removing...";
  removeStatus.textContent = "Updating your library...";
  try {
    const response = await fetch("/remove-character", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ anime, folder }) });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Removal failed.");
    removeStatus.textContent = result.character + " was removed from " + result.anime + ". Archive preserved. Refreshing...";
    setTimeout(() => window.location.reload(), 1200);
  } catch (error) {
    removeStatus.textContent = "ERROR: " + error.message;
    removeButton.disabled = false; removeButton.textContent = "Remove Character";
  }
});
const moveSourceSelect = document.getElementById("move-source-anime");
const moveCharacterSelect = document.getElementById("move-character");
const moveTargetSelect = document.getElementById("move-target-anime");
const moveNewFranchiseInput = document.getElementById("move-new-franchise");
const moveNewFranchiseType = document.getElementById("move-new-franchise-type");
const moveButton = document.getElementById("move-button");
const moveStatus = document.getElementById("move-status");
manageData.forEach(item => {
  const option = document.createElement("option");
  option.value = item.anime;
  option.textContent = item.anime + " · " + (item.type || "Other");
  moveSourceSelect.appendChild(option);
});
function updateMoveChoices() {
  const sourceAnime = moveSourceSelect.value;
  const sourceEntry = manageData.find(item => item.anime === sourceAnime);
  moveCharacterSelect.innerHTML = '<option value="">Select character...</option>';
  moveTargetSelect.innerHTML = '<option value="">To franchise...</option>';
  if (sourceEntry) {
    sourceEntry.characters.forEach(character => {
      const option = document.createElement("option");
      option.value = character.id;
      option.textContent = character.name;
      moveCharacterSelect.appendChild(option);
    });
  }
  manageData.filter(item => item.anime !== sourceAnime).forEach(item => {
    const option = document.createElement("option");
    option.value = item.anime;
    option.textContent = item.anime;
    moveTargetSelect.appendChild(option);
  });
  moveCharacterSelect.disabled = !sourceEntry || sourceEntry.characters.length === 0;
  moveTargetSelect.disabled = !sourceEntry || manageData.length < 2;
  moveNewFranchiseInput.disabled = !sourceEntry;
  moveNewFranchiseInput.value = ""; moveNewFranchiseType.value = "";
  moveButton.disabled = true;
}
function updateMoveButton() {
  moveButton.disabled = !(
    moveSourceSelect.value &&
    moveCharacterSelect.value &&
    (moveTargetSelect.value || moveNewFranchiseInput.value.trim()) &&
    (!moveTargetSelect.value || moveSourceSelect.value !== moveTargetSelect.value)
  );
}
moveSourceSelect.addEventListener("change", updateMoveChoices);
moveCharacterSelect.addEventListener("change", updateMoveButton);
moveTargetSelect.addEventListener("change", () => { if (moveTargetSelect.value) moveNewFranchiseInput.value = ""; updateMoveButton(); });
moveNewFranchiseInput.addEventListener("input", () => { if (moveNewFranchiseInput.value.trim()) moveTargetSelect.value = ""; updateMoveButton(); });
moveButton.addEventListener("click", async () => {
  const targetAnime = moveNewFranchiseInput.value.trim() || moveTargetSelect.value;
  const targetType = moveNewFranchiseInput.value.trim() ? moveNewFranchiseType.value : "";
  const entryId = moveCharacterSelect.value;
  const character = moveCharacterSelect.options[moveCharacterSelect.selectedIndex].textContent;
  if (!moveSourceSelect.value || !entryId || !targetAnime) return;
  if (targetAnime.toLowerCase() === moveSourceSelect.value.toLowerCase()) return;
  if (moveNewFranchiseInput.value.trim() && !targetType) {
    moveStatus.textContent = "Choose a franchise type for the new destination.";
    return;
  }
  const ok = await showConfirmModal(
    "Move Character",
    'Move "' + character + '" from "' + moveSourceSelect.value + '" to "' + targetAnime + '"?\\n\\nThe downloaded archive and all files will remain untouched.'
  );
  if (!ok) return;
  moveButton.disabled = true; moveButton.textContent = "Moving...";
  moveStatus.textContent = "Updating franchise categories...";
  try {
    const response = await fetch("/move-characters", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target_franchise: targetAnime, target_type: targetType, entry_ids: [entryId] }) });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Move failed.");
    moveStatus.textContent = result.moved.length + " character moved to " + result.target_franchise + ". Archive preserved. Refreshing...";
    setTimeout(() => window.location.reload(), 1000);
  } catch (error) {
    moveStatus.textContent = "ERROR: " + error.message;
    moveButton.textContent = "Move Character";
    updateMoveButton();
  }
});
const archiveSelect = document.getElementById("archive-character");
const restoreAnimeSelect = document.getElementById("restore-anime");
const restoreButton = document.getElementById("restore-button");
const deleteForeverButton = document.getElementById("delete-forever-button");
const archiveStatus = document.getElementById("archive-status");
function updateArchiveButtons() {
  const selected = archiveData.find(item => item.folder === archiveSelect.value);
  restoreButton.disabled = !selected || selected.in_library || !restoreAnimeSelect.value;
  deleteForeverButton.disabled = !selected;
}
archiveSelect.addEventListener("change", updateArchiveButtons);
restoreAnimeSelect.addEventListener("change", updateArchiveButtons);
restoreButton.addEventListener("click", async () => {
  const folder = archiveSelect.value, anime = restoreAnimeSelect.value;
  const selected = archiveData.find(item => item.folder === folder);
  if (!selected || !anime || selected.in_library) return;
  restoreButton.disabled = true; deleteForeverButton.disabled = true;
  archiveStatus.textContent = "Restoring archive to the library...";
  try {
    const response = await fetch("/restore-character", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folder, anime }) });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Restore failed.");
    archiveStatus.textContent = result.character + " restored to " + result.anime + ". Refreshing...";
    setTimeout(() => window.location.reload(), 1200);
  } catch (error) { archiveStatus.textContent = "ERROR: " + error.message; updateArchiveButtons(); }
});
deleteForeverButton.addEventListener("click", async () => {
  const folder = archiveSelect.value;
  const selected = archiveData.find(item => item.folder === folder);
  if (!selected) return;
  const confirmed = await showDeleteModal(selected.name);
  if (!confirmed) {
    archiveStatus.textContent = "Deletion cancelled. The archive was not changed.";
    return;
  }
  restoreButton.disabled = true; deleteForeverButton.disabled = true;
  archiveStatus.textContent = "Permanently deleting the archive...";
  try {
    const response = await fetch("/delete-character", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folder }) });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Permanent deletion failed.");
    archiveStatus.textContent = result.character + " was permanently deleted. Refreshing...";
    setTimeout(() => window.location.reload(), 1500);
  } catch (error) { archiveStatus.textContent = "ERROR: " + error.message; updateArchiveButtons(); }
});
</script>
</body>
</html>`;

  let page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>My LoRA Library</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; background: #17171d; color: #eeeeF4; font-family: Arial, sans-serif; font-size: 13px; }
header { position: relative; background: #22222b; padding: 18px 4%; border-bottom: 1px solid #383842; }
.header-brand { display: flex; align-items: center; gap: 16px; min-width: 0; }
.app-logo { display: block; width: auto; height: 58px; max-width: 150px; object-fit: contain; }
.header-copy { min-width: 0; }
header h1 { font-size: 22px; margin: 0 0 5px; }
@media (max-width: 640px) { .header-brand { gap: 10px; } .app-logo { height: 44px; max-width: 112px; } }
header p { color: #999; margin: 0; font-size: 12px; }
.header-actions { position: absolute; right: 4%; top: 50%; transform: translateY(-50%); display: flex; align-items: center; gap: 8px; }
.manage-link { position: static; display: inline-flex; align-items: center; gap: 8px; padding: 9px 13px; border: 1px solid #51465f; border-radius: 7px; background: #302a3a; color: #d8c2f4; text-decoration: none; font-size: 12px; font-weight: bold; transition: background .15s, border-color .15s; }
.manage-link:hover { background: #40344f; border-color: #a77bea; }
.trash-icon { font-size: 17px; }
main { max-width: 1500px; margin: auto; padding: 18px 4%; }
.online-search-panel { background: #22222b; border: 1px solid #49405c; border-radius: 7px; padding: 15px; margin-bottom: 18px; }
.online-search-panel h2 { margin: 0 0 7px; font-size: 15px; color: #c9a7ff; }
.online-search-description { color: #999; font-size: 11px; line-height: 1.5; margin: 0 0 12px; }
.online-search-controls { display: grid; grid-template-columns: minmax(180px,1fr) 135px auto; gap: 9px; }
.online-search-controls input,.online-search-controls select { min-width: 0; padding: 10px; background: #17171d; border: 1px solid #494956; border-radius: 5px; color: white; font-size: 12px; }
.online-search-controls button,#load-more-models { padding: 10px 15px; background: #68449a; border: 0; border-radius: 5px; color: white; cursor: pointer; font-size: 12px; font-weight: bold; }
.online-search-controls button:disabled,#load-more-models:disabled { opacity: .5; cursor: wait; }
.online-search-sort-control { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; color: #bbb; font-size: 11px; }
.online-search-sort-control select { padding: 7px 10px; background: #17171d; border: 1px solid #494956; border-radius: 5px; color: white; font-size: 11px; }
.online-search-sort-control button { padding: 7px 11px; background: #302a3a; border: 1px solid #51465f; border-radius: 5px; color: #d8c2f4; font-size: 11px; cursor: pointer; }
.online-search-content-preference { margin-top: 10px; padding: 10px; background: #1c1c24; border: 1px solid #3a3a48; border-radius: 5px; font-size: 11px; }
.online-search-content-preference label { display: flex; align-items: center; gap: 7px; color: #ddd; cursor: pointer; }
.online-search-advanced { margin-top: 10px; color: #bbb; font-size: 11px; }
.online-search-advanced summary { cursor: pointer; color: #c9a7ff; }
.online-search-advanced-fields { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 8px; margin-top: 10px; align-items: center; }
.online-search-advanced-fields input[type="text"] { min-width: 0; padding: 9px; background: #17171d; border: 1px solid #494956; border-radius: 5px; color: white; font-size: 11px; }
.online-search-advanced-fields label { display: flex; align-items: center; gap: 6px; color: #bbb; }
@media(max-width:650px) { .online-search-advanced-fields { grid-template-columns: 1fr; } }
#civitai-search-status { margin-top: 10px; color: #aaa; font-size: 11px; white-space: pre-wrap; }
#civitai-search-results { display: grid; gap: 6px; margin-top: 12px; }
.civitai-result { display: grid; grid-template-columns: 420px minmax(0,1fr) 172px; gap: 16px; align-items: center; padding: 12px; background: #1b1b23; border: 1px solid #343440; border-radius: 6px; }
.civitai-result-previews { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 6px; min-width: 0; }
.civitai-result-previews img { display: block; width: 100%; height: 190px; object-fit: contain; border-radius: 5px; background: #17171d; min-width: 0; }
.civitai-result-previews img[hidden] { display: none; }
.civitai-result-name { color: #c9a7ff; font-weight: bold; font-size: 13px; text-decoration: none; }
.civitai-result-name:hover { text-decoration: underline; }
.civitai-result-meta { color: #999; font-size: 11px; margin-top: 6px; }
.civitai-result-extra { color: #aaa; font-size: 11px; margin-top: 5px; line-height: 1.5; overflow-wrap: anywhere; }
.civitai-result-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.civitai-result-tag { padding: 3px 6px; background: #292934; border: 1px solid #3a3a48; border-radius: 3px; color: #bdb3cf; font-size: 10px; }
.civitai-result-actions { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
.civitai-result-downloads { color: #ddd; font-size: 11px; white-space: normal; text-align: right; margin-bottom: 3px; }
.civitai-result-action { display: block; padding: 9px 10px; background: #302a3a; border: 1px solid #51465f; border-radius: 5px; color: #e5d8f5; cursor: pointer; font-size: 11px; font-weight: bold; text-align: center; text-decoration: none; }
.civitai-result-action:hover { background: #40344f; }
.civitai-result-action.primary { background: #68449a; border-color: #68449a; color: white; }
.civitai-result-action.primary:hover { background: #8059b5; }
#load-more-models { display: none; margin-top: 10px; }
@media(max-width:850px) { .online-search-controls { grid-template-columns: 1fr 1fr; } }
@media(max-width:1000px) { .civitai-result { grid-template-columns: minmax(0,360px) minmax(0,1fr); } .civitai-result-previews img { height: 170px; } .civitai-result-actions { grid-column: 2; flex-direction: row; flex-wrap: wrap; align-items: center; } .civitai-result-downloads { width: 100%; text-align: left; } }
@media(max-width:760px) { .civitai-result { grid-template-columns: minmax(0,1fr); } .civitai-result-previews img { height: 180px; } .civitai-result-actions { grid-column: 1; flex-direction: row; flex-wrap: wrap; align-items: center; } }
@media(max-width:520px) { .online-search-controls { grid-template-columns: 1fr; } .civitai-result { gap: 10px; } .civitai-result-previews { gap: 4px; } .civitai-result-previews img { height: 135px; } .civitai-result-actions { grid-column: 1; flex-direction: row; flex-wrap: wrap; } .civitai-result-downloads { width: auto; margin: 0 auto 0 0; text-align: left; } .civitai-result-action { flex: 1 1 130px; } }
.library-stats { color: #999; font-size: 11px; margin-bottom: 12px; }
.add-panel { background: #22222b; border: 1px solid #49405c; border-radius: 7px; padding: 15px; margin-bottom: 18px; }
.add-panel h2 { margin: 0 0 12px; font-size: 15px; color: #c9a7ff; }
.add-form { display: grid; grid-template-columns: 1fr 1fr auto; gap: 9px; }
.add-form input { min-width: 0; padding: 10px; background: #17171d; border: 1px solid #494956; border-radius: 5px; color: white; font-size: 12px; }
.add-form button { padding: 10px 15px; background: #68449a; border: none; border-radius: 5px; color: white; cursor: pointer; font-weight: bold; font-size: 12px; }
.add-form button:hover { background: #8059b5; }
.add-form button:disabled { opacity: .55; cursor: wait; }
#add-status { margin-top: 10px; color: #aaa; font-size: 11px; white-space: pre-wrap; }
.restore-button,.move-button,.remove-button { padding: 8px 12px; border: 0; border-radius: 5px; color: white; cursor: pointer; font-size: 11px; font-weight: bold; }
.restore-button { background: #68449a; }
.move-button { background: #347e75; }
.remove-button { background: #843f4b; }
.franchise-autocomplete { position: relative; min-width: 0; }
.franchise-autocomplete input,.franchise-new-type select { box-sizing: border-box; width: 100%; min-width: 0; padding: 10px; background: #17171d; border: 1px solid #494956; border-radius: 5px; color: white; font-size: 12px; }
.franchise-suggestions { position: absolute; z-index: 30; top: calc(100% + 4px); left: 0; right: 0; max-height: 280px; overflow-y: auto; background: #24232d; border: 1px solid #5a506b; border-radius: 6px; box-shadow: 0 10px 24px #0008; }
.franchise-suggestions[hidden],.franchise-new-type[hidden] { display: none; }
.franchise-suggestion { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; padding: 10px 12px; background: transparent; border: 0; border-bottom: 1px solid #393642; border-radius: 0; color: #eee; text-align: left; font-size: 12px; white-space: normal; cursor: pointer; }
.franchise-suggestion:hover { background: #393044; }
.franchise-suggestion small { color: #bca6d8; font-size: 10px; white-space: nowrap; }
.add-franchise-suggestion { color: #c9a7ff; justify-content: flex-start; }
.franchise-new-type small { display: block; margin-top: 5px; color: #aaa; font-size: 10px; }
.franchise-type-label { margin-left: 10px; padding: 3px 7px; border: 1px solid #51465f; border-radius: 10px; color: #c9a7ff; font-size: 10px; font-weight: normal; vertical-align: middle; }
@media (max-width: 750px) {
  .header-actions { position: static; transform: none; margin-top: 14px; flex-wrap: wrap; }
  .manage-link { padding: 8px 10px; }
  .add-form { grid-template-columns: 1fr; }
}
.search-box { width: 100%; max-width: 420px; padding: 9px 12px; background: #252530; border: 1px solid #494956; border-radius: 5px; color: white; font-size: 12px; outline: none; margin-bottom: 16px; }
.search-box:focus { border-color: #a77bea; }
.category-maintenance-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 9px 12px; background: #25232e; border-bottom: 1px solid #383842; }
.category-maintenance-toolbar button { border: 1px solid #55476a; background: #30283d; color: #e4d5f5; border-radius: 5px; padding: 6px 9px; font-size: 10px; cursor: pointer; }
.category-maintenance-toolbar button.update { background: #347e75; border-color: #347e75; color: white; }
.category-maintenance-toolbar button:disabled { opacity: .55; cursor: wait; }
.category-maintenance-status { color: #999; font-size: 10px; white-space: pre-wrap; }
.anime-section { margin-bottom: 7px; background: #22222b; border: 1px solid #383842; border-radius: 5px; overflow: visible; }
.anime-section summary { cursor: pointer; list-style: none; display: flex; align-items: center; gap: 10px; padding: 10px 12px; user-select: none; }
.anime-section summary::-webkit-details-marker { display: none; }
.anime-section summary::before { content: "▶"; color: #a77bea; font-size: 9px; transition: transform .15s; }
.anime-section[open] summary::before { transform: rotate(90deg); }
.anime-section summary:hover { background: #2b2935; }
.anime-title { font-size: 13px; font-weight: bold; }
.count { color: #b99ae8; background: #342b45; border-radius: 10px; padding: 2px 7px; font-size: 10px; margin-left: auto; }
.table-scroll { overflow-x: auto; width: 100%; }
.column-headings,.character-row { display: grid; grid-template-columns: var(--col-one, 220px) var(--col-two, 190px) var(--col-three, 140px) var(--col-four, 110px) var(--col-five, 100px) var(--col-six, 80px) var(--col-seven, 95px); gap: 5px; align-items: center; min-width: 1050px; }
.column-headings { padding: 6px 12px; color: #888; font-size: 10px; text-transform: uppercase; border-top: 1px solid #383842; border-bottom: 1px solid #383842; }
.column-sort { position: relative; min-width: 0; padding: 2px 12px 2px 0; border: 0; background: transparent; color: inherit; text-align: left; text-transform: uppercase; font: inherit; cursor: pointer; }
.column-sort:hover { color: #d8c2f4; }
.sort-indicator { color: #c9a7ff; margin-left: 4px; }
.column-resizer { position: absolute; top: -7px; right: -5px; width: 10px; height: calc(100% + 14px); cursor: col-resize; z-index: 3; }
.column-resizer::after { content: ""; position: absolute; top: 0; bottom: 0; left: 4px; width: 2px; background: transparent; }
.column-resizer:hover::after { background: #a77bea; }
.character-row.selected-character { background: #382e49; box-shadow: inset 3px 0 #b99ae8; }
.character-list { overflow: visible; }
.character-row { position: relative; padding: 8px 12px; min-height: 38px; color: #ddd; border-bottom: 1px solid #30303a; }
.character-name { color: #c9a7ff; font-weight: bold; text-decoration: none; min-width: 0; overflow-wrap: anywhere; }
.character-name:hover { text-decoration: underline; }
.published,.downloads,.likes,.size-mb { color: #aaa; font-size: 11px; font-variant-numeric: tabular-nums; }
.character-row:last-child { border-bottom: none; }
.character-row:hover { background: #302b3b; }
.checkpoint,.artist { color: #aaa; font-size: 11px; }
.hover-preview { display: none; position: fixed; left: 0; top: 0; width: 250px; max-height: 300px; object-fit: contain; background: #17171d; border: 1px solid #a77bea; border-radius: 5px; padding: 3px; z-index: 100; box-shadow: 0 5px 20px #000a; pointer-events: none; }
.character-row:hover .hover-preview { display: block; }
#empty-message { display: none; color: #aaa; padding: 20px 0; }
footer { text-align: center; padding: 18px; color: #666; border-top: 1px solid #30303a; font-size: 10px; }
.modal-backdrop{position:fixed;inset:0;z-index:500;background:rgba(10,10,16,.78);display:none;align-items:center;justify-content:center;padding:16px}
.modal-backdrop.open{display:flex}
.modal-box{width:100%;max-width:440px;background:#22222b;border:1px solid #51465f;border-radius:10px;padding:20px;box-shadow:0 18px 40px #000a}
.modal-box h3{margin:0 0 8px;font-size:16px;color:#eee}
.modal-box p{margin:0 0 16px;color:#bbb;font-size:12px;line-height:1.6}
.modal-actions{display:flex;justify-content:flex-end;gap:8px}
@media (max-width: 650px) { .table-scroll { overflow-x: auto; } .column-resizer { display: block; } }
</style>
</head>
<body>
<header>
  <div class="header-brand">
    <img class="app-logo" src="/app-assets/app_logo.png" alt="Anime LoRA Library">
    <div class="header-copy">
      <h1>My Franchise LoRA Library</h1>
      <p>Personal Offline Collection</p>
    </div>
  </div>
  <nav class="header-actions" aria-label="Main navigation">
    <a class="manage-link" href="/downloads" title="Monitor and control active downloads">
      <span class="trash-icon">&#11015;</span>
      <span>Downloads</span>
    </a>
    <a class="manage-link" href="/bulk-import" title="Import multiple Civitai LoRA bookmarks">
      <span class="trash-icon">&#128218;</span>
      <span>Bulk Import</span>
    </a>
    <a class="manage-link" href="manage.html" title="Manage characters, franchises and archives">
      <span class="trash-icon">&#9638;</span>
      <span>Manage</span>
    </a>
    <a class="manage-link" href="manage.html?view=settings" title="Configure your Civitai API key and download settings">
      <span class="trash-icon">&#9881;</span>
      <span>Settings</span>
    </a>
  </nav>
</header>
<main>
  <section class="add-panel">
    <h2>+ Add a New Character</h2>
    <form class="add-form" id="add-character-form">
      <input type="url" id="civitai-url" placeholder="Paste Civitai model URL..." required>
      <div class="franchise-autocomplete">
        <input type="text" id="franchise-title"
               placeholder="Search or add a franchise / source..."
               autocomplete="off" aria-autocomplete="list"
               aria-controls="franchise-suggestions" required>
        <div id="franchise-suggestions" class="franchise-suggestions" role="listbox" hidden></div>
      </div>
      <div class="franchise-new-type" id="franchise-new-type" hidden>
        <select id="franchise-type" aria-label="New franchise type">
          <option value="">Choose source type...</option>
          ${franchiseTypeOptions}
        </select>
        <small>New entries are saved to your local catalog.</small>
      </div>
      <button type="submit" id="add-button">Add Character &amp; Download</button>
    </form>
    <div id="add-status"></div>
    <progress id="download-progress" max="100" value="0" hidden style="width:100%;margin-top:10px"></progress>
    <div id="download-controls" hidden style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      <button type="button" id="download-pause" class="restore-button">Pause</button>
      <button type="button" id="download-resume" class="move-button" hidden>Resume</button>
      <button type="button" id="download-cancel" class="remove-button">Cancel</button>
    </div>
  </section>
  <section class="online-search-panel">
    <h2>Search Civitai Models</h2>
    <p class="online-search-description">Every search starts with Civitai's relevance-ranked results. You can then reorder that same result set by downloads, likes, Buzz, discussion, collections, image count, rating, or date. Sorting applies to results loaded so far; “Load more” expands the pool. Most Buzz uses Civitai's tipped-amount metric.</p>
    <form class="online-search-controls" id="civitai-search-form">
      <input type="search" id="civitai-search-query" placeholder="Search Civitai models..." required>
      <select id="civitai-model-type" aria-label="Model type">
        <option value="LORA" selected>LoRA</option>
        <option value="All">All model types</option>
        <option value="Checkpoint">Checkpoint</option>
        <option value="TextualInversion">Textual Inversion</option>
        <option value="Controlnet">ControlNet</option>
      </select>
      <button type="submit" id="civitai-search-button">Search Civitai</button>
    </form>
    <div class="online-search-sort-control">
      <label for="civitai-sort-by">Secondary sort (optional)</label>
      <select id="civitai-sort-by" aria-label="Sort loaded results">
        <option value="" selected disabled hidden>Choose a sorting metric</option>
        <option value="downloads">Most Downloaded</option>
        <option value="likes">Most Liked</option>
        <option value="buzz">Most Buzz (tipped amount)</option>
        <option value="comments">Most Discussed</option>
        <option value="favorites">Most Collected</option>
        <option value="imagesCount">Most Images</option>
        <option value="rating">Highest Rated</option>
        <option value="newest">Newest</option>
        <option value="oldest">Oldest</option>
      </select>
      <button type="button" id="civitai-reset-sort">Reset to relevance</button>
    </div>
    <div class="online-search-content-preference">
      <label><input type="checkbox" id="civitai-include-nsfw"> I confirm I am 18 or older and want to view mature content</label>
      <div id="mature-content-status" class="civitai-result-extra">Mature content is off by default. Enabling this setting switches Civitai requests to civitai.red.</div>
    </div>
    <details class="online-search-advanced">
      <summary>Advanced Civitai filters</summary>
      <div class="online-search-advanced-fields">
        <input type="text" id="civitai-base-models" placeholder="Base model(s), comma-separated (e.g. Illustrious, Pony, SDXL 1.0)" aria-label="Base model filter">
        <input type="text" id="civitai-tag-filter" placeholder="Civitai tag (optional)" aria-label="Tag filter">
        <input type="text" id="civitai-creator-filter" placeholder="Creator username (optional)" aria-label="Creator filter">
        <label><input type="checkbox" id="civitai-supports-generation"> Supports Civitai generation</label>
        <label><input type="checkbox" id="civitai-from-platform"> Trained on Civitai</label>
        <label><input type="checkbox" id="civitai-early-access" disabled title="Early-access visibility is controlled by Civitai"> Early-access results follow Civitai's access rules</label>
      </div>
    </details>
    <div id="civitai-search-status"></div>
    <div id="civitai-search-results"></div>
    <button type="button" id="load-more-models">Load more relevant results</button>
  </section>
  <div class="library-stats">${animeSections.length} franchises · ${totalCharacters} characters</div>
  <input class="search-box" id="search" type="search" placeholder="Search franchises, characters, checkpoints or artists..." oninput="filterLibrary()">
  ${animeSections.join("")}
  <div id="empty-message">No matching franchises or characters found.</div>
</main>
<div id="confirm-modal" class="modal-backdrop" role="dialog" aria-modal="true">
  <div class="modal-box">
    <h3 id="confirm-modal-title">Confirm</h3>
    <p id="confirm-modal-body"></p>
    <div class="modal-actions">
      <button type="button" id="confirm-modal-no" style="background:#302a3a;color:#eee;border:0;border-radius:6px;padding:9px 14px;cursor:pointer">Keep Running</button>
      <button type="button" id="confirm-modal-yes" style="background:#843f4b;color:#fff;border:0;border-radius:6px;padding:9px 14px;cursor:pointer">Confirm</button>
    </div>
  </div>
</div>
<footer>Personal Offline LoRA Library</footer>
<script>
const franchiseCatalog = ${franchiseCatalogJson};
const franchiseInput = document.getElementById("franchise-title");
const franchiseSuggestions = document.getElementById("franchise-suggestions");
const franchiseNewType = document.getElementById("franchise-new-type");
function showConfirmModal(title, body, confirmLabel = "Confirm") {
  return new Promise(resolve => {
    document.getElementById("confirm-modal-title").textContent = title;
    document.getElementById("confirm-modal-body").textContent = body;
    const yesBtn = document.getElementById("confirm-modal-yes");
    yesBtn.textContent = confirmLabel;
    const modal = document.getElementById("confirm-modal");
    modal.classList.add("open");
    const done = answer => {
      modal.classList.remove("open");
      yesBtn.removeEventListener("click", onYes);
      document.getElementById("confirm-modal-no").removeEventListener("click", onNo);
      resolve(answer);
    };
    const onYes = () => done(true);
    const onNo = () => done(false);
    yesBtn.addEventListener("click", onYes);
    document.getElementById("confirm-modal-no").addEventListener("click", onNo);
  });
}
function renderFranchiseSuggestions() {
  const query = franchiseInput.value.trim().toLowerCase();
  franchiseSuggestions.innerHTML = "";
  franchiseNewType.hidden = true;
  if (!query) { franchiseSuggestions.hidden = true; return; }
  const matches = franchiseCatalog.filter(item =>
    item.name.toLowerCase().includes(query) ||
    (item.aliases || []).some(alias => alias.toLowerCase().includes(query))
  ).slice(0, 8);
  matches.forEach(item => {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "franchise-suggestion";
    option.setAttribute("role", "option");
    const name = document.createElement("span"); name.textContent = item.name;
    const type = document.createElement("small"); type.textContent = item.type;
    option.append(name, type);
    option.addEventListener("click", () => {
      franchiseInput.value = item.name;
      franchiseInput.dataset.selected = item.name;
      franchiseNewType.hidden = true;
      franchiseSuggestions.hidden = true;
    });
    franchiseSuggestions.appendChild(option);
  });
  const exactMatch = franchiseCatalog.some(item =>
    item.name.toLowerCase() === query ||
    (item.aliases || []).some(alias => alias.toLowerCase() === query)
  );
  if (!exactMatch) {
    const addOption = document.createElement("button");
    addOption.type = "button";
    addOption.className = "franchise-suggestion add-franchise-suggestion";
    addOption.setAttribute("role", "option");
    addOption.textContent = '+ Add "' + franchiseInput.value.trim() + '" as a new franchise';
    addOption.addEventListener("click", () => {
      franchiseInput.dataset.selected = "";
      franchiseNewType.hidden = false;
      franchiseSuggestions.hidden = true;
      document.getElementById("franchise-type").focus();
    });
    franchiseSuggestions.appendChild(addOption);
  }
  franchiseSuggestions.hidden = franchiseSuggestions.children.length === 0;
}
franchiseInput.addEventListener("input", () => { franchiseInput.dataset.selected = ""; renderFranchiseSuggestions(); });
franchiseInput.addEventListener("focus", renderFranchiseSuggestions);
document.addEventListener("click", event => {
  if (!event.target.closest(".franchise-autocomplete")) franchiseSuggestions.hidden = true;
});
let activeDownloadJobId = null;
async function sendDownloadControl(action) {
  if (!activeDownloadJobId) return;
  const response = await fetch("/download-control", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ job_id: activeDownloadJobId, action })
  });
  const payload = await response.json();
  if (!response.ok || !payload.success) throw new Error(payload.error || "Could not update the download.");
}
document.getElementById("download-pause").addEventListener("click", async () => {
  try { await sendDownloadControl("pause"); }
  catch (error) { document.getElementById("add-status").textContent = error.message; }
});
document.getElementById("download-resume").addEventListener("click", async () => {
  try { await sendDownloadControl("resume"); }
  catch (error) { document.getElementById("add-status").textContent = error.message; }
});
document.getElementById("download-cancel").addEventListener("click", async () => {
  const ok = await showConfirmModal(
    "Cancel Download",
    "Cancel this download? Any safely saved partial file will be kept for a later retry.",
    "Cancel Download"
  );
  if (!ok) return;
  try { await sendDownloadControl("cancel"); }
  catch (error) { document.getElementById("add-status").textContent = error.message; }
});
async function waitForDownload(jobId, status) {
  while (true) {
    await new Promise(resolve => setTimeout(resolve, 800));
    const response = await fetch("/download-status?job_id=" + encodeURIComponent(jobId));
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || "Could not retrieve download progress.");
    const job = payload.job || {};
    const controls = document.getElementById("download-controls");
    const terminal = ["completed", "completed_with_errors", "failed", "cancelled"].includes(job.status);
    controls.hidden = terminal;
    document.getElementById("download-pause").hidden = !["queued", "running"].includes(job.status);
    document.getElementById("download-resume").hidden = job.status !== "paused";
    document.getElementById("download-cancel").hidden = !job.can_cancel || job.status === "cancelling";
    const lines = [job.message || "Working..."];
    if (job.model_name) lines.push("Model: " + job.model_name);
    if (job.version_total) lines.push("Version: " + (job.version_index || 1) + " / " + job.version_total);
    if (job.asset_name) lines.push("Current file: " + job.asset_name);
    if (job.asset_progress_percent !== null && job.asset_progress_percent !== undefined) {
      lines.push("Current file: " + job.asset_progress_percent + "%");
      const progress = document.getElementById("download-progress");
      progress.hidden = false;
      progress.value = job.asset_progress_percent;
    } else if (job.status === "running") {
      document.getElementById("download-progress").hidden = true;
    }
    if (job.speed_bytes_per_second > 0) {
      lines.push("Speed: " + (job.speed_bytes_per_second / 1024 / 1024).toFixed(2) + " MB/s");
    }
    if (job.eta_seconds !== null && job.eta_seconds !== undefined && job.eta_seconds > 0) {
      const minutes = Math.floor(job.eta_seconds / 60);
      const seconds = job.eta_seconds % 60;
      lines.push("Estimated time for current file: " + minutes + "m " + seconds + "s");
    }
    status.textContent = lines.join("\\n");
    if (job.status === "completed" || job.status === "completed_with_errors") return job.result;
    if (job.status === "cancelled") throw new Error("Download cancelled. Partial files were kept when safe.");
    if (job.status === "failed") throw new Error(job.error || "The download failed.");
  }
}
document.getElementById("add-character-form").addEventListener("submit", async function(event) {
  event.preventDefault();
  const url = document.getElementById("civitai-url").value.trim();
  const franchise = document.getElementById("franchise-title").value.trim();
  const franchiseType = document.getElementById("franchise-type").value;
  const button = document.getElementById("add-button");
  const status = document.getElementById("add-status");
  const progress = document.getElementById("download-progress");
  const knownFranchise = franchiseCatalog.find(item =>
    item.name.toLowerCase() === franchise.toLowerCase() ||
    (item.aliases || []).some(alias => alias.toLowerCase() === franchise.toLowerCase())
  );
  const isNewFranchise = document.getElementById("franchise-new-type").hidden === false;
  if (!knownFranchise && (!isNewFranchise || !franchiseType)) {
    status.textContent = 'Choose a suggestion, or select "Add as new" and choose its type.';
    document.getElementById("franchise-title").focus();
    return;
  }
  button.disabled = true;
  button.textContent = "Starting...";
  progress.hidden = true;
  progress.value = 0;
  status.textContent = "Starting a background download job...";
  try {
    const response = await fetch("/start-download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url,
        anime: knownFranchise ? knownFranchise.name : franchise,
        franchise_type: knownFranchise ? knownFranchise.type : franchiseType
      })
    });
    const started = await response.json();
    if (!response.ok || !started.success || !started.job_id) throw new Error(started.error || "Could not start the download.");
    activeDownloadJobId = started.job_id;
    button.textContent = "Downloading...";
    status.textContent = "Download job started. You can monitor its progress here.";
    const result = await waitForDownload(started.job_id, status);
    progress.hidden = true;
    document.getElementById("download-controls").hidden = true;
    activeDownloadJobId = null;
    status.textContent =
      (result.errors ? "COMPLETED WITH ERRORS: " : "SUCCESS! ") + result.model + "\\n" +
      "Franchise: " + (result.franchise || result.anime) + "\\n" +
      "Type: " + (result.franchise_type || "Other") + "\\n" +
      "Versions: " + result.versions +
      " | Files: " + result.files +
      " | Images: " + result.images +
      " | Errors: " + result.errors +
      "\\nRefreshing the library...";
    setTimeout(() => window.location.reload(), 1800);
  } catch (error) {
    status.textContent = "ERROR: " + error.message;
    document.getElementById("download-controls").hidden = true;
    activeDownloadJobId = null;
    button.disabled = false;
    button.textContent = "Add Character & Download";
    progress.hidden = true;
  }
});
const civitaiSearchForm = document.getElementById("civitai-search-form");
const civitaiSearchButton = document.getElementById("civitai-search-button");
const civitaiSearchStatus = document.getElementById("civitai-search-status");
const civitaiResultsElement = document.getElementById("civitai-search-results");
const loadMoreModelsButton = document.getElementById("load-more-models");
const civitaiSortSelect = document.getElementById("civitai-sort-by");
const civitaiResetSortButton = document.getElementById("civitai-reset-sort");
let civitaiSearchItems = [], civitaiNextCursor = null, civitaiCurrentQuery = "", civitaiCurrentType = "LORA", civitaiCurrentFilters = {};
const matureContentToggle = document.getElementById("civitai-include-nsfw");
const matureContentStatus = document.getElementById("mature-content-status");
async function loadContentPreference() {
  try {
    const response = await fetch("/app-settings");
    const settings = await response.json();
    if (!response.ok || !settings.success) throw new Error("Could not load content preferences.");
    matureContentToggle.checked = settings.mature_content_enabled === true;
    matureContentStatus.textContent = matureContentToggle.checked
      ? "Mature content enabled. Civitai requests use civitai.red."
      : "Mature content is off. Civitai requests use civitai.com.";
  } catch (error) { matureContentStatus.textContent = "Could not load mature-content preference: " + error.message; }
}
matureContentToggle.addEventListener("change", async () => {
  const enabled = matureContentToggle.checked;
  matureContentToggle.disabled = true;
  matureContentStatus.textContent = enabled ? "Saving 18+ confirmation and enabling mature content..." : "Disabling mature content...";
  try {
    const response = await fetch("/content-preference", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled, age_confirmed: enabled }) });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Could not save content preference.");
    matureContentStatus.textContent = enabled ? "Mature content enabled. New searches use civitai.red." : "Mature content disabled. New searches use civitai.com.";
    civitaiSearchItems = []; civitaiNextCursor = null; civitaiResultsElement.replaceChildren(); loadMoreModelsButton.style.display = "none";
    civitaiSearchStatus.textContent = "Content preference changed. Search again to refresh results.";
  } catch (error) {
    matureContentToggle.checked = !enabled;
    matureContentStatus.textContent = "ERROR: " + error.message;
  } finally { matureContentToggle.disabled = false; }
});
loadContentPreference();
const metricLabels = {
  downloads: "downloads", likes: "likes", buzz: "Buzz tipped", comments: "comments",
  favorites: "collections", imagesCount: "images", rating: "average rating"
};
function renderCivitaiResults() {
  const sortBy = civitaiSortSelect.value;
  const sorted = [...civitaiSearchItems];
  if (sortBy === "newest" || sortBy === "oldest") {
    const dateDirection = sortBy === "newest" ? -1 : 1;
    sorted.sort((a, b) => (((Date.parse(a.createdAt || "") || 0) - (Date.parse(b.createdAt || "") || 0)) * dateDirection) || ((a._civitaiRank ?? 0) - (b._civitaiRank ?? 0)));
  } else if (sortBy) {
    sorted.sort((a, b) => (Number(b[sortBy] ?? 0) - Number(a[sortBy] ?? 0)) || ((a._civitaiRank ?? 0) - (b._civitaiRank ?? 0)));
  }
  civitaiResultsElement.replaceChildren();
  sorted.forEach(async model => {
    const row = document.createElement("div"); row.className = "civitai-result";
    civitaiResultsElement.appendChild(row);
    const previewStrip = document.createElement("div"); previewStrip.className = "civitai-result-previews";
    const previewCandidates = Array.isArray(model.previews) ? model.previews.filter(url => typeof url === "string" && url) : [];
    if (!previewCandidates.length && model.preview) previewCandidates.push(model.preview);
    let canonicalPreviewsRequested = false;
    const loadCanonicalPreviews = async () => {
      if (canonicalPreviewsRequested || !model.id) return;
      canonicalPreviewsRequested = true;
      try {
        const response = await fetch("/model-previews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model_id: model.id }) });
        const payload = await response.json();
        if (response.ok && Array.isArray(payload.previews)) {
          payload.previews.forEach(url => {
            if (typeof url === "string" && url && !previewCandidates.includes(url)) previewCandidates.push(url);
          });
        }
      } catch (error) {
        console.warn("Could not retrieve canonical Civitai previews for model", model.id, error);
      }
    };
    if (previewCandidates.length < 3) await loadCanonicalPreviews();
    for (let slot = 0; slot < 3; slot++) {
      const preview = document.createElement("img"); preview.alt = ""; preview.loading = "lazy";
      let candidateIndex = slot;
      const tryNextPreview = () => {
        if (candidateIndex < previewCandidates.length) {
          const candidate = previewCandidates[candidateIndex];
          candidateIndex += 3;
          preview.hidden = false;
          preview.src = candidate;
        } else {
          preview.hidden = true;
        }
      };
      preview.onerror = tryNextPreview;
      if (slot < previewCandidates.length) tryNextPreview();
      else preview.hidden = true;
      previewStrip.appendChild(preview);
    }
    const details = document.createElement("div"), link = document.createElement("a");
    link.className = "civitai-result-name"; link.href = model.url; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = model.name;
    details.appendChild(link);
    const meta = document.createElement("div"); meta.className = "civitai-result-meta";
    if (model.creatorUrl) {
      const creatorLink = document.createElement("a"); creatorLink.href = model.creatorUrl; creatorLink.target = "_blank"; creatorLink.rel = "noopener noreferrer"; creatorLink.textContent = model.creator; creatorLink.style.color = "inherit"; creatorLink.style.textDecoration = "none";
      meta.append(document.createTextNode(model.type + " · by "), creatorLink);
    } else {
      meta.textContent = model.type + " · by " + model.creator;
    }
    details.appendChild(meta);
    const baseModel = document.createElement("div"); baseModel.className = "civitai-result-extra"; baseModel.textContent = "Base model: " + (model.baseModel || "Unknown"); details.appendChild(baseModel);
    const tags = Array.isArray(model.tags) ? model.tags.filter(tag => typeof tag === "string" && tag.trim()).slice(0, 5) : [];
    if (tags.length) {
      const tagRow = document.createElement("div"); tagRow.className = "civitai-result-tags";
      tags.forEach(tag => { const chip = document.createElement("span"); chip.className = "civitai-result-tag"; chip.textContent = tag; tagRow.appendChild(chip); });
      details.appendChild(tagRow);
    }
    const metric = document.createElement("div"); metric.className = "civitai-result-downloads";
    if (sortBy === "newest" || sortBy === "oldest") {
      metric.textContent = model.createdAt ? new Date(model.createdAt).toLocaleDateString() : "Date unavailable";
    } else if (sortBy === "rating" && model.rating == null) {
      metric.textContent = "No rating data";
    } else {
      const value = Number(model[sortBy] ?? 0);
      metric.textContent = (sortBy === "rating" ? value.toFixed(2) : value.toLocaleString()) + " " + metricLabels[sortBy];
    }
    const actions = document.createElement("div"); actions.className = "civitai-result-actions";
    actions.appendChild(metric);
    const copyButton = document.createElement("button"); copyButton.type = "button"; copyButton.className = "civitai-result-action"; copyButton.textContent = "Copy URL";
    copyButton.addEventListener("click", async () => {
      try {
        let copied = false;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          try { await navigator.clipboard.writeText(model.url); copied = true; } catch {}
        }
        if (!copied) {
          const temp = document.createElement("textarea"); temp.value = model.url; temp.style.position = "fixed"; temp.style.opacity = "0"; document.body.appendChild(temp); temp.select();
          copied = document.execCommand("copy"); temp.remove();
        }
        if (!copied) throw new Error("Clipboard access is unavailable.");
        copyButton.textContent = "Copied!";
        document.getElementById("civitai-url").value = model.url;
      } catch {
        copyButton.textContent = "Copy failed";
        civitaiSearchStatus.textContent = "Could not copy automatically. URL: " + model.url;
      }
    });
    const moreLink = document.createElement("a"); moreLink.className = "civitai-result-action primary"; moreLink.href = model.url; moreLink.target = "_blank"; moreLink.rel = "noopener noreferrer"; moreLink.textContent = "More info on Civitai";
    actions.append(copyButton, moreLink);
    row.append(previewStrip, details, actions);
  });
  loadMoreModelsButton.style.display = civitaiNextCursor ? "inline-block" : "none";
  const labels = { downloads: "downloads", likes: "likes", buzz: "Buzz tipped", comments: "discussion", favorites: "collections", imagesCount: "image count", rating: "average rating", newest: "newest first", oldest: "oldest first" };
  civitaiSearchStatus.textContent = "Collected " + civitaiSearchItems.length + " relevance-ranked results · " + (sortBy ? ("sorted by " + labels[sortBy]) : "showing original Civitai relevance order") + ".";
}
async function requestCivitaiModels(cursor = null) {
  const response = await fetch("/search-models", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: civitaiCurrentQuery, cursor, model_type: civitaiCurrentType, filters: civitaiCurrentFilters })
  });
  const result = await response.json();
  if (!response.ok || !result.success) throw new Error(result.error || "Civitai search failed.");
  return result;
}
civitaiSearchForm.addEventListener("submit", async event => {
  event.preventDefault();
  const query = document.getElementById("civitai-search-query").value.trim(); if (!query) return;
  civitaiCurrentQuery = query; civitaiCurrentType = document.getElementById("civitai-model-type").value;
  const baseModelText = document.getElementById("civitai-base-models").value.trim();
  civitaiCurrentFilters = {
    base_models: baseModelText,
    tag: document.getElementById("civitai-tag-filter").value.trim(),
    username: document.getElementById("civitai-creator-filter").value.trim(),
    supports_generation: document.getElementById("civitai-supports-generation").checked,
    from_platform: document.getElementById("civitai-from-platform").checked,
    early_access: document.getElementById("civitai-early-access").checked
  };
  civitaiSearchItems = []; civitaiNextCursor = null; civitaiSortSelect.value = ""; civitaiResultsElement.replaceChildren(); loadMoreModelsButton.style.display = "none";
  civitaiSearchButton.disabled = true; loadMoreModelsButton.disabled = true; civitaiSearchStatus.textContent = "Searching Civitai by relevance...";
  try {
    const result = await requestCivitaiModels();
    civitaiSearchItems = (result.items || []).map((item, index) => ({ ...item, _civitaiRank: index }));
    civitaiNextCursor = result.nextCursor || null;
    if (civitaiSearchItems.length) renderCivitaiResults();
    else civitaiSearchStatus.textContent = "No matching models were found.";
  } catch (error) { civitaiSearchStatus.textContent = "ERROR: " + error.message; }
  finally { civitaiSearchButton.disabled = false; loadMoreModelsButton.disabled = false; }
});
loadMoreModelsButton.addEventListener("click", async () => {
  if (!civitaiNextCursor) return;
  loadMoreModelsButton.disabled = true; civitaiSearchStatus.textContent = "Loading the next page of relevance-ranked results...";
  try {
    const result = await requestCivitaiModels(civitaiNextCursor);
    const rankOffset = civitaiSearchItems.length;
    civitaiSearchItems.push(...(result.items || []).map((item, index) => ({ ...item, _civitaiRank: rankOffset + index })));
    civitaiNextCursor = result.nextCursor || null;
    renderCivitaiResults();
  } catch (error) { civitaiSearchStatus.textContent = "ERROR: " + error.message; }
  finally { loadMoreModelsButton.disabled = false; }
});
civitaiSortSelect.addEventListener("change", () => { if (civitaiSearchItems.length) renderCivitaiResults(); });
civitaiResetSortButton.addEventListener("click", () => { civitaiSortSelect.value = ""; if (civitaiSearchItems.length) renderCivitaiResults(); });
function filterLibrary() {
  const query = document.getElementById("search").value.toLowerCase().trim();
  let visibleSections = 0;
  document.querySelectorAll(".anime-section").forEach(section => {
    let visibleRows = 0;
    section.querySelectorAll(".character-row").forEach(row => {
      const matches = row.dataset.search.includes(query);
      row.style.display = matches ? "grid" : "none";
      if (matches) visibleRows++;
    });
    section.style.display = visibleRows ? "" : "none";
    if (query.length > 0) section.open = visibleRows > 0;
    if (visibleRows) visibleSections++;
  });
  document.getElementById("empty-message").style.display = visibleSections === 0 ? "block" : "none";
}
async function runMaintenance(action, entryId, button, statusElement, entryIds) {
  const label = action === "check" ? "Checking" : "Updating";
  const oldText = button ? button.textContent : "";
  const selectedIds = Array.isArray(entryIds) ? entryIds : null;
  if (action === "update") {
    const promptText = entryId
      ? "Repair/update this LoRA from its Civitai source? Existing archived versions are preserved."
      : selectedIds
        ? "Repair/update " + selectedIds.length + " selected LoRA(s)? Existing archived versions are preserved."
        : "Repair/update all registered LoRAs that have a Civitai source? Existing archived versions are preserved; invalid files are replaced only after a successful download.";
    const ok = await showConfirmModal("Repair / Update", promptText, "Repair / Update");
    if (!ok) return;
  }
  if (button) { button.disabled = true; button.textContent = label + "..."; }
  if (statusElement) statusElement.textContent = "Starting " + label.toLowerCase() + " job...";
  try {
    const response = await fetch("/library-maintenance", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, entry_id: entryId || null, entry_ids: selectedIds })
    });
    const started = await response.json();
    if (!response.ok || !started.success || !started.job_id) throw new Error(started.error || "Could not start maintenance.");
    let job = null;
    for (let attempt = 0; attempt < 1800; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      const poll = await fetch("/download-status?job_id=" + encodeURIComponent(started.job_id));
      const payload = await poll.json();
      if (!poll.ok || !payload.success || !payload.job) throw new Error(payload.error || "Could not check maintenance progress.");
      job = payload.job;
      if (statusElement) statusElement.textContent = job.message || (label + "...");
      if (["completed", "completed_with_errors", "failed", "cancelled"].includes(job.status)) break;
    }
    if (!job) throw new Error("Timed out waiting for maintenance job.");
    if (job.status === "failed") throw new Error(job.error || "Maintenance job failed.");
    if (job.status === "cancelled") { if (statusElement) statusElement.textContent = "Maintenance job cancelled."; return; }
    const result = job.result || {};
    if (action === "check") {
      const checked = result.checked_entries ?? 0;
      const issueCount = result.issue_count ?? 0;
      if (statusElement) {
        if (issueCount === 0) statusElement.textContent = "All " + checked + " LoRA(s) healthy.";
        else {
          const preview = (result.issues || []).slice(0, 6).map(i => (i.name || "LoRA") + ": " + i.issue + (i.details ? " (" + i.details + ")" : ""));
          statusElement.textContent = issueCount + " issue(s) across " + checked + " LoRA(s):\\n" + preview.join("\\n");
        }
      }
    } else {
      const updated = result.updated_entries ?? 0;
      const skipped = result.skipped_entries ?? 0;
      const failed = (result.results || []).filter(r => !r.success);
      const summary = "Updated " + updated + " · Skipped " + skipped + " · Failed " + failed.length;
      const details = failed.slice(0, 8).map(item => (item.name || item.entry_id || "LoRA") + ": " + (item.error || (item.errors || []).join("; ")));
      if (statusElement) statusElement.textContent = summary + (details.length ? "\\n" + details.join("\\n") : "");
      if (updated) setTimeout(() => window.location.reload(), 1800);
    }
  } catch (error) {
    if (statusElement) statusElement.textContent = "ERROR: " + error.message;
  } finally {
    if (button) { button.disabled = false; button.textContent = oldText; }
  }
}
document.querySelectorAll(".anime-section").forEach(section => {
  const toolbar = section.querySelector(".category-maintenance-toolbar");
  if (!toolbar) return;
  toolbar.addEventListener("click", event => {
    const button = event.target.closest("[data-category-maintenance]");
    if (!button) return;
    event.preventDefault(); event.stopPropagation();
    const entryIds = Array.from(section.querySelectorAll(".character-row")).map(row => row.dataset.character).filter(Boolean);
    const status = toolbar.querySelector(".category-maintenance-status");
    if (!entryIds.length) { status.textContent = "No LoRAs are available in this category."; return; }
    runMaintenance(button.dataset.categoryMaintenance, null, button, status, entryIds);
  });
});
const libraryStateKey = "anime-lora-library-return-state";
const columnWidthKey = "anime-lora-library-column-widths";
let activeLibrarySort = { column: "", direction: "asc" };
function sortLibrary(column) {
  if (activeLibrarySort.column === column) activeLibrarySort.direction = activeLibrarySort.direction === "asc" ? "desc" : "asc";
  else activeLibrarySort = { column, direction: "asc" };
  const field = column === "name" ? "name" : column;
  document.querySelectorAll(".anime-section").forEach(section => {
    const list = section.querySelector(".character-list"); if (!list) return;
    const rows = Array.from(list.querySelectorAll(".character-row"));
    rows.sort((a, b) => {
      const left = (a.dataset[field] || "").trim();
      const right = (b.dataset[field] || "").trim();
      const res = left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
      return activeLibrarySort.direction === "asc" ? res : -res;
    });
    rows.forEach(row => list.appendChild(row));
  });
  document.querySelectorAll(".column-sort").forEach(button => {
    const indicator = button.querySelector(".sort-indicator");
    if (indicator) indicator.textContent = button.dataset.sort === column ? (activeLibrarySort.direction === "asc" ? "▲" : "▼") : "";
    button.setAttribute("aria-sort", button.dataset.sort === column ? (activeLibrarySort.direction === "asc" ? "ascending" : "descending") : "none");
  });
}
document.querySelectorAll(".column-sort").forEach(button => {
  button.addEventListener("click", event => {
    if (event.target.closest(".column-resizer")) return;
    sortLibrary(button.dataset.sort);
  });
});
function applyColumnWidths(widths) {
  if (!Array.isArray(widths) || widths.length !== 7) return;
  const minimums = [140, 120, 90, 85, 75, 65, 75];
  const names = ["one", "two", "three", "four", "five", "six", "seven"];
  widths.forEach((value, index) => {
    const width = Math.max(minimums[index], Math.min(700, Number(value) || [220, 190, 140, 110, 100, 80, 95][index]));
    document.documentElement.style.setProperty("--col-" + names[index], width + "px");
  });
}
let activeColumnWidths = [220, 190, 140, 110, 100, 80, 95];
try {
  const savedWidths = JSON.parse(localStorage.getItem(columnWidthKey) || "null");
  if (Array.isArray(savedWidths) && savedWidths.length === 2) activeColumnWidths = [savedWidths[0], savedWidths[1], 140, 110, 100, 80, 95];
  else if (Array.isArray(savedWidths) && savedWidths.length === 8) activeColumnWidths = savedWidths.slice(0, 7);
  else if (Array.isArray(savedWidths) && savedWidths.length === 7) activeColumnWidths = savedWidths;
  applyColumnWidths(activeColumnWidths);
} catch {}
document.querySelectorAll(".column-resizer").forEach(handle => {
  handle.addEventListener("pointerdown", event => {
    event.preventDefault(); event.stopPropagation();
    const index = Number(handle.dataset.resize) - 1;
    if (index < 0 || index > 6) return;
    const startX = event.clientX, startWidth = activeColumnWidths[index];
    const minimums = [140, 120, 90, 85, 75, 65, 75];
    const move = moveEvent => {
      activeColumnWidths[index] = Math.max(minimums[index], Math.min(700, startWidth + moveEvent.clientX - startX));
      applyColumnWidths(activeColumnWidths);
    };
    const up = () => {
      document.removeEventListener("pointermove", move);
      try { localStorage.setItem(columnWidthKey, JSON.stringify(activeColumnWidths)); } catch {}
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up, { once: true });
  });
});
document.querySelectorAll(".character-row").forEach(row => {
  row.addEventListener("click", () => {
    const section = row.closest(".anime-section");
    const state = {
      franchise: section ? section.dataset.franchise : "",
      character: row.dataset.character || "",
      search: document.getElementById("search").value,
      scrollY: window.scrollY
    };
    try { sessionStorage.setItem(libraryStateKey, JSON.stringify(state)); } catch {}
  });
  const preview = row.querySelector(".hover-preview");
  if (!preview) return;
  row.addEventListener("pointerenter", () => { preview.style.display = "block"; });
  row.addEventListener("pointermove", event => {
    const margin = 14, width = preview.offsetWidth || 250, height = preview.offsetHeight || 220;
    const left = Math.min(event.clientX + margin, window.innerWidth - width - 8);
    const top = Math.min(event.clientY + margin, window.innerHeight - height - 8);
    preview.style.left = Math.max(8, left) + "px";
    preview.style.top = Math.max(8, top) + "px";
  });
  row.addEventListener("pointerleave", () => { preview.style.display = "none"; });
});
try {
  const savedState = JSON.parse(sessionStorage.getItem(libraryStateKey) || "null");
  if (savedState) {
    const search = document.getElementById("search");
    search.value = savedState.search || "";
    if (search.value) filterLibrary();
    const section = Array.from(document.querySelectorAll(".anime-section")).find(item => item.dataset.franchise === savedState.franchise);
    if (section) section.open = true;
    const selected = Array.from(document.querySelectorAll(".character-row")).find(row => row.dataset.character === savedState.character);
    if (selected) {
      selected.classList.add("selected-character");
      requestAnimationFrame(() => {
        selected.scrollIntoView({ block: "center", behavior: "auto" });
        window.scrollTo({ top: Math.max(0, Number(savedState.scrollY) || 0), behavior: "auto" });
      });
    }
    sessionStorage.removeItem(libraryStateKey);
  }
} catch {}
</script>
</body>
</html>`;

  page = injectEditContextMenu(page);
  managePage = injectEditContextMenu(managePage);

  fs.mkdirSync(ROOT, { recursive: true });
  const output = path.join(ROOT, "index.html");
  fs.writeFileSync(output, page, "utf-8");
  const manageOutput = path.join(ROOT, "manage.html");
  fs.writeFileSync(manageOutput, managePage, "utf-8");

  return {
    franchises: animeSections.length,
    characters: totalCharacters,
    output: path.resolve(output),
  };
}
