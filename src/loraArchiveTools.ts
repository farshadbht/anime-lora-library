import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";
import { ZipArchive } from "archiver";
import type { Response } from "express";
import { CivitaiAPI } from "./civitaiApi.js";
import { downloadVersionAssets } from "./downloader.js";
import { generateExternalModelPage } from "./externalModelPage.js";
import { addFranchise, findFranchise, FranchiseEntry, loadCatalog } from "./franchiseCatalog.js";
import {
  CHECKPOINT_EXTENSIONS,
  isSubPath,
  readModelMetadata,
  recursiveCheckpointFiles,
  resolveEntryStoragePath,
} from "./libraryStorage.js";
import { generateOfflineSite } from "./offlineSite.js";
import { createModelArchive, safeName, saveDownloadReport, saveJson } from "./organizer.js";
import { normalizeSearchPreferences, SearchPreferences } from "./multilingualSearch.js";
import type { CharacterNamingContext } from "./characterNaming.js";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

export interface LocalEdits {
  display_name?: string | null;
  custom_trigger_words?: string[];
  custom_tags?: string[];
  custom_notes?: string;
  updated_at?: string;
}

export interface LibraryPathsContext {
  dataRoot: string;
  downloads: string;
  libraryPath: string;
  catalogPath: string;
  catalogSeedPath: string;
  pageCachePath: string;
  settingsPath: string;
}

export interface UploadedMemoryFile {
  originalname: string;
  buffer: Buffer;
  mimetype?: string;
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    return parsed !== null && typeof parsed === "object" ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, value: unknown, indent = 2): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, indent), "utf-8");
  fs.renameSync(tmp, filePath);
}

function encodeUrlSegments(relPath: string): string {
  return relPath
    .split(/[\\/]+/)
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join("/");
}

export function localEditsPathForEntry(
  entry: Record<string, any>,
  paths: LibraryPathsContext
): string {
  try {
    const root = resolveEntryStoragePath(entry, paths.downloads);
    if (entry.storage_type !== "external" && fs.existsSync(root) && fs.statSync(root).isDirectory()) {
      return path.join(root, "LocalEdits.json");
    }
    if (fs.existsSync(root) && fs.statSync(root).isDirectory()) {
      return path.join(root, "LocalEdits.json");
    }
  } catch {
    // fallback to page cache
  }
  const entryId = String(entry.id || safeName(entry.name || "entry"));
  return path.join(paths.pageCachePath, entryId, "LocalEdits.json");
}

export function readLocalEdits(
  entry: Record<string, any>,
  paths: LibraryPathsContext
): LocalEdits {
  const candidates: string[] = [];
  try {
    const root = resolveEntryStoragePath(entry, paths.downloads);
    candidates.push(path.join(root, "LocalEdits.json"));
  } catch {
    // ignore
  }
  if (entry.id) {
    candidates.push(path.join(paths.pageCachePath, String(entry.id), "LocalEdits.json"));
  }

  for (const candidate of candidates) {
    const data = readJsonSafe<LocalEdits | null>(candidate, null);
    if (data && typeof data === "object" && !Array.isArray(data)) {
      return {
        display_name: typeof data.display_name === "string" ? data.display_name : null,
        custom_trigger_words: Array.isArray(data.custom_trigger_words)
          ? data.custom_trigger_words.map((w) => String(w).trim()).filter(Boolean)
          : undefined,
        custom_tags: Array.isArray(data.custom_tags)
          ? data.custom_tags.map((t) => String(t).trim()).filter(Boolean)
          : undefined,
        custom_notes: typeof data.custom_notes === "string" ? data.custom_notes : "",
        updated_at: typeof data.updated_at === "string" ? data.updated_at : undefined,
      };
    }
  }
  return {};
}

export function writeLocalEdits(
  entry: Record<string, any>,
  paths: LibraryPathsContext,
  edits: LocalEdits
): LocalEdits {
  const clean: LocalEdits = {
    display_name: edits.display_name ? String(edits.display_name).trim() : null,
    custom_trigger_words: Array.isArray(edits.custom_trigger_words)
      ? Array.from(
          new Set(edits.custom_trigger_words.map((w) => String(w).trim()).filter(Boolean))
        )
      : undefined,
    custom_tags: Array.isArray(edits.custom_tags)
      ? Array.from(new Set(edits.custom_tags.map((t) => String(t).trim()).filter(Boolean)))
      : undefined,
    custom_notes: typeof edits.custom_notes === "string" ? edits.custom_notes.trim() : "",
    updated_at: new Date().toISOString(),
  };

  const targetPath = localEditsPathForEntry(entry, paths);
  try {
    writeJsonAtomic(targetPath, clean, 2);
  } catch {
    const entryId = String(entry.id || safeName(entry.name || "entry"));
    writeJsonAtomic(path.join(paths.pageCachePath, entryId, "LocalEdits.json"), clean, 2);
  }
  return clean;
}

function normalizeTokenList(input: unknown): string[] {
  if (Array.isArray(input)) {
    return Array.from(
      new Set(
        input
          .map((item) => String(item ?? "").trim())
          .filter(Boolean)
      )
    );
  }
  if (typeof input === "string") {
    return Array.from(
      new Set(
        input
          .split(/[\r\n,]+/)
          .map((item) => item.trim())
          .filter(Boolean)
      )
    );
  }
  return [];
}

function buildEntryAssetUrl(
  entry: Record<string, any>,
  filePath: string,
  downloadsRoot: string
): string {
  const resolvedRoot = path.resolve(resolveEntryStoragePath(entry, downloadsRoot));
  const resolvedFile = path.resolve(filePath);
  if (
    entry.storage_type !== "external" &&
    isSubPath(resolvedRoot, path.resolve(downloadsRoot)) &&
    isSubPath(resolvedFile, resolvedRoot)
  ) {
    const rel = path.relative(path.resolve(downloadsRoot), resolvedFile);
    return `/downloads/${encodeUrlSegments(rel)}`;
  }
  const rel = path.relative(resolvedRoot, resolvedFile);
  return `/library-files/${encodeURIComponent(String(entry.id || ""))}/${encodeUrlSegments(rel)}`;
}

function collectImagesInDir(dir: string, limit = 160): string[] {
  const results: string[] = [];
  function walk(current: string): void {
    if (results.length >= limit) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    for (const item of entries) {
      if (item.isSymbolicLink()) continue;
      const fullPath = path.join(current, item.name);
      if (item.isDirectory()) {
        walk(fullPath);
      } else if (item.isFile() && IMAGE_EXTENSIONS.has(path.extname(item.name).toLowerCase())) {
        results.push(fullPath);
        if (results.length >= limit) return;
      }
    }
  }
  walk(dir);
  return results;
}

function parseValidCivitaiDate(value: unknown): { ms: number; text: string } | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value).trim();
  if (!raw || raw.toLowerCase() === "unknown") return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  const minMs = Date.UTC(2015, 0, 1);
  const maxMs = Date.now() + 7 * 24 * 60 * 60 * 1000;
  if (ms < minMs || ms > maxMs) return null;
  const text = /^\d{4}-\d{2}-\d{2}/.test(raw)
    ? raw.slice(0, 10)
    : new Date(ms).toISOString().slice(0, 10);
  return { ms, text };
}

function readCivitaiInfoSidecarDates(
  directory: string,
  extraDirs: string[] = []
): { publishedCandidates: Array<{ ms: number; text: string }>; createdCandidates: Array<{ ms: number; text: string }> } {
  const publishedCandidates: Array<{ ms: number; text: string }> = [];
  const createdCandidates: Array<{ ms: number; text: string }> = [];
  const dirs = Array.from(new Set([directory, ...extraDirs].filter((d) => d && fs.existsSync(d))));

  for (const dir of dirs) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const item of entries) {
      if (!item.isFile() || !item.name.toLowerCase().endsWith(".civitai.info")) continue;
      const parsed = readJsonSafe<Record<string, any>>(path.join(dir, item.name), {});
      for (const cand of [parsed.model?.publishedAt, parsed.publishedAt]) {
        const d = parseValidCivitaiDate(cand);
        if (d) publishedCandidates.push(d);
      }
      for (const cand of [parsed.model?.createdAt, parsed.createdAt]) {
        const d = parseValidCivitaiDate(cand);
        if (d) createdCandidates.push(d);
      }
    }
  }
  return { publishedCandidates, createdCandidates };
}

function resolveEntryPublicationDate(
  entry: Record<string, any>,
  modelMeta: Record<string, any>,
  versionMetas: Record<string, any>[],
  root: string,
  checkpointDirs: string[] = []
): { publishedAtMs: number | null; publishedDateText: string } {
  const creator = modelMeta.creator;
  const creatorName =
    creator && typeof creator === "object" && !Array.isArray(creator)
      ? String(creator.username || "")
      : "";
  const isSyntheticLocalUpload =
    !entry.civitai_model_id &&
    !modelMeta.id &&
    creatorName === "Local Upload" &&
    String(modelMeta.description || "").includes("Imported from uploaded local files");

  if (!isSyntheticLocalUpload) {
    const directPublished = parseValidCivitaiDate(modelMeta.publishedAt);
    if (directPublished) {
      return { publishedAtMs: directPublished.ms, publishedDateText: directPublished.text };
    }
    const directCreated = parseValidCivitaiDate(modelMeta.createdAt);
    if (directCreated) {
      return { publishedAtMs: directCreated.ms, publishedDateText: directCreated.text };
    }

    const versionPublished: Array<{ ms: number; text: string }> = [];
    const versionCreated: Array<{ ms: number; text: string }> = [];
    const allVersions = [
      ...versionMetas,
      ...(Array.isArray(modelMeta.modelVersions) ? modelMeta.modelVersions : []),
    ];
    for (const vm of allVersions) {
      if (!vm || typeof vm !== "object") continue;
      const vp = parseValidCivitaiDate(vm.publishedAt);
      if (vp) versionPublished.push(vp);
      const vc = parseValidCivitaiDate(vm.createdAt);
      if (vc) versionCreated.push(vc);
    }

    if (versionPublished.length > 0) {
      versionPublished.sort((a, b) => a.ms - b.ms);
      return {
        publishedAtMs: versionPublished[0].ms,
        publishedDateText: versionPublished[0].text,
      };
    }
    if (versionCreated.length > 0) {
      versionCreated.sort((a, b) => a.ms - b.ms);
      return {
        publishedAtMs: versionCreated[0].ms,
        publishedDateText: versionCreated[0].text,
      };
    }

    const sidecarDates = root
      ? readCivitaiInfoSidecarDates(root, checkpointDirs)
      : { publishedCandidates: [], createdCandidates: [] };
    if (sidecarDates.publishedCandidates.length > 0) {
      sidecarDates.publishedCandidates.sort((a, b) => a.ms - b.ms);
      return {
        publishedAtMs: sidecarDates.publishedCandidates[0].ms,
        publishedDateText: sidecarDates.publishedCandidates[0].text,
      };
    }
    if (sidecarDates.createdCandidates.length > 0) {
      sidecarDates.createdCandidates.sort((a, b) => a.ms - b.ms);
      return {
        publishedAtMs: sidecarDates.createdCandidates[0].ms,
        publishedDateText: sidecarDates.createdCandidates[0].text,
      };
    }

    const entryLevelDate =
      parseValidCivitaiDate(entry.published_at) || parseValidCivitaiDate(entry.publishedAt);
    if (entryLevelDate) {
      return { publishedAtMs: entryLevelDate.ms, publishedDateText: entryLevelDate.text };
    }
  }

  return { publishedAtMs: null, publishedDateText: "Unknown" };
}

