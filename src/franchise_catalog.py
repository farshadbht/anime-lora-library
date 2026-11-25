"""Local, offline-first catalog for franchise/source categories."""
import json
import re
from pathlib import Path

FRANCHISE_TYPES = (
    "Anime / Manga",
    "Video Game",
    "Movie",
    "TV Series",
    "Book / Novel",
    "Comic",
    "Original Work",
    "Other",
)


def _clean_name(value):
    if not isinstance(value, str):
        raise ValueError("A franchise name is required.")
    name = re.sub(r"\s+", " ", value).strip()
    if not name or len(name) > 120 or any(ord(char) < 32 for char in name):
        raise ValueError("Franchise names must contain 1–120 printable characters.")
    return name


def _key(value):
    return re.sub(r"\s+", " ", str(value or "")).strip().casefold()


def load_catalog(catalog_path, seed_path=None, legacy_names=()):
    """Load the user's catalog, merge missing seed entries, and migrate old categories."""
    path = Path(catalog_path)
    path.parent.mkdir(parents=True, exist_ok=True)

    if path.exists():
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            raise ValueError("The franchise catalog file is unreadable; it was not overwritten.")
    else:
        payload = {"version": 1, "entries": []}

    entries = payload.get("entries", []) if isinstance(payload, dict) else []
    if not isinstance(entries, list):
        raise ValueError("The franchise catalog has an invalid entries list.")

    normalized = []
    seen = set()
    for item in entries:
        if not isinstance(item, dict):
            continue
        try:
            name = _clean_name(item.get("name"))
        except ValueError:
            continue
        key = _key(name)
        if key in seen:
            continue
        kind = item.get("type")
        if kind not in FRANCHISE_TYPES:
            kind = "Other"
        aliases = item.get("aliases", [])
        if not isinstance(aliases, list):
            aliases = []
        clean_aliases = []
        alias_keys = {key}
        for alias in aliases:
            if not isinstance(alias, str) or not alias.strip():
                continue
            try:
                alias_name = _clean_name(alias)
            except ValueError:
                continue
            alias_key = _key(alias_name)
            if alias_key not in alias_keys:
                clean_aliases.append(alias_name)
                alias_keys.add(alias_key)
        aliases = clean_aliases
        normalized.append({
            "name": name,
            "type": kind,
            "aliases": aliases,
            "parent": item.get("parent") if isinstance(item.get("parent"), str) else None,
            "custom": bool(item.get("custom", False)),
        })
        seen.add(key)

    # A renamed seeded franchise keeps its former canonical name as an alias.
    # Do not re-import that old name from the seed catalog on the next load.
    existing_aliases = {
        _key(alias)
        for entry in normalized
        for alias in entry.get("aliases", [])
    }

    if seed_path and Path(seed_path).is_file():
        seed = json.loads(Path(seed_path).read_text(encoding="utf-8"))
        seed_entries = seed.get("entries", []) if isinstance(seed, dict) else []
        for item in seed_entries:
            if not isinstance(item, dict):
                continue
            key = _key(item.get("name"))
            if key and key not in seen and key not in existing_aliases:
                seed_aliases = []
                alias_keys = {key}
                raw_aliases = item.get("aliases", [])
                if isinstance(raw_aliases, list):
                    for alias in raw_aliases:
                        if not isinstance(alias, str) or not alias.strip():
                            continue
                        try:
                            alias_name = _clean_name(alias)
                        except ValueError:
                            continue
                        alias_key = _key(alias_name)
                        if alias_key not in alias_keys:
                            seed_aliases.append(alias_name)
                            alias_keys.add(alias_key)
                normalized.append({
                    "name": _clean_name(item.get("name")),
                    "type": item.get("type") if item.get("type") in FRANCHISE_TYPES else "Other",
                    "aliases": seed_aliases,
                    "parent": item.get("parent") if isinstance(item.get("parent"), str) else None,
                    "custom": False,
                })
                seen.add(key)

    for legacy_name in legacy_names:
        try:
            name = _clean_name(legacy_name)
        except ValueError:
            continue
        key = _key(name)
        if key not in seen:
            normalized.append({
                "name": name,
                "type": "Anime / Manga",
                "aliases": [],
                "parent": None,
                "custom": True,
            })
            seen.add(key)

    # Canonical franchise names take precedence over aliases, regardless of
    # input order. Also keep each alias unique across the entire catalog.
    canonical_keys = {_key(item["name"]) for item in normalized}
    claimed_aliases = set()
    for item in normalized:
        own_key = _key(item["name"])
        clean_aliases = []
        for alias in item.get("aliases", []):
            alias_key = _key(alias)
            if alias_key == own_key or alias_key in canonical_keys or alias_key in claimed_aliases:
                continue
            clean_aliases.append(alias)
            claimed_aliases.add(alias_key)
        item["aliases"] = clean_aliases

    normalized.sort(key=lambda item: item["name"].casefold())
    result = {"version": 1, "entries": normalized}
    path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return normalized


