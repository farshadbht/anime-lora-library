import fs from "node:fs";
import path from "node:path";
import { CivitaiAPI } from "./civitaiApi.js";
import { DownloadControl } from "./downloadControl.js";
import { ProgressCallback } from "./downloadJobs.js";
import { downloadVersionAssets } from "./downloader.js";
import { resolveEntryStoragePath, sha256File } from "./libraryStorage.js";
import { safeName, saveDescription } from "./organizer.js";

function readJson<T>(filePath: string, fallback: T): T {
  try {
    const val = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    return val && typeof val === "object" ? (val as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), "utf-8");
  fs.renameSync(tmp, filePath);
}

export function safetensorsError(
  filePath: string,
  expectedSize?: number | null,
  expectedHash?: string | null
): string | null {
  try {
    const stat = fs.statSync(filePath);
    const size = stat.size;
    if (size <= 8) {
      return "File is empty or too small to contain a Safetensors header.";
    }
    if (expectedSize !== undefined && expectedSize !== null && size !== expectedSize) {
      return `Size mismatch: expected ${expectedSize.toLocaleString()} bytes, found ${size.toLocaleString()}.`;
    }
    if (expectedHash) {
      const actual = sha256File(filePath);
      if (actual.toLowerCase() !== String(expectedHash).toLowerCase()) {
        return "SHA-256 hash does not match Civitai's file metadata.";
      }
    }
    const fd = fs.openSync(filePath, "r");
    try {
      const lenBuf = Buffer.allocUnsafe(8);
      if (fs.readSync(fd, lenBuf, 0, 8, 0) !== 8) {
        return "Could not read Safetensors header length.";
      }
      const headerLength = Number(lenBuf.readBigUInt64LE(0));
      if (
        !Number.isFinite(headerLength) ||
        headerLength <= 1 ||
        headerLength > Math.min(size - 8, 100 * 1024 * 1024)
      ) {
        return "Safetensors header length is invalid.";
      }
      const headerBuf = Buffer.allocUnsafe(headerLength);
      if (fs.readSync(fd, headerBuf, 0, headerLength, 8) !== headerLength) {
        return "Could not read Safetensors header.";
      }
      const header = JSON.parse(headerBuf.toString("utf-8"));
      if (!header || typeof header !== "object" || Array.isArray(header)) {
        return "Safetensors header is not a JSON object.";
      }
    } finally {
      fs.closeSync(fd);
    }
    return null;
  } catch (error: any) {
    return `Could not validate Safetensors file: ${error?.message || String(error)}`;
  }
}

function entryModelId(entry: Record<string, any>, root: string): any {
  const metadata = readJson<Record<string, any>>(path.join(root, "Metadata.json"), {});
  if (metadata && typeof metadata === "object" && metadata.id) {
    return metadata.id;
  }
  return entry.civitai_model_id ?? entry.model_id ?? null;
}

function walkFilesRecursive(root: string, predicate: (filePath: string) => boolean): string[] {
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
  walk(root);
  return results;
}