function collectEntryLocalCheckpoints(
  entry: Record<string, any>,
  root: string
): string[] {
  const candidates: string[] = [];
  const hasExplicitStored =
    Array.isArray(entry.checkpoint_files) && entry.checkpoint_files.length > 0;

  if (hasExplicitStored) {
    for (const raw of entry.checkpoint_files) {
      if (typeof raw !== "string" || !raw.trim()) continue;
      const candidate = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw);
      candidates.push(candidate);
    }
  } else if (root && fs.existsSync(root)) {
    if (entry.storage_type !== "external") {
      candidates.push(...recursiveCheckpointFiles(root));
    } else if (
      fs.existsSync(path.join(root, "Metadata.json")) ||
      fs.existsSync(path.join(root, "ArchiveIndex.json"))
    ) {
      candidates.push(...recursiveCheckpointFiles(root));
    }
  }

  let canonicalRoot = "";
  if (root) {
    try {
      canonicalRoot = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
    } catch {
      canonicalRoot = path.resolve(root);
    }
  }

  const seen = new Set<string>();
  const validFiles: string[] = [];
  for (const cand of candidates) {
    try {
      const resolved = fs.realpathSync(cand);
      if (canonicalRoot && !isSubPath(resolved, canonicalRoot)) continue;
      if (!fs.statSync(resolved).isFile()) continue;
      if (!CHECKPOINT_EXTENSIONS.has(path.extname(resolved).toLowerCase())) continue;
      const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
      if (seen.has(key)) continue;
      seen.add(key);
      validFiles.push(resolved);
    } catch {
      continue;
    }
  }
  return validFiles;
}

function entryMetadataSummary(
  entry: Record<string, any>,
  paths: LibraryPathsContext
): {
  modelMeta: Record<string, any>;
  localEdits: LocalEdits;
  artist: string;
  baseModels: string[];
  triggerWords: string[];
  tags: string[];
  previewUrl: string | null;
  previewFallbackUrl: string | null;
  hasSafetensors: boolean;
  checkpointCount: number;
  versionCount: number;
  publishedAtMs: number | null;
  publishedDateText: string;
  largestSafetensorsBytes: number | null;
  largestSafetensorsMb: number | null;
  largestSafetensorsText: string;
} {
  let root = "";
  try {
    root = resolveEntryStoragePath(entry, paths.downloads);
  } catch {
    root = "";
  }

  const diskMeta = root ? readModelMetadata(root) : {};
  const modelMeta =
    Object.keys(diskMeta).length > 0
      ? diskMeta
      : entry.metadata && typeof entry.metadata === "object"
        ? entry.metadata
        : {};
  const localEdits = readLocalEdits(entry, paths);

  const creator = modelMeta.creator;
  const artist =
    creator && typeof creator === "object" && !Array.isArray(creator)
      ? String(creator.username || "Unknown")
      : creator
        ? String(creator)
        : "Unknown";

  const baseModelsSet = new Set<string>();
  if (Array.isArray(modelMeta.baseModels)) {
    for (const b of modelMeta.baseModels) {
      if (b) baseModelsSet.add(String(b).trim());
    }
  }

  const triggerSet = new Set<string>();
  const archiveIndex = root
    ? readJsonSafe<Record<string, any>>(path.join(root, "ArchiveIndex.json"), {})
    : {};
  const archiveVersions = Array.isArray(archiveIndex.versions) ? archiveIndex.versions : [];
  const versionMetas: Record<string, any>[] = [];

  let previewUrl: string | null = null;
  let previewFallbackUrl: string | null = null;

  if (root && fs.existsSync(root)) {
    const localImages = collectImagesInDir(root, 4);
    if (localImages.length > 0) {
      previewUrl = buildEntryAssetUrl(entry, localImages[0], paths.downloads);
    }
  }

  if (root && archiveVersions.length > 0) {
    for (const ver of archiveVersions) {
      const verFolder = ver?.folder
        ? path.join(root, String(ver.folder))
        : path.join(root, "Versions", `${safeName(ver?.name || "Version")} [${ver?.id}]`);
      const verMeta = readJsonSafe<Record<string, any>>(
        path.join(verFolder, "VersionMetadata.json"),
        {}
      );
      if (Object.keys(verMeta).length > 0) versionMetas.push(verMeta);
      if (verMeta.baseModel) baseModelsSet.add(String(verMeta.baseModel).trim());
      if (Array.isArray(verMeta.trainedWords)) {
        for (const w of verMeta.trainedWords) {
          const val = w && typeof w === "object" ? w.word || w.name : w;
          if (val) triggerSet.add(String(val).trim());
        }
      }
      if (!previewFallbackUrl && Array.isArray(verMeta.images) && verMeta.images[0]?.url) {
        previewFallbackUrl = String(verMeta.images[0].url);
      }
    }
  }

  if (Array.isArray(modelMeta.modelVersions)) {
    for (const ver of modelMeta.modelVersions) {
      if (!ver || typeof ver !== "object") continue;
      if (ver.baseModel) baseModelsSet.add(String(ver.baseModel).trim());
      if (Array.isArray(ver.trainedWords)) {
        for (const w of ver.trainedWords) {
          const val = w && typeof w === "object" ? w.word || w.name : w;
          if (val) triggerSet.add(String(val).trim());
        }
      }
      if (!previewFallbackUrl && Array.isArray(ver.images) && ver.images[0]?.url) {
        previewFallbackUrl = String(ver.images[0].url);
      }
    }
  }

  const rawTriggers = Array.from(triggerSet);
  const effectiveTriggers =
    localEdits.custom_trigger_words !== undefined ? localEdits.custom_trigger_words : rawTriggers;

  const rawTags = Array.isArray(modelMeta.tags)
    ? modelMeta.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
    : [];
  const effectiveTags = localEdits.custom_tags !== undefined ? localEdits.custom_tags : rawTags;

  const checkpoints = collectEntryLocalCheckpoints(entry, root);
  const safetensorFiles = checkpoints.filter(
    (p) => path.extname(p).toLowerCase() === ".safetensors"
  );
  const hasSafetensors = safetensorFiles.length > 0;

  let maxSafetensorsBytes = 0;
  const checkpointDirs: string[] = [];
  for (const sf of safetensorFiles) {
    checkpointDirs.push(path.dirname(sf));
    try {
      const sz = fs.statSync(sf).size;
      if (sz > maxSafetensorsBytes) {
        maxSafetensorsBytes = sz;
      }
    } catch {
      continue;
    }
  }

  const largestSafetensorsBytes = maxSafetensorsBytes > 0 ? maxSafetensorsBytes : null;
  const largestSafetensorsMb =
    largestSafetensorsBytes !== null
      ? Number((largestSafetensorsBytes / (1024 * 1024)).toFixed(2))
      : null;
  const largestSafetensorsText =
    largestSafetensorsBytes !== null
      ? `${(largestSafetensorsBytes / (1024 * 1024)).toFixed(2)} MB`
      : "Unknown";

  const { publishedAtMs, publishedDateText } = resolveEntryPublicationDate(
    entry,
    modelMeta,
    versionMetas,
    root,
    checkpointDirs
  );

  return {
    modelMeta,
    localEdits,
    artist,
    baseModels: Array.from(baseModelsSet),
    triggerWords: effectiveTriggers,
    tags: effectiveTags,
    previewUrl: previewUrl || previewFallbackUrl,
    previewFallbackUrl,
    hasSafetensors,
    checkpointCount: checkpoints.length,
    versionCount:
      archiveVersions.length ||
      (Array.isArray(modelMeta.modelVersions) ? modelMeta.modelVersions.length : 1),
    publishedAtMs,
    publishedDateText,
    largestSafetensorsBytes,
    largestSafetensorsMb,
    largestSafetensorsText,
  };
}

export interface LibraryViewEntry {
  id: string;
  name: string;
  franchise: string;
  franchiseType: string;
  artist: string;
  checkpoints: string[];
  checkpointCount: number;
  hasSafetensors: boolean;
  publishedAtMs: number | null;
  publishedDateText: string;
  largestSafetensorsBytes: number | null;
  largestSafetensorsMb: number | null;
  largestSafetensorsText: string;
  triggerWords: string[];
  tags: string[];
  previewUrl: string | null;
  previewFallbackUrl: string | null;
  detailUrl: string;
  exportZipUrl: string;
  civitaiModelId: string | number | null;
  civitaiUrl: string | null;
  storageType: string;
  versionCount: number;
}

