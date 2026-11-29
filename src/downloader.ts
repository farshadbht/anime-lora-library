import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { CivitaiAPI } from "./civitaiApi.js";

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

async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

function expectedHash(hashes: any): string | null {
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
  expectedSha256?: string | null
): Promise<boolean> {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return false;
  }
  if (expectedSize !== undefined && expectedSize !== null) {
    if (fs.statSync(filePath).size !== expectedSize) return false;
  }
  if (expectedSha256) {
    const actual = await sha256File(filePath);
    return actual.toLowerCase() === expectedSha256.toLowerCase();
  }
  return true;
}

export async function downloadFile(
  headers: Record<string, string>,
  url: string,
  destination: string,
  options: {
    expectedSize?: number | null;
    expectedSha256?: string | null;
  } = {}
): Promise<{ path: string; wasDownloaded: boolean }> {
  if (!url) {
    throw new Error("Download URL is missing.");
  }

  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const partial = `${destination}.part`;
  const { expectedSize = null, expectedSha256 = null } = options;

  if (fs.existsSync(destination)) {
    if (await existingFileMatches(destination, expectedSize, expectedSha256)) {
      return { path: destination, wasDownloaded: false };
    }
    fs.unlinkSync(destination);
  }

  let existingSize = fs.existsSync(partial) ? fs.statSync(partial).size : 0;
  if (expectedSize !== null && existingSize > expectedSize) {
    fs.unlinkSync(partial);
    existingSize = 0;
  }

  if (existingSize > 0 && expectedSize !== null && existingSize === expectedSize) {
    if (await existingFileMatches(partial, expectedSize, expectedSha256)) {
      fs.renameSync(partial, destination);
      return { path: destination, wasDownloaded: true };
    }
    fs.unlinkSync(partial);
    existingSize = 0;
  }

  const reqHeaders: Record<string, string> = { ...headers };
  if (existingSize > 0) {
    reqHeaders.Range = `bytes=${existingSize}-`;
  }

  const response = await fetch(url, {
    headers: reqHeaders,
    redirect: "follow",
    signal: AbortSignal.timeout(120000),
  });

  if (response.status === 416 && existingSize > 0) {
    const contentRange = response.headers.get("content-range") || "";
    const match = contentRange.trim().match(/^bytes\s+\*\/(\d+)$/i);
    const reportedTotal = match ? Number.parseInt(match[1], 10) : null;
    if (
      reportedTotal !== null &&
      reportedTotal === existingSize &&
      (expectedSize === null || reportedTotal === expectedSize) &&
      (await existingFileMatches(partial, expectedSize, expectedSha256))
    ) {
      fs.renameSync(partial, destination);
      return { path: destination, wasDownloaded: true };
    }
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }
  if (!response.body) {
    throw new Error("Empty response body from download server.");
  }

  let flags: "a" | "w" = "w";
  let rangeTotal: number | null = null;
  if (existingSize > 0 && response.status === 206) {
    const contentRange = response.headers.get("content-range") || "";
    const match = contentRange.trim().match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
    if (!match || Number.parseInt(match[1], 10) !== existingSize) {
      throw new Error(
        `Server returned an invalid resume range for ${path.basename(destination)}: ${
          contentRange || "missing Content-Range"
        }`
      );
    }
    flags = "a";
    rangeTotal = /^\d+$/.test(match[3]) ? Number.parseInt(match[3], 10) : null;
  } else if (response.status === 206) {
    throw new Error(
      `Server returned partial content without a resume request for ${path.basename(destination)}.`
    );
  }

  const writeStream = fs.createWriteStream(partial, { flags });
  await pipeline(Readable.fromWeb(response.body as any), writeStream);

  const actualSize = fs.statSync(partial).size;
  const targetSize = expectedSize !== null ? expectedSize : rangeTotal;
  if (targetSize !== null && actualSize !== targetSize) {
    throw new Error(
      `Size validation failed for ${path.basename(destination)}: expected ${targetSize} bytes, received ${actualSize} bytes.`
    );
  }

  if (expectedSha256) {
    const actualHash = await sha256File(partial);
    if (actualHash.toLowerCase() !== expectedSha256.toLowerCase()) {
      fs.rmSync(partial, { force: true });
      throw new Error(`SHA-256 validation failed for ${path.basename(destination)}.`);
    }
  }

  fs.renameSync(partial, destination);
  return { path: destination, wasDownloaded: true };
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
  downloadOptions?: { model_files?: boolean; images?: boolean }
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

  const files: any[] = version.files || [];
  if (options.model_files) {
    fs.mkdirSync(filesFolder, { recursive: true });
    const usedNames = new Set<string>();

    for (let i = 0; i < files.length; i++) {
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
          { expectedSize, expectedSha256 }
        );
        const key = wasDownloaded ? "files_downloaded" : "files_already_present";
        results[key].push(savedPath);
      } catch (err: any) {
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
          destination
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
        results.errors.push(`Image ${index}: ${err?.message || String(err)}`);
      }
    }
  } else {
    results.images_skipped = images.length;
  }

  return results;
}
