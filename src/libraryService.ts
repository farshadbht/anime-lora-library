import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CivitaiAPI } from "./civitaiApi.js";
import { DownloadControl } from "./downloadControl.js";
import { DownloadJobManager, ProgressCallback } from "./downloadJobs.js";
import { downloadVersionAssets } from "./downloader.js";
import { generateExternalModelPage } from "./externalModelPage.js";
import {
  addFranchise,
  findFranchise,
  FRANCHISE_TYPES,
  FranchiseEntry,
  FranchiseType,
  loadCatalog,
  updateFranchise,
} from "./franchiseCatalog.js";
import {
  buildCatalogRecognitionIndex,
  CatalogIndex,
  resolveCivitaiMetadataFromModel,
} from "./civitaiMetadataResolver.js";
import {
  buildCategoryLookupContext,
  detectCandidateCategory,
} from "./importCategoryDetector.js";
import { generateLibrary, setLibraryPaths } from "./generateLibrary.js";
import { scanLibrary, updateEntry } from "./libraryMaintenance.js";
import {
  canonicalLibraryFile,
  canonicalPath,
  CHECKPOINT_EXTENSIONS,
  checkpointFolderForEntry,
  checkpointPathsForEntry,
  configuredDownloadDirectory,
  expandUser,
  findCivitaiAssetDuplicates,
  findImportDuplicates,
  isSubPath,
  migrateLibraryIndex,
  readModelMetadata,
  reconcileMissingManagedEntries,
  recursiveCheckpointFiles,
  resolveEntryStoragePath,
  scanImportFolder,
} from "./libraryStorage.js";
import { generateOfflineSite } from "./offlineSite.js";
import { createModelArchive, safeName, saveDownloadReport } from "./organizer.js";
import { extractModelPage } from "./pageExtractor.js";
import { normalizeProxyUrl } from "./httpClient.js";
import { ensureSeedCatalogFile, resolveProjectAndDataRoots } from "./runtimePaths.js";
import { pickWindowsFolderDialog } from "./windowsDesktop.js";
import {
  buildLibraryViewData,
  buildLoraDetailViewData,
  buildManageViewData,
  exportLoraArchiveZipToFile,
  importFromCivitaiJsonAction,
  importUploadedFilesAction,
  LibraryPathsContext,
  LibraryViewData,
  LoraDetailViewData,
  ManageViewData,
  readLocalEdits,
  streamLoraArchiveZip,
  updateLoraMetadataAction,
  UploadedMemoryFile,
} from "./loraArchiveTools.js";
import {
  buildMultilingualSearchPlan,
  containsCjkText,
  getEnabledLanguages,
  MultilingualSearchPlan,
  normalizeSearchPreferences,
  PlannedLanguageQuery,
  researchCharacterMultilingual,
  SEARCH_LANGUAGES,
  SearchLanguageCode,
  SearchPreferences,
} from "./multilingualSearch.js";
import {
  CharacterNamingContext,
  extractCharacterName as extractCharacterNameSmart,
} from "./characterNaming.js";
import type { Response } from "express";

const { projectRoot: PROJECT_ROOT, dataRoot: DATA_ROOT } = resolveProjectAndDataRoots();
const SETTINGS_PATH = path.join(DATA_ROOT, "config", "settings.json");
const LIBRARY_PATH = canonicalLibraryFile(DATA_ROOT);
const CATALOG_PATH = path.join(DATA_ROOT, "config", "franchise_catalog.json");
const CATALOG_SEED_PATH = ensureSeedCatalogFile(PROJECT_ROOT, DATA_ROOT);
const PAGE_CACHE_PATH = path.join(DATA_ROOT, "config", "model_pages");
const MULTILINGUAL_CACHE_PATH = path.join(DATA_ROOT, "config", "multilingual_search_cache.json");
const CIVITAI_MODEL_NAME_CACHE_PATH = path.join(DATA_ROOT, "config", "civitai_model_name_cache.json");

let DOWNLOADS = path.join(DATA_ROOT, "downloads");

export const DOWNLOAD_JOBS = new DownloadJobManager();

export function getPathsContext(): LibraryPathsContext {
  return {
    dataRoot: DATA_ROOT,
    downloads: DOWNLOADS,
    libraryPath: LIBRARY_PATH,
    catalogPath: CATALOG_PATH,
    catalogSeedPath: CATALOG_SEED_PATH,
    pageCachePath: PAGE_CACHE_PATH,
    settingsPath: SETTINGS_PATH,
  };
}

export function getProjectRoot(): string {
  return PROJECT_ROOT;
}

export function getDataRoot(): string {
  return DATA_ROOT;
}

export function getDownloadsDir(): string {
  return DOWNLOADS;
}

export function getPageCacheDir(): string {
  return PAGE_CACHE_PATH;
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    return parsed && typeof parsed === "object" ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, value: unknown, indent = 4): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, indent), "utf-8");
  fs.renameSync(tmp, filePath);
}

function readSettingsRaw(): Record<string, any> {
  return readJsonSafe<Record<string, any>>(SETTINGS_PATH, {});
}

function readSettings(): Record<string, any> {
  const settings = readSettingsRaw();
  if (!settings.api_key && process.env.CIVITAI_API_KEY) {
    settings.api_key = process.env.CIVITAI_API_KEY;
  }
  return settings;
}

function writeSettings(settings: Record<string, any>): void {
  writeJsonAtomic(SETTINGS_PATH, settings, 2);
}

function readLibrary(): { anime: any[] } {
  const lib = readJsonSafe<{ anime?: any[] }>(LIBRARY_PATH, { anime: [] });
  if (!Array.isArray(lib.anime)) {
    lib.anime = [];
  }
  return { ...lib, anime: lib.anime };
}

function writeLibrary(library: { anime: any[] }): void {
  writeJsonAtomic(LIBRARY_PATH, library, 4);
}

function managedRootsList(settings: Record<string, any>): string[] {
  const roots: string[] = [path.resolve(DOWNLOADS)];
  if (Array.isArray(settings.managed_download_directories)) {
    for (const item of settings.managed_download_directories) {
      if (typeof item !== "string" || !item.trim()) continue;
      const resolved = path.resolve(expandUser(item.trim()));
      if (!roots.includes(resolved)) roots.push(resolved);
    }
  }
  return roots;
}

function makeEntryId(seed: string, usedIds: Set<string>): string {
  const base = crypto.createHash("sha256").update(seed, "utf-8").digest("hex").slice(0, 16);
  let candidate = base;
  let counter = 1;
  while (usedIds.has(candidate)) {
    candidate = `${base}-${counter}`;
    counter++;
  }
  usedIds.add(candidate);
  return candidate;
}

export function ensureLibraryEntryIds(library: { anime: any[] }): boolean {
  const usedIds = new Set<string>();
  let changed = false;

  for (const anime of library.anime || []) {
    if (!anime || typeof anime !== "object") continue;
    for (const entry of anime.characters || []) {
      if (!entry || typeof entry !== "object") continue;
      if (typeof entry.id === "string" && entry.id.trim() && !usedIds.has(entry.id.trim())) {
        entry.id = entry.id.trim();
        usedIds.add(entry.id);
      } else {
        const seed = `${anime.name || ""}:${entry.storage_path || entry.folder || entry.name || ""}:${crypto.randomUUID()}`;
        entry.id = makeEntryId(seed, usedIds);
        changed = true;
      }
    }
  }
  return changed;
}

export function findLibraryEntry(
  entryId?: string | null,
  folder?: string | null
): { animeEntry: Record<string, any>; character: Record<string, any>; index: number } | null {
  const library = readLibrary();
  const targetId = entryId ? String(entryId).trim() : "";
  const targetFolder = folder ? String(folder).trim() : "";

  for (const animeEntry of library.anime || []) {
    const characters: any[] = animeEntry.characters || [];
    for (let i = 0; i < characters.length; i++) {
      const char = characters[i];
      if (!char || typeof char !== "object") continue;
      if (targetId && String(char.id || "") === targetId) {
        return { animeEntry, character: char, index: i };
      }
      if (
        targetFolder &&
        (String(char.folder || "") === targetFolder ||
          String(char.storage_path || "") === targetFolder)
      ) {
        return { animeEntry, character: char, index: i };
      }
    }
  }
  return null;
}

export function matureContentEnabled(settings: Record<string, any>): boolean {
  const preferences = settings?.content_preferences || {};
  return preferences.mature_content_enabled === true;
}

function renderEntryOfflinePages(
  entry: Record<string, any>,
  force = false
): boolean {
  const entryId = String(entry.id || "").trim();
  if (!entryId) return false;
  let updated = false;

  if (entry.storage_type === "external") {
    const cachePage = path.join(PAGE_CACHE_PATH, entryId, "index.html");
    let currentHtml = "";
    if (!force && fs.existsSync(cachePage)) {
      try {
        currentHtml = fs.readFileSync(cachePage, "utf-8");
      } catch {
        currentHtml = "";
      }
    }
    if (force || !currentHtml.includes('data-comfyui-remove="tracked-v1"')) {
      try {
        generateExternalModelPage(entry, cachePage);
        entry.page_cache = true;
        updated = true;
      } catch (err) {
        console.warn(`Could not refresh external model page for ${entry.name || entryId}:`, err);
      }
    }
    return updated;
  }

  let folder: string;
  try {
    folder = resolveEntryStoragePath(entry, DOWNLOADS);
  } catch {
    return false;
  }
  if (
    !fs.existsSync(path.join(folder, "Metadata.json")) ||
    !fs.existsSync(path.join(folder, "ArchiveIndex.json"))
  ) {
    return false;
  }

  const folderPage = path.join(folder, "index.html");
  let folderHtml = "";
  if (!force && fs.existsSync(folderPage)) {
    try {
      folderHtml = fs.readFileSync(folderPage, "utf-8");
    } catch {
      folderHtml = "";
    }
  }
  if (
    force ||
    !folderHtml.includes("MODEL_ENTRY_ID") ||
    !folderHtml.includes('data-comfyui-remove="tracked-v1"')
  ) {
    try {
      generateOfflineSite(folder, { entryId });
      updated = true;
    } catch (err) {
      console.warn(`Could not refresh archive page for ${entry.name || entryId}:`, err);
    }
  }

  const cachePage = path.join(PAGE_CACHE_PATH, entryId, "index.html");
  let cacheHtml = "";
  if (!force && fs.existsSync(cachePage)) {
    try {
      cacheHtml = fs.readFileSync(cachePage, "utf-8");
    } catch {
      cacheHtml = "";
    }
  }
  if (
    force ||
    !cacheHtml.includes("MODEL_ENTRY_ID") ||
    !cacheHtml.includes('data-comfyui-remove="tracked-v1"')
  ) {
    try {
      generateOfflineSite(folder, {
        entryId,
        outputPath: cachePage,
        assetUrlPrefix: `/library-files/${encodeURIComponent(entryId)}/`,
      });
      entry.page_cache = true;
      updated = true;
    } catch (err) {
      console.warn(`Could not refresh cached model page for ${entry.name || entryId}:`, err);
    }
  }
  return updated;
}

export function refreshOfflinePages(force = false): number {
  const library = readLibrary();
  const idsChanged = ensureLibraryEntryIds(library);
  let refreshed = 0;
  let indexChanged = idsChanged;
  const seenFolders = new Set<string>();

  for (const anime of library.anime || []) {
    for (const entry of anime.characters || []) {
      if (!entry || typeof entry !== "object") continue;
      try {
        seenFolders.add(path.resolve(resolveEntryStoragePath(entry, DOWNLOADS)));
      } catch {
        // ignore invalid storage path
      }
      if (renderEntryOfflinePages(entry, force)) {
        refreshed++;
        indexChanged = true;
      }
    }
  }

  if (fs.existsSync(DOWNLOADS)) {
    for (const dirEntry of fs.readdirSync(DOWNLOADS, { withFileTypes: true })) {
      if (!dirEntry.isDirectory()) continue;
      const folder = path.resolve(path.join(DOWNLOADS, dirEntry.name));
      if (seenFolders.has(folder)) continue;
      if (
        !fs.existsSync(path.join(folder, "Metadata.json")) ||
        !fs.existsSync(path.join(folder, "ArchiveIndex.json"))
      ) {
        continue;
      }
      const pagePath = path.join(folder, "index.html");
      let pageHtml = "";
      if (!force && fs.existsSync(pagePath)) {
        try {
          pageHtml = fs.readFileSync(pagePath, "utf-8");
        } catch {
          pageHtml = "";
        }
      }
      if (force || !pageHtml.includes('data-comfyui-remove="tracked-v1"')) {
        try {
          generateOfflineSite(folder);
          refreshed++;
        } catch (err) {
          console.warn(`Could not refresh unindexed archive page for ${dirEntry.name}:`, err);
        }
      }
    }
  }

  if (indexChanged) {
    writeLibrary(library);
  }
  return refreshed;
}

export function initializeData(): void {
  fs.mkdirSync(path.join(DATA_ROOT, "config"), { recursive: true });
  fs.mkdirSync(path.join(DATA_ROOT, "logs"), { recursive: true });
  fs.mkdirSync(PAGE_CACHE_PATH, { recursive: true });

  if (!fs.existsSync(SETTINGS_PATH)) {
    const defaultSettings = {
      api_key: "",
      download_directory: "downloads",
      browser: { headless: false },
      download: {
        images: true,
        model_files: true,
        descriptions: true,
        open_details_after_download: false,
      },
      content_preferences: { mature_content_enabled: false },
      comfyui_lora_directory: "",
    };
    writeSettings(defaultSettings);
  } else {
    const currentSettings = readSettingsRaw();
    let dirty = false;
    if (!currentSettings.download || typeof currentSettings.download !== "object") {
      currentSettings.download = {
        images: true,
        model_files: true,
        descriptions: true,
        open_details_after_download: false,
      };
      dirty = true;
    } else {
      if (currentSettings.download.images === undefined) {
        currentSettings.download.images = true;
        dirty = true;
      }
      if (currentSettings.download.model_files === undefined) {
        currentSettings.download.model_files = true;
        dirty = true;
      }
      if (currentSettings.download.descriptions === undefined) {
        currentSettings.download.descriptions = true;
        dirty = true;
      }
      if (currentSettings.download.open_details_after_download === undefined) {
        currentSettings.download.open_details_after_download = false;
        dirty = true;
      }
    }
    if (
      !currentSettings.content_preferences ||
      typeof currentSettings.content_preferences !== "object"
    ) {
      currentSettings.content_preferences = { mature_content_enabled: false };
      dirty = true;
    } else if (currentSettings.content_preferences.mature_content_enabled === undefined) {
      currentSettings.content_preferences.mature_content_enabled = false;
      dirty = true;
    }
    if (currentSettings.comfyui_lora_directory === undefined) {
      currentSettings.comfyui_lora_directory = "";
      dirty = true;
    }
    if (dirty) writeSettings(currentSettings);
  }

  const settings = readSettings();
  try {
    DOWNLOADS = configuredDownloadDirectory(DATA_ROOT, settings);
  } catch {
    DOWNLOADS = path.join(DATA_ROOT, "downloads");
    fs.mkdirSync(DOWNLOADS, { recursive: true });
  }

  const legacyLibraryPath = path.join(DOWNLOADS, "library.json");
  migrateLibraryIndex(legacyLibraryPath, LIBRARY_PATH);
  if (!fs.existsSync(LIBRARY_PATH)) {
    writeLibrary({ anime: [] });
  }

  setLibraryPaths(DOWNLOADS, LIBRARY_PATH, DATA_ROOT);

  const library = readLibrary();
  const repaired = reconcileMissingManagedEntries(library, managedRootsList(settings));
  const idsUpdated = ensureLibraryEntryIds(library);
  if (repaired > 0 || idsUpdated) {
    writeLibrary(library);
  }

  const legacyNames = (library.anime || [])
    .filter((item: any) => item && typeof item.name === "string")
    .map((item: any) => item.name as string);
  loadCatalog(CATALOG_PATH, CATALOG_SEED_PATH, legacyNames);
  refreshOfflinePages();
}

export function getAppSettings(): Record<string, any> {
  const settings = readSettings();
  const rawSettings = readSettingsRaw();
  const downloadPrefs = settings.download || {};
  const proxyUrl = String(settings.proxy_url || process.env.CIVITAI_PROXY_URL || "").trim();
  return {
    success: true,
    mature_content_enabled: matureContentEnabled(settings),
    download_model_files: Boolean(downloadPrefs.model_files ?? true),
    open_details_after_download: Boolean(downloadPrefs.open_details_after_download ?? false),
    download: {
      images: Boolean(downloadPrefs.images ?? true),
      model_files: Boolean(downloadPrefs.model_files ?? true),
      descriptions: Boolean(downloadPrefs.descriptions ?? true),
      open_details_after_download: Boolean(downloadPrefs.open_details_after_download ?? false),
    },
    api_key_configured: Boolean(String(rawSettings.api_key || settings.api_key || "").trim()),
    download_directory: DOWNLOADS,
    comfyui_lora_directory: String(settings.comfyui_lora_directory || "").trim(),
    proxy_url: proxyUrl,
    proxy_configured: Boolean(proxyUrl),
  };
}

export function updateContentPreference(
  enabled: boolean,
  ageConfirmed = false
): { success: boolean; mature_content_enabled: boolean } {
  if (enabled === true && ageConfirmed !== true) {
    throw new Error("You must confirm that you are 18 or older before enabling mature content.");
  }
  const settings = readSettingsRaw();
  settings.content_preferences ??= {};
  settings.content_preferences.mature_content_enabled = enabled === true;
  writeSettings(settings);
  return {
    success: true,
    mature_content_enabled: settings.content_preferences.mature_content_enabled,
  };
}