export interface LibraryViewData {
  franchises: Array<{
    name: string;
    type: string;
    entries: LibraryViewEntry[];
  }>;
  franchiseCatalog: FranchiseEntry[];
  stats: {
    totalCharacters: number;
    totalFranchises: number;
    totalWithWeights: number;
    totalManaged: number;
  };
  settings: {
    apiKeyConfigured: boolean;
    matureEnabled: boolean;
    downloadModelFiles: boolean;
    proxyConfigured: boolean;
    comfyuiDirectory: string;
    downloadDirectory: string;
    openDetailsAfterDownload: boolean;
    searchPreferences: SearchPreferences;
  };
  libraryModelIds: string[];
  libraryCreators: string[];
}

export function buildLibraryViewData(
  paths: LibraryPathsContext,
  settings: Record<string, any>
): LibraryViewData {
  const library = readJsonSafe<{ anime?: any[] }>(paths.libraryPath, { anime: [] });
  const animeList = Array.isArray(library.anime) ? library.anime : [];

  const catalog = loadCatalog(
    paths.catalogPath,
    paths.catalogSeedPath,
    animeList.map((item) => item?.name)
  );
  const typeMap = new Map<string, string>();
  for (const item of catalog) {
    typeMap.set(item.name.toLowerCase(), item.type);
  }

  const matureEnabled = settings?.content_preferences?.mature_content_enabled === true;
  const siteRoot = matureEnabled ? "https://civitai.red" : "https://civitai.com";

  let totalCharacters = 0;
  let totalWithWeights = 0;
  let totalManaged = 0;
  const libraryModelIdSet = new Set<string>();
  const libraryCreatorsMap = new Map<string, string>();

  const franchises = animeList
    .filter((cat) => cat && typeof cat === "object")
    .map((cat) => {
      const fName = String(cat.name || "Uncategorized");
      const fType = typeMap.get(fName.toLowerCase()) || "Other";
      const chars = Array.isArray(cat.characters) ? cat.characters : [];
      const entries: LibraryViewEntry[] = chars
        .filter((c: any): c is Record<string, any> => Boolean(c && typeof c === "object"))
        .map((c: Record<string, any>): LibraryViewEntry => {
          const entryId = String(c.id || c.folder || "");
          const summary = entryMetadataSummary(c, paths);
          const displayName = String(summary.localEdits.display_name || c.name || c.folder || "Unnamed LoRA");
          const modelId = c.civitai_model_id ?? summary.modelMeta.id ?? null;
          const storageType = String(c.storage_type || "managed");

          totalCharacters++;
          if (summary.hasSafetensors) totalWithWeights++;
          if (storageType !== "external") totalManaged++;
          if (modelId !== null && modelId !== undefined && String(modelId).trim()) {
            libraryModelIdSet.add(String(modelId).trim());
          }
          if (
            summary.artist &&
            !["Unknown", "Unknown Creator", "Local Upload"].includes(summary.artist)
          ) {
            const key = summary.artist.toLowerCase();
            if (!libraryCreatorsMap.has(key)) libraryCreatorsMap.set(key, summary.artist);
          }

          return {
            id: entryId,
            name: displayName,
            franchise: fName,
            franchiseType: fType,
            artist: summary.artist,
            checkpoints: summary.baseModels,
            checkpointCount: summary.checkpointCount,
            hasSafetensors: summary.hasSafetensors,
            publishedAtMs: summary.publishedAtMs,
            publishedDateText: summary.publishedDateText,
            largestSafetensorsBytes: summary.largestSafetensorsBytes,
            largestSafetensorsMb: summary.largestSafetensorsMb,
            largestSafetensorsText: summary.largestSafetensorsText,
            triggerWords: summary.triggerWords,
            tags: summary.tags,
            previewUrl: summary.previewUrl,
            previewFallbackUrl: summary.previewFallbackUrl,
            detailUrl: `/lora/${encodeURIComponent(entryId)}`,
            exportZipUrl: `/lora/${encodeURIComponent(entryId)}/export.zip`,
            civitaiModelId: modelId,
            civitaiUrl: modelId ? `${siteRoot}/models/${modelId}` : null,
            storageType,
            versionCount: summary.versionCount,
          };
        })
        .sort((a: LibraryViewEntry, b: LibraryViewEntry) =>
          a.name.toLowerCase().localeCompare(b.name.toLowerCase())
        );

      return {
        name: fName,
        type: fType,
        entries,
      };
    })
    .filter((f) => f.entries.length > 0)
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

  return {
    franchises,
    franchiseCatalog: catalog,
    stats: {
      totalCharacters,
      totalFranchises: franchises.length,
      totalWithWeights,
      totalManaged,
    },
    settings: {
      apiKeyConfigured: Boolean(String(settings.api_key || "").trim()),
      matureEnabled,
      downloadModelFiles: Boolean(settings?.download?.model_files ?? true),
      proxyConfigured: Boolean(String(settings.proxy_url || "").trim()),
      comfyuiDirectory: String(settings.comfyui_lora_directory || "").trim(),
      downloadDirectory: paths.downloads,
      openDetailsAfterDownload: Boolean(settings?.download?.open_details_after_download ?? false),
      searchPreferences: normalizeSearchPreferences(settings?.search_preferences),
    },
    libraryModelIds: Array.from(libraryModelIdSet),
    libraryCreators: Array.from(libraryCreatorsMap.values()).sort((a, b) =>
      a.toLowerCase().localeCompare(b.toLowerCase())
    ),
  };
}

export interface LoraDetailImage {
  index: number;
  url: string;
  fallbackUrl: string | null;
  seed: string | number;
  checkpoint: string;
  steps: string | number;
  sampler: string;
  cfgScale: string | number;
  width: string | number;
  height: string | number;
  positivePrompt: string;
  negativePrompt: string;
}

export interface LoraDetailVersion {
  id: string;
  name: string;
  baseModel: string;
  publishedAt: string;
  usageTips: string[];
  rawTriggerWords: string[];
  files: Array<{
    name: string;
    type: string;
    sizeText: string;
    localExists: boolean;
    downloadUrl: string | null;
  }>;
  primaryHash: { algorithm: string; value: string } | null;
  images: LoraDetailImage[];
}

export interface LoraDetailViewData {
  entryId: string;
  displayName: string;
  rawModelName: string;
  franchise: string;
  franchiseType: string;
  storageType: string;
  storagePath: string;
  folderName: string;
  creatorName: string;
  creatorUrl: string | null;
  creatorAvatar: string | null;
  modelType: string;
  publishedAt: string;
  stats: {
    downloads: string | number;
    favorites: string | number;
    likes: string | number;
    reviewsText: string;
  };
  descriptionHtml: string;
  civitaiModelId: string | number | null;
  civitaiUrl: string | null;
  hasSafetensors: boolean;
  checkpointFiles: Array<{ name: string; sizeText: string; url: string }>;
  comfyuiCopies: string[];
  comfyuiDirectory: string;
  localEdits: LocalEdits;
  effectiveTriggerWords: string[];
  effectiveTags: string[];
  versions: LoraDetailVersion[];
  franchiseCatalog: FranchiseEntry[];
}

