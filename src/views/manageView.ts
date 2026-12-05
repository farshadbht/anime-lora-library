import { FRANCHISE_TYPES } from "../franchiseCatalog.js";
import type { ManageViewData } from "../loraArchiveTools.js";
import { escapeHtml, renderLayout, safeJsonForHtml } from "./layout.js";

const MANAGE_STYLES = `
.manage-shell {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}
.manage-nav {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 10px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  position: sticky;
  top: 76px;
}
.manage-tab-btn {
  text-align: left;
  background: transparent;
  border: 1px solid transparent;
  color: var(--text-secondary);
  padding: 9px 12px;
  border-radius: 7px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.manage-tab-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.manage-tab-btn.active {
  background: var(--accent-iris-dim);
  border-color: rgba(155, 112, 208, 0.4);
  color: #e9dbfd;
  font-weight: 600;
}
.manage-content { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.manage-panel { display: flex; flex-direction: column; gap: 16px; }
.manage-panel[hidden] { display: none; }

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 12px;
}
.kpi-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 9px;
  padding: 16px;
}
.kpi-card strong { display: block; font-size: 24px; font-family: var(--font-display); }
.kpi-card span { font-size: 12px; color: var(--text-secondary); }

.form-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 12px;
  align-items: end;
}
.form-row input, .form-row select, .form-row textarea { width: 100%; }

.item-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.item-table th, .item-table td {
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-hairline);
  vertical-align: middle;
}
.item-table th {
  font-size: 11px;
  text-transform: uppercase;
  color: var(--text-secondary);
  letter-spacing: 0.04em;
}
.item-table tr:last-child td { border-bottom: 0; }

.toggle-line {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 12px 0;
  border-bottom: 1px solid var(--border-hairline);
}
.toggle-line:last-child { border-bottom: 0; }
.toggle-line strong { display: block; font-size: 14px; }
.toggle-line span { font-size: 12px; color: var(--text-secondary); }

.scan-summary-bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-hairline);
  margin-bottom: 12px;
}
.scan-badge {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 5px;
  font-size: 11px;
  border: 1px solid var(--border-strong);
  background: var(--bg-input);
  color: var(--text-secondary);
}
.scan-badge.detected {
  border-color: rgba(84, 184, 166, 0.5);
  color: #a9e9dd;
  background: rgba(52, 126, 117, 0.16);
}
.scan-badge.missing {
  border-color: rgba(199, 156, 73, 0.5);
  color: #f1dba5;
  background: rgba(199, 156, 73, 0.12);
}
.maint-job-box {
  margin-top: 12px;
  padding: 12px 14px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-hairline);
  border-radius: 8px;
}
.maint-progress-track {
  height: 7px;
  background: var(--bg-canvas);
  border-radius: 999px;
  overflow: hidden;
  margin-top: 8px;
}
.maint-progress-fill {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, var(--accent-iris), #58b8ac);
  transition: width 0.25s ease;
}

@media (max-width: 820px) {
  .manage-shell { grid-template-columns: 1fr; }
  .manage-nav { position: static; flex-direction: row; overflow-x: auto; }
}
`;

export function renderManageView(data: ManageViewData): string {
  const { franchises, catalog, archives, stats, settings } = data;
  const typeOptions = FRANCHISE_TYPES.map(
    (t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`
  ).join("");
  const franchiseOptions = catalog
    .map((f) => `<option value="${escapeHtml(f.name)}">${escapeHtml(f.name)}</option>`)
    .join("");
  const franchiseDatalist = catalog
    .map((f) => `<option value="${escapeHtml(f.name)}"></option>`)
    .join("");

  const charRows = franchises
    .flatMap((f) =>
      f.characters.map(
        (c) => `<tr data-char-row data-franchise="${escapeHtml(f.name)}">
          <td><input type="checkbox" class="char-pick" value="${escapeHtml(c.id)}"></td>
          <td><a href="${escapeHtml(c.detailUrl)}"><strong>${escapeHtml(c.name)}</strong></a></td>
          <td>${escapeHtml(f.name)}</td>
          <td>${escapeHtml(c.artist)}</td>
          <td>${escapeHtml(c.storageType)}</td>
          <td>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <a class="btn btn-sm" href="${escapeHtml(c.detailUrl)}">Open</a>
              <button type="button" class="btn btn-sm btn-danger" onclick='removeCharFromLib(${safeJsonForHtml(
                f.name
              )}, ${safeJsonForHtml(c.folder)}, ${safeJsonForHtml(c.name)})'>Remove</button>
            </div>
          </td>
        </tr>`
      )
    )
    .join("");

  const catalogRows = catalog
    .filter((c) => c.count > 0 || c.custom)
    .map(
      (c) => `<tr>
        <td><strong>${escapeHtml(c.name)}</strong></td>
        <td>${escapeHtml(c.type)}</td>
        <td class="tabular-nums">${c.count}</td>
        <td>${escapeHtml(c.aliases.join(", ") || "—")}</td>
        <td>
          <button type="button" class="btn btn-sm" onclick='editFranchisePrompt(${safeJsonForHtml(
            c
          )})'>Edit</button>
        </td>
      </tr>`
    )
    .join("");

  const archiveRows = archives
    .map(
      (a) => `<tr>
        <td><strong>${escapeHtml(a.name)}</strong><div class="small-meta">${escapeHtml(a.folder)}</div></td>
        <td class="tabular-nums">${a.versionCount}</td>
        <td>${a.hasWeights ? "Yes" : "Metadata only"}</td>
        <td>${a.inLibrary ? `Indexed · ${escapeHtml(a.franchise || "")}` : "Not in library"}</td>
        <td>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${
              !a.inLibrary
                ? `<button type="button" class="btn btn-sm btn-primary" onclick='restoreArchive(${safeJsonForHtml(
                    a.folder
                  )})'>Restore</button>`
                : a.entryId
                  ? `<a class="btn btn-sm" href="/lora/${encodeURIComponent(a.entryId)}">Open</a>
                     <button type="button" class="btn btn-sm" onclick='window.appExportZip(${safeJsonForHtml(
                       a.entryId
                     )}, ${safeJsonForHtml(a.name)})'>Export ZIP</button>`
                  : ""
            }
            <button type="button" class="btn btn-sm btn-danger" onclick='deleteArchiveForever(${safeJsonForHtml(
              a.folder
            )}, ${safeJsonForHtml(a.name)})'>Delete Permanently</button>
          </div>
        </td>
      </tr>`
    )
    .join("");

  const bodyHtml = `
<datalist id="manage-franchise-list">${franchiseDatalist}</datalist>

<div style="margin-bottom:18px;">
  <h1 style="font-size:24px;">Manage Library &amp; Settings</h1>
  <div class="small-meta">Organize franchises, import local models, manage archives, and configure download/proxy settings.</div>
</div>

<div id="manage-status" class="status-banner" role="status" style="margin-bottom:16px;"></div>

