import fs from "node:fs";
import path from "node:path";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export type SearchLanguageCode = "en" | "ja" | "zh_hans" | "zh_hant";

export interface SearchLanguageMeta {
  code: SearchLanguageCode;
  label: string;
  shortLabel: string;
}

export const SEARCH_LANGUAGES: readonly SearchLanguageMeta[] = [
  { code: "en", label: "English", shortLabel: "EN" },
  { code: "ja", label: "Japanese", shortLabel: "JA" },
  { code: "zh_hans", label: "Chinese (Simplified)", shortLabel: "ZH-S" },
  { code: "zh_hant", label: "Chinese (Traditional)", shortLabel: "ZH-T" },
] as const;

export const VALID_SEARCH_LANGUAGE_CODES = new Set<SearchLanguageCode>([
  "en",
  "ja",
  "zh_hans",
  "zh_hant",
]);

export interface SearchPreferences {
  multilingual_enabled: boolean;
  languages: Record<SearchLanguageCode, boolean>;
}

export const DEFAULT_SEARCH_PREFERENCES: SearchPreferences = {
  multilingual_enabled: true,
  languages: {
    en: true,
    ja: true,
    zh_hans: true,
    zh_hant: true,
  },
};

export interface LanguageVariantRecord {
  officialName: string | null;
  aliases: string[];
  franchiseName: string | null;
  verified: boolean;
  confidence: "high" | "medium" | "low" | "unverified";
  notes?: string;
}

export interface ResearchSourceRef {
  title: string;
  url: string;
}

export interface CharacterResearchRecord {
  cacheKey: string;
  originalQuery: string;
  isEntityQuery: boolean;
  characterName: string | null;
  franchiseName: string | null;
  entityType: "character" | "franchise" | "style" | "concept" | "unknown";
  confidence: "high" | "medium" | "low" | "unverified";
  provider?: "gemini_ai" | "public_db";
  sources: ResearchSourceRef[];
  lastVerifiedAt: string;
  languages: Record<SearchLanguageCode, LanguageVariantRecord>;
}

interface MultilingualCacheFile {
  version: 1;
  entries: Record<string, CharacterResearchRecord>;
  aliasIndex: Record<string, string>;
}

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const GEMINI_RESEARCH_MODEL = "gemini-4-hydrogen";
const PUBLIC_DB_USER_AGENT =
  "AnimeLoRALibrary/1.0 (https://github.com/anime-lora-library)";
const PUBLIC_DB_TIMEOUT_MS = 8500;

export function normalizeSearchPreferences(raw: unknown): SearchPreferences {
  const input = raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
  const rawLangs =
    input.languages && typeof input.languages === "object"
      ? (input.languages as Record<string, any>)
      : {};

  return {
    multilingual_enabled:
      typeof input.multilingual_enabled === "boolean"
        ? input.multilingual_enabled
        : DEFAULT_SEARCH_PREFERENCES.multilingual_enabled,
    languages: {
      en:
        typeof rawLangs.en === "boolean"
          ? rawLangs.en
          : DEFAULT_SEARCH_PREFERENCES.languages.en,
      ja:
        typeof rawLangs.ja === "boolean"
          ? rawLangs.ja
          : DEFAULT_SEARCH_PREFERENCES.languages.ja,
      zh_hans:
        typeof rawLangs.zh_hans === "boolean"
          ? rawLangs.zh_hans
          : DEFAULT_SEARCH_PREFERENCES.languages.zh_hans,
      zh_hant:
        typeof rawLangs.zh_hant === "boolean"
          ? rawLangs.zh_hant
          : DEFAULT_SEARCH_PREFERENCES.languages.zh_hant,
    },
  };
}

export function getEnabledLanguages(prefs: SearchPreferences): SearchLanguageCode[] {
  return SEARCH_LANGUAGES.filter((l) => prefs.languages[l.code]).map((l) => l.code);
}