export function buildLoraDetailViewData(
  entry: Record<string, any>,
  animeEntry: Record<string, any>,
  paths: LibraryPathsContext,
  settings: Record<string, any>
): LoraDetailViewData {
  const entryId = String(entry.id || "");
  const root = resolveEntryStoragePath(entry, paths.downloads);
  const diskMeta = fs.existsSync(root) ? readModelMetadata(root) : {};
  const modelMeta =
    Object.keys(diskMeta).length > 0
      ? diskMeta
      : entry.metadata && typeof entry.metadata === "object"
        ? entry.metadata
        : {};
  const archive = readJsonSafe<Record<string, any>>(path.join(root, "ArchiveIndex.json"), {});
  const localEdits = readLocalEdits(entry, paths);

  const rawModelName = String(modelMeta.name || entry.name || path.basename(root));
  const displayName = String(localEdits.display_name || entry.name || rawModelName);
  const creator = modelMeta.creator || {};
  const creatorName =
    creator && typeof creator === "object" && !Array.isArray(creator)
      ? String(creator.username || "Unknown Creator")
      : creator
        ? String(creator)
        : "Unknown Creator";
  const creatorAvatar =
    creator && typeof creator === "object" && typeof creator.image === "string"
      ? creator.image
      : null;

  const matureEnabled = settings?.content_preferences?.mature_content_enabled === true;
  const siteRoot = matureEnabled ? "https://civitai.red" : "https://civitai.com";
  const civitaiModelId = entry.civitai_model_id ?? modelMeta.id ?? null;
  const civitaiUrl = civitaiModelId ? `${siteRoot}/models/${civitaiModelId}` : null;
  const creatorUrl =
    creatorName && creatorName !== "Unknown Creator"
      ? `${siteRoot}/user/${encodeURIComponent(creatorName)}`
      : null;

  let descriptionHtml = "<p>No description available.</p>";
  const descFile = path.join(root, "Description", "Description.html");
  if (fs.existsSync(descFile) && fs.statSync(descFile).isFile()) {
    try {
      descriptionHtml = fs.readFileSync(descFile, "utf-8");
    } catch {
      descriptionHtml = "<p>Description could not be read.</p>";
    }
  } else if (typeof modelMeta.description === "string" && modelMeta.description.trim()) {
    descriptionHtml = modelMeta.description;
  }

  const statsObj = modelMeta.stats && typeof modelMeta.stats === "object" ? modelMeta.stats : {};
  const reviewCount =
    statsObj.reviewCount ?? statsObj.ratingCount ?? statsObj.commentCount;
  const reviewRating = statsObj.rating ?? statsObj.reviewRating;
  const reviewParts = [
    reviewRating,
    reviewCount !== undefined && reviewCount !== null ? `${reviewCount} reviews` : null,
  ].filter((v) => v !== null && v !== undefined && v !== "");

  const archiveVersions = Array.isArray(archive.versions) ? archive.versions : [];
  const metaVersions = Array.isArray(modelMeta.modelVersions) ? modelMeta.modelVersions : [];
  const versionSources: Array<{
    id: string;
    name: string;
    folderPath: string | null;
    versionMeta: Record<string, any>;
  }> = [];

  if (archiveVersions.length > 0) {
    for (const av of archiveVersions) {
      if (!av || typeof av !== "object") continue;
      const vId = String(av.id ?? "1");
      const vName = String(av.name || `Version ${vId}`);
      const relFolder =
        typeof av.folder === "string" && av.folder.trim()
          ? path.join(root, av.folder)
          : path.join(root, "Versions", `${safeName(vName)} [${vId}]`);
      const vMeta = readJsonSafe<Record<string, any>>(
        path.join(relFolder, "VersionMetadata.json"),
        {}
      );
      versionSources.push({
        id: vId,
        name: vName,
        folderPath: fs.existsSync(relFolder) ? relFolder : null,
        versionMeta:
          Object.keys(vMeta).length > 0
            ? vMeta
            : metaVersions.find((m: any) => String(m?.id) === vId) || av,
      });
    }
  } else if (metaVersions.length > 0) {
    for (const mv of metaVersions) {
      if (!mv || typeof mv !== "object") continue;
      versionSources.push({
        id: String(mv.id ?? "1"),
        name: String(mv.name || "v1.0"),
        folderPath: null,
        versionMeta: mv,
      });
    }
  } else {
    versionSources.push({
      id: "local",
      name: "Local Archive",
      folderPath: fs.existsSync(root) ? root : null,
      versionMeta: modelMeta,
    });
  }

  const allRawTriggers = new Set<string>();
  const versions: LoraDetailVersion[] = versionSources.map((src) => {
    const vm = src.versionMeta || {};
    const trained = Array.isArray(vm.trainedWords) ? vm.trainedWords : [];
    const rawTriggers: string[] = [];
    for (const item of trained) {
      const val = item && typeof item === "object" ? item.word || item.name : item;
      if (val) {
        const s = String(val).trim();
        if (s) {
          rawTriggers.push(s);
          allRawTriggers.add(s);
        }
      }
    }

    let filesMeta: any[] = [];
    if (src.folderPath) {
      const fmPath = path.join(src.folderPath, "FilesMetadata.json");
      if (fs.existsSync(fmPath)) {
        const parsed = readJsonSafe<any[]>(fmPath, []);
        if (Array.isArray(parsed)) filesMeta = parsed;
      }
    }
    if (filesMeta.length === 0 && Array.isArray(vm.files)) {
      filesMeta = vm.files;
    }

    let primaryHash: { algorithm: string; value: string } | null = null;
    const files: LoraDetailVersion["files"] = filesMeta
      .filter((f) => f && typeof f === "object")
      .map((f) => {
        const fileName = String(f.name || "model.safetensors");
        let sizeKb: number | null =
          f.sizeKB !== undefined && f.sizeKB !== null ? Number(f.sizeKB) : null;
        if ((sizeKb === null || Number.isNaN(sizeKb)) && f.size !== undefined) {
          sizeKb = Number(f.size) / 1024;
        }
        const sizeText =
          sizeKb !== null && Number.isFinite(sizeKb)
            ? sizeKb >= 1024 * 1024
              ? `${(sizeKb / (1024 * 1024)).toFixed(2)} GB`
              : `${(sizeKb / 1024).toFixed(2)} MB`
            : "Size unavailable";
        const hashes = f.hashes && typeof f.hashes === "object" ? f.hashes : {};
        if (!primaryHash) {
          for (const alg of ["BLAKE3", "SHA256", "AutoV2", "CRC32"]) {
            const k = Object.keys(hashes).find((key) => key.toLowerCase() === alg.toLowerCase());
            if (k && hashes[k]) {
              primaryHash = { algorithm: alg, value: String(hashes[k]) };
              break;
            }
          }
        }
        let localPath: string | null = null;
        if (src.folderPath) {
          const candidate = path.join(src.folderPath, "Files", path.basename(fileName));
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            localPath = candidate;
          }
        }
        const info = f.metadata && typeof f.metadata === "object" ? f.metadata : {};
        return {
          name: fileName,
          type: String(f.type || info.format || "Model file"),
          sizeText,
          localExists: Boolean(localPath),
          downloadUrl: localPath ? buildEntryAssetUrl(entry, localPath, paths.downloads) : null,
        };
      });

    const vSettings = vm.settings && typeof vm.settings === "object" ? vm.settings : {};
    const usageTips: string[] = [];
    if (vSettings.clipSkip !== undefined && vSettings.clipSkip !== null) {
      usageTips.push(`Clip Skip: ${vSettings.clipSkip}`);
    } else if (vm.clipSkip !== undefined && vm.clipSkip !== null) {
      usageTips.push(`Clip Skip: ${vm.clipSkip}`);
    }
    if (vSettings.strength !== undefined && vSettings.strength !== null) {
      usageTips.push(`Strength: ${vSettings.strength}`);
    } else if (vm.strength !== undefined && vm.strength !== null) {
      usageTips.push(`Strength: ${vm.strength}`);
    }

    const images: LoraDetailImage[] = [];
    const localImagesDir = src.folderPath ? path.join(src.folderPath, "Images") : null;
    const localMetaDir = src.folderPath ? path.join(src.folderPath, "Image_Metadata") : null;
    const localImageFiles =
      localImagesDir && fs.existsSync(localImagesDir)
        ? collectImagesInDir(localImagesDir, 60)
        : src.folderPath && src.id === "local"
          ? collectImagesInDir(src.folderPath, 60)
          : [];

    if (localImageFiles.length > 0) {
      localImageFiles.forEach((imgPath, idx) => {
        const index = idx + 1;
        const metaFile = localMetaDir
          ? path.join(localMetaDir, `image_${String(index).padStart(3, "0")}.json`)
          : "";
        const imgMetaRaw =
          metaFile && fs.existsSync(metaFile)
            ? readJsonSafe<Record<string, any>>(metaFile, {})
            : {};
        const meta =
          imgMetaRaw.meta && typeof imgMetaRaw.meta === "object" ? imgMetaRaw.meta : {};
        images.push({
          index,
          url: buildEntryAssetUrl(entry, imgPath, paths.downloads),
          fallbackUrl: typeof imgMetaRaw.url === "string" ? imgMetaRaw.url : null,
          seed: meta.seed ?? "N/A",
          checkpoint: String(meta.Model ?? meta.model ?? "N/A"),
          steps: meta.steps ?? "N/A",
          sampler: String(meta.sampler ?? "N/A"),
          cfgScale: meta.cfgScale ?? "N/A",
          width: imgMetaRaw.width ?? meta.width ?? "N/A",
          height: imgMetaRaw.height ?? meta.height ?? "N/A",
          positivePrompt: String(meta.prompt || "Not available"),
          negativePrompt: String(meta.negativePrompt || "Not available"),
        });
      });
    } else if (Array.isArray(vm.images) && vm.images.length > 0) {
      vm.images.slice(0, 30).forEach((img: any, idx: number) => {
        if (!img || typeof img !== "object" || !img.url) return;
        const meta = img.meta && typeof img.meta === "object" ? img.meta : {};
        images.push({
          index: idx + 1,
          url: String(img.url),
          fallbackUrl: String(img.url),
          seed: meta.seed ?? "N/A",
          checkpoint: String(meta.Model ?? meta.model ?? "N/A"),
          steps: meta.steps ?? "N/A",
          sampler: String(meta.sampler ?? "N/A"),
          cfgScale: meta.cfgScale ?? "N/A",
          width: img.width ?? meta.width ?? "N/A",
          height: img.height ?? meta.height ?? "N/A",
          positivePrompt: String(meta.prompt || "Not available"),
          negativePrompt: String(meta.negativePrompt || "Not available"),
        });
      });
    }

    const rawBaseModels = Array.isArray(modelMeta.baseModels) ? modelMeta.baseModels : [];
    const baseModel = String(vm.baseModel || rawBaseModels[0] || "Unknown");
    const published = String(vm.publishedAt || vm.createdAt || modelMeta.publishedAt || "Unknown").slice(0, 10);

    return {
      id: src.id,
      name: src.name,
      baseModel,
      publishedAt: published,
      usageTips,
      rawTriggerWords: rawTriggers,
      files,
      primaryHash,
      images,
    };
  });

  const localCheckpoints = fs.existsSync(root) ? recursiveCheckpointFiles(root) : [];
  const checkpointFiles = localCheckpoints.map((filePath) => {
    let sizeText = "";
    try {
      const bytes = fs.statSync(filePath).size;
      sizeText =
        bytes >= 1024 ** 3
          ? `${(bytes / 1024 ** 3).toFixed(2)} GB`
          : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
    } catch {
      sizeText = "";
    }
    return {
      name: path.basename(filePath),
      sizeText,
      url: buildEntryAssetUrl(entry, filePath, paths.downloads),
    };
  });
  const hasSafetensors = localCheckpoints.some(
    (p) => path.extname(p).toLowerCase() === ".safetensors"
  );

  const effectiveTriggerWords =
    localEdits.custom_trigger_words !== undefined
      ? localEdits.custom_trigger_words
      : Array.from(allRawTriggers);
  const rawTags = Array.isArray(modelMeta.tags)
    ? modelMeta.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
    : [];
  const effectiveTags = localEdits.custom_tags !== undefined ? localEdits.custom_tags : rawTags;

  const library = readJsonSafe<{ anime?: any[] }>(paths.libraryPath, { anime: [] });
  const catalog = loadCatalog(
    paths.catalogPath,
    paths.catalogSeedPath,
    (library.anime || []).map((item) => item?.name)
  );
  const franchiseName = String(animeEntry.name || "Uncategorized");
  const franchiseEntry = catalog.find(
    (f) => f.name.toLowerCase() === franchiseName.toLowerCase()
  );

  const comfyuiCopies: string[] = [];
  if (entry.comfyui_copies && typeof entry.comfyui_copies === "object") {
    for (const val of Object.values(entry.comfyui_copies)) {
      if (Array.isArray(val)) {
        for (const item of val) comfyuiCopies.push(String(item));
      }
    }
  }

  return {
    entryId,
    displayName,
    rawModelName,
    franchise: franchiseName,
    franchiseType: franchiseEntry?.type || "Other",
    storageType: String(entry.storage_type || "managed"),
    storagePath: root,
    folderName: path.basename(root),
    creatorName,
    creatorUrl,
    creatorAvatar,
    modelType: String(modelMeta.type || "LORA"),
    publishedAt: resolveEntryPublicationDate(
      entry,
      modelMeta,
      versionSources.map((src) => src.versionMeta || {}),
      root
    ).publishedDateText,
    stats: {
      downloads: statsObj.downloadCount ?? "—",
      favorites: statsObj.favoriteCount ?? statsObj.collectedCount ?? "—",
      likes: statsObj.thumbsUpCount ?? statsObj.likes ?? "—",
      reviewsText: reviewParts.length > 0 ? reviewParts.join(" · ") : "Not available",
    },
    descriptionHtml,
    civitaiModelId,
    civitaiUrl,
    hasSafetensors,
    checkpointFiles,
    comfyuiCopies: Array.from(new Set(comfyuiCopies)),
    comfyuiDirectory: String(settings.comfyui_lora_directory || "").trim(),
    localEdits,
    effectiveTriggerWords,
    effectiveTags,
    versions,
    franchiseCatalog: catalog,
  };
}

