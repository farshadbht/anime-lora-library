import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractCharacterName } from "./characterNaming.js";

export const CHECKPOINT_EXTENSIONS = new Set([
  ".safetensors",
  ".ckpt",
  ".pt",
  ".pth",
  ".bin",
]);

export const IGNORED_DIRECTORY_NAMES = new Set([
  ".git",
  ".venv",
  "__pycache__",
  ".cache",
  "node_modules",
  "temp",
  "tmp",
  "thumbnails",
]);

export function expandUser(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

export function canonicalPath(value: string): string {
  const expanded = expandUser(value);
  let resolved = path.resolve(expanded);
  try {
    resolved = fs.realpathSync(resolved);
  } catch {
    // keep resolved even if non-existent
  }
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function isSubPath(target: string, base: string): boolean {
  const rel = path.relative(path.resolve(base), path.resolve(target));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function sha256File(filePath: string, chunkSize = 1024 * 1024): string {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(chunkSize);
    while (true) {
      const bytesRead = fs.readSync(fd, buffer, 0, chunkSize, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
    return hash.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}

export function readModelMetadata(directory: string): Record<string, any> {
  const combined: Record<string, any> = {};
  for (const filename of ["Metadata.json", "ModelInfo.json", "model_info.json"]) {
    const filePath = path.join(directory, filename);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      continue;
    }
    try {
      const payload = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      if (payload && typeof payload === "object" && !Array.isArray(payload)) {
        for (const [key, value] of Object.entries(payload)) {
          if (
            !(key in combined) ||
            combined[key] === null ||
            combined[key] === undefined ||
            combined[key] === "" ||
            (Array.isArray(combined[key]) && combined[key].length === 0) ||
            (typeof combined[key] === "object" &&
              !Array.isArray(combined[key]) &&
              Object.keys(combined[key]).length === 0)
          ) {
            combined[key] = value;
          }
        }
      }
    } catch {
      continue;
    }
  }
  return combined;
}

export function isValidCivitaiArchive(directory: string): boolean {
  const payloads: Record<string, any> = {};
  for (const filename of ["Metadata.json", "ArchiveIndex.json"]) {
    const filePath = path.join(directory, filename);
    try {
      const lst = fs.lstatSync(filePath);
      if (lst.isSymbolicLink() || !lst.isFile()) {
        return false;
      }
      const payload = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return false;
      }
      payloads[filename] = payload;
    } catch {
      return false;
    }
  }
  const versions = payloads["ArchiveIndex.json"]?.versions ?? [];
  return (
    Array.isArray(versions) &&
    versions.every(
      (version: any) =>
        version && typeof version === "object" && version.id !== undefined && version.id !== null
    )
  );
}

function isVersionDirectory(name: string): boolean {
  return /^(?:v(?:ersion)?[\s._-]*\d+|version[\s._-]*.+|epoch[\s._-]*\d+|checkpoint[\s._-]*\d+)$/i.test(
    String(name || "").trim()
  );
}

export function recursiveCheckpointFiles(directory: string): string[] {
  const found: string[] = [];
  function walk(current: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (
          !IGNORED_DIRECTORY_NAMES.has(entry.name.toLowerCase()) &&
          !entry.name.startsWith(".")
        ) {
          walk(fullPath);
        }
      } else if (entry.isFile()) {
        if (CHECKPOINT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
          found.push(fullPath);
        }
      }
    }
  }
  walk(directory);
  return found.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

function directCheckpointFiles(directory: string): string[] {
  try {
    return fs
      .readdirSync(directory, { withFileTypes: true })
      .filter(
        (entry) =>
          !entry.isSymbolicLink() &&
          entry.isFile() &&
          CHECKPOINT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
      )
      .map((entry) => path.join(directory, entry.name))
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  } catch {
    return [];
  }
}

export interface ImportCandidate {
  candidate_key: string;
  name: string;
  group_kind: "civitai_archive" | "model_folder" | "loose_file";
  folder: string;
  storage_path: string;
  checkpoint_files: string[];
  file_paths: string[];
  file_count: number;
  total_bytes: number;
}

function buildCandidate(
  root: string,
  modelFolder: string,
  files: string[],
  groupKind: ImportCandidate["group_kind"]
): ImportCandidate {
  const resolvedRoot = fs.realpathSync(root);
  const resolvedFiles = files.map((item) => fs.realpathSync(item));
  for (const resolvedFile of resolvedFiles) {
    if (!isSubPath(resolvedFile, resolvedRoot)) {
      throw new Error("A checkpoint resolves outside the selected import folder.");
    }
  }
  const identity = resolvedFiles.map((item) => canonicalPath(item)).join("\n");
  const key = crypto.createHash("sha256").update(identity, "utf-8").digest("hex").slice(0, 24);
  let totalSize = 0;
  for (const item of resolvedFiles) {
    try {
      totalSize += fs.statSync(item).size;
    } catch {
      // ignore
    }
  }

  let name: string;
  let storagePath: string;
  if (groupKind === "loose_file") {
    name = path.basename(resolvedFiles[0], path.extname(resolvedFiles[0]));
    storagePath = path.dirname(resolvedFiles[0]);
  } else {
    storagePath = fs.realpathSync(modelFolder);
    name = path.basename(storagePath) || path.basename(resolvedRoot);
  }

  const metadataName = groupKind !== "loose_file" ? readModelMetadata(storagePath).name : null;
  if (metadataName) {
    const normalized = extractCharacterName(String(metadataName));
    if (normalized && normalized !== "Unknown Character") {
      name = normalized;
    }
  } else if (groupKind === "loose_file") {
    const normalized = extractCharacterName(name);
    if (normalized && normalized !== "Unknown Character") {
      name = normalized;
    }
  }

  return {
    candidate_key: key,
    name,
    group_kind: groupKind,
    folder: storagePath,
    storage_path: storagePath,
    checkpoint_files: resolvedFiles.map((item) =>
      path.relative(storagePath, item).split(path.sep).join("/")
    ),
    file_paths: resolvedFiles,
    file_count: resolvedFiles.length,
    total_bytes: totalSize,
  };
}

export function scanImportFolder(folder: unknown): {
  root: string;
  candidate_count: number;
  checkpoint_count: number;
  total_bytes: number;
  candidates: ImportCandidate[];
  invalid_folders: Array<{ folder: string; name: string; reason: string }>;
  invalid_count: number;
  warnings: Array<{ folder: string; name: string; reason: string }>;
  warning_count: number;
} {
  if (typeof folder !== "string" || !folder.trim()) {
    throw new Error("Choose an existing folder to scan.");
  }
  const cleaned = folder.trim().replace(/^["']+|["']+$/g, "").trim();
  if (!cleaned) {
    throw new Error("Choose an existing folder to scan.");
  }
  let root: string;
  try {
    root = fs.realpathSync(expandUser(cleaned));
    if (!fs.statSync(root).isDirectory()) {
      throw new Error("Not a directory");
    }
  } catch {
    throw new Error("Choose an existing folder to scan.");
  }

  const candidates: ImportCandidate[] = [];
  const invalidFolders: Array<{ folder: string; name: string; reason: string }> = [];
  const warnings: Array<{ folder: string; name: string; reason: string }> = [];
  const recognizedMetadataNames = new Set([
    "metadata.json",
    "modelinfo.json",
    "model_info.json",
    "archiveindex.json",
    "index.html",
  ]);

  const hasRecognizedMetadata = (dir: string): boolean => {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      return entries.some(
        (item) => item.isFile() && recognizedMetadataNames.has(item.name.toLowerCase())
      );
    } catch {
      return false;
    }
  };

  if (
    fs.existsSync(path.join(root, "Metadata.json")) &&
    fs.existsSync(path.join(root, "ArchiveIndex.json"))
  ) {
    const archiveFiles = recursiveCheckpointFiles(root);
    if (archiveFiles.length > 0) {
      const archiveCandidate = buildCandidate(root, root, archiveFiles, "civitai_archive");
      const metadata = readModelMetadata(root);
      if (metadata.name) {
        const cleaned = extractCharacterName(String(metadata.name));
        if (cleaned && cleaned !== "Unknown Character") {
          archiveCandidate.name = cleaned;
        }
      }
      if (!isValidCivitaiArchive(root)) {
        warnings.push({
          folder: root,
          name: path.basename(root),
          reason:
            "Checkpoint files were found, but Civitai archive metadata is missing or invalid. The model can still be registered as an external folder.",
        });
      }
      candidates.push(archiveCandidate);
      return {
        root,
        candidate_count: 1,
        checkpoint_count: archiveCandidate.file_count,
        total_bytes: archiveCandidate.total_bytes,
        candidates,
        invalid_folders: invalidFolders,
        invalid_count: invalidFolders.length,
        warnings,
        warning_count: warnings.length,
      };
    }
    invalidFolders.push({
      folder: root,
      name: path.basename(root),
      reason: "Recognized Civitai archive metadata was found, but no checkpoint files exist.",
    });
    return {
      root,
      candidate_count: 0,
      checkpoint_count: 0,
      total_bytes: 0,
      candidates: [],
      invalid_folders: invalidFolders,
      invalid_count: invalidFolders.length,
      warnings,
      warning_count: warnings.length,
    };
  }

  if (hasRecognizedMetadata(root) && recursiveCheckpointFiles(root).length === 0) {
    invalidFolders.push({
      folder: root,
      name: path.basename(root),
      reason: "Recognized model metadata was found, but no checkpoint files exist.",
    });
  }

  const rootDirectFiles = directCheckpointFiles(root);
  const rootChildren = fs
    .readdirSync(root, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.isSymbolicLink() &&
        !entry.name.startsWith(".") &&
        !IGNORED_DIRECTORY_NAMES.has(entry.name.toLowerCase()) &&
        recursiveCheckpointFiles(path.join(root, entry.name)).length > 0
    )
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

  if (
    rootChildren.length > 0 &&
    rootChildren.every((child) => isVersionDirectory(child.name))
  ) {
    const versionFiles = recursiveCheckpointFiles(root);
    if (versionFiles.length > 0) {
      candidates.push(buildCandidate(root, root, versionFiles, "model_folder"));
      return {
        root,
        candidate_count: candidates.length,
        checkpoint_count: candidates.reduce((s, item) => s + item.file_count, 0),
        total_bytes: candidates.reduce((s, item) => s + item.total_bytes, 0),
        candidates,
        invalid_folders: invalidFolders,
        invalid_count: invalidFolders.length,
        warnings,
        warning_count: warnings.length,
      };
    }
  }

  for (const filePath of rootDirectFiles) {
    candidates.push(buildCandidate(root, root, [filePath], "loose_file"));
  }

  function walkSubtree(currentPath: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentPath, { withFileTypes: true });
    } catch {
      return;
    }

    const dirs = entries
      .filter(
        (e) =>
          e.isDirectory() &&
          !e.isSymbolicLink() &&
          !IGNORED_DIRECTORY_NAMES.has(e.name.toLowerCase()) &&
          !e.name.startsWith(".")
      )
      .map((e) => e.name)
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

    const filenames = entries.filter((e) => e.isFile()).map((e) => e.name);

    if (currentPath !== root) {
      const hasMetaFile = filenames.some((name) =>
        recognizedMetadataNames.has(name.toLowerCase())
      );
      if (hasMetaFile && recursiveCheckpointFiles(currentPath).length === 0) {
        invalidFolders.push({
          folder: currentPath,
          name: path.basename(currentPath),
          reason: "Recognized model metadata was found, but no checkpoint files exist.",
        });
        if (
          fs.existsSync(path.join(currentPath, "Metadata.json")) &&
          fs.existsSync(path.join(currentPath, "ArchiveIndex.json"))
        ) {
          return;
        }
      }

      if (
        fs.existsSync(path.join(currentPath, "Metadata.json")) &&
        fs.existsSync(path.join(currentPath, "ArchiveIndex.json"))
      ) {
        const archiveFiles = recursiveCheckpointFiles(currentPath);
        if (archiveFiles.length > 0) {
          const archiveCandidate = buildCandidate(
            root,
            currentPath,
            archiveFiles,
            "civitai_archive"
          );
          const metadata = readModelMetadata(currentPath);
          if (metadata.name) {
            const cleaned = extractCharacterName(String(metadata.name));
            if (cleaned && cleaned !== "Unknown Character") {
              archiveCandidate.name = cleaned;
            }
          }
          if (!isValidCivitaiArchive(currentPath)) {
            warnings.push({
              folder: currentPath,
              name: path.basename(currentPath),
              reason:
                "Checkpoint files were found, but Civitai archive metadata is missing or invalid. The model can still be registered as an external folder.",
            });
          }
          candidates.push(archiveCandidate);
          return;
        }
      }

      const files = directCheckpointFiles(currentPath);
      const versionChildren = dirs
        .map((name) => path.join(currentPath, name))
        .filter((dirPath) => recursiveCheckpointFiles(dirPath).length > 0);
      if (
        versionChildren.length > 0 &&
        versionChildren.every((child) => isVersionDirectory(path.basename(child)))
      ) {
        const groupedFiles = recursiveCheckpointFiles(currentPath);
        if (groupedFiles.length > 0) {
          candidates.push(buildCandidate(root, currentPath, groupedFiles, "model_folder"));
          return;
        }
      }

      if (files.length > 0) {
        candidates.push(buildCandidate(root, currentPath, files, "model_folder"));
      }
    }

    for (const dirName of dirs) {
      walkSubtree(path.join(currentPath, dirName));
    }
  }

  walkSubtree(root);

  candidates.sort(
    (a, b) =>
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
      a.candidate_key.localeCompare(b.candidate_key)
  );

  return {
    root,
    candidate_count: candidates.length,
    checkpoint_count: candidates.reduce((s, item) => s + item.file_count, 0),
    total_bytes: candidates.reduce((s, item) => s + item.total_bytes, 0),
    candidates,
    invalid_folders: invalidFolders,
    invalid_count: invalidFolders.length,
    warnings,
    warning_count: warnings.length,
  };
}

function entryCheckpointPathsRaw(entry: Record<string, any>, managedRoot: string): string[] {
  const results: string[] = [];
  const stored = entry.checkpoint_files;
  const storagePath = entry.storage_path;
  if (Array.isArray(stored) && storagePath) {
    const base = String(storagePath);
    for (const item of stored) {
      if (typeof item !== "string") continue;
      results.push(path.isAbsolute(item) ? item : path.join(base, item));
    }
    return results;
  }

  const folder = entry.folder;
  if (typeof folder === "string" && folder) {
    const folderPath = path.isAbsolute(folder) ? folder : path.join(managedRoot, folder);
    const versionsRoot = path.join(folderPath, "Versions");
    if (fs.existsSync(versionsRoot) && fs.statSync(versionsRoot).isDirectory()) {
      for (const ver of fs.readdirSync(versionsRoot, { withFileTypes: true })) {
        if (!ver.isDirectory()) continue;
        const filesDir = path.join(versionsRoot, ver.name, "Files");
        if (!fs.existsSync(filesDir) || !fs.statSync(filesDir).isDirectory()) continue;
        for (const f of fs.readdirSync(filesDir, { withFileTypes: true })) {
          if (f.isFile() && CHECKPOINT_EXTENSIONS.has(path.extname(f.name).toLowerCase())) {
            results.push(path.join(filesDir, f.name));
          }
        }
      }
    }
  }
  return results;
}

export function entryModelId(entry: Record<string, any>, managedRoot: string): string | null {
  if (entry.civitai_model_id !== undefined && entry.civitai_model_id !== null) {
    return String(entry.civitai_model_id);
  }
  const storage = entry.storage_path;
  let folder = storage ? String(storage) : String(entry.folder || "");
  if (!path.isAbsolute(folder)) {
    folder = path.join(managedRoot, folder);
  }
  const payload = readModelMetadata(folder);
  const value = payload.id ?? payload.modelId ?? payload.model_id;
  return value !== undefined && value !== null ? String(value) : null;
}

export function findImportDuplicates(
  candidates: ImportCandidate[],
  library: Record<string, any>,
  managedRoot: string
): Record<string, Array<{ kind: string; entry: string; name?: string }>> {
  const existingPaths = new Map<string, string>();
  const existingBySize = new Map<number, Array<{ path: string; entryId: string }>>();
  const existingModelIds = new Map<string, string[]>();

  for (const franchise of library.anime || []) {
    for (const entry of franchise.characters || []) {
      const entryId = String(entry.id || entry.folder || "");
      const modelId = entryModelId(entry, managedRoot);
      if (modelId) {
        if (!existingModelIds.has(modelId)) existingModelIds.set(modelId, []);
        existingModelIds.get(modelId)!.push(entryId);
      }
      for (const filePath of entryCheckpointPathsRaw(entry, managedRoot)) {
        try {
          const resolved = fs.realpathSync(filePath);
          const stat = fs.statSync(resolved);
          if (!stat.isFile()) continue;
          existingPaths.set(canonicalPath(resolved), entryId);
          if (!existingBySize.has(stat.size)) existingBySize.set(stat.size, []);
          existingBySize.get(stat.size)!.push({ path: resolved, entryId });
        } catch {
          continue;
        }
      }
    }
  }

  const hashCache = new Map<string, string>();
  const cachedHash = (filePath: string): string => {
    const key = canonicalPath(filePath);
    if (!hashCache.has(key)) {
      hashCache.set(key, sha256File(filePath));
    }
    return hashCache.get(key)!;
  };

  const duplicateMap: Record<
    string,
    Array<{ kind: string; entry: string; name?: string }>
  > = {};
  const batchPaths = new Map<string, ImportCandidate>();
  const batchBySize = new Map<
    number,
    Array<{ path: string; candidate: ImportCandidate }>
  >();
  const batchModelIds = new Map<string, ImportCandidate>();

  for (const candidate of candidates) {
    const matches: Array<{ kind: string; entry: string; name?: string }> = [];
    for (const filePath of candidate.file_paths) {
      const key = canonicalPath(filePath);
      if (existingPaths.has(key)) {
        matches.push({ kind: "same_path", entry: existingPaths.get(key)! });
        continue;
      }
      if (batchPaths.has(key)) {
        const prior = batchPaths.get(key)!;
        matches.push({
          kind: "same_import_batch",
          entry: prior.candidate_key,
          name: prior.name,
        });
        continue;
      }
      let size: number;
      try {
        size = fs.statSync(filePath).size;
      } catch {
        continue;
      }
      let found = false;
      for (const item of existingBySize.get(size) || []) {
        try {
          if (cachedHash(filePath) === cachedHash(item.path)) {
            matches.push({ kind: "same_content", entry: item.entryId });
            found = true;
            break;
          }
        } catch {
          continue;
        }
      }
      if (!found) {
        for (const item of batchBySize.get(size) || []) {
          try {
            if (cachedHash(filePath) === cachedHash(item.path)) {
              matches.push({
                kind: "same_import_batch",
                entry: item.candidate.candidate_key,
                name: item.candidate.name,
              });
              found = true;
              break;
            }
          } catch {
            continue;
          }
        }
      }
    }

    const metadata = readModelMetadata(candidate.storage_path);
    const rawModelId = metadata.id ?? metadata.modelId ?? metadata.model_id;
    const modelId =
      rawModelId !== undefined && rawModelId !== null ? String(rawModelId) : null;
    if (modelId && existingModelIds.has(modelId)) {
      matches.push({ kind: "same_civitai_model", entry: existingModelIds.get(modelId)![0] });
    } else if (modelId && batchModelIds.has(modelId)) {
      const prior = batchModelIds.get(modelId)!;
      matches.push({
        kind: "same_import_batch",
        entry: prior.candidate_key,
        name: prior.name,
      });
    }

    const uniqueMatches: Array<{ kind: string; entry: string; name?: string }> = [];
    const seenMatches = new Set<string>();
    for (const match of matches) {
      const marker = `${match.kind}::${match.entry}`;
      if (!seenMatches.has(marker)) {
        uniqueMatches.push(match);
        seenMatches.add(marker);
      }
    }
    if (uniqueMatches.length > 0) {
      duplicateMap[candidate.candidate_key] = uniqueMatches;
    }

    for (const filePath of candidate.file_paths) {
      try {
        const resolved = fs.realpathSync(filePath);
        batchPaths.set(canonicalPath(resolved), candidate);
        const size = fs.statSync(resolved).size;
        if (!batchBySize.has(size)) batchBySize.set(size, []);
        batchBySize.get(size)!.push({ path: resolved, candidate });
      } catch {
        continue;
      }
    }
    if (modelId) {
      batchModelIds.set(modelId, candidate);
    }
  }

  return duplicateMap;
}

export function configuredDownloadDirectory(
  projectRoot: string,
  settings: Record<string, any> | null | undefined
): string {
  const resolvedProject = path.resolve(projectRoot);
  const rawValue = settings?.download_directory || "downloads";
  if (typeof rawValue !== "string" || !rawValue.trim()) {
    throw new Error("The download directory must be a valid folder path.");
  }
  const cleaned = rawValue.trim().replace(/^["']+|["']+$/g, "").trim();
  if (!cleaned) {
    throw new Error("The download directory must be a valid folder path.");
  }
  const expanded = expandUser(cleaned);
  const resolved = path.isAbsolute(expanded)
    ? path.resolve(expanded)
    : path.resolve(resolvedProject, expanded);
  fs.mkdirSync(resolved, { recursive: true });
  if (!fs.statSync(resolved).isDirectory()) {
    throw new Error("The configured download location is not a directory.");
  }
  return resolved;
}

export function canonicalLibraryFile(projectRoot: string): string {
  return path.join(path.resolve(projectRoot), "config", "library.json");
}

export function resolveEntryStoragePath(
  entry: Record<string, any>,
  managedRoot: string
): string {
  const stored = entry.storage_path;
  if (typeof stored === "string" && stored.trim()) {
    return path.resolve(expandUser(stored));
  }
  const folder = entry.folder;
  if (typeof folder !== "string" || !folder.trim()) {
    throw new Error("The library entry has no storage location.");
  }
  const expanded = expandUser(folder);
  return path.isAbsolute(expanded)
    ? path.resolve(expanded)
    : path.resolve(managedRoot, expanded);
}

export function reconcileMissingManagedEntries(
  library: Record<string, any>,
  managedRoots: string[]
): number {
  const roots: string[] = [];
  for (const val of managedRoots || []) {
    try {
      const resolved = path.resolve(expandUser(val));
      if (!roots.includes(resolved) && fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        roots.push(resolved);
      }
    } catch {
      continue;
    }
  }
  if (roots.length === 0) return 0;

  const locationsByModelId = new Map<
    string,
    Array<{ root: string; folderPath: string; versionIds: Set<string> }>
  >();

  for (const root of roots) {
    const walk = (current: string) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        return;
      }
      const filenames = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
      if (filenames.has("Metadata.json")) {
        if (
          !isValidCivitaiArchive(current) ||
          recursiveCheckpointFiles(current).length === 0
        ) {
          return;
        }
        try {
          const meta = JSON.parse(
            fs.readFileSync(path.join(current, "Metadata.json"), "utf-8")
          );
          const modelId = meta && typeof meta === "object" ? meta.id : null;
          if (modelId !== undefined && modelId !== null && String(modelId).trim()) {
            const archive = JSON.parse(
              fs.readFileSync(path.join(current, "ArchiveIndex.json"), "utf-8")
            );
            const versionIds = new Set<string>(
              (archive?.versions || [])
                .filter((v: any) => v && typeof v === "object" && v.id !== undefined && v.id !== null)
                .map((v: any) => String(v.id))
            );
            const key = String(modelId);
            if (!locationsByModelId.has(key)) locationsByModelId.set(key, []);
            locationsByModelId.get(key)!.push({
              root,
              folderPath: path.resolve(current),
              versionIds,
            });
          }
        } catch {
          // ignore
        }
        return;
      }

      const dirs = entries
        .filter(
          (e) =>
            e.isDirectory() &&
            !IGNORED_DIRECTORY_NAMES.has(e.name.toLowerCase()) &&
            !e.name.startsWith(".")
        )
        .map((e) => e.name)
        .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
      for (const d of dirs) {
        walk(path.join(current, d));
      }
    };
    walk(root);
  }

  let repaired = 0;
  for (const franchise of library.anime || []) {
    if (!franchise || typeof franchise !== "object") continue;
    for (const entry of franchise.characters || []) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.storage_type === "external") continue;
      try {
        const currentPath = resolveEntryStoragePath(entry, roots[0]);
        if (fs.existsSync(currentPath) && fs.statSync(currentPath).isDirectory()) {
          continue;
        }
      } catch {
        continue;
      }

      let modelId = entry.civitai_model_id;
      if (modelId === undefined || modelId === null) {
        const folderHint = String(entry.storage_path || entry.folder || "");
        const match = path.basename(folderHint).match(/\[(\d+)\]$/);
        if (match) modelId = match[1];
      }
      if (modelId === undefined || modelId === null) continue;

      const matchingArchives = locationsByModelId.get(String(modelId)) || [];
      let matches = Array.from(new Set(matchingArchives.map((item) => item.folderPath))).sort(
        (a, b) => a.toLowerCase().localeCompare(b.toLowerCase())
      );

      let selected: { root: string; folderPath: string } | null = null;
      if (matches.length !== 1) {
        const expectedVersions = new Set<string>();
        const folderHint = String(entry.storage_path || entry.folder || "");
        for (const match of folderHint.matchAll(/\[(\d+)\]/g)) {
          expectedVersions.add(match[1]);
        }
        if (Array.isArray(entry.version_ids)) {
          for (const val of entry.version_ids) {
            if (val !== undefined && val !== null) expectedVersions.add(String(val));
          }
        }
        if (expectedVersions.size > 0) {
          const versionMatches = new Set(
            matchingArchives
              .filter((item) =>
                Array.from(expectedVersions).every((v) => item.versionIds.has(v))
              )
              .map((item) => item.folderPath)
          );
          if (versionMatches.size === 1) {
            matches = Array.from(versionMatches);
          }
        }
      }

      if (matches.length !== 1) continue;
      const target = matches[0];
      const containingRoots = roots.filter((r) => isSubPath(target, r));
      if (containingRoots.length === 0) continue;
      const bestRoot = containingRoots.sort(
        (a, b) => b.split(path.sep).length - a.split(path.sep).length
      )[0];
      selected = { root: bestRoot, folderPath: target };

      const relative = path
        .relative(selected.root, selected.folderPath)
        .split(path.sep)
        .join("/");
      entry.storage_path = selected.folderPath;
      entry.folder = relative;
      entry.storage_type = "managed";

      const stored = entry.checkpoint_files;
      const validStored: string[] = [];
      if (Array.isArray(stored)) {
        for (const value of stored) {
          if (typeof value !== "string") continue;
          const candidate = path.isAbsolute(value)
            ? value
            : path.join(selected.folderPath, value);
          try {
            const resolved = fs.realpathSync(candidate);
            if (
              isSubPath(resolved, selected.folderPath) &&
              fs.statSync(resolved).isFile() &&
              CHECKPOINT_EXTENSIONS.has(path.extname(resolved).toLowerCase())
            ) {
              validStored.push(value);
            }
          } catch {
            continue;
          }
        }
      }
      if (validStored.length === 0) {
        const discovered = recursiveCheckpointFiles(selected.folderPath);
        entry.checkpoint_files = discovered.map((item) =>
          path.relative(selected.folderPath, item).split(path.sep).join("/")
        );
      } else {
        entry.checkpoint_files = validStored;
      }
      repaired++;
    }
  }
  return repaired;
}