<div class="manage-shell">
  <aside class="manage-nav" role="tablist">
    <button type="button" class="manage-tab-btn active" data-panel="overview" onclick="switchManageTab('overview')">Overview</button>
    <button type="button" class="manage-tab-btn" data-panel="characters" onclick="switchManageTab('characters')">Characters</button>
    <button type="button" class="manage-tab-btn" data-panel="franchises" onclick="switchManageTab('franchises')">Franchises</button>
    <button type="button" class="manage-tab-btn" data-panel="archives" onclick="switchManageTab('archives')">Archives</button>
    <button type="button" class="manage-tab-btn" data-panel="import" onclick="switchManageTab('import')">Import</button>
    <button type="button" class="manage-tab-btn" data-panel="settings" onclick="switchManageTab('settings')">Settings</button>
  </aside>

  <div class="manage-content">
    <!-- OVERVIEW -->
    <section class="manage-panel" id="panel-overview">
      <div class="kpi-grid tabular-nums">
        <div class="kpi-card"><strong>${stats.totalCharacters}</strong><span>Indexed LoRAs</span></div>
        <div class="kpi-card"><strong>${stats.totalFranchises}</strong><span>Active Franchises</span></div>
        <div class="kpi-card"><strong>${stats.unindexedArchives}</strong><span>Unindexed Archives</span></div>
        <div class="kpi-card"><strong>${stats.catalogCount}</strong><span>Catalog Entries</span></div>
      </div>
      <div class="card">
        <h2 style="font-size:16px;margin-bottom:8px;">Workspace Quick Actions</h2>
        <p class="muted" style="margin-top:0;">If direct Civitai downloads are region-blocked on this cloud host (HTTP 451), upload local LoRA folders or .zip archives via the Import tab, paste Civitai JSON, or configure an outbound HTTP/HTTPS Proxy URL in Settings.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" onclick="switchManageTab('import')">Go to Import</button>
          <button type="button" class="btn" onclick="switchManageTab('settings')">Health Check, Repair &amp; Settings</button>
          <a class="btn" href="/downloads">Open Download Center</a>
        </div>
      </div>
      <div class="card">
        <h2 style="font-size:16px;margin-bottom:8px;">Windows Desktop App &amp; Installer</h2>
        <p class="muted" style="margin-top:0;">Run Anime LoRA Library locally as a standalone Windows desktop window (no console window, no browser tabs, native folder picker, and local Civitai downloads). Choose the <strong>Installer</strong> to install into your Windows Programs folder with Desktop/Start Menu shortcuts &amp; uninstaller, or <strong>Portable</strong> to run from any folder.</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="btn btn-primary" id="download-setup-btn" onclick="downloadWindowsExe('setup')">Download Windows Installer (Setup.exe)</button>
          <button type="button" class="btn" id="download-exe-btn" onclick="downloadWindowsExe('portable')">Download Portable App (.exe)</button>
          <span id="download-exe-progress" class="small-meta tabular-nums"></span>
        </div>
      </div>
    </section>

    <!-- CHARACTERS -->
    <section class="manage-panel" id="panel-characters" hidden>
      <div class="card">
        <h2 style="font-size:16px;margin-bottom:12px;">Bulk Actions for Selected Characters</h2>
        <div class="form-row">
          <div>
            <label class="field-label" for="move-target-franchise">Destination Franchise</label>
            <input type="text" id="move-target-franchise" list="manage-franchise-list" placeholder="Choose or enter new franchise...">
          </div>
          <div>
            <label class="field-label" for="move-target-type">Type (if creating new)</label>
            <select id="move-target-type">${typeOptions}</select>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" onclick="bulkMoveSelected()">Move Selected</button>
            <button type="button" class="btn btn-teal" id="bulk-copy-comfy-btn" onclick="bulkCopyComfySelected()">Copy Selected to ComfyUI</button>
          </div>
        </div>
      </div>
      <div class="card" style="overflow-x:auto;">
        <table class="item-table">
          <thead>
            <tr>
              <th><input type="checkbox" id="pick-all-chars"></th>
              <th>Character</th>
              <th>Franchise</th>
              <th>Creator</th>
              <th>Storage</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>${charRows || '<tr><td colspan="6" class="muted">No characters indexed yet.</td></tr>'}</tbody>
        </table>
      </div>
    </section>

    <!-- FRANCHISES -->
    <section class="manage-panel" id="panel-franchises" hidden>
      <div class="card">
        <h2 style="font-size:16px;margin-bottom:12px;">Add New Franchise</h2>
        <form id="create-franchise-form" class="form-row">
          <div>
            <label class="field-label" for="new-franchise-name">Franchise Name</label>
            <input type="text" id="new-franchise-name" required>
          </div>
          <div>
            <label class="field-label" for="new-franchise-type">Category Type</label>
            <select id="new-franchise-type">${typeOptions}</select>
          </div>
          <div>
            <button type="submit" class="btn btn-primary">Create Franchise</button>
          </div>
        </form>
      </div>
      <div class="card" id="edit-franchise-card" hidden>
        <h2 style="font-size:16px;margin-bottom:12px;">Edit Franchise</h2>
        <form id="edit-franchise-form" class="form-row">
          <input type="hidden" id="edit-fr-current">
          <div>
            <label class="field-label" for="edit-fr-name">Name</label>
            <input type="text" id="edit-fr-name" required>
          </div>
          <div>
            <label class="field-label" for="edit-fr-type">Type</label>
            <select id="edit-fr-type">${typeOptions}</select>
          </div>
          <div>
            <label class="field-label" for="edit-fr-aliases">Aliases (comma separated)</label>
            <input type="text" id="edit-fr-aliases">
          </div>
          <div style="display:flex;gap:8px;">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn" onclick="document.getElementById('edit-franchise-card').hidden=true">Cancel</button>
          </div>
        </form>
      </div>
      <div class="card" style="overflow-x:auto;">
        <h2 style="font-size:16px;margin-bottom:10px;">Active &amp; Custom Franchises</h2>
        <table class="item-table">
          <thead>
            <tr><th>Franchise</th><th>Type</th><th>Models</th><th>Aliases</th><th>Edit</th></tr>
          </thead>
          <tbody>${catalogRows || '<tr><td colspan="5" class="muted">No active franchises yet.</td></tr>'}</tbody>
        </table>
      </div>
    </section>

    <!-- ARCHIVES -->
    <section class="manage-panel" id="panel-archives" hidden>
      <div class="card">
        <div class="form-row" style="margin-bottom:12px;">
          <div>
            <label class="field-label" for="restore-target-franchise">Restore Unindexed Archives To</label>
            <select id="restore-target-franchise">${franchiseOptions}</select>
          </div>
        </div>
        <div style="overflow-x:auto;">
          <table class="item-table">
            <thead>
              <tr><th>Archive Folder</th><th>Versions</th><th>Weights</th><th>Library Status</th><th>Actions</th></tr>
            </thead>
            <tbody>${archiveRows || '<tr><td colspan="5" class="muted">No archives found in the downloads folder.</td></tr>'}</tbody>
          </table>
        </div>
      </div>
    </section>

    <!-- IMPORT -->
    <section class="manage-panel" id="panel-import" hidden>
      <div class="card">
        <h2 style="font-size:16px;margin-bottom:6px;">Upload Browser Folder or .zip Archive</h2>
        <p class="muted" style="margin-top:0;">Upload local LoRA folders or zipped Civitai archives straight from your computer into the managed library.</p>
        <form id="manage-upload-form">
          <div class="form-row" style="margin-bottom:12px;">
            <div>
              <label class="field-label" for="m-upload-anime">Target Franchise</label>
              <input type="text" id="m-upload-anime" list="manage-franchise-list" required>
            </div>
            <div>
              <label class="field-label" for="m-upload-type">Type (if new)</label>
              <select id="m-upload-type">${typeOptions}</select>
            </div>
            <div>
              <label class="field-label" for="m-upload-char">Display Name (optional)</label>
              <input type="text" id="m-upload-char">
            </div>
          </div>
          <div class="form-row" style="margin-bottom:12px;">
            <div>
              <label class="field-label" for="m-upload-zip">Choose .zip Archive</label>
              <input type="file" id="m-upload-zip" accept=".zip,application/zip">
            </div>
            <div>
              <label class="field-label" for="m-upload-folder">Or Choose Local Folder</label>
              <input type="file" id="m-upload-folder" webkitdirectory directory multiple>
            </div>
          </div>
          <button type="submit" class="btn btn-primary" id="m-upload-btn">Upload &amp; Register</button>
        </form>
      </div>

      <div class="card">
        <h2 style="font-size:16px;margin-bottom:6px;">Scan Server Disk Folder</h2>
        <p class="muted" style="margin-top:0;">Scan a directory on disk for Civitai archives or .safetensors files. Categories are automatically detected from saved library indexes, old library HTML, folder structure, and model metadata.</p>
        <div class="form-row">
          <div>
            <label class="field-label" for="scan-folder-input">Folder Path on Host</label>
            <input type="text" id="scan-folder-input" placeholder="/path/to/loras">
          </div>
          <div>
            <button type="button" class="btn btn-primary" id="scan-disk-btn">Scan Folder</button>
          </div>
        </div>
        <div id="scan-results-box" hidden style="margin-top:16px;">
          <div class="scan-summary-bar">
            <span id="scan-summary-text" class="small-meta tabular-nums"></span>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" id="scan-select-all-btn">Select All New</button>
              <button type="button" class="btn btn-sm" id="scan-clear-all-btn">Deselect All</button>
              <button type="button" class="btn btn-sm btn-primary" id="import-scanned-btn">Import Selected</button>
            </div>
          </div>
          <div class="form-row" style="margin-bottom:12px;">
            <div>
              <label class="field-label" for="scan-import-anime">Fallback Franchise (for uncategorized rows)</label>
              <input type="text" id="scan-import-anime" list="manage-franchise-list" placeholder="Optional unless rows lack a category">
            </div>
            <div>
              <label class="field-label" for="scan-import-type">Fallback Type</label>
              <select id="scan-import-type">${typeOptions}</select>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" id="scan-apply-blank-btn">Fill Empty Rows</button>
              <button type="button" class="btn btn-sm" id="scan-apply-all-btn">Apply to All Rows</button>
            </div>
          </div>
          <div id="scan-candidates-list" style="overflow-x:auto;"></div>
        </div>
      </div>
    </section>

    <!-- SETTINGS -->
    <section class="manage-panel" id="panel-settings" hidden>
      <div class="card" id="health-repair-card">
        <h2 style="font-size:16px;margin-bottom:6px;">Main Library Health Check &amp; Update / Repair</h2>
        <p class="muted" style="margin-top:0;">Verify local archive folders, <code>.safetensors</code> integrity, metadata, and Civitai availability, or update &amp; repair all indexed LoRAs in one pass.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
          <button type="button" class="btn btn-primary" id="main-health-check-btn" onclick="runMainHealthCheck()">Run Main Health Check</button>
          <button type="button" class="btn btn-teal" id="settings-repair-all-btn" onclick="runSettingsMaintenance('update')">Repair / Update All LoRAs</button>
          <button type="button" class="btn" id="settings-queue-check-btn" onclick="runSettingsMaintenance('check')">Queue Background Check</button>
          <a class="btn" href="/downloads">Download Center</a>
        </div>
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-secondary);cursor:pointer;">
          <input type="checkbox" id="health-check-remote" checked>
          Check remote Civitai API availability &amp; updates (slower, thorough)
        </label>
        <div id="settings-maint-job-box" class="maint-job-box" hidden>
          <div style="display:flex;justify-content:space-between;gap:12px;align-items:center;">
            <strong id="settings-maint-job-title">Running maintenance...</strong>
            <span id="settings-maint-job-pct" class="small-meta tabular-nums">0%</span>
          </div>
          <div id="settings-maint-job-msg" class="small-meta" style="margin-top:4px;"></div>
          <div class="maint-progress-track"><div id="settings-maint-job-fill" class="maint-progress-fill"></div></div>
        </div>
        <div id="health-report-box" hidden style="margin-top:14px;">
          <div class="scan-summary-bar">
            <span id="health-summary-text" class="small-meta tabular-nums"></span>
          </div>
          <div id="health-issues-list" style="overflow-x:auto;"></div>
        </div>
      </div>

      <div class="card" id="character-name-repair-card">
        <h2 style="font-size:16px;margin-bottom:6px;">Character Name Check &amp; Repair (Metadata Normalization)</h2>
        <p class="muted" style="margin-top:0;">Metadata-only check: inspects each character&rsquo;s display name against its associated Civitai link/model metadata and previews normalized corrections. Does not alter LoRA files, downloads, categories, or other metadata.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
          <button type="button" class="btn btn-primary" id="check-char-names-btn" onclick="runCharacterNameCheck()">Check Character Names</button>
        </div>
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-secondary);cursor:pointer;">
          <input type="checkbox" id="char-name-refresh-remote">
          Refresh latest model titles from Civitai API (uses local/cached metadata by default)
        </label>
        <div id="char-name-report-box" hidden style="margin-top:14px;">
          <div class="scan-summary-bar">
            <span id="char-name-summary-text" class="small-meta tabular-nums"></span>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" id="char-name-select-all-btn" onclick="toggleCharNamePicks(true)">Select All Proposed</button>
              <button type="button" class="btn btn-sm" id="char-name-clear-all-btn" onclick="toggleCharNamePicks(false)">Deselect All</button>
              <button type="button" class="btn btn-sm btn-teal" id="char-name-apply-selected-btn" onclick="applySelectedCharNames()">Apply Selected Names</button>
            </div>
          </div>
          <div id="char-name-preview-list" style="overflow-x:auto;"></div>
          <details id="char-name-other-details" hidden style="margin-top:12px;">
            <summary id="char-name-other-summary" style="cursor:pointer;font-size:12px;color:var(--text-secondary);"></summary>
            <div id="char-name-other-list" style="overflow-x:auto;margin-top:8px;"></div>
          </details>
        </div>
      </div>

      <div class="card">
        <h2 style="font-size:16px;margin-bottom:10px;">Download Preferences</h2>
        <div class="toggle-line">
          <div>
            <strong>Download Model Weight Files (.safetensors)</strong>
            <span>On by default so Civitai downloads and repairs include .safetensors weight files. Mature 18+ content remains unchecked by default.</span>
          </div>
          <input type="checkbox" id="pref-model-files" ${settings.downloadModelFiles ? "checked" : ""}>
        </div>
        <div class="toggle-line">
          <div>
            <strong>Download Preview Images</strong>
            <span>Save gallery thumbnails locally inside each archive folder.</span>
          </div>
          <input type="checkbox" id="pref-images" ${settings.downloadImages ? "checked" : ""}>
        </div>
        <div class="toggle-line">
          <div>
            <strong>Save Model Descriptions</strong>
            <span>Write formatted HTML and plain text descriptions from Civitai.</span>
          </div>
          <input type="checkbox" id="pref-descriptions" ${settings.downloadDescriptions ? "checked" : ""}>
        </div>
        <div class="toggle-line">
          <div>
            <strong>18+ Mature Content</strong>
            <span>Include mature/NSFW search results when querying Civitai.</span>
          </div>
          <input type="checkbox" id="pref-mature" ${settings.matureEnabled ? "checked" : ""}>
        </div>
        <div class="toggle-line">
          <div>
            <strong>Open LoRA Details Page After Download</strong>
            <span>Automatically navigate to the downloaded LoRA's page after URL downloads complete. Off by default so Search Civitai Models stays open.</span>
          </div>
          <input type="checkbox" id="pref-open-details" ${settings.openDetailsAfterDownload ? "checked" : ""}>
        </div>
      </div>

      <div class="card">
        <h2 style="font-size:16px;margin-bottom:6px;">Outbound HTTP / HTTPS Proxy</h2>
        <p class="muted" style="margin-top:0;">Optional proxy routed through <code>undici</code> ProxyAgent to reach Civitai if this cloud host's region is geo-blocked (HTTP 451).</p>
        <div class="form-row">
          <div>
            <label class="field-label" for="proxy-url-input">Proxy URL (http:// or https://)</label>
            <input type="url" id="proxy-url-input" value="${escapeHtml(settings.proxyUrl)}" placeholder="http://user:pass@proxy-host:8080">
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn btn-primary" onclick="saveProxySettings(false)">Save Proxy</button>
            <button type="button" class="btn" onclick="saveProxySettings(true)">Clear</button>
          </div>
        </div>
      </div>

      <div class="card">
        <h2 style="font-size:16px;margin-bottom:6px;">Civitai API Key</h2>
        <p class="muted" style="margin-top:0;">Status: <strong id="api-key-status">${settings.apiKeyConfigured ? "Configured" : "Not configured"}</strong></p>
        <div class="form-row">
          <div>
            <label class="field-label" for="api-key-input">API Key</label>
            <input type="password" id="api-key-input" placeholder="Paste Civitai API token...">
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" onclick="apiKeyAction('save')">Save Key</button>
            <button type="button" class="btn" onclick="apiKeyAction('test')">Test Key</button>
            <button type="button" class="btn btn-danger" onclick="apiKeyAction('clear')">Clear</button>
          </div>
        </div>
      </div>

      <div class="card">
        <h2 style="font-size:16px;margin-bottom:10px;">Folders &amp; ComfyUI Integration</h2>
        <div class="form-row" style="margin-bottom:14px;">
          <div>
            <label class="field-label" for="comfyui-dir-input">ComfyUI LoRA Folder</label>
            <input type="text" id="comfyui-dir-input" value="${escapeHtml(settings.comfyuiDirectory)}" placeholder="/path/to/ComfyUI/models/loras">
          </div>
          <div>
            <button type="button" class="btn" onclick="saveComfyDir()">Save ComfyUI Folder</button>
          </div>
        </div>
        <div class="form-row">
          <div>
            <label class="field-label" for="storage-dir-input">Download Storage Folder</label>
            <input type="text" id="storage-dir-input" value="${escapeHtml(settings.downloadDirectory)}">
          </div>
          <div>
            <button type="button" class="btn" onclick="saveStorageDir()">Save Storage Folder</button>
          </div>
        </div>
      </div>
    </section>
  </div>
</div>
`;

  const extraScripts = `<script>
const CATALOG_LIST = ${safeJsonForHtml(catalog)};
const FRANCHISE_TYPE_LIST = ${safeJsonForHtml(FRANCHISE_TYPES)};
const $ = id => document.getElementById(id);

function findCatalogMatch(name) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return null;
  return CATALOG_LIST.find(item =>
    item.name.toLowerCase() === key ||
    (item.aliases || []).some(a => a.toLowerCase() === key)
  ) || null;
}