export function normalizeCacheKey(text: unknown): string {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function emptyVariant(): LanguageVariantRecord {
  return {
    officialName: null,
    aliases: [],
    franchiseName: null,
    verified: false,
    confidence: "unverified",
  };
}

function readCacheFile(cachePath: string): MultilingualCacheFile {
  try {
    if (!fs.existsSync(cachePath)) {
      return { version: 1, entries: {}, aliasIndex: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf-8"));
    if (!parsed || typeof parsed !== "object") {
      return { version: 1, entries: {}, aliasIndex: {} };
    }
    return {
      version: 1,
      entries:
        parsed.entries && typeof parsed.entries === "object" ? parsed.entries : {},
      aliasIndex:
        parsed.aliasIndex && typeof parsed.aliasIndex === "object"
          ? parsed.aliasIndex
          : {},
    };
  } catch {
    return { version: 1, entries: {}, aliasIndex: {} };
  }
}

function writeCacheFileAtomic(cachePath: string, cache: MultilingualCacheFile): void {
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  const tmp = `${cachePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), "utf-8");
  fs.renameSync(tmp, cachePath);
}

function isRecordFresh(record: CharacterResearchRecord): boolean {
  const ts = Date.parse(record.lastVerifiedAt || "");
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts < CACHE_TTL_MS;
}

function lookupCachedRecord(
  cache: MultilingualCacheFile,
  query: string
): CharacterResearchRecord | null {
  const key = normalizeCacheKey(query);
  if (!key) return null;
  if (cache.entries[key]) {
    return cache.entries[key];
  }
  const mappedKey = cache.aliasIndex[key];
  if (mappedKey && cache.entries[mappedKey]) {
    return cache.entries[mappedKey];
  }
  return null;
}

function saveRecordToCache(
  cachePath: string,
  cache: MultilingualCacheFile,
  record: CharacterResearchRecord
): void {
  cache.entries[record.cacheKey] = record;

  // Index normalized aliases/combinations so slightly reordered queries reuse the same research
  const keysToIndex = new Set<string>([record.cacheKey]);
  if (record.characterName && record.franchiseName) {
    keysToIndex.add(normalizeCacheKey(`${record.characterName} ${record.franchiseName}`));
    keysToIndex.add(normalizeCacheKey(`${record.franchiseName} ${record.characterName}`));
  }
  for (const lang of ["en", "ja", "zh_hans", "zh_hant"] as SearchLanguageCode[]) {
    const v = record.languages[lang];
    if (!v || !v.verified) continue;
    if (v.officialName && v.franchiseName) {
      keysToIndex.add(normalizeCacheKey(`${v.officialName} ${v.franchiseName}`));
      keysToIndex.add(normalizeCacheKey(`${v.franchiseName} ${v.officialName}`));
    }
    for (const alias of v.aliases || []) {
      if (v.franchiseName) {
        keysToIndex.add(normalizeCacheKey(`${alias} ${v.franchiseName}`));
      }
    }
  }
  for (const idxKey of keysToIndex) {
    if (idxKey && !cache.aliasIndex[idxKey]) {
      cache.aliasIndex[idxKey] = record.cacheKey;
    }
  }

  writeCacheFileAtomic(cachePath, cache);
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = String(process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function sanitizeStringArray(input: unknown, maxItems = 5): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    const s = String(item ?? "").trim();
    if (!s || s.length > 100) continue;
    const norm = s.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeConfidence(
  val: unknown
): "high" | "medium" | "low" | "unverified" {
  const s = String(val || "")
    .trim()
    .toLowerCase();
  if (s === "high" || s === "medium" || s === "low") return s;
  return "unverified";
}

function sanitizeVariant(raw: unknown): LanguageVariantRecord {
  if (!raw || typeof raw !== "object") return emptyVariant();
  const obj = raw as Record<string, any>;
  const confidence = normalizeConfidence(obj.confidence);
  const officialNameRaw =
    typeof obj.officialName === "string" && obj.officialName.trim()
      ? obj.officialName.trim()
      : null;
  const verified =
    obj.verified === true &&
    confidence !== "unverified" &&
    Boolean(officialNameRaw || (Array.isArray(obj.aliases) && obj.aliases.length > 0));

  const aliases = sanitizeStringArray(obj.aliases, 5).filter(
    (a) => !officialNameRaw || a.toLowerCase() !== officialNameRaw.toLowerCase()
  );

  return {
    officialName: officialNameRaw,
    aliases,
    franchiseName:
      typeof obj.franchiseName === "string" && obj.franchiseName.trim()
        ? obj.franchiseName.trim()
        : null,
    verified,
    confidence: verified ? confidence : "unverified",
    notes:
      typeof obj.notes === "string" && obj.notes.trim()
        ? obj.notes.trim().slice(0, 200)
        : undefined,
  };
}

function extractJsonObject(text: string): Record<string, any> | null {
  const trimmed = String(text || "").trim();
  if (!trimmed) return null;

  // Strip optional markdown code fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidateText = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    const parsed = JSON.parse(candidateText);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // try extracting first {...} block
  }

  const firstBrace = candidateText.indexOf("{");
  const lastBrace = candidateText.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(candidateText.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function buildResearchRecord(
  query: string,
  parsed: Record<string, any>,
  groundingSources: ResearchSourceRef[],
  provider: "gemini_ai" | "public_db"
): CharacterResearchRecord {
  const langsObj =
    parsed.languages && typeof parsed.languages === "object"
      ? (parsed.languages as Record<string, any>)
      : {};

  const parsedSources: ResearchSourceRef[] = Array.isArray(parsed.sources)
    ? parsed.sources
        .filter((s: any) => s && typeof s === "object" && (s.url || s.title))
        .map((s: any) => ({
          title: String(s.title || s.url || "Reference").trim().slice(0, 140),
          url: String(s.url || "").trim().slice(0, 300),
        }))
        .slice(0, 6)
    : [];

  const mergedSources: ResearchSourceRef[] = [];
  const seenUrls = new Set<string>();
  for (const src of [...groundingSources, ...parsedSources]) {
    const key = src.url || src.title;
    if (!key || seenUrls.has(key)) continue;
    seenUrls.add(key);
    mergedSources.push(src);
    if (mergedSources.length >= 6) break;
  }

  const entityTypeRaw = String(parsed.entityType || "unknown")
    .trim()
    .toLowerCase();
  const entityType: CharacterResearchRecord["entityType"] =
    entityTypeRaw === "character" ||
    entityTypeRaw === "franchise" ||
    entityTypeRaw === "style" ||
    entityTypeRaw === "concept"
      ? entityTypeRaw
      : "unknown";

  return {
    cacheKey: normalizeCacheKey(query),
    originalQuery: query.trim(),
    isEntityQuery: Boolean(parsed.isEntityQuery ?? true),
    characterName:
      typeof parsed.characterName === "string" && parsed.characterName.trim()
        ? parsed.characterName.trim()
        : null,
    franchiseName:
      typeof parsed.franchiseName === "string" && parsed.franchiseName.trim()
        ? parsed.franchiseName.trim()
        : null,
    entityType,
    confidence: normalizeConfidence(parsed.confidence),
    provider,
    sources: mergedSources,
    lastVerifiedAt: new Date().toISOString(),
    languages: {
      en: sanitizeVariant(langsObj.en),
      ja: sanitizeVariant(langsObj.ja),
      zh_hans: sanitizeVariant(langsObj.zh_hans),
      zh_hant: sanitizeVariant(langsObj.zh_hant),
    },
  };
}

// ── FREE PUBLIC MULTI-DATABASE CHARACTER RESEARCH (ZERO API KEY NEEDED) ──────

const QUERY_STOPWORDS = new Set([
  "the",
  "of",
  "in",
  "a",
  "an",
  "and",
  "or",
  "to",
  "from",
  "by",
  "for",
  "on",
  "no",
  "wa",
  "ga",
  "ni",
  "lora",
  "il",
  "sdxl",
  "pony",
]);

function tokenizeForMatch(text: unknown): string[] {
  return String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !QUERY_STOPWORDS.has(t));
}

function tokenOverlapScore(queryTokens: string[], candidateText: unknown): number {
  if (queryTokens.length === 0) return 0;
  const norm = String(candidateText ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ");
  if (!norm.trim()) return 0;
  const candTokens = new Set(
    norm
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 1)
  );
  let matched = 0;
  for (const qt of queryTokens) {
    if (candTokens.has(qt) || norm.includes(qt)) {
      matched += 1;
    }
  }
  return matched / queryTokens.length;
}

interface QuerySplitHypothesis {
  charQuery: string;
  franchiseQuery: string;
  charTokens: string[];
  franchiseTokens: string[];
}

function buildQueryHypotheses(query: string): {
  trimmed: string;
  allTokens: string[];
  hypotheses: QuerySplitHypothesis[];
  charSearchTerms: string[];
  franchiseSearchTerms: string[];
} {
  const trimmed = query.replace(/\s+/g, " ").trim();
  const rawWords = trimmed.split(/\s+/).filter(Boolean);
  const allTokens = tokenizeForMatch(trimmed);

  const hypotheses: QuerySplitHypothesis[] = [
    {
      charQuery: trimmed,
      franchiseQuery: "",
      charTokens: allTokens,
      franchiseTokens: [],
    },
  ];

  // Forward splits: first k words as character, remaining words as franchise
  // Example: "Alpha The Eminence in Shadow" -> ("Alpha", "The Eminence in Shadow")
  for (const k of [1, 2, 3]) {
    if (rawWords.length > k) {
      const charPart = rawWords.slice(0, k).join(" ");
      const franPart = rawWords.slice(k).join(" ");
      const cToks = tokenizeForMatch(charPart);
      const fToks = tokenizeForMatch(franPart);
      if (cToks.length > 0 && fToks.length > 0) {
        hypotheses.push({
          charQuery: charPart,
          franchiseQuery: franPart,
          charTokens: cToks,
          franchiseTokens: fToks,
        });
      }
    }
  }

  // Reverse splits: first k words as franchise, remaining as character
  // Example: "Genshin Impact Raiden Shogun" -> ("Raiden Shogun", "Genshin Impact")
  for (const k of [1, 2]) {
    if (rawWords.length > k) {
      const franPart = rawWords.slice(0, k).join(" ");
      const charPart = rawWords.slice(k).join(" ");
      const cToks = tokenizeForMatch(charPart);
      const fToks = tokenizeForMatch(franPart);
      if (cToks.length > 0 && fToks.length > 0) {
        hypotheses.push({
          charQuery: charPart,
          franchiseQuery: franPart,
          charTokens: cToks,
          franchiseTokens: fToks,
        });
      }
    }
  }

  const charSearchTerms: string[] = [];
  const seenChar = new Set<string>();
  const addCharTerm = (s: string) => {
    const clean = s.trim();
    if (!clean) return;
    const low = clean.toLowerCase();
    if (seenChar.has(low)) return;
    seenChar.add(low);
    charSearchTerms.push(clean);
  };

  addCharTerm(trimmed);
  for (const h of hypotheses) {
    if (h.franchiseQuery) addCharTerm(h.charQuery);
    if (charSearchTerms.length >= 4) break;
  }

  const franchiseSearchTerms: string[] = [];
  const seenFran = new Set<string>();
  const addFranTerm = (s: string) => {
    const clean = s.trim();
    if (!clean) return;
    const low = clean.toLowerCase();
    if (seenFran.has(low)) return;
    seenFran.add(low);
    franchiseSearchTerms.push(clean);
  };
  for (const h of hypotheses) {
    if (h.franchiseQuery) addFranTerm(h.franchiseQuery);
  }
  addFranTerm(trimmed);

  return {
    trimmed,
    allTokens,
    hypotheses,
    charSearchTerms: charSearchTerms.slice(0, 4),
    franchiseSearchTerms: franchiseSearchTerms.slice(0, 3),
  };
}

async function fetchJsonSafe<T = any>(
  url: string,
  init: RequestInit = {},
  timeoutMs = PUBLIC_DB_TIMEOUT_MS
): Promise<T | null> {
  try {
    const headers = new Headers(init.headers || {});
    if (!headers.has("User-Agent")) {
      headers.set("User-Agent", PUBLIC_DB_USER_AGENT);
    }
    const res = await fetch(url, {
      ...init,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

interface AniListCandidateResult {
  character: {
    id: number;
    siteUrl: string;
    fullName: string | null;
    nativeName: string | null;
    alternatives: string[];
    favourites: number;
    matchedFranchise: {
      english: string | null;
      romaji: string | null;
      native: string | null;
      siteUrl: string | null;
      synonyms: string[];
    } | null;
  } | null;
  franchiseOnly: {
    english: string | null;
    romaji: string | null;
    native: string | null;
    siteUrl: string | null;
    synonyms: string[];
    popularity: number;
  } | null;
}

async function queryAniListPublic(
  charTerms: string[],
  franchiseTerms: string[],
  rawQuery: string,
  hypotheses: QuerySplitHypothesis[]
): Promise<AniListCandidateResult> {
  const fields: string[] = [];
  const uniqueCharTerms = charTerms.slice(0, 4);
  const mediaSearchTerm = franchiseTerms[0] || rawQuery;

  uniqueCharTerms.forEach((term, idx) => {
    fields.push(`
      c${idx}: Page(page: 1, perPage: 10) {
        characters(search: ${JSON.stringify(term)}, sort: [SEARCH_MATCH, FAVOURITES_DESC]) {
          id
          siteUrl
          favourites
          name {
            full
            native
            alternative
          }
          media(perPage: 8, sort: POPULARITY_DESC) {
            nodes {
              id
              type
              siteUrl
              popularity
              title {
                english
                romaji
                native
              }
              synonyms
            }
          }
        }
      }
    `);
  });

  if (mediaSearchTerm) {
    fields.push(`
      m0: Page(page: 1, perPage: 6) {
        media(search: ${JSON.stringify(mediaSearchTerm)}, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
          id
          type
          siteUrl
          popularity
          title {
            english
            romaji
            native
          }
          synonyms
        }
      }
    `);
  }

  const gql = `query { ${fields.join("\n")} }`;
  const resp = await fetchJsonSafe<{ data?: Record<string, any> }>(
    "https://graphql.anilist.co",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ query: gql }),
    }
  );

  const data = resp?.data;
  if (!data || typeof data !== "object") {
    return { character: null, franchiseOnly: null };
  }

  const allCharNodes: any[] = [];
  const seenCharIds = new Set<number>();
  for (let idx = 0; idx < uniqueCharTerms.length; idx++) {
    const pageChars = data[`c${idx}`]?.characters;
    if (!Array.isArray(pageChars)) continue;
    for (const ch of pageChars) {
      if (!ch || typeof ch.id !== "number" || seenCharIds.has(ch.id)) continue;
      seenCharIds.add(ch.id);
      allCharNodes.push(ch);
    }
  }

  const allQueryTokens = tokenizeForMatch(rawQuery);
  let bestChar: AniListCandidateResult["character"] = null;
  let bestCharScore = 0;

  for (const ch of allCharNodes) {
    const fullName = typeof ch.name?.full === "string" ? ch.name.full.trim() : null;
    const nativeName =
      typeof ch.name?.native === "string" ? ch.name.native.trim() : null;
    const alts: string[] = Array.isArray(ch.name?.alternative)
      ? ch.name.alternative.map((a: any) => String(a || "").trim()).filter(Boolean)
      : [];
    const mediaNodes: any[] = Array.isArray(ch.media?.nodes) ? ch.media.nodes : [];
    const nameTexts = [fullName, nativeName, ...alts].filter(Boolean) as string[];
    const favBonus = Math.log10(Math.max(10, Number(ch.favourites || 0)) + 10) * 6;

    // Test every split hypothesis against (character names, linked media titles)
    for (const hyp of hypotheses) {
      let bestNameScore = 0;
      for (const nt of nameTexts) {
        const lowNt = nt.toLowerCase();
        const lowCand = hyp.charQuery.toLowerCase();
        if (lowNt === lowCand) {
          bestNameScore = Math.max(bestNameScore, 100);
        } else {
          const ov = tokenOverlapScore(hyp.charTokens, nt);
          if (ov > 0) {
            bestNameScore = Math.max(bestNameScore, ov * 78);
          }
        }
      }
      if (bestNameScore < 40) continue;

      let bestMediaScore = 0;
      let bestMediaNode: any = mediaNodes[0] || null;

      if (hyp.franchiseTokens.length > 0) {
        for (const m of mediaNodes) {
          const titles = [
            m?.title?.english,
            m?.title?.romaji,
            m?.title?.native,
            ...(Array.isArray(m?.synonyms) ? m.synonyms : []),
          ].filter(Boolean) as string[];

          let mScore = 0;
          for (const t of titles) {
            if (t.toLowerCase() === hyp.franchiseQuery.toLowerCase()) {
              mScore = Math.max(mScore, 120);
            } else {
              const ov = tokenOverlapScore(hyp.franchiseTokens, t);
              mScore = Math.max(mScore, ov * 100);
            }
          }
          if (mScore > bestMediaScore) {
            bestMediaScore = mScore;
            bestMediaNode = m;
          }
        }
      } else {
        // Single-part query: prefer exact match + popularity
        bestMediaScore = allQueryTokens.length <= 2 ? 40 : 0;
      }

      // Strongly penalize multi-word queries that have franchise context words which match NONE of the character's media
      const hasFranchiseContext = hyp.franchiseTokens.length > 0;
      const totalScore =
        bestNameScore +
        (hasFranchiseContext
          ? bestMediaScore >= 40
            ? bestMediaScore * 1.4
            : -65
          : bestMediaScore) +
        favBonus;

      if (totalScore > bestCharScore) {
        bestCharScore = totalScore;
        bestChar = {
          id: ch.id,
          siteUrl: String(ch.siteUrl || `https://anilist.co/character/${ch.id}`),
          fullName,
          nativeName,
          alternatives: alts,
          favourites: Number(ch.favourites || 0),
          matchedFranchise: bestMediaNode
            ? {
                english: bestMediaNode.title?.english?.trim() || null,
                romaji: bestMediaNode.title?.romaji?.trim() || null,
                native: bestMediaNode.title?.native?.trim() || null,
                siteUrl: bestMediaNode.siteUrl || null,
                synonyms: Array.isArray(bestMediaNode.synonyms)
                  ? bestMediaNode.synonyms.map((s: any) => String(s || "").trim()).filter(Boolean)
                  : [],
              }
            : null,
        };
      }
    }
  }

  if (bestCharScore < 85) {
    bestChar = null;
  }

  let franchiseOnly: AniListCandidateResult["franchiseOnly"] = null;
  const mediaList: any[] = Array.isArray(data.m0?.media) ? data.m0.media : [];
  let bestFranScore = 0;
  for (const m of mediaList) {
    const titles = [
      m?.title?.english,
      m?.title?.romaji,
      m?.title?.native,
      ...(Array.isArray(m?.synonyms) ? m.synonyms : []),
    ].filter(Boolean) as string[];
    let score = 0;
    for (const t of titles) {
      if (t.toLowerCase() === rawQuery.toLowerCase()) {
        score = Math.max(score, 120);
      } else {
        score = Math.max(score, tokenOverlapScore(allQueryTokens, t) * 95);
      }
    }
    if (score >= 70 && score > bestFranScore) {
      bestFranScore = score;
      franchiseOnly = {
        english: m?.title?.english?.trim() || null,
        romaji: m?.title?.romaji?.trim() || null,
        native: m?.title?.native?.trim() || null,
        siteUrl: m?.siteUrl || null,
        synonyms: Array.isArray(m?.synonyms)
          ? m.synonyms.map((s: any) => String(s || "").trim()).filter(Boolean)
          : [],
        popularity: Number(m?.popularity || 0),
      };
    }
  }

  return { character: bestChar, franchiseOnly };
}