export function checkpointPathsForEntry(
  entry: Record<string, any>,
  managedRoot: string
): string[] {
  const stored = entry.checkpoint_files;
  const root = resolveEntryStoragePath(entry, managedRoot);
  if (Array.isArray(stored) && stored.length > 0) {
    const paths: string[] = [];
    for (const value of stored) {
      if (typeof value !== "string") continue;
      const resolved = path.isAbsolute(value)
        ? path.resolve(value)
        : path.resolve(root, value);
      paths.push(resolved);
    }
    return paths;
  }

  const versionsDir = path.join(root, "Versions");
  if (!fs.existsSync(versionsDir) || !fs.statSync(versionsDir).isDirectory()) {
    return [];
  }
  const found: string[] = [];
  for (const ver of fs.readdirSync(versionsDir, { withFileTypes: true })) {
    if (!ver.isDirectory()) continue;
    const filesDir = path.join(versionsDir, ver.name, "Files");
    if (!fs.existsSync(filesDir) || !fs.statSync(filesDir).isDirectory()) continue;
    for (const f of fs.readdirSync(filesDir, { withFileTypes: true })) {
      if (f.isFile() && CHECKPOINT_EXTENSIONS.has(path.extname(f.name).toLowerCase())) {
        found.push(path.join(filesDir, f.name));
      }
    }
  }
  return found.sort();
}

