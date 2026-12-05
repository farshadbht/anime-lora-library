import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import express, { Request, Response } from "express";
import multer from "multer";
import { renderBulkImportPage } from "./src/bulkImport.js";
import { CivitaiAPI } from "./src/civitaiApi.js";
import { renderDownloadCenterPage } from "./src/downloadCenter.js";
import { EMBEDDED_APP_ASSETS } from "./src/embeddedAssets.js";
import { generateLibrary } from "./src/generateLibrary.js";
import {
  addCharacter,
  applyCharacterNameUpdates,
  checkCharacterNames,
  chooseDestinationFolder,
  clearCivitaiApiKey,
  copyBulkSafetensorsToFolder,
  copySafetensorsToFolder,
  createFranchise,
  deleteCharacterForever,
  DOWNLOAD_JOBS,
  editFranchise,
  exportLoraArchiveZip,
  exportLoraArchiveZipToFolder,
  findLibraryEntry,
  getAppSettings,
  getCivitaiModelPreviews,
  getDataRoot,
  getDownloadsDir,
  getLibraryViewData,
  getLoraDetailViewData,
  getManageViewData,
  getPageCacheDir,
  getProjectRoot,
  getSearchPreferences,
  importExternalModels,
  importFromCivitaiJson,
  importUploadedFiles,
  initializeData,
  libraryHealthCheck,
  moveCharacter,
  moveCharacters,
  openArchiveFolder,
  removeCharacter,
  removeSafetensorsFromComfyui,
  resolveCivitaiMetadata,
  restoreCharacter,
  runLibraryMaintenance,
  saveCivitaiApiKey,
  scanExternalModels,
  searchCivitaiModels,
  startBatchDownloads,
  suggestCreators,
  testCivitaiApiKey,
  updateComfyuiLoraDirectory,
  updateContentPreference,
  updateDownloadPreferences,
  updateLoraMetadata,
  updateProxyUrl,
  updateSearchPreferences,
  updateStorageDirectory,
} from "./src/libraryService.js";
import { isSubPath, resolveEntryStoragePath } from "./src/libraryStorage.js";
import { isCompiledBinary, resolveProjectAndDataRoots } from "./src/runtimePaths.js";
import { handleWindowsLifecycleIfNeeded, launchDesktopWindow } from "./src/windowsDesktop.js";
import { renderLibraryView } from "./src/views/libraryView.js";
import { renderLoraDetailView } from "./src/views/loraDetailView.js";
import { renderManageView } from "./src/views/manageView.js";

function loadLocalEnvFiles(): void {
  const { projectRoot, dataRoot } = resolveProjectAndDataRoots();
  const candidates = [
    path.join(dataRoot, ".env"),
    path.join(dataRoot, "config", ".env"),
    path.join(projectRoot, ".env"),
  ];
  for (const envPath of candidates) {
    try {
      if (!fs.existsSync(envPath) || !fs.statSync(envPath).isFile()) continue;
      const lines = fs.readFileSync(envPath, "utf-8").split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const eqIdx = line.indexOf("=");
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (key && process.env[key] === undefined && val) {
          process.env[key] = val;
        }
      }
    } catch {
      // ignore unreadable optional .env
    }
  }
}

if (handleWindowsLifecycleIfNeeded()) {
  // Handled installer/uninstaller GUI flow and exited
}

loadLocalEnvFiles();
initializeData();
generateLibrary();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = isCompiledBinary() && process.platform === "win32" ? "127.0.0.1" : "0.0.0.0";

const NO_STORE = "no-store, no-cache, must-revalidate, max-age=0";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 150 * 1024 * 1024,
    files: 500,
  },
});

app.use(express.json({ limit: "20mb" }));

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

function sendJsonError(res: Response, error: unknown, status = 400): void {
  res.setHeader("Cache-Control", NO_STORE);
  const message =
    error instanceof Error ? error.message : typeof error === "string" ? error : String(error);
  res.status(status).json({ success: false, error: message });
}