def find_franchise(entries, value):
    key = _key(value)
    if not key:
        return None
    for item in entries:
        if _key(item.get("name")) == key:
            return item
        if any(_key(alias) == key for alias in item.get("aliases", [])):
            return item
    return None


def add_franchise(catalog_path, name, franchise_type, seed_path=None):
    """Create a local entry, or return the existing canonical entry."""
    entries = load_catalog(catalog_path, seed_path)
    clean_name = _clean_name(name)
    existing = find_franchise(entries, clean_name)
    if existing:
        return existing

    if franchise_type not in FRANCHISE_TYPES:
        raise ValueError("Choose a valid franchise type before adding a new entry.")

    entry = {
        "name": clean_name,
        "type": franchise_type,
        "aliases": [],
        "parent": None,
        "custom": True,
    }
    entries.append(entry)
    entries.sort(key=lambda item: item["name"].casefold())
    Path(catalog_path).write_text(
        json.dumps({"version": 1, "entries": entries}, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )
    return entry


def save_catalog(catalog_path, entries):
    """Atomically persist a normalized franchise catalog."""
    path = Path(catalog_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"version": 1, "entries": entries}
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )
    temporary.replace(path)


def update_franchise(
    catalog_path, current_name, new_name=None, franchise_type=None,
    aliases=None, seed_path=None
):
    """Rename/edit a franchise and its aliases while preventing collisions."""
    entries = load_catalog(catalog_path, seed_path)
    target = find_franchise(entries, current_name)
    if target is None:
        raise ValueError("The selected franchise was not found.")

    clean_name = _clean_name(new_name if new_name is not None else target["name"])
    clean_type = franchise_type if franchise_type is not None else target["type"]
    if clean_type not in FRANCHISE_TYPES:
        raise ValueError("Choose a valid franchise type.")

    previous_name = target["name"]
    cleaned_aliases = target.get("aliases", []) if aliases is None else aliases
    if not isinstance(cleaned_aliases, list):
        raise ValueError("Franchise aliases must be supplied as a list.")
    normalized_aliases = []
    seen_aliases = {_key(clean_name)}
    for alias in cleaned_aliases:
        alias_name = _clean_name(alias)
        alias_key = _key(alias_name)
        if alias_key in seen_aliases:
            continue
        seen_aliases.add(alias_key)
        normalized_aliases.append(alias_name)

    if _key(previous_name) != _key(clean_name) and _key(previous_name) not in seen_aliases:
        normalized_aliases.append(previous_name)

    for other in entries:
        if other is target:
            continue
        reserved = {_key(other["name"])}
        reserved.update(_key(value) for value in other.get("aliases", []))
        if _key(clean_name) in reserved:
            raise ValueError("Another franchise already uses that name or alias.")
        if any(_key(alias) in reserved for alias in normalized_aliases):
            raise ValueError("An alias is already used by another franchise.")
        if _key(other["name"]) in {_key(value) for value in normalized_aliases}:
            raise ValueError("An alias cannot match another franchise name.")

    target.update({
        "name": clean_name,
        "type": clean_type,
        "aliases": normalized_aliases,
    })
    entries.sort(key=lambda item: item["name"].casefold())
    save_catalog(catalog_path, entries)
    return {"entry": target, "previous_name": previous_name}


def add_franchise_alias(catalog_path, franchise_name, alias, seed_path=None):
    entries = load_catalog(catalog_path, seed_path)
    target = find_franchise(entries, franchise_name)
    if target is None:
        raise ValueError("The selected franchise was not found.")
    alias_name = _clean_name(alias)
    existing = find_franchise(entries, alias_name)
    if existing is not None:
        if existing is target:
            return target
        raise ValueError("That name or alias already belongs to another franchise.")
    target.setdefault("aliases", []).append(alias_name)
    target["aliases"] = sorted(
        dict.fromkeys(target["aliases"]), key=str.casefold
    )
    save_catalog(catalog_path, entries)
    return target
