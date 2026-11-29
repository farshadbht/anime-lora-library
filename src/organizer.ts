import fs from "node:fs";
import path from "node:path";
import * as cheerio from "cheerio";

const RESERVED_WINDOWS_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`),
]);

export function safeName(name: unknown, maxLength = 100): string {
  let cleaned = String(name ?? "")
    .replace(/[<>:"/\\|?*]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  if (!cleaned) {
    cleaned = "Unnamed";
  }

  const stem = cleaned.split(".", 1)[0].toUpperCase();
  if (RESERVED_WINDOWS_NAMES.has(stem)) {
    cleaned = `_${cleaned}`;
  }
  return cleaned.slice(0, maxLength);
}

export function saveJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 4), "utf-8");
}

export function saveDescription(folder: string, htmlContent: string): void {
  fs.mkdirSync(folder, { recursive: true });
  const html = htmlContent || "";
  fs.writeFileSync(path.join(folder, "Description.html"), html, "utf-8");

  const $ = cheerio.load(html);
  $("script, style").remove();

  const blockTags = new Set(["p", "li", "h1", "h2", "h3", "h4", "blockquote"]);
  const blocks: string[] = [];
  $("p, li, h1, h2, h3, h4, blockquote").each((_, el) => {
    const hasBlockParent = $(el)
      .parents()
      .toArray()
      .some((p) => blockTags.has((p as any).tagName?.toLowerCase() || ""));
    if (hasBlockParent) return;
    const value = $(el).text().replace(/\s+/g, " ").trim();
    if (value && !blocks.includes(value)) {
      blocks.push(value);
    }
  });

  const text =
    blocks.length > 0
      ? blocks.join("\n\n")
      : $.root().text().replace(/\s+/g, " ").trim();
  fs.writeFileSync(path.join(folder, "Description.txt"), text, "utf-8");
}

function availableFields(data: Record<string, any>, fields: string[]): Record<string, any> {
  const out: Record<string, any> = {};
  for (const field of fields) {
    if (field in data && data[field] !== null && data[field] !== undefined) {
      out[field] = data[field];
    }
  }
  return out;
}

function creatorSummary(modelData: Record<string, any>): any {
  const creator = modelData.creator || {};
  if (typeof creator !== "object" || Array.isArray(creator)) {
    return creator;
  }
  return availableFields(creator, ["username", "image", "id", "url"]);
}

function descriptionAnalysis(description: string): Record<string, any> {
  const $ = cheerio.load(description || "");
  const paragraphs: string[] = [];
  $("p, li").each((_, el) => {
    const value = $(el).text().replace(/\s+/g, " ").trim();
    if (value) paragraphs.push(value);
  });
  const fullText = paragraphs.join("\n");

  const result: Record<string, any> = {
    paragraphs,
    trigger_phrase: null,
    identity_tags: [],
    canon_outfit_tags: [],
    recommended_weight: null,
    training: {},
  };

  const trigger = fullText.match(/\bTrigger\s*:\s*(.+)/i);
  if (trigger) {
    result.trigger_phrase = trigger[1].trim().replace(/\.+$/, "");
  }

  for (const [label, key] of [
    ["Identity tags", "identity_tags"],
    ["Canon outfit", "canon_outfit_tags"],
  ] as const) {
    const match = fullText.match(new RegExp(`\\b${label}\\b[^:]*:\\s*(.+)`, "i"));
    if (match) {
      result[key] = match[1]
        .trim()
        .replace(/\.+$/, "")
        .split(/,\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }

  const weight = fullText.match(
    /Recommended weight\s*:\s*([0-9.]+)\s*(?:to|-|–)\s*([0-9.]+)(?:\s*\(([0-9.]+)\s*default\))?/i
  );
  if (weight) {
    result.recommended_weight = {
      minimum: Number.parseFloat(weight[1]),
      maximum: Number.parseFloat(weight[2]),
      default: weight[3] ? Number.parseFloat(weight[3]) : null,
    };
  }

  const imagesMatch = fullText.match(
    /Trained on\s+(\d+)\s+[^.]*?\((\d+)\s+epochs?,\s*(\d+)\s+steps?\)/i
  );
  if (imagesMatch) {
    result.training.image_count = Number.parseInt(imagesMatch[1], 10);
    result.training.epochs = Number.parseInt(imagesMatch[2], 10);
    result.training.steps = Number.parseInt(imagesMatch[3], 10);
  }

  return result;
}

function modelSummary(modelData: Record<string, any>): Record<string, any> {
  const fields = [
    "id",
    "name",
    "type",
    "nsfw",
    "nsfwLevel",
    "description",
    "tags",
    "modelVersions",
    "mode",
    "allowNoCredit",
    "allowCommercialUse",
    "allowDerivatives",
    "allowDifferentLicenses",
    "license",
    "createdAt",
    "updatedAt",
    "publishedAt",
    "downloadCount",
    "favoriteCount",
    "thumbsUpCount",
    "thumbsDownCount",
    "commentCount",
    "stats",
  ];
  const summary = availableFields(modelData, fields);
  summary.creator = creatorSummary(modelData);
  summary.description_analysis = descriptionAnalysis(modelData.description || "");
  return summary;
}

function imageAssetKey(url: unknown): string {
  const value = String(url ?? "");
  const match = value.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return match ? match[1].toLowerCase() : value.split("?", 1)[0];
}

function generationSummary(meta: any, image: Record<string, any>): Record<string, any> {
  const m = meta && typeof meta === "object" ? meta : {};
  const prompt = String(m.prompt || "");
  const loraMatches = [...prompt.matchAll(/<lora:([^:>]+):([+-]?(?:\d+(?:\.\d*)?|\.\d+))>/gi)];
  return {
    positive_prompt: m.prompt ?? null,
    negative_prompt: m.negativePrompt ?? null,
    checkpoint: m.Model ?? m.model ?? null,
    checkpoint_hash: m["Model hash"] ?? m.modelHash ?? null,
    sampler: m.sampler ?? null,
    steps: m.steps ?? null,
    cfg_scale: m.cfgScale ?? null,
    seed: m.seed ?? null,
    width: image.width || m.width || null,
    height: image.height || m.height || null,
    resources: m.resources ?? null,
    civitai_resources: m.civitaiResources ?? null,
    lora_prompt_references: loraMatches.map((match) => ({
      name: match[1],
      weight: Number.parseFloat(match[2]),
    })),
  };
}

function fileSummary(modelFile: Record<string, any>): Record<string, any> {
  return availableFields(modelFile, [
    "id",
    "name",
    "type",
    "sizeKB",
    "pickleScanResult",
    "pickleScanMessage",
    "virusScanResult",
    "scannedAt",
    "hashes",
    "metadata",
    "primary",
    "downloadUrl",
  ]);
}

function versionSummary(version: Record<string, any>): Record<string, any> {
  const summary = availableFields(version, [
    "id",
    "modelId",
    "name",
    "description",
    "createdAt",
    "updatedAt",
    "publishedAt",
    "baseModel",
    "baseModelType",
    "trainedWords",
    "trainingParams",
    "earlyAccessTimeFrame",
    "availability",
    "nsfwLevel",
    "stats",
  ]);
  summary.files = (version.files || [])
    .filter((item: any) => item && typeof item === "object")
    .map((item: any) => fileSummary(item));
  summary.image_count = (version.images || []).length;
  return summary;
}

function writeTriggerWords(versionFolder: string, version: Record<string, any>): void {
  const words = version.trainedWords || [];
  const normalized: string[] = [];
  if (typeof words === "string") {
    if (words.trim()) normalized.push(words.trim());
  } else if (Array.isArray(words)) {
    for (const item of words) {
      let value = "";
      if (typeof item === "string") {
        value = item.trim();
      } else if (item && typeof item === "object") {
        value = String(item.word || item.text || item.name || "").trim();
      } else {
        value = String(item ?? "").trim();
      }
      if (value && !normalized.includes(value)) {
        normalized.push(value);
      }
    }
  }

  if (normalized.length > 0) {
    fs.writeFileSync(
      path.join(versionFolder, "TriggerWords.txt"),
      normalized.join("\n") + "\n",
      "utf-8"
    );
  }
}

function archiveRelativePaths(root: string, paths: string[]): string[] {
  const resolvedRoot = path.resolve(root);
  return (paths || []).map((value) => {
    try {
      const rel = path.relative(resolvedRoot, path.resolve(value));
      return rel.split(path.sep).join("/");
    } catch {
      return String(value);
    }
  });
}

export function saveDownloadReport(
  root: string,
  versionResults: Record<string, any>[],
  downloadOptions: Record<string, boolean>,
  selectedVersionId: number | null = null
): string {
  const records = versionResults.map((item) => ({
    version_id: item.version_id,
    version_name: item.version_name,
    files_downloaded: archiveRelativePaths(root, item.files_downloaded || []),
    images_downloaded: archiveRelativePaths(root, item.images_downloaded || []),
    files_already_present: archiveRelativePaths(root, item.files_already_present || []),
    images_already_present: archiveRelativePaths(root, item.images_already_present || []),
    files_skipped: item.files_skipped ?? 0,
    images_skipped: item.images_skipped ?? 0,
    errors: item.errors || [],
  }));

  const errors = records.flatMap((r) => r.errors);
  const report = {
    generated_at_utc: new Date().toISOString(),
    paths_relative_to_archive: true,
    download_options: downloadOptions,
    selected_version_id_from_url: selectedVersionId,
    all_model_versions_included: true,
    version_count: records.length,
    files_downloaded: records.reduce((s, r) => s + r.files_downloaded.length, 0),
    images_downloaded: records.reduce((s, r) => s + r.images_downloaded.length, 0),
    files_already_present: records.reduce((s, r) => s + r.files_already_present.length, 0),
    images_already_present: records.reduce((s, r) => s + r.images_already_present.length, 0),
    files_skipped: records.reduce((s, r) => s + r.files_skipped, 0),
    images_skipped: records.reduce((s, r) => s + r.images_skipped, 0),
    error_count: errors.length,
    status: errors.length > 0 ? "completed_with_errors" : "completed",
    versions: records,
  };
  const reportPath = path.join(root, "DownloadReport.json");
  saveJson(reportPath, report);
  return reportPath;
}

export function createModelArchive(
  modelData: Record<string, any>,
  versions: Record<string, any>[],
  downloadDirectory: string,
  options: {
    saveDescriptions?: boolean;
    pageMetadata?: Record<string, any> | null;
    galleryImagesByVersion?: Record<string, Record<string, any>[]> | null;
  } = {}
): string {
  const saveDescriptions = options.saveDescriptions ?? true;
  const pageMetadata = options.pageMetadata ?? null;
  const galleryImagesByVersion = options.galleryImagesByVersion ?? null;

  const modelName = safeName(modelData.name || "Unnamed Model");
  let root = path.join(downloadDirectory, modelName);
  const modelId = modelData.id;

  if (fs.existsSync(root)) {
    const existingMetadataPath = path.join(root, "Metadata.json");
    let existingModelId: any = null;
    if (fs.existsSync(existingMetadataPath)) {
      try {
        existingModelId = JSON.parse(fs.readFileSync(existingMetadataPath, "utf-8")).id;
      } catch {
        existingModelId = null;
      }
    }

    if (existingModelId !== modelId) {
      const suffix = modelId !== undefined && modelId !== null ? ` [${modelId}]` : " [Civitai model]";
      root = path.join(downloadDirectory, `${modelName}${suffix}`);
      if (fs.existsSync(root)) {
        const collisionPath = path.join(root, "Metadata.json");
        let collisionId: any = null;
        if (fs.existsSync(collisionPath)) {
          try {
            collisionId = JSON.parse(fs.readFileSync(collisionPath, "utf-8")).id;
          } catch {
            collisionId = null;
          }
        }
        if (collisionId !== modelId) {
          throw new Error(
            `Cannot safely choose an archive folder for model ${modelId}; ${root} already exists.`
          );
        }
      }
    }
  }

  fs.mkdirSync(root, { recursive: true });
  saveJson(path.join(root, "Metadata.json"), modelData);
  saveJson(path.join(root, "ModelInfo.json"), modelSummary(modelData));
  if (pageMetadata && typeof pageMetadata === "object") {
    saveJson(path.join(root, "WebpageMetadata.json"), pageMetadata);
  }

  if (saveDescriptions) {
    saveDescription(path.join(root, "Description"), modelData.description || "");
  }

  const versionRecords: Record<string, any>[] = [];

  for (const version of versions) {
    const versionId = version.id;
    const versionName = safeName(version.name || "Unnamed Version");
    const versionFolderName = `${versionName} [${versionId}]`;
    const versionFolder = path.join(root, "Versions", versionFolderName);

    const imagesFolder = path.join(versionFolder, "Images");
    const imageMetadataFolder = path.join(versionFolder, "Image_Metadata");
    const filesFolder = path.join(versionFolder, "Files");

    fs.mkdirSync(imagesFolder, { recursive: true });
    fs.mkdirSync(imageMetadataFolder, { recursive: true });
    fs.mkdirSync(filesFolder, { recursive: true });

    saveJson(path.join(versionFolder, "VersionMetadata.json"), version);
    saveJson(path.join(versionFolder, "VersionInfo.json"), versionSummary(version));

    if (saveDescriptions) {
      saveDescription(path.join(versionFolder, "Description"), version.description || "");
    }
    writeTriggerWords(versionFolder, version);

    saveJson(
      path.join(versionFolder, "FilesMetadata.json"),
      (version.files || [])
        .filter((item: any) => item && typeof item === "object")
        .map((item: any) => fileSummary(item))
    );

    const selectorMeta = pageMetadata?.version_selector || {};
    const selectedPageVersion =
      selectorMeta.displayed_version_id ?? selectorMeta.selected_version_id_from_url ?? null;
    const pageVersionConfirmed =
      Boolean(pageMetadata) &&
      pageMetadata?.fetch_status === "success" &&
      selectedPageVersion === versionId;

    const pageImages: any[] = pageVersionConfirmed ? pageMetadata?.gallery_images || [] : [];
    const pageGenerationPanels: any[] = pageVersionConfirmed
      ? pageMetadata?.generation_panels || []
      : [];
    const pageDownloadCards: any[] = pageVersionConfirmed
      ? pageMetadata?.download_cards || []
      : [];

    const apiGalleryImages: any[] = galleryImagesByVersion?.[String(versionId)] || [];
    saveJson(path.join(versionFolder, "GalleryImagesMetadata.json"), apiGalleryImages);

    saveJson(path.join(versionFolder, "PageMetadata.json"), {
      selected_version_on_page: pageVersionConfirmed,
      version_selector: pageVersionConfirmed ? pageMetadata?.version_selector : null,
      details_section: pageVersionConfirmed ? pageMetadata?.details_section : null,
      model_header: pageVersionConfirmed ? pageMetadata?.model_header : null,
      gallery_images: pageImages,
      generation_panels: pageGenerationPanels,
      download_cards: pageDownloadCards.filter(
        (item) => item.version_id === null || item.version_id === undefined || item.version_id === versionId
      ),
    });

    const apiImagesByKey = new Map<string, any>();
    for (const item of apiGalleryImages) {
      if (item?.url) apiImagesByKey.set(imageAssetKey(item.url), item);
    }
    const pageImagesByKey = new Map<string, any>();
    for (const item of pageImages) {
      if (item?.url) pageImagesByKey.set(imageAssetKey(item.url), item);
    }

    const versionImages: any[] = version.images || [];
    for (let idx = 0; idx < versionImages.length; idx++) {
      const index = idx + 1;
      const image = versionImages[idx];
      const assetKey = imageAssetKey(image?.url);
      const apiImage = apiImagesByKey.get(assetKey) || null;
      let pageImage = pageImagesByKey.get(assetKey) || null;
      if (!pageImage && index <= pageImages.length) {
        pageImage = pageImages[index - 1];
      }

      let originalFilename: string | null = pageImage?.alt || null;
      if (!originalFilename && image?.url) {
        try {
          originalFilename = path.basename(decodeURIComponent(new URL(image.url).pathname)) || null;
        } catch {
          originalFilename = null;
        }
      }

      const imageData = {
        model_id: modelData.id,
        version_id: versionId,
        image_number: index,
        url: image.url,
        original_filename: originalFilename,
        width: image.width,
        height: image.height,
        nsfw: image.nsfw,
        nsfwLevel: image.nsfwLevel,
        type: image.type,
        hash: image.hash || apiImage?.hash || null,
        created_at: image.createdAt || apiImage?.createdAt || null,
        post_id_from_version: image.postId ?? null,
        has_meta: image.hasMeta ?? null,
        has_positive_prompt: image.hasPositivePrompt ?? null,
        meta: image.meta || apiImage?.meta || null,
        generation_summary: generationSummary(image.meta || apiImage?.meta, image),
        civitai_image_id: apiImage?.id ?? image.id ?? pageImage?.image_id ?? null,
        post_id: apiImage?.postId ?? image.postId ?? null,
        image_created_at: apiImage?.createdAt ?? image.createdAt ?? null,
        image_uploader: apiImage?.username ?? image.username ?? null,
        page_gallery: pageImage,
        api_gallery_metadata: apiImage,
      };

      const numStr = String(index).padStart(3, "0");
      saveJson(path.join(imageMetadataFolder, `image_${numStr}.json`), imageData);
    }

    versionRecords.push({
      id: versionId,
      name: version.name,
      baseModel: version.baseModel,
      folder: path.relative(root, versionFolder).split(path.sep).join("/"),
      image_count: versionImages.length,
      file_count: (version.files || []).length,
    });
  }

  saveJson(path.join(root, "ArchiveIndex.json"), {
    model_id: modelData.id,
    name: modelData.name,
    creator: modelData.creator,
    type: modelData.type,
    selected_version_id_from_url:
      pageMetadata?.version_selector?.selected_version_id_from_url ?? null,
    all_model_versions_included: true,
    version_count: versionRecords.length,
    versions: versionRecords,
  });

  return root;
}