export function checkpointFolderForEntry(
  entry: Record<string, any>,
  managedRoot: string,
  versionId?: string | number | null
): string {
  const files: string[] = [];
  const entryRoot = path.resolve(resolveEntryStoragePath(entry, managedRoot));
  for (const candidate of checkpointPathsForEntry(entry, managedRoot)) {
    try {
      const resolved = fs.realpathSync(candidate);
      if (!isSubPath(resolved, entryRoot)) continue;
      if (!fs.statSync(resolved).isFile()) continue;
      if (path.extname(resolved).toLowerCase() !== ".safetensors") continue;
      if (
        versionId !== undefined &&
        versionId !== null &&
        String(versionId) !== "" &&
        !resolved.split(path.sep).some((part) => part.includes(`[${versionId}]`))
      ) {
        continue;
      }
      files.push(resolved);
    } catch {
      continue;
    }
  }

  if (files.length === 0) {
    if (versionId !== undefined && versionId !== null && String(versionId) !== "") {
      throw new Error(`No .safetensors files were found for version ${versionId}.`);
    }
    throw new Error("No existing .safetensors files were found for this LoRA.");
  }

  const parents = Array.from(new Set(files.map((item) => path.dirname(item)))).sort((a, b) =>
    a.toLowerCase().localeCompare(b.toLowerCase())
  );
  if (parents.length === 1) {
    return parents[0];
  }

  // Common ancestor path
  const splitParents = parents.map((p) => path.resolve(p).split(path.sep));
  const minLen = Math.min(...splitParents.map((s) => s.length));
  const commonParts: string[] = [];
  for (let i = 0; i < minLen; i++) {
    const val = splitParents[0][i];
    if (splitParents.every((parts) => parts[i] === val)) {
      commonParts.push(val);
    } else {
      break;
    }
  }
  const common = commonParts.join(path.sep) || entryRoot;
  if (fs.existsSync(common) && fs.statSync(common).isDirectory()) {
    return common;
  }
  return entryRoot;
}

