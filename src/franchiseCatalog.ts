import fs from "node:fs";
import path from "node:path";

export const FRANCHISE_TYPES = [
  "Anime / Manga",
  "Video Game",
  "Movie",
  "TV Series",
  "Book / Novel",
  "Comic",
  "Original Work",
  "Other",
] as const;

export type FranchiseType = (typeof FRANCHISE_TYPES)[number];

export interface FranchiseEntry {
  name: string;
  type: FranchiseType;
  aliases: string[];
  parent: string | null;
  custom: boolean;
}

function cleanName(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("A franchise name is required.");
  }
  const name = value.replace(/\s+/g, " ").trim();
  if (!name || name.length > 120 || /[\x00-\x1f]/.test(name)) {
    throw new Error("Franchise names must contain 1–120 printable characters.");
  }
  return name;
}

function keyOf(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

function isValidType(kind: unknown): kind is FranchiseType {
  return typeof kind === "string" && (FRANCHISE_TYPES as readonly string[]).includes(kind);
}

export function loadCatalog(
  catalogPath: string,
  seedPath?: string | null,
  legacyNames: (string | undefined | null)[] = []
): FranchiseEntry[] {
  fs.mkdirSync(path.dirname(catalogPath), { recursive: true });

  let payload: any;
  if (fs.existsSync(catalogPath)) {
    try {
      payload = JSON.parse(fs.readFileSync(catalogPath, "utf-8"));
    } catch {
      throw new Error("The franchise catalog file is unreadable; it was not overwritten.");
    }
  } else {
    payload = { version: 1, entries: [] };
  }

  const entries = payload && typeof payload === "object" ? payload.entries ?? [] : [];
  if (!Array.isArray(entries)) {
    throw new Error("The franchise catalog has an invalid entries list.");
  }

  const normalized: FranchiseEntry[] = [];
  const seen = new Set<string>();

  for (const item of entries) {
    if (!item || typeof item !== "object") continue;
    let name: string;
    try {
      name = cleanName(item.name);
    } catch {
      continue;
    }
    const key = keyOf(name);
    if (seen.has(key)) continue;

    const kind: FranchiseType = isValidType(item.type) ? item.type : "Other";
    const rawAliases = Array.isArray(item.aliases) ? item.aliases : [];
    const aliasSet = new Set<string>();
    for (const alias of rawAliases) {
      if (typeof alias === "string" && alias.trim() && keyOf(alias) !== key) {
        try {
          aliasSet.add(cleanName(alias));
        } catch {
          // ignore malformed alias
        }
      }
    }

    normalized.push({
      name,
      type: kind,
      aliases: Array.from(aliasSet),
      parent: typeof item.parent === "string" ? item.parent : null,
      custom: Boolean(item.custom ?? false),
    });
    seen.add(key);
  }

  if (seedPath && fs.existsSync(seedPath) && fs.statSync(seedPath).isFile()) {
    const seed = JSON.parse(fs.readFileSync(seedPath, "utf-8"));
    const seedEntries = seed && typeof seed === "object" && Array.isArray(seed.entries) ? seed.entries : [];
    for (const item of seedEntries) {
      if (!item || typeof item !== "object") continue;
      const key = keyOf(item.name);
      if (key && !seen.has(key)) {
        normalized.push({
          name: cleanName(item.name),
          type: isValidType(item.type) ? item.type : "Other",
          aliases: Array.isArray(item.aliases) ? item.aliases : [],
          parent: typeof item.parent === "string" ? item.parent : null,
          custom: false,
        });
        seen.add(key);
      }
    }
  }

  for (const legacyName of legacyNames) {
    if (!legacyName) continue;
    let name: string;
    try {
      name = cleanName(legacyName);
    } catch {
      continue;
    }
    const key = keyOf(name);
    if (!seen.has(key)) {
      normalized.push({
        name,
        type: "Anime / Manga",
        aliases: [],
        parent: null,
        custom: true,
      });
      seen.add(key);
    }
  }

  normalized.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  fs.writeFileSync(
    catalogPath,
    JSON.stringify({ version: 1, entries: normalized }, null, 2),
    "utf-8"
  );
  return normalized;
}

export function findFranchise(entries: FranchiseEntry[], value: string): FranchiseEntry | null {
  const key = keyOf(value);
  if (!key) return null;
  for (const item of entries) {
    if (keyOf(item.name) === key) {
      return item;
    }
    if ((item.aliases || []).some((alias) => keyOf(alias) === key)) {
      return item;
    }
  }
  return null;
}

export function addFranchise(
  catalogPath: string,
  name: string,
  franchiseType: string | null | undefined,
  seedPath?: string | null
): FranchiseEntry {
  const entries = loadCatalog(catalogPath, seedPath);
  const cleanedName = cleanName(name);
  const existing = findFranchise(entries, cleanedName);
  if (existing) {
    return existing;
  }

  if (!isValidType(franchiseType)) {
    throw new Error("Choose a valid franchise type before adding a new entry.");
  }

  const entry: FranchiseEntry = {
    name: cleanedName,
    type: franchiseType,
    aliases: [],
    parent: null,
    custom: true,
  };
  entries.push(entry);
  entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  fs.writeFileSync(
    catalogPath,
    JSON.stringify({ version: 1, entries }, null, 2),
    "utf-8"
  );
  return entry;
}
