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
  groundingSources: ResearchSourceRef[]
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
    return "Gemini API key was rejected or not configured. Check your key in Settings > Secrets; using cached names & standard search.";
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return "Gemini API rate limit reached; using cached names & standard search.";
  }
  return `AI research temporarily unavailable (${msg.slice(0, 120)}); using fallback search.`;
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

  const ai = createGeminiClient();
  if (!ai) {
    if (cached) {
      return {
        record: cached,
        fromCache: true,
        warning:
          "GEMINI_API_KEY is not configured; using previously cached multilingual names.",
      };
    }
    return {
      record: null,
      fromCache: false,
      warning:
        "GEMINI_API_KEY is not configured on the server; multilingual AI name lookup skipped (set GEMINI_API_KEY in Settings > Secrets).",
    };
  }

  // Try grounded Google Search research first (with brief backoff on transient errors),
  // and if the response text isn't valid JSON fall back to schema-constrained JSON output.
  let lastError: any = null;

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
        const record = buildResearchRecord(trimmed, parsed, groundingSources);
        saveRecordToCache(cachePath, cache, record);
        return { record, fromCache: false, warning: null };
      }

      // Grounded output wasn't valid JSON; fall through to schema pass
      break;
    } catch (err: any) {
      lastError = err;
      if (isNonRetryableGeminiError(err)) {
        break;
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 450));
      }
    }
  }

  // Secondary schema-enforced call only if we didn't hit a hard auth/quota failure
  if (!lastError || !isNonRetryableGeminiError(lastError)) {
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
        const record = buildResearchRecord(trimmed, parsed, []);
        saveRecordToCache(cachePath, cache, record);
        return { record, fromCache: false, warning: null };
      }
    } catch (err: any) {
      lastError = err;
    }
  }

  if (cached) {
    return {
      record: cached,
      fromCache: true,
      warning: `${formatGeminiErrorMessage(lastError)} Showing stale cached research.`,
    };
  }

  return {
    record: null,
    fromCache: false,
    warning: formatGeminiErrorMessage(lastError),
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
        `${label} name could not be confidently verified (${variant.notes || "marked unverified, skipped unverified alias queries"}).`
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