export function updateDownloadPreferences(prefs: {
  model_files?: boolean;
  images?: boolean;
  descriptions?: boolean;
  open_details_after_download?: boolean;
}): {
  success: boolean;
  download: Record<string, boolean>;
  download_model_files: boolean;
  open_details_after_download: boolean;
} {
  if (!prefs || typeof prefs !== "object") {
    throw new Error("Download preferences payload is required.");
  }
  const settings = readSettingsRaw();
  settings.download ??= {
    images: true,
    model_files: true,
    descriptions: true,
    open_details_after_download: false,
  };

  if (typeof prefs.model_files === "boolean") {
    settings.download.model_files = prefs.model_files;
  }
  if (typeof prefs.images === "boolean") {
    settings.download.images = prefs.images;
  }
  if (typeof prefs.descriptions === "boolean") {
    settings.download.descriptions = prefs.descriptions;
  }
  if (typeof prefs.open_details_after_download === "boolean") {
    settings.download.open_details_after_download = prefs.open_details_after_download;
  }

  writeSettings(settings);
  return {
    success: true,
    download: {
      images: Boolean(settings.download.images ?? true),
      model_files: Boolean(settings.download.model_files ?? true),
      descriptions: Boolean(settings.download.descriptions ?? true),
      open_details_after_download: Boolean(settings.download.open_details_after_download ?? false),
    },
    download_model_files: Boolean(settings.download.model_files ?? true),
    open_details_after_download: Boolean(settings.download.open_details_after_download ?? false),
  };
}

export function getSearchPreferences(): SearchPreferences {
  const settings = readSettingsRaw();
  return normalizeSearchPreferences(settings.search_preferences);
}

export function updateSearchPreferences(input: unknown): {
  success: boolean;
  search_preferences: SearchPreferences;
} {
  const settings = readSettingsRaw();
  const prev =
    settings.search_preferences && typeof settings.search_preferences === "object"
      ? settings.search_preferences
      : {};
  const next = input && typeof input === "object" ? (input as Record<string, any>) : {};
  const merged = normalizeSearchPreferences({
    ...prev,
    ...next,
    languages: {
      ...(prev.languages && typeof prev.languages === "object" ? prev.languages : {}),
      ...(next.languages && typeof next.languages === "object" ? next.languages : {}),
    },
  });
  settings.search_preferences = merged;
  writeSettings(settings);
  return {
    success: true,
    search_preferences: merged,
  };
}

export function saveCivitaiApiKey(apiKey: string): {
  success: boolean;
  api_key_configured: boolean;
} {
  const cleaned = String(apiKey || "").trim();
  if (!cleaned || cleaned.length > 512 || /[\x00-\x1f\x7f]/.test(cleaned)) {
    throw new Error("Enter a valid Civitai API key.");
  }
  const settings = readSettingsRaw();
  settings.api_key = cleaned;
  writeSettings(settings);
  return { success: true, api_key_configured: true };
}

export function clearCivitaiApiKey(): {
  success: boolean;
  api_key_configured: boolean;
} {
  const settings = readSettingsRaw();
  settings.api_key = "";
  writeSettings(settings);
  return { success: true, api_key_configured: false };
}

export async function testCivitaiApiKey(
  suppliedKey?: string | null
): Promise<{ success: boolean; username: string }> {
  const settings = readSettings();
  const key = String(suppliedKey || "").trim() || String(settings.api_key || "").trim();
  if (!key) {
    throw new Error("Enter or save a Civitai API key first.");
  }
  const proxyUrl = String(settings.proxy_url || process.env.CIVITAI_PROXY_URL || "").trim() || null;
  const api = new CivitaiAPI(key, matureContentEnabled(settings), proxyUrl);
  const res = await api.getMe();
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new Error("Civitai rejected this API key. Check that the key is active and copied completely.");
    }
    if (res.status === 451) {
      throw new Error(
        "Civitai blocked requests from this server's region (HTTP 451 REGION_BLOCKED). Configure an outbound Proxy URL below or use Folder/ZIP or JSON import."
      );
    }
    throw new Error(`Could not validate the API key (HTTP ${res.status}).`);
  }
  const username = res.data?.username || res.data?.name || "Authenticated user";
  return { success: true, username: String(username) };
}

export function updateProxyUrl(proxyInput: unknown): {
  success: boolean;
  proxy_url: string;
  proxy_configured: boolean;
} {
  const normalized = normalizeProxyUrl(
    typeof proxyInput === "string" ? proxyInput : ""
  );
  const settings = readSettingsRaw();
  settings.proxy_url = normalized || "";
  writeSettings(settings);
  return {
    success: true,
    proxy_url: settings.proxy_url,
    proxy_configured: Boolean(settings.proxy_url),
  };
}

export function updateComfyuiLoraDirectory(directory: unknown): {
  success: boolean;
  comfyui_lora_directory: string;
} {
  if (typeof directory !== "string") {
    throw new Error("ComfyUI LoRA folder path must be text.");
  }
  const cleaned = directory.trim().replace(/^["']+|["']+$/g, "").trim();
  const settings = readSettingsRaw();

  if (!cleaned) {
    settings.comfyui_lora_directory = "";
    writeSettings(settings);
    return { success: true, comfyui_lora_directory: "" };
  }

  const resolved = path.resolve(expandUser(cleaned));
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error("Choose an existing ComfyUI models/loras folder.");
  }

  settings.comfyui_lora_directory = resolved;
  writeSettings(settings);
  return { success: true, comfyui_lora_directory: resolved };
}

export function updateStorageDirectory(directory: unknown): {
  success: boolean;
  download_directory: string;
} {
  if (typeof directory !== "string" || !directory.trim()) {
    throw new Error("Enter a valid download folder path.");
  }
  const settings = readSettingsRaw();
  const previousDownloads = path.resolve(DOWNLOADS);
  const nextSettings = { ...settings, download_directory: directory.trim() };
  const resolved = configuredDownloadDirectory(DATA_ROOT, nextSettings);

  const managed = Array.isArray(settings.managed_download_directories)
    ? settings.managed_download_directories.map((v: any) => String(v))
    : [];
  if (
    previousDownloads !== resolved &&
    !managed.some((item) => path.resolve(expandUser(item)) === previousDownloads)
  ) {
    managed.push(previousDownloads);
  }

  settings.download_directory = resolved;
  settings.managed_download_directories = managed;
  writeSettings(settings);

  DOWNLOADS = resolved;
  setLibraryPaths(DOWNLOADS, LIBRARY_PATH, DATA_ROOT);
  generateLibrary();

  return { success: true, download_directory: resolved };
}

function knownFranchiseNameTerms(): string[] {
  try {
    const library = readLibrary();
    const catalog = loadCatalog(
      CATALOG_PATH,
      CATALOG_SEED_PATH,
      (library.anime || []).map((item: any) => item?.name)
    );
    const terms: string[] = [];
    for (const item of catalog) {
      if (item?.name) terms.push(item.name);
      for (const alias of item?.aliases || []) {
        if (alias) terms.push(alias);
      }
    }
    return terms;
  } catch {
    return [];
  }
}

export function extractCharacterName(
  modelName: unknown,
  context?: CharacterNamingContext
): string {
  return extractCharacterNameSmart(modelName, {
    knownFranchises: context?.knownFranchises ?? knownFranchiseNameTerms(),
    ...context,
  });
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
  const proxyUrl = String(settings.proxy_url || process.env.CIVITAI_PROXY_URL || "").trim() || null;
  const api = new CivitaiAPI(settings.api_key, matureContentEnabled(settings), proxyUrl);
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

const SEARCH_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "into",
  "is",
  "it",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
  "vs",
]);

function normalizeSearchText(input: unknown): string {
  return String(input || "")
    .toLowerCase()
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z0-9#]+;/gi, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface ParsedSearchQuery {
  raw: string;
  phrase: string;
  corePhrase: string;
  allTokens: string[];
  coreTokens: string[];
}

function parseSearchQuery(query: string): ParsedSearchQuery {
  const phrase = normalizeSearchText(query);
  const allTokens = Array.from(new Set(phrase.split(" ").filter(Boolean)));
  const nonStop = allTokens.filter((t) => !SEARCH_STOP_WORDS.has(t));
  const coreTokens = nonStop.length > 0 ? nonStop : allTokens;
  const corePhrase = coreTokens.join(" ");
  return {
    raw: query.trim(),
    phrase,
    corePhrase,
    allTokens,
    coreTokens,
  };
}

function scoreModelAgainstQuery(
  fields: {
    name: string;
    creator: string;
    tags: string[];
    trainedWords: string[];
    description: string;
    downloads: number;
    likes: number;
  },
  parsedQuery: ParsedSearchQuery
): {
  matchedWords: string[];
  matchedCoreCount: number;
  totalCoreCount: number;
  exactPhraseMatch: boolean;
  matchTier: 3 | 2 | 1;
  relevanceScore: number;
} {
  const normName = normalizeSearchText(fields.name);
  const normCreator = normalizeSearchText(fields.creator);
  const normTags = normalizeSearchText(fields.tags.join(" "));
  const normTriggers = normalizeSearchText(fields.trainedWords.join(" "));
  const normDesc = normalizeSearchText(fields.description);

  const nameWords = new Set(normName.split(" ").filter(Boolean));
  const tagWords = new Set(normTags.split(" ").filter(Boolean));
  const triggerWords = new Set(normTriggers.split(" ").filter(Boolean));
  const descWords = new Set(normDesc.split(" ").filter(Boolean));
  const combinedNorm = [normName, normTags, normTriggers, normCreator, normDesc].filter(Boolean).join(" ");

  const coreTokens = parsedQuery.coreTokens;
  const matchedWords: string[] = [];
  let score = 0;

  for (const tok of coreTokens) {
    let matchedHere = false;
    if (nameWords.has(tok)) {
      score += 120;
      matchedHere = true;
    } else if (normName.includes(tok)) {
      score += 85;
      matchedHere = true;
    }

    if (tagWords.has(tok) || triggerWords.has(tok)) {
      score += 70;
      matchedHere = true;
    } else if (normTags.includes(tok) || normTriggers.includes(tok)) {
      score += 45;
      matchedHere = true;
    }

    if (descWords.has(tok)) {
      score += 30;
      matchedHere = true;
    } else if (normDesc.includes(tok)) {
      score += 15;
      matchedHere = true;
    }

    if (normCreator.includes(tok)) {
      score += 20;
      matchedHere = true;
    }

    if (matchedHere) {
      matchedWords.push(tok);
    }
  }

  let exactPhraseMatch = false;
  if (parsedQuery.phrase && parsedQuery.allTokens.length > 1) {
    if (normName.includes(parsedQuery.phrase)) {
      score += 500;
      exactPhraseMatch = true;
    } else if (normTags.includes(parsedQuery.phrase) || normTriggers.includes(parsedQuery.phrase)) {
      score += 380;
      exactPhraseMatch = true;
    } else if (combinedNorm.includes(parsedQuery.phrase)) {
      score += 260;
      exactPhraseMatch = true;
    } else if (
      parsedQuery.corePhrase &&
      parsedQuery.corePhrase !== parsedQuery.phrase &&
      combinedNorm.includes(parsedQuery.corePhrase)
    ) {
      score += 240;
      exactPhraseMatch = true;
    }
  }

  // Also reward matching contiguous multi-word suffix (e.g. "eminence in shadow")
  if (parsedQuery.coreTokens.length >= 2) {
    const tailPhrase = parsedQuery.coreTokens.slice(1).join(" ");
    if (tailPhrase && combinedNorm.includes(tailPhrase)) {
      score += 180;
    }
  }

  const matchedCoreCount = matchedWords.length;
  const totalCoreCount = coreTokens.length;

  let matchTier: 3 | 2 | 1 = 1;
  if (totalCoreCount <= 1) {
    matchTier = matchedCoreCount >= 1 ? 3 : 1;
  } else if (exactPhraseMatch || matchedCoreCount === totalCoreCount) {
    matchTier = 3;
    score += 1000;
  } else if (matchedCoreCount >= 2 || matchedCoreCount / totalCoreCount >= 0.5) {
    matchTier = 2;
    score += matchedCoreCount * 200;
  } else {
    matchTier = 1;
  }

  // Gentle popularity tie-breaker inside the same relevance tier
  score += Math.log10(Math.max(1, fields.downloads) + 1) * 8;
  score += Math.log10(Math.max(1, fields.likes) + 1) * 4;

  return {
    matchedWords,
    matchedCoreCount,
    totalCoreCount,
    exactPhraseMatch,
    matchTier,
    relevanceScore: Math.round(score * 100) / 100,
  };
}

function scoreCjkTermSet(
  fields: {
    name: string;
    creator: string;
    tags: string[];
    trainedWords: string[];
    description: string;
    downloads: number;
    likes: number;
  },
  charTerms: string[],
  franchiseTerms: string[]
): {
  matchedWords: string[];
  matchedCoreCount: number;
  totalCoreCount: number;
  exactPhraseMatch: boolean;
  matchTier: 3 | 2 | 1;
  relevanceScore: number;
} {
  const collapse = (val: unknown) =>
    normalizeSearchText(val).replace(/\s+/g, "");

  const nameCol = collapse(fields.name);
  const tagsCol = collapse(fields.tags.join(" "));
  const triggersCol = collapse(fields.trainedWords.join(" "));
  const descCol = collapse(fields.description);

  const matchedWords: string[] = [];
  let score = 0;
  let exactTitleOrTag = false;
  let anyCharMatch = false;
  let shortOnlyMatch = false;

  for (const term of charTerms) {
    const clean = collapse(term);
    if (!clean) continue;
    const charLen = Array.from(clean).length;
    let termHit = false;

    if (nameCol.includes(clean)) {
      score += charLen >= 3 ? 540 : 280;
      exactTitleOrTag = true;
      termHit = true;
    }
    if (tagsCol.includes(clean) || triggersCol.includes(clean)) {
      score += charLen >= 3 ? 400 : 210;
      exactTitleOrTag = true;
      termHit = true;
    }
    if (descCol.includes(clean)) {
      score += charLen >= 3 ? 210 : 90;
      termHit = true;
    }

    if (termHit) {
      matchedWords.push(term);
      anyCharMatch = true;
      if (charLen <= 2) {
        shortOnlyMatch = true;
      } else {
        shortOnlyMatch = false;
      }
    }
  }

  let franchiseMatch = false;
  for (const fTerm of franchiseTerms) {
    const cleanF = collapse(fTerm);
    if (!cleanF || Array.from(cleanF).length < 2) continue;
    if (
      nameCol.includes(cleanF) ||
      tagsCol.includes(cleanF) ||
      triggersCol.includes(cleanF) ||
      descCol.includes(cleanF)
    ) {
      franchiseMatch = true;
      score += 200;
      break;
    }
  }

  let matchTier: 3 | 2 | 1 = 1;
  if (anyCharMatch && !shortOnlyMatch) {
    if (exactTitleOrTag) {
      matchTier = 3;
      score += 1000;
    } else {
      matchTier = 2;
      score += 320;
    }
  } else if (anyCharMatch && shortOnlyMatch) {
    if (exactTitleOrTag && franchiseMatch) {
      matchTier = 3;
      score += 1000;
    } else if (exactTitleOrTag) {
      matchTier = 2;
      score += 340;
    }
  } else if (franchiseMatch) {
    score += 110;
  }

  score += Math.log10(Math.max(1, fields.downloads) + 1) * 8;
  score += Math.log10(Math.max(1, fields.likes) + 1) * 4;

  return {
    matchedWords,
    matchedCoreCount: matchedWords.length,
    totalCoreCount: Math.max(1, Math.min(charTerms.length, matchedWords.length || 1)),
    exactPhraseMatch: exactTitleOrTag,
    matchTier,
    relevanceScore: Math.round(score * 100) / 100,
  };
}

interface SearchRecognitionContext {
  catalog: FranchiseEntry[];
  catalogIndex: CatalogIndex;
  libraryByModelId: Map<string, { franchise: string; type: FranchiseType; entryId: string }>;
}

function buildSearchRecognitionContext(): SearchRecognitionContext {
  const library = readLibrary();
  const catalog = loadCatalog(
    CATALOG_PATH,
    CATALOG_SEED_PATH,
    (library.anime || []).map((item: any) => item?.name)
  );
  const catalogIndex = buildCatalogRecognitionIndex(catalog);
  const typeByName = new Map<string, FranchiseType>(
    catalog.map((c) => [c.name.toLowerCase(), c.type])
  );
  const libraryByModelId = new Map<
    string,
    { franchise: string; type: FranchiseType; entryId: string }
  >();

  for (const animeEntry of library.anime || []) {
    if (!animeEntry || typeof animeEntry !== "object") continue;
    const fName = String(animeEntry.name || "").trim();
    if (!fName) continue;
    const fType = typeByName.get(fName.toLowerCase()) || "Anime / Manga";
    for (const c of animeEntry.characters || []) {
      if (!c || typeof c !== "object") continue;
      let mid =
        c.civitai_model_id ??
        c.model_id ??
        c.metadata?.civitai_model_id ??
        c.metadata?.model_id ??
        c.metadata?.id;
      if ((mid === undefined || mid === null || !String(mid).trim()) && (c.source || c.metadata?.source)) {
        try {
          mid = CivitaiAPI.parseModelUrl(String(c.source || c.metadata?.source)).modelId;
        } catch {
          mid = null;
        }
      }
      if (mid !== undefined && mid !== null && String(mid).trim()) {
        libraryByModelId.set(String(mid).trim(), {
          franchise: fName,
          type: fType,
          entryId: String(c.id || ""),
        });
      }
    }
  }
  return { catalog, catalogIndex, libraryByModelId };
}