export async function scanEntry(
  entry: Record<string, any>,
  franchise: Record<string, any>,
  downloads: string,
  api: CivitaiAPI | null = null,
  checkRemote = true
): Promise<Record<string, any>> {
  const root = resolveEntryStoragePath(entry, downloads);
  const issues: Array<Record<string, any>> = [];
  const result: Record<string, any> = {
    entry_id: String(entry.id || entry.folder || ""),
    name: entry.name || path.basename(root),
    franchise: franchise.name,
    path: root,
    issues,
    status: "healthy",
  };

  const addIssue = (kind: string, filePath?: string | null, details?: unknown) => {
    const item: Record<string, any> = { issue: kind };
    if (filePath !== undefined && filePath !== null) {
      item.path = String(filePath);
    }
    if (details) {
      item.details = String(details);
    }
    issues.push(item);
  };

  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    addIssue("missing_folder", root);
    result.status = "needs_attention";
    return result;
  }

  const external = entry.storage_type === "external";
  const metadata = readJson<any>(path.join(root, "Metadata.json"), null);
  const archive = readJson<any>(path.join(root, "ArchiveIndex.json"), null);

  if (!external) {
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
      addIssue("missing_or_invalid_metadata", path.join(root, "Metadata.json"));
    }
    if (!archive || typeof archive !== "object" || Array.isArray(archive)) {
      addIssue("missing_or_invalid_archive_index", path.join(root, "ArchiveIndex.json"));
    }
  }

  const versionRecords: any[] =
    archive && typeof archive === "object" && Array.isArray(archive.versions)
      ? archive.versions
      : [];
  const versionById = new Map<string, any>();
  for (const item of versionRecords) {
    if (item && typeof item === "object" && item.id !== undefined && item.id !== null) {
      versionById.set(String(item.id), item);
    }
  }

  // Respect DownloadReport if weights were intentionally skipped in metadata-only mode
  const report = readJson<Record<string, any>>(path.join(root, "DownloadReport.json"), {});
  const weightsIntentionallySkipped =
    report?.download_options && report.download_options.model_files === false;

  const expectedPaths = new Set<string>();
  for (const [versionId, record] of versionById.entries()) {
    const relative = record.folder;
    const versionRoot = relative
      ? path.join(root, relative)
      : path.join(root, "Versions", `${safeName(record.name || "Version")} [${versionId}]`);
    const versionMetadata = readJson<Record<string, any>>(
      path.join(versionRoot, "VersionMetadata.json"),
      {}
    );
    let files: any[] = Array.isArray(versionMetadata?.files) ? versionMetadata.files : [];
    if (files.length === 0) {
      const filesManifest = readJson<any[]>(path.join(versionRoot, "FilesMetadata.json"), []);
      if (Array.isArray(filesManifest)) files = filesManifest;
    }

    for (const fileMeta of files) {
      if (!fileMeta || typeof fileMeta !== "object" || !fileMeta.name) continue;
      const target = path.join(versionRoot, "Files", path.basename(String(fileMeta.name)));
      expectedPaths.add(path.resolve(target).toLowerCase());

      let expectedSize: number | null = null;
      if (fileMeta.sizeKB !== undefined && fileMeta.sizeKB !== null) {
        const parsed = Math.round(Number(fileMeta.sizeKB) * 1024);
        if (Number.isFinite(parsed)) expectedSize = parsed;
      } else if (fileMeta.size !== undefined && fileMeta.size !== null) {
        const parsed = Number(fileMeta.size);
        if (Number.isFinite(parsed)) expectedSize = parsed;
      }

      const hashes = fileMeta.hashes || {};
      let expectedHash: string | null = null;
      if (hashes && typeof hashes === "object") {
        for (const [k, v] of Object.entries(hashes)) {
          if (k.replace(/-/g, "").toLowerCase() === "sha256" && v) {
            expectedHash = String(v);
            break;
          }
        }
      }

      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        if (!weightsIntentionallySkipped) {
          addIssue("missing_model_file", target, `Version ${versionId}`);
        }
      } else if (path.extname(target).toLowerCase() === ".safetensors") {
        const err = safetensorsError(target, expectedSize, expectedHash);
        if (err) {
          addIssue("invalid_model_file", target, err);
        }
      }
    }
  }

  try {
    const localFiles = walkFilesRecursive(
      root,
      (p) => path.extname(p).toLowerCase() === ".safetensors"
    );
    for (const filePath of localFiles) {
      if (!expectedPaths.has(path.resolve(filePath).toLowerCase())) {
        const err = safetensorsError(filePath);
        if (err) {
          addIssue("invalid_model_file", filePath, err);
        }
      }
    }
    const partialFiles = walkFilesRecursive(root, (p) => p.toLowerCase().endsWith(".part"));
    for (const filePath of partialFiles) {
      addIssue(
        "incomplete_download",
        filePath,
        "A partial download is present; it was not removed."
      );
    }
  } catch (error: any) {
    addIssue("file_scan_error", root, error?.message || String(error));
  }

  const modelId = entryModelId(entry, root);
  if (checkRemote && modelId && api) {
    try {
      const remote = await api.getModel(Number(modelId));
      const remoteVersions = await api.getAllVersions(remote);
      const remoteIds = new Set(
        remoteVersions
          .filter((v) => v && typeof v === "object" && v.id !== undefined && v.id !== null)
          .map((v) => String(v.id))
      );
      const missingVersions = Array.from(remoteIds)
        .filter((id) => !versionById.has(id))
        .sort();
      if (missingVersions.length > 0) {
        addIssue(
          "outdated_versions",
          path.join(root, "ArchiveIndex.json"),
          `Civitai has newer/unarchived version IDs: ${missingVersions.join(", ")}`
        );
      }

      for (const remoteVersion of remoteVersions) {
        const versionId = String(remoteVersion.id);
        const localRecord = versionById.get(versionId);
        if (!localRecord) continue;
        const relative = localRecord.folder;
        const versionRoot = relative
          ? path.join(root, relative)
          : path.join(
              root,
              "Versions",
              `${safeName(localRecord.name || "Version")} [${versionId}]`
            );
        for (const remoteFile of remoteVersion.files || []) {
          if (!remoteFile || typeof remoteFile !== "object" || !remoteFile.name) continue;
          const target = path.join(versionRoot, "Files", path.basename(String(remoteFile.name)));
          if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
            if (!weightsIntentionallySkipped) {
              addIssue(
                "missing_model_file",
                target,
                `Version ${versionId}; file is listed by Civitai.`
              );
            }
            continue;
          }

          let expectedSize: number | null = null;
          if (remoteFile.sizeKB !== undefined && remoteFile.sizeKB !== null) {
            const parsed = Math.round(Number(remoteFile.sizeKB) * 1024);
            if (Number.isFinite(parsed)) expectedSize = parsed;
          } else if (remoteFile.size !== undefined && remoteFile.size !== null) {
            const parsed = Number(remoteFile.size);
            if (Number.isFinite(parsed)) expectedSize = parsed;
          }
          const hashes = remoteFile.hashes || {};
          let expectedHash: string | null = null;
          if (hashes && typeof hashes === "object") {
            for (const [k, v] of Object.entries(hashes)) {
              if (k.replace(/-/g, "").toLowerCase() === "sha256" && v) {
                expectedHash = String(v);
                break;
              }
            }
          }

          if (expectedSize !== null && fs.statSync(target).size !== expectedSize) {
            addIssue(
              "outdated_model_file",
              target,
              `Version ${versionId}; Civitai now reports ${expectedSize.toLocaleString()} bytes.`
            );
          } else if (
            expectedHash &&
            sha256File(target).toLowerCase() !== expectedHash.toLowerCase()
          ) {
            addIssue(
              "outdated_model_file",
              target,
              `Version ${versionId}; SHA-256 differs from the current Civitai file.`
            );
          } else if (path.extname(target).toLowerCase() === ".safetensors") {
            const err = safetensorsError(target);
            if (err) addIssue("invalid_model_file", target, err);
          }
        }
      }

      const localUpdated =
        metadata && typeof metadata === "object" ? metadata.updatedAt : null;
      if (remote.updatedAt && localUpdated && remote.updatedAt !== localUpdated) {
        addIssue(
          "metadata_outdated",
          path.join(root, "Metadata.json"),
          `Local updatedAt ${localUpdated}; Civitai updatedAt ${remote.updatedAt}.`
        );
      }
    } catch (error: any) {
      addIssue("source_check_failed", root, error?.message || String(error));
    }
  }

  result.status = issues.length > 0 ? "needs_attention" : "healthy";
  return result;
}

