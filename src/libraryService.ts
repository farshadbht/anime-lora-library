import fs from "node:fs";
import path from "node:path";
import { CivitaiAPI } from "./civitaiApi.js";
import { downloadVersionAssets } from "./downloader.js";
import { addFranchise, findFranchise, loadCatalog } from "./franchiseCatalog.js";
import { generateLibrary, getProjectRoot } from "./generateLibrary.js";
import { generateOfflineSite } from "./offlineSite.js";
import { createModelArchive, safeName, saveDownloadReport } from "./organizer.js";
import { extractModelPage } from "./pageExtractor.js";

function paths() {
  const projectRoot = getProjectRoot();
  const downloads = path.join(projectRoot, "downloads");
  return {
    projectRoot,
    downloads,
    settingsPath: path.join(projectRoot, "config", "settings.json"),
    libraryPath: path.join(downloads, "library.json"),
    catalogPath: path.join(projectRoot, "config", "franchise_catalog.json"),
    catalogSeedPath: path.join(projectRoot, "data", "franchise_catalog_seed.json"),
  };
}

function readSettings(): Record<string, any> {
  const { settingsPath } = paths();
  const settings = JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
  if (!settings.api_key && process.env.CIVITAI_API_KEY) {
    settings.api_key = process.env.CIVITAI_API_KEY;
  }
  return settings;
}

export function matureContentEnabled(settings: Record<string, any>): boolean {
  const preferences = settings?.content_preferences || {};
  return preferences.mature_content_enabled === true;
}

export function refreshOfflinePages(): number {
  const { downloads } = paths();
  if (!fs.existsSync(downloads)) return 0;

  let refreshed = 0;
  for (const entry of fs.readdirSync(downloads, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folder = path.join(downloads, entry.name);
    if (
      !fs.existsSync(path.join(folder, "Metadata.json")) ||
      !fs.existsSync(path.join(folder, "ArchiveIndex.json"))
    ) {
      continue;
    }

    const pagePath = path.join(folder, "index.html");
    let pageHtml = "";
    if (fs.existsSync(pagePath)) {
      try {
        pageHtml = fs.readFileSync(pagePath, "utf-8");
      } catch {
        pageHtml = "";
      }
    }

    if (pageHtml.includes('class="open-folder-button"')) {
      continue;
    }

    try {
      generateOfflineSite(folder);
      refreshed++;
    } catch (err) {
      console.warn(`Could not refresh model page for ${entry.name}:`, err);
    }
  }
  return refreshed;
}

export function initializeData(): void {
  const { projectRoot, downloads, settingsPath, libraryPath, catalogPath, catalogSeedPath } =
    paths();

  fs.mkdirSync(path.join(projectRoot, "config"), { recursive: true });
  fs.mkdirSync(downloads, { recursive: true });
  fs.mkdirSync(path.join(projectRoot, "logs"), { recursive: true });

  if (!fs.existsSync(libraryPath)) {
    fs.writeFileSync(libraryPath, JSON.stringify({ anime: [] }, null, 2), "utf-8");
  }

  if (!fs.existsSync(settingsPath)) {
    const defaultSettings = {
      api_key: "",
      download_directory: "downloads",
      browser: { headless: false },
      download: {
        images: true,
        model_files: true,
        descriptions: true,
      },
      content_preferences: { mature_content_enabled: false },
    };
    fs.writeFileSync(settingsPath, JSON.stringify(defaultSettings, null, 2), "utf-8");
  } else {
    const currentSettings = JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
    currentSettings.content_preferences ??= {};
    currentSettings.content_preferences.mature_content_enabled ??= false;
    fs.writeFileSync(settingsPath, JSON.stringify(currentSettings, null, 2), "utf-8");
  }

  const currentLibrary = JSON.parse(fs.readFileSync(libraryPath, "utf-8"));
  const legacyNames = (currentLibrary.anime || [])
    .filter((item: any) => item && typeof item.name === "string")
    .map((item: any) => item.name as string);
  loadCatalog(catalogPath, catalogSeedPath, legacyNames);
  refreshOfflinePages();
}

export function getAppSettings(): { success: boolean; mature_content_enabled: boolean } {
  const settings = readSettings();
  return {
    success: true,
    mature_content_enabled: matureContentEnabled(settings),
  };
}

export function updateContentPreference(
  enabled: boolean,
  ageConfirmed = false
): { success: boolean; mature_content_enabled: boolean } {
  if (enabled === true && ageConfirmed !== true) {
    throw new Error("You must confirm that you are 18 or older before enabling mature content.");
  }
  const { settingsPath } = paths();
  const settings = JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
  settings.content_preferences ??= {};
  settings.content_preferences.mature_content_enabled = enabled === true;
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), "utf-8");
  return {
    success: true,
    mature_content_enabled: settings.content_preferences.mature_content_enabled,
  };
}