interface WikidataMatchResult {
  qid: string;
  url: string;
  isCharacter: boolean;
  isFranchise: boolean;
  en: { officialName: string | null; aliases: string[] };
  ja: { officialName: string | null; aliases: string[] };
  zh_hans: { officialName: string | null; aliases: string[] };
  zh_hant: { officialName: string | null; aliases: string[] };
  zh_generic: { officialName: string | null; aliases: string[] };
  franchiseHints: {
    en: string | null;
    ja: string | null;
    zh_hans: string | null;
    zh_hant: string | null;
  };
}

function extractFranchiseFromWikidataDesc(ent: any): WikidataMatchResult["franchiseHints"] {
  const enDesc = String(ent?.descriptions?.en?.value || "").trim();
  const jaDesc = String(ent?.descriptions?.ja?.value || "").trim();
  const zhHansDesc = String(
    ent?.descriptions?.["zh-hans"]?.value ||
      ent?.descriptions?.["zh-cn"]?.value ||
      ""
  ).trim();
  const zhHantDesc = String(
    ent?.descriptions?.["zh-hant"]?.value ||
      ent?.descriptions?.["zh-tw"]?.value ||
      ent?.descriptions?.["zh-hk"]?.value ||
      ""
  ).trim();
  const zhDesc = String(ent?.descriptions?.zh?.value || "").trim();

  const enMatch =
    enDesc.match(/(?:character\s+(?:in|from|of)|protagonist\s+(?:in|of)|heroine\s+(?:in|of))\s+(.+)$/i);
  const jaMatch = jaDesc.match(/[『「]([^』」]+)[』」]/);
  const zhHansMatch = zhHansDesc.match(/[《『]([^》』]+)[》』]/);
  const zhHantMatch = zhHantDesc.match(/[《『]([^》』]+)[》』]/);
  const zhMatch = zhDesc.match(/[《『]([^》』]+)[》』]/);

  return {
    en: enMatch ? enMatch[1].trim() : null,
    ja: jaMatch ? jaMatch[1].trim() : null,
    zh_hans: zhHansMatch ? zhHansMatch[1].trim() : null,
    zh_hant: zhHantMatch ? zhHantMatch[1].trim() : zhMatch ? zhMatch[1].trim() : null,
  };
}

