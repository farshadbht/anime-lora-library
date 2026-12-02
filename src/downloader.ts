import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CivitaiAPI } from "./civitaiApi.js";
import {
  DownloadCancelled,
  DownloadControl,
  DownloadNetworkError,
} from "./downloadControl.js";
import { ProgressCallback } from "./downloadJobs.js";
import { appFetch, formatCivitaiHttpError } from "./httpClient.js";

const CHUNK_SIZE = 1024 * 1024;

const RESERVED_WINDOWS_STEMS = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`),
]);

const TRUSTED_DOWNLOAD_HOSTS = new Set([
  "civitai.com",
  "www.civitai.com",
  "civitai.red",
  "www.civitai.red",
  "image.civitai.com",
]);

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export function safeFilename(name: unknown, maxLength = 180): string {
  let cleaned = String(name ?? "")
    .replace(/[<>:"/\\|?*]/g, "_")
    .trim()
    .replace(/[. ]+$/, "");
  if (!cleaned) cleaned = "unnamed_file";

  const ext = path.extname(cleaned);
  const stem = path.basename(cleaned, ext);
  if (RESERVED_WINDOWS_STEMS.has(stem.toUpperCase())) {
    cleaned = `_${cleaned}`;
  }

  if (cleaned.length > maxLength) {
    const suffix = path.extname(cleaned);
    const base = suffix ? cleaned.slice(0, -suffix.length) : cleaned;
    cleaned = base.slice(0, Math.max(1, maxLength - suffix.length)) + suffix;
  }
  return cleaned;
}

export function getImageFilename(url: string, index: number): string {
  let ext = ".jpg";
  try {
    const parsed = new URL(url);
    const originalName = path.basename(decodeURIComponent(parsed.pathname));
    const parsedExt = path.extname(originalName).toLowerCase();
    if (parsedExt && parsedExt.length <= 8) {
      ext = parsedExt;
    }
  } catch {
    ext = ".jpg";
  }
  return `image_${String(index).padStart(3, "0")}${ext}`;
}

async function sha256File(
  filePath: string,
  downloadControl?: DownloadControl
): Promise<string> {
  const hash = crypto.createHash("sha256");
  const handle = await fs.promises.open(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(CHUNK_SIZE);
    while (true) {
      if (downloadControl) await downloadControl.checkpoint();
      const { bytesRead } = await handle.read(buffer, 0, CHUNK_SIZE, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}

export function expectedHash(hashes: any): string | null {
  if (!hashes || typeof hashes !== "object") return null;
  for (const [key, value] of Object.entries(hashes)) {
    if (key.replace(/-/g, "").toLowerCase() === "sha256" && value) {
      return String(value).trim().toLowerCase();
    }
  }
  return null;
}

async function existingFileMatches(
  filePath: string,
  expectedSize?: number | null,
  expectedSha256?: string | null,
  downloadControl?: DownloadControl
): Promise<boolean> {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return false;
  }
  if (expectedSize !== undefined && expectedSize !== null) {
    if (fs.statSync(filePath).size !== expectedSize) return false;
  }
  if (expectedSha256) {
    const actual = await sha256File(filePath, downloadControl);
    return actual.toLowerCase() === expectedSha256.toLowerCase();
  }
  return true;
}

async function sleepWithControl(
  delayMs: number,
  downloadControl?: DownloadControl
): Promise<void> {
  const stepMs = 150;
  let remaining = delayMs;
  while (remaining > 0) {
    if (downloadControl) {
      downloadControl.raiseIfCancelled();
      if (downloadControl.pauseRequested) return;
    }
    await new Promise((r) => setTimeout(r, Math.min(stepMs, remaining)));
    remaining -= stepMs;
  }
}

export async function downloadFile(
  headers: Record<string, string>,
  url: string,
  destination: string,
  options: {
    expectedSize?: number | null;
    expectedSha256?: string | null;
    progressCallback?: ProgressCallback;
    downloadControl?: DownloadControl;
    proxyUrl?: string | null;
  } = {}
): Promise<{ path: string; wasDownloaded: boolean }> {
  if (!url) {
    throw new Error("Download URL is missing.");
  }

  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const partial = `${destination}.part`;
  const fileName = path.basename(destination);
  const {
    expectedSize = null,
    expectedSha256 = null,
    progressCallback,
    downloadControl,
    proxyUrl = null,
  } = options;

  const checkpoint = async () => {
    if (downloadControl) await downloadControl.checkpoint();
  };

  await checkpoint();

  if (fs.existsSync(destination)) {
    if (await existingFileMatches(destination, expectedSize, expectedSha256, downloadControl)) {
      if (progressCallback) {
        const existingSize = fs.statSync(destination).size;
        progressCallback({
          stage: "downloading",
          message: `${fileName} is already present.`,
          asset_name: fileName,
          downloaded_bytes: existingSize,
          total_bytes: expectedSize ?? existingSize,
          speed_bytes_per_second: 0,
          asset_completed: true,
          asset_already_present: true,
        });
      }
      return { path: destination, wasDownloaded: false };
    }
  }

  let retryAttempt = 0;
  while (true) {
    await checkpoint();

    let existingSize = fs.existsSync(partial) ? fs.statSync(partial).size : 0;
    if (expectedSize !== null && existingSize > expectedSize) {
      fs.unlinkSync(partial);
      existingSize = 0;
    }

    if (existingSize > 0 && expectedSize !== null && existingSize === expectedSize) {
      if (await existingFileMatches(partial, expectedSize, expectedSha256, downloadControl)) {
        await checkpoint();
        fs.renameSync(partial, destination);
        return { path: destination, wasDownloaded: true };
      }
      fs.unlinkSync(partial);
      existingSize = 0;
    }

    await checkpoint();

    if (expectedSize !== null && typeof fs.statfsSync === "function") {
      const remainingBytes = Math.max(0, expectedSize - existingSize);
      try {
        const stat = fs.statfsSync(path.dirname(destination));
        const freeBytes = Number(stat.bavail) * Number(stat.bsize);
        const safetyMargin = Math.min(
          16 * 1024 * 1024,
          Math.max(1024 * 1024, Math.floor(remainingBytes * 0.01))
        );
        if (Number.isFinite(freeBytes) && freeBytes < remainingBytes + safetyMargin) {
          throw new Error(
            `Not enough free disk space for ${fileName}. Need about ${(remainingBytes / 1024 ** 3).toFixed(2)} GB plus a safety margin; only ${(freeBytes / 1024 ** 3).toFixed(2)} GB is available.`
          );
        }
      } catch (err: any) {
        if (String(err?.message || "").includes("Not enough free disk space")) {
          throw err;
        }
      }
    }

    const reqHeaders: Record<string, string> = { ...headers };
    if (existingSize > 0) {
      reqHeaders.Range = `bytes=${existingSize}-`;
    }

    let pausedMidResponse = false;
    let rangeTotal: number | null = null;
    const abortController = new AbortController();
    const abortTimeout = setTimeout(() => abortController.abort(), 120000);

    try {
      const response = await appFetch(
        url,
        {
          headers: reqHeaders,
          redirect: "follow",
          signal: abortController.signal,
        },
        proxyUrl
      );

      if (response.status === 416 && existingSize > 0) {
        const contentRange = response.headers.get("content-range") || "";
        const match = contentRange.trim().match(/^bytes\s+\*\/(\d+)$/i);
        const reportedTotal = match ? Number.parseInt(match[1], 10) : null;
        if (
          reportedTotal !== null &&
          reportedTotal === existingSize &&
          (expectedSize === null || reportedTotal === expectedSize) &&
          (await existingFileMatches(partial, expectedSize, expectedSha256, downloadControl))
        ) {
          await checkpoint();
          fs.renameSync(partial, destination);
          return { path: destination, wasDownloaded: true };
        }
      }

      if (!response.ok) {
        if (response.status === 451) {
          throw new DownloadNetworkError(formatCivitaiHttpError(451, response.statusText));
        }
        if (response.status === 401 || response.status === 403) {
          throw new DownloadNetworkError(
            `Download authorization was rejected (HTTP ${response.status}). Check the Civitai API key and its permissions.`
          );
        }
        const err: any = new Error(`HTTP ${response.status} ${response.statusText}`);
        err.statusCode = response.status;
        err.retryAfter = response.headers.get("retry-after");
        throw err;
      }

      if (!response.body) {
        throw new Error("Empty response body from download server.");
      }

      let flags: "a" | "w" = "w";
      let downloaded = 0;
      if (existingSize > 0 && response.status === 206) {
        const contentRange = response.headers.get("content-range") || "";
        const match = contentRange.trim().match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
        if (!match || Number.parseInt(match[1], 10) !== existingSize) {
          throw new Error(
            `Server returned an invalid resume range for ${fileName}: ${
              contentRange || "missing Content-Range"
            }`
          );
        }
        flags = "a";
        downloaded = existingSize;
        rangeTotal = /^\d+$/.test(match[3]) ? Number.parseInt(match[3], 10) : null;
      } else if (response.status === 206) {
        throw new Error(
          `Server returned partial content without a resume request for ${fileName}.`
        );
      }

      const contentLengthHeader = response.headers.get("content-length");
      const responseLength =
        contentLengthHeader && /^\d+$/.test(contentLengthHeader)
          ? Number.parseInt(contentLengthHeader, 10)
          : null;
      const total =
        rangeTotal ?? (responseLength !== null ? downloaded + responseLength : expectedSize);

      const startedAt = Date.now();
      const sessionStartBytes = downloaded;

      if (progressCallback) {
        progressCallback({
          stage: "downloading",
          message: `Downloading ${fileName}...`,
          asset_name: fileName,
          downloaded_bytes: downloaded,
          total_bytes: total,
          speed_bytes_per_second: 0,
        });
      }

      const fileHandle = await fs.promises.open(partial, flags);
      const reader = response.body.getReader();
      try {
        while (true) {
          if (downloadControl) {
            downloadControl.raiseIfCancelled();
            if (downloadControl.pauseRequested) {
              pausedMidResponse = true;
              abortController.abort();
              break;
            }
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          if (downloadControl) {
            downloadControl.raiseIfCancelled();
          }

          await fileHandle.write(value);
          downloaded += value.byteLength;

          if (progressCallback) {
            const elapsed = Math.max((Date.now() - startedAt) / 1000, 0.001);
            const sessionBytes = downloaded - sessionStartBytes;
            progressCallback({
              stage: "downloading",
              message: `Downloading ${fileName}...`,
              asset_name: fileName,
              downloaded_bytes: downloaded,
              total_bytes: total,
              speed_bytes_per_second: Math.floor(sessionBytes / elapsed),
            });
          }

          if (downloadControl) {
            downloadControl.raiseIfCancelled();
            if (downloadControl.pauseRequested) {
              pausedMidResponse = true;
              abortController.abort();
              break;
            }
          }
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
        await fileHandle.close();
      }

      clearTimeout(abortTimeout);

      if (pausedMidResponse) {
        await checkpoint();
        continue;
      }

      const actualSize = fs.statSync(partial).size;
      const targetSize = expectedSize ?? rangeTotal;
      if (targetSize !== null && actualSize !== targetSize) {
        throw new Error(
          `Size validation failed for ${fileName}: expected ${targetSize} bytes, received ${actualSize} bytes.`
        );
      }

      if (expectedSha256) {
        const actualHash = await sha256File(partial, downloadControl);
        if (actualHash.toLowerCase() !== expectedSha256.toLowerCase()) {
          fs.rmSync(partial, { force: true });
          throw new Error(`SHA-256 validation failed for ${fileName}.`);
        }
      }

      await checkpoint();
      fs.renameSync(partial, destination);

      if (progressCallback) {
        progressCallback({
          stage: "downloading",
          message: `Finished ${fileName}.`,
          asset_name: fileName,
          downloaded_bytes: actualSize,
          total_bytes: targetSize ?? actualSize,
          speed_bytes_per_second: 0,
          asset_completed: true,
        });
      }

      return { path: destination, wasDownloaded: true };
    } catch (error: any) {
      clearTimeout(abortTimeout);
      if (pausedMidResponse) {
        await checkpoint();
        continue;
      }
      if (
        error instanceof DownloadCancelled ||
        error instanceof DownloadNetworkError ||
        error?.name === "DownloadCancelled"
      ) {
        throw error;
      }
      if (downloadControl) {
        downloadControl.raiseIfCancelled();
      }
      const statusCode = Number(error?.statusCode);
      const isRetryable =
        RETRYABLE_HTTP_STATUSES.has(statusCode) ||
        error?.name === "AbortError" ||
        error?.name === "TypeError" ||
        Boolean(error?.cause);

      if (!isRetryable) {
        throw error;
      }
      if (retryAttempt >= 3) {
        throw new DownloadNetworkError(
          `Download could not recover after 3 retries: ${error?.message || String(error)}`
        );
      }
      retryAttempt++;
      const retryAfter = Number.parseFloat(error?.retryAfter || "");
      const delaySeconds = Number.isFinite(retryAfter)
        ? Math.min(30, Math.max(1, retryAfter))
        : Math.min(8, 2 ** (retryAttempt - 1));
      if (progressCallback) {
        progressCallback({
          stage: "retrying",
          message: `Connection interrupted for ${fileName}. Retrying (${retryAttempt}/3)...`,
          asset_name: fileName,
          speed_bytes_per_second: 0,
        });
      }
      await sleepWithControl(delaySeconds * 1000, downloadControl);
    }
  }
}

function headersForModelDownload(api: CivitaiAPI, rawUrl: string): Record<string, string> {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || ""));
  } catch {
    throw new Error("Model download URLs must use HTTPS.");
  }
  if (parsed.protocol.toLowerCase() !== "https:" || !parsed.hostname) {
    throw new Error("Model download URLs must use HTTPS.");
  }
  const hostname = parsed.hostname.toLowerCase();
  return api.getAuthHeaders(TRUSTED_DOWNLOAD_HOSTS.has(hostname));
}

function modelFileDestination(
  filesFolder: string,
  modelFile: Record<string, any>,
  index: number,
  usedNames: Set<string>
): string {
  const originalName = modelFile.name || `model_${index}.bin`;
  let baseName = String(originalName);
  try {
    baseName = path.basename(decodeURIComponent(baseName));
  } catch {
    baseName = path.basename(baseName);
  }
  let filename = safeFilename(baseName);
  if (usedNames.has(filename)) {
    const fileId = modelFile.id ?? index;
    const ext = path.extname(filename);
    const stem = path.basename(filename, ext);
    filename = safeFilename(`${stem} [${fileId}]${ext}`);
    let counter = 2;
    while (usedNames.has(filename)) {
      filename = safeFilename(`${stem} [${fileId}] (${counter})${ext}`);
      counter++;
    }
  }
  usedNames.add(filename);
  return path.join(filesFolder, filename);
}

export async function downloadVersionAssets(
  api: CivitaiAPI,
  version: Record<string, any>,
  versionFolder: string,
  downloadOptions?: { model_files?: boolean; images?: boolean },
  progressCallback?: ProgressCallback,
  downloadControl?: DownloadControl
): Promise<Record<string, any>> {
  const options = {
    model_files: downloadOptions?.model_files ?? true,
    images: downloadOptions?.images ?? true,
  };

  const filesFolder = path.join(versionFolder, "Files");
  const imagesFolder = path.join(versionFolder, "Images");

  const results: Record<string, any> = {
    files_downloaded: [],
    images_downloaded: [],
    files_already_present: [],
    images_already_present: [],
    errors: [],
    files_skipped: 0,
    images_skipped: 0,
  };

  const versionName = String(version.name || "Version");
  const reportAssetProgress = async (
    event: Record<string, any>,
    assetType: "model" | "image"
  ) => {
    if (downloadControl) await downloadControl.checkpoint();
    if (progressCallback) {
      progressCallback({
        ...event,
        asset_type: assetType,
        version_name: versionName,
      });
    }
  };

  const files: any[] = version.files || [];
  if (options.model_files) {
    fs.mkdirSync(filesFolder, { recursive: true });
    const usedNames = new Set<string>();

    for (let i = 0; i < files.length; i++) {
      if (downloadControl) await downloadControl.checkpoint();
      const modelFile = files[i];
      const destination = modelFileDestination(filesFolder, modelFile, i + 1, usedNames);
      try {
        const downloadUrl = modelFile.downloadUrl;
        const expectedSize =
          modelFile.sizeKB !== null && modelFile.sizeKB !== undefined
            ? Math.round(Number(modelFile.sizeKB) * 1024)
            : null;
        const expectedSha256 = expectedHash(modelFile.hashes);
        const headers = headersForModelDownload(api, downloadUrl);
        const { path: savedPath, wasDownloaded } = await downloadFile(
          headers,
          downloadUrl,
          destination,
          {
            expectedSize,
            expectedSha256,
            progressCallback: (event) => void reportAssetProgress(event, "model"),
            downloadControl,
            proxyUrl: api.proxyUrl,
          }
        );
        const key = wasDownloaded ? "files_downloaded" : "files_already_present";
        results[key].push(savedPath);
      } catch (err: any) {
        if (
          err instanceof DownloadCancelled ||
          err instanceof DownloadNetworkError ||
          err?.name === "DownloadCancelled"
        ) {
          throw err;
        }
        results.errors.push(
          `Model file ${path.basename(destination)}: ${err?.message || String(err)}`
        );
      }
    }
  } else {
    results.files_skipped = files.length;
  }

  const images: any[] = version.images || [];
  if (options.images) {
    fs.mkdirSync(imagesFolder, { recursive: true });
    const imageHeaders = { "User-Agent": "CivitaiLoRADownloader/1.0" };

    for (let i = 0; i < images.length; i++) {
      if (downloadControl) await downloadControl.checkpoint();
      const index = i + 1;
      const image = images[i];
      const url = image?.url;
      if (!url) {
        results.errors.push(`Image ${index}: URL missing`);
        continue;
      }

      const destination = path.join(imagesFolder, getImageFilename(url, index));
      const numStr = String(index).padStart(3, "0");
      const sourceManifest = path.join(
        versionFolder,
        "Image_Metadata",
        `image_${numStr}_source.json`
      );

      try {
        let previousUrl: string | null = null;
        if (fs.existsSync(sourceManifest)) {
          try {
            previousUrl = JSON.parse(fs.readFileSync(sourceManifest, "utf-8")).url ?? null;
          } catch {
            previousUrl = null;
          }
        }

        if (previousUrl !== url) {
          for (const existing of fs.readdirSync(imagesFolder)) {
            if (existing.startsWith(`image_${numStr}.`)) {
              const full = path.join(imagesFolder, existing);
              if (fs.statSync(full).isFile()) {
                fs.unlinkSync(full);
              }
            }
          }
        }

        const partial = `${destination}.part`;
        if (fs.existsSync(partial) && previousUrl !== url) {
          fs.unlinkSync(partial);
        }

        const { path: savedPath, wasDownloaded } = await downloadFile(
          imageHeaders,
          url,
          destination,
          {
            progressCallback: (event) => void reportAssetProgress(event, "image"),
            downloadControl,
            proxyUrl: api.proxyUrl,
          }
        );
        fs.mkdirSync(path.dirname(sourceManifest), { recursive: true });
        fs.writeFileSync(
          sourceManifest,
          JSON.stringify({ url, filename: path.basename(destination) }, null, 2),
          "utf-8"
        );
        const key = wasDownloaded ? "images_downloaded" : "images_already_present";
        results[key].push(savedPath);
      } catch (err: any) {
        if (
          err instanceof DownloadCancelled ||
          err instanceof DownloadNetworkError ||
          err?.name === "DownloadCancelled"
        ) {
          throw err;
        }
        results.errors.push(`Image ${index}: ${err?.message || String(err)}`);
      }
    }
  } else {
    results.images_skipped = images.length;
  }

  return results;
}
