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

export function saveCatalog(catalogPath: string, entries: FranchiseEntry[]): void {
  fs.mkdirSync(path.dirname(catalogPath), { recursive: true });
  const payload = { version: 1, entries };
  const tmp = `${catalogPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf-8");
  fs.renameSync(tmp, catalogPath);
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
    const cleanAliases: string[] = [];
    const aliasKeys = new Set<string>([key]);
    for (const alias of rawAliases) {
      if (typeof alias !== "string" || !alias.trim()) continue;
      try {
        const aliasName = cleanName(alias);
        const aliasKey = keyOf(aliasName);
        if (!aliasKeys.has(aliasKey)) {
          cleanAliases.push(aliasName);
          aliasKeys.add(aliasKey);
        }
      } catch {
        // ignore malformed alias
      }
    }

    normalized.push({
      name,
      type: kind,
      aliases: cleanAliases,
      parent: typeof item.parent === "string" ? item.parent : null,
      custom: Boolean(item.custom ?? false),
    });
    seen.add(key);
  }

  // A renamed seeded franchise keeps its former canonical name as an alias.
  // Do not re-import that old name from the seed catalog on the next load.
  const existingAliases = new Set<string>();
  for (const entry of normalized) {
    for (const alias of entry.aliases) {
      existingAliases.add(keyOf(alias));
    }
  }

  if (seedPath && fs.existsSync(seedPath) && fs.statSync(seedPath).isFile()) {
    const seed = JSON.parse(fs.readFileSync(seedPath, "utf-8"));
    const seedEntries =
      seed && typeof seed === "object" && Array.isArray(seed.entries) ? seed.entries : [];
    for (const item of seedEntries) {
      if (!item || typeof item !== "object") continue;
      const key = keyOf(item.name);
      if (key && !seen.has(key) && !existingAliases.has(key)) {
        const seedAliases: string[] = [];
        const aliasKeys = new Set<string>([key]);
        if (Array.isArray(item.aliases)) {
          for (const alias of item.aliases) {
            if (typeof alias !== "string" || !alias.trim()) continue;
            try {
              const aliasName = cleanName(alias);
              const aliasKey = keyOf(aliasName);
              if (!aliasKeys.has(aliasKey)) {
                seedAliases.push(aliasName);
                aliasKeys.add(aliasKey);
              }
            } catch {
              // ignore
            }
          }
        }
        normalized.push({
          name: cleanName(item.name),
          type: isValidType(item.type) ? item.type : "Other",
          aliases: seedAliases,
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

  // Canonical franchise names take precedence over aliases.
  const canonicalKeys = new Set(normalized.map((item) => keyOf(item.name)));
  const claimedAliases = new Set<string>();
  for (const item of normalized) {
    const ownKey = keyOf(item.name);
    const cleanAliases: string[] = [];
    for (const alias of item.aliases) {
      const aliasKey = keyOf(alias);
      if (
        aliasKey === ownKey ||
        canonicalKeys.has(aliasKey) ||
        claimedAliases.has(aliasKey)
      ) {
        continue;
      }
      cleanAliases.push(alias);
      claimedAliases.add(aliasKey);
    }
    item.aliases = cleanAliases;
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

export function updateFranchise(
  catalogPath: string,
  currentName: string,
  newName?: string | null,
  franchiseType?: string | null,
  aliases?: string[] | null,
  seedPath?: string | null
): { entry: FranchiseEntry; previous_name: string } {
  const entries = loadCatalog(catalogPath, seedPath);
  const target = findFranchise(entries, currentName);
  if (!target) {
    throw new Error("The selected franchise was not found.");
  }

  const cleanTargetName = cleanName(newName !== undefined && newName !== null ? newName : target.name);
  const cleanType = franchiseType !== undefined && franchiseType !== null ? franchiseType : target.type;
  if (!isValidType(cleanType)) {
    throw new Error("Choose a valid franchise type.");
  }

  const previousName = target.name;
  const suppliedAliases = aliases === undefined || aliases === null ? target.aliases || [] : aliases;
  if (!Array.isArray(suppliedAliases)) {
    throw new Error("Franchise aliases must be supplied as a list.");
  }

  const normalizedAliases: string[] = [];
  const seenAliases = new Set<string>([keyOf(cleanTargetName)]);
  for (const alias of suppliedAliases) {
    const aliasName = cleanName(alias);
    const aliasKey = keyOf(aliasName);
    if (seenAliases.has(aliasKey)) continue;
    seenAliases.add(aliasKey);
    normalizedAliases.push(aliasName);
  }
  if (keyOf(previousName) !== keyOf(cleanTargetName) && !seenAliases.has(keyOf(previousName))) {
    normalizedAliases.push(previousName);
  }

  const normalizedAliasKeys = new Set(normalizedAliases.map((v) => keyOf(v)));
  for (const other of entries) {
    if (other === target) continue;
    const reserved = new Set<string>([keyOf(other.name)]);
    for (const v of other.aliases || []) reserved.add(keyOf(v));
    if (reserved.has(keyOf(cleanTargetName))) {
      throw new Error("Another franchise already uses that name or alias.");
    }
    if (normalizedAliases.some((alias) => reserved.has(keyOf(alias)))) {
      throw new Error("An alias is already used by another franchise.");
    }
    if (normalizedAliasKeys.has(keyOf(other.name))) {
      throw new Error("An alias cannot match another franchise name.");
    }
  }

  target.name = cleanTargetName;
  target.type = cleanType;
  target.aliases = normalizedAliases;
  entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  saveCatalog(catalogPath, entries);
  return { entry: target, previous_name: previousName };
}

export function addFranchiseAlias(
  catalogPath: string,
  franchiseName: string,
  alias: string,
  seedPath?: string | null
): FranchiseEntry {
  const entries = loadCatalog(catalogPath, seedPath);
  const target = findFranchise(entries, franchiseName);
  if (!target) {
    throw new Error("The selected franchise was not found.");
  }
  const aliasName = cleanName(alias);
  const existing = findFranchise(entries, aliasName);
  if (existing) {
    if (existing === target) return target;
    throw new Error("That name or alias already belongs to another franchise.");
  }
  target.aliases ??= [];
  target.aliases.push(aliasName);
  const dedup = new Map<string, string>();
  for (const item of target.aliases) {
    if (!dedup.has(item.toLowerCase())) dedup.set(item.toLowerCase(), item);
  }
  target.aliases = Array.from(dedup.values()).sort((a, b) =>
    a.toLowerCase().localeCompare(b.toLowerCase())
  );
  saveCatalog(catalogPath, entries);
  return target;
}
