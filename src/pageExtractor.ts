import * as cheerio from "cheerio";
import { appFetch } from "./httpClient.js";

const ALLOWED_HOSTS = new Set([
  "civitai.com",
  "www.civitai.com",
  "civitai.red",
  "www.civitai.red",
]);

const MAX_PAGE_BYTES = 15 * 1024 * 1024;

function cleanText(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function safeInt(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isNaN(parsed) ? null : parsed;
}

function absoluteUrl(value: string | undefined, baseUrl: string): string | null {
  if (!value) return null;
  try {
    return new URL(value, baseUrl).toString();
  } catch {
    return null;
  }
}

function extractImageGallery($: cheerio.CheerioAPI, pageUrl: string): Record<string, any>[] {
  const images: Record<string, any>[] = [];
  const seenIds = new Set<number>();

  $('a[href*="/images/"]').each((_, el) => {
    const anchor = $(el);
    const href = anchor.attr("href") || "";
    let pathname = href;
    try {
      pathname = new URL(href, pageUrl).pathname;
    } catch {
      // keep raw
    }
    const match = pathname.match(/\/images\/(\d+)(?:\/|$)/);
    if (!match) return;

    const imageId = Number.parseInt(match[1], 10);
    if (seenIds.has(imageId)) return;

    const image = anchor.find("img").first();
    if (!image.length) return;

    seenIds.add(imageId);
    const src = image.attr("src") || image.attr("data-src") || null;
    const srcset = image.attr("srcset") || image.attr("data-srcset") || null;

    images.push({
      image_id: imageId,
      order: images.length + 1,
      page_url: absoluteUrl(href, pageUrl),
      url: src,
      srcset,
      alt: image.attr("alt") || null,
      aspect_ratio: null,
      width_attribute: safeInt(image.attr("width")),
      height_attribute: safeInt(image.attr("height")),
    });
  });

  return images;
}

function extractDownloadCards($: cheerio.CheerioAPI, pageUrl: string): Record<string, any>[] {
  const cards: Record<string, any>[] = [];
  const seen = new Set<string>();

  $('a[href*="/api/download/models/"]').each((_, el) => {
    const anchor = $(el);
    const href = anchor.attr("href") || "";
    const match = href.match(/\/api\/download\/models\/(\d+)/);
    if (!match) return;

    const versionId = Number.parseInt(match[1], 10);
    let fileId: number | null = null;
    try {
      const parsed = new URL(href, pageUrl);
      fileId = safeInt(parsed.searchParams.get("fileId"));
    } catch {
      // ignore
    }

    const key = `${versionId}:${href}`;
    if (seen.has(key)) return;
    seen.add(key);

    let container = anchor;
    for (let i = 0; i < 6; i++) {
      const parent = container.parent();
      if (!parent.length) break;
      container = parent;
      if (cleanText(container.text()).length >= 20) break;
    }

    const cardText = cleanText(container.text());
    const filenames = cardText.match(/[A-Za-z0-9_.()-]+\.(?:safetensors|ckpt|pt|pth|bin|gguf)/gi);
    const sizeMatch = cardText.match(/\b\d+(?:\.\d+)?\s*(?:KB|MB|GB|TB)\b/i);
    const formatMatch = cardText.match(/\b(?:fp16|fp32|bf16)\s+(?:SafeTensor|SafeTensors|Checkpoint|PickleTensor)\b/i);
    const verificationMatch = cardText.match(/\b(Not\s+verified|Unverified|Verified|Pending)\b/i);
    const variantsMatch = cardText.match(/\b(\d+)\s+variants?\s+available\b/i);
    const verificationStatus = verificationMatch ? verificationMatch[1] : null;
    const verificationTime = container.find("time").first();

    cards.push({
      version_id: versionId,
      file_id: fileId,
      download_url: absoluteUrl(href, pageUrl),
      download_endpoint: href,
      filename: filenames ? filenames[filenames.length - 1] : null,
      format_display: formatMatch ? formatMatch[0] : null,
      size_display: sizeMatch ? sizeMatch[0] : null,
      variant_count: variantsMatch ? Number.parseInt(variantsMatch[1], 10) : null,
      verification_status: verificationStatus,
      verified: verificationStatus ? verificationStatus.toLowerCase() === "verified" : null,
      verification_timestamp:
        verificationTime.attr("datetime") || verificationTime.attr("dateTime") || null,
      card_text: cardText,
    });
  });

  return cards;
}

function extractVersionSelector($: cheerio.CheerioAPI, pageUrl: string): Record<string, any> {
  const versions: Record<string, any>[] = [];
  const seen = new Set<string>();
  let selectedId: number | null = null;
  try {
    selectedId = safeInt(new URL(pageUrl).searchParams.get("modelVersionId"));
  } catch {
    selectedId = null;
  }

  $("a, button").each((_, el) => {
    const element = $(el);
    const label = cleanText(element.text());
    if (!label || !/\bv(?:ersion\s*)?[\w.-]+\b/i.test(label)) return;

    let hrefVersionId: number | null = null;
    const href = element.attr("href") || "";
    try {
      hrefVersionId = safeInt(new URL(href, pageUrl).searchParams.get("modelVersionId"));
    } catch {
      // ignore
    }

    const versionId =
      safeInt(element.attr("data-version-id")) ??
      safeInt(element.attr("data-model-version-id")) ??
      hrefVersionId;

    const key = `${label}::${versionId ?? "null"}`;
    if (seen.has(key)) return;
    seen.add(key);

    versions.push({
      label,
      version_id: versionId,
      selected: versionId !== null ? versionId === selectedId : null,
    });
  });

  return {
    selected_version_id_from_url: selectedId,
    visible_versions: versions,
  };
}

function extractHeader($: cheerio.CheerioAPI): Record<string, any> {
  const heading = $("h1").first();
  const title = heading.length ? cleanText(heading.text()) : null;

  const categories: string[] = [];
  $("a[href]").each((_, el) => {
    const anchor = $(el);
    const label = cleanText(anchor.text());
    const href = anchor.attr("href") || "";
    if (
      label &&
      (href.includes("/tags/") ||
        href.includes("/tag/") ||
        ["character", "style", "concept", "clothing", "celebrity"].includes(label.toLowerCase()))
    ) {
      if (!categories.includes(label)) {
        categories.push(label);
      }
    }
  });

  const bodyText = cleanText($.root().text());
  const updatedMatch = bodyText.match(
    /\bUpdated\s*:?\s*((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4})/i
  );

  return {
    title,
    category_tags: categories,
    updated_display: updatedMatch ? updatedMatch[1] : null,
    icon_metrics_raw: [],
  };
}

export async function extractModelPage(
  modelUrl: string,
  modelData?: Record<string, any>,
  versions?: Record<string, any>[],
  proxyUrl?: string | null
): Promise<Record<string, any>> {
  let parsed: URL;
  try {
    parsed = new URL(String(modelUrl || "").trim());
  } catch {
    throw new Error("Only HTTPS Civitai model pages can be inspected.");
  }

  if (parsed.protocol.toLowerCase() !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error("Only HTTPS Civitai model pages can be inspected.");
  }

  const result: Record<string, any> = {
    source_url: modelUrl,
    fetched_at_utc: new Date().toISOString(),
    fetch_status: "not_started",
    page_title: null,
    canonical_url: null,
    meta_description: null,
    open_graph: {},
    model_header: {},
    version_selector: {},
    details_section: null,
    download_cards: [],
    gallery_images: [],
    generation_panels: [],
    notes: [
      "Civitai may load some page sections dynamically; API metadata is retained as the authoritative fallback.",
    ],
  };

  try {
    const response = await appFetch(
      modelUrl,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        redirect: "follow",
        signal: AbortSignal.timeout(35000),
      },
      proxyUrl
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const finalHost = new URL(response.url).hostname.toLowerCase();
    if (!ALLOWED_HOSTS.has(finalHost)) {
      throw new Error("Civitai redirected the model page to an untrusted host.");
    }

    const contentLength = safeInt(response.headers.get("content-length"));
    if (contentLength !== null && contentLength > MAX_PAGE_BYTES) {
      throw new Error("Civitai model page is larger than the extraction size limit.");
    }

    const htmlText = await response.text();
    if (Buffer.byteLength(htmlText, "utf-8") > MAX_PAGE_BYTES) {
      throw new Error("Civitai model page is larger than the extraction size limit.");
    }

    const $ = cheerio.load(htmlText);
    result.fetch_status = "success";
    result.final_url = response.url;
    result.page_title = cleanText($("title").first().text()) || null;
    result.canonical_url = $('link[rel*="canonical"]').first().attr("href") || response.url;
    result.meta_description = $('meta[name="description"]').first().attr("content") || null;

    for (const key of ["og:title", "og:description", "og:image", "og:url", "og:type"]) {
      const content = $(`meta[property="${key}"]`).first().attr("content");
      if (content) {
        result.open_graph[key] = content;
      }
    }

    result.model_header = extractHeader($);
    result.version_selector = extractVersionSelector($, modelUrl);
    result.download_cards = extractDownloadCards($, modelUrl);
    result.gallery_images = extractImageGallery($, modelUrl);

    if (!result.gallery_images.length) {
      result.notes.push(
        "No gallery image links were present in the initial HTML; the gallery may be client-rendered or lazy-loaded."
      );
    }
    if (!result.generation_panels.length) {
      result.notes.push(
        "No expanded generation-data panel was present in the initial HTML; full prompt metadata should be taken from the version API response."
      );
    }
  } catch (err: any) {
    result.fetch_status = "unavailable";
    result.error = `${err?.name || "Error"}: ${err?.message || String(err)}`;
  }

  result.model_id = modelData?.id ?? null;
  result.version_ids = (versions || [])
    .filter((item) => item && typeof item === "object" && item.id !== undefined && item.id !== null)
    .map((item) => item.id);

  const selector = result.version_selector || {};
  let displayedVersionId = selector.selected_version_id_from_url ?? null;
  if (displayedVersionId === null && result.fetch_status === "success") {
    displayedVersionId = result.version_ids[0] ?? null;
  }
  selector.displayed_version_id = displayedVersionId;

  for (const visible of selector.visible_versions || []) {
    if (visible.version_id === null || visible.version_id === undefined) {
      const label = cleanText(visible.label).toLowerCase();
      const matched = (versions || []).find(
        (item) => cleanText(item?.name).toLowerCase() === label
      );
      if (matched) {
        visible.version_id = matched.id;
      }
    }
    if (visible.version_id !== null && visible.version_id !== undefined) {
      visible.selected = visible.version_id === displayedVersionId;
    }
  }

  result.version_selector = selector;
  return result;
}