export async function scanLibrary(
  libraryPath: string,
  downloads: string,
  settingsPath: string,
  entryId?: string | null,
  checkRemote = true,
  entryIds?: string[] | null
): Promise<Record<string, any>> {
  const library = readJson<Record<string, any>>(libraryPath, { anime: [] });
  const settings = readJson<Record<string, any>>(settingsPath, {});
  let api: CivitaiAPI | null = null;
  if (checkRemote) {
    const apiKey = settings.api_key || process.env.CIVITAI_API_KEY || null;
    const mature = settings?.content_preferences?.mature_content_enabled === true;
    const proxyUrl = settings.proxy_url || process.env.CIVITAI_PROXY_URL || null;
    api = new CivitaiAPI(apiKey, mature, proxyUrl);
  }

  const results: Record<string, any>[] = [];
  const requestedIds = new Set<string>(
    (entryIds || []).filter((v) => v !== undefined && v !== null && v !== "").map(String)
  );
  if (entryId !== undefined && entryId !== null && entryId !== "") {
    requestedIds.add(String(entryId));
  }

  for (const franchise of library.anime || []) {
    for (const entry of franchise.characters || []) {
      const key = String(entry.id || entry.folder || entry.name || "");
      if (requestedIds.size > 0 && !requestedIds.has(key)) {
        continue;
      }
      try {
        results.push(await scanEntry(entry, franchise, downloads, api, checkRemote));
      } catch (error: any) {
        results.push({
          entry_id: key,
          name: entry.name || entry.folder,
          franchise: franchise.name,
          path: "",
          status: "needs_attention",
          issues: [{ issue: "scan_failed", details: error?.message || String(error) }],
        });
      }
    }
  }

  const issues = results.flatMap((item) =>
    (item.issues || []).map((problem: any) => ({
      entry_id: item.entry_id,
      name: item.name,
      franchise: item.franchise,
      ...problem,
    }))
  );

  return {
    success: true,
    checked_entries: results.length,
    healthy_entries: results.filter((item) => item.status === "healthy").length,
    issue_count: issues.length,
    issues,
    entries: results,
  };
}