function mapCivitaiSearchModel(
  model: any,
  siteRoot: string,
  parsedQuery: ParsedSearchQuery,
  multilingualEval?: {
    plan: MultilingualSearchPlan;
    discoveredByLanguages: Set<SearchLanguageCode>;
  },
  recognitionCtx?: SearchRecognitionContext
): Record<string, any> {
  const stats = model.stats || {};
  const creator = model.creator || {};
  const versions: any[] = Array.isArray(model.modelVersions) ? model.modelVersions : [];
  const latest = versions[0] && typeof versions[0] === "object" ? versions[0] : {};
  const baseModels = Array.from(
    new Set(
      versions
        .filter((v) => v && typeof v === "object" && typeof v.baseModel === "string" && v.baseModel.trim())
        .map((v) => String(v.baseModel).trim())
    )
  );
  const trainedWords = Array.from(
    new Set(
      versions
        .filter((v) => v && typeof v === "object" && Array.isArray(v.trainedWords))
        .flatMap((v) => v.trainedWords)
        .map((w) => String(w || "").trim())
        .filter(Boolean)
    )
  );
  const allImages = versions
    .filter((v) => v && typeof v === "object")
    .flatMap((v) => (Array.isArray(v.images) ? v.images : []))
    .filter((img) => img && typeof img === "object");
  const previewCandidates = civitaiPreviewUrls(allImages);
  const modelId = model.id;
  const username = creator.username || "Unknown";
  const tags: string[] = Array.isArray(model.tags)
    ? model.tags.filter((t: any) => typeof t === "string" && t.trim())
    : [];
  const imageCount = stats.imageCount ?? stats.imagesCount ?? allImages.length;
  const downloads = stats.downloadCount || 0;
  const likes = stats.thumbsUpCount || 0;
  const name = model.name || "Unknown model";
  const description = typeof model.description === "string" ? model.description.slice(0, 4000) : "";

  const fields = {
    name,
    creator: username,
    tags,
    trainedWords,
    description,
    downloads,
    likes,
  };

  let relevance = scoreModelAgainstQuery(fields, parsedQuery);
  let matchedLanguages: SearchLanguageCode[] = [];
  let discoveredLanguages: SearchLanguageCode[] = [];

  if (multilingualEval) {
    const { plan, discoveredByLanguages } = multilingualEval;
    discoveredLanguages = SEARCH_LANGUAGES.map((l) => l.code).filter((code) =>
      discoveredByLanguages.has(code)
    );
    const textMatchedLangs = new Set<SearchLanguageCode>();
    let bestRelevance: ReturnType<typeof scoreModelAgainstQuery> | null = null;

    const considerCandidateScore = (
      cand: ReturnType<typeof scoreModelAgainstQuery>,
      lang: SearchLanguageCode
    ) => {
      if (cand.matchTier >= 2 || cand.matchedCoreCount > 0) {
        textMatchedLangs.add(lang);
      }
      if (
        !bestRelevance ||
        cand.matchTier > bestRelevance.matchTier ||
        (cand.matchTier === bestRelevance.matchTier &&
          cand.relevanceScore > bestRelevance.relevanceScore)
      ) {
        bestRelevance = cand;
      }
    };

    for (const lang of plan.selectedLanguages) {
      const charTerms = plan.termsByLanguage[lang] || [];
      const franchiseTerms = plan.franchiseTermsByLanguage[lang] || [];
      if (lang === "en") {
        // Score against original English query + verified official English names/aliases
        if (parsedQuery.coreTokens.length > 0 && !containsCjkText(parsedQuery.raw)) {
          considerCandidateScore(relevance, "en");
        }
        for (const term of charTerms) {
          if (containsCjkText(term)) continue;
          const combined =
            franchiseTerms.length > 0 &&
            !term.toLowerCase().includes(franchiseTerms[0].toLowerCase())
              ? `${term} ${franchiseTerms[0]}`
              : term;
          considerCandidateScore(
            scoreModelAgainstQuery(fields, parseSearchQuery(combined)),
            "en"
          );
          if (term !== combined && parseSearchQuery(term).coreTokens.length >= 2) {
            considerCandidateScore(
              scoreModelAgainstQuery(fields, parseSearchQuery(term)),
              "en"
            );
          }
        }
      } else {
        const cjkCharTerms = charTerms.filter((t) => containsCjkText(t));
        const latinCharTerms = charTerms.filter((t) => !containsCjkText(t));
        if (cjkCharTerms.length > 0 || franchiseTerms.some((t) => containsCjkText(t))) {
          considerCandidateScore(
            scoreCjkTermSet(fields, cjkCharTerms, franchiseTerms),
            lang
          );
        }
        for (const lTerm of latinCharTerms) {
          const parsedLatin = parseSearchQuery(lTerm);
          if (parsedLatin.coreTokens.length >= 2 || franchiseTerms.length === 0) {
            considerCandidateScore(
              scoreModelAgainstQuery(fields, parsedLatin),
              lang
            );
          }
        }
      }
    }

    if (bestRelevance) {
      relevance = bestRelevance;
    }

    const combinedLangs = new Set<SearchLanguageCode>([
      ...discoveredLanguages,
      ...textMatchedLangs,
    ]);
    matchedLanguages = SEARCH_LANGUAGES.map((l) => l.code).filter((code) =>
      combinedLangs.has(code)
    );
  }

  let recognizedCharacterName: string | null = null;
  let recognizedFranchise: string | null = null;
  let recognizedFranchiseType: FranchiseType = "Anime / Manga";
  let recognizedCatalogMatched = false;
  let inLibraryEntry: { franchise: string; type: FranchiseType; entryId: string } | null = null;

  if (recognitionCtx) {
    const libMatch =
      modelId !== undefined && modelId !== null
        ? recognitionCtx.libraryByModelId.get(String(modelId)) || null
        : null;
    inLibraryEntry = libMatch;
    const rec = resolveCivitaiMetadataFromModel(
      {
        name,
        creator: { username },
        type: model.type || "LORA",
        baseModel: latest.baseModel || baseModels[0] || "",
        tags,
        trainedWords,
        description,
      },
      recognitionCtx.catalog,
      {
        catalogIndex: recognitionCtx.catalogIndex,
        existingFranchiseHint: libMatch ? { franchise: libMatch.franchise, type: libMatch.type } : null,
      }
    );
    recognizedCharacterName = rec.character_name || null;
    recognizedFranchise = rec.franchise;
    recognizedFranchiseType = rec.franchise_type;
    recognizedCatalogMatched = rec.catalog_matched;
  }

  return {
    id: modelId,
    name,
    type: model.type || "Unknown",
    creator: username,
    creatorUrl: creator.username ? `${siteRoot}/user/${creator.username}` : null,
    baseModel: latest.baseModel || baseModels[0] || "Base model unavailable",
    baseModels,
    trainedWords: trainedWords.slice(0, 20),
    downloads,
    likes,
    buzz: stats.tippedAmountCount || 0,
    comments: stats.commentCount || 0,
    favorites: stats.collectedCount ?? stats.favoriteCount ?? 0,
    imagesCount: imageCount || 0,
    rating: stats.rating ?? null,
    ratingCount: stats.ratingCount || 0,
    nsfw: Boolean(model.nsfw),
    nsfwLevel: model.nsfwLevel ?? null,
    createdAt:
      latest.publishedAt || model.publishedAt || model.createdAt || model.lastVersionAt || null,
    url: `${siteRoot}/models/${modelId}`,
    preview: previewCandidates[0] || null,
    previews: previewCandidates.slice(0, 3),
    tags,
    updatedAt: model.lastVersionAt ?? null,
    matchedLanguages,
    discoveredLanguages,
    recognizedCharacterName,
    recognizedFranchise,
    recognizedFranchiseType,
    recognizedCatalogMatched,
    inLibrary: Boolean(inLibraryEntry),
    libraryEntryId: inLibraryEntry?.entryId || null,
    libraryFranchise: inLibraryEntry?.franchise || null,
    ...relevance,
  };
}

function encodeMultilingualCursor(cursors: Record<string, string>): string | null {
  const entries = Object.entries(cursors).filter(([, v]) => Boolean(v));
  if (entries.length === 0) return null;
  return `mlcursor:${Buffer.from(JSON.stringify(Object.fromEntries(entries)), "utf-8").toString("base64url")}`;
}

function decodeMultilingualCursor(cursor?: string | null): Record<string, string> | null {
  if (!cursor || !String(cursor).startsWith("mlcursor:")) return null;
  try {
    const raw = Buffer.from(String(cursor).slice("mlcursor:".length), "base64url").toString(
      "utf-8"
    );
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" && v) out[k] = v;
      }
      return out;
    }
  } catch {
    return null;
  }
  return null;
}

async function runConcurrentWorkers<T>(
  tasks: Array<() => Promise<T>>,
  concurrency: number
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let nextIdx = 0;
  const workerCount = Math.max(1, Math.min(concurrency, tasks.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= tasks.length) break;
      results[idx] = await tasks[idx]();
    }
  });
  await Promise.all(workers);
  return results;
}

export async function searchCivitaiModels(
  query: string,
  cursor?: string | null,
  modelType = "LORA",
  filters?: Record<string, any> | null,
  targetCountInput?: number | null,
  searchOptions?: {
    multilingual_enabled?: boolean;
    languages?: Partial<Record<SearchLanguageCode, boolean>>;
  } | null
): Promise<Record<string, any>> {
  const f = filters && typeof filters === "object" ? filters : {};
  const settings = readSettings();
  const matureEnabled = matureContentEnabled(settings);
  const proxyUrl = String(settings.proxy_url || process.env.CIVITAI_PROXY_URL || "").trim() || null;
  const api = new CivitaiAPI(settings.api_key, matureEnabled, proxyUrl);

  const savedSearchPrefs = normalizeSearchPreferences(settings.search_preferences);
  const effectiveSearchPrefs = normalizeSearchPreferences({
    multilingual_enabled:
      typeof searchOptions?.multilingual_enabled === "boolean"
        ? searchOptions.multilingual_enabled
        : savedSearchPrefs.multilingual_enabled,
    languages: {
      ...savedSearchPrefs.languages,
      ...(searchOptions?.languages && typeof searchOptions.languages === "object"
        ? searchOptions.languages
        : {}),
    },
  });

  let baseModels = f.base_models;
  if (typeof baseModels === "string") {
    baseModels = baseModels
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
  }

  const parsedQuery = parseSearchQuery(query);
  const rawTarget = Number(targetCountInput ?? f.target_count ?? 1000);
  const targetCount = Number.isFinite(rawTarget)
    ? Math.max(100, Math.min(1000, Math.trunc(rawTarget)))
    : 1000;
  const maxTotalPages = Math.ceil(targetCount / 100);
  const civitaiSort = typeof f.sort === "string" && f.sort.trim() ? f.sort.trim() : null;
  const siteRoot = matureEnabled ? "https://civitai.red" : "https://civitai.com";
  const recognitionCtx = buildSearchRecognitionContext();

  // ── MULTILINGUAL AI SEARCH MODE ───────────────────────────────────────────
  if (effectiveSearchPrefs.multilingual_enabled) {
    const selectedLanguages = getEnabledLanguages(effectiveSearchPrefs);
    if (selectedLanguages.length === 0) {
      throw new Error(
        "Select at least one language (English, Japanese, Chinese Simplified, or Chinese Traditional), or turn off Multilingual AI Search."
      );
    }

    const decodedCursors = decodeMultilingualCursor(cursor);
    const researchResult = await researchCharacterMultilingual(
      query,
      MULTILINGUAL_CACHE_PATH
    );
    const plan = buildMultilingualSearchPlan(
      query,
      selectedLanguages,
      researchResult.record
    );

    // Preserve multi-word tail query pass for English when English is selected
    if (
      selectedLanguages.includes("en") &&
      parsedQuery.coreTokens.length >= 2 &&
      !containsCjkText(parsedQuery.raw)
    ) {
      const tailQuery = parsedQuery.coreTokens.slice(1).join(" ");
      const existingLower = new Set(plan.queries.map((q) => q.query.toLowerCase()));
      if (tailQuery && !existingLower.has(tailQuery.toLowerCase())) {
        plan.queries.push({
          query: tailQuery,
          languages: ["en"],
          isPrimaryQuery: false,
        });
        existingLower.add(tailQuery.toLowerCase());
      }
      if (
        parsedQuery.corePhrase &&
        parsedQuery.corePhrase.toLowerCase() !== parsedQuery.phrase.toLowerCase() &&
        !existingLower.has(parsedQuery.corePhrase.toLowerCase())
      ) {
        plan.queries.push({
          query: parsedQuery.corePhrase,
          languages: ["en"],
          isPrimaryQuery: false,
        });
      }
    }

    const buildMultilingualMeta = (
      languageErrors: Array<{ query: string; languages: SearchLanguageCode[]; error: string }>
    ) => ({
      enabled: true,
      selectedLanguages,
      identifiedCharacter: researchResult.record?.characterName || null,
      identifiedFranchise: researchResult.record?.franchiseName || null,
      entityType: researchResult.record?.entityType || null,
      confidence: researchResult.record?.confidence || null,
      researchProvider: researchResult.record?.provider || null,
      fromCache: researchResult.fromCache,
      lastVerifiedAt: researchResult.record?.lastVerifiedAt || null,
      researchWarning: researchResult.warning,
      sources: researchResult.record?.sources || [],
      languageBreakdown: SEARCH_LANGUAGES.filter((l) =>
        selectedLanguages.includes(l.code)
      ).map((l) => {
        const variant = researchResult.record?.languages?.[l.code];
        return {
          code: l.code,
          label: l.label,
          shortLabel: l.shortLabel,
          officialName: variant?.officialName || null,
          aliases: variant?.aliases || [],
          franchiseName: variant?.franchiseName || null,
          verified: Boolean(variant?.verified),
          confidence: variant?.confidence || "unverified",
          notes: variant?.notes || null,
          queriesUsed: plan.queries
            .filter((q) => q.languages.includes(l.code))
            .map((q) => q.query),
        };
      }),
      queriesExecuted: plan.queries,
      languageErrors,
      warnings: plan.warnings,
    });

    if (plan.queries.length === 0) {
      return {
        success: true,
        items: [],
        nextCursor: null,
        totalItems: 0,
        totalFetched: 0,
        pagesFetched: 0,
        partial: Boolean(researchResult.warning),
        partialWarning:
          researchResult.warning ||
          "No verified queries were available for the selected languages.",
        queryTokens: parsedQuery.coreTokens,
        matureContentEnabled: matureEnabled,
        searchSource: "civitai_api_v1_multilingual",
        multilingual: buildMultilingualMeta([]),
      };
    }

    // Determine which queries to run (on resume, only queries present in decodedCursors)
    const activeQueries: PlannedLanguageQuery[] = decodedCursors
      ? plan.queries.filter((q) => Boolean(decodedCursors[q.query]))
      : plan.queries;

    const rawModelsById = new Map<
      number | string,
      { model: any; discoveredByLanguages: Set<SearchLanguageCode> }
    >();
    const anonymousModels: Array<{
      model: any;
      discoveredByLanguages: Set<SearchLanguageCode>;
    }> = [];
    const nextCursors: Record<string, string> = {};
    const languageErrors: Array<{
      query: string;
      languages: SearchLanguageCode[];
      error: string;
    }> = [];

    let pagesFetched = 0;
    let totalItems: number | null = null;
    const perQueryMaxPages =
      activeQueries.length <= 2
        ? Math.min(5, maxTotalPages)
        : activeQueries.length <= 4
          ? 3
          : 2;

    const tasks = activeQueries.map((pq) => async () => {
      const seenCursors = new Set<string>();
      let curCursor: string | null = decodedCursors ? decodedCursors[pq.query] || null : null;
      if (curCursor) seenCursors.add(curCursor);
      let lastCursor: string | null = null;
      const pagesLimit = pq.isPrimaryQuery ? perQueryMaxPages + 1 : perQueryMaxPages;

      for (let page = 0; page < pagesLimit; page++) {
        if (rawModelsById.size + anonymousModels.length >= targetCount) break;
        let payload: Record<string, any>;
        try {
          payload = await api.searchModels({
            query: pq.query,
            cursor: curCursor,
            limit: 100,
            modelType,
            baseModels,
            includeNsfw: matureEnabled,
            supportsGeneration: f.supports_generation === true,
            tag: f.tag,
            username: f.username,
            fromPlatform: f.from_platform === true,
            earlyAccess: f.early_access === true,
            sort: civitaiSort,
          });
        } catch (err: any) {
          languageErrors.push({
            query: pq.query,
            languages: pq.languages,
            error: err?.message || String(err),
          });
          break;
        }

        pagesFetched += 1;
        if (pq.isPrimaryQuery && totalItems === null && payload?.totalItems != null) {
          totalItems = Number(payload.totalItems);
        }

        const pageItems = Array.isArray(payload?.items) ? payload.items : [];
        for (const model of pageItems) {
          if (!model || typeof model !== "object") continue;
          const modelId = model.id;
          if (modelId !== undefined && modelId !== null) {
            const existing = rawModelsById.get(modelId);
            if (existing) {
              for (const l of pq.languages) {
                existing.discoveredByLanguages.add(l);
              }
            } else if (rawModelsById.size + anonymousModels.length < targetCount) {
              rawModelsById.set(modelId, {
                model,
                discoveredByLanguages: new Set(pq.languages),
              });
            }
          } else if (rawModelsById.size + anonymousModels.length < targetCount) {
            anonymousModels.push({
              model,
              discoveredByLanguages: new Set(pq.languages),
            });
          }
        }

        const returnedNext = payload?.metadata?.nextCursor
          ? String(payload.metadata.nextCursor)
          : null;
        if (!returnedNext || seenCursors.has(returnedNext) || pageItems.length === 0) {
          lastCursor = null;
          break;
        }
        lastCursor = returnedNext;
        seenCursors.add(returnedNext);
        curCursor = returnedNext;
      }

      if (lastCursor) {
        nextCursors[pq.query] = lastCursor;
      }
    });

    await runConcurrentWorkers(tasks, 3);

    const allRawEntries = [...rawModelsById.values(), ...anonymousModels];
    if (allRawEntries.length === 0 && languageErrors.length > 0 && languageErrors.length >= activeQueries.length) {
      throw new Error(languageErrors[0].error);
    }

    const items = allRawEntries.map((entry) =>
      mapCivitaiSearchModel(
        entry.model,
        siteRoot,
        parsedQuery,
        {
          plan,
          discoveredByLanguages: entry.discoveredByLanguages,
        },
        recognitionCtx
      )
    );
    rememberCreatorsFromModels(items.map((it) => it.creator));

    items.sort((a, b) => {
      if ((b.matchTier || 1) !== (a.matchTier || 1)) {
        return (b.matchTier || 1) - (a.matchTier || 1);
      }
      if ((b.relevanceScore || 0) !== (a.relevanceScore || 0)) {
        return (b.relevanceScore || 0) - (a.relevanceScore || 0);
      }
      return (b.downloads || 0) - (a.downloads || 0);
    });

    const partial = languageErrors.length > 0 || Boolean(researchResult.warning);
    const partialWarning =
      languageErrors.length > 0
        ? languageErrors.map((e) => `${e.query}: ${e.error}`).join("; ")
        : researchResult.warning;

    return {
      success: true,
      items,
      nextCursor: encodeMultilingualCursor(nextCursors),
      totalItems,
      totalFetched: items.length,
      pagesFetched,
      partial,
      partialWarning,
      queryTokens: parsedQuery.coreTokens,
      matureContentEnabled: matureEnabled,
      searchSource: "civitai_api_v1_multilingual",
      multilingual: buildMultilingualMeta(languageErrors),
    };
  }

  // ── ORIGINAL SINGLE-LANGUAGE DEEP MULTI-WORD SEARCH ───────────────────────
  const items: Record<string, any>[] = [];
  const seenIds = new Set<number | string>();

  let primaryNextCursor: string | null = null;
  let totalItems: number | null = null;
  let pagesFetched = 0;
  let partial = false;
  let partialWarning: string | null = null;

  const runPagedPass = async (
    passQuery: string,
    startCursor: string | null,
    passMaxPages: number,
    isPrimaryPass: boolean
  ): Promise<string | null> => {
    const seenCursors = new Set<string>();
    let currentCursor: string | null = startCursor;
    if (currentCursor) {
      seenCursors.add(currentCursor);
    }
    let lastNextCursor: string | null = null;

    for (let page = 0; page < passMaxPages; page++) {
      if (pagesFetched >= maxTotalPages || items.length >= targetCount) break;
      const remaining = targetCount - items.length;
      const pageLimit = Math.min(100, Math.max(remaining, 1));

      let payload: Record<string, any>;
      try {
        payload = await api.searchModels({
          query: passQuery,
          cursor: currentCursor,
          limit: pageLimit,
          modelType,
          baseModels,
          includeNsfw: matureEnabled,
          supportsGeneration: f.supports_generation === true,
          tag: f.tag,
          username: f.username,
          fromPlatform: f.from_platform === true,
          earlyAccess: f.early_access === true,
          sort: civitaiSort,
        });
      } catch (err: any) {
        if (isPrimaryPass && page === 0 && items.length === 0) {
          throw err;
        }
        partial = true;
        partialWarning = err?.message || String(err);
        break;
      }

      pagesFetched += 1;
      if (isPrimaryPass && totalItems === null && payload?.totalItems != null) {
        totalItems = Number(payload.totalItems);
      }

      const pageItems = Array.isArray(payload?.items) ? payload.items : [];
      for (const model of pageItems) {
        if (!model || typeof model !== "object") continue;
        const modelId = model.id;
        if (modelId !== undefined && modelId !== null) {
          if (seenIds.has(modelId)) continue;
          seenIds.add(modelId);
        }
        items.push(mapCivitaiSearchModel(model, siteRoot, parsedQuery, undefined, recognitionCtx));
        if (items.length >= targetCount) break;
      }

      const returnedNext = payload?.metadata?.nextCursor
        ? String(payload.metadata.nextCursor)
        : null;

      if (!returnedNext || seenCursors.has(returnedNext) || pageItems.length === 0) {
        lastNextCursor = null;
        break;
      }

      lastNextCursor = returnedNext;
      seenCursors.add(returnedNext);
      currentCursor = returnedNext;
    }

    return lastNextCursor;
  };

  // Pass 1: exact user query (capped at 6 pages on initial multi-word search so we reserve budget for secondary keyword passes)
  const isFreshMultiWord = !cursor && parsedQuery.coreTokens.length >= 2;
  const primaryPassPages = isFreshMultiWord ? Math.min(6, maxTotalPages) : maxTotalPages;
  primaryNextCursor = await runPagedPass(
    query,
    cursor ? String(cursor) : null,
    primaryPassPages,
    true
  );

  // Pass 2 & 3 (only for fresh multi-word searches): counter Civitai's first-word bias by also querying without stopwords / tail keywords
  if (isFreshMultiWord && items.length < targetCount && pagesFetched < maxTotalPages) {
    const tier3SoFar = items.filter((item) => item.matchTier === 3).length;
    const secondaryQueries: string[] = [];

    // e.g. "Alpha The Eminence in Shadow" -> tail "eminence shadow", and core "alpha eminence shadow"
    const tailQuery = parsedQuery.coreTokens.slice(1).join(" ");
    if (tailQuery && tailQuery.toLowerCase() !== parsedQuery.raw.toLowerCase()) {
      secondaryQueries.push(tailQuery);
    }
    if (
      parsedQuery.corePhrase &&
      parsedQuery.corePhrase.toLowerCase() !== parsedQuery.phrase.toLowerCase() &&
      !secondaryQueries.includes(parsedQuery.corePhrase)
    ) {
      secondaryQueries.push(parsedQuery.corePhrase);
    }

    // Also run only if we haven't already saturated tier3 exact matches (< 150) or primary ended early
    if (tier3SoFar < 150 || primaryNextCursor === null) {
      for (const secQuery of secondaryQueries) {
        const remainingPages = maxTotalPages - pagesFetched;
        if (remainingPages <= 0 || items.length >= targetCount) break;
        await runPagedPass(secQuery, null, Math.min(3, remainingPages), false);
      }
    }
  }

  rememberCreatorsFromModels(items.map((it) => it.creator));

  // Rank best multi-word matches first before sending to client
  items.sort((a, b) => {
    if ((b.matchTier || 1) !== (a.matchTier || 1)) {
      return (b.matchTier || 1) - (a.matchTier || 1);
    }
    if ((b.relevanceScore || 0) !== (a.relevanceScore || 0)) {
      return (b.relevanceScore || 0) - (a.relevanceScore || 0);
    }
    return (b.downloads || 0) - (a.downloads || 0);
  });

  return {
    success: true,
    items,
    nextCursor: primaryNextCursor,
    totalItems,
    totalFetched: items.length,
    pagesFetched,
    partial,
    partialWarning,
    queryTokens: parsedQuery.coreTokens,
    matureContentEnabled: matureEnabled,
    searchSource: "civitai_api_v1_models_deep_multiword",
    multilingual: {
      enabled: false,
      selectedLanguages: [],
      queriesExecuted: [],
    },
  };
}