async function queryWikidataPublic(
  searchTerms: string[],
  hypotheses: QuerySplitHypothesis[],
  rawQuery: string,
  extraSearchTerm?: string | null
): Promise<WikidataMatchResult | null> {
  const queriesToRun: Array<{ term: string; lang: string }> = [];
  const seenQ = new Set<string>();
  const addWdq = (term: string, lang: string) => {
    const clean = term.trim();
    if (!clean) return;
    const key = `${lang}:${clean.toLowerCase()}`;
    if (seenQ.has(key)) return;
    seenQ.add(key);
    queriesToRun.push({ term: clean, lang });
  };

  for (const t of searchTerms.slice(0, 3)) {
    const sc = detectQueryScript(t);
    addWdq(t, sc.hasKana ? "ja" : sc.hasCjk ? "zh" : "en");
  }
  if (extraSearchTerm) {
    const sc = detectQueryScript(extraSearchTerm);
    addWdq(extraSearchTerm, sc.hasKana ? "ja" : sc.hasCjk ? "zh" : "en");
  }

  const searchPayloads = await Promise.all(
    queriesToRun.map(({ term, lang }) => {
      const params = new URLSearchParams({
        action: "wbsearchentities",
        search: term,
        language: lang,
        uselang: "en",
        limit: "5",
        format: "json",
      });
      return fetchJsonSafe<{ search?: any[] }>(
        `https://www.wikidata.org/w/api.php?${params.toString()}`
      );
    })
  );

  const qids: string[] = [];
  const seenIds = new Set<string>();
  for (const payload of searchPayloads) {
    for (const item of payload?.search || []) {
      const id = String(item?.id || "").trim();
      if (!/^Q\d+$/i.test(id) || seenIds.has(id)) continue;
      seenIds.add(id);
      qids.push(id);
      if (qids.length >= 10) break;
    }
    if (qids.length >= 10) break;
  }

  if (qids.length === 0) return null;

  const getParams = new URLSearchParams({
    action: "wbgetentities",
    ids: qids.join("|"),
    props: "labels|aliases|descriptions",
    languages: "en|ja|zh|zh-hans|zh-hant|zh-cn|zh-tw|zh-hk",
    format: "json",
  });
  const entitiesPayload = await fetchJsonSafe<{ entities?: Record<string, any> }>(
    `https://www.wikidata.org/w/api.php?${getParams.toString()}`
  );
  const entities = entitiesPayload?.entities;
  if (!entities || typeof entities !== "object") return null;

  const pickLabelAndAliases = (
    ent: any,
    langs: string[]
  ): { officialName: string | null; aliases: string[] } => {
    let officialName: string | null = null;
    const aliasList: string[] = [];
    for (const code of langs) {
      const lbl = ent?.labels?.[code]?.value;
      if (!officialName && typeof lbl === "string" && lbl.trim()) {
        officialName = lbl.trim();
      } else if (typeof lbl === "string" && lbl.trim()) {
        aliasList.push(lbl.trim());
      }
      const als = ent?.aliases?.[code];
      if (Array.isArray(als)) {
        for (const a of als) {
          if (typeof a?.value === "string" && a.value.trim()) {
            aliasList.push(a.value.trim());
          }
        }
      }
    }
    const dedupedAliases = sanitizeStringArray(aliasList, 4).filter(
      (a) => !officialName || a.toLowerCase() !== officialName.toLowerCase()
    );
    return { officialName, aliases: dedupedAliases };
  };

  const hasFranchiseHypothesis = hypotheses.some((h) => h.franchiseTokens.length > 0);
  let bestEntity: any = null;
  let bestScore = 0;

  for (const qid of qids) {
    const ent = entities[qid];
    if (!ent || ent.missing) continue;

    const enPick = pickLabelAndAliases(ent, ["en"]);
    const jaPick = pickLabelAndAliases(ent, ["ja"]);
    const allLabels = [
      enPick.officialName,
      ...enPick.aliases,
      jaPick.officialName,
      ...jaPick.aliases,
      ent?.labels?.["zh-hans"]?.value,
      ent?.labels?.["zh-hant"]?.value,
      ent?.labels?.zh?.value,
    ].filter(Boolean) as string[];

    const descText = [
      ent?.descriptions?.en?.value,
      ent?.descriptions?.ja?.value,
      ent?.descriptions?.zh?.value,
      ent?.descriptions?.["zh-hans"]?.value,
      ent?.descriptions?.["zh-hant"]?.value,
    ]
      .filter(Boolean)
      .join(" ");

    const combinedContext = `${allLabels.join(" ")} ${descText}`.toLowerCase();
    const isCharDesc =
      /(character|protagonist|antagonist|heroine|vtuber|virtual youtuber|playable|登場人物|登場キャラクター|角色)/i.test(
        descText
      );
    const isMediaDesc =
      /(anime|manga|light novel|video game|novel series|role-playing game|franchise|media franchise|漫画|アニメ|ゲーム|ライトノベル|作品|系列)/i.test(
        descText
      );
    const isDisambig =
      /(wikimedia disambiguation|wikipedia disambiguation|given name|family name|letter of the|constellation|star in|individual in the community)/i.test(
        descText
      );
    if (isDisambig && !isCharDesc && !isMediaDesc) continue;
    // If query was disambiguated via AniList (extraSearchTerm), never attach an unrelated non-ACG Wikidata entity
    if (extraSearchTerm && !isCharDesc && !isMediaDesc) continue;

    for (const hyp of hypotheses) {
      if (hasFranchiseHypothesis && hyp.franchiseTokens.length === 0 && !isCharDesc && !isMediaDesc) {
        continue;
      }

      let labelScore = 0;
      for (const lbl of allLabels) {
        if (lbl.toLowerCase() === hyp.charQuery.toLowerCase()) {
          labelScore = Math.max(labelScore, 100);
        } else {
          labelScore = Math.max(labelScore, tokenOverlapScore(hyp.charTokens, lbl) * 80);
        }
      }
      if (
        extraSearchTerm &&
        jaPick.officialName === extraSearchTerm &&
        (!hasFranchiseHypothesis || hyp.franchiseTokens.length > 0)
      ) {
        labelScore = Math.max(labelScore, 95);
      }
      if (labelScore < 45) continue;

      let contextScore = 0;
      if (hyp.franchiseTokens.length > 0) {
        const ctxOv = tokenOverlapScore(hyp.franchiseTokens, combinedContext);
        contextScore = ctxOv >= 0.45 ? ctxOv * 110 : -75;
      } else {
        contextScore = isCharDesc ? 35 : isMediaDesc ? 25 : 0;
      }

      const typeBonus = isCharDesc ? 30 : isMediaDesc ? 15 : 0;
      const total = labelScore + contextScore + typeBonus;

      if (total > bestScore) {
        bestScore = total;
        bestEntity = { ent, qid, isCharDesc, isMediaDesc };
      }
    }

    // Also allow matching the entire raw query directly against labels
    const fullTokens = tokenizeForMatch(rawQuery);
    for (const lbl of allLabels) {
      if (lbl.toLowerCase() === rawQuery.toLowerCase()) {
        const bonus = isCharDesc ? 35 : isMediaDesc ? 25 : 10;
        const total = 115 + bonus;
        if (total > bestScore) {
          bestScore = total;
          bestEntity = { ent, qid, isCharDesc, isMediaDesc };
        }
      } else if (fullTokens.length >= 2) {
        const ov = tokenOverlapScore(fullTokens, lbl);
        if (ov >= 0.85) {
          const total = ov * 105 + (isCharDesc ? 25 : isMediaDesc ? 20 : 0);
          if (total > bestScore) {
            bestScore = total;
            bestEntity = { ent, qid, isCharDesc, isMediaDesc };
          }
        }
      }
    }
  }

  if (!bestEntity || bestScore < 85) return null;

  const ent = bestEntity.ent;
  return {
    qid: bestEntity.qid,
    url: `https://www.wikidata.org/wiki/${bestEntity.qid}`,
    isCharacter: Boolean(bestEntity.isCharDesc),
    isFranchise: Boolean(bestEntity.isMediaDesc),
    en: pickLabelAndAliases(ent, ["en"]),
    ja: pickLabelAndAliases(ent, ["ja"]),
    zh_hans: pickLabelAndAliases(ent, ["zh-hans", "zh-cn"]),
    zh_hant: pickLabelAndAliases(ent, ["zh-hant", "zh-tw", "zh-hk"]),
    zh_generic: pickLabelAndAliases(ent, ["zh"]),
    franchiseHints: extractFranchiseFromWikidataDesc(ent),
  };
}

interface BangumiMatchResult {
  characterNameJa: string | null;
  characterNameZhHans: string | null;
  characterAliasesEn: string[];
  characterAliasesJa: string[];
  characterAliasesZhHans: string[];
  franchiseJa: string | null;
  franchiseZhHans: string | null;
  sourceUrl: string | null;
}