export async function updateEntry(
  entry: Record<string, any>,
  _franchise: Record<string, any>,
  downloads: string,
  settings: Record<string, any>,
  progressCallback?: ProgressCallback,
  downloadControl?: DownloadControl
): Promise<Record<string, any>> {
  const root = resolveEntryStoragePath(entry, downloads);
  const modelId = entryModelId(entry, root);
  if (!modelId) {
    throw new Error(
      "This entry has no Civitai model ID; local health checks are still available."
    );
  }
  if (entry.storage_type === "external") {
    throw new Error("Externally registered folders are not modified by Civitai repair.");
  }

  const apiKey = settings.api_key || process.env.CIVITAI_API_KEY || null;
  const mature = settings?.content_preferences?.mature_content_enabled === true;
  const proxyUrl = settings.proxy_url || process.env.CIVITAI_PROXY_URL || null;
  const api = new CivitaiAPI(apiKey, mature, proxyUrl);
  const model = await api.getModel(Number(modelId));
  if (!model || typeof model !== "object" || String(model.id) !== String(modelId)) {
    throw new Error("Civitai returned a different model ID; the archive was not changed.");
  }

  const versions = await api.getAllVersions(model);
  if (!versions || versions.length === 0) {
    throw new Error("Civitai returned no model versions; the archive was not changed.");
  }

  const oldArchive = readJson<Record<string, any>>(path.join(root, "ArchiveIndex.json"), {});
  const oldRecords = Array.isArray(oldArchive?.versions) ? oldArchive.versions : [];
  const records = new Map<string, Record<string, any>>();
  for (const item of oldRecords) {
    if (item && typeof item === "object" && item.id !== undefined && item.id !== null) {
      records.set(String(item.id), { ...item });
    }
  }

  const downloadModelFiles = Boolean(settings?.download?.model_files ?? false);
  const downloadImages = Boolean(settings?.download?.images ?? true);

  const completed: string[] = [];
  const errors: string[] = [];

  for (const version of versions) {
    if (downloadControl) await downloadControl.checkpoint();
    const versionId = version.id;
    if (versionId === undefined || versionId === null) {
      errors.push("Civitai returned a version without an ID.");
      continue;
    }

    const existingRecord = records.get(String(versionId)) || {};
    const existingFolder =
      typeof existingRecord.folder === "string" && existingRecord.folder.trim()
        ? existingRecord.folder
        : null;
    let versionFolderName = `${safeName(version.name || "Version")} [${versionId}]`;
    let versionFolder = path.join(root, "Versions", versionFolderName);
    if (existingFolder) {
      const candidate = path.resolve(root, existingFolder);
      const rel = path.relative(path.resolve(root), candidate);
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
        versionFolder = candidate;
      }
    }

    fs.mkdirSync(versionFolder, { recursive: true });
    versionFolderName = path.basename(versionFolder);
    fs.mkdirSync(path.join(versionFolder, "Files"), { recursive: true });

    writeJson(path.join(versionFolder, "VersionMetadata.json"), version);
    writeJson(path.join(versionFolder, "VersionInfo.json"), {
      id: versionId,
      name: version.name,
      baseModel: version.baseModel,
      createdAt: version.createdAt,
      updatedAt: version.updatedAt,
      trainedWords: version.trainedWords || [],
    });
    writeJson(path.join(versionFolder, "FilesMetadata.json"), version.files || []);
    saveDescription(path.join(versionFolder, "Description"), String(version.description || ""));

    const words = Array.isArray(version.trainedWords) ? version.trainedWords : [];
    const wordLines = words
      .filter(Boolean)
      .map((item: any) =>
        typeof item === "object" ? String(item.word || item.name || "") : String(item)
      )
      .filter(Boolean);
    fs.writeFileSync(
      path.join(versionFolder, "TriggerWords.txt"),
      wordLines.join("\n"),
      "utf-8"
    );

    const downloadResult = await downloadVersionAssets(
      api,
      version,
      versionFolder,
      { model_files: downloadModelFiles, images: downloadImages },
      progressCallback,
      downloadControl
    );
    if (Array.isArray(downloadResult.errors) && downloadResult.errors.length > 0) {
      errors.push(...downloadResult.errors);
    }

    records.set(String(versionId), {
      ...(records.get(String(versionId)) || {}),
      id: versionId,
      name: version.name,
      baseModel: version.baseModel,
      folder: `Versions/${versionFolderName}`,
      image_count: (version.images || []).length,
      file_count: (version.files || []).length,
    });
    completed.push(String(versionId));
  }

  writeJson(path.join(root, "Metadata.json"), model);
  writeJson(path.join(root, "ModelInfo.json"), {
    id: model.id,
    name: model.name,
    type: model.type,
    creator: model.creator,
    baseModels: model.baseModels || [],
    publishedAt: model.publishedAt,
    updatedAt: model.updatedAt,
    stats: model.stats || {},
  });
  saveDescription(path.join(root, "Description"), String(model.description || ""));

  const mergedRecords = Array.from(records.values()).sort(
    (a, b) =>
      String(a.createdAt || "").localeCompare(String(b.createdAt || "")) ||
      String(a.id || "").localeCompare(String(b.id || ""))
  );
  writeJson(path.join(root, "ArchiveIndex.json"), {
    ...oldArchive,
    model_id: model.id,
    name: model.name,
    creator: model.creator,
    type: model.type,
    all_model_versions_included: true,
    version_count: mergedRecords.length,
    versions: mergedRecords,
  });

  const versionsDir = path.join(root, "Versions");
  const checkpointFiles: string[] = [];
  if (fs.existsSync(versionsDir) && fs.statSync(versionsDir).isDirectory()) {
    for (const ver of fs.readdirSync(versionsDir, { withFileTypes: true })) {
      if (!ver.isDirectory()) continue;
      const filesDir = path.join(versionsDir, ver.name, "Files");
      if (!fs.existsSync(filesDir) || !fs.statSync(filesDir).isDirectory()) continue;
      for (const f of fs.readdirSync(filesDir, { withFileTypes: true })) {
        if (f.isFile() && f.name.toLowerCase().endsWith(".safetensors")) {
          checkpointFiles.push(`Versions/${ver.name}/Files/${f.name}`);
        }
      }
    }
  }
  checkpointFiles.sort();
  entry.checkpoint_files = checkpointFiles;
  entry.civitai_model_id = model.id;

  return {
    entry_id: String(entry.id || entry.folder || ""),
    name: entry.name || model.name,
    versions_refreshed: completed.length,
    versions_preserved: records.size - completed.length,
    files_downloaded: 0,
    errors,
  };
}
