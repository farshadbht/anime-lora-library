import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EMBEDDED_CATALOG_SEED_JSON } from "./embeddedAssets.js";

export function isCompiledBinary(): boolean {
  const execBase = path.basename(process.execPath || "").toLowerCase();
  const isBunVirtual = process.argv.some(
    (arg) =>
      typeof arg === "string" &&
      (arg.startsWith("/$bunfs/") || /^[A-Za-z]:[\\/]~BUN[\\/]/i.test(arg))
  );
  if (isBunVirtual) return true;
  if (!execBase) return false;
  return !["node", "node.exe", "bun", "bun.exe"].includes(execBase);
}

function canWriteDirectory(dirPath: string): boolean {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probe = path.join(dirPath, `.write-test-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, "ok", "utf-8");
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

export function resolveProjectAndDataRoots(): {
  projectRoot: string;
  dataRoot: string;
  compiled: boolean;
} {
  const compiled = isCompiledBinary();
  const exeDir = path.dirname(path.resolve(process.execPath || process.cwd()));

  const projectRoot = process.env.ANIME_LORA_HOME?.trim()
    ? path.resolve(process.env.ANIME_LORA_HOME.trim())
    : compiled
      ? exeDir
      : path.resolve(process.cwd());

  let dataRoot: string;
  if (process.env.ANIME_LORA_DATA_DIR?.trim()) {
    dataRoot = path.resolve(process.env.ANIME_LORA_DATA_DIR.trim());
  } else if (compiled) {
    const normalizedExeDir = exeDir.replace(/[\\/]+/g, "\\").toLowerCase();
    const isInstalledProgramDir =
      process.platform === "win32" &&
      (normalizedExeDir.includes("\\programs\\anime lora library") ||
        normalizedExeDir.includes("\\program files"));

    if (!isInstalledProgramDir && canWriteDirectory(exeDir)) {
      dataRoot = exeDir;
    } else if (process.platform === "win32") {
      const localAppData =
        process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), "AppData", "Local");
      dataRoot = path.join(localAppData, "AnimeLoRALibrary");
    } else {
      dataRoot = path.join(os.homedir(), ".anime-lora-library");
    }
  } else {
    dataRoot = projectRoot;
  }

  return { projectRoot, dataRoot, compiled };
}

export function ensureSeedCatalogFile(projectRoot: string, dataRoot: string): string {
  const diskSeed = path.join(projectRoot, "data", "franchise_catalog_seed.json");
  if (fs.existsSync(diskSeed) && fs.statSync(diskSeed).isFile()) {
    return diskSeed;
  }
  const fallbackSeed = path.join(dataRoot, "config", "franchise_catalog_seed.json");
  try {
    fs.mkdirSync(path.dirname(fallbackSeed), { recursive: true });
    if (!fs.existsSync(fallbackSeed)) {
      fs.writeFileSync(fallbackSeed, EMBEDDED_CATALOG_SEED_JSON, "utf-8");
    }
  } catch {
    // ignore if readonly; loadCatalog handles missing seed gracefully
  }
  return fallbackSeed;
}
