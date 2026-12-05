import { extractCharacterName } from "./characterNaming.js";
import { findFranchise, FRANCHISE_TYPES, FranchiseEntry, FranchiseType } from "./franchiseCatalog.js";

export interface RecognizedCivitaiMetadata {
  model_name: string;
  creator: string;
  base_model: string;
  model_type: string;
  tags: string[];
  trained_words: string[];
  character_name: string;
  franchise: string | null;
  franchise_type: FranchiseType;
  franchise_source: string | null;
  catalog_matched: boolean;
}

const GENERIC_CATEGORY_LABELS = new Set([
  "anime",
  "manga",
  "character",
  "characters",
  "style",
  "styles",
  "concept",
  "concepts",
  "clothing",
  "clothes",
  "outfit",
  "outfits",
  "costume",
  "costumes",
  "pose",
  "poses",
  "action",
  "background",
  "backgrounds",
  "celebrity",
  "person",
  "woman",
  "man",
  "girl",
  "boy",
  "female",
  "male",
  "1girl",
  "1boy",
  "solo",
  "lora",
  "locon",
  "lycoris",
  "dora",
  "checkpoint",
  "illustrious",
  "illustriousxl",
  "noobai",
  "noobaixl",
  "pony",
  "ponyxl",
  "sdxl",
  "sd 1.5",
  "sd1.5",
  "flux",
  "anima",
  "ilxl",
  "pdxl",
  "xl",
  "nsfw",
  "sfw",
  "commission",
  "other",
  "uncategorized",
  "game",
  "video game",
  "movie",
  "tv series",
  "novel",
  "light novel",
  "comic",
  "original",
  "original work",
  "v1",
  "v1.0",
  "v2",
  "v2.0",
  "v3",
  "alter",
  "bride",
  "summer",
  "swimsuit",
  "bunny",
  "maid",
  "school",
  "uniform",
  "default",
  "regular",
  "casual",
  "dress",
  "christmas",
  "halloween",
]);

