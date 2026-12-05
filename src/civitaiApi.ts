export interface CivitaiSearchParams {
  query: string;
  cursor?: string | null;
  limit?: number;
  modelType?: string;
  baseModels?: string | string[] | null;
  includeNsfw?: boolean;
  supportsGeneration?: boolean;
  tag?: string | null;
  username?: string | null;
  fromPlatform?: boolean;
  earlyAccess?: boolean;
  sort?: string | null;
}

export interface CivitaiModelResult {
  model: Record<string, any>;
  versions: Record<string, any>[];
  selected_version_id: number | null;
  all_versions_included: boolean;
  gallery_images_by_version: Record<string, Record<string, any>[]>;
  gallery_image_errors: Record<string, string>;
}

const TRUSTED_API_HOSTS = new Set([
  "civitai.com",
  "www.civitai.com",
  "civitai.red",
  "www.civitai.red",
]);

import { appFetch, formatCivitaiHttpError } from "./httpClient.js";

export class CivitaiAPI {
  static readonly BASE_URL = "https://civitai.com/api/v1";
  static readonly MATURE_BASE_URL = "https://civitai.red/api/v1";

  readonly baseUrl: string;
  readonly proxyUrl: string | null;
  private readonly apiKey?: string;

  constructor(apiKey?: string | null, matureContent = false, proxyUrl?: string | null) {
    this.baseUrl = matureContent === true ? CivitaiAPI.MATURE_BASE_URL : CivitaiAPI.BASE_URL;
    this.apiKey = apiKey ? String(apiKey).trim() : undefined;
    this.proxyUrl = proxyUrl ? String(proxyUrl).trim() : null;
  }