export function extractCharacterName(modelName: unknown): string {
  let name = String(modelName || "Unknown Character").trim().replace(/^#+/, "").trim();
  const separators = [" (", " - ", " | "];
  const positions = separators
    .map((sep) => name.indexOf(sep))
    .filter((pos) => pos > 0);
  if (positions.length > 0) {
    name = name.slice(0, Math.min(...positions));
  }
  return name.replace(/^[\s#-]+|[\s#-]+$/g, "") || "Unknown Character";
}

function civitaiPreviewUrl(image: any): string | null {
  if (!image || typeof image !== "object") return null;
  const value = String(image.url || "").trim();
  if (!value) return null;
  if (value.startsWith("https://") || value.startsWith("http://")) {
    return value;
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    return `https://imagecache.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/${value}/width=450`;
  }
  return null;
}

function civitaiPreviewUrls(images: any[]): string[] {
  if (!Array.isArray(images)) return [];
  const urls: string[] = [];
  for (const image of images) {
    const url = civitaiPreviewUrl(image);
    if (url && !urls.includes(url)) {
      urls.push(url);
    }
  }
  return urls;
}

export async function getCivitaiModelPreviews(
  rawModelId: unknown
): Promise<{ success: boolean; previews: string[] }> {
  const modelId = Number.parseInt(String(rawModelId), 10);
  if (!Number.isFinite(modelId) || modelId <= 0) {
    throw new Error("The Civitai model ID is invalid.");
  }

  const settings = readSettings();
  const api = new CivitaiAPI(settings.api_key, matureContentEnabled(settings));
  const model = await api.getModel(modelId);
  if (!model || typeof model !== "object" || model.id !== modelId) {
    throw new Error("Civitai returned an unexpected model for this preview request.");
  }

  const candidates = new Set<string>();
  for (const version of model.modelVersions || []) {
    if (version && typeof version === "object") {
      for (const url of civitaiPreviewUrls(version.images || [])) {
        candidates.add(url);
      }
    }
  }
  return { success: true, previews: Array.from(candidates).slice(0, 30) };
}

export async function searchCivitaiModels(
  query: string,
  cursor?: string | null,
  modelType = "LORA",
  filters?: Record<string, any> | null
): Promise<Record<string, any>> {
  const f = filters && typeof filters === "object" ? filters : {};
  const settings = readSettings();
  const matureEnabled = matureContentEnabled(settings);
  const api = new CivitaiAPI(settings.api_key, matureEnabled);

  let baseModels = f.base_models;
  if (typeof baseModels === "string") {
    baseModels = baseModels
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
  }

  const payload = await api.searchModels({
    query,
    cursor: cursor ?? null,
    limit: 20,
    modelType,
    baseModels,
    includeNsfw: matureEnabled,
    supportsGeneration: f.supports_generation === true,
    tag: f.tag,
    username: f.username,
    fromPlatform: f.from_platform === true,
    earlyAccess: f.early_access === true,
  });

  const siteRoot = matureEnabled ? "https://civitai.red" : "https://civitai.com";
  const items = (payload.items || [])
    .filter((model: any) => model && typeof model === "object")
    .map((model: any) => {
      const stats = model.stats || {};
      const creator = model.creator || {};
      const versions: any[] = model.modelVersions || [];
      const latest = versions[0] && typeof versions[0] === "object" ? versions[0] : {};
      const allImages = versions
        .filter((v) => v && typeof v === "object")
        .flatMap((v) => (Array.isArray(v.images) ? v.images : []))
        .filter((img) => img && typeof img === "object");
      const previewCandidates = civitaiPreviewUrls(allImages);
      const modelId = model.id;
      const username = creator.username || "Unknown";
      const tags: any[] = model.tags || [];
      const imageCount = stats.imageCount ?? stats.imagesCount ?? allImages.length;

      return {
        id: modelId,
        name: model.name || "Unknown model",
        type: model.type || "Unknown",
        creator: username,
        creatorUrl: creator.username ? `${siteRoot}/user/${creator.username}` : null,
        baseModel: latest.baseModel || "Base model unavailable",
        downloads: stats.downloadCount || 0,
        likes: stats.thumbsUpCount || 0,
        buzz: stats.tippedAmountCount || 0,
        comments: stats.commentCount || 0,
        favorites: stats.collectedCount ?? stats.favoriteCount ?? 0,
        imagesCount: imageCount || 0,
        rating: stats.rating ?? null,
        ratingCount: stats.ratingCount || 0,
        createdAt:
          latest.publishedAt || model.publishedAt || model.createdAt || model.lastVersionAt || null,
        url: `${siteRoot}/models/${modelId}`,
        preview: previewCandidates[0] || null,
        previews: previewCandidates,
        tags: tags.filter((t) => typeof t === "string" && t),
        updatedAt: model.lastVersionAt ?? null,
      };
    });

  return {
    success: true,
    items,
    nextCursor: payload?.metadata?.nextCursor ?? null,
    totalItems: payload.totalItems ?? null,
    matureContentEnabled: matureEnabled,
    searchSource: "civitai_api_v1_models_query",
  };
}

export async function addCharacter(
  url: string,
  animeNameInput: string,
  franchiseType?: string | null
): Promise<Record<string, any>> {
  if (!url || !animeNameInput) {
    throw new Error("Both the Civitai URL and franchise/source are required.");
  }

  const { downloads, libraryPath, catalogPath, catalogSeedPath } = paths();
  const existingLibrary = JSON.parse(fs.readFileSync(libraryPath, "utf-8"));
  const catalogEntries = loadCatalog(
    catalogPath,
    catalogSeedPath,
    (existingLibrary.anime || []).map((item: any) => item?.name)
  );

  let franchiseEntry = findFranchise(catalogEntries, animeNameInput);
  if (!franchiseEntry) {
    franchiseEntry = addFranchise(catalogPath, animeNameInput, franchiseType, catalogSeedPath);
  }
  const animeName = franchiseEntry.name;

  const settings = readSettings();
  const library = JSON.parse(fs.readFileSync(libraryPath, "utf-8"));
  const downloadSettings = settings.download || {};
  const downloadOptions = {
    images: Boolean(downloadSettings.images ?? true),
    model_files: Boolean(downloadSettings.model_files ?? true),
    descriptions: Boolean(downloadSettings.descriptions ?? true),
  };

  const api = new CivitaiAPI(settings.api_key, matureContentEnabled(settings));
  const result = await api.getModelFromUrl(url);
  const model = result.model;
  const versions = result.versions;
  const selectedVersionId = result.selected_version_id;

  const pageMetadata = await extractModelPage(url, model, versions);
  pageMetadata.api_gallery_image_errors = result.gallery_image_errors || {};

  const modelId = model.id;
  const modelName = String(model.name || "Unknown Model");

  for (const anime of library.anime || []) {
    for (const character of anime.characters || []) {
      const metadataPath = path.join(downloads, character.folder, "Metadata.json");
      if (fs.existsSync(metadataPath)) {
        const meta = JSON.parse(fs.readFileSync(metadataPath, "utf-8"));
        if (meta.id === modelId) {
          throw new Error(`${modelName} is already in the library under ${anime.name}.`);
        }
      }
    }
  }

  if (versions.length === 0) {
    throw new Error("No model versions were returned by Civitai.");
  }

  const root = createModelArchive(model, versions, downloads, {
    saveDescriptions: downloadOptions.descriptions,
    pageMetadata,
    galleryImagesByVersion: result.gallery_images_by_version,
  });

  const allResults: Record<string, any>[] = [];
  for (const version of versions) {
    const folderName = `${safeName(version.name || "Version")} [${version.id}]`;
    const versionFolder = path.join(root, "Versions", folderName);
    const res = await downloadVersionAssets(api, version, versionFolder, downloadOptions);
    res.version_id = version.id;
    res.version_name = version.name;
    allResults.push(res);
  }

  const downloadReport = saveDownloadReport(
    root,
    allResults,
    downloadOptions,
    selectedVersionId
  );
  const characterPage = generateOfflineSite(root);

  let animeEntry = (library.anime || []).find(
    (item: any) => item.name.trim().toLowerCase() === animeName.trim().toLowerCase()
  );
  if (!animeEntry) {
    animeEntry = { name: animeName.trim(), characters: [] };
    library.anime ??= [];
    library.anime.push(animeEntry);
  }

  const relativeFolder = path.relative(downloads, root).split(path.sep).join("/");
  const characterName = extractCharacterName(modelName);
  animeEntry.characters.push({ name: characterName, folder: relativeFolder });

  fs.writeFileSync(libraryPath, JSON.stringify(library, null, 4), "utf-8");
  generateLibrary();

  return {
    success: true,
    model: modelName,
    anime: animeEntry.name,
    franchise: animeEntry.name,
    franchise_type: franchiseEntry.type,
    versions: versions.length,
    selected_version_id: selectedVersionId,
    all_model_versions_included: true,
    files: allResults.reduce((s, r) => s + r.files_downloaded.length, 0),
    images: allResults.reduce((s, r) => s + r.images_downloaded.length, 0),
    files_already_present: allResults.reduce((s, r) => s + r.files_already_present.length, 0),
    images_already_present: allResults.reduce((s, r) => s + r.images_already_present.length, 0),
    errors: allResults.reduce((s, r) => s + r.errors.length, 0),
    files_skipped: allResults.reduce((s, r) => s + r.files_skipped, 0),
    images_skipped: allResults.reduce((s, r) => s + r.images_skipped, 0),
    download_options: downloadOptions,
    download_report: downloadReport,
    webpage_extraction: pageMetadata.fetch_status,
    character_page: characterPage,
    library_page: path.join(downloads, "index.html"),
  };
}

export function removeCharacter(
  animeName: string,
  folderName: string
): Record<string, any> {
  if (!animeName || !folderName) {
    throw new Error("Select an anime and a character.");
  }

  const { libraryPath } = paths();
  const library = JSON.parse(fs.readFileSync(libraryPath, "utf-8"));
  const animeEntry = (library.anime || []).find(
    (item: any) => item.name.trim().toLowerCase() === animeName.trim().toLowerCase()
  );
  if (!animeEntry) {
    throw new Error("Anime category not found.");
  }

  const characters: any[] = animeEntry.characters || [];
  const idx = characters.findIndex((item) => item.folder === folderName);
  if (idx === -1) {
    throw new Error("Character not found in this anime category.");
  }

  const [removed] = characters.splice(idx, 1);
  fs.writeFileSync(libraryPath, JSON.stringify(library, null, 4), "utf-8");
  generateLibrary();

  return {
    success: true,
    character: removed.name,
    anime: animeEntry.name,
    archive_preserved: true,
  };
}

export function moveCharacter(
  sourceAnime: string,
  targetAnime: string,
  folderName: string
): Record<string, any> {
  if (!sourceAnime || !targetAnime || !folderName) {
    throw new Error("Select the character, its current anime, and destination anime.");
  }
  if (sourceAnime.trim().toLowerCase() === targetAnime.trim().toLowerCase()) {
    throw new Error("The destination must be a different anime.");
  }

  const { libraryPath } = paths();
  const library = JSON.parse(fs.readFileSync(libraryPath, "utf-8"));
  const categories: any[] = library.anime || [];

  const source = categories.find(
    (item) => item.name.trim().toLowerCase() === sourceAnime.trim().toLowerCase()
  );
  const destination = categories.find(
    (item) => item.name.trim().toLowerCase() === targetAnime.trim().toLowerCase()
  );
  if (!source) throw new Error("The character's current anime category was not found.");
  if (!destination) throw new Error("The destination anime category was not found.");

  const idx = (source.characters || []).findIndex((item: any) => item.folder === folderName);
  if (idx === -1) throw new Error("Character not found in the selected anime.");

  if ((destination.characters || []).some((item: any) => item.folder === folderName)) {
    throw new Error("This character is already in the destination anime.");
  }

  const [character] = source.characters.splice(idx, 1);
  destination.characters ??= [];
  destination.characters.push(character);

  fs.writeFileSync(libraryPath, JSON.stringify(library, null, 4), "utf-8");
  generateLibrary();

  return {
    success: true,
    character: character.name,
    source_anime: source.name,
    target_anime: destination.name,
    archive_preserved: true,
  };
}

export function validateArchiveFolder(folderName: string): string {
  if (typeof folderName !== "string" || !folderName.trim()) {
    throw new Error("Select an archive.");
  }
  if (
    folderName === "." ||
    folderName === ".." ||
    folderName.includes("/") ||
    folderName.includes("\\")
  ) {
    throw new Error("Invalid archive folder name.");
  }

  const { downloads } = paths();
  const downloadsRoot = path.resolve(downloads);
  const target = path.resolve(downloadsRoot, folderName);

  if (path.dirname(target) !== downloadsRoot || target === downloadsRoot) {
    throw new Error("The selected folder is outside the archive directory.");
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    throw new Error("Archive folder does not exist.");
  }
  if (!fs.existsSync(path.join(target, "Metadata.json"))) {
    throw new Error("This folder is not a recognized character archive.");
  }
  if (!fs.existsSync(path.join(target, "ArchiveIndex.json"))) {
    throw new Error("Archive index is missing.");
  }

  return target;
}

export function openArchiveFolder(folderName: string): Record<string, any> {
  validateArchiveFolder(folderName);
  throw new Error("Opening local model folders in File Explorer is supported in the Windows desktop app.");
}

export function restoreCharacter(folderName: string, animeName: string): Record<string, any> {
  if (!animeName || !animeName.trim()) {
    throw new Error("Select an anime category.");
  }
  const target = validateArchiveFolder(folderName);
  const { libraryPath } = paths();
  const library = JSON.parse(fs.readFileSync(libraryPath, "utf-8"));

  const animeEntry = (library.anime || []).find(
    (item: any) => item.name.trim().toLowerCase() === animeName.trim().toLowerCase()
  );
  if (!animeEntry) {
    throw new Error("Anime category not found.");
  }

  for (const category of library.anime || []) {
    if ((category.characters || []).some((item: any) => item.folder === folderName)) {
      throw new Error("This character is already in the library.");
    }
  }

  const metadata = JSON.parse(fs.readFileSync(path.join(target, "Metadata.json"), "utf-8"));
  const rawName = String(metadata.name || path.basename(target));
  const modelName = rawName.split("/", 1)[0].trim();
  const characterName = extractCharacterName(modelName);

  animeEntry.characters ??= [];
  animeEntry.characters.push({ name: characterName, folder: folderName });

  fs.writeFileSync(libraryPath, JSON.stringify(library, null, 4), "utf-8");
  generateLibrary();

  return {
    success: true,
    character: characterName,
    anime: animeEntry.name,
  };
}

export function deleteCharacterForever(folderName: string): Record<string, any> {
  const target = validateArchiveFolder(folderName);
  const { libraryPath } = paths();

  const metadata = JSON.parse(fs.readFileSync(path.join(target, "Metadata.json"), "utf-8"));
  const rawName = String(metadata.name || path.basename(target));
  const modelName = rawName.split("/", 1)[0].trim();
  const characterName = extractCharacterName(modelName);

  const library = JSON.parse(fs.readFileSync(libraryPath, "utf-8"));
  fs.rmSync(target, { recursive: true, force: true });

  for (const category of library.anime || []) {
    category.characters = (category.characters || []).filter(
      (item: any) => item.folder !== folderName
    );
  }

  fs.writeFileSync(libraryPath, JSON.stringify(library, null, 4), "utf-8");
  generateLibrary();

  return {
    success: true,
    character: characterName,
    permanently_deleted: true,
  };
}