function normalizeLoose(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface CatalogIndex {
  normalizedCatalog: Map<string, FranchiseEntry>;
  catalogMatchers: Array<{ normTerm: string; entry: FranchiseEntry }>;
  knownFranchiseTerms: string[];
}

export function buildCatalogRecognitionIndex(catalog: FranchiseEntry[]): CatalogIndex {
  const normalizedCatalog = new Map<string, FranchiseEntry>();
  const catalogMatchers: Array<{ normTerm: string; entry: FranchiseEntry }> = [];
  const seenTerms = new Set<string>();
  const knownSet = new Set<string>();

  for (const entry of catalog) {
    const terms = [entry.name, ...(entry.aliases || [])];
    for (const term of terms) {
      const cleaned = String(term || "").trim();
      if (!cleaned) continue;
      knownSet.add(cleaned);
      const norm = normalizeLoose(cleaned);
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

  catalogMatchers.sort((a, b) => b.normTerm.length - a.normTerm.length);

  return {
    normalizedCatalog,
    catalogMatchers,
    knownFranchiseTerms: Array.from(knownSet),
  };
}

function resolveCatalogEntry(
  rawCandidate: string,
  catalog: FranchiseEntry[],
  index: CatalogIndex
): FranchiseEntry | null {
  const trimmed = String(rawCandidate || "").trim();
  if (!trimmed) return null;
  const direct = findFranchise(catalog, trimmed);
  if (direct) return direct;
  const norm = normalizeLoose(trimmed);
  if (!norm) return null;
  return index.normalizedCatalog.get(norm) ?? null;
}

export function inferFranchiseType(params: {
  tags?: string[];
  modelName?: string;
  description?: string;
  matchedFranchise?: FranchiseEntry | null;
}): FranchiseType {
  if (params.matchedFranchise && (FRANCHISE_TYPES as readonly string[]).includes(params.matchedFranchise.type)) {
    return params.matchedFranchise.type;
  }

  const tagsLower = (params.tags || []).map((t) => normalizeLoose(t)).filter(Boolean);
  const combinedText = `${params.modelName || ""} ${(params.tags || []).join(" ")} ${params.description || ""}`.toLowerCase();

  const gameCues = [
    "video game",
    "game",
    "games",
    "gacha",
    "rpg",
    "jrpg",
    "mmorpg",
    "visual novel",
    "genshin",
    "honkai",
    "star rail",
    "zenless",
    "blue archive",
    "arknights",
    "wuthering waves",
    "nikke",
    "azur lane",
    "fate grand order",
    "pokemon",
    "persona",
    "final fantasy",
    "fire emblem",
    "street fighter",
    "tekken",
    "overwatch",
    "valorant",
    "league of legends",
    "elden ring",
    "zelda",
    "mario",
    "nintendo",
    "hoyoverse",
    "mihoyo",
  ];
  if (
    tagsLower.some((t) => gameCues.some((cue) => t === cue || t.includes(cue))) ||
    /\b(?:video\s*game|jrpg|mmorpg|gacha\s*game|visual\s*novel)\b/i.test(combinedText)
  ) {
    return "Video Game";
  }

  if (
    tagsLower.some((t) => t === "movie" || t === "film" || t === "cinema") ||
    /\b(?:feature\s*film|live[\s-]action\s*movie|animated\s*movie|theatrical\s*film)\b/i.test(combinedText)
  ) {
    return "Movie";
  }

  if (
    tagsLower.some((t) => t === "tv series" || t === "tv show" || t === "television" || t === "sitcom") ||
    /\b(?:tv\s*series|tv\s*show|television\s*series)\b/i.test(combinedText)
  ) {
    return "TV Series";
  }

  if (
    tagsLower.some((t) => t === "comic" || t === "comics" || t === "western comics" || t === "manhwa" || t === "webtoon")
  ) {
    if (tagsLower.includes("comic") || tagsLower.includes("comics") || tagsLower.includes("western comics")) {
      return "Comic";
    }
  }

  if (
    tagsLower.some((t) => t === "book" || t === "novel" || t === "light novel" || t === "books")
  ) {
    return "Book / Novel";
  }

  if (
    tagsLower.some((t) => t === "original character" || t === "oc" || t === "original work" || t === "original")
  ) {
    return "Original Work";
  }

  return "Anime / Manga";
}

function isLikelyInferredSeriesSegment(segment: string, characterCandidate: string): boolean {
  const cleaned = segment.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 3 || cleaned.length > 75) return false;
  const norm = normalizeLoose(cleaned);
  if (!norm || GENERIC_CATEGORY_LABELS.has(norm)) return false;
  if (characterCandidate && normalizeLoose(characterCandidate) === norm) return false;

  // Reject version tags, trigger/tech combinations, dates, or bracketed resolutions
  if (/^(?:v?\d+(?:\.\d+)*|epoch\s*\d+|sdxl|ilxl|pdxl|pony|noobai|illustrious|anima|flux|sd\s*1\.?5)$/i.test(cleaned)) {
    return false;
  }
  const slashParts = cleaned.split(/[/,|&+]+/).map((p) => normalizeLoose(p)).filter(Boolean);
  if (slashParts.length > 1 && slashParts.every((p) => GENERIC_CATEGORY_LABELS.has(p) || /^[a-z]{2,5}\d*$/.test(p))) {
    return false;
  }
  const words = norm.split(/\s+/).filter(Boolean);
  if (words.length > 0 && words.every((w) => GENERIC_CATEGORY_LABELS.has(w))) {
    return false;
  }
  if (/^\d+(?:\.\d+)?$/.test(cleaned)) return false;

  return true;
}

function stripHtmlBasic(html: string): string {
  return String(html || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function extractModelMetadataFields(model: Record<string, any> | null | undefined): {
  modelName: string;
  creator: string;
  baseModel: string;
  modelType: string;
  tags: string[];
  trainedWords: string[];
  descriptionText: string;
} {
  const m = model && typeof model === "object" ? model : {};
  const modelName = String(m.name || "").trim();
  const creatorObj = m.creator;
  const creator =
    creatorObj && typeof creatorObj === "object" && !Array.isArray(creatorObj)
      ? String(creatorObj.username || creatorObj.name || "").trim()
      : typeof creatorObj === "string"
        ? creatorObj.trim()
        : "";

  const versions: any[] = Array.isArray(m.modelVersions) ? m.modelVersions : [];
  const firstVer = versions[0] && typeof versions[0] === "object" ? versions[0] : null;
  const baseModel = String(
    m.baseModel || firstVer?.baseModel || (Array.isArray(m.baseModels) ? m.baseModels[0] : "") || ""
  ).trim();
  const modelType = String(m.type || "LORA").trim() || "LORA";

  const tags: string[] = Array.isArray(m.tags)
    ? Array.from(new Set(m.tags.map((t: any) => String(t || "").trim()).filter(Boolean)))
    : [];

  const trainedWordsSet = new Set<string>();
  if (Array.isArray(m.trainedWords)) {
    for (const tw of m.trainedWords) {
      const s = String(tw?.word || tw?.name || tw || "").trim();
      if (s) trainedWordsSet.add(s);
    }
  }
  for (const v of versions) {
    if (v && typeof v === "object" && Array.isArray(v.trainedWords)) {
      for (const tw of v.trainedWords) {
        const s = String(tw?.word || tw?.name || tw || "").trim();
        if (s) trainedWordsSet.add(s);
      }
    }
  }

  const descriptionText = stripHtmlBasic(String(m.description || "")).slice(0, 1200);

  return {
    modelName,
    creator,
    baseModel,
    modelType,
    tags,
    trainedWords: Array.from(trainedWordsSet),
    descriptionText,
  };
}

export function resolveCivitaiMetadataFromModel(
  model: Record<string, any> | null | undefined,
  catalog: FranchiseEntry[],
  options?: {
    catalogIndex?: CatalogIndex;
    fallbackTitle?: string | null;
    existingFranchiseHint?: { franchise: string; type: FranchiseType } | null;
  }
): RecognizedCivitaiMetadata {
  const index = options?.catalogIndex || buildCatalogRecognitionIndex(catalog);
  const extracted = extractModelMetadataFields(model);
  const effectiveTitle = extracted.modelName || String(options?.fallbackTitle || "").trim();
  const plainTitleForFallback = effectiveTitle;

  let matchedCatalog: FranchiseEntry | null = null;
  let franchise: string | null = null;
  let franchiseSource: string | null = null;

  // 1. Existing library entry (highest certainty if already saved locally)
  if (options?.existingFranchiseHint?.franchise) {
    const resolved = resolveCatalogEntry(options.existingFranchiseHint.franchise, catalog, index);
    matchedCatalog = resolved;
    franchise = resolved ? resolved.name : options.existingFranchiseHint.franchise;
    franchiseSource = "Library entry";
  }

  // 2. Tags checked against franchise catalog & aliases
  if (!franchise && extracted.tags.length > 0) {
    const tagMatches: Array<{ normLen: number; entry: FranchiseEntry; rawTag: string }> = [];
    for (const rawTag of extracted.tags) {
      const cat = resolveCatalogEntry(rawTag, catalog, index);
      if (cat) {
        tagMatches.push({ normLen: normalizeLoose(rawTag).length, entry: cat, rawTag });
      }
    }
    if (tagMatches.length > 0) {
      // Prefer more specific longer franchise tag (e.g. "Fate/Grand Order" over "Fate")
      tagMatches.sort((a, b) => b.normLen - a.normLen);
      matchedCatalog = tagMatches[0].entry;
      franchise = matchedCatalog.name;
      franchiseSource = `Tag (${tagMatches[0].rawTag})`;
    }
  }

  // 3. Title bracket/parenthetical segments checked against catalog
  const titleCandidates = [effectiveTitle, String(options?.fallbackTitle || "").trim()].filter(Boolean);
  if (!franchise) {
    for (const rawTitle of titleCandidates) {
      const bracketMatches = [...rawTitle.matchAll(/[（(\[【「]([^()（）\[\]【】「」]{2,90})[）)\]】」]/g)].map((m) =>
        m[1].trim()
      );
      for (const seg of bracketMatches) {
        const cat = resolveCatalogEntry(seg, catalog, index);
        if (cat) {
          matchedCatalog = cat;
          franchise = cat.name;
          franchiseSource = "Model title";
          break;
        }
      }
      if (franchise) break;

      // Also check major delimiter segments (e.g. "Character - Franchise" or "Character | Franchise")
      const delimited = rawTitle.split(/\s+(?:\||—|–|-|\/\/|·|•)\s+|\s*｜\s*/).map((s) => s.trim()).filter(Boolean);
      for (const seg of delimited) {
        const cat = resolveCatalogEntry(seg, catalog, index);
        if (cat) {
          matchedCatalog = cat;
          franchise = cat.name;
          franchiseSource = "Model title";
          break;
        }
      }
      if (franchise) break;

      // Phrase scan inside normalized title (longest catalog term first)
      const normTitle = ` ${normalizeLoose(rawTitle)} `;
      if (normTitle.trim()) {
        for (const matcher of index.catalogMatchers) {
          if (normTitle.includes(` ${matcher.normTerm} `)) {
            matchedCatalog = matcher.entry;
            franchise = matcher.entry.name;
            franchiseSource = "Catalog match";
            break;
          }
        }
      }
      if (franchise) break;
    }
  }

  // 4. Explicit description series markers matching catalog (e.g. "Anime: ...", "Series: ...", "Game: ...")
  if (!franchise && extracted.descriptionText) {
    const explicitLines = [
      ...extracted.descriptionText.matchAll(
        /\b(?:franchise|series|anime|game|from|source)\s*[:：]\s*([^.,;\n|]{2,70})/gi
      ),
    ];
    for (const m of explicitLines) {
      const cand = m[1].trim();
      const cat = resolveCatalogEntry(cand, catalog, index);
      if (cat) {
        matchedCatalog = cat;
        franchise = cat.name;
        franchiseSource = "Model description";
        break;
      }
    }
  }

  // Extract character name with known franchise context BEFORE tentative new-franchise inference
  const prelimCharName = effectiveTitle
    ? extractCharacterName(effectiveTitle, {
        knownFranchises: index.knownFranchiseTerms,
        franchise,
        tags: extracted.tags,
        trainedWords: extracted.trainedWords,
        description: extracted.descriptionText,
        fallback: "",
      })
    : "";

  // 5. Infer clean new franchise from trailing parenthetical or `Char | New Series` ONLY if clear and uncatalogued
  if (!franchise && effectiveTitle) {
    const trailingParen = effectiveTitle.match(/[（(]([^()（）]{3,75})[）)]\s*(?:\[[^\]]+\]\s*)*$/);
    if (trailingParen && isLikelyInferredSeriesSegment(trailingParen[1], prelimCharName)) {
      const cand = trailingParen[1].trim();
      const cat = resolveCatalogEntry(cand, catalog, index);
      matchedCatalog = cat;
      franchise = cat ? cat.name : cand;
      franchiseSource = cat ? "Model title" : "Inferred from title";
    } else {
      const pipeParts = effectiveTitle.split(/\s+(?:\||—|–|｜)\s+/).map((s) => s.trim()).filter(Boolean);
      if (pipeParts.length >= 2) {
        // If first part gave us the character name, inspect remaining parts for a non-technical franchise name
        for (const seg of pipeParts.slice(1)) {
          const cleanSeg = seg.replace(/\[[^\]]+\]/g, "").trim();
          if (isLikelyInferredSeriesSegment(cleanSeg, prelimCharName)) {
            const cat = resolveCatalogEntry(cleanSeg, catalog, index);
            matchedCatalog = cat;
            franchise = cat ? cat.name : cleanSeg;
            franchiseSource = cat ? "Model title" : "Inferred from title";
            break;
          }
        }
      }
    }
  }

  const finalCharName =
    effectiveTitle
      ? extractCharacterName(effectiveTitle, {
          knownFranchises: index.knownFranchiseTerms,
          franchise,
          tags: extracted.tags,
          trainedWords: extracted.trainedWords,
          description: extracted.descriptionText,
          fallback: "",
        })
      : "";

  const franchiseType = inferFranchiseType({
    tags: extracted.tags,
    modelName: plainTitleForFallback,
    description: extracted.descriptionText,
    matchedFranchise: matchedCatalog,
  });

  return {
    model_name: effectiveTitle,
    creator: extracted.creator,
    base_model: extracted.baseModel,
    model_type: extracted.modelType,
    tags: extracted.tags,
    trained_words: extracted.trainedWords,
    character_name: finalCharName,
    franchise,
    franchise_type: franchiseType,
    franchise_source: franchiseSource,
    catalog_matched: Boolean(matchedCatalog),
  };
}
