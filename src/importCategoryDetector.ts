import fs from "node:fs";
import path from "node:path";
import * as cheerio from "cheerio";
import { findFranchise, FranchiseEntry, FranchiseType } from "./franchiseCatalog.js";
import { canonicalPath, ImportCandidate, readModelMetadata } from "./libraryStorage.js";

export interface DetectedCategory {
  detected_franchise: string | null;
  detected_franchise_type: FranchiseType;
  detected_source: string | null;
}

interface LookupHit {
  franchise: string;
  franchiseType: FranchiseType;
  source: string;
}

interface CategoryLookupContext {
  byStoragePath: Map<string, LookupHit>;
  byFolderRel: Map<string, LookupHit>;
  byFolderName: Map<string, LookupHit | null>;
  byModelId: Map<string, LookupHit>;
  byModelName: Map<string, LookupHit | null>;
  normalizedCatalog: Map<string, FranchiseEntry>;
  catalogMatchers: Array<{ normTerm: string; entry: FranchiseEntry }>;
  indexedDirs: Set<string>;
}

const GENERIC_FOLDER_NAMES = new Set([
  "versions",
  "version",
  "files",
  "file",
  "images",
  "image",
  "image_metadata",
  "description",
  "descriptions",
  "downloads",
  "download",
  "loras",
  "lora",
  "lycoris",
  "models",
  "model",
  "checkpoints",
  "checkpoint",
  "archives",
  "archive",
  "backup",
  "backups",
  "uncategorized",
  "other",
  "others",
  "misc",
  "temp",
  "tmp",
  "new folder",
  "civitai",
  "unsorted",
  "unorganized",
  "collection",
  "collections",
  "imports",
  "import",
  "exported",
  "export",
  "mixed",
  "various",
  "all",
  "batch",
]);

function normalizeLooseKey(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function setUniqueMap(map: Map<string, LookupHit | null>, key: string, hit: LookupHit): void {
  if (!key) return;
  if (!map.has(key)) {
    map.set(key, hit);
    return;
  }
  const existing = map.get(key);
  if (existing && existing.franchise.toLowerCase() !== hit.franchise.toLowerCase()) {
    map.set(key, null); // ambiguous
  }
}

function resolveCatalogEntry(
  rawName: string,
  catalog: FranchiseEntry[],
  normalizedCatalog: Map<string, FranchiseEntry>
): FranchiseEntry | null {
  const exact = findFranchise(catalog, rawName);
  if (exact) return exact;
  const loose = normalizeLooseKey(rawName);
  return loose ? normalizedCatalog.get(loose) ?? null : null;
}

function buildLookupHit(
  rawFranchise: string,
  source: string,
  catalog: FranchiseEntry[],
  normalizedCatalog: Map<string, FranchiseEntry>
): LookupHit {
  const resolved = resolveCatalogEntry(rawFranchise, catalog, normalizedCatalog);
  return {
    franchise: resolved ? resolved.name : rawFranchise.trim(),
    franchiseType: resolved ? resolved.type : "Anime / Manga",
    source,
  };
}

function indexLibraryJsonFile(
  filePath: string,
  ctx: CategoryLookupContext,
  catalog: FranchiseEntry[]
): void {
  if (!fs.existsSync(filePath)) return;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return;
  }
  if (!stat.isFile()) return;

  let payload: any;
  try {
    payload = JSON.parse(fs.readFileSync(filePath, "utf-8"));
  } catch {
    return;
  }
  if (!payload || typeof payload !== "object") return;

  const categories: any[] =
    (Array.isArray(payload.anime) && payload.anime) ||
    (Array.isArray(payload.franchises) && payload.franchises) ||
    (Array.isArray(payload.categories) && payload.categories) ||
    [];

  for (const cat of categories) {
    if (!cat || typeof cat !== "object") continue;
    const rawCatName = String(cat.name || "").trim();
    if (!rawCatName) continue;
    const hit = buildLookupHit(
      rawCatName,
      "Saved library.json",
      catalog,
      ctx.normalizedCatalog
    );

    const chars: any[] = Array.isArray(cat.characters)
      ? cat.characters
      : Array.isArray(cat.models)
        ? cat.models
        : [];
    for (const entry of chars) {
      if (!entry || typeof entry !== "object") continue;
      if (typeof entry.storage_path === "string" && entry.storage_path.trim()) {
        ctx.byStoragePath.set(canonicalPath(entry.storage_path), hit);
      }
      if (typeof entry.folder === "string" && entry.folder.trim()) {
        const rawFolder = entry.folder.trim();
        const relNorm = rawFolder.replace(/^[./\\]+/, "").replace(/\\/g, "/").toLowerCase();
        if (relNorm) {
          ctx.byFolderRel.set(relNorm, hit);
        }
        const base = path.basename(rawFolder).toLowerCase();
        if (base) {
          setUniqueMap(ctx.byFolderName, base, hit);
        }
        if (path.isAbsolute(rawFolder)) {
          ctx.byStoragePath.set(canonicalPath(rawFolder), hit);
        }
      }
      const modelId = entry.civitai_model_id ?? entry.model_id;
      if (modelId !== undefined && modelId !== null && String(modelId).trim()) {
        ctx.byModelId.set(String(modelId).trim(), hit);
      }
      if (typeof entry.name === "string" && entry.name.trim()) {
        setUniqueMap(ctx.byModelName, normalizeLooseKey(entry.name), hit);
      }
    }
  }
}