function extractBangumiInfoboxStrings(infobox: any): {
  zhHansName: string | null;
  aliasesZh: string[];
  aliasesEn: string[];
  aliasesJa: string[];
} {
  let zhHansName: string | null = null;
  const aliasesZh: string[] = [];
  const aliasesEn: string[] = [];
  const aliasesJa: string[] = [];

  if (!Array.isArray(infobox)) {
    return { zhHansName, aliasesZh, aliasesEn, aliasesJa };
  }

  for (const item of infobox) {
    if (!item || typeof item !== "object") continue;
    const key = String(item.key || "").trim();
    const val = item.value;

    if (key === "简体中文名" && typeof val === "string" && val.trim()) {
      zhHansName = val.trim();
      continue;
    }

    if (key === "别名" || key === "纯假名") {
      const entries = Array.isArray(val)
        ? val
        : typeof val === "string"
          ? [{ k: key, v: val }]
          : [];
      for (const entry of entries) {
        const subKey =
          typeof entry === "object" && entry ? String(entry.k || "").trim() : "";
        const subVal =
          typeof entry === "object" && entry
            ? String(entry.v || "").trim()
            : String(entry || "").trim();
        if (!subVal) continue;
        if (/英文|English|罗马|Romaji/i.test(subKey) || /^[A-Za-z0-9\s.'-]+$/.test(subVal)) {
          if (!/日文/.test(subKey)) aliasesEn.push(subVal);
        } else if (/日文|仮名|假名/.test(subKey) || /[\u3040-\u30FF]/.test(subVal)) {
          if (key === "别名" && /[\u3040-\u30FF]/.test(subVal)) {
            aliasesJa.push(subVal);
          }
        } else if (/[\u4E00-\u9FFF]/.test(subVal)) {
          aliasesZh.push(subVal);
        }
      }
    }
  }

  return { zhHansName, aliasesZh, aliasesEn, aliasesJa };
}

async function queryBangumiPublic(options: {
  charEnTerms: string[];
  charJaName: string | null;
  franchiseKeywords: string[];
  franchiseNativeName: string | null;
}): Promise<BangumiMatchResult | null> {
  const subjectSearchTerm =
    options.franchiseNativeName || options.franchiseKeywords[0] || "";

  let matchedSubject: { id: number; name: string; name_cn: string } | null = null;

  if (subjectSearchTerm) {
    const subjResp = await fetchJsonSafe<{ data?: any[] }>(
      "https://api.bgm.tv/v0/search/subjects",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          keyword: subjectSearchTerm,
          filter: { type: [2, 4, 1] },
          limit: 6,
        }),
      }
    );

    const subjList = Array.isArray(subjResp?.data) ? subjResp.data : [];
    const franchiseTokens = tokenizeForMatch(options.franchiseKeywords.join(" "));
    let bestSubjScore = 0;

    for (const s of subjList) {
      if (!s || typeof s.id !== "number") continue;
      const sName = String(s.name || "").trim();
      const sCn = String(s.name_cn || "").trim();
      let score = 0;
      if (options.franchiseNativeName && sName) {
        if (sName === options.franchiseNativeName) score += 120;
        else if (
          sName.includes(options.franchiseNativeName) ||
          options.franchiseNativeName.includes(sName)
        ) {
          score += 90;
        }
      }
      if (franchiseTokens.length > 0) {
        score += tokenOverlapScore(franchiseTokens, `${sName} ${sCn}`) * 80;
      }
      if (sCn) score += 10;
      if (score > bestSubjScore) {
        bestSubjScore = score;
        matchedSubject = { id: s.id, name: sName, name_cn: sCn };
      }
    }

    if (bestSubjScore < 45) {
      matchedSubject = null;
    }
  }

  // Path A: Find character within matched Bangumi subject
  if (matchedSubject) {
    const subjChars = await fetchJsonSafe<any[]>(
      `https://api.bgm.tv/v0/subjects/${matchedSubject.id}/characters`
    );
    if (Array.isArray(subjChars) && subjChars.length > 0) {
      let bestCharId: number | null = null;
      let bestCharName = "";
      let bestMatchScore = 0;
      const charEnLower = options.charEnTerms.map((t) => t.toLowerCase());

      for (const sc of subjChars) {
        if (!sc || typeof sc.id !== "number") continue;
        const cName = String(sc.name || "").trim();
        let score = 0;
        if (options.charJaName && cName === options.charJaName) {
          score = 120;
        } else if (
          options.charJaName &&
          (cName.includes(options.charJaName) || options.charJaName.includes(cName))
        ) {
          score = 90;
        } else if (charEnLower.some((t) => cName.toLowerCase() === t)) {
          score = 100;
        } else {
          for (const t of options.charEnTerms) {
            const toks = tokenizeForMatch(t);
            const ov = tokenOverlapScore(toks, cName);
            score = Math.max(score, ov * 75);
          }
        }
        if (score > bestMatchScore) {
          bestMatchScore = score;
          bestCharId = sc.id;
          bestCharName = cName;
        }
      }

      if (bestCharId && bestMatchScore >= 70) {
        const detail = await fetchJsonSafe<any>(
          `https://api.bgm.tv/v0/characters/${bestCharId}`
        );
        const extracted = extractBangumiInfoboxStrings(detail?.infobox);
        const jaName =
          typeof detail?.name === "string" && detail.name.trim()
            ? detail.name.trim()
            : bestCharName || null;

        return {
          characterNameJa: jaName && /[\u3040-\u30FF\u4E00-\u9FFF]/.test(jaName) ? jaName : options.charJaName,
          characterNameZhHans: extracted.zhHansName,
          characterAliasesEn: sanitizeStringArray(extracted.aliasesEn, 4),
          characterAliasesJa: sanitizeStringArray(extracted.aliasesJa, 4),
          characterAliasesZhHans: sanitizeStringArray(extracted.aliasesZh, 4),
          franchiseJa: matchedSubject.name || null,
          franchiseZhHans: matchedSubject.name_cn || null,
          sourceUrl: `https://bgm.tv/character/${bestCharId}`,
        };
      }
    }
  }

  // Path B: Direct character search on Bangumi using verified JP name or query
  const directCharQuery = options.charJaName || options.charEnTerms[0] || "";
  if (directCharQuery) {
    const charResp = await fetchJsonSafe<{ data?: any[] }>(
      "https://api.bgm.tv/v0/search/characters",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ keyword: directCharQuery, limit: 6 }),
      }
    );
    const candidates = Array.isArray(charResp?.data) ? charResp.data : [];
    for (const cand of candidates.slice(0, 4)) {
      if (!cand || typeof cand.id !== "number") continue;
      const candName = String(cand.name || "").trim();
      const nameMatches =
        (options.charJaName && candName === options.charJaName) ||
        options.charEnTerms.some((t) => candName.toLowerCase() === t.toLowerCase());
      if (!nameMatches) continue;

      const extracted = extractBangumiInfoboxStrings(cand.infobox);
      let subjNameJa = matchedSubject?.name || null;
      let subjNameCn = matchedSubject?.name_cn || null;

      if (!subjNameCn) {
        const charSubjects = await fetchJsonSafe<any[]>(
          `https://api.bgm.tv/v0/characters/${cand.id}/subjects`
        );
        if (Array.isArray(charSubjects) && charSubjects.length > 0) {
          const franTokens = tokenizeForMatch(options.franchiseKeywords.join(" "));
          let pickedSubj = charSubjects[0];
          if (franTokens.length > 0 || options.franchiseNativeName) {
            let bestOverlap = 0;
            let matchedAny = false;
            for (const s of charSubjects) {
              const sText = `${s?.name || ""} ${s?.name_cn || ""}`;
              const exactNative =
                options.franchiseNativeName &&
                (s?.name === options.franchiseNativeName ||
                  String(s?.name || "").includes(options.franchiseNativeName));
              const ov = exactNative
                ? 1
                : tokenOverlapScore(franTokens, sText);
              if (ov > bestOverlap) {
                bestOverlap = ov;
                pickedSubj = s;
                matchedAny = ov >= 0.5;
              }
            }
            if ((franTokens.length > 0 || options.franchiseNativeName) && !matchedAny) {
              continue;
            }
          }
          subjNameJa = pickedSubj?.name?.trim() || subjNameJa;
          subjNameCn = pickedSubj?.name_cn?.trim() || subjNameCn;
        }
      }

      return {
        characterNameJa:
          /[\u3040-\u30FF\u4E00-\u9FFF]/.test(candName) ? candName : options.charJaName,
        characterNameZhHans: extracted.zhHansName,
        characterAliasesEn: sanitizeStringArray(extracted.aliasesEn, 4),
        characterAliasesJa: sanitizeStringArray(extracted.aliasesJa, 4),
        characterAliasesZhHans: sanitizeStringArray(extracted.aliasesZh, 4),
        franchiseJa: subjNameJa,
        franchiseZhHans: subjNameCn,
        sourceUrl: `https://bgm.tv/character/${cand.id}`,
      };
    }
  }

  if (matchedSubject) {
    return {
      characterNameJa: null,
      characterNameZhHans: null,
      characterAliasesEn: [],
      characterAliasesJa: [],
      characterAliasesZhHans: [],
      franchiseJa: matchedSubject.name || null,
      franchiseZhHans: matchedSubject.name_cn || null,
      sourceUrl: `https://bgm.tv/subject/${matchedSubject.id}`,
    };
  }

  return null;
}

