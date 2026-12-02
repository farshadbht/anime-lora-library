import { EMBEDDED_CATALOG_SEED_JSON } from "./embeddedAssets.js";

export interface CharacterNamingContext {
  franchise?: string | null;
  tags?: string[] | null;
  trainedWords?: string[] | null;
  description?: string | null;
  knownFranchises?: Iterable<string> | null;
  fallback?: string;
}

const TECHNICAL_TOKENS = new Set([
  "anima",
  "il",
  "ilxl",
  "illust",
  "illustrious",
  "illustriousxl",
  "illustxl",
  "pdxl",
  "pony",
  "ponyxl",
  "ponyv6",
  "noob",
  "noobai",
  "noobxl",
  "noobaixl",
  "nai",
  "naixl",
  "sd",
  "sd1",
  "sd15",
  "sd1.5",
  "sd2",
  "sd21",
  "sd3",
  "sd35",
  "sd3.5",
  "sdxl",
  "xl",
  "flux",
  "flux1",
  "flux.1",
  "chroma",
  "qwen",
  "wan",
  "hunyuan",
  "auraflow",
  "lumina",
  "kolors",
  "cascade",
  "pixart",
  "lora",
  "lycoris",
  "dora",
  "locon",
  "loha",
  "lokr",
  "ia3",
  "ti",
  "embedding",
  "textual",
  "inversion",
  "checkpoint",
  "ckpt",
  "safetensors",
  "model",
  "vpred",
  "v-pred",
  "eps",
  "epsilon",
  "fp16",
  "bf16",
  "fp8",
  "fp32",
  "pruned",
  "merged",
  "kohya",
  "civitai",
  "hassaku",
  "aam",
  "anything",
  "counterfeit",
  "abyssorange",
  "meina",
  "novelai",
  "wai",
  "anime",
  "manga",
  "game",
  "vn",
  "ln",
  "vtuber",
  "character",
  "characters",
  "char",
  "concept",
  "style",
  "styles",
  "clothing",
  "clothes",
  "outfit",
  "outfits",
  "costume",
  "costumes",
  "multioutfit",
  "multi-outfit",
  "allinone",
  "all-in-one",
  "aio",
  "pose",
  "poses",
  "action",
  "expression",
  "expressions",
  "slider",
  "enhancer",
  "background",
  "scene",
  "comm",
  "commission",
  "commissioned",
  "req",
  "request",
  "requested",
  "update",
  "updated",
  "reupload",
  "fix",
  "fixed",
  "wip",
  "test",
  "beta",
  "alpha",
  "alpha",
  "final",
  "remake",
  "remastered",
  "redo",
  "revamp",
  "rework",
  "overhaul",
  "multiconcept",
  "nsfw",
  "sfw",
  "r18",
  "18+",
  "hd",
  "hq",
  "uhd",
  "4k",
  "8k",
  "oc",
  "ai",
  "2d",
  "3d",
  "2.5d",
  "artstyle",
  "art",
  "official",
  "sketch",
  "lineart",
  "watercolor",
  "monochrome",
  "cel",
  "shaded",
  "detailed",
  "quality",
  "high",
  "best",
  "masterpiece",
  "absurdres",
  "highres",
  "1girl",
  "1boy",
  "solo",
  "portrait",
  "fanart",
  "wildcard",
  "wildcards",
  "trigger",
  "edition",
  "ver",
  "version",
  "epoch",
  "ep",
  "step",
  "steps",
  "ce",
  "se",
  "dx",
  "lite",
  "mini",
  "pro",
]);

const VARIANT_KEEP_TOKENS = new Set([
  "alter",
  "lily",
  "bride",
  "santa",
  "caster",
  "saber",
  "archer",
  "lancer",
  "rider",
  "assassin",
  "berserker",
  "ruler",
  "avenger",
  "moon cancer",
  "mooncancer",
  "foreigner",
  "pretender",
  "shielder",
  "summer",
  "swimsuit",
  "maid",
  "bunny",
  "kimono",
  "yukata",
  "racing",
  "idol",
  "append",
  "zero",
  "x",
  "kid",
  "child",
  "young",
  "adult",
  "older",
  "future",
  "past",
  "dark",
  "shadow",
  "light",
  "angel",
  "devil",
  "demon",
  "knight",
  "queen",
  "princess",
  "king",
  "canon",
  "original",
  "timeskip",
  "post-timeskip",
  "pre-timeskip",
  "02",
  "ii",
  "iii",
  "iv",
  "nt",
  "sp",
  "ssj",
  "ssj2",
  "ssj3",
  "ssb",
  "ui",
  "mui",
  "ego",
  "terror",
]);