// Dynamic HTML Views
app.get(["/", "/downloads/index.html"], (_req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.type("html").send(renderLibraryView(getLibraryViewData()));
  } catch (error) {
    res.status(500).type("text").send(error instanceof Error ? error.message : String(error));
  }
});

app.get(["/manage", "/manage/", "/downloads/manage.html"], (_req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.type("html").send(renderManageView(getManageViewData()));
  } catch (error) {
    res.status(500).type("text").send(error instanceof Error ? error.message : String(error));
  }
});

app.get(["/downloads", "/downloads/"], (_req, res) => {
  res.setHeader("Cache-Control", NO_STORE);
  res.type("html").send(renderDownloadCenterPage());
});

app.get(["/bulk-import", "/bulk-import/"], (_req, res) => {
  res.setHeader("Cache-Control", NO_STORE);
  res.type("html").send(renderBulkImportPage());
});

app.get("/lora/:entryId", (req, res) => {
  try {
    const entryId = String(req.params.entryId || "").trim();
    const viewData = getLoraDetailViewData(entryId);
    if (!viewData) {
      res.status(404).type("html").send(
        `<!doctype html><html><body style="background:#13141a;color:#f0f0f5;font-family:sans-serif;padding:40px;"><h1>LoRA not found</h1><p>This entry does not exist in the library index.</p><a href="/downloads/index.html" style="color:#c7a9ef;">&larr; Back to Library</a></body></html>`
      );
      return;
    }
    res.setHeader("Cache-Control", NO_STORE);
    res.type("html").send(renderLoraDetailView(viewData));
  } catch (error) {
    res.status(500).type("text").send(error instanceof Error ? error.message : String(error));
  }
});

process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
});

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason);
});