async function convertChineseTextsViaZhConvert(
  texts: string[],
  target: "Traditional" | "Simplified"
): Promise<string[] | null> {
  const nonEmpty = texts.filter((t) => Boolean(t && t.trim()));
  if (nonEmpty.length === 0) return null;

  const marker = "\n@@SPLIT_ITEM@@\n";
  const payloadText = texts.map((t) => t || "").join(marker);
  const converter = target === "Traditional" ? "Taiwan" : "China";

  const tryConvert = async (convName: string): Promise<string[] | null> => {
    const resp = await fetchJsonSafe<{ code?: number; data?: { text?: string } }>(
      "https://api.zhconvert.org/convert",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          text: payloadText,
          converter: convName,
        }),
      },
      7000
    );
    const outText = resp?.data?.text;
    if (resp?.code !== 0 || typeof outText !== "string") return null;
    const parts = outText.split(/\n@@SPLIT_ITEM@@\n/);
    if (parts.length !== texts.length) return null;
    return parts.map((p) => p.trim());
  };

  return (await tryConvert(converter)) || (await tryConvert(target));
}

async function researchWithPublicDatabases(
  query: string
): Promise<{ record: CharacterResearchRecord | null; networkWarning: string | null }> {
  const { trimmed, hypotheses, charSearchTerms, franchiseSearchTerms } =
    buildQueryHypotheses(query);

  // Step 1: Query AniList & Wikidata concurrently
  const [anilistRes, wikidataRes0] = await Promise.all([
    queryAniListPublic(charSearchTerms, franchiseSearchTerms, trimmed, hypotheses),
    queryWikidataPublic(charSearchTerms, hypotheses, trimmed),
  ]);

  let wikidataRes = wikidataRes0;
  const alChar = anilistRes.character;
  const alFran = alChar?.matchedFranchise || anilistRes.franchiseOnly;

  // If Wikidata didn't match English/query alone, try searching Wikidata with AniList's verified Japanese name
  if (!wikidataRes && alChar?.nativeName) {
    wikidataRes = await queryWikidataPublic(
      [alChar.nativeName],
      hypotheses,
      trimmed,
      alChar.nativeName
    );
  } else if (!wikidataRes && !alChar && alFran?.native) {
    wikidataRes = await queryWikidataPublic(
      [alFran.native],
      hypotheses,
      trimmed,
      alFran.native
    );
  }

  // Step 2: Query Bangumi for authentic Simplified Chinese character/franchise names
  const charJaHint = alChar?.nativeName || wikidataRes?.ja.officialName || null;
  const franchiseNativeHint =
    (alChar
      ? alChar.matchedFranchise?.native
      : alFran?.native || wikidataRes?.franchiseHints.ja || (wikidataRes?.isFranchise ? wikidataRes.ja.officialName : null)) ||
    null;

  const charEnHints = sanitizeStringArray(
    [
      ...(alChar?.fullName ? [alChar.fullName] : []),
      ...(wikidataRes?.en.officialName ? [wikidataRes.en.officialName] : []),
      ...charSearchTerms,
    ],
    4
  );

  // Only pass real franchise keywords to Bangumi (never pollute subject search with character names!)
  const franchiseKeywords = alChar
    ? sanitizeStringArray(
        [
          ...(alChar.matchedFranchise?.english ? [alChar.matchedFranchise.english] : []),
          ...(alChar.matchedFranchise?.romaji ? [alChar.matchedFranchise.romaji] : []),
        ],
        3
      )
    : alFran
      ? sanitizeStringArray(
          [
            ...(alFran.english ? [alFran.english] : []),
            ...(alFran.romaji ? [alFran.romaji] : []),
          ],
          3
        )
      : wikidataRes?.franchiseHints.en
        ? [wikidataRes.franchiseHints.en]
        : [];

  const bangumiRes =
    alChar || alFran || wikidataRes
      ? await queryBangumiPublic({
          charEnTerms: charEnHints,
          charJaName: charJaHint,
          franchiseKeywords,
          franchiseNativeName: franchiseNativeHint,
        })
      : null;

  // Nothing recognized as a specific anime/game character or franchise in any public DB
  if (!alChar && !alFran && !wikidataRes && !bangumiRes) {
    return { record: null, networkWarning: null };
  }

  const isFranchiseOnly =
    !alChar &&
    (!wikidataRes || !wikidataRes.isCharacter) &&
    Boolean(alFran || wikidataRes?.isFranchise || bangumiRes?.franchiseJa);

  const enName =
    (isFranchiseOnly
      ? alFran?.english || alFran?.romaji || wikidataRes?.en.officialName
      : alChar?.fullName || wikidataRes?.en.officialName) || null;
  const enFranchise =
    (alChar
      ? alChar.matchedFranchise?.english || alChar.matchedFranchise?.romaji
      : isFranchiseOnly
        ? alFran?.english || alFran?.romaji || wikidataRes?.en.officialName
        : wikidataRes?.franchiseHints.en) || null;
  const enAliases = sanitizeStringArray(
    [
      ...(isFranchiseOnly ? alFran?.synonyms || [] : alChar?.alternatives || []),
      ...(wikidataRes?.en.aliases || []),
      ...(bangumiRes?.characterAliasesEn || []),
    ].filter((a) => !/[\u3040-\u30FF\u4E00-\u9FFF]/.test(a)),
    4
  ).filter((a) => !enName || a.toLowerCase() !== enName.toLowerCase());

  const jaName =
    (isFranchiseOnly
      ? alFran?.native || bangumiRes?.franchiseJa || wikidataRes?.ja.officialName
      : alChar?.nativeName || bangumiRes?.characterNameJa || wikidataRes?.ja.officialName) || null;
  const jaFranchise =
    (alChar
      ? alChar.matchedFranchise?.native || bangumiRes?.franchiseJa
      : isFranchiseOnly
        ? bangumiRes?.franchiseJa || alFran?.native || wikidataRes?.ja.officialName
        : wikidataRes?.franchiseHints.ja || bangumiRes?.franchiseJa) || null;
  const jaAliases = sanitizeStringArray(
    [
      ...(wikidataRes?.ja.aliases || []),
      ...(bangumiRes?.characterAliasesJa || []),
      ...(alChar?.alternatives || []).filter((a) => /[\u3040-\u30FF]/.test(a)),
    ],
    4
  ).filter((a) => !jaName || a !== jaName);

  // Prefer explicit Simplified Chinese sources: Bangumi (简体中文名) or Wikidata zh-hans/zh-cn
  let zhHansName =
    (isFranchiseOnly
      ? bangumiRes?.franchiseZhHans || wikidataRes?.zh_hans.officialName
      : bangumiRes?.characterNameZhHans || wikidataRes?.zh_hans.officialName) || null;
  let zhHansFranchise =
    (alChar
      ? bangumiRes?.franchiseZhHans
      : isFranchiseOnly
        ? bangumiRes?.franchiseZhHans || wikidataRes?.zh_hans.officialName
        : wikidataRes?.franchiseHints.zh_hans || bangumiRes?.franchiseZhHans) || null;
  let zhHansAliases = sanitizeStringArray(
    [
      ...(bangumiRes?.characterAliasesZhHans || []),
      ...(wikidataRes?.zh_hans.aliases || []),
    ],
    4
  );

  let zhHantName = wikidataRes?.zh_hant.officialName || null;
  let zhHantFranchise: string | null = wikidataRes?.franchiseHints.zh_hant || null;
  let zhHantAliases = sanitizeStringArray(wikidataRes?.zh_hant.aliases || [], 4);

  // Step 3: Fill missing Traditional/Simplified Chinese variant via ACG-aware converter (zhconvert)
  const genericZhName = wikidataRes?.zh_generic.officialName || null;
  const genericZhAliases = wikidataRes?.zh_generic.aliases || [];

  if (zhHansName && !zhHantName) {
    const toConvert = [zhHansName, zhHansFranchise || "", ...zhHansAliases.slice(0, 2)];
    const converted = await convertChineseTextsViaZhConvert(toConvert, "Traditional");
    if (converted && converted[0]) {
      zhHantName = converted[0];
      if (!zhHantFranchise && converted[1]) zhHantFranchise = converted[1];
      if (zhHantAliases.length === 0) {
        zhHantAliases = sanitizeStringArray(converted.slice(2), 3);
      }
    }
  } else if (!zhHansName && (zhHantName || genericZhName)) {
    const srcName = zhHantName || genericZhName!;
    const srcAliases = zhHantAliases.length > 0 ? zhHantAliases : genericZhAliases;
    const toConvert = [srcName, zhHantFranchise || "", ...srcAliases.slice(0, 2)];
    const converted = await convertChineseTextsViaZhConvert(toConvert, "Simplified");
    if (converted && converted[0]) {
      zhHansName = converted[0];
      if (!zhHansFranchise && converted[1]) zhHansFranchise = converted[1];
      if (zhHansAliases.length === 0) {
        zhHansAliases = sanitizeStringArray(converted.slice(2), 3);
      }
    }
    if (!zhHantName && genericZhName) {
      const tradConv = await convertChineseTextsViaZhConvert([genericZhName], "Traditional");
      if (tradConv && tradConv[0]) zhHantName = tradConv[0];
    }
  } else if (zhHansFranchise && !zhHantFranchise) {
    const converted = await convertChineseTextsViaZhConvert([zhHansFranchise], "Traditional");
    if (converted && converted[0]) {
      zhHantFranchise = converted[0];
    }
  } else if (zhHantFranchise && !zhHansFranchise) {
    const converted = await convertChineseTextsViaZhConvert([zhHantFranchise], "Simplified");
    if (converted && converted[0]) {
      zhHansFranchise = converted[0];
    }
  }

  zhHansAliases = zhHansAliases.filter((a) => !zhHansName || a !== zhHansName);
  zhHantAliases = zhHantAliases.filter((a) => !zhHantName || a !== zhHantName);

  const sources: ResearchSourceRef[] = [];
  if (alChar?.siteUrl) {
    sources.push({ title: "AniList Character", url: alChar.siteUrl });
  } else if (alFran?.siteUrl) {
    sources.push({ title: "AniList Media", url: alFran.siteUrl });
  }
  if (bangumiRes?.sourceUrl) {
    sources.push({ title: "Bangumi", url: bangumiRes.sourceUrl });
  }
  if (wikidataRes?.url) {
    sources.push({ title: `Wikidata (${wikidataRes.qid})`, url: wikidataRes.url });
  }

  const hasAnyVerified = Boolean(enName || jaName || zhHansName || zhHantName);
  if (!hasAnyVerified) {
    return { record: null, networkWarning: null };
  }

  const record = buildResearchRecord(
    trimmed,
    {
      isEntityQuery: true,
      characterName: isFranchiseOnly ? null : enName || jaName,
      franchiseName: enFranchise || jaFranchise,
      entityType: isFranchiseOnly ? "franchise" : "character",
      confidence: sources.length >= 2 || Boolean(jaName && zhHansName) ? "high" : "medium",
      languages: {
        en: {
          officialName: enName,
          aliases: enAliases,
          franchiseName: enFranchise,
          verified: Boolean(enName),
          confidence: enName ? "high" : "unverified",
        },
        ja: {
          officialName: jaName,
          aliases: jaAliases,
          franchiseName: jaFranchise,
          verified: Boolean(jaName),
          confidence: jaName ? "high" : "unverified",
        },
        zh_hans: {
          officialName: zhHansName,
          aliases: zhHansAliases,
          franchiseName: zhHansFranchise,
          verified: Boolean(zhHansName),
          confidence: zhHansName ? "high" : "unverified",
        },
        zh_hant: {
          officialName: zhHantName,
          aliases: zhHantAliases,
          franchiseName: zhHantFranchise,
          verified: Boolean(zhHantName),
          confidence: zhHantName ? (wikidataRes?.zh_hant.officialName ? "high" : "medium") : "unverified",
        },
      },
    },
    sources,
    "public_db"
  );

  return { record, networkWarning: null };
}