export interface ManageViewData {
  franchises: Array<{
    name: string;
    type: string;
    characters: Array<{
      id: string;
      name: string;
      folder: string;
      storageType: string;
      artist: string;
      checkpoints: string[];
      previewUrl: string | null;
      detailUrl: string;
    }>;
  }>;
  catalog: Array<FranchiseEntry & { count: number }>;
  archives: Array<{
    folder: string;
    name: string;
    inLibrary: boolean;
    franchise: string | null;
    entryId: string | null;
    versionCount: number;
    hasWeights: boolean;
  }>;
  stats: {
    totalCharacters: number;
    totalFranchises: number;
    unindexedArchives: number;
    catalogCount: number;
  };
  settings: {
    apiKeyConfigured: boolean;
    matureEnabled: boolean;
    downloadModelFiles: boolean;
    downloadImages: boolean;
    downloadDescriptions: boolean;
    openDetailsAfterDownload: boolean;
    downloadDirectory: string;
    comfyuiDirectory: string;
    proxyUrl: string;
  };
}

export function buildManageViewData(
  paths: LibraryPathsContext,
  settings: Record<string, any>
): ManageViewData {
  const library = readJsonSafe<{ anime?: any[] }>(paths.libraryPath, { anime: [] });
  const animeList = Array.isArray(library.anime) ? library.anime : [];
  const catalog = loadCatalog(
    paths.catalogPath,
    paths.catalogSeedPath,
    animeList.map((item) => item?.name)
  );
  const typeMap = new Map<string, string>();
  const countMap = new Map<string, number>();
  for (const item of catalog) {
    typeMap.set(item.name.toLowerCase(), item.type);
  }

  const indexedFolders = new Set<string>();
  const indexedFolderMeta = new Map<string, { franchise: string; id: string }>();
  let totalCharacters = 0;

  const franchises = animeList
    .filter((cat) => cat && typeof cat === "object")
    .map((cat) => {
      const fName = String(cat.name || "Uncategorized");
      const chars = (Array.isArray(cat.characters) ? cat.characters : [])
        .filter((c: any): c is Record<string, any> => Boolean(c && typeof c === "object"))
        .map((c: Record<string, any>) => {
          totalCharacters++;
          const entryId = String(c.id || c.folder || "");
          const folderKey = String(c.folder || "");
          if (folderKey) {
            indexedFolders.add(folderKey);
            indexedFolderMeta.set(folderKey, { franchise: fName, id: entryId });
          }
          try {
            const abs = path.resolve(resolveEntryStoragePath(c, paths.downloads));
            indexedFolders.add(path.basename(abs));
          } catch {
            // ignore
          }
          const summary = entryMetadataSummary(c, paths);
          return {
            id: entryId,
            name: String(summary.localEdits.display_name || c.name || c.folder || "Unnamed LoRA"),
            folder: folderKey || entryId,
            storageType: String(c.storage_type || "managed"),
            artist: summary.artist,
            checkpoints: summary.baseModels,
            previewUrl: summary.previewUrl,
            detailUrl: `/lora/${encodeURIComponent(entryId)}`,
          };
        })
        .sort((a: { name: string }, b: { name: string }) =>
          a.name.toLowerCase().localeCompare(b.name.toLowerCase())
        );
      countMap.set(fName.toLowerCase(), chars.length);
      return {
        name: fName,
        type: typeMap.get(fName.toLowerCase()) || "Other",
        characters: chars,
      };
    })
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

  const archives: ManageViewData["archives"] = [];
  if (fs.existsSync(paths.downloads) && fs.statSync(paths.downloads).isDirectory()) {
    for (const item of fs.readdirSync(paths.downloads, { withFileTypes: true })) {
      if (!item.isDirectory()) continue;
      const folderPath = path.join(paths.downloads, item.name);
      const metaPath = path.join(folderPath, "Metadata.json");
      const idxPath = path.join(folderPath, "ArchiveIndex.json");
      if (!fs.existsSync(metaPath) || !fs.existsSync(idxPath)) continue;
      const meta = readJsonSafe<Record<string, any>>(metaPath, {});
      const archIdx = readJsonSafe<Record<string, any>>(idxPath, {});
      const inLibrary = indexedFolders.has(item.name);
      const libInfo = indexedFolderMeta.get(item.name) || null;
      archives.push({
        folder: item.name,
        name: String(meta.name || item.name),
        inLibrary,
        franchise: libInfo?.franchise || null,
        entryId: libInfo?.id || null,
        versionCount: Array.isArray(archIdx.versions) ? archIdx.versions.length : 0,
        hasWeights: recursiveCheckpointFiles(folderPath).length > 0,
      });
    }
    archives.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  }

  return {
    franchises,
    catalog: catalog.map((c) => ({
      ...c,
      count: countMap.get(c.name.toLowerCase()) || 0,
    })),
    archives,
    stats: {
      totalCharacters,
      totalFranchises: franchises.filter((f) => f.characters.length > 0).length,
      unindexedArchives: archives.filter((a) => !a.inLibrary).length,
      catalogCount: catalog.length,
    },
    settings: {
      apiKeyConfigured: Boolean(String(settings.api_key || "").trim()),
      matureEnabled: settings?.content_preferences?.mature_content_enabled === true,
      downloadModelFiles: Boolean(settings?.download?.model_files ?? true),
      downloadImages: Boolean(settings?.download?.images ?? true),
      downloadDescriptions: Boolean(settings?.download?.descriptions ?? true),
      openDetailsAfterDownload: Boolean(settings?.download?.open_details_after_download ?? false),
      downloadDirectory: paths.downloads,
      comfyuiDirectory: String(settings.comfyui_lora_directory || "").trim(),
      proxyUrl: String(settings.proxy_url || "").trim(),
    },
  };
}

export function updateLoraMetadataAction(
  entryId: string,
  payload: {
    name?: string | null;
    anime?: string | null;
    franchise_type?: string | null;
    custom_trigger_words?: unknown;
    custom_tags?: unknown;
    custom_notes?: string | null;
  },
  paths: LibraryPathsContext
): Record<string, any> {
  const targetId = String(entryId || "").trim();
  if (!targetId) {
    throw new Error("A LoRA entry ID is required.");
  }

  const library = readJsonSafe<{ anime: any[] }>(paths.libraryPath, { anime: [] });
  if (!Array.isArray(library.anime)) library.anime = [];

  let foundCat: any = null;
  let foundEntry: any = null;
  let foundIndex = -1;

  for (const cat of library.anime) {
    const chars = Array.isArray(cat.characters) ? cat.characters : [];
    const idx = chars.findIndex(
      (c: any) => String(c?.id || "") === targetId || String(c?.folder || "") === targetId
    );
    if (idx !== -1) {
      foundCat = cat;
      foundEntry = chars[idx];
      foundIndex = idx;
      break;
    }
  }

  if (!foundEntry || !foundCat) {
    throw new Error("The requested LoRA entry was not found.");
  }

  const nextName =
    typeof payload.name === "string" && payload.name.trim()
      ? payload.name.trim().slice(0, 180)
      : String(foundEntry.name || "Unnamed LoRA");

  foundEntry.name = nextName;

  const existingEdits = readLocalEdits(foundEntry, paths);
  const nextEdits: LocalEdits = {
    display_name: nextName,
    custom_trigger_words:
      payload.custom_trigger_words !== undefined
        ? normalizeTokenList(payload.custom_trigger_words)
        : existingEdits.custom_trigger_words,
    custom_tags:
      payload.custom_tags !== undefined
        ? normalizeTokenList(payload.custom_tags)
        : existingEdits.custom_tags,
    custom_notes:
      payload.custom_notes !== undefined
        ? String(payload.custom_notes ?? "").slice(0, 10000)
        : existingEdits.custom_notes || "",
  };

  const savedEdits = writeLocalEdits(foundEntry, paths, nextEdits);

  let finalFranchise = String(foundCat.name || "Uncategorized");
  const requestedAnime = typeof payload.anime === "string" ? payload.anime.trim() : "";
  if (requestedAnime && requestedAnime.toLowerCase() !== finalFranchise.toLowerCase()) {
    const catalog = loadCatalog(
      paths.catalogPath,
      paths.catalogSeedPath,
      library.anime.map((a) => a?.name)
    );
    let franchiseEntry = findFranchise(catalog, requestedAnime);
    if (!franchiseEntry) {
      franchiseEntry = addFranchise(
        paths.catalogPath,
        requestedAnime,
        payload.franchise_type || "Other",
        paths.catalogSeedPath
      );
    }
    finalFranchise = franchiseEntry.name;

    foundCat.characters.splice(foundIndex, 1);
    let destCat = library.anime.find(
      (a: any) => String(a?.name || "").trim().toLowerCase() === finalFranchise.toLowerCase()
    );
    if (!destCat) {
      destCat = { name: finalFranchise, characters: [] };
      library.anime.push(destCat);
    }
    destCat.characters ??= [];
    destCat.characters.push(foundEntry);
  }

  writeJsonAtomic(paths.libraryPath, library, 4);

  const resolvedEntryId = String(foundEntry.id || targetId);
  const cachePage = path.join(paths.pageCachePath, resolvedEntryId, "index.html");
  if (foundEntry.storage_type === "external") {
    try {
      generateExternalModelPage(foundEntry, cachePage);
    } catch {
      // non-fatal
    }
  } else {
    try {
      const root = resolveEntryStoragePath(foundEntry, paths.downloads);
      if (
        fs.existsSync(path.join(root, "Metadata.json")) &&
        fs.existsSync(path.join(root, "ArchiveIndex.json"))
      ) {
        generateOfflineSite(root, { entryId: resolvedEntryId });
        generateOfflineSite(root, {
          entryId: resolvedEntryId,
          outputPath: cachePage,
          assetUrlPrefix: `/library-files/${encodeURIComponent(resolvedEntryId)}/`,
        });
      }
    } catch {
      // non-fatal
    }
  }

  return {
    success: true,
    entry_id: String(foundEntry.id || targetId),
    name: nextName,
    franchise: finalFranchise,
    local_edits: savedEdits,
    url: `/lora/${encodeURIComponent(String(foundEntry.id || targetId))}`,
  };
}