app.get("/lora/:entryId/export.zip", async (req, res) => {
  try {
    const entryId = String(req.params.entryId || "").trim();
    const filename =
      typeof req.query?.filename === "string" ? req.query.filename : undefined;
    await exportLoraArchiveZip(entryId, res, filename);
  } catch (error) {
    if (!res.headersSent) {
      res.removeHeader("Content-Type");
      res.removeHeader("Content-Disposition");
      sendJsonError(res, error, 404);
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

app.post("/lora/:entryId/export-to-folder", async (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const entryId = String(req.params.entryId || "").trim();
    const destination = String(req.body?.destination || "").trim();
    const filename =
      typeof req.body?.filename === "string" ? req.body.filename : undefined;
    const result = await exportLoraArchiveZipToFolder(entryId, destination, filename);
    res.json(result);
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/lora/:entryId/update", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const entryId = String(req.params.entryId || "").trim();
    const result = updateLoraMetadata(entryId, {
      name: req.body?.name,
      anime: req.body?.anime,
      franchise_type: req.body?.franchise_type,
      custom_trigger_words: req.body?.custom_trigger_words,
      custom_tags: req.body?.custom_tags,
      custom_notes: req.body?.custom_notes,
    });
    res.json(result);
  } catch (error) {
    sendJsonError(res, error);
  }
});

// Redirect legacy static entry pages to dynamic studio
app.get("/library-pages/:entryId/index.html", (req, res) => {
  const entryId = encodeURIComponent(String(req.params.entryId || "").trim());
  res.redirect(`/lora/${entryId}`);
});

app.get("/app-assets/:assetName", (req, res) => {
  const assetName = path.basename(String(req.params.assetName || ""));
  if (!assetName || assetName.startsWith(".")) {
    res.status(404).end();
    return;
  }
  const assetsRoot = path.resolve(getProjectRoot(), "assets");
  const target = path.resolve(assetsRoot, assetName);
  if (isSubPath(target, assetsRoot) && fs.existsSync(target) && fs.statSync(target).isFile()) {
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.sendFile(target);
    return;
  }
  const embedded = EMBEDDED_APP_ASSETS[assetName];
  if (embedded) {
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.type(embedded.contentType).send(embedded.data);
    return;
  }
  res.status(404).end();
});

app.get("/download-windows-exe", async (req, res) => {
  try {
    const variant = String(req.query?.variant || "").trim().toLowerCase();
    const downloadName =
      variant === "setup" ? "AnimeLoRALibrarySetup.exe" : "AnimeLoRALibrary.exe";
    const preferredPath = path.resolve(getProjectRoot(), "dist", downloadName);
    const fallbackPath = path.resolve(getProjectRoot(), "dist", "AnimeLoRALibrary.exe");
    const exePath = fs.existsSync(preferredPath) ? preferredPath : fallbackPath;

    if (!fs.existsSync(exePath) || !fs.statSync(exePath).isFile()) {
      const sourceEntry = path.resolve(getProjectRoot(), "server.ts");
      if (!isCompiledBinary() && fs.existsSync(sourceEntry)) {
        await new Promise<void>((resolveBuild, rejectBuild) => {
          fs.mkdirSync(path.dirname(preferredPath), { recursive: true });
          execFile(
            "bun",
            [
              "build",
              "--compile",
              "--target=bun-windows-x64",
              "--windows-hide-console",
              sourceEntry,
              "--outfile",
              preferredPath,
            ],
            { cwd: getProjectRoot() },
            (err, _stdout, stderr) => {
              if (err) {
                rejectBuild(new Error(stderr || err.message));
              } else {
                resolveBuild();
              }
            }
          );
        });
      }
    }
    const finalExePath = fs.existsSync(preferredPath) ? preferredPath : fallbackPath;
    if (!fs.existsSync(finalExePath) || !fs.statSync(finalExePath).isFile()) {
      res.status(404).json({
        success: false,
        error: "Windows executable has not been built on this host. Run npm run build:setup.",
      });
      return;
    }
    const stat = fs.statSync(finalExePath);
    res.setHeader("Cache-Control", NO_STORE);

    if (req.query?.meta === "1") {
      res.json({
        success: true,
        filename: downloadName,
        size: stat.size,
      });
      return;
    }

    if (req.query?.start !== undefined && req.query?.end !== undefined) {
      const start = Number.parseInt(String(req.query.start), 10);
      const end = Math.min(stat.size - 1, Number.parseInt(String(req.query.end), 10));
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= stat.size) {
        res.status(416).json({ success: false, error: "Invalid byte range." });
        return;
      }
      const chunkLen = end - start + 1;
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Length", String(chunkLen));
      fs.createReadStream(finalExePath, { start, end }).pipe(res);
      return;
    }

    res.setHeader("Content-Type", "application/vnd.microsoft.portable-executable");
    res.setHeader("Content-Disposition", `attachment; filename="${downloadName}"`);
    res.sendFile(finalExePath);
  } catch (error) {
    if (!res.headersSent) {
      sendJsonError(res, error, 500);
    }
  }
});

app.get("/app-settings", (_req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(getAppSettings());
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.get("/download-status", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const jobId = String(req.query?.job_id || "").trim();
    if (!jobId) {
      res.status(400).json({ success: false, error: "Download job ID is required." });
      return;
    }
    const job = DOWNLOAD_JOBS.get(jobId);
    if (!job) {
      res.status(404).json({ success: false, error: "Download job was not found." });
      return;
    }
    res.json({ success: true, job });
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.get("/download-jobs", (_req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json({ success: true, jobs: DOWNLOAD_JOBS.list() });
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.use("/library-pages", (req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    next();
    return;
  }
  res.setHeader("Cache-Control", NO_STORE);
  express.static(getPageCacheDir(), {
    index: "index.html",
    dotfiles: "deny",
  })(req, res, next);
});

function handleEntryAssetRequest(req: Request, res: Response): void {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.status(405).end();
    return;
  }
  const entryId = String(req.params.entryId || "").trim();
  const match = findLibraryEntry(entryId);
  if (!match) {
    res.status(404).end();
    return;
  }

  let entryRoot: string;
  try {
    entryRoot = fs.realpathSync(resolveEntryStoragePath(match.character, getDownloadsDir()));
  } catch {
    res.status(404).end();
    return;
  }

  let relPath = String(req.path || "").replace(/^\/+/, "");
  try {
    relPath = decodeURIComponent(relPath);
  } catch {
    res.status(400).end();
    return;
  }
  if (!relPath) {
    relPath = "index.html";
  }

  const segments = relPath.split(/[\\/]+/).filter(Boolean);
  if (segments.some((part) => part === "." || part === ".." || part.startsWith("."))) {
    res.status(403).end();
    return;
  }

  try {
    const candidate = fs.realpathSync(path.resolve(entryRoot, ...segments));
    if (!isSubPath(candidate, entryRoot) || !fs.statSync(candidate).isFile()) {
      res.status(404).end();
      return;
    }
    if (path.extname(candidate).toLowerCase() === ".html") {
      res.setHeader("Cache-Control", NO_STORE);
    }
    res.sendFile(candidate);
  } catch {
    res.status(404).end();
  }
}

app.use("/library-files/:entryId", handleEntryAssetRequest);
app.use("/_library/:entryId", handleEntryAssetRequest);

app.use("/downloads", (req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    next();
    return;
  }
  const reqPath = String(req.path || "");
  if (reqPath.endsWith(".html")) {
    res.setHeader("Cache-Control", NO_STORE);
  }
  express.static(getDownloadsDir(), {
    index: false,
    dotfiles: "deny",
  })(req, res, next);
});

app.post("/add-character", async (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const result = await addCharacter(
      String(req.body?.url || "").trim(),
      String(req.body?.anime || "").trim(),
      req.body?.franchise_type,
      undefined,
      req.body?.character_name
    );
    res.json(result);
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/import-json", async (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const result = await importFromCivitaiJson({
      json_text: String(req.body?.json_text || ""),
      anime: String(req.body?.anime || "").trim(),
      franchise_type: req.body?.franchise_type ?? null,
      character_name: req.body?.character_name ?? null,
    });
    res.json(result);
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/upload-archive", (req, res) => {
  upload.array("files", 500)(req, res, (multerErr: any) => {
    if (multerErr) {
      sendJsonError(
        res,
        multerErr?.message || "Upload failed or exceeded file size limits (max 150 MB per file)."
      );
      return;
    }
    try {
      res.setHeader("Cache-Control", NO_STORE);
      const uploadedFiles = Array.isArray(req.files)
        ? (req.files as Express.Multer.File[]).map((f) => ({
            originalname: f.originalname,
            buffer: f.buffer,
            mimetype: f.mimetype,
          }))
        : [];
      let relativePaths: string[] = [];
      if (typeof req.body?.relative_paths === "string") {
        try {
          const parsed = JSON.parse(req.body.relative_paths);
          if (Array.isArray(parsed)) relativePaths = parsed.map(String);
        } catch {
          relativePaths = [];
        }
      }
      const result = importUploadedFiles({
        files: uploadedFiles,
        relativePaths,
        anime: String(req.body?.anime || "").trim(),
        franchise_type: req.body?.franchise_type ?? null,
        character_name: req.body?.character_name ?? null,
      });
      res.json(result);
    } catch (error) {
      sendJsonError(res, error);
    }
  });
});

app.post("/start-download", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const url = String(req.body?.url || "").trim();
    const anime = String(req.body?.anime || "").trim();
    const franchiseType = req.body?.franchise_type ?? null;
    const characterName = req.body?.character_name ?? null;
    if (!url || !anime) {
      throw new Error("Both the Civitai URL and franchise/source are required.");
    }
    const parsedUrl = CivitaiAPI.parseModelUrl(url);
    const jobId = DOWNLOAD_JOBS.submit(
      (progressCallback, downloadControl) =>
        addCharacter(url, anime, franchiseType, progressCallback, characterName, downloadControl),
      {
        civitai_model_id: String(parsedUrl.modelId),
        source_url: url,
        franchise: anime,
        character_name: typeof characterName === "string" ? characterName : null,
      }
    );
    res.json({ success: true, job_id: jobId });
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/start-batch-download", async (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const result = await startBatchDownloads(req.body?.items, {
      default_anime: req.body?.default_anime,
      default_franchise_type: req.body?.default_franchise_type,
    });
    res.json(result);
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/resolve-civitai-metadata", async (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const result = await resolveCivitaiMetadata({
      url: req.body?.url,
      model: req.body?.model,
      fallback_title: req.body?.fallback_title,
      fetch_remote: req.body?.fetch_remote !== false,
    });
    res.json(result);
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.get("/creator-suggestions", async (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const result = await suggestCreators(req.query?.q, {
      limit: Number(req.query?.limit || 15),
      include_remote: req.query?.remote !== "0",
    });
    res.json(result);
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/download-control", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const jobId = String(req.body?.job_id || "").trim();
    const action = String(req.body?.action || "").trim();
    const job = DOWNLOAD_JOBS.control(jobId, action);
    res.json({ success: true, job });
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/content-preference", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const result = updateContentPreference(
      req.body?.enabled === true,
      req.body?.age_confirmed === true
    );
    res.json(result);
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/download-preferences", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const payload: {
      model_files?: boolean;
      images?: boolean;
      descriptions?: boolean;
      open_details_after_download?: boolean;
    } = {};
    if (typeof req.body?.model_files === "boolean") {
      payload.model_files = req.body.model_files;
    }
    if (typeof req.body?.images === "boolean") {
      payload.images = req.body.images;
    }
    if (typeof req.body?.descriptions === "boolean") {
      payload.descriptions = req.body.descriptions;
    }
    if (typeof req.body?.open_details_after_download === "boolean") {
      payload.open_details_after_download = req.body.open_details_after_download;
    }
    res.json(updateDownloadPreferences(payload));
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/proxy-settings", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(updateProxyUrl(req.body?.proxy_url));
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/api-key", async (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const action = String(req.body?.action || "").trim();
    const apiKey = typeof req.body?.api_key === "string" ? req.body.api_key : "";
    if (action === "save") {
      res.json(saveCivitaiApiKey(apiKey));
    } else if (action === "clear") {
      res.json(clearCivitaiApiKey());
    } else if (action === "test") {
      res.json(await testCivitaiApiKey(apiKey));
    } else {
      throw new Error("Unsupported API key action.");
    }
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.get("/search-preferences", (_req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json({ success: true, search_preferences: getSearchPreferences() });
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/search-preferences", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(updateSearchPreferences(req.body));
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/search-models", async (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const result = await searchCivitaiModels(
      String(req.body?.query || "").trim(),
      req.body?.cursor,
      String(req.body?.model_type || "LORA"),
      req.body?.filters,
      req.body?.target_count,
      {
        multilingual_enabled:
          typeof req.body?.multilingual_enabled === "boolean"
            ? req.body.multilingual_enabled
            : undefined,
        languages:
          req.body?.languages && typeof req.body.languages === "object"
            ? req.body.languages
            : undefined,
      }
    );
    res.json(result);
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/model-previews", async (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const result = await getCivitaiModelPreviews(req.body?.model_id);
    res.json(result);
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/scan-import", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(scanExternalModels(req.body?.folder));
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/import-models", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      importExternalModels(
        req.body?.folder,
        req.body?.candidate_keys,
        String(req.body?.anime || "").trim(),
        req.body?.franchise_type,
        req.body?.candidate_assignments
      )
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/library-health", async (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const entryId = req.body?.entry_id ? String(req.body.entry_id) : null;
    const checkRemote = req.body?.check_remote !== false;
    const entryIds = Array.isArray(req.body?.entry_ids)
      ? req.body.entry_ids.map(String)
      : null;
    res.json(await libraryHealthCheck(entryId, checkRemote, entryIds));
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/library-maintenance", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    const action = String(req.body?.action || "").trim().toLowerCase();
    if (action !== "check" && action !== "update") {
      throw new Error("Unsupported maintenance action. Use 'check' or 'update'.");
    }
    const entryId = req.body?.entry_id ? String(req.body.entry_id) : null;
    const entryIds = Array.isArray(req.body?.entry_ids)
      ? req.body.entry_ids.map(String)
      : null;
    const jobId = DOWNLOAD_JOBS.submit((progressCallback, downloadControl) =>
      runLibraryMaintenance(action, entryId, progressCallback, downloadControl, entryIds)
    );
    res.json({ success: true, job_id: jobId });
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/storage-settings", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(updateStorageDirectory(req.body?.download_directory));
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/comfyui-settings", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(updateComfyuiLoraDirectory(req.body?.comfyui_lora_directory));
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/create-franchise", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      createFranchise(String(req.body?.name || "").trim(), req.body?.type)
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/edit-franchise", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      editFranchise(
        String(req.body?.current_name || "").trim(),
        req.body?.name,
        req.body?.type,
        req.body?.aliases
      )
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/move-characters", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      moveCharacters(
        String(req.body?.target_franchise || "").trim(),
        Array.isArray(req.body?.entry_ids) ? req.body.entry_ids.map(String) : [],
        req.body?.target_type
      )
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/remove-character", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      removeCharacter(
        String(req.body?.anime || "").trim(),
        String(req.body?.folder || "").trim()
      )
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/restore-character", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      restoreCharacter(
        String(req.body?.folder || ""),
        String(req.body?.anime || "")
      )
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/delete-character", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(deleteCharacterForever(String(req.body?.folder || "")));
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/move-character", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      moveCharacter(
        String(req.body?.source_anime || "").trim(),
        String(req.body?.target_anime || "").trim(),
        String(req.body?.folder || "").trim()
      )
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/copy-checkpoint", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      copySafetensorsToFolder(
        String(req.body?.entry_id || "").trim(),
        String(req.body?.destination || "").trim(),
        req.body?.version_id
      )
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/copy-checkpoints-bulk", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      copyBulkSafetensorsToFolder(
        req.body?.entry_ids,
        typeof req.body?.destination === "string" ? req.body.destination : null
      )
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/character-names/check", async (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      await checkCharacterNames({
        refresh_remote: req.body?.refresh_remote === true,
        entry_ids: Array.isArray(req.body?.entry_ids)
          ? req.body.entry_ids.map(String)
          : null,
      })
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/character-names/apply", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(applyCharacterNameUpdates(req.body?.updates));
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/remove-comfyui-copy", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      removeSafetensorsFromComfyui(
        String(req.body?.entry_id || "").trim(),
        String(req.body?.destination || "").trim()
      )
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/open-folder", (req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(
      openArchiveFolder(
        String(req.body?.folder || ""),
        req.body?.entry_id ? String(req.body.entry_id) : null,
        req.body?.target ? String(req.body.target) : null,
        req.body?.version_id
      )
    );
  } catch (error) {
    sendJsonError(res, error);
  }
});