const RESEARCH_SYSTEM_INSTRUCTION = `You are an expert anime, manga, game, and VTuber character localization researcher assisting an AI model (LoRA) catalog search engine.
Given a user search query, identify the intended character, franchise/series, style, or concept and find their authentic official and community names in:
- en: English
- ja: Japanese
- zh_hans: Simplified Chinese (简体中文)
- zh_hant: Traditional Chinese (繁體中文)

STRICT AUTHENTICITY RULES:
1. Prioritize official franchise sources, official JP/CN character databases (Pixiv Encyclopedia, Bangumi, Moegirlpedia 萌娘百科, Wikipedia JA/ZH/EN, MyAnimeList, AniList, HoYoWiki), and established native Civitai/Danbooru community tags.
2. NEVER invent native names and NEVER perform literal word-for-word machine translation of English words.
3. Treat Simplified Chinese (zh_hans) and Traditional Chinese (zh_hant) separately using the actual characters/terminology established in each community (e.g. 简体 vs 繁體 localization differences).
4. If a character+franchise combination in the query is mismatched, nonexistent, or cannot be confidently verified in a given language, set "verified": false and "confidence": "unverified" for that uncertain language or character instead of guessing.
5. Keep aliases concise and high-signal for LoRA search (official full name, common short character name, established native tag/romanization; maximum 4 aliases per language).
6. Output ONLY a single valid JSON object matching the requested structure.`;

const RESEARCH_PROMPT_TEMPLATE = (query: string) => `Research this search query for Civitai LoRA discovery: "${query}"

Return ONLY a JSON object with this exact shape:
{
  "isEntityQuery": true,
  "characterName": "Identified main character or entity name in English if applicable, else null",
  "franchiseName": "Official English franchise/anime/game name if applicable, else null",
  "entityType": "character | franchise | style | concept | unknown",
  "confidence": "high | medium | low | unverified",
  "languages": {
    "en": {
      "officialName": "Official English character/entity name or null",
      "aliases": ["Common English aliases or alternate spellings"],
      "franchiseName": "Official English franchise name or null",
      "verified": true,
      "confidence": "high | medium | low | unverified",
      "notes": "Optional brief note if ambiguous or unverified"
    },
    "ja": {
      "officialName": "Official Japanese name (e.g. アルファ or 雷電将軍) or null",
      "aliases": ["Verified Japanese aliases/tags"],
      "franchiseName": "Official Japanese franchise name or null",
      "verified": true,
      "confidence": "high | medium | low | unverified",
      "notes": "Optional note"
    },
    "zh_hans": {
      "officialName": "Official Simplified Chinese name or null",
      "aliases": ["Verified Simplified Chinese aliases/tags"],
      "franchiseName": "Official Simplified Chinese franchise name or null",
      "verified": true,
      "confidence": "high | medium | low | unverified",
      "notes": "Optional note"
    },
    "zh_hant": {
      "officialName": "Official Traditional Chinese name or null",
      "aliases": ["Verified Traditional Chinese aliases/tags"],
      "franchiseName": "Official Traditional Chinese franchise name or null",
      "verified": true,
      "confidence": "high | medium | low | unverified",
      "notes": "Optional note"
    }
  },
  "sources": [
    { "title": "Source name", "url": "https://..." }
  ]
}`;

const LANGUAGE_VARIANT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    officialName: { type: Type.STRING, nullable: true },
    aliases: { type: Type.ARRAY, items: { type: Type.STRING } },
    franchiseName: { type: Type.STRING, nullable: true },
    verified: { type: Type.BOOLEAN },
    confidence: { type: Type.STRING },
    notes: { type: Type.STRING, nullable: true },
  },
  required: ["aliases", "verified", "confidence"],
};

const RESEARCH_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isEntityQuery: { type: Type.BOOLEAN },
    characterName: { type: Type.STRING, nullable: true },
    franchiseName: { type: Type.STRING, nullable: true },
    entityType: { type: Type.STRING },
    confidence: { type: Type.STRING },
    languages: {
      type: Type.OBJECT,
      properties: {
        en: LANGUAGE_VARIANT_SCHEMA,
        ja: LANGUAGE_VARIANT_SCHEMA,
        zh_hans: LANGUAGE_VARIANT_SCHEMA,
        zh_hant: LANGUAGE_VARIANT_SCHEMA,
      },
      required: ["en", "ja", "zh_hans", "zh_hant"],
    },
    sources: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          url: { type: Type.STRING },
        },
        required: ["title", "url"],
      },
    },
  },
  required: ["isEntityQuery", "entityType", "confidence", "languages"],
};

function isNonRetryableGeminiError(err: any): boolean {
  const status = Number(err?.status ?? err?.code ?? 0);
  const msg = String(err?.message || "");
  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 429) {
    return true;
  }
  return /API_KEY_INVALID|PERMISSION_DENIED|RESOURCE_EXHAUSTED|NOT_FOUND/i.test(msg);
}

function formatGeminiErrorMessage(err: any): string {
  const msg = String(err?.message || err || "Unknown AI error");
  if (/API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(msg)) {
    return "Optional Gemini AI key was rejected; using free public character databases.";
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return "Optional Gemini AI rate limit reached; using free public character databases.";
  }
  return `Optional Gemini AI unavailable (${msg.slice(0, 90)}); using free public character databases.`;
}

export interface ResearchQueryResult {
  record: CharacterResearchRecord | null;
  fromCache: boolean;
  warning: string | null;
}