const LEADING_QUALITY_TAG_TOKENS = new Set([
  "masterpiece",
  "best quality",
  "high quality",
  "good quality",
  "normal quality",
  "absurdres",
  "highres",
  "extremely detailed",
  "detailed",
  "ultra detailed",
  "1girl",
  "1boy",
  "solo",
  "anime",
  "anime style",
  "anime girl",
  "anime boy",
  "anime character",
  "character",
  "character lora",
  "lora",
  "lycoris",
  "dora",
  "illustrious",
  "illustriousxl",
  "pony",
  "ponyxl",
  "noobai",
  "sdxl",
  "sd1.5",
  "flux",
  "nsfw",
  "sfw",
]);

const BUILTIN_FRANCHISE_ALIASES = [
  "sousou no frieren",
  "frieren beyond journeys end",
  "the king of fighters",
  "king of fighters",
  "kof",
  "ffxiv",
  "final fantasy xiv",
  "final fantasy vii",
  "ffvii",
  "roshidere",
  "alya sometimes hides her feelings in russian",
  "the eminence in shadow",
  "eminence in shadow",
  "kage no jitsuryokusha ni naritakute",
  "re zero",
  "fate stay night",
  "fate grand order",
  "fgo",
  "honkai star rail",
  "hsr",
  "zenless zone zero",
  "zzz",
  "wuthering waves",
  "blue archive",
  "genshin impact",
  "arknights",
  "azur lane",
  "nikke",
  "goddess of victory nikke",
  "uma musume",
  "umamusume",
  "touhou project",
  "vocaloid",
  "project sekai",
  "hololive",
  "nijisanji",
  "kimetsu no yaiba",
  "demon slayer",
  "shingeki no kyojin",
  "attack on titan",
  "boku no hero academia",
  "my hero academia",
  "bocchi the rock",
  "chainsaw man",
  "jujutsu kaisen",
  "spy x family",
  "konosuba",
  "mushoku tensei",
];

const DEFAULT_KNOWN_FRANCHISES = (() => {
  const set = new Set<string>(BUILTIN_FRANCHISE_ALIASES);
  try {
    const parsed = JSON.parse(EMBEDDED_CATALOG_SEED_JSON) as {
      entries?: Array<{ name?: string; aliases?: string[] }>;
    };
    const entries = Array.isArray(parsed?.entries) ? parsed.entries : [];
    for (const item of entries) {
      const n = normalizeLookupKey(item?.name);
      if (n) set.add(n);
      for (const a of item?.aliases || []) {
        const an = normalizeLookupKey(a);
        if (an) set.add(an);
      }
    }
  } catch {
    // Fallback gracefully if embedded seed JSON cannot be parsed
  }
  return set;
})();

function decodeHtmlEntitiesBasic(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ");
}