function normalizeCivitaiJsonInput(rawText: string): {
  model: Record<string, any>;
  versions: Record<string, any>[];
} {
  let parsed: any;
  try {
    parsed = JSON.parse(String(rawText || "").trim());
  } catch {
    throw new Error("The pasted JSON could not be parsed. Paste a valid Civitai JSON object.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Pasted JSON must be an object or array.");
  }

  // Handle search response wrapper `{ items: [...] }`
  if (Array.isArray(parsed.items) && parsed.items.length > 0 && typeof parsed.items[0] === "object") {
    parsed = parsed.items[0];
  } else if (Array.isArray(parsed)) {
    if (parsed.length === 0 || typeof parsed[0] !== "object") {
      throw new Error("Pasted JSON array does not contain a Civitai model object.");
    }
    parsed = parsed[0];
  }

  // Handle `{ model, versions }` wrapper
  if (parsed.model && typeof parsed.model === "object" && Array.isArray(parsed.versions)) {
    return {
      model: parsed.model,
      versions: parsed.versions.filter((v: any) => v && typeof v === "object"),
    };
  }

  // Handle single Model Version JSON (`/api/v1/model-versions/:id`)
  if (!Array.isArray(parsed.modelVersions) && parsed.modelId && (parsed.files || parsed.images || parsed.trainedWords)) {
    const modelId = Number(parsed.modelId) || Number(parsed.id) || Date.now();
    const modelName = String(parsed.model?.name || parsed.name || `Civitai Model ${modelId}`);
    const model: Record<string, any> = {
      id: modelId,
      name: modelName,
      type: parsed.model?.type || "LORA",
      nsfw: Boolean(parsed.model?.nsfw ?? false),
      description: parsed.description || "",
      tags: Array.isArray(parsed.model?.tags) ? parsed.model.tags : [],
      creator: parsed.model?.creator || { username: "Unknown" },
      baseModels: parsed.baseModel ? [parsed.baseModel] : [],
      modelVersions: [parsed],
    };
    return { model, versions: [parsed] };
  }

  // Standard Model JSON (`/api/v1/models/:id` or `Metadata.json`)
  const model: Record<string, any> = { ...parsed };
  let versions: Record<string, any>[] = Array.isArray(parsed.modelVersions)
    ? parsed.modelVersions.filter((v: any) => v && typeof v === "object")
    : [];

  if (versions.length === 0) {
    const synthId = Number(model.versionId || model.id || Date.now());
    versions = [
      {
        id: synthId,
        modelId: model.id ?? synthId,
        name: String(model.versionName || "v1.0"),
        baseModel: Array.isArray(model.baseModels) ? model.baseModels[0] : model.baseModel || "Unknown",
        trainedWords: Array.isArray(model.trainedWords) ? model.trainedWords : [],
        files: Array.isArray(model.files) ? model.files : [],
        images: Array.isArray(model.images) ? model.images : [],
        description: model.description || "",
      },
    ];
    model.modelVersions = versions;
  }

  if (!model.name && versions[0]?.name) {
    model.name = String(versions[0].name);
  }
  if (!model.name) {
    throw new Error("The pasted JSON does not include a model or version name.");
  }

  return { model, versions };
}

function registerFranchiseAndEnsureEntryId(
  library: { anime: any[] },
  animeNameInput: string,
  franchiseType: string | null | undefined,
  paths: LibraryPathsContext,
  seedHint: string
): { animeEntry: Record<string, any>; franchiseEntry: FranchiseEntry; entryId: string } {
  const catalog = loadCatalog(
    paths.catalogPath,
    paths.catalogSeedPath,
    (library.anime || []).map((item) => item?.name)
  );
  let franchiseEntry = findFranchise(catalog, animeNameInput);
  if (!franchiseEntry) {
    franchiseEntry = addFranchise(
      paths.catalogPath,
      animeNameInput,
      franchiseType || "Other",
      paths.catalogSeedPath
    );
  }

  let animeEntry = (library.anime || []).find(
    (item: any) =>
      String(item?.name || "").trim().toLowerCase() === franchiseEntry!.name.trim().toLowerCase()
  );
  if (!animeEntry) {
    animeEntry = { name: franchiseEntry.name, characters: [] };
    library.anime ??= [];
    library.anime.push(animeEntry);
  }
  animeEntry.characters ??= [];

  const usedIds = new Set<string>();
  for (const cat of library.anime || []) {
    for (const c of cat.characters || []) {
      if (c?.id) usedIds.add(String(c.id));
    }
  }
  const base = crypto
    .createHash("sha256")
    .update(`${franchiseEntry.name}:${seedHint}:${crypto.randomUUID()}`, "utf-8")
    .digest("hex")
    .slice(0, 16);
  let entryId = base;
  let n = 1;
  while (usedIds.has(entryId)) {
    entryId = `${base}-${n++}`;
  }

  return { animeEntry, franchiseEntry, entryId };
}

export async function importFromCivitaiJsonAction(
  params: {
    json_text: string;
    anime: string;
    franchise_type?: string | null;
    character_name?: string | null;
  },
  paths: LibraryPathsContext,
  settings: Record<string, any>,
  extractCharacterNameFn: (raw: unknown, context?: CharacterNamingContext) => string
): Promise<Record<string, any>> {
  const animeInput = String(params.anime || "").trim();
  if (!animeInput) {
    throw new Error("Enter a target franchise or source before importing JSON.");
  }

  const { model, versions } = normalizeCivitaiJsonInput(params.json_text);
  const modelId = model.id ?? null;
  const modelName = String(model.name || "Imported LoRA");

  const library = readJsonSafe<{ anime: any[] }>(paths.libraryPath, { anime: [] });
  if (!Array.isArray(library.anime)) library.anime = [];

  if (modelId !== null && modelId !== undefined) {
    for (const anime of library.anime) {
      for (const ch of anime.characters || []) {
        if (ch?.civitai_model_id !== undefined && String(ch.civitai_model_id) === String(modelId)) {
          throw new Error(`${modelName} is already in the library under ${anime.name}.`);
        }
      }
    }
  }

  const root = createModelArchive(model, versions, paths.downloads, {
    saveDescriptions: Boolean(settings?.download?.descriptions ?? true),
    pageMetadata: { fetch_status: "imported_json" },
  });

  const downloadImages = Boolean(settings?.download?.images ?? true);
  let imagesDownloaded = 0;
  let imageWarning: string | null = null;

  if (downloadImages) {
    const api = new CivitaiAPI(
      settings.api_key || process.env.CIVITAI_API_KEY || null,
      settings?.content_preferences?.mature_content_enabled === true,
      settings.proxy_url || process.env.CIVITAI_PROXY_URL || null
    );
    const allResults: Record<string, any>[] = [];
    for (const version of versions) {
      const folderName = `${safeName(version.name || "Version")} [${version.id}]`;
      const versionFolder = path.join(root, "Versions", folderName);
      try {
        const res = await downloadVersionAssets(api, version, versionFolder, {
          model_files: false,
          images: true,
        });
        imagesDownloaded += res.images_downloaded.length;
        res.version_id = version.id;
        res.version_name = version.name;
        allResults.push(res);
      } catch (err: any) {
        imageWarning =
          err?.message ||
          "Preview images could not be downloaded in this region; remote image links are preserved.";
      }
    }
    saveDownloadReport(root, allResults, {
      images: downloadImages,
      model_files: false,
      descriptions: true,
    });
  }

  const { animeEntry, franchiseEntry, entryId } = registerFranchiseAndEnsureEntryId(
    library,
    animeInput,
    params.franchise_type,
    paths,
    `${path.basename(root)}:${modelId ?? ""}`
  );

  const relativeFolder = path.relative(paths.downloads, root).split(path.sep).join("/");
  const allTrainedWords = versions.flatMap((v: any) =>
    Array.isArray(v?.trainedWords)
      ? v.trainedWords.map((w: any) => String(w?.word || w?.name || w || ""))
      : []
  );
  const displayName =
    typeof params.character_name === "string" && params.character_name.trim()
      ? params.character_name.trim()
      : extractCharacterNameFn(modelName, {
          franchise: animeEntry.name,
          tags: Array.isArray(model.tags) ? model.tags : [],
          trainedWords: allTrainedWords,
        });

  const newEntry: Record<string, any> = {
    id: entryId,
    name: displayName,
    folder: relativeFolder,
    storage_path: path.resolve(root),
    storage_type: "managed",
    civitai_model_id: modelId,
    checkpoint_files: [],
    page_cache: true,
  };

  generateOfflineSite(root, { entryId });
  generateOfflineSite(root, {
    entryId,
    outputPath: path.join(paths.pageCachePath, entryId, "index.html"),
    assetUrlPrefix: `/library-files/${encodeURIComponent(entryId)}/`,
  });

  animeEntry.characters.push(newEntry);
  writeJsonAtomic(paths.libraryPath, library, 4);

  return {
    success: true,
    entry_id: entryId,
    model: modelName,
    name: displayName,
    anime: animeEntry.name,
    franchise: animeEntry.name,
    franchise_type: franchiseEntry.type,
    versions: versions.length,
    images_downloaded: imagesDownloaded,
    warning: imageWarning,
    url: `/lora/${encodeURIComponent(entryId)}`,
  };
}