export async function addCharacter(
  url: string,
  animeNameInput: string,
  franchiseType?: string | null,
  progressCallback?: ProgressCallback,
  characterNameInput?: string | null,
  downloadControl?: DownloadControl
): Promise<Record<string, any>> {
  if (!url || !animeNameInput) {
    throw new Error("Both the Civitai URL and franchise/source are required.");
  }

  const report = (event: Record<string, any>) => {
    if (progressCallback) progressCallback(event);
  };
  const checkpoint = async () => {
    if (downloadControl) await downloadControl.checkpoint();
  };

  await checkpoint();
  report({
    stage: "preparing",
    message: "Validating Civitai model URL and franchise catalog...",
    progress_percent: 2,
  });

  CivitaiAPI.parseModelUrl(url);

  const existingLibrary = readLibrary();
  const catalogEntries = loadCatalog(
    CATALOG_PATH,
    CATALOG_SEED_PATH,
    (existingLibrary.anime || []).map((item: any) => item?.name)
  );

  let franchiseEntry = findFranchise(catalogEntries, animeNameInput);
  if (!franchiseEntry) {
    franchiseEntry = addFranchise(CATALOG_PATH, animeNameInput, franchiseType, CATALOG_SEED_PATH);
  }
  const animeName = franchiseEntry.name;

  const settings = readSettings();
  const library = readLibrary();
  ensureLibraryEntryIds(library);

  const downloadSettings = settings.download || {};
  const downloadOptions = {
    images: Boolean(downloadSettings.images ?? true),
    model_files: Boolean(downloadSettings.model_files ?? true),
    descriptions: Boolean(downloadSettings.descriptions ?? true),
  };

  await checkpoint();
  report({
    stage: "fetching_metadata",
    message: "Fetching model details and versions from Civitai...",
    progress_percent: 8,
  });

  const proxyUrl = String(settings.proxy_url || process.env.CIVITAI_PROXY_URL || "").trim() || null;
  const api = new CivitaiAPI(settings.api_key, matureContentEnabled(settings), proxyUrl);
  const result = await api.getModelFromUrl(url);
  const model = result.model;
  const versions = result.versions;
  const selectedVersionId = result.selected_version_id;

  const modelId = model.id;
  const modelName = String(model.name || "Unknown Model");

  report({
    stage: "fetching_metadata",
    message: `Checking library duplicates for ${modelName}...`,
    model_name: modelName,
    progress_percent: 14,
  });

  for (const anime of library.anime || []) {
    for (const character of anime.characters || []) {
      const existingId = character.civitai_model_id;
      if (existingId !== undefined && existingId !== null && String(existingId) === String(modelId)) {
        throw new Error(`${modelName} is already in the library under ${anime.name}.`);
      }
      try {
        const charRoot = resolveEntryStoragePath(character, DOWNLOADS);
        const metadataPath = path.join(charRoot, "Metadata.json");
        if (fs.existsSync(metadataPath)) {
          const meta = JSON.parse(fs.readFileSync(metadataPath, "utf-8"));
          if (meta.id === modelId) {
            throw new Error(`${modelName} is already in the library under ${anime.name}.`);
          }
        }
      } catch (err: any) {
        if (String(err?.message || "").includes("already in the library")) {
          throw err;
        }
      }
    }
  }

  if (versions.length === 0) {
    throw new Error("No model versions were returned by Civitai.");
  }

  if (downloadOptions.model_files) {
    const versionFiles = versions.flatMap((v: any) => (Array.isArray(v.files) ? v.files : []));
    const assetDups = findCivitaiAssetDuplicates(versionFiles, library, DOWNLOADS);
    if (assetDups.length > 0) {
      const first = assetDups[0];
      throw new Error(
        `A matching checkpoint file (${first.filename}) already exists in ${first.franchise}.`
      );
    }
  }

  await checkpoint();
  report({
    stage: "extracting_page",
    message: `Extracting Civitai page metadata for ${modelName}...`,
    model_name: modelName,
    progress_percent: 20,
  });

  const pageMetadata = await extractModelPage(url, model, versions, proxyUrl);
  pageMetadata.api_gallery_image_errors = result.gallery_image_errors || {};

  await checkpoint();
  const root = createModelArchive(model, versions, DOWNLOADS, {
    saveDescriptions: downloadOptions.descriptions,
    pageMetadata,
    galleryImagesByVersion: result.gallery_images_by_version,
  });

  const allResults: Record<string, any>[] = [];
  for (let idx = 0; idx < versions.length; idx++) {
    await checkpoint();
    const version = versions[idx];
    const folderName = `${safeName(version.name || "Version")} [${version.id}]`;
    const versionFolder = path.join(root, "Versions", folderName);

    report({
      stage: "downloading",
      message: `Downloading assets for ${version.name || `Version ${version.id}`} (${idx + 1}/${versions.length})...`,
      model_name: modelName,
      version_index: idx + 1,
      version_total: versions.length,
      version_name: String(version.name || `Version ${version.id}`),
      progress_percent: Math.round(25 + (idx / versions.length) * 65),
    });

    const versionProgress: ProgressCallback = (event) => {
      report({
        ...event,
        model_name: modelName,
        version_index: idx + 1,
        version_total: versions.length,
        version_name: String(version.name || `Version ${version.id}`),
      });
    };

    const res = await downloadVersionAssets(
      api,
      version,
      versionFolder,
      downloadOptions,
      versionProgress,
      downloadControl
    );
    res.version_id = version.id;
    res.version_name = version.name;
    allResults.push(res);
  }

  if (downloadControl) {
    downloadControl.seal();
  }

  report({
    stage: "finalizing",
    message: `Finalizing archive and updating library pages for ${modelName}...`,
    model_name: modelName,
    progress_percent: 94,
  });

  const downloadReport = saveDownloadReport(
    root,
    allResults,
    downloadOptions,
    selectedVersionId
  );

  let animeEntry = (library.anime || []).find(
    (item: any) => item.name.trim().toLowerCase() === animeName.trim().toLowerCase()
  );
  if (!animeEntry) {
    animeEntry = { name: animeName.trim(), characters: [] };
    library.anime ??= [];
    library.anime.push(animeEntry);
  }

  const usedIds = new Set<string>();
  for (const cat of library.anime || []) {
    for (const c of cat.characters || []) {
      if (c?.id) usedIds.add(String(c.id));
    }
  }

  const relativeFolder = path.relative(DOWNLOADS, root).split(path.sep).join("/");
  const entryId = makeEntryId(`${animeEntry.name}:${relativeFolder}:${modelId}`, usedIds);
  const allTrainedWords = versions.flatMap((v: any) =>
    Array.isArray(v?.trainedWords)
      ? v.trainedWords.map((w: any) => String(w?.word || w?.name || w || ""))
      : []
  );
  const resolvedCharName =
    typeof characterNameInput === "string" && characterNameInput.trim()
      ? characterNameInput.trim()
      : extractCharacterName(modelName, {
          franchise: animeEntry.name,
          tags: Array.isArray(model.tags) ? model.tags : [],
          trainedWords: allTrainedWords,
        });

  const checkpointFiles = recursiveCheckpointFiles(root).map((filePath) =>
    path.relative(root, filePath).split(path.sep).join("/")
  );

  const newEntry: Record<string, any> = {
    id: entryId,
    name: resolvedCharName,
    folder: relativeFolder,
    storage_path: path.resolve(root),
    storage_type: "managed",
    civitai_model_id: modelId,
    checkpoint_files: checkpointFiles,
    page_cache: true,
  };

  const characterPage = generateOfflineSite(root, { entryId });
  generateOfflineSite(root, {
    entryId,
    outputPath: path.join(PAGE_CACHE_PATH, entryId, "index.html"),
    assetUrlPrefix: `/library-files/${encodeURIComponent(entryId)}/`,
  });

  animeEntry.characters ??= [];
  animeEntry.characters.push(newEntry);

  writeLibrary(library);
  generateLibrary();

  const errorDetails = allResults.flatMap((r) =>
    Array.isArray(r.errors) ? r.errors.map(String) : []
  );

  return {
    success: true,
    entry_id: entryId,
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
    errors: errorDetails.length,
    error_details: errorDetails,
    files_skipped: allResults.reduce((s, r) => s + r.files_skipped, 0),
    images_skipped: allResults.reduce((s, r) => s + r.images_skipped, 0),
    download_options: downloadOptions,
    download_report: downloadReport,
    character_page: characterPage,
    library_page: path.join(DOWNLOADS, "index.html"),
    url: `/lora/${encodeURIComponent(entryId)}`,
  };
}

export function scanExternalModels(folder: unknown): Record<string, any> {
  const library = readLibrary();
  const scan = scanImportFolder(folder);
  const duplicateMap = findImportDuplicates(scan.candidates, library, DOWNLOADS);
  const catalogEntries = loadCatalog(
    CATALOG_PATH,
    CATALOG_SEED_PATH,
    (library.anime || []).map((item: any) => item?.name)
  );
  const categoryCtx = buildCategoryLookupContext(scan.root, catalogEntries);

  let detectedCount = 0;
  const enriched = scan.candidates.map((candidate) => {
    const duplicates = duplicateMap[candidate.candidate_key] || [];
    const detected = detectCandidateCategory(candidate, scan.root, categoryCtx, catalogEntries);
    if (detected.detected_franchise) {
      detectedCount++;
    }
    return {
      ...candidate,
      duplicates,
      is_duplicate: duplicates.length > 0,
      ...detected,
    };
  });

  return {
    success: true,
    ...scan,
    detected_count: detectedCount,
    candidates: enriched,
  };
}

export interface ExternalCandidateAssignment {
  anime?: string | null;
  franchise_type?: string | null;
}

