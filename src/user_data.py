import json
import os
import shutil
from pathlib import Path


def _merge_library(source, target):
    try:
        old = json.loads(source.read_text(encoding="utf-8"))
        current = json.loads(target.read_text(encoding="utf-8")) if target.exists() else {"anime": []}
    except (OSError, ValueError, UnicodeError):
        return
    sections = current.setdefault("anime", [])
    for section in old.get("anime", []):
        if not isinstance(section, dict):
            continue
        name = str(section.get("name") or "Recovered LoRAs").strip() or "Recovered LoRAs"
        dest = next((x for x in sections if isinstance(x, dict) and str(x.get("name", "")).casefold() == name.casefold()), None)
        if dest is None:
            dest = {"name": name, "characters": []}
            sections.append(dest)
        chars = dest.setdefault("characters", [])
        known = {str(x.get("folder", "")).replace("\\", "/").casefold() for x in chars if isinstance(x, dict)}
        for char in section.get("characters", []):
            if isinstance(char, dict):
                folder = str(char.get("folder", "")).replace("\\", "/")
                if folder and folder.casefold() not in known:
                    chars.append(char)
                    known.add(folder.casefold())
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_suffix(".migrating")
    temp.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(target)


def _merge_root(source, target):
    source, target = Path(source).resolve(), Path(target).resolve()
    if source == target or not source.is_dir():
        return
    for name in ("config", "downloads", "logs"):
        src, dst = source / name, target / name
        if not src.is_dir():
            continue
        for item in src.rglob("*"):
            rel, dest = item.relative_to(src), dst / item.relative_to(src)
            if item.is_dir():
                dest.mkdir(parents=True, exist_ok=True)
            elif item.is_file() and not (name == "downloads" and rel.as_posix().casefold() == "library.json"):
                dest.parent.mkdir(parents=True, exist_ok=True)
                if not dest.exists():
                    try:
                        shutil.copy2(item, dest)
                    except OSError as exc:
                        print(f"WARNING: Data migration skipped {item}: {exc}")
    # The feature-complete library stores its canonical index under config/.
    # Merge both legacy layouts into that one index without overwriting entries.
    library = target / "config" / "library.json"
    for src in (source / "config" / "library.json", source / "downloads" / "library.json"):
        if src.is_file() and src.resolve() != library.resolve():
            _merge_library(src, library)


def prepare_user_data(install_root):
    local = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")).resolve()
    root = Path(os.environ.get("ANIME_LORA_DATA", local / "Anime LoRA Library")).resolve()
    root.mkdir(parents=True, exist_ok=True)
    for source in (install_root, local / "Programs" / "Anime LoRA Library",
                   Path("C:/CivitaiDownloader"), Path.home() / "CivitaiDownloader"):
        _merge_root(source, root)
    return root