function sanitizeRelativeUploadPath(rawPath: string): string | null {
  const normalized = String(rawPath || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .trim();
  if (!normalized || normalized.includes("\0") || /^[A-Za-z]:/.test(normalized)) {
    return null;
  }
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.some((p) => p === "." || p === ".." || p === "__MACOSX")) {
    return null;
  }
  return parts.join("/");
}

function stripSharedTopDir(items: Array<{ relPath: string }>): Map<string, string> {
  const map = new Map<string, string>();
  const topSegments = new Set<string>();
  let allHaveSubdir = true;
  for (const item of items) {
    const parts = item.relPath.split("/");
    if (parts.length < 2) {
      allHaveSubdir = false;
      break;
    }
    topSegments.add(parts[0]);
  }
  const stripFirst = allHaveSubdir && topSegments.size === 1;
  for (const item of items) {
    const nextRel = stripFirst ? item.relPath.split("/").slice(1).join("/") : item.relPath;
    if (nextRel) map.set(item.relPath, nextRel);
  }
  return map;
}

function uniqueArchiveDir(downloadsDir: string, preferredName: string): string {
  const base = safeName(preferredName || "Uploaded LoRA");
  let candidate = path.join(downloadsDir, base);
  let counter = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(downloadsDir, `${base} [${counter}]`);
    counter++;
  }
  return candidate;
}

function parseCivitaiInfoFiles(dir: string): Record<string, any> | null {
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return null;
  }
  for (const name of entries) {
    if (name.toLowerCase().endsWith(".civitai.info") || name.toLowerCase() === "model_info.json") {
      const parsed = readJsonSafe<Record<string, any> | null>(path.join(dir, name), null);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  }
  return null;
}