function indexLibraryHtmlFile(
  filePath: string,
  ctx: CategoryLookupContext,
  catalog: FranchiseEntry[]
): void {
  if (!fs.existsSync(filePath)) return;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return;
  }
  if (!stat.isFile() || stat.size > 15 * 1024 * 1024) return;

  let html: string;
  try {
    html = fs.readFileSync(filePath, "utf-8");
  } catch {
    return;
  }

  const $ = cheerio.load(html);
  const sections = $("[data-franchise], details.anime-section, details.franchise-block");
  sections.each((_, el) => {
    const $sec = $(el);
    const rawFranchise =
      String($sec.attr("data-franchise") || "").trim() ||
      $sec.find(".anime-title, .franchise-title-group h2").first().text().trim();
    if (!rawFranchise) return;

    const hit = buildLookupHit(
      rawFranchise,
      "Saved library HTML",
      catalog,
      ctx.normalizedCatalog
    );

    $sec.find("a[href]").each((__, anchor) => {
      const $a = $(anchor);
      const hrefRaw = String($a.attr("href") || "").trim();
      if (!hrefRaw || /^https?:\/\//i.test(hrefRaw) || hrefRaw.startsWith("#")) return;
      const cleanHref = hrefRaw.split(/[?#]/)[0].replace(/^\.\//, "");
      let decoded = cleanHref;
      try {
        decoded = decodeURIComponent(cleanHref);
      } catch {
        // keep undecoded
      }
      const segments = decoded.split(/[\\/]+/).filter(Boolean);
      if (segments.length >= 2) {
        // e.g. "Folder Name/index.html" or "Franchise/Model/index.html"
        const folderParts = segments.slice(0, -1);
        const relPath = folderParts.join("/").toLowerCase();
        if (relPath && !relPath.startsWith("_library") && !relPath.startsWith("library-files")) {
          ctx.byFolderRel.set(relPath, hit);
          setUniqueMap(ctx.byFolderName, folderParts[folderParts.length - 1].toLowerCase(), hit);
        }
      }
      const label = $a.text().trim();
      if (label && !["open", "zip", "download", "view"].includes(label.toLowerCase())) {
        setUniqueMap(ctx.byModelName, normalizeLooseKey(label), hit);
      }
    });

    $sec.find("[data-folder], [data-name]").each((__, rowEl) => {
      const $row = $(rowEl);
      const folderAttr = String($row.attr("data-folder") || "").trim();
      if (folderAttr) {
        ctx.byFolderRel.set(folderAttr.replace(/\\/g, "/").toLowerCase(), hit);
        setUniqueMap(ctx.byFolderName, path.basename(folderAttr).toLowerCase(), hit);
      }
      const nameAttr = String($row.attr("data-name") || "").trim();
      if (nameAttr) {
        setUniqueMap(ctx.byModelName, normalizeLooseKey(nameAttr), hit);
      }
    });
  });
}

export function buildCategoryLookupContext(
  scanRoot: string,
  catalog: FranchiseEntry[]
): CategoryLookupContext {
  const normalizedCatalog = new Map<string, FranchiseEntry>();
  const catalogMatchers: Array<{ normTerm: string; entry: FranchiseEntry }> = [];
  const seenTerms = new Set<string>();

  for (const entry of catalog) {
    const terms = [entry.name, ...(entry.aliases || [])];
    for (const term of terms) {
      const norm = normalizeLooseKey(term);
      if (!norm) continue;
      if (!normalizedCatalog.has(norm)) {
        normalizedCatalog.set(norm, entry);
      }
      if (norm.length >= 4 && !seenTerms.has(norm)) {
        seenTerms.add(norm);
        catalogMatchers.push({ normTerm: norm, entry });
      }
    }
  }
  // Longer terms first so specific franchises win (e.g. "Fate/Grand Order" before "Fate")
  catalogMatchers.sort((a, b) => b.normTerm.length - a.normTerm.length);

  const ctx: CategoryLookupContext = {
    byStoragePath: new Map(),
    byFolderRel: new Map(),
    byFolderName: new Map(),
    byModelId: new Map(),
    byModelName: new Map(),
    normalizedCatalog,
    catalogMatchers,
    indexedDirs: new Set(),
  };

  const resolvedRoot = path.resolve(scanRoot);
  const parent = path.dirname(resolvedRoot);
  const grandParent = path.dirname(parent);

  const libraryJsonCandidates = Array.from(
    new Set([
      path.join(resolvedRoot, "library.json"),
      path.join(resolvedRoot, "config", "library.json"),
      path.join(parent, "config", "library.json"),
      path.join(parent, "library.json"),
      path.join(grandParent, "config", "library.json"),
    ])
  );
  for (const filePath of libraryJsonCandidates) {
    indexLibraryJsonFile(filePath, ctx, catalog);
  }

  const indexHtmlCandidates = Array.from(
    new Set([
      path.join(resolvedRoot, "index.html"),
      path.join(parent, "index.html"),
      path.join(resolvedRoot, "downloads", "index.html"),
    ])
  );
  for (const filePath of indexHtmlCandidates) {
    indexLibraryHtmlFile(filePath, ctx, catalog);
  }

  return ctx;
}

function indexAncestorAppMetadata(
  candidateStoragePath: string,
  scanRoot: string,
  ctx: CategoryLookupContext,
  catalog: FranchiseEntry[]
): void {
  const rootResolved = path.resolve(scanRoot);
  let cur = path.resolve(candidateStoragePath);

  while (true) {
    if (!ctx.indexedDirs.has(cur)) {
      ctx.indexedDirs.add(cur);
      indexLibraryJsonFile(path.join(cur, "library.json"), ctx, catalog);
      indexLibraryJsonFile(path.join(cur, "config", "library.json"), ctx, catalog);
      indexLibraryHtmlFile(path.join(cur, "index.html"), ctx, catalog);
    }
    if (cur === rootResolved) break;
    const next = path.dirname(cur);
    if (next === cur || next.length < rootResolved.length) break;
    cur = next;
  }
}

function readExtraMetadataFiles(candidate: ImportCandidate): Record<string, any> {
  const base = readModelMetadata(candidate.storage_path);
  for (const extraName of ["ArchiveIndex.json", "WebpageMetadata.json"]) {
    const filePath = path.join(candidate.storage_path, extraName);
    if (!fs.existsSync(filePath)) continue;
    try {
      const payload = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      if (payload && typeof payload === "object" && !Array.isArray(payload)) {
        for (const [k, v] of Object.entries(payload)) {
          if (!(k in base) && v !== null && v !== undefined && v !== "") {
            base[k] = v;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // Also check A1111/ComfyUI sidecar *.civitai.info files near checkpoints
  for (const filePath of candidate.file_paths.slice(0, 3)) {
    const parsed = path.parse(filePath);
    const sidecar = path.join(parsed.dir, `${parsed.name}.civitai.info`);
    if (!fs.existsSync(sidecar)) continue;
    try {
      const payload = JSON.parse(fs.readFileSync(sidecar, "utf-8"));
      if (payload && typeof payload === "object" && !Array.isArray(payload)) {
        for (const [k, v] of Object.entries(payload)) {
          if (!(k in base) && v !== null && v !== undefined && v !== "") {
            base[k] = v;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return base;
}

function isGenericDirectoryName(segment: string): boolean {
  const cleaned = segment.trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return true;
  const lower = cleaned.toLowerCase();
  if (GENERIC_FOLDER_NAMES.has(lower)) return true;
  if (/^\d+$/.test(cleaned)) return true;
  if (/^(?:v(?:ersion)?[\s._-]*\d+|epoch[\s._-]*\d+)$/i.test(cleaned)) return true;
  return false;
}

export function detectCandidateCategory(
  candidate: ImportCandidate,
  scanRoot: string,
  ctx: CategoryLookupContext,
  catalog: FranchiseEntry[]
): DetectedCategory {
  const resolvedRoot = path.resolve(scanRoot);
  indexAncestorAppMetadata(candidate.storage_path, resolvedRoot, ctx, catalog);
  const metadata = readExtraMetadataFiles(candidate);

  // 1. Exact/relative match from saved library.json or library HTML
  const canonStorage = canonicalPath(candidate.storage_path);
  const byStorage = ctx.byStoragePath.get(canonStorage);
  if (byStorage) {
    return {
      detected_franchise: byStorage.franchise,
      detected_franchise_type: byStorage.franchiseType,
      detected_source: byStorage.source,
    };
  }

  const relStorage = path
    .relative(resolvedRoot, candidate.storage_path)
    .split(path.sep)
    .join("/")
    .toLowerCase();
  if (relStorage && relStorage !== ".") {
    const byRel = ctx.byFolderRel.get(relStorage);
    if (byRel) {
      return {
        detected_franchise: byRel.franchise,
        detected_franchise_type: byRel.franchiseType,
        detected_source: byRel.source,
      };
    }
  }

  if (candidate.group_kind !== "loose_file") {
    const folderBase = path.basename(candidate.storage_path).toLowerCase();
    const byBase = ctx.byFolderName.get(folderBase);
    if (byBase) {
      return {
        detected_franchise: byBase.franchise,
        detected_franchise_type: byBase.franchiseType,
        detected_source: byBase.source,
      };
    }
  }

  const rawModelId = metadata.id ?? metadata.modelId ?? metadata.model_id;
  if (rawModelId !== undefined && rawModelId !== null && String(rawModelId).trim()) {
    const byId = ctx.byModelId.get(String(rawModelId).trim());
    if (byId) {
      return {
        detected_franchise: byId.franchise,
        detected_franchise_type: byId.franchiseType,
        detected_source: byId.source,
      };
    }
  }

  const byNameHit = ctx.byModelName.get(normalizeLooseKey(candidate.name));
  if (byNameHit) {
    return {
      detected_franchise: byNameHit.franchise,
      detected_franchise_type: byNameHit.franchiseType,
      detected_source: byNameHit.source,
    };
  }

  // 2. Explicit category fields inside JSON metadata files
  for (const field of ["franchise", "franchise_name", "source_franchise", "anime", "category"]) {
    const val = metadata[field];
    if (typeof val === "string" && val.trim() && !isGenericDirectoryName(val)) {
      const hit = buildLookupHit(val.trim(), "Model metadata", catalog, ctx.normalizedCatalog);
      return {
        detected_franchise: hit.franchise,
        detected_franchise_type: hit.franchiseType,
        detected_source: hit.source,
      };
    }
  }

  // 3. Ancestor folder hierarchy matching a known franchise catalog entry
  const ancestorBase =
    candidate.group_kind === "loose_file"
      ? candidate.storage_path
      : path.dirname(candidate.storage_path);
  const relAncestors = path.relative(resolvedRoot, ancestorBase);
  const nonGenericAncestorSegments =
    relAncestors && relAncestors !== "." && !relAncestors.startsWith("..")
      ? relAncestors
          .split(/[\\/]+/)
          .map((s) => s.trim())
          .filter((s) => !isGenericDirectoryName(s))
      : [];

  for (const seg of [...nonGenericAncestorSegments].reverse()) {
    const catEntry = resolveCatalogEntry(seg, catalog, ctx.normalizedCatalog);
    if (catEntry) {
      return {
        detected_franchise: catEntry.name,
        detected_franchise_type: catEntry.type,
        detected_source: `Folder (${seg})`,
      };
    }
  }

  // 4. Metadata tags matched against franchise catalog
  const rawTags: any[] = Array.isArray(metadata.tags) ? metadata.tags : [];
  for (const rawTag of rawTags) {
    if (typeof rawTag !== "string" || !rawTag.trim()) continue;
    const catEntry = resolveCatalogEntry(rawTag, catalog, ctx.normalizedCatalog);
    if (catEntry) {
      return {
        detected_franchise: catEntry.name,
        detected_franchise_type: catEntry.type,
        detected_source: `Metadata tag (${rawTag.trim()})`,
      };
    }
  }

  // 5. Model title / folder name hints (parenthetical, bracketed, or whole catalog phrase)
  const titleCandidates = [
    String(metadata.name || ""),
    String(candidate.name || ""),
    path.basename(candidate.storage_path),
  ].filter(Boolean);

  for (const rawTitle of titleCandidates) {
    const bracketMatches = [
      ...rawTitle.matchAll(/[（(\[]([^()（）\[\]]{2,80})[）)\]]/g),
    ].map((m) => m[1].trim());
    for (const segment of bracketMatches) {
      const catEntry = resolveCatalogEntry(segment, catalog, ctx.normalizedCatalog);
      if (catEntry) {
        return {
          detected_franchise: catEntry.name,
          detected_franchise_type: catEntry.type,
          detected_source: "Model title",
        };
      }
    }

    const normTitle = ` ${normalizeLooseKey(rawTitle)} `;
    if (normTitle.trim()) {
      for (const matcher of ctx.catalogMatchers) {
        if (normTitle.includes(` ${matcher.normTerm} `)) {
          return {
            detected_franchise: matcher.entry.name,
            detected_franchise_type: matcher.entry.type,
            detected_source: "Catalog match",
          };
        }
      }
    }
  }

  // 6. Fallback to immediate uncatalogued category folder between scanRoot and model
  if (nonGenericAncestorSegments.length > 0) {
    const folderCat = nonGenericAncestorSegments[nonGenericAncestorSegments.length - 1];
    return {
      detected_franchise: folderCat,
      detected_franchise_type: "Anime / Manga",
      detected_source: `Folder (${folderCat})`,
    };
  }

  return {
    detected_franchise: null,
    detected_franchise_type: "Anime / Manga",
    detected_source: null,
  };
}