export function migrateLibraryIndex(oldPath: string, newPath: string): boolean {
  if (fs.existsSync(newPath)) {
    return false;
  }
  fs.mkdirSync(path.dirname(newPath), { recursive: true });
  let payload: any = { anime: [] };
  if (fs.existsSync(oldPath) && fs.statSync(oldPath).isFile()) {
    try {
      payload = JSON.parse(fs.readFileSync(oldPath, "utf-8"));
    } catch {
      payload = { anime: [] };
    }
  }
  const tmp = `${newPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf-8");
  fs.renameSync(tmp, newPath);
  return true;
}

export function findCivitaiAssetDuplicates(
  modelFiles: any[],
  library: Record<string, any>,
  managedRoot: string
): Array<{ filename: string; entry_id: string; franchise: string; path: string }> {
  const existingBySize = new Map<
    number,
    Array<{ path: string; entryId: string; franchiseName: string }>
  >();

  for (const franchise of library.anime || []) {
    for (const entry of franchise.characters || []) {
      const entryId = String(entry.id || entry.folder || "");
      for (const candidate of entryCheckpointPathsRaw(entry, managedRoot)) {
        try {
          const resolved = fs.realpathSync(candidate);
          const stat = fs.statSync(resolved);
          if (stat.isFile()) {
            if (!existingBySize.has(stat.size)) existingBySize.set(stat.size, []);
            existingBySize.get(stat.size)!.push({
              path: resolved,
              entryId,
              franchiseName: franchise.name,
            });
          }
        } catch {
          continue;
        }
      }
    }
  }

  const duplicates: Array<{
    filename: string;
    entry_id: string;
    franchise: string;
    path: string;
  }> = [];
  const hashCache = new Map<string, string | null>();

  for (const modelFile of modelFiles || []) {
    if (!modelFile || typeof modelFile !== "object") continue;
    const hashes = modelFile.hashes;
    if (!hashes || typeof hashes !== "object") continue;
    let expectedHash: string | null = null;
    for (const [key, value] of Object.entries(hashes)) {
      if (key.replace(/-/g, "").toLowerCase() === "sha256" && value) {
        expectedHash = String(value).trim().toLowerCase();
        break;
      }
    }
    if (!expectedHash) continue;

    const sizeKb = Number(modelFile.sizeKB);
    if (!Number.isFinite(sizeKb)) continue;
    const expectedSize = Math.round(sizeKb * 1024);

    for (let size = Math.max(0, expectedSize - 16); size <= expectedSize + 16; size++) {
      for (const item of existingBySize.get(size) || []) {
        const key = canonicalPath(item.path);
        if (!hashCache.has(key)) {
          try {
            hashCache.set(key, sha256File(item.path).toLowerCase());
          } catch {
            hashCache.set(key, null);
          }
        }
        if (hashCache.get(key) === expectedHash) {
          const record = {
            filename: String(modelFile.name || ""),
            entry_id: item.entryId,
            franchise: String(item.franchiseName || ""),
            path: item.path,
          };
          if (
            !duplicates.some(
              (d) =>
                d.filename === record.filename &&
                d.entry_id === record.entry_id &&
                d.path === record.path
            )
          ) {
            duplicates.push(record);
          }
        }
      }
    }
  }

  return duplicates;
}