export function importUploadedFilesAction(
  params: {
    files: UploadedMemoryFile[];
    relativePaths?: string[];
    anime: string;
    franchise_type?: string | null;
    character_name?: string | null;
  },
  paths: LibraryPathsContext,
  extractCharacterNameFn: (raw: unknown, context?: CharacterNamingContext) => string
): Record<string, any> {
  const animeInput = String(params.anime || "").trim();
  if (!animeInput) {
    throw new Error("Enter a target franchise or source before uploading.");
  }
  if (!Array.isArray(params.files) || params.files.length === 0) {
    throw new Error("Select a .zip archive or local LoRA folder to upload.");
  }

  const extractedEntries: Array<{ relPath: string; data: Buffer }> = [];
  let suggestedTitle = "";

  if (
    params.files.length === 1 &&
    params.files[0].originalname.toLowerCase().endsWith(".zip")
  ) {
    const zipFile = params.files[0];
    suggestedTitle = path.basename(zipFile.originalname, path.extname(zipFile.originalname));
    let zip: AdmZip;
    try {
      zip = new AdmZip(zipFile.buffer);
    } catch {
      throw new Error("The uploaded .zip archive is unreadable or corrupted.");
    }

    const zipEntries = zip.getEntries();
    let totalUncompressed = 0;
    const maxTotalBytes = 500 * 1024 * 1024;

    for (const ze of zipEntries) {
      if (ze.isDirectory) continue;
      // Reject unix symlinks (0120000 in upper 16 bits of attr)
      const mode = (ze.header.attr >>> 16) & 0o170000;
      if (mode === 0o120000) {
        throw new Error("ZIP archives containing symbolic links are not permitted.");
      }
      const cleanRel = sanitizeRelativeUploadPath(ze.entryName);
      if (!cleanRel) continue;
      const data = ze.getData();
      totalUncompressed += data.length;
      if (totalUncompressed > maxTotalBytes) {
        throw new Error("Uncompressed ZIP contents exceed the 500 MB workspace upload limit.");
      }
      extractedEntries.push({ relPath: cleanRel, data });
    }
  } else {
    params.files.forEach((f, idx) => {
      const rawRel =
        Array.isArray(params.relativePaths) && params.relativePaths[idx]
          ? params.relativePaths[idx]
          : f.originalname;
      const cleanRel = sanitizeRelativeUploadPath(rawRel);
      if (!cleanRel) return;
      if (!suggestedTitle) {
        const parts = cleanRel.split("/");
        suggestedTitle = parts.length > 1 ? parts[0] : path.basename(cleanRel, path.extname(cleanRel));
      }
      extractedEntries.push({ relPath: cleanRel, data: f.buffer });
    });
  }

  if (extractedEntries.length === 0) {
    throw new Error("No valid files were found inside the upload.");
  }

  const relMap = stripSharedTopDir(extractedEntries);
  const stagingDir = path.join(paths.downloads, `.upload-staging-${crypto.randomUUID().slice(0, 12)}`);
  fs.mkdirSync(stagingDir, { recursive: true });

  let finalRoot = "";
  try {
    for (const item of extractedEntries) {
      const mappedRel = relMap.get(item.relPath) || item.relPath;
      const dest = path.resolve(stagingDir, ...mappedRel.split("/"));
      if (!isSubPath(dest, stagingDir) || dest === stagingDir) {
        throw new Error("Upload contained an invalid relative file path.");
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, item.data);
    }

    const diskMeta = readModelMetadata(stagingDir);
    const civitaiInfo = Object.keys(diskMeta).length === 0 ? parseCivitaiInfoFiles(stagingDir) : null;
    const hasArchiveIndex = fs.existsSync(path.join(stagingDir, "ArchiveIndex.json"));
    const hasMetadataJson = fs.existsSync(path.join(stagingDir, "Metadata.json"));

    const checkpointFilesRaw = recursiveCheckpointFiles(stagingDir);
    const imageFilesRaw = collectImagesInDir(stagingDir, 120);

    if (checkpointFilesRaw.length === 0 && imageFilesRaw.length === 0 && !hasMetadataJson) {
      throw new Error(
        "The uploaded files did not contain a LoRA (.safetensors), preview images, or Civitai Metadata.json."
      );
    }

    const rawModelId = diskMeta.id ?? civitaiInfo?.modelId ?? civitaiInfo?.id ?? null;
    const rawName = String(
      params.character_name?.trim() ||
        diskMeta.name ||
        civitaiInfo?.model?.name ||
        civitaiInfo?.name ||
        suggestedTitle ||
        "Uploaded LoRA"
    ).trim();

    const library = readJsonSafe<{ anime: any[] }>(paths.libraryPath, { anime: [] });
    if (!Array.isArray(library.anime)) library.anime = [];

    if (rawModelId !== null && rawModelId !== undefined) {
      for (const anime of library.anime) {
        for (const ch of anime.characters || []) {
          if (ch?.civitai_model_id !== undefined && String(ch.civitai_model_id) === String(rawModelId)) {
            throw new Error(`${rawName} is already in the library under ${anime.name}.`);
          }
        }
      }
    }

    finalRoot = uniqueArchiveDir(paths.downloads, rawName);

    if (hasMetadataJson && hasArchiveIndex) {
      fs.renameSync(stagingDir, finalRoot);
    } else {
      // Build structured managed archive and place uploaded files cleanly
      const verId = Number(civitaiInfo?.id) || 1;
      const verName = String(civitaiInfo?.name || "v1.0");
      const baseModel = String(
        civitaiInfo?.baseModel ||
          (Array.isArray(diskMeta.baseModels) ? diskMeta.baseModels[0] : "") ||
          "Uploaded"
      );
      const trainedWords = Array.isArray(civitaiInfo?.trainedWords)
        ? civitaiInfo.trainedWords
        : Array.isArray(diskMeta.trainedWords)
          ? diskMeta.trainedWords
          : [];

      const fileEntries = checkpointFilesRaw.map((fp) => ({
        name: path.basename(fp),
        type: "Model",
        sizeKB: Math.round((fs.statSync(fp).size / 1024) * 100) / 100,
        hashes: {},
      }));

      const synthModel: Record<string, any> =
        Object.keys(diskMeta).length > 0
          ? { ...diskMeta, name: diskMeta.name || rawName }
          : {
              id: rawModelId ?? undefined,
              name: rawName,
              type: civitaiInfo?.model?.type || "LORA",
              creator: { username: civitaiInfo?.creator || "Local Upload" },
              baseModels: [baseModel],
              tags: [],
              description: civitaiInfo?.description || "<p>Imported from uploaded local files.</p>",
              publishedAt: civitaiInfo?.model?.publishedAt ?? civitaiInfo?.publishedAt ?? undefined,
            };

      const synthVersion: Record<string, any> = {
        id: verId,
        modelId: rawModelId ?? undefined,
        name: verName,
        baseModel,
        trainedWords,
        files: fileEntries,
        images: [],
      };

      const versionFolderRel = `Versions/${safeName(verName)} [${verId}]`;
      fs.mkdirSync(finalRoot, { recursive: true });
      const versionFolderAbs = path.join(finalRoot, versionFolderRel);
      const filesDestDir = path.join(versionFolderAbs, "Files");
      const imagesDestDir = path.join(versionFolderAbs, "Images");
      fs.mkdirSync(filesDestDir, { recursive: true });
      fs.mkdirSync(imagesDestDir, { recursive: true });

      // Copy uploaded checkpoints & images cleanly, preserving everything else in Extra/ if needed
      for (const fp of checkpointFilesRaw) {
        fs.copyFileSync(fp, path.join(filesDestDir, path.basename(fp)));
      }
      imageFilesRaw.forEach((ip, idx) => {
        const ext = path.extname(ip).toLowerCase() || ".png";
        fs.copyFileSync(ip, path.join(imagesDestDir, `image_${String(idx + 1).padStart(3, "0")}${ext}`));
      });

      saveJson(path.join(finalRoot, "Metadata.json"), synthModel);
      saveJson(path.join(finalRoot, "ModelInfo.json"), {
        id: synthModel.id,
        name: synthModel.name,
        type: synthModel.type || "LORA",
        creator: synthModel.creator,
        baseModels: synthModel.baseModels || [baseModel],
      });
      saveJson(path.join(versionFolderAbs, "VersionMetadata.json"), synthVersion);
      saveJson(path.join(versionFolderAbs, "FilesMetadata.json"), fileEntries);
      saveJson(path.join(finalRoot, "ArchiveIndex.json"), {
        model_id: synthModel.id ?? null,
        name: synthModel.name,
        creator: synthModel.creator,
        type: synthModel.type || "LORA",
        all_model_versions_included: true,
        version_count: 1,
        versions: [
          {
            id: verId,
            name: verName,
            baseModel,
            folder: versionFolderRel,
            image_count: imageFilesRaw.length,
            file_count: fileEntries.length,
          },
        ],
      });
      if (trainedWords.length > 0) {
        fs.writeFileSync(
          path.join(versionFolderAbs, "TriggerWords.txt"),
          trainedWords.map((w: any) => String(w)).join("\n") + "\n",
          "utf-8"
        );
      }
    }

    const { animeEntry, franchiseEntry, entryId } = registerFranchiseAndEnsureEntryId(
      library,
      animeInput,
      params.franchise_type,
      paths,
      `${path.basename(finalRoot)}:${rawModelId ?? ""}`
    );

    const relativeFolder = path.relative(paths.downloads, finalRoot).split(path.sep).join("/");
    const finalCheckpointFiles = recursiveCheckpointFiles(finalRoot).map((fp) =>
      path.relative(finalRoot, fp).split(path.sep).join("/")
    );
    const uploadedTrainedWords = Array.isArray(civitaiInfo?.trainedWords)
      ? civitaiInfo.trainedWords.map((w: any) => String(w?.word || w?.name || w || ""))
      : Array.isArray(diskMeta.trainedWords)
        ? diskMeta.trainedWords.map((w: any) => String(w?.word || w?.name || w || ""))
        : [];
    const displayName =
      typeof params.character_name === "string" && params.character_name.trim()
        ? params.character_name.trim()
        : extractCharacterNameFn(rawName, {
            franchise: animeEntry.name,
            tags: Array.isArray(diskMeta.tags) ? diskMeta.tags : [],
            trainedWords: uploadedTrainedWords,
          });

    const newEntry: Record<string, any> = {
      id: entryId,
      name: displayName,
      folder: relativeFolder,
      storage_path: path.resolve(finalRoot),
      storage_type: "managed",
      civitai_model_id: rawModelId,
      checkpoint_files: finalCheckpointFiles,
      page_cache: true,
    };

    generateOfflineSite(finalRoot, { entryId });
    generateOfflineSite(finalRoot, {
      entryId,
      outputPath: path.join(paths.pageCachePath, entryId, "index.html"),
      assetUrlPrefix: `/library-files/${encodeURIComponent(entryId)}/`,
    });

    animeEntry.characters.push(newEntry);
    writeJsonAtomic(paths.libraryPath, library, 4);

    return {
      success: true,
      entry_id: entryId,
      name: displayName,
      anime: animeEntry.name,
      franchise: animeEntry.name,
      franchise_type: franchiseEntry.type,
      checkpoint_files: finalCheckpointFiles,
      image_count: collectImagesInDir(finalRoot, 200).length,
      url: `/lora/${encodeURIComponent(entryId)}`,
    };
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}

function collectArchiveFiles(rootDir: string): Array<{ absPath: string; relPosix: string }> {
  const collected: Array<{ absPath: string; relPosix: string }> = [];
  function walk(currentDir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    for (const item of entries) {
      if (item.isSymbolicLink()) continue;
      if (item.name.startsWith(".") || item.name.endsWith(".tmp")) continue;
      const fullPath = path.join(currentDir, item.name);
      if (item.isDirectory()) {
        walk(fullPath);
      } else if (item.isFile()) {
        const relPosix = path.relative(rootDir, fullPath).split(path.sep).join("/");
        if (relPosix) {
          collected.push({ absPath: fullPath, relPosix });
        }
      }
    }
  }
  walk(rootDir);
  return collected;
}

function buildContentDispositionAttachment(filename: string): string {
  const asciiFallback =
    filename
      .replace(/[^\x20-\x7E]/g, "_")
      .replace(/["\\;]/g, "_")
      .trim() || "lora_archive.zip";
  const encodedUtf8 = encodeURIComponent(filename).replace(
    /['()*!]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

async function prepareLoraArchiveBundle(
  entry: Record<string, any>,
  paths: LibraryPathsContext
): Promise<{
  zipBaseName: string;
  files: Array<{ absPath: string; relPosix: string }>;
  externalIndexPath: string | null;
}> {
  const entryId = String(entry.id || "");
  const root = path.resolve(resolveEntryStoragePath(entry, paths.downloads));
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error("Archive folder is missing on disk.");
  }

  const localEdits = readLocalEdits(entry, paths);
  const zipBaseName =
    safeName(localEdits.display_name || entry.name || path.basename(root)) || "lora_archive";

  if (
    entry.storage_type !== "external" &&
    fs.existsSync(path.join(root, "Metadata.json")) &&
    fs.existsSync(path.join(root, "ArchiveIndex.json"))
  ) {
    try {
      generateOfflineSite(root, { entryId });
    } catch {
      // keep existing index.html if present
    }
  }

  const files = collectArchiveFiles(root);
  let externalIndexPath: string | null = null;
  if (entry.storage_type === "external" && !fs.existsSync(path.join(root, "index.html"))) {
    try {
      const tmpExternalPage = path.join(paths.pageCachePath, entryId, "export-index.html");
      generateExternalModelPage(entry, tmpExternalPage);
      if (fs.existsSync(tmpExternalPage)) {
        externalIndexPath = tmpExternalPage;
      }
    } catch {
      // non-fatal
    }
  }

  if (files.length === 0 && !externalIndexPath) {
    throw new Error("This archive folder does not contain any exportable files.");
  }

  return { zipBaseName, files, externalIndexPath };
}

async function writeZipBundleToWritable(
  bundle: {
    zipBaseName: string;
    files: Array<{ absPath: string; relPosix: string }>;
    externalIndexPath: string | null;
  },
  writable: NodeJS.WritableStream & { writableFinished?: boolean }
): Promise<void> {
  const archive = new ZipArchive({ zlib: { level: 6 } });

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const done = (err?: unknown) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };

    archive.on("warning", (err: any) => {
      if (err?.code !== "ENOENT") {
        done(err);
      }
    });
    archive.on("error", (err: Error) => done(err));
    writable.on("error", (err: Error) => done(err));
    writable.on("finish", () => done());
    writable.on("close", () => {
      if (writable.writableFinished) {
        done();
      }
    });

    archive.pipe(writable);

    for (const file of bundle.files) {
      archive.file(file.absPath, { name: `${bundle.zipBaseName}/${file.relPosix}` });
    }

    if (bundle.externalIndexPath) {
      archive.file(bundle.externalIndexPath, { name: `${bundle.zipBaseName}/index.html` });
    }

    archive.finalize().catch((err: unknown) => done(err));
  });
}

export async function streamLoraArchiveZip(
  entry: Record<string, any>,
  paths: LibraryPathsContext,
  res: Response,
  requestedFilename?: string
): Promise<void> {
  const bundle = await prepareLoraArchiveBundle(entry, paths);
  const rawName = requestedFilename ? path.basename(requestedFilename.trim()) : "";
  const cleanedRequested = rawName
    ? safeName(rawName.replace(/\.zip$/i, ""))
    : "";
  const downloadFilename = `${cleanedRequested || bundle.zipBaseName}.zip`;
  const dispositionHeader = buildContentDispositionAttachment(downloadFilename);

  res.status(200);
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", dispositionHeader);
  res.setHeader("Cache-Control", "no-store");

  await writeZipBundleToWritable(bundle, res);
}

export async function exportLoraArchiveZipToFile(
  entry: Record<string, any>,
  paths: LibraryPathsContext,
  destinationInput: string,
  requestedFilename?: string
): Promise<{ path: string; filename: string; size: number }> {
  const destRaw = String(destinationInput || "").trim().replace(/^["']+|["']+$/g, "").trim();
  if (!destRaw) {
    throw new Error("Choose a destination folder first.");
  }
  const expanded = destRaw.startsWith("~")
    ? path.join(process.env.USERPROFILE || process.env.HOME || "", destRaw.slice(1))
    : destRaw;
  const destDir = path.resolve(expanded);
  if (!fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) {
    throw new Error(`Destination folder does not exist: ${destDir}`);
  }

  const bundle = await prepareLoraArchiveBundle(entry, paths);
  const rawBase = requestedFilename
    ? safeName(path.basename(requestedFilename.trim()).replace(/\.zip$/i, ""))
    : "";
  const finalFilename = `${rawBase || bundle.zipBaseName}.zip`;
  const finalPath = path.resolve(destDir, finalFilename);
  if (!isSubPath(finalPath, destDir) || finalPath === destDir) {
    throw new Error("Invalid export filename or destination folder.");
  }

  const tmpPath = path.join(destDir, `.${finalFilename}.${Date.now()}.tmp`);
  const outStream = fs.createWriteStream(tmpPath);
  try {
    await writeZipBundleToWritable(bundle, outStream);
    fs.renameSync(tmpPath, finalPath);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup error
    }
    throw err;
  }

  return {
    path: finalPath,
    filename: finalFilename,
    size: fs.statSync(finalPath).size,
  };
}
