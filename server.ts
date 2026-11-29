import path from "node:path";
import express from "express";
import { generateLibrary, getProjectRoot } from "./src/generateLibrary.js";
import {
  addCharacter,
  deleteCharacterForever,
  getAppSettings,
  getCivitaiModelPreviews,
  initializeData,
  moveCharacter,
  openArchiveFolder,
  removeCharacter,
  restoreCharacter,
  searchCivitaiModels,
  updateContentPreference,
} from "./src/libraryService.js";

initializeData();
generateLibrary();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const DOWNLOADS_DIR = path.join(getProjectRoot(), "downloads");

app.use(express.json({ limit: "100kb" }));

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

app.get("/", (_req, res) => {
  res.redirect("/downloads/index.html");
});

app.get("/app-settings", (_req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(getAppSettings());
  } catch (error: any) {
    res.status(400).json({ success: false, error: error?.message || String(error) });
  }
});

app.post("/open-folder", (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(openArchiveFolder(String(req.body?.folder || "")));
  } catch (error: any) {
    res.status(400).json({ success: false, error: error?.message || String(error) });
  }
});

app.post("/add-character", async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const result = await addCharacter(
      String(req.body?.url || "").trim(),
      String(req.body?.anime || "").trim(),
      req.body?.franchise_type
    );
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ success: false, error: error?.message || String(error) });
  }
});

app.post("/content-preference", (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const result = updateContentPreference(
      req.body?.enabled === true,
      req.body?.age_confirmed === true
    );
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ success: false, error: error?.message || String(error) });
  }
});

app.post("/search-models", async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const result = await searchCivitaiModels(
      String(req.body?.query || "").trim(),
      req.body?.cursor,
      String(req.body?.model_type || "LORA"),
      req.body?.filters
    );
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ success: false, error: error?.message || String(error) });
  }
});

app.post("/model-previews", async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const result = await getCivitaiModelPreviews(req.body?.model_id);
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ success: false, error: error?.message || String(error) });
  }
});

app.post("/remove-character", (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const result = removeCharacter(
      String(req.body?.anime || "").trim(),
      String(req.body?.folder || "").trim()
    );
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ success: false, error: error?.message || String(error) });
  }
});

app.post("/restore-character", (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const result = restoreCharacter(
      String(req.body?.folder || ""),
      String(req.body?.anime || "")
    );
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ success: false, error: error?.message || String(error) });
  }
});

app.post("/delete-character", (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const result = deleteCharacterForever(String(req.body?.folder || ""));
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ success: false, error: error?.message || String(error) });
  }
});

app.post("/move-character", (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const result = moveCharacter(
      String(req.body?.source_anime || "").trim(),
      String(req.body?.target_anime || "").trim(),
      String(req.body?.folder || "").trim()
    );
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ success: false, error: error?.message || String(error) });
  }
});

app.use(
  "/downloads",
  express.static(DOWNLOADS_DIR, {
    index: "index.html",
    dotfiles: "deny",
  })
);

app.listen(PORT, HOST, () => {
  console.log(`Anime LoRA Library server listening on http://${HOST}:${PORT}`);
});