function normalizeLookupKey(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isVersionLikeToken(token: string): boolean {
  const t = token.toLowerCase().trim();
  if (!t) return false;
  if (/^v\d+(?:[._-]\d+)*[a-z]?$/i.test(t)) return true;
  if (/^r\d+(?:[._-]\d+)*$/i.test(t)) return true;
  if (/^rev\d+$/i.test(t)) return true;
  if (/^(?:1\.0|1\.5|2\.0|2\.1|2\.5|3\.0|3\.5)$/.test(t)) return true;
  if (/^20[12]\d(?:[-/.]\d{1,2}(?:[-/.]\d{1,2})?)?$/.test(t)) return true;
  if (/^\d{3,4}p?x?$/i.test(t) && Number.parseInt(t, 10) >= 256) return true;
  if (/^\d+\+?\s*(?:outfits?|costumes?|styles?|epochs?|concepts?|images?|imgs?)$/i.test(t)) {
    return true;
  }
  if (/^ep\d+$/i.test(t)) return true;
  return false;
}

function isTechnicalToken(rawToken: string): boolean {
  const norm = rawToken
    .toLowerCase()
    .trim()
    .replace(/^#+/, "")
    .replace(/[()[\]{}【】（）「」]/g, "");
  if (!norm) return true;
  if (TECHNICAL_TOKENS.has(norm)) return true;
  const compact = norm.replace(/[\s._-]+/g, "");
  if (TECHNICAL_TOKENS.has(compact)) return true;
  if (isVersionLikeToken(norm)) return true;
  if (/^\d+\/\d+$/.test(norm)) return true;
  return false;
}

function buildFranchiseLookupSet(context?: CharacterNamingContext): Set<string> {
  if (!context?.franchise && !context?.knownFranchises) {
    return DEFAULT_KNOWN_FRANCHISES;
  }
  const set = new Set<string>(DEFAULT_KNOWN_FRANCHISES);
  if (context?.franchise) {
    const f = normalizeLookupKey(context.franchise);
    if (f) set.add(f);
  }
  if (context?.knownFranchises) {
    for (const item of context.knownFranchises) {
      const n = normalizeLookupKey(item);
      if (n) set.add(n);
    }
  }
  return set;
}

function isMetadataBracketContent(
  innerRaw: string,
  position: "leading" | "trailing" | "middle",
  franchises: Set<string>
): boolean {
  const inner = innerRaw.trim();
  if (!inner) return true;

  const lower = inner.toLowerCase();
  const normFull = normalizeLookupKey(inner);

  // Explicit variant identifiers (e.g. [Alter], (Alter), [02], [Bride]) are genuinely part of a character's identity
  if (position !== "leading" && VARIANT_KEEP_TOKENS.has(lower)) {
    return false;
  }
  if (position !== "leading" && VARIANT_KEEP_TOKENS.has(normFull)) {
    return false;
  }

  // Known franchise/series name inside brackets -> metadata/source label
  if (normFull && normFull.length >= 2 && franchises.has(normFull)) {
    // Wait: don't confuse 2-digit character variant [02] etc.
    if (!/^\d{1,3}$/.test(normFull)) {
      return true;
    }
  }

  // Quantitative counts or version/release notes e.g. "(3 outfits)", "(10+ styles)", "(v2.0 fixed)"
  if (/^\d+\+?\s*(?:outfits?|costumes?|clothes|forms?|expressions?|styles?|versions?|concepts?|lora)$/i.test(inner)) {
    return true;
  }
  if (isVersionLikeToken(inner)) {
    return true;
  }

  // Franchise:Title patterns inside brackets e.g. "(Re:Zero)" or "(Fate/Grand Order)" or "(Honkai: Star Rail)"
  if (/[:：]/.test(inner) && inner.length <= 60) {
    return true;
  }

  // Tokenize inside brackets across separators (/ , + | & whitespace)
  const slashParts = inner
    .split(/[/,|&+]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  // If every slash/comma item is a technical token or version or franchise
  if (
    slashParts.length > 0 &&
    slashParts.every((part) => {
      const subTokens = part.split(/\s+/).filter(Boolean);
      const normPart = normalizeLookupKey(part);
      return (
        isTechnicalToken(part) ||
        (subTokens.length > 0 && subTokens.every((t) => isTechnicalToken(t))) ||
        (normPart.length >= 3 && franchises.has(normPart))
      );
    })
  ) {
    return true;
  }

  // If a slash-separated prefix list has >= 2 short uppercase/tech codes like [ANIMA/ILXL/PDXL]
  if (
    position === "leading" &&
    slashParts.length >= 2 &&
    slashParts.every((p) => /^[A-Za-z0-9._+-]{1,14}$/.test(p) && p.length <= 12)
  ) {
    return true;
  }

  // Check whitespace tokens: if all tokens are technical/model/style descriptors
  const words = inner.split(/[\s/|+,&]+/).filter(Boolean);
  if (words.length > 0 && words.every((w) => isTechnicalToken(w))) {
    return true;
  }

  // Common metadata phrases in brackets
  if (
    /^(?:character|style|concept|outfit|costume|commission|request|update|remake|fixed?|from\s+.+|source\s*:.+|by\s+.+)$/i.test(
      inner
    )
  ) {
    return true;
  }

  // Check if leading bracket contains technical keywords + connector (e.g. "[Pony XL LoRA]", "[SDXL 1.0 + Illustrious]")
  if (position === "leading") {
    const techCount = words.filter((w) => isTechnicalToken(w)).length;
    if (words.length > 0 && techCount === words.length) {
      return true;
    }
    if (words.length >= 2 && techCount / words.length >= 0.65) {
      return true;
    }
  }

  // Trailing non-variant franchise/descriptor hints like "(Vocaloid)", "(Touhou Project)", "(Anime)"
  if (position === "trailing") {
    const techCount = words.filter((w) => isTechnicalToken(w)).length;
    if (words.length > 0 && techCount / words.length >= 0.6) {
      return true;
    }
  }

  return false;
}

const BRACKET_PAIRS: Array<[string, string]> = [
  ["[", "]"],
  ["(", ")"],
  ["【", "】"],
  ["（", "）"],
  ["{", "}"],
  ["「", "」"],
];

function findMatchingClosing(text: string, openIdx: number): number {
  const openChar = text[openIdx];
  const pair = BRACKET_PAIRS.find(([o]) => o === openChar);
  if (!pair) return -1;
  const closeChar = pair[1];
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === openChar) depth++;
    else if (text[i] === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function stripLeadingBrackets(input: string, franchises: Set<string>): string {
  let current = input.trim();
  let guard = 0;
  while (guard++ < 8 && current.length > 0) {
    const firstChar = current[0];
    if (!BRACKET_PAIRS.some(([o]) => o === firstChar)) break;
    const closeIdx = findMatchingClosing(current, 0);
    if (closeIdx === -1) {
      // Unclosed leading bracket artifact (e.g., `[ANIMA` corrupted string): only remove if purely tech/empty
      const inner = current.slice(1).trim();
      if (isMetadataBracketContent(inner, "leading", franchises)) {
        return "";
      }
      break;
    }
    const inner = current.slice(1, closeIdx).trim();
    const rest = current.slice(closeIdx + 1).replace(/^[\s\-–—|:·•_]+/, "").trim();
    if (!rest) {
      // Nothing outside brackets — unwrap only if inner is reasonable
      if (inner) return inner;
      break;
    }
    if (isMetadataBracketContent(inner, "leading", franchises)) {
      current = rest;
      continue;
    }
    break;
  }
  return current;
}

function isTrailingSeriesAcronymOrTitle(
  inner: string,
  before: string,
  contextTags: Set<string>
): boolean {
  const trimmed = inner.trim();
  if (!trimmed) return false;

  const lower = trimmed.toLowerCase();
  const normInner = normalizeLookupKey(trimmed);
  const normBefore = normalizeLookupKey(before);
  if (!normInner) return false;

  // Never strip explicit character variant tokens like (Alter), [02], (Bride), (SSJ), (UI)
  if (VARIANT_KEEP_TOKENS.has(lower) || VARIANT_KEEP_TOKENS.has(normInner)) {
    return false;
  }

  // Matches a model tag directly (when distinct from the character name itself)
  if (contextTags.size > 0 && normInner.length >= 2 && normInner !== normBefore && contextTags.has(normInner)) {
    return true;
  }

  // All-caps alphanumeric series abbreviations >= 3 chars with >= 2 uppercase letters (e.g. FFXIV, KOF, FGO, HSR)
  if (/^[A-Z0-9]{3,10}$/.test(trimmed) && (trimmed.match(/[A-Z]/g) || []).length >= 2) {
    return true;
  }

  // Multi-word parenthetical work titles containing Japanese particles ("Sousou no Frieren") or leading "The <Title>"
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    if (/^[A-Z][\w'-]*(?:\s+(?:no|wa|ga|to|ni|de|of|in|the|and|for|on))+.*\s+[A-Z][\w'-]*$/.test(trimmed)) {
      return true;
    }
    if (/^The\s+[A-Z0-9][\w'-]*(?:\s+\S+){1,}$/.test(trimmed)) {
      return true;
    }
    // Series title inside parentheses contains the character name plus series words (e.g. "Frieren (Sousou no Frieren)")
    if (
      normBefore.length >= 3 &&
      normInner !== normBefore &&
      (` ${normInner} `).includes(` ${normBefore} `)
    ) {
      return true;
    }
  }

  return false;
}

function stripTrailingBrackets(
  input: string,
  franchises: Set<string>,
  contextTags: Set<string> = new Set()
): string {
  let current = input.trim();
  let guard = 0;
  while (guard++ < 8 && current.length > 0) {
    const lastChar = current[current.length - 1];
    const pair = BRACKET_PAIRS.find(([, c]) => c === lastChar);
    if (!pair) break;
    const [openChar, closeChar] = pair;

    // Walk backward to find matching open bracket
    let depth = 0;
    let openIdx = -1;
    for (let i = current.length - 1; i >= 0; i--) {
      if (current[i] === closeChar) depth++;
      else if (current[i] === openChar) {
        depth--;
        if (depth === 0) {
          openIdx = i;
          break;
        }
      }
    }
    if (openIdx <= 0) break;

    const inner = current.slice(openIdx + 1, current.length - 1).trim();
    const before = current.slice(0, openIdx).trim();
    if (!before) break;

    if (isMetadataBracketContent(inner, "trailing", franchises)) {
      current = before;
      continue;
    }

    if (isTrailingSeriesAcronymOrTitle(inner, before, contextTags)) {
      current = before;
      continue;
    }

    // Even if inner wasn't matched as tech/known-franchise, parenthesized/bracketed suffix after
    // a multi-char name often contains alt-script translation like "Alisa (アーリャ)" or "Rem (リゼロ)"
    // whereas variant tags like "(Alter)", "[02]", "(Bride)" were already exempted above!
    if (openChar === "(" || openChar === "（") {
      const hasCjkBefore = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(before);
      const hasCjkInner = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(inner);
      if (hasCjkBefore !== hasCjkInner && before.length >= 2) {
        current = before;
        continue;
      }
      // Also strip parenthesized franchise disambiguators containing `/` when not an obvious variant
      if (inner.includes("/") && !VARIANT_KEEP_TOKENS.has(inner.toLowerCase())) {
        current = before;
        continue;
      }
    }
    break;
  }
  return current;
}

function splitTopLevel(input: string, separatorRegex: RegExp): string[] {
  const parts: string[] = [];
  let parenDepth = 0;
  let squareDepth = 0;
  let curlyDepth = 0;
  let cjkParenDepth = 0;
  let cjkSquareDepth = 0;

  let start = 0;
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (ch === "(") parenDepth++;
    else if (ch === ")" && parenDepth > 0) parenDepth--;
    else if (ch === "[") squareDepth++;
    else if (ch === "]" && squareDepth > 0) squareDepth--;
    else if (ch === "{") curlyDepth++;
    else if (ch === "}" && curlyDepth > 0) curlyDepth--;
    else if (ch === "（") cjkParenDepth++;
    else if (ch === "）" && cjkParenDepth > 0) cjkParenDepth--;
    else if (ch === "【") cjkSquareDepth++;
    else if (ch === "】" && cjkSquareDepth > 0) cjkSquareDepth--;

    const atTop =
      parenDepth === 0 &&
      squareDepth === 0 &&
      curlyDepth === 0 &&
      cjkParenDepth === 0 &&
      cjkSquareDepth === 0;

    if (atTop) {
      const slice = input.slice(i);
      const m = slice.match(separatorRegex);
      if (m && m.index === 0) {
        parts.push(input.slice(start, i));
        i += m[0].length;
        start = i;
        continue;
      }
    }
    i++;
  }
  parts.push(input.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

function isPureMetadataSegment(segment: string, franchises: Set<string>): boolean {
  const cleaned = stripTrailingBrackets(stripLeadingBrackets(segment, franchises), franchises).trim();
  if (!cleaned) return true;
  const norm = normalizeLookupKey(cleaned);
  if (!norm) return true;
  if (franchises.has(norm)) return true;

  const words = cleaned
    .split(/[\s/|,+-]+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (words.length === 0) return true;

  if (words.every((w) => isTechnicalToken(w))) return true;
  const techCount = words.filter((w) => isTechnicalToken(w)).length;
  if (words.length >= 2 && techCount / words.length >= 0.7) return true;

  return false;
}

function stripLeadingUnbracketedDescriptors(
  input: string,
  franchises: Set<string>
): string {
  let current = input.trim();

  // Strip patterns like "#12 ", "No. 4 ", "[1/3] " already stripped above
  current = current.replace(/^#+\d*[\s.:/-]*/, "").trim();

  // Handle "Prefix: Character Name" when Prefix is technical/model/character/style tag
  const colonMatch = current.match(/^([^:：]{2,42})\s*[:：]\s*(.+)$/);
  if (colonMatch) {
    const prefix = colonMatch[1].trim();
    const rest = colonMatch[2].trim();
    if (rest && isPureMetadataSegment(prefix, franchises)) {
      current = rest;
    }
  }

  // Handle comma-separated leading prompt quality tags: "masterpiece, best quality, 1girl, Name"
  if (current.includes(",")) {
    const commaParts = current
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (commaParts.length >= 2) {
      let startIdx = 0;
      while (
        startIdx < commaParts.length - 1 &&
        (LEADING_QUALITY_TAG_TOKENS.has(normalizeLookupKey(commaParts[startIdx])) ||
          isTechnicalToken(commaParts[startIdx]))
      ) {
        startIdx++;
      }
      let endIdx = commaParts.length;
      while (
        endIdx > startIdx + 1 &&
        (LEADING_QUALITY_TAG_TOKENS.has(normalizeLookupKey(commaParts[endIdx - 1])) ||
          isTechnicalToken(commaParts[endIdx - 1]))
      ) {
        endIdx--;
      }
      if (startIdx > 0 || endIdx < commaParts.length) {
        current = commaParts.slice(startIdx, endIdx).join(", ").trim();
      }
    }
  }

  // Strip natural-language lead-in phrases: "Character LoRA of X", "LoRA trained on X"
  const leadInMatch = current.match(
    /^(?:(?:a|an|the)\s+)?(?:character\s+)?(?:lora|lycoris|dora|model|style)\s+(?:of|for|trained\s+on|featuring)\s+(.+)$/i
  );
  if (leadInMatch && leadInMatch[1].trim().length >= 2) {
    current = leadInMatch[1].trim();
  } else {
    const trainedMatch = current.match(/^trained\s+on\s+(.+)$/i);
    if (trainedMatch && trainedMatch[1].trim().length >= 2) {
      current = trainedMatch[1].trim();
    }
  }

  // Strip leading unbracketed single/multi technical words followed by space (e.g. "IllustriousXL Rem")
  const words = current.split(/\s+/);
  while (words.length >= 2 && isTechnicalToken(words[0])) {
    words.shift();
  }
  current = words.join(" ").trim();

  return current;
}

function stripTrailingUnbracketedDescriptors(
  input: string,
  franchises: Set<string>
): string {
  let current = input.trim();

  // Strip trailing standalone model/version/descriptor words (only when at least 1 real token precedes them)
  const words = current.split(/\s+/);
  while (words.length >= 2) {
    const last = words[words.length - 1];
    const cleanLast = last.replace(/^[,;|/-]+|[,;|/-]+$/g, "");
    if (
      isTechnicalToken(cleanLast) &&
      !VARIANT_KEEP_TOKENS.has(cleanLast.toLowerCase())
    ) {
      words.pop();
      continue;
    }
    break;
  }
  current = words.join(" ").trim();

  // Check if remaining end is a trailing franchise name separated by comma or "from <Franchise>"
  const fromMatch = current.match(/^(.+?)\s+from\s+(.+)$/i);
  if (fromMatch) {
    const candName = fromMatch[1].trim();
    const candSeries = normalizeLookupKey(fromMatch[2]);
    if (candName.length >= 2 && franchises.has(candSeries)) {
      current = candName;
    }
  }

  return current;
}

function normalizeSlugIfUnderscored(input: string): string {
  // Only convert underscores to spaces when string has no spaces and uses underscores between words
  if (!input.includes(" ") && /_/.test(input) && !/^[^\s]+_+$/.test(input)) {
    const converted = input.replace(/_+/g, " ").replace(/\s+/g, " ").trim();
    // If all lowercase ASCII multi-word from filename, apply light title case
    if (converted && /^[a-z0-9\s'-]+$/.test(converted)) {
      return converted
        .split(" ")
        .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
        .join(" ");
    }
    return converted;
  }
  return input;
}

function finalizeExtractedCandidate(raw: string): string {
  return raw
    .replace(/^[\s#\-–—|:;,·•]+|[\s#\-–—|:;,·•]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractCharacterName(
  modelName: unknown,
  context?: CharacterNamingContext
): string {
  const fallback = context?.fallback || "Unknown Character";
  const franchises = buildFranchiseLookupSet(context);
  const contextTags = new Set<string>(
    (context?.tags || []).map((t) => normalizeLookupKey(t)).filter(Boolean)
  );

  let text = decodeHtmlEntitiesBasic(String(modelName ?? ""))
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return fallback;

  // Strip wrapping quotes if entire title is quoted
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim();
  }

  // Handle pure underscore slug filenames like "alisa_mikhailovna_kujou_ilxl_v1"
  text = normalizeSlugIfUnderscored(text);

  // Pass 1: Strip leading/trailing metadata brackets BEFORE splitting on separators
  // (This ensures `[ANIMA/ILXL/PDXL] Alisa Mikhailovna Kujou` is NOT split at `/` inside brackets!)
  text = stripLeadingBrackets(text, franchises);
  text = stripTrailingBrackets(text, franchises, contextTags);
  text = stripLeadingUnbracketedDescriptors(text, franchises);

  if (!text) return fallback;

  // Pass 2: Split top-level (outside brackets) on major delimiters: ` | `, ` — `, ` – `, ` - `, ` / `, ` // `, ` • `, ` · `
  const majorSegments = splitTopLevel(
    text,
    /^(?:\s+\|\s+|\s+[—–]\s+|\s+-\s+|\s+\/\/\s+|\s+\/\s+|\s+[•·]\s+|｜)/
  );

  let chosen = text;
  if (majorSegments.length > 1) {
    // Pick the first segment that is NOT purely technical/model metadata and NOT solely a known franchise name
    const nonMeta = majorSegments.find((seg) => !isPureMetadataSegment(seg, franchises));
    if (nonMeta) {
      chosen = nonMeta;
    } else {
      // If all segments hit franchise/meta (e.g. a character named same as franchise), pick first non-tech segment
      const nonTech = majorSegments.find((seg) => {
        const cleaned = stripTrailingBrackets(
          stripLeadingBrackets(seg, franchises),
          franchises,
          contextTags
        );
        const ws = cleaned.split(/\s+/).filter(Boolean);
        return ws.length > 0 && !ws.every((w) => isTechnicalToken(w));
      });
      chosen = nonTech || majorSegments[0];
    }
  }

  // Pass 3: Re-clean brackets & descriptors on the chosen segment
  chosen = stripLeadingBrackets(chosen, franchises);
  chosen = stripTrailingBrackets(chosen, franchises, contextTags);
  chosen = stripLeadingUnbracketedDescriptors(chosen, franchises);
  chosen = stripTrailingUnbracketedDescriptors(chosen, franchises);
  chosen = stripTrailingBrackets(chosen, franchises, contextTags);

  // Strip stray unmatched wrapping brackets at start/end if corrupted
  if (chosen.startsWith("[") && !chosen.includes("]")) {
    const inner = chosen.slice(1).trim();
    chosen = isMetadataBracketContent(inner, "leading", franchises) ? "" : inner;
  }

  chosen = finalizeExtractedCandidate(chosen);

  // If over-stripped to empty/generic, fall back carefully to trainedWords or less-aggressive pass
  if (!chosen || isTechnicalToken(chosen)) {
    const triggerHint = (context?.trainedWords || [])
      .map((w) => String(w || "").trim())
      .find((w) => w.length >= 2 && !isTechnicalToken(w));
    if (triggerHint && triggerHint.length <= 60) {
      const cleanedHint = finalizeExtractedCandidate(
        normalizeSlugIfUnderscored(triggerHint.split(",")[0].trim())
      );
      if (cleanedHint && !isTechnicalToken(cleanedHint)) {
        return cleanedHint;
      }
    }
    const soft = finalizeExtractedCandidate(
      stripTrailingBrackets(stripLeadingBrackets(text, franchises), franchises)
    );
    return soft || fallback;
  }

  return chosen;
}