app.post("/select-destination-folder", (_req, res) => {
  try {
    res.setHeader("Cache-Control", NO_STORE);
    res.json(chooseDestinationFolder());
  } catch (error) {
    sendJsonError(res, error);
  }
});

function startServer(portToListen: number): void {
  const server = app.listen(portToListen, HOST, () => {
    const addr = server.address();
    const actualPort = typeof addr === "object" && addr ? addr.port : portToListen;
    const localUrl = `http://127.0.0.1:${actualPort}`;
    console.log(`Anime LoRA Library server listening on http://${HOST}:${actualPort}`);
    console.log(`Open in browser: ${localUrl}`);
    console.log(`Data directory: ${getDataRoot()}`);
    if (isCompiledBinary() && process.platform === "win32") {
      launchDesktopWindow(localUrl, getDataRoot(), () => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 500);
      });
    }
  });

  server.on("error", async (err: NodeJS.ErrnoException) => {
    if (err?.code === "EADDRINUSE" && isCompiledBinary() && process.platform === "win32") {
      try {
        const probe = await fetch(`http://127.0.0.1:${portToListen}/app-settings`);
        if (probe.ok) {
          const payload: any = await probe.json();
          if (payload && payload.success) {
            launchDesktopWindow(`http://127.0.0.1:${portToListen}`, getDataRoot(), () => {
              process.exit(0);
            });
            return;
          }
        }
      } catch {
        // Port used by another application; fall back to an ephemeral free port
      }
      if (portToListen !== 0) {
        startServer(0);
        return;
      }
    }
    console.error("Server error:", err);
    process.exit(1);
  });
}

startServer(PORT);