export async function researchCharacterMultilingual(
  query: string,
  cachePath: string,
  bypassCache = false
): Promise<ResearchQueryResult> {
  const trimmed = String(query || "").trim();
  if (!trimmed) {
    return { record: null, fromCache: false, warning: null };
  }

  const cache = readCacheFile(cachePath);
  const cached = lookupCachedRecord(cache, trimmed);
  if (!bypassCache && cached && isRecordFresh(cached)) {
    return { record: cached, fromCache: true, warning: null };
  }

  // 1. Optional Gemini AI enhancement when GEMINI_API_KEY is configured
  const ai = createGeminiClient();
  let lastGeminiError: any = null;

  if (ai) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: GEMINI_RESEARCH_MODEL,
          contents: RESEARCH_PROMPT_TEMPLATE(trimmed),
          config: {
            systemInstruction: RESEARCH_SYSTEM_INSTRUCTION,
            tools: [{ googleSearch: {} }],
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });

        const chunks =
          response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        const groundingSources: ResearchSourceRef[] = [];
        for (const chunk of chunks) {
          const uri = chunk?.web?.uri;
          const title = chunk?.web?.title;
          if (uri) {
            groundingSources.push({
              title: String(title || uri).trim().slice(0, 140),
              url: String(uri).trim().slice(0, 300),
            });
          }
        }

        const parsed = extractJsonObject(response.text ?? "");
        if (parsed) {
          const record = buildResearchRecord(trimmed, parsed, groundingSources, "gemini_ai");
          saveRecordToCache(cachePath, cache, record);
          return { record, fromCache: false, warning: null };
        }

        break;
      } catch (err: any) {
        lastGeminiError = err;
        if (isNonRetryableGeminiError(err)) {
          break;
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }
    }

    if (!lastGeminiError || !isNonRetryableGeminiError(lastGeminiError)) {
      try {
        const response = await ai.models.generateContent({
          model: GEMINI_RESEARCH_MODEL,
          contents: RESEARCH_PROMPT_TEMPLATE(trimmed),
          config: {
            systemInstruction: RESEARCH_SYSTEM_INSTRUCTION,
            responseMimeType: "application/json",
            responseSchema: RESEARCH_RESPONSE_SCHEMA,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        const parsed = extractJsonObject(response.text ?? "");
        if (parsed) {
          const record = buildResearchRecord(trimmed, parsed, [], "gemini_ai");
          saveRecordToCache(cachePath, cache, record);
          return { record, fromCache: false, warning: null };
        }
      } catch (err: any) {
        lastGeminiError = err;
      }
    }
  }

  // 2. Default Free Multi-Database Lookup (AniList + Bangumi + Wikidata + zhconvert) — requires ZERO API key
  const publicRes = await researchWithPublicDatabases(trimmed);
  if (publicRes.record) {
    saveRecordToCache(cachePath, cache, publicRes.record);
    return {
      record: publicRes.record,
      fromCache: false,
      warning: lastGeminiError ? formatGeminiErrorMessage(lastGeminiError) : null,
    };
  }

  if (cached) {
    return {
      record: cached,
      fromCache: true,
      warning: lastGeminiError ? formatGeminiErrorMessage(lastGeminiError) : null,
    };
  }

  return {
    record: null,
    fromCache: false,
    warning: lastGeminiError
      ? formatGeminiErrorMessage(lastGeminiError)
      : publicRes.networkWarning,
  };
}

export interface PlannedLanguageQuery {
  query: string;
  languages: SearchLanguageCode[];
  isPrimaryQuery: boolean;
}

export interface MultilingualSearchPlan {
  selectedLanguages: SearchLanguageCode[];
  queries: PlannedLanguageQuery[];
  termsByLanguage: Record<SearchLanguageCode, string[]>;
  franchiseTermsByLanguage: Record<SearchLanguageCode, string[]>;
  warnings: string[];
}

export function detectQueryScript(query: string): {
  hasLatin: boolean;
  hasKana: boolean;
  hasCjk: boolean;
} {
  const s = String(query || "");
  return {
    hasLatin: /[a-z]/i.test(s),
    hasKana: /[\u3040-\u309F\u30A0-\u30FF]/.test(s),
    hasCjk: /[\u4E00-\u9FFF]/.test(s),
  };
}

export function containsCjkText(value: string): boolean {
  return /[\u3040-\u30FF\u4E00-\u9FFF]/.test(String(value || ""));
}

function addPlannedQuery(
  list: PlannedLanguageQuery[],
  byLower: Map<string, PlannedLanguageQuery>,
  rawQuery: string,
  lang: SearchLanguageCode,
  isPrimaryQuery: boolean
): void {
  const cleaned = String(rawQuery || "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!cleaned) return;
  const key = cleaned.toLowerCase();
  const existing = byLower.get(key);
  if (existing) {
    if (!existing.languages.includes(lang)) {
      existing.languages.push(lang);
    }
    if (isPrimaryQuery) {
      existing.isPrimaryQuery = true;
    }
    return;
  }
  const entry: PlannedLanguageQuery = {
    query: cleaned,
    languages: [lang],
    isPrimaryQuery,
  };
  byLower.set(key, entry);
  list.push(entry);
}

export function buildMultilingualSearchPlan(
  originalQuery: string,
  selectedLanguages: SearchLanguageCode[],
  research: CharacterResearchRecord | null
): MultilingualSearchPlan {
  const trimmed = originalQuery.trim();
  const script = detectQueryScript(trimmed);
  const queries: PlannedLanguageQuery[] = [];
  const byLower = new Map<string, PlannedLanguageQuery>();
  const warnings: string[] = [];

  const termsByLanguage: Record<SearchLanguageCode, string[]> = {
    en: [],
    ja: [],
    zh_hans: [],
    zh_hant: [],
  };
  const franchiseTermsByLanguage: Record<SearchLanguageCode, string[]> = {
    en: [],
    ja: [],
    zh_hans: [],
    zh_hant: [],
  };

  const addTerm = (lang: SearchLanguageCode, term: string | null | undefined, isFranchise = false) => {
    const clean = String(term || "").trim();
    if (!clean) return;
    const bucket = isFranchise ? franchiseTermsByLanguage[lang] : termsByLanguage[lang];
    if (!bucket.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      bucket.push(clean);
    }
  };

  for (const lang of selectedLanguages) {
    const variant = research?.languages?.[lang];

    if (lang === "en") {
      // Only include user's raw query under English when it's Latin/mixed or EN is queried directly
      if (script.hasLatin || (!script.hasKana && !script.hasCjk)) {
        addPlannedQuery(queries, byLower, trimmed, "en", true);
        addTerm("en", trimmed);
      }
      if (variant && variant.verified) {
        if (variant.officialName) {
          addTerm("en", variant.officialName);
          const enQuery =
            variant.franchiseName &&
            !variant.officialName.toLowerCase().includes(variant.franchiseName.toLowerCase()) &&
            variant.officialName.length <= 14
              ? `${variant.officialName} ${variant.franchiseName}`
              : variant.officialName;
          addPlannedQuery(queries, byLower, enQuery, "en", !script.hasLatin);
        }
        if (variant.franchiseName) {
          addTerm("en", variant.franchiseName, true);
        }
        for (const alias of (variant.aliases || []).slice(0, 2)) {
          addTerm("en", alias);
          if (alias.length >= 3) {
            const aliasQuery =
              variant.franchiseName &&
              alias.length <= 10 &&
              !alias.toLowerCase().includes(variant.franchiseName.toLowerCase())
                ? `${alias} ${variant.franchiseName}`
                : alias;
            addPlannedQuery(queries, byLower, aliasQuery, "en", false);
          }
        }
      } else if (variant && !variant.verified && variant.notes) {
        warnings.push(`English: ${variant.notes}`);
      }
      continue;
    }

    // Native Japanese / Simplified Chinese / Traditional Chinese
    if (lang === "ja" && script.hasKana) {
      addPlannedQuery(queries, byLower, trimmed, "ja", true);
      addTerm("ja", trimmed);
    }
    if ((lang === "zh_hans" || lang === "zh_hant") && script.hasCjk && !script.hasKana) {
      addPlannedQuery(queries, byLower, trimmed, lang, true);
      addTerm(lang, trimmed);
    }

    if (variant && variant.verified) {
      const langQueriesAdded: string[] = [];
      if (variant.officialName) {
        addTerm(lang, variant.officialName);
        addPlannedQuery(queries, byLower, variant.officialName, lang, false);
        langQueriesAdded.push(variant.officialName);

        // If the official native name is short (<= 2 chars), also search with native franchise context
        if (
          variant.franchiseName &&
          variant.officialName.length <= 2 &&
          !variant.officialName.includes(variant.franchiseName)
        ) {
          const disambig = `${variant.officialName} ${variant.franchiseName}`;
          addPlannedQuery(queries, byLower, disambig, lang, false);
          langQueriesAdded.push(disambig);
        }
      }
      if (variant.franchiseName) {
        addTerm(lang, variant.franchiseName, true);
      }

      for (const alias of (variant.aliases || []).slice(0, 2)) {
        addTerm(lang, alias);
        if (langQueriesAdded.length < 3 && alias.length >= 2) {
          addPlannedQuery(queries, byLower, alias, lang, false);
          langQueriesAdded.push(alias);
        }
      }
    } else if (variant && !variant.verified) {
      const label =
        SEARCH_LANGUAGES.find((l) => l.code === lang)?.label || lang;
      warnings.push(
        `${label} name not verified in databases (${variant.notes || "skipped unverified alias queries"}).`
      );
    }
  }

  return {
    selectedLanguages,
    queries,
    termsByLanguage,
    franchiseTermsByLanguage,
    warnings,
  };
}