export function importExternalModels(
  folder: unknown,
  candidateKeys: unknown,
  animeNameInput?: string | null,
  franchiseType?: string | null,
  candidateAssignments?: Record<string, ExternalCandidateAssignment> | null
): Record<string, any> {
  const keys = Array.isArray(candidateKeys)
    ? new Set(candidateKeys.map((k) => String(k)))
    : new Set<string>();
  if (keys.size === 0) {
    throw new Error("Select at least one model to import.");
  }

  const fallbackAnime = String(animeNameInput || "").trim();
  const fallbackType =
    typeof franchiseType === "string" && (FRANCHISE_TYPES as readonly string[]).includes(franchiseType)
      ? franchiseType
      : "Anime / Manga";
  const assignments =
    candidateAssignments && typeof candidateAssignments === "object" && !Array.isArray(candidateAssignments)
      ? candidateAssignments
      : {};

  const library = readLibrary();
  ensureLibraryEntryIds(library);

  const catalogEntries = loadCatalog(
    CATALOG_PATH,
    CATALOG_SEED_PATH,
    (library.anime || []).map((item: any) => item?.name)
  );

  const scan = scanImportFolder(folder);
  const duplicateMap = findImportDuplicates(scan.candidates, library, DOWNLOADS);
  const categoryCtx = buildCategoryLookupContext(scan.root, catalogEntries);

  // Resolve target franchise/type for each selected non-duplicate candidate before mutating state
  const resolvedAssignments = new Map<
    string,
    { animeName: string; franchiseType: string }
  >();
  for (const candidate of scan.candidates) {
    if (!keys.has(candidate.candidate_key)) continue;
    const duplicates = duplicateMap[candidate.candidate_key] || [];
    if (duplicates.length > 0) continue;

    const perRow = assignments[candidate.candidate_key];
    const perRowAnime = perRow && typeof perRow.anime === "string" ? perRow.anime.trim() : "";
    const detected =
      perRowAnime || fallbackAnime
        ? null
        : detectCandidateCategory(candidate, scan.root, categoryCtx, catalogEntries);
    const chosenAnime = perRowAnime || fallbackAnime || detected?.detected_franchise || "";

    if (!chosenAnime) {
      throw new Error(
        `Choose a category/franchise for "${candidate.name}" or set a fallback franchise before importing.`
      );
    }

    const rawType =
      perRow && typeof perRow.franchise_type === "string" && perRow.franchise_type.trim()
        ? perRow.franchise_type.trim()
        : fallbackAnime && !perRowAnime
          ? fallbackType
          : detected?.detected_franchise_type || fallbackType;

    const validType = (FRANCHISE_TYPES as readonly string[]).includes(rawType)
      ? rawType
      : "Anime / Manga";

    resolvedAssignments.set(candidate.candidate_key, {
      animeName: chosenAnime,
      franchiseType: validType,
    });
  }

  const usedIds = new Set<string>();
  for (const cat of library.anime || []) {
    for (const c of cat.characters || []) {
      if (c?.id) usedIds.add(String(c.id));
    }
  }

  let importedCount = 0;
  let skippedCount = 0;
  const importedNames: string[] = [];
  const importedByFranchise: Record<string, number> = {};

  for (const candidate of scan.candidates) {
    if (!keys.has(candidate.candidate_key)) continue;
    const duplicates = duplicateMap[candidate.candidate_key] || [];
    if (duplicates.length > 0) {
      skippedCount++;
      continue;
    }

    const target = resolvedAssignments.get(candidate.candidate_key)!;
    let franchiseEntry = findFranchise(catalogEntries, target.animeName);
    if (!franchiseEntry) {
      franchiseEntry = addFranchise(
        CATALOG_PATH,
        target.animeName,
        target.franchiseType,
        CATALOG_SEED_PATH
      );
      catalogEntries.push(franchiseEntry);
    }
    const franchiseName = franchiseEntry.name;

    let animeEntry = (library.anime || []).find(
      (item: any) => item.name.trim().toLowerCase() === franchiseName.trim().toLowerCase()
    );
    if (!animeEntry) {
      animeEntry = { name: franchiseName, characters: [] };
      library.anime.push(animeEntry);
    }
    animeEntry.characters ??= [];

    const metadata = readModelMetadata(candidate.storage_path);
    const rawModelId = metadata.id ?? metadata.modelId ?? metadata.model_id ?? null;
    const entryId = makeEntryId(
      `${franchiseName}:${canonicalPath(candidate.storage_path)}:${candidate.candidate_key}`,
      usedIds
    );
    const rawMetaTitle =
      typeof metadata.name === "string" && metadata.name.trim()
        ? metadata.name.trim()
        : candidate.name;
    const entry: Record<string, any> = {
      id: entryId,
      name: extractCharacterName(rawMetaTitle, {
        franchise: franchiseName,
        tags: Array.isArray(metadata.tags) ? metadata.tags : [],
      }),
      folder: candidate.storage_path,
      storage_path: candidate.storage_path,
      storage_type: "external",
      group_kind: candidate.group_kind,
      checkpoint_files: candidate.checkpoint_files,
      civitai_model_id: rawModelId,
      metadata,
      page_cache: true,
    };

    generateExternalModelPage(entry, path.join(PAGE_CACHE_PATH, entryId, "index.html"));
    animeEntry.characters.push(entry);
    importedNames.push(entry.name);
    importedByFranchise[franchiseName] = (importedByFranchise[franchiseName] || 0) + 1;
    importedCount++;
  }

  if (importedCount > 0) {
    writeLibrary(library);
    generateLibrary();
  }

  const franchiseNames = Object.keys(importedByFranchise);
  const summaryFranchise =
    franchiseNames.length === 1
      ? franchiseNames[0]
      : franchiseNames.length > 1
        ? `${franchiseNames.length} categories (${franchiseNames.join(", ")})`
        : fallbackAnime;

  return {
    success: true,
    imported_count: importedCount,
    skipped_count: skippedCount,
    imported: importedNames,
    imported_by_franchise: importedByFranchise,
    franchise: summaryFranchise,
  };
}

export async function libraryHealthCheck(
  entryId?: string | null,
  checkRemote = true,
  entryIds?: string[] | null
): Promise<Record<string, any>> {
  return scanLibrary(LIBRARY_PATH, DOWNLOADS, SETTINGS_PATH, entryId, checkRemote, entryIds);
}

export async function runLibraryMaintenance(
  action: string,
  entryId?: string | null,
  progressCallback?: ProgressCallback,
  downloadControl?: DownloadControl,
  entryIds?: string[] | null
): Promise<Record<string, any>> {
  const normalizedAction = String(action || "").trim().toLowerCase();
  if (normalizedAction !== "check" && normalizedAction !== "update") {
    throw new Error("Unsupported maintenance action. Use 'check' or 'update'.");
  }

  const report = (event: Record<string, any>) => {
    if (progressCallback) progressCallback(event);
  };
  const checkpoint = async () => {
    if (downloadControl) await downloadControl.checkpoint();
  };

  await checkpoint();

  if (normalizedAction === "check") {
    report({
      stage: "checking",
      message: "Checking LoRA archives and Civitai availability...",
      progress_percent: 15,
    });
    const res = await scanLibrary(
      LIBRARY_PATH,
      DOWNLOADS,
      SETTINGS_PATH,
      entryId,
      true,
      entryIds
    );
    await checkpoint();
    report({
      stage: "checking",
      message: `Checked ${res.checked_entries} LoRA(s): ${res.issue_count} issue(s) found.`,
      progress_percent: 100,
    });
    return res;
  }

  // Repair / update flow
  const settings = readSettings();
  const library = readLibrary();
  ensureLibraryEntryIds(library);

  const requestedIds = new Set<string>(
    (entryIds || []).filter((v) => v !== undefined && v !== null && v !== "").map(String)
  );
  if (entryId !== undefined && entryId !== null && entryId !== "") {
    requestedIds.add(String(entryId));
  }

  const targets: Array<{ franchise: Record<string, any>; entry: Record<string, any> }> = [];
  for (const franchise of library.anime || []) {
    for (const entry of franchise.characters || []) {
      const key = String(entry.id || entry.folder || entry.name || "");
      if (requestedIds.size > 0 && !requestedIds.has(key)) continue;
      targets.push({ franchise, entry });
    }
  }

  let updatedEntries = 0;
  let skippedEntries = 0;
  const results: Array<Record<string, any>> = [];
  const errorDetails: string[] = [];

  for (let i = 0; i < targets.length; i++) {
    await checkpoint();
    const { franchise, entry } = targets[i];
    const label = String(entry.name || entry.folder || entry.id || "LoRA");
    report({
      stage: "updating",
      message: `Updating ${label} (${i + 1}/${targets.length})...`,
      model_name: label,
      version_index: i + 1,
      version_total: targets.length,
      progress_percent: Math.round((i / Math.max(1, targets.length)) * 90),
    });

    if (entry.storage_type === "external") {
      skippedEntries++;
      results.push({
        entry_id: String(entry.id || ""),
        name: label,
        success: true,
        skipped: true,
      });
      continue;
    }

    try {
      const updateResult = await updateEntry(
        entry,
        franchise,
        DOWNLOADS,
        settings,
        (ev) => report({ ...ev, model_name: label }),
        downloadControl
      );
      renderEntryOfflinePages(entry, true);
      updatedEntries++;
      const entryErrors: string[] = Array.isArray(updateResult.errors)
        ? updateResult.errors.map(String)
        : [];
      errorDetails.push(...entryErrors.map((msg) => `${label}: ${msg}`));
      results.push({
        ...updateResult,
        success: entryErrors.length === 0,
      });
    } catch (err: any) {
      const msg = err?.message || String(err);
      if (msg.includes("has no Civitai model ID")) {
        skippedEntries++;
        results.push({
          entry_id: String(entry.id || ""),
          name: label,
          success: true,
          skipped: true,
        });
      } else {
        errorDetails.push(`${label}: ${msg}`);
        results.push({
          entry_id: String(entry.id || ""),
          name: label,
          success: false,
          error: msg,
        });
      }
    }
  }

  if (downloadControl) {
    downloadControl.seal();
  }

  writeLibrary(library);
  generateLibrary();

  return {
    success: true,
    updated_entries: updatedEntries,
    skipped_entries: skippedEntries,
    checked_entries: targets.length,
    errors: errorDetails.length,
    error_details: errorDetails,
    results,
  };
}

export function createFranchise(
  name: string,
  franchiseType?: string | null
): Record<string, any> {
  const library = readLibrary();
  const entries = loadCatalog(
    CATALOG_PATH,
    CATALOG_SEED_PATH,
    (library.anime || []).map((item: any) => item?.name)
  );
  const existing = findFranchise(entries, name);
  if (existing) {
    throw new Error(`Franchise "${existing.name}" already exists.`);
  }
  const created = addFranchise(
    CATALOG_PATH,
    name,
    franchiseType || "Other",
    CATALOG_SEED_PATH
  );
  generateLibrary();
  return { success: true, franchise: created };
}

export function editFranchise(
  currentName: string,
  newName?: string | null,
  franchiseType?: string | null,
  aliases?: string[] | null
): Record<string, any> {
  const { entry, previous_name: previousName } = updateFranchise(
    CATALOG_PATH,
    currentName,
    newName,
    franchiseType,
    aliases,
    CATALOG_SEED_PATH
  );

  if (previousName.trim().toLowerCase() !== entry.name.trim().toLowerCase()) {
    const library = readLibrary();
    const categories = library.anime || [];
    const oldCat = categories.find(
      (item: any) => item.name.trim().toLowerCase() === previousName.trim().toLowerCase()
    );
    const targetCat = categories.find(
      (item: any) => item.name.trim().toLowerCase() === entry.name.trim().toLowerCase()
    );
    if (oldCat && targetCat && oldCat !== targetCat) {
      targetCat.characters ??= [];
      for (const ch of oldCat.characters || []) {
        if (!targetCat.characters.some((x: any) => x.id === ch.id)) {
          targetCat.characters.push(ch);
        }
      }
      library.anime = categories.filter((c) => c !== oldCat);
    } else if (oldCat) {
      oldCat.name = entry.name;
    }
    writeLibrary(library);
  }

  generateLibrary();
  return { success: true, franchise: entry };
}

export function moveCharacters(
  targetFranchiseInput: string,
  entryIds: string[],
  targetType?: string | null
): Record<string, any> {
  const targetNameInput = String(targetFranchiseInput || "").trim();
  if (!targetNameInput) {
    throw new Error("Choose a destination franchise.");
  }
  const ids = Array.isArray(entryIds)
    ? entryIds.map((v) => String(v).trim()).filter(Boolean)
    : [];
  if (ids.length === 0) {
    throw new Error("Select at least one character to move.");
  }

  const library = readLibrary();
  ensureLibraryEntryIds(library);

  const catalog = loadCatalog(
    CATALOG_PATH,
    CATALOG_SEED_PATH,
    (library.anime || []).map((item: any) => item?.name)
  );
  let franchiseEntry = findFranchise(catalog, targetNameInput);
  if (!franchiseEntry) {
    franchiseEntry = addFranchise(CATALOG_PATH, targetNameInput, targetType, CATALOG_SEED_PATH);
  }
  const targetName = franchiseEntry.name;

  let destination = (library.anime || []).find(
    (item: any) => item.name.trim().toLowerCase() === targetName.trim().toLowerCase()
  );
  if (!destination) {
    destination = { name: targetName, characters: [] };
    library.anime.push(destination);
  }
  destination.characters ??= [];

  const moved: string[] = [];
  const requestedSet = new Set(ids);
  for (const category of library.anime || []) {
    if (category === destination) continue;
    const remaining: any[] = [];
    for (const character of category.characters || []) {
      const charId = String(character.id || "");
      const charFolder = String(character.folder || "");
      if (requestedSet.has(charId) || requestedSet.has(charFolder)) {
        if (!destination.characters.some((item: any) => item.id === character.id)) {
          destination.characters.push(character);
        }
        moved.push(String(character.name || charFolder));
      } else {
        remaining.push(character);
      }
    }
    category.characters = remaining;
  }

  if (moved.length === 0) {
    throw new Error("None of the selected characters could be moved.");
  }

  writeLibrary(library);
  generateLibrary();
  return {
    success: true,
    moved,
    target_franchise: destination.name,
    archive_preserved: true,
  };
}