function setManageStatus(msg, tone = '') {
  const el = $('manage-status');
  el.textContent = msg || '';
  el.className = 'status-banner' + (tone ? ' ' + tone : '');
}

window.switchManageTab = function(name) {
  document.querySelectorAll('.manage-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.panel === name);
  });
  document.querySelectorAll('.manage-panel').forEach(panel => {
    panel.hidden = panel.id !== 'panel-' + name;
  });
  if (window.location.hash !== '#' + name) {
    history.replaceState(null, '', '#' + name);
  }
};

// Honor URL hash on load (e.g. /manage#settings)
const initHash = (window.location.hash || '').replace('#', '').trim();
if (['overview', 'characters', 'franchises', 'archives', 'import', 'settings'].includes(initHash)) {
  switchManageTab(initHash);
}

// Characters actions
const pickAll = $('pick-all-chars');
if (pickAll) {
  pickAll.addEventListener('change', () => {
    document.querySelectorAll('.char-pick').forEach(cb => { cb.checked = pickAll.checked; });
  });
}

window.bulkMoveSelected = async function() {
  const ids = [...document.querySelectorAll('.char-pick:checked')].map(cb => cb.value);
  const target = $('move-target-franchise').value.trim();
  const targetType = $('move-target-type').value;
  try {
    const res = await fetch('/move-characters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target_franchise: target, entry_ids: ids, target_type: targetType })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not move characters.');
    setManageStatus('Moved ' + data.moved.length + ' model(s) to ' + data.target_franchise + '.', 'success');
    setTimeout(() => location.reload(), 550);
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
};

window.bulkCopyComfySelected = async function() {
  const ids = [...document.querySelectorAll('.char-pick:checked')].map(cb => cb.value);
  if (!ids.length) {
    setManageStatus('Select at least one character to copy to ComfyUI.', 'error');
    return;
  }
  const btn = $('bulk-copy-comfy-btn');
  btn.disabled = true;
  setManageStatus('Copying .safetensors sequentially to ComfyUI...');
  try {
    const res = await fetch('/copy-checkpoints-bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry_ids: ids })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not copy selected LoRAs to ComfyUI.');
    const copiedList = Array.isArray(data.copied) ? data.copied.join(', ') : '';
    const skippedCount = Array.isArray(data.skipped) ? data.skipped.length : 0;
    const extra = (copiedList ? ' Files: ' + copiedList : '') + (skippedCount ? ' (' + skippedCount + ' skipped without .safetensors)' : '');
    setManageStatus(data.message + extra + ' Destination: ' + data.destination, 'success');
  } catch (err) {
    setManageStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
};

window.removeCharFromLib = async function(anime, folder, name) {
  const ok = await window.appConfirm(
    'Remove from Library Index',
    'Remove "' + name + '" from the library index? Files on disk in downloads/ are preserved in Archives.',
    'Remove from Index',
    true
  );
  if (!ok) return;
  try {
    const res = await fetch('/remove-character', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ anime, folder })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not remove character.');
    setManageStatus('Removed "' + name + '" from library index.', 'success');
    setTimeout(() => location.reload(), 450);
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
};

// Franchises actions
$('create-franchise-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    const res = await fetch('/create-franchise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: $('new-franchise-name').value.trim(), type: $('new-franchise-type').value })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not create franchise.');
    setManageStatus('Created franchise "' + data.franchise.name + '".', 'success');
    setTimeout(() => location.reload(), 450);
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
});