  getAuthHeaders(includeAuth = true): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "CivitaiLoRADownloader/1.0",
    };
    if (includeAuth && this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  private async getJson(endpoint: string, params?: URLSearchParams): Promise<any> {
    const base = `${this.baseUrl}/${endpoint.replace(/^\/+/, "")}`;
    const url = params && params.toString() ? `${base}?${params.toString()}` : base;

    const response = await appFetch(
      url,
      {
        headers: this.getAuthHeaders(true),
        signal: AbortSignal.timeout(60000),
      },
      this.proxyUrl
    );

    if (!response.ok) {
      let bodySnippet = "";
      try {
        bodySnippet = (await response.text()).slice(0, 400);
      } catch {
        bodySnippet = "";
      }
      throw new Error(formatCivitaiHttpError(response.status, response.statusText, bodySnippet));
    }
    return response.json();
  }

  static parseModelUrl(rawUrl: string): { modelId: number; versionId: number | null } {
    let parsed: URL;
    try {
      parsed = new URL(String(rawUrl || "").trim());
    } catch {
      throw new Error("Enter a valid HTTPS Civitai model URL.");
    }

    if (parsed.protocol.toLowerCase() !== "https:") {
      throw new Error("Use a secure HTTPS Civitai model URL.");
    }

    const hostname = parsed.hostname.toLowerCase();
    if (!TRUSTED_API_HOSTS.has(hostname)) {
      throw new Error("The URL must belong to civitai.com or civitai.red.");
    }

    const match = parsed.pathname.match(/\/models\/(\d+)(?:\/|$)/);
    if (!match) {
      throw new Error("Could not find a model ID in this URL.");
    }

    const modelId = Number.parseInt(match[1], 10);
    let versionId: number | null = null;
    const rawVersionId = parsed.searchParams.get("modelVersionId");
    if (rawVersionId !== null) {
      if (!/^\d+$/.test(rawVersionId.trim())) {
        throw new Error("The modelVersionId in this URL is invalid.");
      }
      versionId = Number.parseInt(rawVersionId.trim(), 10);
    }

    return { modelId, versionId };
  }

  async searchModels(options: CivitaiSearchParams): Promise<Record<string, any>> {
    const query = String(options.query || "").trim();
    if (!query) {
      throw new Error("Enter a search term.");
    }
    if (query.length > 200) {
      throw new Error("Search terms must be 200 characters or fewer.");
    }

    const limit = Math.max(1, Math.min(Number(options.limit ?? 100), 100));
    const params = new URLSearchParams();
    params.set("query", query);
    params.set("limit", String(limit));

    if (options.cursor !== undefined && options.cursor !== null && options.cursor !== "") {
      params.set("cursor", String(options.cursor));
    }

    const modelType = options.modelType ?? "LORA";
    if (modelType && modelType !== "All") {
      if (!["LORA", "LoCon", "Checkpoint", "TextualInversion", "Controlnet"].includes(modelType)) {
        throw new Error("Unsupported model type.");
      }
      params.set("types", modelType);
    }

    let baseModels = options.baseModels;
    if (typeof baseModels === "string") {
      baseModels = baseModels.split(",").map((part) => part.trim());
    } else if (baseModels !== undefined && baseModels !== null && !Array.isArray(baseModels)) {
      throw new Error("Base models must be text or a list of names.");
    }

    if (Array.isArray(baseModels) && baseModels.length > 0) {
      const cleaned = baseModels.map((v) => String(v).trim()).filter(Boolean);
      if (cleaned.length > 20) {
        throw new Error("Choose no more than 20 base models.");
      }
      if (cleaned.some((v) => v.length > 80)) {
        throw new Error("Base model names must be 80 characters or fewer.");
      }
      for (const value of cleaned) {
        params.append("baseModels", value);
      }
    }

    if (options.includeNsfw) {
      params.set("nsfw", "true");
    }
    if (options.supportsGeneration) {
      params.set("supportsGeneration", "true");
    }

    if (options.sort && ["Highest Rated", "Most Downloaded", "Newest"].includes(options.sort)) {
      params.set("sort", options.sort);
    }

    for (const [filterName, filterValue] of [
      ["tag", options.tag],
      ["username", options.username],
    ] as const) {
      if (filterValue !== undefined && filterValue !== null) {
        const cleaned = String(filterValue).trim();
        if (cleaned.length > 100) {
          throw new Error(
            `${filterName.charAt(0).toUpperCase() + filterName.slice(1)} filter must be 100 characters or fewer.`
          );
        }
        if (cleaned) {
          params.set(filterName, cleaned);
        }
      }
    }

    if (options.fromPlatform) {
      params.set("fromPlatform", "true");
    }
    if (options.earlyAccess) {
      params.set("earlyAccess", "true");
    }

    return this.getJson("models", params);
  }

  async searchCreators(
    query: string,
    limit = 15
  ): Promise<Array<{ username: string; modelCount?: number; link?: string; image?: string }>> {
    const cleaned = String(query || "").trim();
    if (!cleaned) return [];
    const safeLimit = Math.max(1, Math.min(Number(limit) || 15, 50));
    const params = new URLSearchParams({
      query: cleaned.slice(0, 100),
      limit: String(safeLimit),
    });
    const payload = await this.getJson("creators", params);
    const items = Array.isArray(payload?.items) ? payload.items : [];
    return items
      .filter((it: any) => it && typeof it === "object" && typeof it.username === "string" && it.username.trim())
      .map((it: any) => ({
        username: String(it.username).trim(),
        modelCount: typeof it.modelCount === "number" ? it.modelCount : undefined,
        link: typeof it.link === "string" ? it.link : undefined,
        image: typeof it.image === "string" ? it.image : undefined,
      }));
  }

  static imageAssetKey(url?: string | null): string {
    const value = String(url || "");
    const match = value.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    if (match) {
      return match[1].toLowerCase();
    }
    try {
      return new URL(value).pathname;
    } catch {
      return value.split("?")[0];
    }
  }

  async getVersionImages(
    versionId: number,
    expectedImageUrls: string[] = [],
    limit = 200,
    maxPages = 5
  ): Promise<Record<string, any>[]> {
    const expectedKeys = new Set(
      expectedImageUrls.filter(Boolean).map((url) => CivitaiAPI.imageAssetKey(url))
    );
    if (expectedKeys.size === 0) {
      return [];
    }

    const images: Record<string, any>[] = [];
    const foundKeys = new Set<string>();
    const seenIds = new Set<number>();
    let cursor: string | null = null;
    const seenCursors = new Set<string>();

    const allowedKeys = [
      "id",
      "url",
      "hash",
      "width",
      "height",
      "nsfw",
      "nsfwLevel",
      "createdAt",
      "postId",
      "meta",
      "username",
      "modelVersionIds",
      "browsingLevel",
    ];

    for (let page = 0; page < maxPages; page++) {
      const params = new URLSearchParams({
        modelVersionId: String(Math.trunc(versionId)),
        limit: String(Math.max(1, Math.min(Math.trunc(limit), 200))),
        withMeta: "true",
      });
      if (cursor) {
        params.set("cursor", cursor);
      }

      const payload = await this.getJson("images", params);
      for (const item of payload.items || []) {
        const assetKey = CivitaiAPI.imageAssetKey(item?.url);
        if (!expectedKeys.has(assetKey)) {
          continue;
        }

        const imageId = item?.id;
        if (imageId !== undefined && imageId !== null && seenIds.has(imageId)) {
          continue;
        }
        if (imageId !== undefined && imageId !== null) {
          seenIds.add(imageId);
        }
        foundKeys.add(assetKey);

        const filtered: Record<string, any> = {};
        for (const key of allowedKeys) {
          if (key in item) {
            filtered[key] = item[key];
          }
        }
        images.push(filtered);
      }

      let allFound = true;
      for (const k of expectedKeys) {
        if (!foundKeys.has(k)) {
          allFound = false;
          break;
        }
      }
      if (allFound) {
        break;
      }

      const nextCursor = payload?.metadata?.nextCursor;
      if (!nextCursor || seenCursors.has(nextCursor)) {
        break;
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    return images;
  }

  async getMe(): Promise<{ status: number; ok: boolean; data: any }> {
    const response = await appFetch(
      `${this.baseUrl}/me`,
      {
        headers: this.getAuthHeaders(true),
        signal: AbortSignal.timeout(30000),
      },
      this.proxyUrl
    );
    let data: any = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    return { status: response.status, ok: response.ok, data };
  }

  async getModel(modelId: number): Promise<Record<string, any>> {
    return this.getJson(`models/${modelId}`);
  }

  async getVersion(versionId: number): Promise<Record<string, any>> {
    return this.getJson(`model-versions/${versionId}`);
  }

  async getAllVersions(modelData: Record<string, any>): Promise<Record<string, any>[]> {
    const versions: Record<string, any>[] = modelData.modelVersions || [];
    const completeVersions: Record<string, any>[] = [];
    const failures: string[] = [];

    for (const version of versions) {
      const versionId = version?.id;
      if (!versionId) {
        failures.push("A model version entry did not contain an ID.");
        continue;
      }

      try {
        const fullVersion = await this.getVersion(versionId);
        const returnedId = fullVersion.id;
        const returnedModelId = fullVersion.modelId;
        if (returnedId !== versionId) {
          throw new Error(
            `Civitai returned version ${returnedId} when ${versionId} was requested.`
          );
        }
        if (
          returnedModelId !== undefined &&
          returnedModelId !== null &&
          returnedModelId !== modelData.id
        ) {
          throw new Error(`Version ${versionId} belongs to a different model.`);
        }
        completeVersions.push(fullVersion);
      } catch (err: any) {
        const message = `Version ${versionId}: ${err?.message || String(err)}`;
        failures.push(message);
      }
    }

    if (failures.length > 0) {
      throw new Error(
        "The archive was not started because Civitai did not return every model version successfully:\n" +
          failures.join("\n")
      );
    }

    return completeVersions;
  }

  async getModelFromUrl(modelUrl: string): Promise<CivitaiModelResult> {
    const { modelId, versionId: selectedVersionId } = CivitaiAPI.parseModelUrl(modelUrl);
    const modelData = await this.getModel(modelId);
    const versions = await this.getAllVersions(modelData);

    const versionIds = new Set(versions.map((v) => v.id));
    if (selectedVersionId !== null && !versionIds.has(selectedVersionId)) {
      throw new Error(
        `Version ${selectedVersionId} is not part of this model, or Civitai no longer makes it available.`
      );
    }

    const galleryImagesByVersion: Record<string, Record<string, any>[]> = {};
    const galleryImageErrors: Record<string, string> = {};

    for (const version of versions) {
      const versionId = version.id;
      const expectedUrls: string[] = (version.images || [])
        .filter((img: any) => img && typeof img === "object" && typeof img.url === "string" && img.url)
        .map((img: any) => img.url);

      try {
        const foundImages = await this.getVersionImages(versionId, expectedUrls);
        galleryImagesByVersion[String(versionId)] = foundImages;

        const expectedKeys = new Set(expectedUrls.map((u) => CivitaiAPI.imageAssetKey(u)));
        const foundKeys = new Set(
          foundImages.filter((item) => item.url).map((item) => CivitaiAPI.imageAssetKey(item.url))
        );
        let missingCount = 0;
        for (const k of expectedKeys) {
          if (!foundKeys.has(k)) missingCount++;
        }
        if (missingCount > 0) {
          galleryImageErrors[String(versionId)] =
            `Image IDs were unavailable for ${missingCount} of ${expectedKeys.size} preview images.`;
        }
      } catch (err: any) {
        galleryImagesByVersion[String(versionId)] = [];
        galleryImageErrors[String(versionId)] = err?.message || String(err);
      }
    }

    return {
      model: modelData,
      versions,
      selected_version_id: selectedVersionId,
      all_versions_included: true,
      gallery_images_by_version: galleryImagesByVersion,
      gallery_image_errors: galleryImageErrors,
    };
  }
}