export function removeCharacter(animeName: string, folderName: string): Record<string, any> {
  if (!animeName || !folderName) {
    throw new Error("Select an anime and a character.");
  }

  const library = readLibrary();
  const animeEntry = (library.anime || []).find(
    (item: any) => item.name.trim().toLowerCase() === animeName.trim().toLowerCase()
  );
  if (!animeEntry) {
    throw new Error("Anime category not found.");
  }

  const characters: any[] = animeEntry.characters || [];
  const idx = characters.findIndex(
    (item) => item.folder === folderName || String(item.id || "") === folderName
  );
  if (idx === -1) {
    throw new Error("Character not found in this anime category.");
  }

  const [removed] = characters.splice(idx, 1);
  writeLibrary(library);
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

  const library = readLibrary();
  const categories: any[] = library.anime || [];

  const source = categories.find(
    (item) => item.name.trim().toLowerCase() === sourceAnime.trim().toLowerCase()
  );
  const destination = categories.find(
    (item) => item.name.trim().toLowerCase() === targetAnime.trim().toLowerCase()
  );
  if (!source) throw new Error("The character's current anime category was not found.");
  if (!destination) throw new Error("The destination anime category was not found.");

  const idx = (source.characters || []).findIndex(
    (item: any) => item.folder === folderName || String(item.id || "") === folderName
  );
  if (idx === -1) throw new Error("Character not found in the selected anime.");

  if ((destination.characters || []).some((item: any) => item.folder === folderName)) {
    throw new Error("This character is already in the destination anime.");
  }

  const [character] = source.characters.splice(idx, 1);
  destination.characters ??= [];
  destination.characters.push(character);

  writeLibrary(library);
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

  const downloadsRoot = path.resolve(DOWNLOADS);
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

export function openArchiveFolder(
  folderName: string,
  entryId?: string | null,
  target?: string | null,
  versionId?: string | number | null
): Record<string, any> {
  let resolvedPath = "";
  if (entryId) {
    const match = findLibraryEntry(entryId, folderName);
    if (!match) {
      throw new Error("The selected LoRA entry was not found in your library.");
    }
    if (target === "checkpoints") {
      resolvedPath = checkpointFolderForEntry(match.character, DOWNLOADS, versionId);
    } else {
      resolvedPath = resolveEntryStoragePath(match.character, DOWNLOADS);
    }
  } else {
    resolvedPath = validateArchiveFolder(folderName);
  }
  if (process.platform === "win32") {
    execFile("explorer.exe", [resolvedPath], { windowsHide: false }, () => {
      // explorer.exe returns non-zero even on success
    });
    return { success: true, path: resolvedPath };
  }
  throw new Error(
    `Opening local folders in a file manager is only available when running locally on Windows.\nFolder path: ${resolvedPath}`
  );
}

export function chooseDestinationFolder(): Record<string, any> {
  if (process.platform === "win32") {
    const selected = pickWindowsFolderDialog(DOWNLOADS);
    return {
      success: Boolean(selected),
      cancelled: !selected,
      folder: selected || "",
      path: selected || "",
      destination: selected || "",
    };
  }
  throw new Error(
    "A native folder picker is unavailable in the web workspace. Enter the folder path directly in the text box or Settings."
  );
}

interface ComfyuiNumberingState {
  maxNum: number;
  usedNumbers: Set<number>;
  usedFilenames: Set<string>;
}

function scanComfyuiNumberingState(destDir: string): ComfyuiNumberingState {
  let maxNum = 0;
  const usedNumbers = new Set<number>();
  const usedFilenames = new Set<string>();
  try {
    for (const item of fs.readdirSync(destDir, { withFileTypes: true })) {
      if (!item.isFile() && !item.isSymbolicLink()) continue;
      usedFilenames.add(item.name.toLowerCase());
      const match = item.name.match(/^(\d+)\s*-/);
      if (match) {
        const parsed = Number.parseInt(match[1], 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          usedNumbers.add(parsed);
          if (parsed > maxNum) maxNum = parsed;
        }
      }
    }
  } catch {
    // caller already validated directory exists
  }
  return { maxNum, usedNumbers, usedFilenames };
}

function allocateSequentialComfyuiFilename(
  destDir: string,
  baseStructure: string,
  ext: string,
  state: ComfyuiNumberingState
): { fileName: string; destPath: string; sequenceNumber: string } {
  let num = Math.max(1, state.maxNum + 1);
  while (true) {
    const seq = String(num).padStart(3, "0");
    const candidateName = `${seq} - ${baseStructure}${ext}`;
    const candidatePath = path.resolve(destDir, candidateName);
    if (
      !isSubPath(candidatePath, destDir) ||
      state.usedNumbers.has(num) ||
      state.usedFilenames.has(candidateName.toLowerCase()) ||
      fs.existsSync(candidatePath)
    ) {
      num++;
      continue;
    }
    state.usedNumbers.add(num);
    state.usedFilenames.add(candidateName.toLowerCase());
    if (num > state.maxNum) state.maxNum = num;
    return {
      fileName: candidateName,
      destPath: candidatePath,
      sequenceNumber: seq,
    };
  }
}

function resolveCheckpointComfyuiParts(
  entry: Record<string, any>,
  entryRoot: string,
  srcPath: string,
  pathsCtx: LibraryPathsContext,
  totalSameVersionFiles: number
): {
  namePart: string;
  authorPart: string;
  versionPart: string;
  modelPart: string;
} {
  const diskMeta = fs.existsSync(entryRoot) ? readModelMetadata(entryRoot) : {};
  const modelMeta: Record<string, any> =
    Object.keys(diskMeta).length > 0
      ? diskMeta
      : entry.metadata && typeof entry.metadata === "object"
        ? entry.metadata
        : {};
  const localEdits = readLocalEdits(entry, pathsCtx);
  const rawModelTitle = String(modelMeta.name || "").trim();

  const effectiveCharName = String(
    localEdits.display_name ||
      entry.name ||
      (rawModelTitle ? extractCharacterName(rawModelTitle) : path.basename(entryRoot))
  ).trim();

  const creator = modelMeta.creator;
  let authorRaw = "";
  if (creator && typeof creator === "object" && !Array.isArray(creator)) {
    authorRaw = String(creator.username || creator.name || "").trim();
  } else if (typeof creator === "string") {
    authorRaw = creator.trim();
  }
  if (!authorRaw) authorRaw = "Unknown";

  let versionRaw = "";
  const srcDir = path.dirname(srcPath);
  const candidateVerDirs = [srcDir, path.dirname(srcDir)];
  for (const dirCandidate of candidateVerDirs) {
    if (!isSubPath(dirCandidate, entryRoot)) continue;
    for (const metaFile of ["VersionMetadata.json", "VersionInfo.json"]) {
      const parsed = readJsonSafe<Record<string, any>>(path.join(dirCandidate, metaFile), {});
      if (typeof parsed.name === "string" && parsed.name.trim()) {
        versionRaw = parsed.name.trim();
        break;
      }
    }
    if (versionRaw) break;
  }

  if (!versionRaw) {
    const archiveIndex = readJsonSafe<Record<string, any>>(
      path.join(entryRoot, "ArchiveIndex.json"),
      {}
    );
    const archiveVersions = Array.isArray(archiveIndex.versions) ? archiveIndex.versions : [];
    for (const v of archiveVersions) {
      if (!v || typeof v !== "object") continue;
      if (typeof v.folder === "string" && v.folder.trim()) {
        const verFolder = path.resolve(entryRoot, v.folder);
        if (isSubPath(srcPath, verFolder) && typeof v.name === "string" && v.name.trim()) {
          versionRaw = v.name.trim();
          break;
        }
      }
      if (v.id !== undefined && srcPath.includes(`[${v.id}]`) && v.name) {
        versionRaw = String(v.name).trim();
        break;
      }
    }
  }

  if (!versionRaw) {
    const parsedSrc = path.parse(srcPath);
    const sidecar = readJsonSafe<Record<string, any>>(
      path.join(parsedSrc.dir, `${parsedSrc.name}.civitai.info`),
      {}
    );
    if (typeof sidecar.name === "string" && sidecar.name.trim()) {
      versionRaw = sidecar.name.trim();
    }
  }

  if (!versionRaw && Array.isArray(modelMeta.modelVersions)) {
    const srcBase = path.basename(srcPath).toLowerCase();
    const matchedVer = modelMeta.modelVersions.find(
      (mv: any) =>
        mv &&
        typeof mv === "object" &&
        Array.isArray(mv.files) &&
        mv.files.some((f: any) => path.basename(String(f?.name || "")).toLowerCase() === srcBase)
    );
    if (matchedVer?.name) {
      versionRaw = String(matchedVer.name).trim();
    } else if (modelMeta.modelVersions[0]?.name) {
      versionRaw = String(modelMeta.modelVersions[0].name).trim();
    }
  }

  if (!versionRaw) {
    const parentName = path.basename(path.dirname(srcPath));
    const grandParentName = path.basename(path.dirname(path.dirname(srcPath)));
    const folderCandidate = parentName.toLowerCase() === "files" ? grandParentName : parentName;
    if (
      folderCandidate &&
      folderCandidate !== path.basename(entryRoot) &&
      folderCandidate.toLowerCase() !== "versions"
    ) {
      versionRaw = folderCandidate.replace(/\s*\[\d+\]$/, "").trim();
    }
  }
  if (!versionRaw) versionRaw = "v1.0";

  const srcStem = path.basename(srcPath, path.extname(srcPath));
  let modelRaw = rawModelTitle || srcStem || effectiveCharName;
  if (totalSameVersionFiles > 1 && rawModelTitle && srcStem) {
    modelRaw = `${rawModelTitle} (${srcStem})`;
  }

  return {
    namePart: safeName(effectiveCharName, 45),
    authorPart: safeName(authorRaw, 30),
    versionPart: safeName(versionRaw, 30),
    modelPart: safeName(modelRaw, 55),
  };
}

function collectSafetensorsForEntry(
  entry: Record<string, any>,
  versionId?: string | number | null
): { entryRoot: string; files: string[] } {
  const entryRoot = path.resolve(resolveEntryStoragePath(entry, DOWNLOADS));
  const candidates = checkpointPathsForEntry(entry, DOWNLOADS);
  const files: string[] = [];

  for (const candidate of candidates) {
    try {
      const resolved = fs.realpathSync(candidate);
      if (!isSubPath(resolved, entryRoot)) continue;
      if (!fs.statSync(resolved).isFile()) continue;
      if (!CHECKPOINT_EXTENSIONS.has(path.extname(resolved).toLowerCase())) continue;
      if (path.extname(resolved).toLowerCase() !== ".safetensors") continue;
      if (
        versionId !== undefined &&
        versionId !== null &&
        String(versionId).trim() !== "" &&
        !resolved.split(path.sep).some((part) => part.includes(`[${versionId}]`))
      ) {
        continue;
      }
      files.push(resolved);
    } catch {
      continue;
    }
  }
  return { entryRoot, files };
}

export function copySafetensorsToFolder(
  entryId: string,
  destinationInput: string,
  versionId?: string | number | null
): Record<string, any> {
  const match = findLibraryEntry(entryId);
  if (!match) {
    throw new Error("The selected LoRA entry was not found in the library.");
  }
  const destRaw = String(destinationInput || "").trim().replace(/^["']+|["']+$/g, "").trim();
  if (!destRaw) {
    throw new Error("Choose a ComfyUI LoRA destination folder in Settings first.");
  }
  const destDir = path.resolve(expandUser(destRaw));
  if (!fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) {
    throw new Error(`Destination folder does not exist: ${destDir}`);
  }

  const { entryRoot, files: filesToCopy } = collectSafetensorsForEntry(
    match.character,
    versionId
  );

  if (filesToCopy.length === 0) {
    throw new Error(
      "No local .safetensors files were found for this LoRA. Enable model weight downloads in Settings and repair/re-download if needed."
    );
  }

  const pathsCtx = getPathsContext();
  const state = scanComfyuiNumberingState(destDir);
  const copied: string[] = [];

  for (const src of filesToCopy) {
    const ext = path.extname(src) || ".safetensors";
    const parts = resolveCheckpointComfyuiParts(
      match.character,
      entryRoot,
      src,
      pathsCtx,
      filesToCopy.length
    );
    const baseStructure = `${parts.namePart} - ${parts.authorPart} - ${parts.versionPart} - ${parts.modelPart}`;
    const allocation = allocateSequentialComfyuiFilename(destDir, baseStructure, ext, state);
    if (!isSubPath(allocation.destPath, destDir)) continue;
    fs.copyFileSync(src, allocation.destPath);
    copied.push(allocation.fileName);
  }

  const library = readLibrary();
  const libMatch = (library.anime || [])
    .flatMap((a: any) => a.characters || [])
    .find((c: any) => String(c.id || "") === String(match.character.id || ""));
  if (libMatch) {
    const key = canonicalPath(destDir);
    libMatch.comfyui_copies ??= {};
    const existingList = Array.isArray(libMatch.comfyui_copies[key])
      ? libMatch.comfyui_copies[key]
      : [];
    libMatch.comfyui_copies[key] = Array.from(new Set([...existingList, ...copied]));
    writeLibrary(library);
  }

  return {
    success: true,
    message: `Copied ${copied.length} .safetensors file(s) to ComfyUI.`,
    copied,
    destination: destDir,
  };
}

export function copyBulkSafetensorsToFolder(
  entryIdsInput: unknown,
  destinationInput?: string | null
): Record<string, any> {
  const ids = Array.isArray(entryIdsInput)
    ? Array.from(new Set(entryIdsInput.map((v) => String(v || "").trim()).filter(Boolean)))
    : [];
  if (ids.length === 0) {
    throw new Error("Select at least one LoRA to copy to ComfyUI.");
  }

  const settings = readSettings();
  const destRaw = String(destinationInput || settings.comfyui_lora_directory || "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
  if (!destRaw) {
    throw new Error("Choose a ComfyUI LoRA destination folder in Settings first.");
  }
  const destDir = path.resolve(expandUser(destRaw));
  if (!fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) {
    throw new Error(`Destination folder does not exist: ${destDir}`);
  }

  const library = readLibrary();
  ensureLibraryEntryIds(library);
  const pathsCtx = getPathsContext();
  const key = canonicalPath(destDir);
  const state = scanComfyuiNumberingState(destDir);

  const entryMap = new Map<string, Record<string, any>>();
  for (const anime of library.anime || []) {
    for (const c of anime.characters || []) {
      if (c && typeof c === "object") {
        if (c.id) entryMap.set(String(c.id), c);
        if (c.folder) entryMap.set(String(c.folder), c);
      }
    }
  }

  const copied: string[] = [];
  const copiedByEntry: Array<{ entry_id: string; name: string; files: string[] }> = [];
  const skipped: Array<{ entry_id: string; name: string; reason: string }> = [];

  for (const entryId of ids) {
    const entry = entryMap.get(entryId);
    if (!entry) {
      skipped.push({ entry_id: entryId, name: entryId, reason: "Library entry not found." });
      continue;
    }

    let collected: { entryRoot: string; files: string[] };
    try {
      collected = collectSafetensorsForEntry(entry, null);
    } catch (err: any) {
      skipped.push({
        entry_id: String(entry.id || entryId),
        name: String(entry.name || entryId),
        reason: err?.message || "Archive folder missing.",
      });
      continue;
    }

    if (collected.files.length === 0) {
      skipped.push({
        entry_id: String(entry.id || entryId),
        name: String(entry.name || entryId),
        reason: "No local .safetensors files stored.",
      });
      continue;
    }

    const entryCopied: string[] = [];
    for (const src of collected.files) {
      const ext = path.extname(src) || ".safetensors";
      const parts = resolveCheckpointComfyuiParts(
        entry,
        collected.entryRoot,
        src,
        pathsCtx,
        collected.files.length
      );
      const baseStructure = `${parts.namePart} - ${parts.authorPart} - ${parts.versionPart} - ${parts.modelPart}`;
      const allocation = allocateSequentialComfyuiFilename(destDir, baseStructure, ext, state);
      if (!isSubPath(allocation.destPath, destDir)) continue;
      fs.copyFileSync(src, allocation.destPath);
      copied.push(allocation.fileName);
      entryCopied.push(allocation.fileName);
    }

    if (entryCopied.length > 0) {
      entry.comfyui_copies ??= {};
      const existingList = Array.isArray(entry.comfyui_copies[key])
        ? entry.comfyui_copies[key]
        : [];
      entry.comfyui_copies[key] = Array.from(new Set([...existingList, ...entryCopied]));
      copiedByEntry.push({
        entry_id: String(entry.id || entryId),
        name: String(entry.name || entryId),
        files: entryCopied,
      });
    }
  }

  if (copied.length > 0) {
    writeLibrary(library);
  } else {
    throw new Error(
      skipped[0]?.reason || "No local .safetensors files were found across the selected LoRAs."
    );
  }

  return {
    success: true,
    message: `Copied ${copied.length} .safetensors file(s) from ${copiedByEntry.length} LoRA(s) to ComfyUI.`,
    copied,
    copied_entries: copiedByEntry,
    skipped,
    destination: destDir,
  };
}

export function removeSafetensorsFromComfyui(
  entryId: string,
  destinationInput: string
): Record<string, any> {
  const match = findLibraryEntry(entryId);
  if (!match) {
    throw new Error("The selected LoRA entry was not found in the library.");
  }
  const destRaw = String(destinationInput || "").trim().replace(/^["']+|["']+$/g, "").trim();
  if (!destRaw) {
    throw new Error("Choose a ComfyUI LoRA folder in Settings first.");
  }
  const destDir = path.resolve(expandUser(destRaw));
  if (!fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) {
    throw new Error(`Destination folder does not exist: ${destDir}`);
  }

  const key = canonicalPath(destDir);
  const trackedNames: string[] = Array.isArray(match.character.comfyui_copies?.[key])
    ? match.character.comfyui_copies[key]
    : [];
  const sourceNames = checkpointPathsForEntry(match.character, DOWNLOADS)
    .filter((p) => path.extname(p).toLowerCase() === ".safetensors")
    .map((p) => path.basename(p));
  const candidateNames = Array.from(new Set([...trackedNames, ...sourceNames]));

  if (candidateNames.length === 0) {
    throw new Error("No copied .safetensors files are tracked for this LoRA.");
  }

  const removed: string[] = [];
  const missing: string[] = [];

  for (const name of candidateNames) {
    const safeBase = path.basename(String(name));
    const target = path.resolve(destDir, safeBase);
    if (!isSubPath(target, destDir) || target === destDir) continue;
    if (fs.existsSync(target) && fs.statSync(target).isFile()) {
      fs.unlinkSync(target);
      removed.push(safeBase);
    } else {
      missing.push(safeBase);
    }
  }

  const library = readLibrary();
  const libMatch = (library.anime || [])
    .flatMap((a: any) => a.characters || [])
    .find((c: any) => String(c.id || "") === String(match.character.id || ""));
  if (libMatch?.comfyui_copies && key in libMatch.comfyui_copies) {
    delete libMatch.comfyui_copies[key];
    writeLibrary(library);
  }

  return {
    success: true,
    message:
      removed.length > 0
        ? `Removed ${removed.length} file(s) from ComfyUI.`
        : "No matching files were present in the ComfyUI folder.",
    removed,
    missing,
    destination: destDir,
  };
}

export function restoreCharacter(folderName: string, animeName: string): Record<string, any> {
  if (!animeName || !animeName.trim()) {
    throw new Error("Select an anime category.");
  }
  const target = validateArchiveFolder(folderName);
  const library = readLibrary();
  ensureLibraryEntryIds(library);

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
  const characterName = extractCharacterName(rawName, {
    franchise: animeEntry.name,
    tags: Array.isArray(metadata.tags) ? metadata.tags : [],
  });

  const usedIds = new Set<string>();
  for (const cat of library.anime || []) {
    for (const c of cat.characters || []) {
      if (c?.id) usedIds.add(String(c.id));
    }
  }
  const entryId = makeEntryId(`${animeEntry.name}:${folderName}:${metadata.id || ""}`, usedIds);
  const checkpointFiles = recursiveCheckpointFiles(target).map((item) =>
    path.relative(target, item).split(path.sep).join("/")
  );

  const entry: Record<string, any> = {
    id: entryId,
    name: characterName,
    folder: folderName,
    storage_path: path.resolve(target),
    storage_type: "managed",
    civitai_model_id: metadata.id ?? null,
    checkpoint_files: checkpointFiles,
    page_cache: true,
  };

  renderEntryOfflinePages(entry, true);

  animeEntry.characters ??= [];
  animeEntry.characters.push(entry);

  writeLibrary(library);
  generateLibrary();

  return {
    success: true,
    character: characterName,
    anime: animeEntry.name,
  };
}

export function deleteCharacterForever(folderName: string): Record<string, any> {
  const target = validateArchiveFolder(folderName);
  const metadata = JSON.parse(fs.readFileSync(path.join(target, "Metadata.json"), "utf-8"));
  const rawName = String(metadata.name || path.basename(target));
  const characterName = extractCharacterName(rawName, {
    tags: Array.isArray(metadata.tags) ? metadata.tags : [],
  });

  const library = readLibrary();
  const deletedIds: string[] = [];
  for (const category of library.anime || []) {
    const remaining: any[] = [];
    for (const item of category.characters || []) {
      if (item.folder === folderName) {
        if (item.id) deletedIds.push(String(item.id));
      } else {
        remaining.push(item);
      }
    }
    category.characters = remaining;
  }

  fs.rmSync(target, { recursive: true, force: true });
  for (const id of deletedIds) {
    fs.rmSync(path.join(PAGE_CACHE_PATH, id), { recursive: true, force: true });
  }

  writeLibrary(library);
  generateLibrary();

  return {
    success: true,
    character: characterName,
    permanently_deleted: true,
  };
}

export function getLibraryViewData(): LibraryViewData {
  return buildLibraryViewData(getPathsContext(), readSettings());
}

export function getLoraDetailViewData(entryId: string): LoraDetailViewData | null {
  const match = findLibraryEntry(entryId);
  if (!match) return null;
  return buildLoraDetailViewData(
    match.character,
    match.animeEntry,
    getPathsContext(),
    readSettings()
  );
}

export function getManageViewData(): ManageViewData {
  return buildManageViewData(getPathsContext(), readSettings());
}

export function updateLoraMetadata(
  entryId: string,
  payload: {
    name?: string | null;
    anime?: string | null;
    franchise_type?: string | null;
    custom_trigger_words?: unknown;
    custom_tags?: unknown;
    custom_notes?: string | null;
  }
): Record<string, any> {
  const res = updateLoraMetadataAction(entryId, payload, getPathsContext());
  generateLibrary();
  return res;
}

export async function importFromCivitaiJson(params: {
  json_text: string;
  anime: string;
  franchise_type?: string | null;
  character_name?: string | null;
}): Promise<Record<string, any>> {
  const res = await importFromCivitaiJsonAction(
    params,
    getPathsContext(),
    readSettings(),
    extractCharacterName
  );
  generateLibrary();
  return res;
}

export function importUploadedFiles(params: {
  files: UploadedMemoryFile[];
  relativePaths?: string[];
  anime: string;
  franchise_type?: string | null;
  character_name?: string | null;
}): Record<string, any> {
  const res = importUploadedFilesAction(
    params,
    getPathsContext(),
    extractCharacterName
  );
  generateLibrary();
  return res;
}

export async function exportLoraArchiveZip(
  entryId: string,
  res: Response,
  requestedFilename?: string
): Promise<void> {
  const match = findLibraryEntry(entryId);
  if (!match) {
    throw new Error("The requested LoRA archive was not found.");
  }
  await streamLoraArchiveZip(match.character, getPathsContext(), res, requestedFilename);
}

export async function exportLoraArchiveZipToFolder(
  entryId: string,
  destinationDir: string,
  requestedFilename?: string
): Promise<{ success: boolean; path: string; filename: string; size: number }> {
  const match = findLibraryEntry(entryId);
  if (!match) {
    throw new Error("The requested LoRA archive was not found.");
  }
  const res = await exportLoraArchiveZipToFile(
    match.character,
    getPathsContext(),
    destinationDir,
    requestedFilename
  );
  return { success: true, ...res };
}

export interface CharacterNameCheckItem {
  entry_id: string;
  franchise: string;
  current_name: string;
  proposed_name: string | null;
  model_name: string | null;
  civitai_model_id: string | null;
  civitai_url: string | null;
  source: "local_metadata" | "civitai_cache" | "civitai_api" | "none";
  status: "needs_update" | "already_clean" | "skipped_no_civitai" | "error";
  needs_update: boolean;
  reason: string;
}

interface CachedCivitaiModelNameEntry {
  id: number;
  name: string;
  creator?: string;
  baseModel?: string;
  type?: string;
  description?: string;
  tags: string[];
  trainedWords: string[];
  fetched_at: string;
}

const RECENT_SEARCH_CREATORS = new Set<string>();
const CREATOR_API_CACHE = new Map<
  string,
  { ts: number; items: Array<{ username: string; modelCount?: number }> }
>();

function rememberCreatorsFromModels(names: Array<unknown>): void {
  for (const raw of names) {
    const cleaned = String(raw || "").trim();
    if (!cleaned || ["Unknown", "Unknown Creator", "Local Upload"].includes(cleaned)) continue;
    RECENT_SEARCH_CREATORS.add(cleaned);
    if (RECENT_SEARCH_CREATORS.size > 400) {
      const oldest = RECENT_SEARCH_CREATORS.values().next().value;
      if (oldest) RECENT_SEARCH_CREATORS.delete(oldest);
    }
  }
}

function parsePositiveCivitaiModelId(raw: unknown): string | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? String(Math.trunc(raw)) : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number.parseInt(trimmed, 10);
      return Number.isFinite(n) && n > 0 ? String(n) : null;
    }
    const urlMatch = trimmed.match(/civitai\.(?:com|red)\/models\/(\d+)/i);
    if (urlMatch) {
      return urlMatch[1];
    }
  }
  return null;
}

function extractCivitaiLinkFromSidecarsAndFiles(root: string): {
  modelId: string | null;
  civitaiUrl: string | null;
  sidecarMeta: Record<string, any>;
} {
  let modelId: string | null = null;
  let civitaiUrl: string | null = null;
  const sidecarMeta: Record<string, any> = {};

  if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return { modelId, civitaiUrl, sidecarMeta };
  }

  for (const jsonName of ["WebpageMetadata.json", "ArchiveIndex.json"]) {
    const payload = readJsonSafe<Record<string, any>>(path.join(root, jsonName), {});
    if (!modelId) {
      modelId =
        parsePositiveCivitaiModelId(payload.model_id) ||
        parsePositiveCivitaiModelId(payload.modelId) ||
        parsePositiveCivitaiModelId(payload.id) ||
        parsePositiveCivitaiModelId(payload.url) ||
        parsePositiveCivitaiModelId(payload.page_url);
    }
    if (!civitaiUrl) {
      const candUrl = String(payload.page_url || payload.url || "").trim();
      if (/civitai\.(?:com|red)\/models\/\d+/i.test(candUrl)) {
        civitaiUrl = candUrl;
      }
    }
    if (!sidecarMeta.name && typeof payload.name === "string" && payload.name.trim()) {
      sidecarMeta.name = payload.name.trim();
    }
  }

  // Scan top-level *.civitai.info and *.url files
  try {
    for (const dirent of fs.readdirSync(root, { withFileTypes: true })) {
      if (!dirent.isFile()) continue;
      const lower = dirent.name.toLowerCase();
      const fullPath = path.join(root, dirent.name);
      if (lower.endsWith(".civitai.info")) {
        const parsed = readJsonSafe<Record<string, any>>(fullPath, {});
        if (!modelId) {
          modelId =
            parsePositiveCivitaiModelId(parsed.modelId) ||
            parsePositiveCivitaiModelId(parsed.model_id) ||
            parsePositiveCivitaiModelId(parsed.id);
        }
        if (!sidecarMeta.name) {
          const candName = parsed.model?.name || parsed.name;
          if (typeof candName === "string" && candName.trim()) {
            sidecarMeta.name = candName.trim();
          }
        }
        if (!Array.isArray(sidecarMeta.tags) && Array.isArray(parsed.model?.tags)) {
          sidecarMeta.tags = parsed.model.tags;
        }
        if (!Array.isArray(sidecarMeta.trainedWords) && Array.isArray(parsed.trainedWords)) {
          sidecarMeta.trainedWords = parsed.trainedWords;
        }
      } else if (lower.endsWith(".url") || lower.endsWith(".txt")) {
        if (lower.endsWith(".txt") && lower !== "civitai.txt" && lower !== "url.txt") continue;
        try {
          const text = fs.readFileSync(fullPath, "utf-8").slice(0, 4096);
          const urlMatch = text.match(/https?:\/\/(?:www\.)?civitai\.(?:com|red)\/models\/(\d+)[^\s"'>)]*/i);
          if (urlMatch) {
            if (!modelId) modelId = urlMatch[1];
            if (!civitaiUrl) civitaiUrl = urlMatch[0];
          }
        } catch {
          // ignore unreadable shortcut
        }
      }
    }
  } catch {
    // ignore
  }

  return { modelId, civitaiUrl, sidecarMeta };
}

export async function checkCharacterNames(options?: {
  refresh_remote?: boolean;
  entry_ids?: string[] | null;
}): Promise<{
  success: boolean;
  checked_count: number;
  needs_update_count: number;
  already_clean_count: number;
  skipped_count: number;
  error_count: number;
  items: CharacterNameCheckItem[];
}> {
  const refreshRemote = Boolean(options?.refresh_remote);
  const requestedIds =
    Array.isArray(options?.entry_ids) && options.entry_ids.length > 0
      ? new Set(options.entry_ids.map((id) => String(id).trim()).filter(Boolean))
      : null;

  const library = readLibrary();
  const idsUpdated = ensureLibraryEntryIds(library);
  if (idsUpdated) {
    writeLibrary(library);
  }

  const settings = readSettings();
  const siteRoot = matureContentEnabled(settings) ? "https://civitai.red" : "https://civitai.com";
  const proxyUrl = String(settings.proxy_url || process.env.CIVITAI_PROXY_URL || "").trim() || null;
  let apiInstance: CivitaiAPI | null = null;
  const getApi = () => {
    if (!apiInstance) {
      apiInstance = new CivitaiAPI(settings.api_key, matureContentEnabled(settings), proxyUrl);
    }
    return apiInstance;
  };

  const pathsCtx = getPathsContext();
  const knownFranchises = knownFranchiseNameTerms();
  const modelCache = readJsonSafe<Record<string, CachedCivitaiModelNameEntry>>(
    CIVITAI_MODEL_NAME_CACHE_PATH,
    {}
  );
  let cacheDirty = false;
  const inFlightRequests = new Map<string, Promise<any>>();

  const fetchCivitaiModelCached = async (modelId: string): Promise<any> => {
    if (!inFlightRequests.has(modelId)) {
      inFlightRequests.set(
        modelId,
        getApi()
          .getModel(Number(modelId))
          .then((model) => {
            if (model && typeof model === "object" && model.name) {
              const trainedWords = Array.isArray(model.modelVersions)
                ? model.modelVersions.flatMap((v: any) =>
                    Array.isArray(v?.trainedWords) ? v.trainedWords.map(String) : []
                  )
                : [];
              const creatorName =
                model.creator && typeof model.creator === "object"
                  ? String(model.creator.username || "").trim()
                  : "";
              if (creatorName) rememberCreatorsFromModels([creatorName]);
              modelCache[modelId] = {
                id: Number(model.id || modelId),
                name: String(model.name),
                creator: creatorName || undefined,
                baseModel:
                  Array.isArray(model.modelVersions) && model.modelVersions[0]?.baseModel
                    ? String(model.modelVersions[0].baseModel).trim()
                    : undefined,
                type: typeof model.type === "string" ? model.type : undefined,
                description:
                  typeof model.description === "string"
                    ? model.description.slice(0, 1500)
                    : undefined,
                tags: Array.isArray(model.tags) ? model.tags.map(String) : [],
                trainedWords,
                fetched_at: new Date().toISOString(),
              };
              cacheDirty = true;
            }
            return model;
          })
      );
    }
    return inFlightRequests.get(modelId)!;
  };

  const items: CharacterNameCheckItem[] = [];

  for (const animeEntry of library.anime || []) {
    if (!animeEntry || typeof animeEntry !== "object") continue;
    const franchiseName = String(animeEntry.name || "Uncategorized");

    for (const entry of animeEntry.characters || []) {
      if (!entry || typeof entry !== "object") continue;
      const entryId = String(entry.id || entry.folder || "");
      if (!entryId) continue;
      if (requestedIds && !requestedIds.has(entryId)) continue;

      const localEdits = readLocalEdits(entry, pathsCtx);
      const currentName = String(
        localEdits.display_name || entry.name || entry.folder || entryId
      ).trim();

      let root = "";
      try {
        root = resolveEntryStoragePath(entry, DOWNLOADS);
      } catch {
        root = "";
      }

      const diskMeta = root && fs.existsSync(root) ? readModelMetadata(root) : {};
      const entryMeta =
        entry.metadata && typeof entry.metadata === "object" && !Array.isArray(entry.metadata)
          ? entry.metadata
          : {};
      const { modelId: sidecarId, civitaiUrl: sidecarUrl, sidecarMeta } =
        extractCivitaiLinkFromSidecarsAndFiles(root);

      const resolvedModelId =
        parsePositiveCivitaiModelId(entry.civitai_model_id) ||
        parsePositiveCivitaiModelId(entry.model_id) ||
        parsePositiveCivitaiModelId(entry.civitai_url) ||
        parsePositiveCivitaiModelId(diskMeta.id ?? diskMeta.modelId ?? diskMeta.model_id) ||
        parsePositiveCivitaiModelId(entryMeta.id ?? entryMeta.modelId ?? entryMeta.model_id) ||
        sidecarId;

      if (!resolvedModelId) {
        items.push({
          entry_id: entryId,
          franchise: franchiseName,
          current_name: currentName,
          proposed_name: null,
          model_name: null,
          civitai_model_id: null,
          civitai_url: null,
          source: "none",
          status: "skipped_no_civitai",
          needs_update: false,
          reason: "No usable Civitai link or model ID found; skipped without guessing.",
        });
        continue;
      }

      const civitaiUrl = sidecarUrl || `${siteRoot}/models/${resolvedModelId}`;

      // Reuse local/cached Civitai info when available unless refresh_remote requested
      const localTitleCandidate = String(
        diskMeta.name || entryMeta.name || sidecarMeta.name || ""
      ).trim();
      const localTagsCandidate: string[] = Array.isArray(diskMeta.tags)
        ? diskMeta.tags.map(String)
        : Array.isArray(entryMeta.tags)
          ? entryMeta.tags.map(String)
          : Array.isArray(sidecarMeta.tags)
            ? sidecarMeta.tags.map(String)
            : [];
      const localTrainedWords: string[] = Array.isArray(diskMeta.modelVersions)
        ? diskMeta.modelVersions.flatMap((v: any) =>
            Array.isArray(v?.trainedWords) ? v.trainedWords.map(String) : []
          )
        : Array.isArray(sidecarMeta.trainedWords)
          ? sidecarMeta.trainedWords.map(String)
          : [];

      const cachedApiRecord = modelCache[resolvedModelId];

      let rawModelName = "";
      let modelTags: string[] = localTagsCandidate;
      let trainedWords: string[] = localTrainedWords;
      let source: CharacterNameCheckItem["source"] = "local_metadata";

      if (!refreshRemote && localTitleCandidate) {
        rawModelName = localTitleCandidate;
        source = "local_metadata";
      } else if (!refreshRemote && cachedApiRecord?.name) {
        rawModelName = cachedApiRecord.name;
        modelTags = cachedApiRecord.tags || localTagsCandidate;
        trainedWords = cachedApiRecord.trainedWords || localTrainedWords;
        source = "civitai_cache";
      } else {
        try {
          const remoteModel = await fetchCivitaiModelCached(resolvedModelId);
          if (remoteModel && typeof remoteModel === "object" && remoteModel.name) {
            rawModelName = String(remoteModel.name).trim();
            modelTags = Array.isArray(remoteModel.tags)
              ? remoteModel.tags.map(String)
              : localTagsCandidate;
            trainedWords = Array.isArray(remoteModel.modelVersions)
              ? remoteModel.modelVersions.flatMap((v: any) =>
                  Array.isArray(v?.trainedWords) ? v.trainedWords.map(String) : []
                )
              : localTrainedWords;
            source = "civitai_api";
          } else {
            throw new Error("Civitai returned no model title.");
          }
        } catch (err: any) {
          if (localTitleCandidate) {
            rawModelName = localTitleCandidate;
            source = "local_metadata";
          } else if (cachedApiRecord?.name) {
            rawModelName = cachedApiRecord.name;
            modelTags = cachedApiRecord.tags || localTagsCandidate;
            trainedWords = cachedApiRecord.trainedWords || localTrainedWords;
            source = "civitai_cache";
          } else {
            items.push({
              entry_id: entryId,
              franchise: franchiseName,
              current_name: currentName,
              proposed_name: null,
              model_name: null,
              civitai_model_id: resolvedModelId,
              civitai_url: civitaiUrl,
              source: "none",
              status: "error",
              needs_update: false,
              reason: err?.message || "Could not retrieve model info from Civitai.",
            });
            continue;
          }
        }
      }

      const proposedName = extractCharacterNameSmart(rawModelName, {
        knownFranchises,
        franchise: franchiseName,
        tags: modelTags,
        trainedWords,
      });

      if (!proposedName || proposedName === "Unknown Character") {
        items.push({
          entry_id: entryId,
          franchise: franchiseName,
          current_name: currentName,
          proposed_name: null,
          model_name: rawModelName,
          civitai_model_id: resolvedModelId,
          civitai_url: civitaiUrl,
          source,
          status: "skipped_no_civitai",
          needs_update: false,
          reason: "Could not extract a clearer character name from Civitai metadata.",
        });
        continue;
      }

      const needsUpdate = currentName !== proposedName;
      items.push({
        entry_id: entryId,
        franchise: franchiseName,
        current_name: currentName,
        proposed_name: proposedName,
        model_name: rawModelName,
        civitai_model_id: resolvedModelId,
        civitai_url: civitaiUrl,
        source,
        status: needsUpdate ? "needs_update" : "already_clean",
        needs_update: needsUpdate,
        reason: needsUpdate
          ? `Extracted "${proposedName}" from Civitai model title "${rawModelName}".`
          : "Current character name matches the normalized Civitai name.",
      });
    }
  }

  if (cacheDirty) {
    writeJsonAtomic(CIVITAI_MODEL_NAME_CACHE_PATH, modelCache, 2);
  }

  return {
    success: true,
    checked_count: items.length,
    needs_update_count: items.filter((i) => i.status === "needs_update").length,
    already_clean_count: items.filter((i) => i.status === "already_clean").length,
    skipped_count: items.filter((i) => i.status === "skipped_no_civitai").length,
    error_count: items.filter((i) => i.status === "error").length,
    items,
  };
}

export function applyCharacterNameUpdates(updatesInput: unknown): {
  success: boolean;
  updated_count: number;
  updated: Array<{ entry_id: string; previous_name: string; name: string }>;
  errors: Array<{ entry_id: string; error: string }>;
} {
  if (!Array.isArray(updatesInput) || updatesInput.length === 0) {
    throw new Error("Select at least one character name update to apply.");
  }

  const pathsCtx = getPathsContext();
  const updated: Array<{ entry_id: string; previous_name: string; name: string }> = [];
  const errors: Array<{ entry_id: string; error: string }> = [];

  for (const item of updatesInput) {
    if (!item || typeof item !== "object") continue;
    const entryId = String((item as any).entry_id || "").trim();
    const proposed = String((item as any).name || "").trim();
    if (!entryId || !proposed) {
      if (entryId) {
        errors.push({ entry_id: entryId, error: "Character name cannot be empty." });
      }
      continue;
    }

    const match = findLibraryEntry(entryId);
    if (!match) {
      errors.push({ entry_id: entryId, error: "Library entry not found." });
      continue;
    }

    const prevEdits = readLocalEdits(match.character, pathsCtx);
    const prevName = String(
      prevEdits.display_name || match.character.name || match.character.folder || entryId
    ).trim();

    try {
      // Update ONLY display name (LocalEdits + entry.name); category, files, download status untouched
      updateLoraMetadataAction(entryId, { name: proposed }, pathsCtx);
      updated.push({ entry_id: entryId, previous_name: prevName, name: proposed });
    } catch (err: any) {
      errors.push({ entry_id: entryId, error: err?.message || String(err) });
    }
  }

  if (updated.length > 0) {
    generateLibrary();
  } else if (errors.length > 0) {
    throw new Error(errors[0].error);
  }

  return {
    success: true,
    updated_count: updated.length,
    updated,
    errors,
  };
}

function findLibraryDuplicateByModelId(
  library: { anime: any[] },
  modelId: string | number
): { entry_id: string; name: string; franchise: string; url: string } | null {
  const targetId = String(modelId || "").trim();
  if (!targetId) return null;
  for (const anime of library.anime || []) {
    if (!anime || typeof anime !== "object") continue;
    const fName = String(anime.name || "Uncategorized");
    for (const c of anime.characters || []) {
      if (!c || typeof c !== "object") continue;
      let matched = false;
      const directId =
        c.civitai_model_id ??
        c.model_id ??
        c.metadata?.civitai_model_id ??
        c.metadata?.model_id ??
        c.metadata?.id;
      if (directId !== undefined && directId !== null && String(directId).trim() === targetId) {
        matched = true;
      } else {
        const entrySource = String(c.source || c.metadata?.source || "").trim();
        if (entrySource) {
          try {
            if (String(CivitaiAPI.parseModelUrl(entrySource).modelId) === targetId) {
              matched = true;
            }
          } catch {
            // ignore non-civitai source URLs
          }
        }
      }
      if (!matched) {
        try {
          const root = resolveEntryStoragePath(c, DOWNLOADS);
          const diskMeta = readModelMetadata(root);
          const diskId = diskMeta?.id ?? diskMeta?.civitai_model_id ?? diskMeta?.model_id;
          if (diskId !== undefined && diskId !== null && String(diskId).trim() === targetId) {
            matched = true;
          } else if (diskMeta?.source) {
            try {
              if (String(CivitaiAPI.parseModelUrl(String(diskMeta.source)).modelId) === targetId) {
                matched = true;
              }
            } catch {
              // ignore non-civitai source URLs
            }
          }
        } catch {
          // ignore unreadable entry path
        }
      }
      if (matched) {
        const entryId = String(c.id || c.folder || "");
        return {
          entry_id: entryId,
          name: String(c.name || c.folder || targetId),
          franchise: fName,
          url: `/lora/${encodeURIComponent(entryId)}`,
        };
      }
    }
  }
  return null;
}

function findActiveJobForModel(
  modelId: string | number | null,
  normalizedUrl?: string | null
): { job_id: string; status: string; model_name?: string | null } | null {
  const activeStatuses = new Set(["queued", "running", "paused", "cancelling"]);
  const targetId = modelId !== null && modelId !== undefined ? String(modelId).trim() : "";
  const targetUrl = normalizedUrl ? String(normalizedUrl).trim().toLowerCase() : "";

  for (const job of DOWNLOAD_JOBS.list()) {
    if (!activeStatuses.has(job.status)) continue;
    const jobModelId = job.civitai_model_id ? String(job.civitai_model_id).trim() : "";
    if (targetId && jobModelId && jobModelId === targetId) {
      return { job_id: job.job_id, status: job.status, model_name: job.model_name || null };
    }
    if (targetUrl && job.source_url) {
      const jobUrlNorm = String(job.source_url).trim().toLowerCase();
      if (jobUrlNorm === targetUrl) {
        return { job_id: job.job_id, status: job.status, model_name: job.model_name || null };
      }
      try {
        const parsedJob = CivitaiAPI.parseModelUrl(job.source_url);
        if (targetId && String(parsedJob.modelId) === targetId) {
          return { job_id: job.job_id, status: job.status, model_name: job.model_name || null };
        }
      } catch {
        // ignore unparseable url
      }
    }
  }
  return null;
}

export async function resolveCivitaiMetadata(input: {
  url?: string | null;
  model?: Record<string, any> | null;
  fallback_title?: string | null;
  fetch_remote?: boolean;
}): Promise<Record<string, any>> {
  const rawUrl = String(input?.url || "").trim();
  const providedModel =
    input?.model && typeof input.model === "object" && !Array.isArray(input.model)
      ? input.model
      : null;

  let modelId: number | null = null;
  let versionId: number | null = null;
  let canonicalUrl = rawUrl;

  if (rawUrl) {
    const parsed = CivitaiAPI.parseModelUrl(rawUrl);
    modelId = parsed.modelId;
    versionId = parsed.versionId;
  } else if (providedModel?.id !== undefined && providedModel?.id !== null) {
    const parsedNum = Number(providedModel.id);
    if (Number.isFinite(parsedNum) && parsedNum > 0) {
      modelId = Math.trunc(parsedNum);
    }
  }

  const settings = readSettings();
  const siteRoot = matureContentEnabled(settings) ? "https://civitai.red" : "https://civitai.com";
  if (!canonicalUrl && modelId) {
    canonicalUrl = `${siteRoot}/models/${modelId}${versionId ? `?modelVersionId=${versionId}` : ""}`;
  }

  const library = readLibrary();
  const catalog = loadCatalog(
    CATALOG_PATH,
    CATALOG_SEED_PATH,
    (library.anime || []).map((item: any) => item?.name)
  );
  const catalogIndex = buildCatalogRecognitionIndex(catalog);
  const alreadyInLibrary = modelId ? findLibraryDuplicateByModelId(library, modelId) : null;
  const alreadyQueuedJob = findActiveJobForModel(modelId, canonicalUrl);

  let effectiveModel: Record<string, any> | null = providedModel;
  let source: "payload" | "civitai_cache" | "civitai_api" | "none" = providedModel ? "payload" : "none";
  let warning: string | null = null;

  const modelCache = readJsonSafe<Record<string, CachedCivitaiModelNameEntry>>(
    CIVITAI_MODEL_NAME_CACHE_PATH,
    {}
  );

  if (!effectiveModel && modelId) {
    const cached = modelCache[String(modelId)];
    if (cached && cached.name) {
      effectiveModel = {
        id: cached.id || modelId,
        name: cached.name,
        creator: cached.creator ? { username: cached.creator } : undefined,
        baseModel: cached.baseModel,
        type: cached.type || "LORA",
        description: cached.description || "",
        tags: cached.tags || [],
        trainedWords: cached.trainedWords || [],
      };
      source = "civitai_cache";
    }
  }

  if (!effectiveModel && modelId && input?.fetch_remote !== false) {
    const proxyUrl = String(settings.proxy_url || process.env.CIVITAI_PROXY_URL || "").trim() || null;
    const api = new CivitaiAPI(settings.api_key, matureContentEnabled(settings), proxyUrl);
    try {
      const remoteModel = await api.getModel(modelId);
      if (remoteModel && typeof remoteModel === "object" && remoteModel.name) {
        effectiveModel = remoteModel;
        source = "civitai_api";
        const creatorName =
          remoteModel.creator && typeof remoteModel.creator === "object"
            ? String(remoteModel.creator.username || "").trim()
            : "";
        if (creatorName) rememberCreatorsFromModels([creatorName]);
        const trainedWords = Array.isArray(remoteModel.modelVersions)
          ? remoteModel.modelVersions.flatMap((v: any) =>
              Array.isArray(v?.trainedWords) ? v.trainedWords.map(String) : []
            )
          : [];
        modelCache[String(modelId)] = {
          id: Number(remoteModel.id || modelId),
          name: String(remoteModel.name),
          creator: creatorName || undefined,
          baseModel:
            Array.isArray(remoteModel.modelVersions) && remoteModel.modelVersions[0]?.baseModel
              ? String(remoteModel.modelVersions[0].baseModel).trim()
              : undefined,
          type: typeof remoteModel.type === "string" ? remoteModel.type : undefined,
          description:
            typeof remoteModel.description === "string"
              ? remoteModel.description.slice(0, 1500)
              : undefined,
          tags: Array.isArray(remoteModel.tags) ? remoteModel.tags.map(String) : [],
          trainedWords,
          fetched_at: new Date().toISOString(),
        };
        writeJsonAtomic(CIVITAI_MODEL_NAME_CACHE_PATH, modelCache, 2);
      }
    } catch (err: any) {
      warning = err?.message || String(err);
    }
  }

  const recognized = resolveCivitaiMetadataFromModel(effectiveModel, catalog, {
    catalogIndex,
    fallbackTitle: input?.fallback_title || null,
    existingFranchiseHint: alreadyInLibrary
      ? {
          franchise: alreadyInLibrary.franchise,
          type:
            catalog.find((c) => c.name.toLowerCase() === alreadyInLibrary.franchise.toLowerCase())
              ?.type || "Anime / Manga",
        }
      : null,
  });

  if (recognized.creator) {
    rememberCreatorsFromModels([recognized.creator]);
  }

  return {
    success: true,
    model_id: modelId,
    version_id: versionId,
    canonical_url: canonicalUrl,
    source,
    warning,
    already_in_library: alreadyInLibrary,
    already_queued_job: alreadyQueuedJob,
    ...recognized,
  };
}

export async function suggestCreators(
  queryInput: unknown,
  options?: { limit?: number; include_remote?: boolean }
): Promise<{
  success: boolean;
  query: string;
  suggestions: Array<{ username: string; source: string; modelCount?: number }>;
}> {
  const query = String(queryInput || "").trim();
  const qLower = query.toLowerCase();
  const limit = Math.max(1, Math.min(Number(options?.limit || 15), 30));

  const combined = new Map<
    string,
    { username: string; source: string; priority: number; modelCount?: number }
  >();
  const addCandidate = (
    rawName: unknown,
    source: string,
    priority: number,
    modelCount?: number
  ) => {
    const cleaned = String(rawName || "").trim();
    if (!cleaned || ["Unknown", "Unknown Creator", "Local Upload"].includes(cleaned)) return;
    if (qLower && !cleaned.toLowerCase().includes(qLower)) return;
    const key = cleaned.toLowerCase();
    const existing = combined.get(key);
    if (!existing) {
      combined.set(key, { username: cleaned, source, priority, modelCount });
    } else if (modelCount !== undefined && existing.modelCount === undefined) {
      existing.modelCount = modelCount;
    }
  };

  // 1. Local library entries (Metadata.json / entry.metadata)
  const library = readLibrary();
  for (const anime of library.anime || []) {
    if (!anime || typeof anime !== "object") continue;
    for (const c of anime.characters || []) {
      if (!c || typeof c !== "object") continue;
      const rawInlineCreator = c.metadata?.creator ?? c.creator;
      let creatorName = String(
        typeof rawInlineCreator === "string" ? rawInlineCreator : rawInlineCreator?.username || ""
      ).trim();
      if (!creatorName) {
        try {
          const root = resolveEntryStoragePath(c, DOWNLOADS);
          const diskMeta = readModelMetadata(root);
          const rawDiskCreator = diskMeta?.creator;
          creatorName = String(
            typeof rawDiskCreator === "string" ? rawDiskCreator : rawDiskCreator?.username || ""
          ).trim();
        } catch {
          creatorName = "";
        }
      }
      addCandidate(creatorName, "Library", 3);
    }
  }

  // 2. Cached model metadata & recently viewed search creators
  for (const recentCreator of RECENT_SEARCH_CREATORS) {
    addCandidate(recentCreator, "Recent search", 2);
  }
  const modelCache = readJsonSafe<Record<string, CachedCivitaiModelNameEntry>>(
    CIVITAI_MODEL_NAME_CACHE_PATH,
    {}
  );
  for (const entry of Object.values(modelCache)) {
    if (entry && entry.creator) {
      addCandidate(entry.creator, "Cached model", 2);
    }
  }

  // 3. Optional remote Civitai creators discovery (cached for 5 minutes, fails gracefully)
  if (options?.include_remote !== false && qLower.length >= 2) {
    const cachedApi = CREATOR_API_CACHE.get(qLower);
    let remoteItems: Array<{ username: string; modelCount?: number }> = [];
    if (cachedApi && Date.now() - cachedApi.ts < 5 * 60 * 1000) {
      remoteItems = cachedApi.items;
    } else {
      try {
        const settings = readSettings();
        const proxyUrl =
          String(settings.proxy_url || process.env.CIVITAI_PROXY_URL || "").trim() || null;
        const api = new CivitaiAPI(settings.api_key, matureContentEnabled(settings), proxyUrl);
        remoteItems = await api.searchCreators(query, 15);
        CREATOR_API_CACHE.set(qLower, { ts: Date.now(), items: remoteItems });
        if (CREATOR_API_CACHE.size > 120) {
          const firstKey = CREATOR_API_CACHE.keys().next().value;
          if (firstKey) CREATOR_API_CACHE.delete(firstKey);
        }
      } catch {
        remoteItems = [];
      }
    }
    for (const item of remoteItems) {
      addCandidate(item.username, "Civitai", 1, item.modelCount);
    }
  }

  const ranked = Array.from(combined.values()).sort((a, b) => {
    const aStarts = qLower && a.username.toLowerCase().startsWith(qLower) ? 1 : 0;
    const bStarts = qLower && b.username.toLowerCase().startsWith(qLower) ? 1 : 0;
    if (aStarts !== bStarts) return bStarts - aStarts;
    if (a.priority !== b.priority) return b.priority - a.priority;
    if ((b.modelCount || 0) !== (a.modelCount || 0)) {
      return (b.modelCount || 0) - (a.modelCount || 0);
    }
    return a.username.toLowerCase().localeCompare(b.username.toLowerCase());
  });

  return {
    success: true,
    query,
    suggestions: ranked.slice(0, limit).map(({ username, source, modelCount }) => ({
      username,
      source,
      modelCount,
    })),
  };
}

export interface BatchDownloadRequestItem {
  url: string;
  anime?: string | null;
  franchise_type?: string | null;
  character_name?: string | null;
  model_metadata?: Record<string, any> | null;
}

export async function startBatchDownloads(
  itemsInput: unknown,
  defaults?: { default_anime?: string | null; default_franchise_type?: string | null }
): Promise<{
  success: boolean;
  queued_count: number;
  skipped_count: number;
  unresolved_count: number;
  queued_items: Array<{
    job_id: string;
    url: string;
    model_id: number;
    model_name: string;
    franchise: string;
    franchise_type: string;
    character_name: string | null;
  }>;
  skipped_items: Array<{
    url: string;
    model_id: number | null;
    model_name: string;
    reason: string;
    message: string;
    entry_url?: string | null;
    job_id?: string | null;
  }>;
  unresolved_items: Array<{
    url: string;
    model_id: number | null;
    model_name: string;
    character_name: string;
    suggested_franchise_type: string;
    reason: string;
  }>;
}> {
  if (!Array.isArray(itemsInput) || itemsInput.length === 0) {
    throw new Error("Select at least one LoRA model to download.");
  }

  const defaultAnime = String(defaults?.default_anime || "").trim();
  const defaultType = String(defaults?.default_franchise_type || "").trim() || null;

  const library = readLibrary();
  const catalog = loadCatalog(
    CATALOG_PATH,
    CATALOG_SEED_PATH,
    (library.anime || []).map((item: any) => item?.name)
  );
  const catalogIndex = buildCatalogRecognitionIndex(catalog);

  const seenModelIds = new Set<string>();
  const seenUrls = new Set<string>();

  const queuedItems: Array<{
    job_id: string;
    url: string;
    model_id: number;
    model_name: string;
    franchise: string;
    franchise_type: string;
    character_name: string | null;
  }> = [];
  const skippedItems: Array<{
    url: string;
    model_id: number | null;
    model_name: string;
    reason: string;
    message: string;
    entry_url?: string | null;
    job_id?: string | null;
  }> = [];
  const unresolvedItems: Array<{
    url: string;
    model_id: number | null;
    model_name: string;
    character_name: string;
    suggested_franchise_type: string;
    reason: string;
  }> = [];

  for (const rawItem of itemsInput) {
    if (!rawItem || typeof rawItem !== "object") continue;
    const item = rawItem as BatchDownloadRequestItem;
    const url = String(item.url || "").trim();
    if (!url) continue;

    let parsed: { modelId: number; versionId: number | null };
    try {
      parsed = CivitaiAPI.parseModelUrl(url);
    } catch (err: any) {
      skippedItems.push({
        url,
        model_id: null,
        model_name: String(item.model_metadata?.name || url),
        reason: "invalid_url",
        message: err?.message || "Invalid Civitai model URL.",
      });
      continue;
    }

    const modelIdKey = String(parsed.modelId);
    const urlKey = url.toLowerCase();
    if (seenModelIds.has(modelIdKey) || seenUrls.has(urlKey)) {
      skippedItems.push({
        url,
        model_id: parsed.modelId,
        model_name: String(item.model_metadata?.name || `Model #${parsed.modelId}`),
        reason: "duplicate_in_selection",
        message: "Duplicate selection ignored.",
      });
      continue;
    }
    seenModelIds.add(modelIdKey);
    seenUrls.add(urlKey);

    const existingLib = findLibraryDuplicateByModelId(library, parsed.modelId);
    if (existingLib) {
      skippedItems.push({
        url,
        model_id: parsed.modelId,
        model_name: String(item.model_metadata?.name || existingLib.name),
        reason: "already_downloaded",
        message: `Already in library under ${existingLib.franchise}.`,
        entry_url: existingLib.url,
      });
      continue;
    }

    const activeJob = findActiveJobForModel(parsed.modelId, url);
    if (activeJob) {
      skippedItems.push({
        url,
        model_id: parsed.modelId,
        model_name: String(
          item.model_metadata?.name || activeJob.model_name || `Model #${parsed.modelId}`
        ),
        reason: "already_queued",
        message: `Already ${activeJob.status} in Download Center.`,
        job_id: activeJob.job_id,
      });
      continue;
    }

    // Resolve franchise / character metadata via shared recognizer when needed
    let resolvedAnime = String(item.anime || "").trim();
    let resolvedType = String(item.franchise_type || "").trim();
    let resolvedChar = typeof item.character_name === "string" ? item.character_name.trim() : "";
    let resolvedModelName = String(item.model_metadata?.name || "").trim();

    if (!resolvedAnime || !resolvedChar || !resolvedModelName) {
      const metaSource =
        item.model_metadata && typeof item.model_metadata === "object"
          ? resolveCivitaiMetadataFromModel(item.model_metadata, catalog, { catalogIndex })
          : await resolveCivitaiMetadata({ url, fetch_remote: true });
      if (!resolvedModelName) resolvedModelName = String(metaSource.model_name || "");
      if (!resolvedAnime && metaSource.franchise) resolvedAnime = String(metaSource.franchise);
      if (!resolvedType && metaSource.franchise_type) {
        resolvedType = String(metaSource.franchise_type);
      }
      if (!resolvedChar && metaSource.character_name) {
        resolvedChar = String(metaSource.character_name);
      }
    }

    if (!resolvedAnime && defaultAnime) {
      resolvedAnime = defaultAnime;
      if (!resolvedType && defaultType) resolvedType = defaultType;
    }

    if (!resolvedAnime) {
      unresolvedItems.push({
        url,
        model_id: parsed.modelId,
        model_name: resolvedModelName || `Model #${parsed.modelId}`,
        character_name: resolvedChar,
        suggested_franchise_type: resolvedType || "Anime / Manga",
        reason: "Could not automatically identify a franchise/source.",
      });
      continue;
    }

    const canonicalMatch = findFranchise(catalog, resolvedAnime);
    const finalAnime = canonicalMatch ? canonicalMatch.name : resolvedAnime;
    const finalType = canonicalMatch ? canonicalMatch.type : resolvedType || "Anime / Manga";
    const finalChar = resolvedChar || null;
    const displayModelName = resolvedModelName || finalChar || `Model #${parsed.modelId}`;

    const jobId = DOWNLOAD_JOBS.submit(
      (progressCallback, downloadControl) =>
        addCharacter(url, finalAnime, finalType, progressCallback, finalChar, downloadControl),
      {
        model_name: displayModelName,
        civitai_model_id: modelIdKey,
        source_url: url,
        franchise: finalAnime,
        character_name: finalChar,
      }
    );

    queuedItems.push({
      job_id: jobId,
      url,
      model_id: parsed.modelId,
      model_name: displayModelName,
      franchise: finalAnime,
      franchise_type: finalType,
      character_name: finalChar,
    });
  }

  return {
    success: true,
    queued_count: queuedItems.length,
    skipped_count: skippedItems.length,
    unresolved_count: unresolvedItems.length,
    queued_items: queuedItems,
    skipped_items: skippedItems,
    unresolved_items: unresolvedItems,
  };
}