window.editFranchisePrompt = function(entry) {
  $('edit-franchise-card').hidden = false;
  $('edit-fr-current').value = entry.name;
  $('edit-fr-name').value = entry.name;
  $('edit-fr-type').value = entry.type;
  $('edit-fr-aliases').value = (entry.aliases || []).join(', ');
};

$('edit-franchise-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const aliases = $('edit-fr-aliases').value.split(',').map(s => s.trim()).filter(Boolean);
  try {
    const res = await fetch('/edit-franchise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        current_name: $('edit-fr-current').value,
        name: $('edit-fr-name').value.trim(),
        type: $('edit-fr-type').value,
        aliases
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not update franchise.');
    setManageStatus('Updated franchise "' + data.franchise.name + '".', 'success');
    setTimeout(() => location.reload(), 450);
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
});

// Archives actions
window.restoreArchive = async function(folder) {
  const anime = $('restore-target-franchise').value;
  try {
    const res = await fetch('/restore-character', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder, anime })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not restore archive.');
    setManageStatus('Restored "' + data.character + '" into ' + data.anime + '.', 'success');
    setTimeout(() => location.reload(), 450);
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
};

window.deleteArchiveForever = async function(folder, name) {
  const ok = await window.appConfirm(
    'Delete Archive Permanently',
    'This will permanently delete the entire archive folder "' + name + '" from disk and remove it from the library. This cannot be undone.',
    'Delete Forever',
    true,
    'DELETE'
  );
  if (!ok) return;
  try {
    const res = await fetch('/delete-character', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not delete archive.');
    setManageStatus('Permanently deleted "' + data.character + '".', 'success');
    setTimeout(() => location.reload(), 450);
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
};

// Import tab: Upload ZIP/folder + Disk scanner
$('manage-upload-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const z = $('m-upload-zip').files, f = $('m-upload-folder').files;
  const chosen = (z && z.length) ? [...z] : [...(f || [])];
  if (!chosen.length) {
    setManageStatus('Select a .zip archive or local folder first.', 'error');
    return;
  }
  const fd = new FormData();
  fd.append('anime', $('m-upload-anime').value.trim());
  fd.append('franchise_type', $('m-upload-type').value);
  const chName = $('m-upload-char').value.trim();
  if (chName) fd.append('character_name', chName);
  const rels = [];
  for (const file of chosen) {
    fd.append('files', file, file.name);
    rels.push(file.webkitRelativePath || file.name);
  }
  fd.append('relative_paths', JSON.stringify(rels));
  $('m-upload-btn').disabled = true;
  setManageStatus('Uploading and importing files...');
  try {
    const res = await fetch('/upload-archive', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Upload failed.');
    setManageStatus('Imported "' + data.name + '" into ' + data.franchise + '.', 'success');
    setTimeout(() => { window.location.href = data.url; }, 600);
  } catch (err) {
    setManageStatus(err.message, 'error');
    $('m-upload-btn').disabled = false;
  }
});

let scannedRoot = '';
let scannedCandidates = [];

function updateScanSummary() {
  const rows = [...document.querySelectorAll('tr[data-scan-key]')];
  let detected = 0;
  let uncategorized = 0;
  for (const tr of rows) {
    const val = tr.querySelector('.scan-cat-input')?.value.trim() || '';
    if (val) detected++;
    else uncategorized++;
  }
  const checkedCount = rows.filter(tr => tr.querySelector('.scan-pick')?.checked).length;
  $('scan-summary-text').textContent =
    rows.length + ' model(s) found · ' + detected + ' categorized · ' + uncategorized + ' uncategorized · ' + checkedCount + ' selected';
}

$('scan-disk-btn').addEventListener('click', async () => {
  const folder = $('scan-folder-input').value.trim();
  setManageStatus('Scanning folder and detecting LoRA categories...');
  $('scan-disk-btn').disabled = true;
  try {
    const res = await fetch('/scan-import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Scan failed.');
    scannedRoot = data.root;
    scannedCandidates = Array.isArray(data.candidates) ? data.candidates : [];
    $('scan-results-box').hidden = false;
    const list = $('scan-candidates-list');
    if (!scannedCandidates.length) {
      list.innerHTML = '<div class="muted">No importable LoRA files were found in this folder.</div>';
      $('scan-summary-text').textContent = '0 models found';
      setManageStatus('Scan finished with 0 candidates.');
      return;
    }

    const table = document.createElement('table');
    table.className = 'item-table';
    const thead = document.createElement('thead');
    thead.innerHTML = '<tr><th></th><th>LoRA Model</th><th>Detected Source</th><th>Category / Franchise</th><th>Type</th></tr>';
    const tbody = document.createElement('tbody');

    for (const c of scannedCandidates) {
      const tr = document.createElement('tr');
      tr.dataset.scanKey = c.candidate_key;

      const tdPick = document.createElement('td');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'scan-pick';
      cb.value = c.candidate_key;
      cb.checked = !c.is_duplicate;
      cb.disabled = c.is_duplicate;
      cb.addEventListener('change', updateScanSummary);
      tdPick.appendChild(cb);

      const tdInfo = document.createElement('td');
      const titleEl = document.createElement('strong');
      titleEl.textContent = c.name;
      const metaEl = document.createElement('div');
      metaEl.className = 'small-meta';
      const relPath = scannedRoot && c.storage_path && c.storage_path.startsWith(scannedRoot)
        ? c.storage_path.slice(scannedRoot.length).replace(/^[\\/]+/, '') || '.'
        : (c.storage_path || '');
      metaEl.textContent = [
        c.group_kind,
        c.file_count + ' file(s)',
        relPath,
        c.is_duplicate ? '(already in library)' : ''
      ].filter(Boolean).join(' · ');
      tdInfo.append(titleEl, metaEl);

      const tdSource = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = 'scan-badge ' + (c.detected_franchise ? 'detected' : 'missing');
      badge.textContent = c.detected_source || 'Uncategorized';
      tdSource.appendChild(badge);

      const tdCat = document.createElement('td');
      const catInput = document.createElement('input');
      catInput.type = 'text';
      catInput.className = 'scan-cat-input';
      catInput.setAttribute('list', 'manage-franchise-list');
      catInput.placeholder = 'Enter category / franchise...';
      catInput.style.minWidth = '190px';
      catInput.value = c.detected_franchise || '';
      if (c.is_duplicate) catInput.disabled = true;

      const tdType = document.createElement('td');
      const typeSelect = document.createElement('select');
      typeSelect.className = 'scan-type-select';
      for (const ft of FRANCHISE_TYPE_LIST) {
        const opt = document.createElement('option');
        opt.value = ft;
        opt.textContent = ft;
        typeSelect.appendChild(opt);
      }
      typeSelect.value = c.detected_franchise_type || 'Anime / Manga';
      if (c.is_duplicate) typeSelect.disabled = true;

      catInput.addEventListener('input', () => {
        const match = findCatalogMatch(catInput.value);
        if (match && match.type) {
          typeSelect.value = match.type;
        }
        badge.className = 'scan-badge ' + (catInput.value.trim() ? 'detected' : 'missing');
        if (!catInput.value.trim()) badge.textContent = 'Uncategorized';
        else if (!c.detected_source || catInput.value.trim() !== (c.detected_franchise || '')) badge.textContent = 'Manual';
        else badge.textContent = c.detected_source;
        updateScanSummary();
      });

      tdCat.appendChild(catInput);
      tdType.appendChild(typeSelect);
      tr.append(tdPick, tdInfo, tdSource, tdCat, tdType);
      tbody.appendChild(tr);
    }

    table.append(thead, tbody);
    list.replaceChildren(table);
    updateScanSummary();
    setManageStatus(
      'Found ' + scannedCandidates.length + ' candidate(s); auto-recognized category for ' + (data.detected_count || 0) + ' of them.',
      'success'
    );
  } catch (err) {
    setManageStatus(err.message, 'error');
  } finally {
    $('scan-disk-btn').disabled = false;
  }
});

$('scan-import-anime').addEventListener('input', () => {
  const match = findCatalogMatch($('scan-import-anime').value);
  if (match && match.type) {
    $('scan-import-type').value = match.type;
  }
});

function applyFallbackToRows(onlyEmpty) {
  const fallback = $('scan-import-anime').value.trim();
  const fallbackType = $('scan-import-type').value;
  if (!fallback) {
    setManageStatus('Enter a Fallback Franchise first.', 'error');
    $('scan-import-anime').focus();
    return;
  }
  let changed = 0;
  document.querySelectorAll('tr[data-scan-key]').forEach(tr => {
    const inp = tr.querySelector('.scan-cat-input');
    const sel = tr.querySelector('.scan-type-select');
    if (!inp || inp.disabled) return;
    if (onlyEmpty && inp.value.trim()) return;
    inp.value = fallback;
    if (sel) sel.value = fallbackType;
    const badge = tr.querySelector('.scan-badge');
    if (badge) {
      badge.className = 'scan-badge detected';
      badge.textContent = 'Assigned';
    }
    changed++;
  });
  updateScanSummary();
  setManageStatus('Applied "' + fallback + '" to ' + changed + ' row(s).', 'success');
}

$('scan-apply-blank-btn').addEventListener('click', () => applyFallbackToRows(true));
$('scan-apply-all-btn').addEventListener('click', () => applyFallbackToRows(false));
$('scan-select-all-btn').addEventListener('click', () => {
  document.querySelectorAll('.scan-pick').forEach(cb => { if (!cb.disabled) cb.checked = true; });
  updateScanSummary();
});
$('scan-clear-all-btn').addEventListener('click', () => {
  document.querySelectorAll('.scan-pick').forEach(cb => { cb.checked = false; });
  updateScanSummary();
});

$('import-scanned-btn').addEventListener('click', async () => {
  const checkedRows = [...document.querySelectorAll('tr[data-scan-key]')].filter(
    tr => tr.querySelector('.scan-pick')?.checked
  );
  if (!checkedRows.length) {
    setManageStatus('Select at least one model to import.', 'error');
    return;
  }

  const fallbackAnime = $('scan-import-anime').value.trim();
  const fallbackType = $('scan-import-type').value;
  const keys = [];
  const candidate_assignments = {};

  for (const tr of checkedRows) {
    const key = tr.dataset.scanKey;
    const rowAnime = tr.querySelector('.scan-cat-input')?.value.trim() || '';
    const rowType = tr.querySelector('.scan-type-select')?.value || fallbackType;
    const chosenAnime = rowAnime || fallbackAnime;
    if (!chosenAnime) {
      const nameText = tr.querySelector('strong')?.textContent || 'this LoRA';
      setManageStatus('Choose a category for "' + nameText + '" or enter a Fallback Franchise.', 'error');
      tr.querySelector('.scan-cat-input')?.focus();
      return;
    }
    keys.push(key);
    candidate_assignments[key] = {
      anime: chosenAnime,
      franchise_type: rowAnime ? rowType : fallbackType
    };
  }

  $('import-scanned-btn').disabled = true;
  setManageStatus('Importing ' + keys.length + ' model(s) into their categories...');
  try {
    const res = await fetch('/import-models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        folder: scannedRoot,
        candidate_keys: keys,
        anime: fallbackAnime,
        franchise_type: fallbackType,
        candidate_assignments
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Import failed.');
    setManageStatus('Imported ' + data.imported_count + ' model(s) into ' + data.franchise + '.', 'success');
    setTimeout(() => location.reload(), 650);
  } catch (err) {
    setManageStatus(err.message, 'error');
    $('import-scanned-btn').disabled = false;
  }
});

// Settings actions
async function saveDownloadPrefs() {
  try {
    const res = await fetch('/download-preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model_files: $('pref-model-files').checked,
        images: $('pref-images').checked,
        descriptions: $('pref-descriptions').checked,
        open_details_after_download: Boolean($('pref-open-details')?.checked)
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not update download preferences.');
    setManageStatus('Saved download preferences.', 'success');
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
}
$('pref-model-files').addEventListener('change', saveDownloadPrefs);
$('pref-images').addEventListener('change', saveDownloadPrefs);
$('pref-descriptions').addEventListener('change', saveDownloadPrefs);
$('pref-open-details')?.addEventListener('change', saveDownloadPrefs);

$('pref-mature').addEventListener('change', async () => {
  const want = $('pref-mature').checked;
  if (want) {
    const ok = await window.appConfirm(
      'Confirm 18+ Mature Content',
      'Confirm you are 18 or older before enabling mature Civitai content?',
      'I am 18+',
      false
    );
    if (!ok) { $('pref-mature').checked = false; return; }
  }
  try {
    const res = await fetch('/content-preference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: want, age_confirmed: want })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not update content preference.');
    setManageStatus('Mature content preference updated.', 'success');
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
});

window.saveProxySettings = async function(clear) {
  const val = clear ? '' : $('proxy-url-input').value.trim();
  try {
    const res = await fetch('/proxy-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proxy_url: val })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not save proxy settings.');
    $('proxy-url-input').value = data.proxy_url || '';
    setManageStatus(data.proxy_configured ? 'Saved outbound Proxy URL.' : 'Cleared outbound Proxy URL.', 'success');
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
};

window.apiKeyAction = async function(action) {
  try {
    const res = await fetch('/api-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, api_key: $('api-key-input').value })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'API key action failed.');
    if (action === 'save') {
      $('api-key-status').textContent = 'Configured';
      $('api-key-input').value = '';
      setManageStatus('Saved Civitai API key.', 'success');
    } else if (action === 'clear') {
      $('api-key-status').textContent = 'Not configured';
      $('api-key-input').value = '';
      setManageStatus('Cleared Civitai API key.', 'success');
    } else if (action === 'test') {
      setManageStatus('API key valid for Civitai user: ' + data.username, 'success');
    }
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
};

window.saveComfyDir = async function() {
  try {
    const res = await fetch('/comfyui-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comfyui_lora_directory: $('comfyui-dir-input').value.trim() })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not save ComfyUI folder.');
    setManageStatus('Saved ComfyUI LoRA folder.', 'success');
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
};

window.saveStorageDir = async function() {
  try {
    const res = await fetch('/storage-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ download_directory: $('storage-dir-input').value.trim() })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not save download folder.');
    setManageStatus('Updated download storage folder: ' + data.download_directory, 'success');
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
};

window.downloadWindowsExe = async function(variant = 'portable') {
  const setupBtn = $('download-setup-btn');
  const portableBtn = $('download-exe-btn');
  const prog = $('download-exe-progress');
  setupBtn.disabled = true;
  portableBtn.disabled = true;
  const queryPrefix = variant === 'setup' ? '?variant=setup&' : '?';
  prog.textContent = 'Preparing ' + (variant === 'setup' ? 'installer' : 'portable app') + ' download...';
  try {
    const metaRes = await fetch('/download-windows-exe' + queryPrefix + 'meta=1', { cache: 'no-store' });
    const meta = await metaRes.json();
    if (!metaRes.ok || !meta.success) {
      throw new Error(meta.error || 'Executable is not available.');
    }
    const total = Number(meta.size);
    const chunkSize = 16 * 1024 * 1024;
    const parts = [];
    let received = 0;
    for (let start = 0; start < total; start += chunkSize) {
      const end = Math.min(total - 1, start + chunkSize - 1);
      const res = await fetch('/download-windows-exe' + queryPrefix + 'start=' + start + '&end=' + end, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error('Chunk download failed (HTTP ' + res.status + ').');
      }
      const buf = await res.arrayBuffer();
      parts.push(buf);
      received += buf.byteLength;
      const pct = Math.min(100, Math.round((received / total) * 100));
      prog.textContent = 'Downloading ' + (meta.filename || 'executable') + ': ' + (received / (1024 * 1024)).toFixed(1) + ' / ' + (total / (1024 * 1024)).toFixed(1) + ' MB (' + pct + '%)';
    }
    const blob = new Blob(parts, { type: 'application/vnd.microsoft.portable-executable' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = meta.filename || (variant === 'setup' ? 'AnimeLoRALibrarySetup.exe' : 'AnimeLoRALibrary.exe');
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    prog.textContent = 'Downloaded ' + a.download + ' (' + (total / (1024 * 1024)).toFixed(1) + ' MB).';
    setManageStatus('Downloaded ' + a.download + '.', 'success');
  } catch (err) {
    prog.textContent = '';
    setManageStatus(err.message, 'error');
  } finally {
    setupBtn.disabled = false;
    portableBtn.disabled = false;
  }
};

// Main Health Check & Repair / Update in Settings
let settingsMaintPoll = null;
function startSettingsJobPoll(jobId, labelPrefix, refreshHealthAfter = false) {
  const box = $('settings-maint-job-box');
  box.hidden = false;
  if (settingsMaintPoll) clearInterval(settingsMaintPoll);
  settingsMaintPoll = setInterval(async () => {
    try {
      const jRes = await fetch('/download-jobs?job_id=' + encodeURIComponent(jobId), { cache: 'no-store' });
      const jData = await jRes.json();
      const job = jData.job || {};
      const pct = Math.max(0, Math.min(100, Number(job.progress_percent || 0)));
      $('settings-maint-job-title').textContent = labelPrefix + ' · ' + String(job.status || 'running').toUpperCase();
      $('settings-maint-job-pct').textContent = pct + '%';
      $('settings-maint-job-msg').textContent = job.message || '';
      $('settings-maint-job-fill').style.width = pct + '%';

      if (job.status === 'completed') {
        clearInterval(settingsMaintPoll);
        settingsMaintPoll = null;
        setManageStatus(job.message || (labelPrefix + ' completed.'), 'success');
        if (refreshHealthAfter) {
          runMainHealthCheck();
        }
      } else if (job.status === 'failed' || job.status === 'cancelled') {
        clearInterval(settingsMaintPoll);
        settingsMaintPoll = null;
        setManageStatus(job.error || job.message || (labelPrefix + ' stopped.'), 'error');
      }
    } catch (err) {
      clearInterval(settingsMaintPoll);
      settingsMaintPoll = null;
      setManageStatus(err.message || 'Could not poll maintenance progress.', 'error');
    }
  }, 900);
}

window.runSettingsMaintenance = async function(action, entryId = null) {
  const label = action === 'check' ? 'Background Health Check' : 'Repair / Update';
  setManageStatus(action === 'check' ? 'Queueing background health check...' : 'Queueing Repair / Update...');
  try {
    const body = entryId ? { action, entry_id: entryId } : { action };
    const res = await fetch('/library-maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not queue maintenance job.');
    setManageStatus(label + ' started (Job ' + data.job_id + ').', 'success');
    startSettingsJobPoll(data.job_id, label, action === 'update');
  } catch (err) {
    setManageStatus(err.message, 'error');
  }
};

window.runMainHealthCheck = async function() {
  const btn = $('main-health-check-btn');
  const box = $('health-report-box');
  const summaryEl = $('health-summary-text');
  const listEl = $('health-issues-list');
  const checkRemote = Boolean($('health-check-remote')?.checked);

  btn.disabled = true;
  setManageStatus(
    checkRemote
      ? 'Running main library health check (local integrity + Civitai availability)...'
      : 'Running local library health check...'
  );
  try {
    const res = await fetch('/library-health', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ check_remote: checkRemote })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Health check failed.');

    box.hidden = false;
    summaryEl.textContent =
      'Checked ' + (data.checked_entries || 0) + ' LoRA(s) · ' +
      (data.healthy_entries || 0) + ' healthy · ' +
      (data.issue_count || 0) + ' issue(s) found';

    const issues = Array.isArray(data.issues) ? data.issues : [];
    if (!issues.length) {
      listEl.innerHTML = '<div class="small-meta" style="color:#a9e9dd;">All indexed LoRAs passed the health check with zero issues.</div>';
      setManageStatus('Main health check complete: all ' + (data.checked_entries || 0) + ' LoRA(s) are healthy.', 'success');
      return;
    }

    const table = document.createElement('table');
    table.className = 'item-table';
    const thead = document.createElement('thead');
    thead.innerHTML = '<tr><th>LoRA Model</th><th>Franchise</th><th>Issue</th><th>Details</th><th>Action</th></tr>';
    const tbody = document.createElement('tbody');

    for (const item of issues) {
      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      const a = document.createElement('a');
      a.href = '/lora/' + encodeURIComponent(item.entry_id || '');
      a.innerHTML = '<strong></strong>';
      a.querySelector('strong').textContent = item.name || item.entry_id || 'Unknown';
      tdName.appendChild(a);

      const tdFranchise = document.createElement('td');
      tdFranchise.textContent = item.franchise || '—';

      const tdIssue = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = 'scan-badge missing';
      badge.textContent = String(item.issue || 'issue');
      tdIssue.appendChild(badge);

      const tdDetails = document.createElement('td');
      tdDetails.className = 'small-meta';
      tdDetails.textContent = [item.details, item.path].filter(Boolean).join(' · ') || '—';

      const tdAct = document.createElement('td');
      const repairBtn = document.createElement('button');
      repairBtn.type = 'button';
      repairBtn.className = 'btn btn-sm btn-primary';
      repairBtn.textContent = 'Repair LoRA';
      repairBtn.addEventListener('click', () => runSettingsMaintenance('update', item.entry_id));
      tdAct.appendChild(repairBtn);

      tr.append(tdName, tdFranchise, tdIssue, tdDetails, tdAct);
      tbody.appendChild(tr);
    }

    table.append(thead, tbody);
    listEl.replaceChildren(table);
    setManageStatus(
      'Health check finished: found ' + issues.length + ' issue(s) across ' + (data.checked_entries || 0) + ' LoRA(s).',
      'warning'
    );
  } catch (err) {
    setManageStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
};

// Character Name Check & Repair in Settings
let lastCharNameItems = [];

window.toggleCharNamePicks = function(checked) {
  document.querySelectorAll('.char-name-pick').forEach(cb => {
    if (!cb.disabled) cb.checked = Boolean(checked);
  });
};

window.runCharacterNameCheck = async function() {
  const btn = $('check-char-names-btn');
  const box = $('char-name-report-box');
  const summaryEl = $('char-name-summary-text');
  const listEl = $('char-name-preview-list');
  const otherDetails = $('char-name-other-details');
  const otherSummary = $('char-name-other-summary');
  const otherList = $('char-name-other-list');
  const refreshRemote = Boolean($('char-name-refresh-remote')?.checked);

  btn.disabled = true;
  setManageStatus(
    refreshRemote
      ? 'Inspecting character names using Civitai API...'
      : 'Inspecting character names against cached Civitai metadata...'
  );
  try {
    const res = await fetch('/character-names/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_remote: refreshRemote })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Character name check failed.');

    lastCharNameItems = Array.isArray(data.items) ? data.items : [];
    box.hidden = false;
    summaryEl.textContent =
      'Checked ' + (data.checked_count || 0) + ' character(s) · ' +
      (data.needs_update_count || 0) + ' name update(s) proposed · ' +
      (data.already_clean_count || 0) + ' clean · ' +
      (data.skipped_count || 0) + ' skipped (no Civitai link)' +
      ((data.error_count || 0) ? ' · ' + data.error_count + ' error(s)' : '');

    const actionable = lastCharNameItems.filter(it => it.status === 'needs_update');
    const otherItems = lastCharNameItems.filter(it => it.status !== 'needs_update');

    $('char-name-select-all-btn').disabled = actionable.length === 0;
    $('char-name-clear-all-btn').disabled = actionable.length === 0;
    $('char-name-apply-selected-btn').disabled = actionable.length === 0;

    if (!actionable.length) {
      listEl.innerHTML = '<div class="small-meta" style="color:#a9e9dd;">All characters with Civitai links already have clean normalized names.</div>';
    } else {
      const table = document.createElement('table');
      table.className = 'item-table';
      const thead = document.createElement('thead');
      thead.innerHTML = '<tr><th></th><th>Current Name</th><th>Proposed Name</th><th>Civitai Source</th><th>Action</th></tr>';
      const tbody = document.createElement('tbody');

      for (const item of actionable) {
        const tr = document.createElement('tr');
        tr.dataset.charNameEntry = item.entry_id;

        const tdPick = document.createElement('td');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'char-name-pick';
        cb.value = item.entry_id;
        cb.checked = true;
        tdPick.appendChild(cb);

        const tdCur = document.createElement('td');
        const curStrong = document.createElement('strong');
        curStrong.textContent = item.current_name || '';
        const curMeta = document.createElement('div');
        curMeta.className = 'small-meta';
        curMeta.textContent = item.franchise || '';
        tdCur.append(curStrong, curMeta);

        const tdProp = document.createElement('td');
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'char-name-proposed-input';
        inp.value = item.proposed_name || '';
        inp.style.minWidth = '200px';
        const rawMeta = document.createElement('div');
        rawMeta.className = 'small-meta';
        rawMeta.textContent = 'Model title: ' + (item.model_name || '');
        tdProp.append(inp, rawMeta);

        const tdSrc = document.createElement('td');
        if (item.civitai_url) {
          const link = document.createElement('a');
          link.href = item.civitai_url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = '#' + (item.civitai_model_id || '');
          tdSrc.appendChild(link);
        }
        const badge = document.createElement('div');
        badge.className = 'small-meta';
        badge.textContent = item.source === 'civitai_api' ? 'Civitai API' : 'Cached Civitai metadata';
        tdSrc.appendChild(badge);

        const tdAct = document.createElement('td');
        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'btn btn-sm btn-primary';
        applyBtn.textContent = 'Apply';
        applyBtn.addEventListener('click', () => applySingleCharName(item.entry_id, inp.value.trim(), applyBtn));
        tdAct.appendChild(applyBtn);

        tr.append(tdPick, tdCur, tdProp, tdSrc, tdAct);
        tbody.appendChild(tr);
      }

      table.append(thead, tbody);
      listEl.replaceChildren(table);
    }

    if (otherItems.length > 0) {
      otherDetails.hidden = false;
      otherDetails.open = (data.skipped_count || 0) > 0 && actionable.length === 0;
      otherSummary.textContent = 'Show skipped, error & already-clean entries (' + otherItems.length + ')';
      const oTable = document.createElement('table');
      oTable.className = 'item-table';
      const oHead = document.createElement('thead');
      oHead.innerHTML = '<tr><th>Character</th><th>Franchise</th><th>Status</th><th>Details</th></tr>';
      const oBody = document.createElement('tbody');
      for (const item of otherItems) {
        const tr = document.createElement('tr');
        const tdN = document.createElement('td');
        tdN.textContent = item.current_name || item.entry_id || '';
        const tdF = document.createElement('td');
        tdF.textContent = item.franchise || '—';
        const tdS = document.createElement('td');
        const b = document.createElement('span');
        b.className = 'scan-badge ' + (item.status === 'already_clean' ? 'detected' : 'missing');
        b.textContent = item.status === 'skipped_no_civitai' ? 'Skipped (No Civitai Link)' : item.status === 'already_clean' ? 'Clean' : 'Error';
        tdS.appendChild(b);
        const tdR = document.createElement('td');
        tdR.className = 'small-meta';
        tdR.textContent = item.reason || '';
        tr.append(tdN, tdF, tdS, tdR);
        oBody.appendChild(tr);
      }
      oTable.append(oHead, oBody);
      otherList.replaceChildren(oTable);
    } else {
      otherDetails.hidden = true;
      otherList.replaceChildren();
    }

    setManageStatus(
      actionable.length > 0
        ? 'Name check complete: ' + actionable.length + ' proposed rename(s) ready for review.'
        : 'Name check complete: checked ' + (data.checked_count || 0) + ' character(s).',
      actionable.length > 0 ? 'warning' : 'success'
    );
  } catch (err) {
    setManageStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
};

async function submitCharNameUpdates(updates) {
  const res = await fetch('/character-names/apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ updates })
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Could not apply character name updates.');
  return data;
}

window.applySingleCharName = async function(entryId, newName, btn) {
  if (!newName) {
    setManageStatus('Proposed character name cannot be empty.', 'error');
    return;
  }
  const ok = await window.appConfirm(
    'Confirm Character Rename',
    'Update character display name to "' + newName + '"? Categories, files, and download status will not be changed.',
    'Apply Name',
    false
  );
  if (!ok) return;
  if (btn) btn.disabled = true;
  try {
    const data = await submitCharNameUpdates([{ entry_id: entryId, name: newName }]);
    setManageStatus('Updated character name (' + data.updated_count + ' applied).', 'success');
    await runCharacterNameCheck();
  } catch (err) {
    setManageStatus(err.message, 'error');
    if (btn) btn.disabled = false;
  }
};

window.applySelectedCharNames = async function() {
  const rows = [...document.querySelectorAll('tr[data-char-name-entry]')].filter(
    tr => tr.querySelector('.char-name-pick')?.checked
  );
  if (!rows.length) {
    setManageStatus('Select at least one character name update to apply.', 'error');
    return;
  }
  const updates = [];
  for (const tr of rows) {
    const entryId = tr.dataset.charNameEntry;
    const val = tr.querySelector('.char-name-proposed-input')?.value.trim() || '';
    if (!val) {
      setManageStatus('Each selected character must have a non-empty proposed name.', 'error');
      tr.querySelector('.char-name-proposed-input')?.focus();
      return;
    }
    updates.push({ entry_id: entryId, name: val });
  }
  const ok = await window.appConfirm(
    'Apply ' + updates.length + ' Character Name Update(s)',
    'Rename ' + updates.length + ' selected character(s) using your reviewed names? Categories, LoRA files, and download statuses will remain unchanged.',
    'Apply Selected',
    false
  );
  if (!ok) return;
  const applyBtn = $('char-name-apply-selected-btn');
  applyBtn.disabled = true;
  setManageStatus('Applying ' + updates.length + ' character name update(s)...');
  try {
    const data = await submitCharNameUpdates(updates);
    setManageStatus('Applied ' + data.updated_count + ' character name update(s).', 'success');
    await runCharacterNameCheck();
  } catch (err) {
    setManageStatus(err.message, 'error');
    applyBtn.disabled = false;
  }
};
</script>`;

  return renderLayout({
    title: "Manage & Settings · Anime LoRA Library",
    activeNav: "manage",
    extraStyles: MANAGE_STYLES,
    bodyHtml,
    extraScripts,
  });
}
