import { FRANCHISE_TYPES } from "../franchiseCatalog.js";
import type { LibraryViewData } from "../loraArchiveTools.js";
import { escapeHtml, renderLayout, safeJsonForHtml } from "./layout.js";

const LIBRARY_STYLES = `
.lib-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-end;
  gap: 16px;
  margin-bottom: 20px;
}
.lib-head h1 { font-size: 24px; color: var(--text-primary); }
.lib-summary { color: var(--text-secondary); font-size: 13px; margin-top: 4px; }
.lib-head-actions { display: flex; gap: 8px; flex-wrap: wrap; }

.workbench { margin-bottom: 20px; }
.tab-bar {
  display: flex;
  gap: 6px;
  border-bottom: 1px solid var(--border-hairline);
  padding-bottom: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}
.tab-btn {
  background: transparent;
  border: 1px solid transparent;
  color: var(--text-secondary);
  padding: 7px 14px;
  border-radius: 7px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.tab-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.tab-btn.active {
  background: var(--accent-iris-dim);
  border-color: rgba(155, 112, 208, 0.45);
  color: #e8dafc;
  font-weight: 600;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
  align-items: end;
}
.form-grid input, .form-grid select, .form-grid textarea { width: 100%; }

.upload-zones {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px;
  margin: 12px 0;
}
.upload-box {
  border: 1px dashed var(--border-strong);
  border-radius: 8px;
  padding: 16px;
  background: var(--bg-input);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.upload-box strong { font-size: 13px; color: var(--text-primary); }
.upload-box input[type="file"] { font-size: 12px; color: var(--text-secondary); }

.job-progress-box {
  margin-top: 12px;
  padding: 14px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-hairline);
  border-radius: 8px;
}
.progress-track {
  height: 8px;
  background: var(--bg-canvas);
  border-radius: 99px;
  overflow: hidden;
  margin: 8px 0;
}
.progress-fill {
  height: 100%;
  width: 0%;
  background: var(--accent-iris);
  transition: width 0.25s;
}
.progress-fill.indeterminate {
  width: 30%;
  animation: lib-slide 1.2s ease-in-out infinite alternate;
}
@keyframes lib-slide { from { transform: translateX(0); } to { transform: translateX(235%); } }

.region-hint {
  margin-top: 12px;
  padding: 14px;
  border-radius: 8px;
  border: 1px solid rgba(199, 156, 73, 0.55);
  background: rgba(199, 156, 73, 0.1);
  color: #f3dfb0;
  font-size: 13px;
}
.region-hint-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }

.url-subbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px 16px;
  margin-top: 10px;
}
.inline-pref-toggle {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--text-secondary);
  cursor: pointer;
}
.inline-pref-toggle input { width: auto; }
.autofill-hint {
  font-size: 12px;
  color: #cdb3f6;
}
.autofill-hint.warning { color: #f0d797; }
.autofill-hint.error { color: #f6bec5; }

.autocomplete-wrap {
  position: relative;
}
.autocomplete-menu {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(100% + 4px);
  z-index: 45;
  max-height: 240px;
  overflow-y: auto;
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.55);
  padding: 4px;
}
.autocomplete-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  text-align: left;
  background: transparent;
  border: 0;
  color: var(--text-primary);
  padding: 7px 9px;
  border-radius: 6px;
  font-size: 12px;
  cursor: pointer;
}
.autocomplete-option:hover,
.autocomplete-option.is-active {
  background: var(--accent-iris-dim);
  color: #f3eaff;
}
.autocomplete-option-meta {
  font-size: 11px;
  color: var(--text-secondary);
  white-space: nowrap;
}

.search-section { margin-bottom: 20px; }
.search-section summary {
  cursor: pointer;
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-family: var(--font-display);
  font-weight: 600;
  font-size: 15px;
}
.search-section summary::-webkit-details-marker { display: none; }
.search-filters {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  gap: 10px;
  margin-top: 14px;
}
.search-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin-top: 12px;
  font-size: 12px;
  color: var(--text-secondary);
}
.search-checks label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
.ml-bar {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-hairline);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 16px;
  font-size: 12px;
}
.ml-toggle {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-weight: 600;
  color: var(--text-primary);
  cursor: pointer;
}
.ml-langs {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  color: var(--text-secondary);
  transition: opacity 0.15s ease;
}
.ml-langs.disabled {
  opacity: 0.5;
}
.ml-langs label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}
.ml-select-all-btn {
  padding: 3px 8px;
  font-size: 11px;
}
.ml-feedback {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(155, 112, 208, 0.08);
  border: 1px solid rgba(155, 112, 208, 0.28);
  font-size: 12px;
  color: var(--text-secondary);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ml-feedback-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--text-primary);
}
.ml-terms-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.ml-term-chip {
  background: var(--bg-input);
  border: 1px solid var(--border-hairline);
  border-radius: 5px;
  padding: 3px 8px;
  font-size: 11px;
  color: var(--text-secondary);
}
.ml-term-chip.unverified {
  border-color: rgba(199, 156, 73, 0.45);
  color: #e6c989;
}
.ml-sources {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 11px;
}
.ml-sources a {
  color: #cdb3f6;
  text-decoration: underline;
}
.search-results {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(245px, 1fr));
  gap: 14px;
  margin-top: 14px;
}
.search-categories {
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: 9px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-hairline);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.cat-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.cat-label {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-secondary);
  margin-right: 4px;
  font-weight: 600;
}
.cat-btn {
  background: var(--bg-input);
  border: 1px solid var(--border-hairline);
  color: var(--text-secondary);
  padding: 4px 9px;
  border-radius: 6px;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.cat-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.cat-btn.active {
  background: var(--accent-iris-dim);
  border-color: rgba(155, 112, 208, 0.65);
  color: #f0e6ff;
  font-weight: 600;
}
.search-pagination {
  margin-top: 16px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.search-page-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.search-batch-bar {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--bg-elevated);
  border: 1px solid rgba(155, 112, 208, 0.35);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
}
.search-batch-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.search-batch-count {
  font-size: 12px;
  font-weight: 600;
  color: #e8dafc;
}
.search-batch-fallback {
  min-width: 210px;
  font-size: 12px;
}
.search-batch-unresolved,
.search-batch-progress {
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: 9px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-hairline);
}
.search-batch-unresolved {
  border-color: rgba(199, 156, 73, 0.55);
}
.unresolved-row {
  display: grid;
  grid-template-columns: minmax(160px, 1.4fr) minmax(170px, 1fr) minmax(130px, 0.8fr) minmax(150px, 1fr);
  gap: 8px;
  align-items: center;
  padding: 8px 0;
  border-bottom: 1px solid var(--border-hairline);
}
.unresolved-row:last-child { border-bottom: 0; }
@media (max-width: 760px) {
  .unresolved-row { grid-template-columns: 1fr; }
}
.batch-job-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
  max-height: 220px;
  overflow-y: auto;
}
.batch-job-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  background: var(--bg-input);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  font-size: 12px;
}
.result-card {
  position: relative;
  aspect-ratio: 3 / 4;
  min-height: 340px;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--border-hairline);
  background: linear-gradient(145deg, #1b1e29, #101219);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}
.result-card.is-selected {
  border-color: #b892ec;
  box-shadow: 0 0 0 2px rgba(155, 112, 208, 0.45), 0 12px 26px rgba(0, 0, 0, 0.52);
}
.result-select-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 5px;
  background: rgba(14, 15, 24, 0.86);
  border: 1px solid rgba(255, 255, 255, 0.26);
  color: #f3f5fa;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
}
.result-card.is-selected .result-select-pill {
  background: rgba(124, 79, 191, 0.92);
  border-color: rgba(223, 201, 255, 0.78);
  color: #ffffff;
}
.result-select-pill input[type="checkbox"] {
  margin: 0;
  width: 13px;
  height: 13px;
  accent-color: #b892ec;
  cursor: pointer;
}
.result-bg-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: filter 0.22s ease, transform 0.28s ease;
}
.result-no-preview {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 12px;
}
.result-scrim {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background: linear-gradient(
    180deg,
    rgba(10, 11, 16, 0.36) 0%,
    rgba(10, 11, 16, 0.12) 38%,
    rgba(10, 11, 16, 0.72) 72%,
    rgba(8, 9, 14, 0.92) 100%
  );
  transition: background 0.22s ease;
}
.result-card:hover,
.result-card:focus-within {
  border-color: rgba(155, 112, 208, 0.6);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
}
.result-card:hover .result-bg-img,
.result-card:focus-within .result-bg-img {
  filter: brightness(0.45);
  transform: scale(1.03);
}
.result-card:hover .result-scrim,
.result-card:focus-within .result-scrim {
  background: linear-gradient(
    180deg,
    rgba(8, 9, 14, 0.58) 0%,
    rgba(8, 9, 14, 0.44) 40%,
    rgba(8, 9, 14, 0.86) 72%,
    rgba(6, 7, 11, 0.96) 100%
  );
}
.result-overlay {
  position: relative;
  z-index: 2;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 12px;
  gap: 10px;
}
.result-top-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  align-items: center;
}
.result-chip {
  background: rgba(12, 13, 20, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: #eef1f7;
  padding: 2px 7px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 500;
  backdrop-filter: blur(4px);
}
.result-chip.nsfw {
  border-color: rgba(217, 107, 117, 0.65);
  color: #ffd0d5;
}
.result-chip.match {
  border-color: rgba(84, 184, 166, 0.65);
  color: #b9f3e7;
}
.result-chip.lang {
  border-color: rgba(155, 112, 208, 0.65);
  color: #e8dafc;
}
.result-bottom {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.result-title {
  font-weight: 600;
  font-size: 14px;
  line-height: 1.3;
  color: #ffffff;
  text-shadow: 0 1px 5px rgba(0, 0, 0, 0.9);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.result-meta {
  font-size: 12px;
  line-height: 1.35;
  color: #e4e8f3;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.95);
}
.result-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 11px;
  color: #cfd6e8;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.95);
}
.result-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  padding-top: 2px;
}
.result-actions .btn:not(.btn-primary) {
  background: rgba(18, 20, 30, 0.84);
  border-color: rgba(255, 255, 255, 0.24);
  color: #f3f5fa;
}
.result-actions .btn:not(.btn-primary):hover {
  background: rgba(34, 38, 56, 0.95);
  border-color: rgba(255, 255, 255, 0.4);
}

.catalog-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin-bottom: 16px;
}
.catalog-toolbar input[type="search"] { flex: 1 1 260px; }

.franchise-block {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 10px;
  margin-bottom: 16px;
  overflow: hidden;
}
.franchise-block summary {
  padding: 14px 18px;
  cursor: pointer;
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  background: var(--bg-surface);
}
.franchise-block summary::-webkit-details-marker { display: none; }
.franchise-block summary:hover { background: var(--bg-hover); }
.franchise-title-group { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.franchise-title-group h2 { font-size: 16px; color: var(--text-primary); }
.franchise-meta { font-size: 12px; color: var(--text-secondary); }
.franchise-tools { display: flex; gap: 6px; align-items: center; }

:root {
  --lib-col-0: 34%;
  --lib-col-1: 19%;
  --lib-col-2: 17%;
  --lib-col-3: 15%;
  --lib-col-4: 15%;
  --lib-table-width: 100%;
}
.table-wrap { overflow-x: auto; border-top: 1px solid var(--border-hairline); }
table.lora-table {
  width: var(--lib-table-width, 100%);
  min-width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 13px;
}
table.lora-table col.col-0 { width: var(--lib-col-0); }
table.lora-table col.col-1 { width: var(--lib-col-1); }
table.lora-table col.col-2 { width: var(--lib-col-2); }
table.lora-table col.col-3 { width: var(--lib-col-3); }
table.lora-table col.col-4 { width: var(--lib-col-4); }
@media (max-width: 720px) {
  table.lora-table { min-width: 660px; }
}
table.lora-table th, table.lora-table td {
  text-align: left;
  padding: 11px 14px;
  border-bottom: 1px solid var(--border-hairline);
  vertical-align: middle;
}
table.lora-table th {
  position: relative;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-secondary);
  background: rgba(19, 20, 26, 0.45);
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 22px;
}
table.lora-table th:hover { color: var(--text-primary); }
table.lora-table th.sort-active { color: #e8dafc; }
.th-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sort-indicator {
  font-size: 10px;
  color: #c7a9ef;
  flex: 0 0 auto;
}
.col-resizer {
  position: absolute;
  top: 0;
  right: 0;
  width: 10px;
  height: 100%;
  cursor: col-resize;
  z-index: 3;
  touch-action: none;
}
.col-resizer::after {
  content: "";
  position: absolute;
  top: 6px;
  bottom: 6px;
  right: 3px;
  width: 2px;
  border-radius: 1px;
  background: transparent;
  transition: background 0.15s;
}
table.lora-table th:hover .col-resizer::after,
.col-resizer.resizing::after {
  background: rgba(155, 112, 208, 0.78);
}
table.lora-table tbody tr:hover td { background: var(--bg-hover); }
table.lora-table tbody tr.last-visited-row td {
  background: rgba(155, 112, 208, 0.18);
}
table.lora-table tbody tr.last-visited-row td:first-child {
  box-shadow: inset 3px 0 0 #b892ec;
}
table.lora-table tbody tr.last-visited-row:hover td {
  background: rgba(155, 112, 208, 0.25);
}
table.lora-table tbody tr.last-visited-row .char-link {
  color: #f4ebff;
}
table.lora-table tr:last-child td { border-bottom: 0; }
.char-cell { display: flex; align-items: center; gap: 10px; min-width: 0; }
.char-cell-text { min-width: 0; flex: 1 1 auto; }
.char-mini-thumb {
  width: 34px;
  height: 34px;
  border-radius: 5px;
  object-fit: cover;
  background: var(--bg-canvas);
  border: 1px solid var(--border-hairline);
  flex: 0 0 34px;
}
.char-link {
  font-weight: 600;
  color: #e5d4fc;
  display: inline-block;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.char-link:hover { color: #fff; }
.cell-truncate {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cell-unknown { color: var(--text-muted); }

.empty-state {
  text-align: center;
  padding: 46px 24px;
  background: var(--bg-surface);
  border: 1px dashed var(--border-strong);
  border-radius: 10px;
}
.empty-state h2 { font-size: 19px; margin-bottom: 8px; }
.empty-state p { color: var(--text-secondary); max-width: 540px; margin: 0 auto 18px; }
.empty-actions { display: flex; justify-content: center; gap: 10px; flex-wrap: wrap; }

#hover-preview {
  position: fixed;
  z-index: 300;
  pointer-events: none;
  display: none;
  width: 210px;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  padding: 6px;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.6);
}
#hover-preview img { width: 100%; height: 220px; object-fit: contain; background: var(--bg-canvas); border-radius: 5px; display: block; }
`;

export function renderLibraryView(data: LibraryViewData): string {
  const { franchises, franchiseCatalog, stats, settings } = data;
  const datalistOptions = franchiseCatalog
    .map((item) => `<option value="${escapeHtml(item.name)}"></option>`)
    .join("");
  const typeOptions = FRANCHISE_TYPES.map(
    (t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`
  ).join("");

  const emptyStateHtml = `
  <section class="empty-state" id="empty-library-state">
    <h2>Your LoRA library is empty</h2>
    <p>Add models by uploading a local folder or .zip archive from your computer, pasting Civitai JSON metadata, or downloading from a Civitai URL (or configuring a Proxy URL in Settings).</p>
    <div class="empty-actions">
      <button type="button" class="btn btn-primary" onclick="switchWorkbenchTab('upload')">Upload Folder / ZIP</button>
      <button type="button" class="btn" onclick="switchWorkbenchTab('json')">Paste Civitai JSON</button>
      <a class="btn" href="/manage#settings">Open Settings</a>
    </div>
  </section>`;

  const franchisesHtml = franchises
    .map((f) => {
      const rows = f.entries
        .map((e) => {
          const thumbHtml = e.previewUrl
            ? `<img class="char-mini-thumb" src="${escapeHtml(e.previewUrl)}" referrerpolicy="no-referrer" loading="lazy" alt="" onerror="this.style.visibility='hidden'">`
            : `<div class="char-mini-thumb" aria-hidden="true"></div>`;
          const baseText = e.checkpoints.join(", ") || "Unknown";

          const searchIndex = [
            e.name,
            e.franchise,
            e.artist,
            baseText,
            e.publishedDateText,
            e.largestSafetensorsText,
            e.triggerWords.join(" "),
            e.tags.join(" "),
            e.civitaiModelId || "",
          ]
            .join(" ")
            .toLowerCase();

          return `<tr class="lora-row"
            data-search="${escapeHtml(searchIndex)}"
            data-name="${escapeHtml(e.name.toLowerCase())}"
            data-artist="${escapeHtml(e.artist.toLowerCase())}"
            data-base="${escapeHtml(baseText.toLowerCase())}"
            data-published-ms="${e.publishedAtMs !== null ? String(e.publishedAtMs) : ""}"
            data-size-bytes="${e.largestSafetensorsBytes !== null ? String(e.largestSafetensorsBytes) : ""}"
            data-has-weights="${e.hasSafetensors ? "1" : "0"}"
            data-entry-id="${escapeHtml(e.id)}"
            data-preview="${escapeHtml(e.previewUrl || "")}">
            <td>
              <div class="char-cell">
                ${thumbHtml}
                <div class="char-cell-text">
                  <a class="char-link" href="${escapeHtml(e.detailUrl)}">${escapeHtml(e.name)}</a>
                  <div class="small-meta tabular-nums">${e.versionCount} ver.</div>
                </div>
              </div>
            </td>
            <td><div class="cell-truncate" title="${escapeHtml(e.artist)}">${escapeHtml(e.artist)}</div></td>
            <td><div class="cell-truncate${baseText === "Unknown" ? " cell-unknown" : ""}" title="${escapeHtml(baseText)}">${escapeHtml(baseText)}</div></td>
            <td class="tabular-nums${e.publishedDateText === "Unknown" ? " cell-unknown" : ""}">${escapeHtml(e.publishedDateText)}</td>
            <td class="tabular-nums${e.largestSafetensorsText === "Unknown" ? " cell-unknown" : ""}">${escapeHtml(e.largestSafetensorsText)}</td>
          </tr>`;
        })
        .join("");

      const entryIdsJson = escapeHtml(JSON.stringify(f.entries.map((e) => e.id)));

      return `<details class="franchise-block" data-franchise="${escapeHtml(f.name.toLowerCase())}" data-franchise-type="${escapeHtml(f.type)}">
        <summary>
          <div class="franchise-title-group">
            <h2>${escapeHtml(f.name)}</h2>
            <span class="franchise-meta tabular-nums">${escapeHtml(f.type)} · ${f.entries.length} model(s)</span>
          </div>
          <div class="franchise-tools" onclick="event.stopPropagation()">
            <button type="button" class="btn btn-sm" onclick='runMaintenance("check", ${entryIdsJson})'>Health Check</button>
            <button type="button" class="btn btn-sm" onclick='runMaintenance("update", ${entryIdsJson})'>Update</button>
          </div>
        </summary>
        <div class="table-wrap">
          <table class="lora-table">
            <colgroup>
              <col class="col-0">
              <col class="col-1">
              <col class="col-2">
              <col class="col-3">
              <col class="col-4">
            </colgroup>
            <thead>
              <tr>
                <th data-sort="name" data-col="0" aria-sort="none"><span class="th-label">Character <span class="sort-indicator"></span></span><span class="col-resizer" data-resize="0" title="Drag to resize column; double-click to reset"></span></th>
                <th data-sort="artist" data-col="1" aria-sort="none"><span class="th-label">Creator <span class="sort-indicator"></span></span><span class="col-resizer" data-resize="1" title="Drag to resize column; double-click to reset"></span></th>
                <th data-sort="base" data-col="2" aria-sort="none"><span class="th-label">Base Model <span class="sort-indicator"></span></span><span class="col-resizer" data-resize="2" title="Drag to resize column; double-click to reset"></span></th>
                <th data-sort="published" data-col="3" aria-sort="none"><span class="th-label">Publication Date <span class="sort-indicator"></span></span><span class="col-resizer" data-resize="3" title="Drag to resize column; double-click to reset"></span></th>
                <th data-sort="size" data-col="4" aria-sort="none"><span class="th-label">Largest Safetensors (MB) <span class="sort-indicator"></span></span><span class="col-resizer" data-resize="4" title="Drag to resize column; double-click to reset"></span></th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </details>`;
    })
    .join("");

  const bodyHtml = `
<datalist id="franchise-catalog-list">${datalistOptions}</datalist>

<section class="lib-head">
  <div>
    <h1>Library Catalog</h1>
    <div class="lib-summary tabular-nums">
      ${stats.totalCharacters} LoRAs · ${stats.totalFranchises} Franchises · ${stats.totalWithWeights} With Weights · ${
        settings.downloadModelFiles ? "Weights ON" : "Metadata + Previews"
      }${settings.proxyConfigured ? " · Proxy Active" : ""}${settings.apiKeyConfigured ? " · API Key Saved" : ""}
    </div>
  </div>
  <div class="lib-head-actions">
    <a class="btn" href="/manage#settings">Health Check &amp; Settings</a>
    <a class="btn" href="/downloads">Download Center</a>
  </div>
</section>

<div id="global-status" class="status-banner" role="status" style="margin-bottom:16px;"></div>

<section class="card workbench" aria-label="Add or import LoRA">
  <div class="tab-bar" role="tablist">
    <button type="button" class="tab-btn active" role="tab" data-tab="url" onclick="switchWorkbenchTab('url')">Civitai URL</button>
    <button type="button" class="tab-btn" role="tab" data-tab="upload" onclick="switchWorkbenchTab('upload')">Upload Folder / ZIP</button>
    <button type="button" class="tab-btn" role="tab" data-tab="json" onclick="switchWorkbenchTab('json')">Paste Civitai JSON</button>
  </div>

  <!-- TAB 1: Civitai URL -->
  <div id="tab-url" class="tab-panel">
    <form id="url-add-form">
      <div class="form-grid">
        <div>
          <label class="field-label" for="url-input">Civitai Model URL</label>
          <input type="url" id="url-input" placeholder="https://civitai.com/models/..." required>
        </div>
        <div>
          <label class="field-label" for="url-anime">Franchise / Source</label>
          <input type="text" id="url-anime" list="franchise-catalog-list" placeholder="e.g. Genshin Impact" required>
        </div>
        <div>
          <label class="field-label" for="url-type">Franchise Type (if new)</label>
          <select id="url-type">${typeOptions}</select>
        </div>
        <div>
          <label class="field-label" for="url-char">Character Name (optional)</label>
          <input type="text" id="url-char" placeholder="Auto-detect from title">
        </div>
        <div>
          <button type="submit" class="btn btn-primary" id="url-submit-btn" style="width:100%;">Add from Civitai</button>
        </div>
      </div>
      <div class="url-subbar">
        <label class="inline-pref-toggle">
          <input type="checkbox" id="url-open-details-pref" ${settings.openDetailsAfterDownload ? "checked" : ""}>
          <span>Open LoRA details page automatically after download</span>
        </label>
        <span id="url-autofill-hint" class="autofill-hint" role="status"></span>
      </div>
    </form>
    <div id="url-job-box" class="job-progress-box" hidden>
      <div style="display:flex;justify-content:space-between;gap:12px;align-items:center;">
        <strong id="url-job-title">Starting...</strong>
        <span id="url-job-badge" class="small-meta"></span>
      </div>
      <div id="url-job-msg" class="small-meta" style="margin-top:4px;"></div>
      <div class="progress-track"><div id="url-job-fill" class="progress-fill"></div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
        <span id="url-job-metrics" class="small-meta tabular-nums"></span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <a class="btn btn-sm btn-primary" id="url-job-open-link" href="#" hidden>Open LoRA Page</a>
          <button type="button" class="btn btn-sm" id="url-pause-btn" hidden>Pause</button>
          <button type="button" class="btn btn-sm" id="url-resume-btn" hidden>Resume</button>
          <button type="button" class="btn btn-sm btn-danger" id="url-cancel-btn" hidden>Cancel</button>
        </div>
      </div>
    </div>
    <div id="url-region-hint" class="region-hint" hidden>
      <strong>Civitai blocked requests from this cloud server's region (HTTP 451).</strong>
      <div style="margin-top:4px;">Your local Civitai downloads still work because your computer is in a different region. Bring LoRAs into this workspace using either alternative below or set an outbound Proxy URL in Settings.</div>
      <div class="region-hint-actions">
        <button type="button" class="btn btn-sm btn-primary" onclick="switchWorkbenchTab('upload')">Upload Folder / ZIP</button>
        <button type="button" class="btn btn-sm" onclick="switchWorkbenchTab('json')">Paste Civitai JSON</button>
        <a class="btn btn-sm" href="/manage#settings">Configure Proxy URL</a>
      </div>
    </div>
  </div>

  <!-- TAB 2: Upload Folder / ZIP -->
  <div id="tab-upload" class="tab-panel" hidden>
    <form id="upload-archive-form">
      <div class="form-grid">
        <div>
          <label class="field-label" for="upload-anime">Target Franchise / Source</label>
          <input type="text" id="upload-anime" list="franchise-catalog-list" placeholder="e.g. Fate Series" required>
        </div>
        <div>
          <label class="field-label" for="upload-type">Franchise Type (if new)</label>
          <select id="upload-type">${typeOptions}</select>
        </div>
        <div>
          <label class="field-label" for="upload-char">Display Name (optional)</label>
          <input type="text" id="upload-char" placeholder="Defaults to archive/file name">
        </div>
      </div>
      <div class="upload-zones">
        <div class="upload-box">
          <strong>Option A — Upload a .zip Archive</strong>
          <span class="small-meta">Select a zipped Civitai archive or model bundle (max 150 MB).</span>
          <input type="file" id="upload-zip-input" accept=".zip,application/zip">
        </div>
        <div class="upload-box">
          <strong>Option B — Upload a Local LoRA Folder</strong>
          <span class="small-meta">Pick a folder containing <code>Metadata.json</code> or <code>.safetensors</code> + preview images.</span>
          <input type="file" id="upload-folder-input" webkitdirectory directory multiple>
        </div>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
        <button type="submit" class="btn btn-primary" id="upload-submit-btn">Upload &amp; Add to Library</button>
        <span id="upload-file-summary" class="small-meta">No files selected yet.</span>
      </div>
    </form>
  </div>

  <!-- TAB 3: Paste Civitai JSON -->
  <div id="tab-json" class="tab-panel" hidden>
    <form id="json-import-form">
      <div class="form-grid" style="margin-bottom:12px;">
        <div>
          <label class="field-label" for="json-anime">Target Franchise / Source</label>
          <input type="text" id="json-anime" list="franchise-catalog-list" placeholder="e.g. Blue Archive" required>
        </div>
        <div>
          <label class="field-label" for="json-type">Franchise Type (if new)</label>
          <select id="json-type">${typeOptions}</select>
        </div>
        <div>
          <label class="field-label" for="json-char">Display Name (optional)</label>
          <input type="text" id="json-char" placeholder="Auto-detect from JSON">
        </div>
      </div>
      <label class="field-label" for="json-text">Civitai Model / Version JSON or Metadata.json</label>
      <textarea id="json-text" rows="5" style="width:100%;font-family:var(--font-mono);font-size:12px;" placeholder="Open https://civitai.com/api/v1/models/&lt;ID&gt; on your PC browser, copy all JSON, and paste it here..." required></textarea>
      <div style="display:flex;gap:10px;align-items:center;margin-top:10px;flex-wrap:wrap;">
        <button type="submit" class="btn btn-primary" id="json-submit-btn">Import from JSON</button>
        <span class="small-meta">Creates a full LoRA page immediately even when direct Civitai downloads are region-blocked.</span>
      </div>
    </form>
  </div>
</section>

<details class="card search-section" id="civitai-search-section">
  <summary>
    <span>Search Civitai Models</span>
    <span class="small-meta">Expand to query Civitai API directly (uses Proxy URL if set)</span>
  </summary>
  <form id="search-form" style="margin-top:14px;">
    <div class="form-grid">
      <div>
        <label class="field-label" for="search-query">Search Query</label>
        <input type="search" id="search-query" placeholder="Character, style, tag...">
      </div>
      <div>
        <label class="field-label" for="search-type">Model Type</label>
        <select id="search-type">
          <option value="LORA" selected>LoRA</option>
          <option value="LoCon">LyCORIS / LoCon</option>
          <option value="Checkpoint">Checkpoint</option>
          <option value="TextualInversion">Embedding</option>
          <option value="All">All Types</option>
        </select>
      </div>
      <div>
        <label class="field-label" for="search-base">Base Model</label>
        <select id="search-base">
          <option value="">Any Base Model</option>
          <option value="Illustrious">Illustrious</option>
          <option value="NoobAI">NoobAI</option>
          <option value="Pony">Pony</option>
          <option value="SDXL 1.0">SDXL 1.0</option>
          <option value="SD 1.5">SD 1.5</option>
          <option value="Flux.1 D">Flux.1 D</option>
        </select>
      </div>
      <div>
        <label class="field-label" for="search-sort">Sort Deep Pool By</label>
        <select id="search-sort">
          <option value="relevance" selected>Best Match (All Words First)</option>
          <option value="downloads">Most Downloaded</option>
          <option value="likes">Most Liked</option>
          <option value="rating">Highest Rated</option>
          <option value="images">Most Preview Images</option>
          <option value="newest">Newest</option>
        </select>
      </div>
      <div>
        <button type="submit" class="btn btn-primary" id="search-btn" style="width:100%;">Deep Search (Up to 1,000)</button>
      </div>
    </div>
    <div class="search-filters">
      <div class="autocomplete-wrap">
        <label class="field-label" for="search-creator">Creator Username</label>
        <input
          type="text"
          id="search-creator"
          placeholder="Optional (type for suggestions)"
          autocomplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="false"
          aria-controls="search-creator-listbox"
          aria-haspopup="listbox"
        >
        <div id="search-creator-listbox" class="autocomplete-menu" role="listbox" hidden></div>
      </div>
      <div>
        <label class="field-label" for="search-tag">Tag</label>
        <input type="text" id="search-tag" placeholder="Optional">
      </div>
    </div>
    <div class="search-checks">
      <label><input type="checkbox" id="search-gen"> Supports Generation</label>
      <label><input type="checkbox" id="search-early"> Early Access</label>
      <label><input type="checkbox" id="search-platform"> From Platform</label>
      <label><input type="checkbox" id="search-mature" ${settings.matureEnabled ? "checked" : ""}> 18+ Mature Content</label>
    </div>
    <div class="ml-bar" aria-label="Multilingual Search Settings">
      <label class="ml-toggle" title="Use AI to research authentic native names in the selected languages">
        <input type="checkbox" id="search-ml-enabled" ${settings.searchPreferences.multilingual_enabled ? "checked" : ""}>
        Multilingual AI Search
      </label>
      <div id="search-ml-langs" class="ml-langs${settings.searchPreferences.multilingual_enabled ? "" : " disabled"}">
        <label><input type="checkbox" class="search-lang-cb" id="search-lang-en" data-lang="en" ${settings.searchPreferences.languages.en ? "checked" : ""}> English</label>
        <label><input type="checkbox" class="search-lang-cb" id="search-lang-ja" data-lang="ja" ${settings.searchPreferences.languages.ja ? "checked" : ""}> Japanese</label>
        <label><input type="checkbox" class="search-lang-cb" id="search-lang-zh-hans" data-lang="zh_hans" ${settings.searchPreferences.languages.zh_hans ? "checked" : ""}> Chinese (Simplified)</label>
        <label><input type="checkbox" class="search-lang-cb" id="search-lang-zh-hant" data-lang="zh_hant" ${settings.searchPreferences.languages.zh_hant ? "checked" : ""}> Chinese (Traditional)</label>
        <button type="button" class="btn btn-sm ml-select-all-btn" id="search-lang-select-all">Select All</button>
      </div>
    </div>
  </form>
  <div id="search-ml-feedback" class="ml-feedback" hidden></div>
  <div id="search-status" class="status-banner" style="margin-top:12px;"></div>
  <div id="search-batch-bar" class="search-batch-bar" hidden>
    <div class="search-batch-group">
      <span id="search-selected-count" class="search-batch-count tabular-nums">0 selected</span>
      <button type="button" class="btn btn-sm" id="search-select-page-btn">Select All (Page)</button>
      <button type="button" class="btn btn-sm" id="search-clear-sel-btn" disabled>Clear Selection</button>
    </div>
    <div class="search-batch-group">
      <input type="text" id="search-batch-fallback-anime" class="search-batch-fallback" list="franchise-catalog-list" placeholder="Fallback franchise (if needed)">
      <button type="button" class="btn btn-sm btn-primary" id="search-download-selected-btn" disabled>Download Selected</button>
    </div>
  </div>
  <div id="search-batch-unresolved" class="search-batch-unresolved" hidden></div>
  <div id="search-batch-progress" class="search-batch-progress" hidden></div>
  <div id="search-categories" class="search-categories" hidden></div>
  <div id="search-results" class="search-results"></div>
  <div id="search-pagination" class="search-pagination" hidden>
    <div id="search-page-summary" class="small-meta tabular-nums"></div>
    <div class="search-page-controls">
      <button type="button" class="btn btn-sm" id="search-prev-btn">Previous 60</button>
      <span id="search-page-indicator" class="small-meta tabular-nums"></span>
      <button type="button" class="btn btn-sm" id="search-next-btn">Next 60</button>
      <button type="button" class="btn btn-sm" id="search-more-btn" hidden>Fetch Next 1,000</button>
    </div>
  </div>
</details>

<section aria-label="Library entries">
  <div class="catalog-toolbar">
    <input type="search" id="catalog-filter" placeholder="Filter by character, franchise, creator, trigger word, or tag...">
    <select id="catalog-type-filter">
      <option value="">All Franchise Types</option>
      ${typeOptions}
    </select>
    <select id="catalog-weights-filter">
      <option value="">All Entries</option>
      <option value="1">With .safetensors</option>
      <option value="0">Metadata Only</option>
    </select>
    <button type="button" class="btn btn-sm" id="toggle-all-btn">Expand All</button>
  </div>
  <div id="catalog-container">
    ${franchises.length > 0 ? franchisesHtml : emptyStateHtml}
    ${
      franchises.length > 0
        ? `<div id="catalog-empty-filter" class="card-subtle muted" hidden style="text-align:center;padding:24px;">No LoRAs in your library match the current filter.</div>`
        : ""
    }
  </div>
</section>

<div id="hover-preview"><img id="hover-preview-img" src="" referrerpolicy="no-referrer" alt=""></div>
`;

  const extraScripts = `<script>
const LIBRARY_SETTINGS = ${safeJsonForHtml(settings)};
const FRANCHISE_CATALOG = ${safeJsonForHtml(franchiseCatalog)};
const LIBRARY_MODEL_IDS = new Set(${safeJsonForHtml(data.libraryModelIds)}.map(String));
const KNOWN_CREATORS = new Set(${safeJsonForHtml(data.libraryCreators)}.map(String));
const FRANCHISE_TYPE_LIST = ${safeJsonForHtml(FRANCHISE_TYPES)};
const $ = id => document.getElementById(id);

function setBanner(id, message, tone = '') {
  const el = $(id);
  if (!el) return;
  el.textContent = message || '';
  el.className = 'status-banner' + (tone ? ' ' + tone : '');
}

function setBannerWithOpenLink(id, message, linkHref, linkLabel, tone = 'success') {
  const el = $(id);
  if (!el) return;
  el.className = 'status-banner' + (tone ? ' ' + tone : '');
  const textNode = document.createTextNode(message + ' ');
  const a = document.createElement('a');
  a.className = 'btn btn-sm btn-primary';
  a.href = linkHref;
  a.textContent = linkLabel || 'Open LoRA Page';
  a.style.marginLeft = '8px';
  el.replaceChildren(textNode, a);
}

function isRegionBlockedMessage(msg) {
  const s = String(msg || '');
  return s.includes('451') || s.includes('REGION_BLOCKED');
}

function switchWorkbenchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.hidden = panel.id !== 'tab-' + tabName;
  });
}

// Post-download navigation preference (default: false -> keep user in Search)
let openDetailsAfterDownload = Boolean(LIBRARY_SETTINGS.openDetailsAfterDownload);
const urlOpenPrefCb = $('url-open-details-pref');
if (urlOpenPrefCb) {
  urlOpenPrefCb.checked = openDetailsAfterDownload;
  urlOpenPrefCb.addEventListener('change', async () => {
    const nextVal = Boolean(urlOpenPrefCb.checked);
    openDetailsAfterDownload = nextVal;
    try {
      await fetch('/download-preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ open_details_after_download: nextVal })
      });
    } catch {
      // non-fatal preference sync error
    }
  });
}

// Auto-fill franchise type if franchise matches catalog
function syncFranchiseType(inputId, selectId) {
  const inp = $(inputId), sel = $(selectId);
  if (!inp || !sel) return;
  inp.addEventListener('input', () => {
    const val = inp.value.trim().toLowerCase();
    const match = FRANCHISE_CATALOG.find(item =>
      item.name.toLowerCase() === val || (item.aliases || []).some(a => a.toLowerCase() === val)
    );
    if (match) sel.value = match.type;
  });
}
syncFranchiseType('url-anime', 'url-type');
syncFranchiseType('upload-anime', 'upload-type');
syncFranchiseType('json-anime', 'json-type');

// URL Download tab auto-population using shared Civitai metadata recognizer
let isApplyingAutoMeta = false;
let lastResolvedUrlKey = '';
let urlResolveTimer = null;
let urlResolveSeq = 0;
const urlFieldAuto = { anime: false, type: false, char: false };

function setAutofillHint(text, tone = '') {
  const el = $('url-autofill-hint');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'autofill-hint' + (tone ? ' ' + tone : '');
}

$('url-anime')?.addEventListener('input', () => {
  if (!isApplyingAutoMeta) urlFieldAuto.anime = false;
});
$('url-type')?.addEventListener('change', () => {
  if (!isApplyingAutoMeta) urlFieldAuto.type = false;
});
$('url-char')?.addEventListener('input', () => {
  if (!isApplyingAutoMeta) urlFieldAuto.char = false;
});

function extractCivitaiUrlKey(raw) {
  const m = String(raw || '').trim().match(/^https:\\/\\/(?:www\\.)?civitai\\.(?:com|red)\\/models\\/(\\d+)(?:[^#\\s]*)/i);
  if (!m) return '';
  try {
    const u = new URL(String(raw).trim());
    return m[1] + ':' + (u.searchParams.get('modelVersionId') || '');
  } catch {
    return m[1];
  }
}

async function autoPopulateUrlMetadata(rawUrl, preloadedModel = null) {
  const url = String(rawUrl || '').trim();
  const urlKey = extractCivitaiUrlKey(url);
  if (!urlKey) {
    lastResolvedUrlKey = '';
    setAutofillHint('');
    return;
  }
  if (!preloadedModel && urlKey === lastResolvedUrlKey) return;

  const isNewUrl = urlKey !== lastResolvedUrlKey;
  lastResolvedUrlKey = urlKey;
  const seq = ++urlResolveSeq;

  setAutofillHint(preloadedModel ? 'Detecting metadata...' : 'Recognizing Civitai model metadata...');
  try {
    const res = await fetch('/resolve-civitai-metadata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        model: preloadedModel || undefined,
        fetch_remote: !preloadedModel
      })
    });
    const data = await res.json();
    if (seq !== urlResolveSeq) return;
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not inspect URL metadata.');

    if (data.creator) KNOWN_CREATORS.add(String(data.creator));

    isApplyingAutoMeta = true;
    try {
      const animeEl = $('url-anime');
      const typeEl = $('url-type');
      const charEl = $('url-char');

      const canOverwriteAnime = !animeEl.value.trim() || (isNewUrl && urlFieldAuto.anime);
      const canOverwriteType = isNewUrl && (urlFieldAuto.type || urlFieldAuto.anime || canOverwriteAnime);
      const canOverwriteChar = !charEl.value.trim() || (isNewUrl && urlFieldAuto.char);

      if (canOverwriteAnime) {
        if (data.franchise) {
          animeEl.value = data.franchise;
          urlFieldAuto.anime = true;
        } else if (isNewUrl && urlFieldAuto.anime) {
          animeEl.value = '';
          urlFieldAuto.anime = false;
        }
      }

      if (canOverwriteType && data.franchise_type) {
        if ([...typeEl.options].some(o => o.value === data.franchise_type)) {
          typeEl.value = data.franchise_type;
          urlFieldAuto.type = true;
        }
      }

      if (canOverwriteChar) {
        if (data.character_name) {
          charEl.value = data.character_name;
          urlFieldAuto.char = true;
        } else if (isNewUrl && urlFieldAuto.char) {
          charEl.value = '';
          urlFieldAuto.char = false;
        }
      }
    } finally {
      isApplyingAutoMeta = false;
    }

    if (data.already_in_library) {
      LIBRARY_MODEL_IDS.add(String(data.model_id || ''));
      setAutofillHint('Already in library under ' + data.already_in_library.franchise + '.', 'warning');
    } else if (data.already_queued_job) {
      setAutofillHint('Already queued/active in Download Center.', 'warning');
    } else if (data.franchise || data.character_name) {
      const summary = [
        data.character_name || data.model_name,
        data.franchise ? data.franchise + ' (' + data.franchise_type + ')' : null
      ].filter(Boolean).join(' · ');
      setAutofillHint('Auto-filled: ' + summary);
    } else if (data.warning) {
      setAutofillHint('Could not auto-fetch Civitai metadata; enter franchise manually.', 'warning');
    } else {
      setAutofillHint('Model recognized; enter franchise/source if needed.');
    }
  } catch (err) {
    if (seq === urlResolveSeq) {
      setAutofillHint(err.message || 'Metadata lookup unavailable; fields remain editable.', 'warning');
    }
  }
}

$('url-input')?.addEventListener('input', () => {
  clearTimeout(urlResolveTimer);
  const val = $('url-input').value.trim();
  urlResolveTimer = setTimeout(() => autoPopulateUrlMetadata(val), 320);
});
$('url-input')?.addEventListener('change', () => {
  clearTimeout(urlResolveTimer);
  autoPopulateUrlMetadata($('url-input').value.trim());
});
$('url-input')?.addEventListener('paste', () => {
  clearTimeout(urlResolveTimer);
  urlResolveTimer = setTimeout(() => autoPopulateUrlMetadata($('url-input').value.trim()), 40);
});

// Tab 1: Civitai URL Download Job
let activeUrlJobId = null;
let urlPollTimer = null;

function formatBytes(v) {
  const n = Number(v || 0);
  if (n < 1024) return n + ' B';
  const units = ['KB', 'MB', 'GB'];
  let s = n / 1024, i = 0;
  while (s >= 1024 && i < units.length - 1) { s /= 1024; i++; }
  return s.toFixed(1) + ' ' + units[i];
}

async function pollUrlJob() {
  if (!activeUrlJobId) return;
  try {
    const res = await fetch('/download-status?job_id=' + encodeURIComponent(activeUrlJobId), { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not read download status.');
    const job = data.job;
    $('url-job-box').hidden = false;
    $('url-job-title').textContent = job.model_name || 'Civitai Import';
    $('url-job-badge').textContent = String(job.status || '').replaceAll('_', ' ');
    $('url-job-msg').textContent = job.error || job.message || '';
    const openLink = $('url-job-open-link');
    if (openLink) {
      if (job.result?.url) {
        openLink.href = job.result.url;
        openLink.hidden = false;
      } else {
        openLink.hidden = true;
      }
    }
    const pct = job.asset_progress_percent ?? job.progress_percent;
    const fill = $('url-job-fill');
    if (pct == null && ['queued', 'running'].includes(job.status)) {
      fill.classList.add('indeterminate');
    } else {
      fill.classList.remove('indeterminate');
      fill.style.width = Math.max(0, Math.min(100, Number(pct || 0))) + '%';
    }
    const bits = [];
    if (job.asset_name) bits.push(job.asset_name);
    if (job.downloaded_bytes != null) bits.push(formatBytes(job.downloaded_bytes) + (job.total_bytes ? ' / ' + formatBytes(job.total_bytes) : ''));
    if (job.speed_bytes_per_second > 0) bits.push(formatBytes(job.speed_bytes_per_second) + '/s');
    $('url-job-metrics').textContent = bits.join(' · ');

    $('url-pause-btn').hidden = !job.can_pause;
    $('url-resume-btn').hidden = !job.can_resume;
    $('url-cancel-btn').hidden = !job.can_cancel;

    if (['queued', 'running', 'paused', 'cancelling'].includes(job.status)) {
      urlPollTimer = setTimeout(pollUrlJob, 900);
      return;
    }

    $('url-submit-btn').disabled = false;
    if (job.status === 'completed' || job.status === 'completed_with_errors') {
      const targetUrl = job.result?.url || '/downloads/index.html';
      if (job.civitai_model_id) {
        LIBRARY_MODEL_IDS.add(String(job.civitai_model_id));
        if (typeof searchItemsCache !== 'undefined' && Array.isArray(searchItemsCache) && searchItemsCache.length) {
          for (const it of searchItemsCache) {
            if (String(it.id) === String(job.civitai_model_id)) {
              it.inLibrary = true;
            }
          }
          renderSearchResults();
        }
      }
      const shouldAutoOpen = Boolean($('url-open-details-pref')?.checked ?? openDetailsAfterDownload);
      if (shouldAutoOpen) {
        setBanner('global-status', 'Added "' + (job.result?.model || 'LoRA') + '" to ' + (job.result?.anime || 'library') + '. Opening page...', 'success');
        setTimeout(() => { window.location.href = targetUrl; }, 650);
      } else {
        setBannerWithOpenLink(
          'global-status',
          'Added "' + (job.result?.model || 'LoRA') + '" to ' + (job.result?.anime || 'library') + '.',
          targetUrl,
          'Open LoRA Page',
          'success'
        );
      }
    } else if (job.status === 'failed') {
      if (isRegionBlockedMessage(job.error)) {
        $('url-region-hint').hidden = false;
      }
      setBanner('global-status', job.error || 'Download failed.', 'error');
    }
  } catch (err) {
    setBanner('global-status', err.message, 'error');
    $('url-submit-btn').disabled = false;
  }
}

$('url-add-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('url-region-hint').hidden = true;
  const openLink = $('url-job-open-link');
  if (openLink) openLink.hidden = true;
  setBanner('global-status', '');
  const url = $('url-input').value.trim();
  const anime = $('url-anime').value.trim();
  const franchise_type = $('url-type').value;
  const character_name = $('url-char').value.trim() || null;
  $('url-submit-btn').disabled = true;
  try {
    const res = await fetch('/start-download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, anime, franchise_type, character_name })
    });
    const payload = await res.json();
    if (!res.ok || !payload.success) throw new Error(payload.error || 'Could not start download.');
    activeUrlJobId = payload.job_id;
    clearTimeout(urlPollTimer);
    pollUrlJob();
  } catch (err) {
    $('url-submit-btn').disabled = false;
    if (isRegionBlockedMessage(err.message)) $('url-region-hint').hidden = false;
    setBanner('global-status', err.message, 'error');
  }
});

async function controlUrlJob(action) {
  if (!activeUrlJobId) return;
  try {
    await fetch('/download-control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ job_id: activeUrlJobId, action })
    });
    pollUrlJob();
  } catch (err) {
    setBanner('global-status', err.message, 'error');
  }
}
$('url-pause-btn').addEventListener('click', () => controlUrlJob('pause'));
$('url-resume-btn').addEventListener('click', () => controlUrlJob('resume'));
$('url-cancel-btn').addEventListener('click', () => controlUrlJob('cancel'));

// Tab 2: Upload Folder / ZIP
function updateUploadSummary() {
  const z = $('upload-zip-input').files;
  const f = $('upload-folder-input').files;
  if (z && z.length > 0) {
    $('upload-file-summary').textContent = 'ZIP selected: ' + z[0].name + ' (' + formatBytes(z[0].size) + ')';
  } else if (f && f.length > 0) {
    $('upload-file-summary').textContent = 'Folder selected: ' + f.length + ' file(s)';
  } else {
    $('upload-file-summary').textContent = 'No files selected yet.';
  }
}
$('upload-zip-input').addEventListener('change', () => {
  if ($('upload-zip-input').files.length) $('upload-folder-input').value = '';
  updateUploadSummary();
});
$('upload-folder-input').addEventListener('change', () => {
  if ($('upload-folder-input').files.length) $('upload-zip-input').value = '';
  updateUploadSummary();
});

$('upload-archive-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const anime = $('upload-anime').value.trim();
  const franchise_type = $('upload-type').value;
  const character_name = $('upload-char').value.trim();
  const zipFiles = $('upload-zip-input').files;
  const dirFiles = $('upload-folder-input').files;
  const chosen = (zipFiles && zipFiles.length > 0) ? [...zipFiles] : [...(dirFiles || [])];

  if (!chosen.length) {
    setBanner('global-status', 'Choose a .zip archive or local LoRA folder first.', 'error');
    return;
  }

  const fd = new FormData();
  fd.append('anime', anime);
  fd.append('franchise_type', franchise_type);
  if (character_name) fd.append('character_name', character_name);
  const relPaths = [];
  for (const file of chosen) {
    fd.append('files', file, file.name);
    relPaths.push(file.webkitRelativePath || file.name);
  }
  fd.append('relative_paths', JSON.stringify(relPaths));

  $('upload-submit-btn').disabled = true;
  setBanner('global-status', 'Uploading and registering archive...');
  try {
    const res = await fetch('/upload-archive', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Upload failed.');
    setBanner('global-status', 'Uploaded "' + data.name + '" to ' + data.franchise + '. Opening page...', 'success');
    setTimeout(() => { window.location.href = data.url; }, 550);
  } catch (err) {
    setBanner('global-status', err.message, 'error');
    $('upload-submit-btn').disabled = false;
  }
});

// Tab 3: Paste Civitai JSON
$('json-import-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const json_text = $('json-text').value.trim();
  const anime = $('json-anime').value.trim();
  const franchise_type = $('json-type').value;
  const character_name = $('json-char').value.trim() || null;

  $('json-submit-btn').disabled = true;
  setBanner('global-status', 'Parsing Civitai JSON and creating LoRA page...');
  try {
    const res = await fetch('/import-json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ json_text, anime, franchise_type, character_name })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'JSON import failed.');
    const note = data.warning ? ' (' + data.warning + ')' : '';
    setBanner('global-status', 'Imported "' + data.name + '" into ' + data.franchise + note + '. Opening page...', 'success');
    setTimeout(() => { window.location.href = data.url; }, 650);
  } catch (err) {
    setBanner('global-status', err.message, 'error');
    $('json-submit-btn').disabled = false;
  }
});

// Maintenance helper
window.runMaintenance = async function(action, entryIds) {
  setBanner('global-status', action === 'check' ? 'Starting health check...' : 'Starting library repair/update...');
  try {
    const res = await fetch('/library-maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, entry_ids: entryIds })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not queue maintenance job.');
    setBanner('global-status', 'Maintenance job queued (' + data.job_id + '). Monitor progress in Download Center.', 'success');
  } catch (err) {
    setBanner('global-status', err.message, 'error');
  }
};

// Civitai Deep Search (fetch up to 1,000 -> multi-word & multilingual match & categorize -> show 60 per page)
const SEARCH_PAGE_SIZE = 60;
const SEARCH_LANG_LABELS = {
  en: 'English',
  ja: 'Japanese',
  zh_hans: 'Chinese (Simplified)',
  zh_hant: 'Chinese (Traditional)'
};
const SEARCH_LANG_SHORT = {
  en: 'EN',
  ja: 'JA',
  zh_hans: 'ZH-S',
  zh_hant: 'ZH-T'
};
let searchNextCursor = null;
let searchItemsCache = [];
let searchQueryTokens = [];
let lastMultilingualMeta = null;
let activeCategoryMatch = 'ALL_WORDS';
let activeCategoryLang = 'ALL';
let activeCategoryBase = 'ALL';
let activeCategoryType = 'ALL';
let activeCategoryTag = 'ALL';
let currentSearchPage = 1;
let currentPageSearchItems = [];
const selectedSearchModels = new Map();
const trackedBatchJobs = new Map();
let batchPollTimer = null;

function getSearchItemKey(item) {
  if (!item) return '';
  if (item.id !== undefined && item.id !== null && String(item.id).trim() !== '') {
    return String(item.id).trim();
  }
  return String(item.url || '').trim();
}

function updateSearchBatchBar() {
  const bar = $('search-batch-bar');
  if (!bar) return;
  const totalSelected = selectedSearchModels.size;
  const onPageCount = currentPageSearchItems.filter(it => selectedSearchModels.has(getSearchItemKey(it))).length;
  bar.hidden = searchItemsCache.length === 0 && totalSelected === 0;
  const countEl = $('search-selected-count');
  if (countEl) {
    countEl.textContent = totalSelected + ' selected' + (onPageCount > 0 ? ' (' + onPageCount + ' on page)' : '');
  }
  const clearBtn = $('search-clear-sel-btn');
  if (clearBtn) clearBtn.disabled = totalSelected === 0;
  const dlBtn = $('search-download-selected-btn');
  if (dlBtn) {
    dlBtn.disabled = totalSelected === 0;
    dlBtn.textContent = totalSelected > 0 ? 'Download Selected (' + totalSelected + ')' : 'Download Selected';
  }
  const pageBtn = $('search-select-page-btn');
  if (pageBtn) {
    pageBtn.disabled = currentPageSearchItems.length === 0;
    const allPageSelected = currentPageSearchItems.length > 0 && onPageCount === currentPageSearchItems.length;
    pageBtn.textContent = allPageSelected ? 'Deselect Page' : 'Select All (Page)';
  }
}

function readSelectedLanguageMap() {
  return {
    en: Boolean($('search-lang-en')?.checked),
    ja: Boolean($('search-lang-ja')?.checked),
    zh_hans: Boolean($('search-lang-zh-hans')?.checked),
    zh_hant: Boolean($('search-lang-zh-hant')?.checked)
  };
}

function getSelectedLanguageLabels(langsMap) {
  return ['en', 'ja', 'zh_hans', 'zh_hant']
    .filter(code => Boolean(langsMap[code]))
    .map(code => SEARCH_LANG_LABELS[code]);
}

function syncMultilingualUiState() {
  const enabled = Boolean($('search-ml-enabled')?.checked);
  const wrap = $('search-ml-langs');
  if (wrap) wrap.classList.toggle('disabled', !enabled);
  const cbs = [...document.querySelectorAll('.search-lang-cb')];
  cbs.forEach(cb => { cb.disabled = !enabled; });
  const allBtn = $('search-lang-select-all');
  if (allBtn) {
    allBtn.disabled = !enabled;
    const allChecked = cbs.every(cb => cb.checked);
    allBtn.textContent = allChecked ? 'Clear All' : 'Select All';
  }
}

async function persistSearchPreferences() {
  syncMultilingualUiState();
  try {
    await fetch('/search-preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        multilingual_enabled: Boolean($('search-ml-enabled')?.checked),
        languages: readSelectedLanguageMap()
      })
    });
  } catch {
    // non-fatal UI persistence failure
  }
}

syncMultilingualUiState();
$('search-ml-enabled')?.addEventListener('change', persistSearchPreferences);
document.querySelectorAll('.search-lang-cb').forEach(cb => {
  cb.addEventListener('change', persistSearchPreferences);
});
$('search-lang-select-all')?.addEventListener('click', () => {
  const cbs = [...document.querySelectorAll('.search-lang-cb')];
  const allChecked = cbs.every(cb => cb.checked);
  const nextState = !allChecked;
  cbs.forEach(cb => { cb.checked = nextState; });
  persistSearchPreferences();
});

function renderMultilingualFeedback(ml, isSearching, selectedLabels) {
  const box = $('search-ml-feedback');
  if (!box) return;
  if (isSearching) {
    box.hidden = false;
    const head = document.createElement('div');
    head.className = 'ml-feedback-head';
    const left = document.createElement('span');
    left.textContent = 'Searching: ' + (selectedLabels.join(' | ') || 'None');
    head.appendChild(left);
    box.replaceChildren(head);
    return;
  }

  if (!ml || !ml.enabled) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }

  const children = [];
  const head = document.createElement('div');
  head.className = 'ml-feedback-head';

  const searchingTxt = document.createElement('span');
  const activeNames = (ml.selectedLanguages || []).map(c => SEARCH_LANG_LABELS[c] || c);
  searchingTxt.textContent = 'Searching: ' + (activeNames.join(' | ') || 'None');
  head.appendChild(searchingTxt);

  if (ml.identifiedCharacter || ml.identifiedFranchise) {
    const idSpan = document.createElement('span');
    const parts = [ml.identifiedCharacter, ml.identifiedFranchise].filter(Boolean).join(' · ');
    const badge = ml.fromCache
      ? ' (Cached)'
      : ml.researchProvider === 'gemini_ai'
        ? ' (AI Verified)'
        : ' (Smart DB Lookup)';
    idSpan.textContent = 'Identified: ' + parts + badge;
    head.appendChild(idSpan);
  }
  children.push(head);

  if (Array.isArray(ml.languageBreakdown) && ml.languageBreakdown.length > 0) {
    const termsRow = document.createElement('div');
    termsRow.className = 'ml-terms-row';
    for (const lb of ml.languageBreakdown) {
      const chip = document.createElement('span');
      const hasTerms = Array.isArray(lb.queriesUsed) && lb.queriesUsed.length > 0;
      chip.className = 'ml-term-chip' + (!lb.verified && lb.code !== 'en' ? ' unverified' : '');
      const labelPrefix = (SEARCH_LANG_SHORT[lb.code] || lb.code) + ': ';
      if (hasTerms) {
        chip.textContent = labelPrefix + lb.queriesUsed.join(' / ');
      } else if (lb.verified && lb.officialName) {
        chip.textContent = labelPrefix + lb.officialName;
      } else {
        chip.textContent = labelPrefix + (lb.code === 'en' ? 'Original query' : 'Not matched');
      }
      termsRow.appendChild(chip);
    }
    children.push(termsRow);
  }

  if (ml.researchWarning) {
    const warnEl = document.createElement('div');
    warnEl.style.color = '#e6c989';
    warnEl.textContent = ml.researchWarning;
    children.push(warnEl);
  }

  if (Array.isArray(ml.warnings) && ml.warnings.length > 0) {
    const warnListEl = document.createElement('div');
    warnListEl.style.color = '#e6c989';
    warnListEl.textContent = ml.warnings.join(' · ');
    children.push(warnListEl);
  }

  if (Array.isArray(ml.sources) && ml.sources.length > 0) {
    const srcRow = document.createElement('div');
    srcRow.className = 'ml-sources';
    const lbl = document.createElement('span');
    lbl.textContent = 'Sources:';
    srcRow.appendChild(lbl);
    for (const s of ml.sources.slice(0, 4)) {
      if (typeof s.url === 'string' && (s.url.startsWith('https://') || s.url.startsWith('http://'))) {
        const a = document.createElement('a');
        a.href = s.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = s.title || s.url;
        srcRow.appendChild(a);
      } else if (s.title) {
        const span = document.createElement('span');
        span.textContent = s.title;
        srcRow.appendChild(span);
      }
    }
    children.push(srcRow);
  }

  box.replaceChildren(...children);
  box.hidden = false;
}

function formatCompactCount(val) {
  const n = Number(val || 0);
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
  return String(n);
}

function getItemBaseModels(item) {
  const list = Array.isArray(item.baseModels) && item.baseModels.length
    ? item.baseModels
    : (item.baseModel ? [item.baseModel] : []);
  return list.map(v => String(v || '').trim()).filter(Boolean);
}

function getMatchScopedPool() {
  const useMatchFilter = searchQueryTokens.length >= 2 || (lastMultilingualMeta && lastMultilingualMeta.enabled);
  let pool = searchItemsCache;
  if (useMatchFilter && activeCategoryMatch !== 'ALL') {
    if (activeCategoryMatch === 'ALL_WORDS') {
      pool = pool.filter(item => Number(item.matchTier || 1) >= 3);
    } else if (activeCategoryMatch === 'MULTI_WORDS') {
      pool = pool.filter(item => Number(item.matchTier || 1) >= 2);
    }
  }
  if (activeCategoryLang !== 'ALL') {
    pool = pool.filter(item =>
      Array.isArray(item.matchedLanguages) && item.matchedLanguages.includes(activeCategoryLang)
    );
  }
  return pool;
}

function getCategorizedSearchPool() {
  return getMatchScopedPool().filter(item => {
    if (activeCategoryBase !== 'ALL') {
      const bases = getItemBaseModels(item);
      if (!bases.includes(activeCategoryBase)) return false;
    }
    if (activeCategoryType !== 'ALL') {
      if (String(item.type || '') !== activeCategoryType) return false;
    }
    if (activeCategoryTag !== 'ALL') {
      const tags = Array.isArray(item.tags) ? item.tags.map(t => String(t).toLowerCase()) : [];
      if (!tags.includes(activeCategoryTag.toLowerCase())) return false;
    }
    return true;
  });
}

function sortSearchItems(items) {
  const sortMode = $('search-sort').value;
  const copy = [...items];
  if (sortMode === 'relevance') {
    copy.sort((a, b) => {
      const tierDiff = (b.matchTier || 1) - (a.matchTier || 1);
      if (tierDiff !== 0) return tierDiff;
      const relDiff = (b.relevanceScore || 0) - (a.relevanceScore || 0);
      if (relDiff !== 0) return relDiff;
      return (b.downloads || 0) - (a.downloads || 0);
    });
  } else if (sortMode === 'downloads') {
    copy.sort((a, b) => ((b.downloads || 0) - (a.downloads || 0)) || ((b.relevanceScore || 0) - (a.relevanceScore || 0)));
  } else if (sortMode === 'likes') {
    copy.sort((a, b) => ((b.likes || 0) - (a.likes || 0)) || ((b.relevanceScore || 0) - (a.relevanceScore || 0)));
  } else if (sortMode === 'rating') {
    copy.sort((a, b) => ((b.rating || 0) * Math.log10((b.ratingCount || 0) + 10)) - ((a.rating || 0) * Math.log10((a.ratingCount || 0) + 10)));
  } else if (sortMode === 'images') {
    copy.sort((a, b) => ((b.imagesCount || 0) - (a.imagesCount || 0)) || ((b.relevanceScore || 0) - (a.relevanceScore || 0)));
  } else if (sortMode === 'newest') {
    copy.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }
  return copy;
}

function renderSearchCategories() {
  const bar = $('search-categories');
  if (!searchItemsCache.length) {
    bar.hidden = true;
    bar.replaceChildren();
    return;
  }

  const scopedItems = getMatchScopedPool();
  const baseCounts = new Map();
  const typeCounts = new Map();
  const tagCounts = new Map();

  for (const item of scopedItems) {
    for (const base of new Set(getItemBaseModels(item))) {
      baseCounts.set(base, (baseCounts.get(base) || 0) + 1);
    }
    const t = String(item.type || 'Unknown');
    typeCounts.set(t, (typeCounts.get(t) || 0) + 1);
    for (const tag of new Set((item.tags || []).map(v => String(v || '').trim().toLowerCase()).filter(Boolean))) {
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
  }

  const makeChip = (label, count, active, onClick) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cat-btn' + (active ? ' active' : '');
    btn.textContent = label + ' (' + count + ')';
    btn.onclick = onClick;
    return btn;
  };

  const rows = [];

  // Query Match Precision row (when user enters 2+ meaningful words or multilingual exact matching is active)
  if (searchQueryTokens.length >= 2 || (lastMultilingualMeta && lastMultilingualMeta.enabled)) {
    const allWordsCount = searchItemsCache.filter(m => Number(m.matchTier || 1) >= 3).length;
    const multiWordsCount = searchItemsCache.filter(m => Number(m.matchTier || 1) >= 2).length;
    const matchRow = document.createElement('div');
    matchRow.className = 'cat-group';
    const matchLbl = document.createElement('span');
    matchLbl.className = 'cat-label';
    matchLbl.textContent = 'Query Match:';
    matchRow.appendChild(matchLbl);
    if (allWordsCount > 0) {
      matchRow.appendChild(makeChip('Exact / All Keywords', allWordsCount, activeCategoryMatch === 'ALL_WORDS', () => {
        activeCategoryMatch = 'ALL_WORDS';
        activeCategoryBase = 'ALL';
        activeCategoryType = 'ALL';
        activeCategoryTag = 'ALL';
        currentSearchPage = 1;
        renderSearchResults();
      }));
    }
    if (multiWordsCount > allWordsCount) {
      matchRow.appendChild(makeChip('2+ Keywords', multiWordsCount, activeCategoryMatch === 'MULTI_WORDS', () => {
        activeCategoryMatch = 'MULTI_WORDS';
        activeCategoryBase = 'ALL';
        activeCategoryType = 'ALL';
        activeCategoryTag = 'ALL';
        currentSearchPage = 1;
        renderSearchResults();
      }));
    }
    matchRow.appendChild(makeChip('All Fetched', searchItemsCache.length, activeCategoryMatch === 'ALL', () => {
      activeCategoryMatch = 'ALL';
      activeCategoryBase = 'ALL';
      activeCategoryType = 'ALL';
      activeCategoryTag = 'ALL';
      currentSearchPage = 1;
      renderSearchResults();
    }));
    rows.push(matchRow);
  }

  // Language discovery/match filter row (when multilingual search returned language tags)
  const langCounts = new Map();
  for (const item of searchItemsCache) {
    if (activeCategoryMatch === 'ALL_WORDS' && Number(item.matchTier || 1) < 3) continue;
    if (activeCategoryMatch === 'MULTI_WORDS' && Number(item.matchTier || 1) < 2) continue;
    for (const lc of new Set(Array.isArray(item.matchedLanguages) ? item.matchedLanguages : [])) {
      langCounts.set(lc, (langCounts.get(lc) || 0) + 1);
    }
  }
  if (langCounts.size > 0) {
    const langRow = document.createElement('div');
    langRow.className = 'cat-group';
    const langLbl = document.createElement('span');
    langLbl.className = 'cat-label';
    langLbl.textContent = 'Language:';
    langRow.appendChild(langLbl);
    const totalLangPool = searchItemsCache.filter(item => {
      if (activeCategoryMatch === 'ALL_WORDS') return Number(item.matchTier || 1) >= 3;
      if (activeCategoryMatch === 'MULTI_WORDS') return Number(item.matchTier || 1) >= 2;
      return true;
    }).length;
    langRow.appendChild(makeChip('All Languages', totalLangPool, activeCategoryLang === 'ALL', () => {
      activeCategoryLang = 'ALL';
      activeCategoryBase = 'ALL';
      activeCategoryType = 'ALL';
      activeCategoryTag = 'ALL';
      currentSearchPage = 1;
      renderSearchResults();
    }));
    for (const lc of ['en', 'ja', 'zh_hans', 'zh_hant']) {
      const cnt = langCounts.get(lc);
      if (!cnt) continue;
      langRow.appendChild(makeChip(SEARCH_LANG_LABELS[lc] || lc, cnt, activeCategoryLang === lc, () => {
        activeCategoryLang = lc;
        activeCategoryBase = 'ALL';
        activeCategoryType = 'ALL';
        activeCategoryTag = 'ALL';
        currentSearchPage = 1;
        renderSearchResults();
      }));
    }
    rows.push(langRow);
  }

  // Base Models row
  const baseRow = document.createElement('div');
  baseRow.className = 'cat-group';
  const baseLbl = document.createElement('span');
  baseLbl.className = 'cat-label';
  baseLbl.textContent = 'Base Model:';
  baseRow.appendChild(baseLbl);
  baseRow.appendChild(makeChip('All', scopedItems.length, activeCategoryBase === 'ALL', () => {
    activeCategoryBase = 'ALL';
    currentSearchPage = 1;
    renderSearchResults();
  }));
  const topBases = [...baseCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  for (const [base, count] of topBases) {
    baseRow.appendChild(makeChip(base, count, activeCategoryBase === base, () => {
      activeCategoryBase = base;
      currentSearchPage = 1;
      renderSearchResults();
    }));
  }
  rows.push(baseRow);

  // Types row (if more than 1 model type in pool)
  if (typeCounts.size > 1) {
    const typeRow = document.createElement('div');
    typeRow.className = 'cat-group';
    const typeLbl = document.createElement('span');
    typeLbl.className = 'cat-label';
    typeLbl.textContent = 'Type:';
    typeRow.appendChild(typeLbl);
    typeRow.appendChild(makeChip('All Types', scopedItems.length, activeCategoryType === 'ALL', () => {
      activeCategoryType = 'ALL';
      currentSearchPage = 1;
      renderSearchResults();
    }));
    for (const [t, count] of [...typeCounts.entries()].sort((a, b) => b[1] - a[1])) {
      typeRow.appendChild(makeChip(t, count, activeCategoryType === t, () => {
        activeCategoryType = t;
        currentSearchPage = 1;
        renderSearchResults();
      }));
    }
    rows.push(typeRow);
  }

  // Top Tags row
  const topTags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (topTags.length > 0) {
    const tagRow = document.createElement('div');
    tagRow.className = 'cat-group';
    const tagLbl = document.createElement('span');
    tagLbl.className = 'cat-label';
    tagLbl.textContent = 'Category Tags:';
    tagRow.appendChild(tagLbl);
    tagRow.appendChild(makeChip('All Tags', scopedItems.length, activeCategoryTag === 'ALL', () => {
      activeCategoryTag = 'ALL';
      currentSearchPage = 1;
      renderSearchResults();
    }));
    for (const [tag, count] of topTags) {
      tagRow.appendChild(makeChip(tag, count, activeCategoryTag === tag, () => {
        activeCategoryTag = tag;
        currentSearchPage = 1;
        renderSearchResults();
      }));
    }
    rows.push(tagRow);
  }

  bar.replaceChildren(...rows);
  bar.hidden = false;
}

function renderSearchResults() {
  renderSearchCategories();
  const container = $('search-results');
  const filteredPool = getCategorizedSearchPool();
  const sortedPool = sortSearchItems(filteredPool);
  const totalMatches = sortedPool.length;
  const totalPages = Math.max(1, Math.ceil(totalMatches / SEARCH_PAGE_SIZE));
  if (currentSearchPage > totalPages) currentSearchPage = totalPages;
  if (currentSearchPage < 1) currentSearchPage = 1;

  const startIdx = (currentSearchPage - 1) * SEARCH_PAGE_SIZE;
  const pageItems = sortedPool.slice(startIdx, startIdx + SEARCH_PAGE_SIZE);
  currentPageSearchItems = pageItems;

  container.replaceChildren(...pageItems.map(item => {
    const itemKey = getSearchItemKey(item);
    const isSelected = selectedSearchModels.has(itemKey);
    const isOwned = Boolean(item.inLibrary) || (itemKey && LIBRARY_MODEL_IDS.has(itemKey));
    if (item.creator && !['Unknown', 'Unknown Creator'].includes(item.creator)) {
      KNOWN_CREATORS.add(String(item.creator));
    }

    const card = document.createElement('article');
    card.className = 'result-card' + (isSelected ? ' is-selected' : '');
    card.dataset.modelKey = itemKey;

    if (item.preview) {
      const img = document.createElement('img');
      img.className = 'result-bg-img';
      img.src = item.preview;
      img.referrerPolicy = 'no-referrer';
      img.loading = 'lazy';
      img.alt = item.name || 'Model preview';
      img.onerror = () => {
        const altUrl = Array.isArray(item.previews) && item.previews.length > 1 ? item.previews[1] : null;
        if (altUrl && img.dataset.retried !== '1') {
          img.dataset.retried = '1';
          img.src = altUrl;
        } else {
          img.style.display = 'none';
        }
      };
      card.appendChild(img);
    } else {
      const noPrev = document.createElement('div');
      noPrev.className = 'result-no-preview';
      noPrev.textContent = 'No preview image';
      card.appendChild(noPrev);
    }

    const scrim = document.createElement('div');
    scrim.className = 'result-scrim';
    card.appendChild(scrim);

    const overlay = document.createElement('div');
    overlay.className = 'result-overlay';

    const topBadges = document.createElement('div');
    topBadges.className = 'result-top-badges';

    const selectPill = document.createElement('label');
    selectPill.className = 'result-select-pill';
    selectPill.title = 'Select for batch download';
    const selectCb = document.createElement('input');
    selectCb.type = 'checkbox';
    selectCb.className = 'result-select-cb';
    selectCb.checked = isSelected;
    selectCb.setAttribute('aria-label', 'Select ' + (item.name || 'model') + ' for batch download');
    selectCb.addEventListener('change', () => {
      if (selectCb.checked) {
        selectedSearchModels.set(itemKey, item);
        card.classList.add('is-selected');
      } else {
        selectedSearchModels.delete(itemKey);
        card.classList.remove('is-selected');
      }
      updateSearchBatchBar();
    });
    const selectTxt = document.createElement('span');
    selectTxt.textContent = 'Select';
    selectPill.append(selectCb, selectTxt);
    topBadges.appendChild(selectPill);

    const typeChip = document.createElement('span');
    typeChip.className = 'result-chip';
    typeChip.textContent = [item.type, item.baseModel].filter(Boolean).join(' · ');
    topBadges.appendChild(typeChip);
    if (isOwned) {
      const ownedChip = document.createElement('span');
      ownedChip.className = 'result-chip match';
      ownedChip.textContent = 'In Library';
      topBadges.appendChild(ownedChip);
    }
    if (Array.isArray(item.matchedLanguages) && item.matchedLanguages.length > 0) {
      const langChip = document.createElement('span');
      langChip.className = 'result-chip lang';
      langChip.textContent = item.matchedLanguages.map(c => SEARCH_LANG_SHORT[c] || c).join(' · ');
      topBadges.appendChild(langChip);
    }
    if (Number(item.totalCoreCount || 0) >= 2 && Number(item.matchedCoreCount || 0) > 0) {
      const matchChip = document.createElement('span');
      matchChip.className = 'result-chip' + (Number(item.matchTier || 1) >= 3 ? ' match' : '');
      matchChip.textContent = item.matchedCoreCount + '/' + item.totalCoreCount + ' words';
      topBadges.appendChild(matchChip);
    } else if (Number(item.matchTier || 1) >= 3 && item.exactPhraseMatch) {
      const exactChip = document.createElement('span');
      exactChip.className = 'result-chip match';
      exactChip.textContent = 'Exact Match';
      topBadges.appendChild(exactChip);
    }
    if (item.nsfw) {
      const nsfwChip = document.createElement('span');
      nsfwChip.className = 'result-chip nsfw';
      nsfwChip.textContent = '18+';
      topBadges.appendChild(nsfwChip);
    }

    const bottom = document.createElement('div');
    bottom.className = 'result-bottom';

    const title = document.createElement('div');
    title.className = 'result-title';
    title.title = item.name || '';
    title.textContent = item.name;

    const meta = document.createElement('div');
    meta.className = 'result-meta';
    meta.textContent = 'by ' + (item.creator || 'Unknown') + (item.recognizedFranchise ? ' · ' + item.recognizedFranchise : '');

    const stats = document.createElement('div');
    stats.className = 'result-stats tabular-nums';
    stats.textContent = [
      formatCompactCount(item.downloads) + ' dl',
      formatCompactCount(item.likes) + ' likes',
      (item.imagesCount || 0) + ' imgs',
    ].join(' · ');

    const actions = document.createElement('div');
    actions.className = 'result-actions';

    const useBtn = document.createElement('button');
    useBtn.type = 'button';
    useBtn.className = 'btn btn-sm btn-primary';
    useBtn.textContent = 'Select URL';
    useBtn.onclick = () => {
      $('url-input').value = item.url;
      switchWorkbenchTab('url');
      autoPopulateUrlMetadata(item.url, item);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const moreLink = document.createElement('a');
    moreLink.className = 'btn btn-sm';
    moreLink.href = item.url;
    moreLink.target = '_blank';
    moreLink.rel = 'noopener noreferrer';
    moreLink.textContent = 'More info on Civitai';

    actions.append(useBtn, moreLink);
    bottom.append(title, meta, stats, actions);
    overlay.append(topBadges, bottom);
    card.appendChild(overlay);
    return card;
  }));

  updateSearchBatchBar();

  const pag = $('search-pagination');
  if (searchItemsCache.length === 0) {
    pag.hidden = true;
  } else {
    pag.hidden = false;
    const shownFrom = totalMatches === 0 ? 0 : startIdx + 1;
    const shownTo = startIdx + pageItems.length;
    $('search-page-summary').textContent =
      'Showing ' + shownFrom + '–' + shownTo + ' of ' + totalMatches + ' categorized results (from ' + searchItemsCache.length + ' fetched)';
    $('search-page-indicator').textContent = 'Page ' + currentSearchPage + ' of ' + totalPages;
    $('search-prev-btn').disabled = currentSearchPage <= 1;
    $('search-next-btn').disabled = currentSearchPage >= totalPages;
  }
}

async function runCivitaiSearch(append = false) {
  const mlEnabled = Boolean($('search-ml-enabled')?.checked);
  const langMap = readSelectedLanguageMap();
  const selectedLangLabels = getSelectedLanguageLabels(langMap);

  if (mlEnabled && selectedLangLabels.length === 0) {
    setBanner('search-status', 'Select at least one language (English, Japanese, Chinese Simplified, or Chinese Traditional), or turn off Multilingual AI Search.', 'error');
    return;
  }

  renderMultilingualFeedback(null, mlEnabled, selectedLangLabels);
  setBanner(
    'search-status',
    append
      ? 'Fetching next deep batch (up to 1,000 more models)...'
      : mlEnabled
        ? 'Researching authentic native character names & searching Civitai (' + selectedLangLabels.join(' | ') + ')...'
        : 'Deep-searching Civitai across all keywords (fetching up to 1,000 models)...'
  );
  $('search-btn').disabled = true;
  $('search-more-btn').disabled = true;
  try {
    const res = await fetch('/search-models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: $('search-query').value.trim(),
        cursor: append ? searchNextCursor : null,
        model_type: $('search-type').value,
        target_count: 1000,
        multilingual_enabled: mlEnabled,
        languages: langMap,
        filters: {
          base_models: $('search-base').value || null,
          username: $('search-creator').value.trim() || null,
          tag: $('search-tag').value.trim() || null,
          supports_generation: $('search-gen').checked,
          early_access: $('search-early').checked,
          from_platform: $('search-platform').checked,
        }
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Search failed.');
    searchNextCursor = data.nextCursor || null;
    searchQueryTokens = Array.isArray(data.queryTokens) ? data.queryTokens : [];
    lastMultilingualMeta = data.multilingual || null;
    renderMultilingualFeedback(lastMultilingualMeta, false, selectedLangLabels);

    if (append) {
      const existingIds = new Set(searchItemsCache.map(m => m.id));
      const added = (data.items || []).filter(m => !existingIds.has(m.id));
      searchItemsCache = [...searchItemsCache, ...added];
    } else {
      searchItemsCache = data.items || [];
      activeCategoryLang = 'ALL';
      activeCategoryBase = 'ALL';
      activeCategoryType = 'ALL';
      activeCategoryTag = 'ALL';
      currentSearchPage = 1;
      if (searchQueryTokens.length >= 2 || (lastMultilingualMeta && lastMultilingualMeta.enabled)) {
        const hasAllWords = searchItemsCache.some(m => Number(m.matchTier || 1) >= 3);
        const hasMultiWords = searchItemsCache.some(m => Number(m.matchTier || 1) >= 2);
        activeCategoryMatch = hasAllWords ? 'ALL_WORDS' : (hasMultiWords ? 'MULTI_WORDS' : 'ALL');
      } else {
        activeCategoryMatch = 'ALL';
      }
    }
    $('search-more-btn').hidden = !searchNextCursor;
    renderSearchResults();
    if (!searchItemsCache.length) {
      setBanner('search-status', data.partialWarning || 'No matching models found.', data.partialWarning ? 'warning' : '');
    } else {
      const scopedCount = getMatchScopedPool().length;
      const warn = data.partial && data.partialWarning ? ' (' + data.partialWarning + ')' : '';
      const matchNote = (searchQueryTokens.length >= 2 || (lastMultilingualMeta && lastMultilingualMeta.enabled))
        ? ' Found ' + scopedCount + ' high-confidence match(es).'
        : '';
      setBanner('search-status', 'Checked ' + searchItemsCache.length + ' unique model(s) across ' + (data.pagesFetched || 1) + ' page(s).' + matchNote + ' Showing up to ' + SEARCH_PAGE_SIZE + ' per page.' + warn, data.partial ? 'warning' : 'success');
    }
  } catch (err) {
    renderMultilingualFeedback(null, false, []);
    setBanner('search-status', err.message, 'error');
  } finally {
    $('search-btn').disabled = false;
    $('search-more-btn').disabled = false;
  }
}

$('search-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (selectedSearchModels.size > 0) {
    const ok = await window.appConfirm(
      'Clear Selected Models & Run New Search?',
      'You have ' + selectedSearchModels.size + ' model(s) selected across search results. Starting a new search will clear your current selection. Continue?',
      'Clear & Search',
      false
    );
    if (!ok) return;
    selectedSearchModels.clear();
    updateSearchBatchBar();
    const unresBox = $('search-batch-unresolved');
    if (unresBox) { unresBox.hidden = true; unresBox.replaceChildren(); }
  }
  runCivitaiSearch(false);
});
$('search-more-btn').addEventListener('click', () => runCivitaiSearch(true));
$('search-sort').addEventListener('change', () => {
  currentSearchPage = 1;
  renderSearchResults();
});
$('search-prev-btn').addEventListener('click', () => {
  if (currentSearchPage > 1) {
    currentSearchPage -= 1;
    renderSearchResults();
    $('search-categories').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
});
$('search-next-btn').addEventListener('click', () => {
  currentSearchPage += 1;
  renderSearchResults();
  $('search-categories').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

// Batch multi-selection controls & background progress inside Search Civitai Models
$('search-select-page-btn')?.addEventListener('click', () => {
  if (!currentPageSearchItems.length) return;
  const allOnPageSelected = currentPageSearchItems.every(it => selectedSearchModels.has(getSearchItemKey(it)));
  for (const it of currentPageSearchItems) {
    const k = getSearchItemKey(it);
    if (!k) continue;
    if (allOnPageSelected) selectedSearchModels.delete(k);
    else selectedSearchModels.set(k, it);
  }
  renderSearchResults();
});

$('search-clear-sel-btn')?.addEventListener('click', () => {
  selectedSearchModels.clear();
  const unresBox = $('search-batch-unresolved');
  if (unresBox) { unresBox.hidden = true; unresBox.replaceChildren(); }
  renderSearchResults();
});

function renderSearchBatchProgress() {
  const box = $('search-batch-progress');
  if (!box) return;
  const entries = [...trackedBatchJobs.values()];
  if (!entries.length) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  box.hidden = false;
  let queued = 0, running = 0, completed = 0, failed = 0;
  for (const item of entries) {
    const st = item.status || 'queued';
    if (st === 'completed' || st === 'completed_with_errors') completed++;
    else if (st === 'failed' || st === 'cancelled') failed++;
    else if (st === 'running' || st === 'cancelling') running++;
    else queued++;
  }

  const header = document.createElement('div');
  header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;';
  const titleEl = document.createElement('strong');
  titleEl.textContent = 'Batch Download Queue · ' + completed + '/' + entries.length + ' completed' +
    (running ? ' · ' + running + ' downloading' : '') +
    (queued ? ' · ' + queued + ' queued' : '') +
    (failed ? ' · ' + failed + ' failed' : '');
  const dcLink = document.createElement('a');
  dcLink.className = 'btn btn-sm';
  dcLink.href = '/downloads';
  dcLink.textContent = 'Open Download Center';
  header.append(titleEl, dcLink);

  const list = document.createElement('div');
  list.className = 'batch-job-list';
  for (const entry of entries) {
    const row = document.createElement('div');
    row.className = 'batch-job-row';

    const left = document.createElement('div');
    const nameSpan = document.createElement('strong');
    nameSpan.textContent = entry.model_name || 'LoRA Download';
    const metaSpan = document.createElement('span');
    metaSpan.className = 'small-meta';
    metaSpan.style.marginLeft = '8px';
    const pctText = typeof entry.progress_percent === 'number' && entry.status === 'running'
      ? ' (' + Math.round(entry.progress_percent) + '%)'
      : '';
    metaSpan.textContent = [entry.franchise, String(entry.status || 'queued').replaceAll('_', ' ') + pctText, entry.error].filter(Boolean).join(' · ');
    left.append(nameSpan, metaSpan);

    const right = document.createElement('div');
    if (entry.result_url) {
      const openA = document.createElement('a');
      openA.className = 'btn btn-sm btn-primary';
      openA.href = entry.result_url;
      openA.textContent = 'Open LoRA Page';
      right.appendChild(openA);
    }
    row.append(left, right);
    list.appendChild(row);
  }

  box.replaceChildren(header, list);
}

async function pollBatchJobs() {
  const activeIds = [...trackedBatchJobs.entries()]
    .filter(([, v]) => ['queued', 'running', 'paused', 'cancelling'].includes(v.status))
    .map(([k]) => k);
  if (!activeIds.length) {
    batchPollTimer = null;
    renderSearchBatchProgress();
    return;
  }
  await Promise.all(activeIds.map(async jobId => {
    try {
      const res = await fetch('/download-status?job_id=' + encodeURIComponent(jobId), { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.job) return;
      const job = data.job;
      const cur = trackedBatchJobs.get(jobId);
      if (!cur) return;
      cur.status = job.status;
      cur.progress_percent = job.asset_progress_percent ?? job.progress_percent;
      cur.error = job.error || null;
      if (job.result?.url) cur.result_url = job.result.url;
      if ((job.status === 'completed' || job.status === 'completed_with_errors') && cur.model_id) {
        LIBRARY_MODEL_IDS.add(String(cur.model_id));
        for (const it of searchItemsCache) {
          if (String(it.id) === String(cur.model_id)) it.inLibrary = true;
        }
      }
    } catch {
      // ignore transient poll errors
    }
  }));
  renderSearchBatchProgress();
  const stillActive = [...trackedBatchJobs.values()].some(v => ['queued', 'running', 'paused', 'cancelling'].includes(v.status));
  if (stillActive) {
    batchPollTimer = setTimeout(pollBatchJobs, 1100);
  } else {
    batchPollTimer = null;
    renderSearchResults();
  }
}

function showUnresolvedBatchItems(unresolvedItems) {
  const box = $('search-batch-unresolved');
  if (!box) return;
  if (!Array.isArray(unresolvedItems) || !unresolvedItems.length) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  box.hidden = false;
  const heading = document.createElement('div');
  heading.style.marginBottom = '8px';
  heading.innerHTML = '<strong>Franchise Needed for ' + unresolvedItems.length + ' Unrecognized Model(s)</strong> <span class="small-meta">Enter a franchise below to finish queueing them (recognized items were queued already).</span>';

  const rowsWrap = document.createElement('div');
  const rowRefs = [];
  for (const u of unresolvedItems) {
    const row = document.createElement('div');
    row.className = 'unresolved-row';

    const titleEl = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = u.model_name || u.url;
    titleEl.appendChild(strong);

    const fInput = document.createElement('input');
    fInput.type = 'text';
    fInput.setAttribute('list', 'franchise-catalog-list');
    fInput.placeholder = 'Franchise / Source (required)';

    const tSelect = document.createElement('select');
    for (const ft of FRANCHISE_TYPE_LIST) {
      const opt = document.createElement('option');
      opt.value = ft;
      opt.textContent = ft;
      tSelect.appendChild(opt);
    }
    if (u.suggested_franchise_type) tSelect.value = u.suggested_franchise_type;

    fInput.addEventListener('input', () => {
      const v = fInput.value.trim().toLowerCase();
      const m = FRANCHISE_CATALOG.find(item => item.name.toLowerCase() === v || (item.aliases || []).some(a => a.toLowerCase() === v));
      if (m) tSelect.value = m.type;
    });

    const cInput = document.createElement('input');
    cInput.type = 'text';
    cInput.value = u.character_name || '';
    cInput.placeholder = 'Character name (optional)';

    row.append(titleEl, fInput, tSelect, cInput);
    rowsWrap.appendChild(row);
    rowRefs.push({ item: u, fInput, tSelect, cInput });
  }

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;';
  const queueBtn = document.createElement('button');
  queueBtn.type = 'button';
  queueBtn.className = 'btn btn-sm btn-primary';
  queueBtn.textContent = 'Queue Unresolved Items';
  queueBtn.onclick = async () => {
    const payloadItems = [];
    for (const r of rowRefs) {
      const anime = r.fInput.value.trim();
      if (!anime) {
        setBanner('search-status', 'Enter a franchise/source for "' + r.item.model_name + '".', 'error');
        r.fInput.focus();
        return;
      }
      const existing = selectedSearchModels.get(String(r.item.model_id || r.item.url));
      payloadItems.push({
        url: r.item.url,
        anime,
        franchise_type: r.tSelect.value,
        character_name: r.cInput.value.trim() || null,
        model_metadata: existing || undefined
      });
    }
    queueBtn.disabled = true;
    await submitSearchBatchRequest(payloadItems);
    queueBtn.disabled = false;
  };
  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'btn btn-sm';
  dismissBtn.textContent = 'Dismiss';
  dismissBtn.onclick = () => {
    box.hidden = true;
    box.replaceChildren();
  };
  actions.append(queueBtn, dismissBtn);
  box.replaceChildren(heading, rowsWrap, actions);
}

async function submitSearchBatchRequest(payloadItems, defaultAnime = '') {
  const btn = $('search-download-selected-btn');
  if (btn) btn.disabled = true;
  setBanner('search-status', 'Recognizing metadata and queueing ' + payloadItems.length + ' selected model(s)...');
  try {
    const res = await fetch('/start-batch-download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: payloadItems,
        default_anime: defaultAnime || null
      })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Batch download submission failed.');

    for (const q of data.queued_items || []) {
      const k = String(q.model_id || q.url);
      selectedSearchModels.delete(k);
      trackedBatchJobs.set(q.job_id, {
        job_id: q.job_id,
        model_id: q.model_id,
        model_name: q.model_name,
        franchise: q.franchise,
        status: 'queued',
        progress_percent: 0,
        result_url: null,
        error: null
      });
    }
    for (const s of data.skipped_items || []) {
      const k = String(s.model_id || s.url);
      selectedSearchModels.delete(k);
      if (s.reason === 'already_downloaded' && s.model_id) {
        LIBRARY_MODEL_IDS.add(String(s.model_id));
      }
    }

    showUnresolvedBatchItems(data.unresolved_items || []);
    renderSearchResults();
    renderSearchBatchProgress();
    if ((data.queued_count || 0) > 0) {
      clearTimeout(batchPollTimer);
      pollBatchJobs();
    }

    const parts = [];
    if (data.queued_count > 0) parts.push('Queued ' + data.queued_count + ' download(s)');
    if (data.skipped_count > 0) {
      const dupLib = (data.skipped_items || []).filter(s => s.reason === 'already_downloaded').length;
      const dupQueue = (data.skipped_items || []).filter(s => s.reason === 'already_queued').length;
      const skipDetails = [];
      if (dupLib) skipDetails.push(dupLib + ' already in library');
      if (dupQueue) skipDetails.push(dupQueue + ' already queued/active');
      const otherSkip = data.skipped_count - dupLib - dupQueue;
      if (otherSkip > 0) skipDetails.push(otherSkip + ' invalid/duplicate');
      parts.push('Skipped ' + data.skipped_count + ' (' + skipDetails.join(', ') + ')');
    }
    if (data.unresolved_count > 0) {
      parts.push(data.unresolved_count + ' need a franchise assignment below');
    }
    setBanner(
      'search-status',
      parts.join(' · ') || 'No new downloads queued.',
      data.unresolved_count > 0 ? 'warning' : (data.queued_count > 0 ? 'success' : 'warning')
    );
  } catch (err) {
    setBanner('search-status', err.message, 'error');
  } finally {
    updateSearchBatchBar();
  }
}

$('search-download-selected-btn')?.addEventListener('click', async () => {
  const chosen = [...selectedSearchModels.values()];
  if (!chosen.length) return;
  const fallbackAnime = $('search-batch-fallback-anime')?.value.trim() || '';
  const payloadItems = chosen.map(it => ({
    url: it.url,
    anime: it.recognizedFranchise || null,
    franchise_type: it.recognizedFranchiseType || null,
    character_name: it.recognizedCharacterName || null,
    model_metadata: {
      id: it.id,
      name: it.name,
      type: it.type,
      creator: { username: it.creator },
      baseModel: it.baseModel,
      tags: it.tags,
      trainedWords: it.trainedWords
    }
  }));
  await submitSearchBatchRequest(payloadItems, fallbackAnime);
});

// Creator Username Autocomplete (#search-creator)
(function setupCreatorAutocomplete() {
  const input = $('search-creator');
  const menu = $('search-creator-listbox');
  if (!input || !menu) return;

  let currentOptions = [];
  let activeIndex = -1;
  let fetchTimer = null;
  let activeController = null;

  function closeMenu() {
    menu.hidden = true;
    menu.replaceChildren();
    currentOptions = [];
    activeIndex = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function highlightOption(idx) {
    const btns = [...menu.querySelectorAll('.autocomplete-option')];
    if (!btns.length) { activeIndex = -1; return; }
    activeIndex = ((idx % btns.length) + btns.length) % btns.length;
    btns.forEach((b, i) => {
      const active = i === activeIndex;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
      if (active) {
        input.setAttribute('aria-activedescendant', b.id);
        b.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function chooseCreator(username) {
    input.value = username;
    closeMenu();
  }

  function buildLocalSuggestions(query) {
    const qLower = String(query || '').trim().toLowerCase();
    const map = new Map();
    for (const it of searchItemsCache) {
      if (it && it.creator && !['Unknown', 'Unknown Creator'].includes(it.creator)) {
        const k = String(it.creator).toLowerCase();
        if (!map.has(k)) map.set(k, { username: String(it.creator), source: 'Search results' });
      }
    }
    for (const c of KNOWN_CREATORS) {
      const k = String(c).toLowerCase();
      if (!map.has(k)) map.set(k, { username: String(c), source: 'Library' });
    }
    return [...map.values()]
      .filter(s => !qLower || s.username.toLowerCase().includes(qLower))
      .sort((a, b) => {
        const aPre = qLower && a.username.toLowerCase().startsWith(qLower) ? 1 : 0;
        const bPre = qLower && b.username.toLowerCase().startsWith(qLower) ? 1 : 0;
        if (aPre !== bPre) return bPre - aPre;
        return a.username.toLowerCase().localeCompare(b.username.toLowerCase());
      })
      .slice(0, 12);
  }

  function renderOptions(list) {
    currentOptions = list;
    activeIndex = -1;
    input.removeAttribute('aria-activedescendant');
    if (!list.length) {
      closeMenu();
      return;
    }
    const nodes = list.map((opt, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'autocomplete-option';
      btn.id = 'creator-opt-' + idx;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', 'false');

      const nameSpan = document.createElement('span');
      nameSpan.textContent = opt.username;
      const metaSpan = document.createElement('span');
      metaSpan.className = 'autocomplete-option-meta';
      metaSpan.textContent = opt.modelCount != null ? opt.source + ' · ' + opt.modelCount + ' models' : (opt.source || '');

      btn.append(nameSpan, metaSpan);
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        chooseCreator(opt.username);
      });
      return btn;
    });
    menu.replaceChildren(...nodes);
    menu.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  async function refreshSuggestions() {
    const q = input.value.trim();
    const localList = buildLocalSuggestions(q);
    renderOptions(localList);

    if (activeController) activeController.abort();
    activeController = new AbortController();
    const signal = activeController.signal;

    try {
      const res = await fetch('/creator-suggestions?q=' + encodeURIComponent(q) + '&limit=12', {
        cache: 'no-store',
        signal
      });
      const data = await res.json();
      if (signal.aborted || document.activeElement !== input) return;
      if (res.ok && data.success && Array.isArray(data.suggestions)) {
        const merged = new Map();
        for (const l of localList) merged.set(l.username.toLowerCase(), l);
        for (const r of data.suggestions) {
          const key = String(r.username || '').toLowerCase();
          if (key && !merged.has(key)) merged.set(key, r);
          else if (key && r.modelCount != null && merged.get(key)) merged.get(key).modelCount = r.modelCount;
        }
        renderOptions([...merged.values()].slice(0, 12));
      }
    } catch {
      // keep local suggestions on abort/network error
    }
  }

  input.addEventListener('focus', () => {
    refreshSuggestions();
  });
  input.addEventListener('input', () => {
    clearTimeout(fetchTimer);
    renderOptions(buildLocalSuggestions(input.value.trim()));
    fetchTimer = setTimeout(refreshSuggestions, 220);
  });
  input.addEventListener('keydown', (ev) => {
    if (menu.hidden || !currentOptions.length) {
      if (ev.key === 'ArrowDown') {
        refreshSuggestions();
      }
      return;
    }
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      highlightOption(activeIndex < 0 ? 0 : activeIndex + 1);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      highlightOption(activeIndex <= 0 ? currentOptions.length - 1 : activeIndex - 1);
    } else if (ev.key === 'Enter') {
      if (activeIndex >= 0 && currentOptions[activeIndex]) {
        ev.preventDefault();
        chooseCreator(currentOptions[activeIndex].username);
      } else {
        closeMenu();
      }
    } else if (ev.key === 'Escape') {
      closeMenu();
    } else if (ev.key === 'Tab') {
      closeMenu();
    }
  });
  input.addEventListener('blur', () => {
    setTimeout(closeMenu, 140);
  });
})();

$('search-mature').addEventListener('change', async () => {
  const want = $('search-mature').checked;
  if (want) {
    const ok = await window.appConfirm(
      'Confirm 18+ Mature Content',
      'Confirm you are 18 or older to enable mature Civitai search results?',
      'I am 18+',
      false
    );
    if (!ok) {
      $('search-mature').checked = false;
      return;
    }
  }
  try {
    await fetch('/content-preference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: want, age_confirmed: want })
    });
  } catch (err) {
    setBanner('search-status', err.message, 'error');
  }
});

// Catalog Filtering, Sorting, Column Resizing, Navigation Preservation & Hover Preview
const LIB_RETURN_STATE_KEY = 'animeLoraMainLibraryState';
const LIB_RETURN_ARMED_KEY = 'animeLoraReturnArmed';
const LIB_COL_WIDTHS_KEY = 'animeLoraMainColWidthsV1';
const DEFAULT_COL_PCTS = ['34%', '19%', '17%', '15%', '15%'];
const MIN_COL_PX = [160, 100, 100, 110, 120];
const MAX_COL_PX = [720, 420, 420, 260, 280];

let activeColWidthsPx = null;
let activeSortState = { column: '', direction: 'asc' };
const manualOpenFranchises = new Set();
let isProgrammaticToggle = false;
let isRestoringState = false;
let justResized = false;

function clearVisitedHighlight() {
  document.querySelectorAll('tr.lora-row.last-visited-row').forEach(el => {
    el.classList.remove('last-visited-row');
  });
}

function hasActiveCatalogFilter() {
  const q = ($('catalog-filter')?.value || '').trim();
  const typeFilter = $('catalog-type-filter')?.value || '';
  const weightsFilter = $('catalog-weights-filter')?.value || '';
  return Boolean(q || typeFilter || weightsFilter);
}

function syncToggleAllButton() {
  const btn = $('toggle-all-btn');
  if (!btn) return;
  const visibleSections = [...document.querySelectorAll('.franchise-block')].filter(el => !el.hidden);
  const allOpen = visibleSections.length > 0 && visibleSections.every(el => el.open);
  btn.textContent = allOpen ? 'Collapse All' : 'Expand All';
}

function applyCatalogFilters(options = {}) {
  const preserveOpen = Boolean(options && options.preserveOpen);
  const skipClearHighlight = Boolean(options && options.skipClearHighlight);
  if (!skipClearHighlight) clearVisitedHighlight();

  const q = ($('catalog-filter')?.value || '').trim().toLowerCase();
  const typeFilter = $('catalog-type-filter')?.value || '';
  const weightsFilter = $('catalog-weights-filter')?.value || '';
  const activeFilter = Boolean(q || typeFilter || weightsFilter);
  let visibleSectionCount = 0;

  document.querySelectorAll('.franchise-block').forEach(section => {
    const fType = section.dataset.franchiseType || '';
    const fKey = section.dataset.franchise || '';
    const typeOk = !typeFilter || fType === typeFilter;
    let visibleRows = 0;

    section.querySelectorAll('tbody tr.lora-row').forEach(row => {
      const textOk = !q || (row.dataset.search || '').includes(q);
      const weightsOk = !weightsFilter || row.dataset.hasWeights === weightsFilter;
      const show = typeOk && textOk && weightsOk;
      row.hidden = !show;
      if (show) visibleRows++;
    });

    section.hidden = visibleRows === 0;
    if (visibleRows > 0) visibleSectionCount++;

    if (!preserveOpen) {
      isProgrammaticToggle = true;
      if (activeFilter) {
        section.open = visibleRows > 0;
      } else {
        section.open = manualOpenFranchises.has(fKey);
      }
      isProgrammaticToggle = false;
    }
  });

  const emptyFilterEl = $('catalog-empty-filter');
  if (emptyFilterEl) {
    emptyFilterEl.hidden = visibleSectionCount > 0;
  }
  syncToggleAllButton();
}

$('catalog-filter')?.addEventListener('input', () => applyCatalogFilters());
$('catalog-type-filter')?.addEventListener('change', () => applyCatalogFilters());
$('catalog-weights-filter')?.addEventListener('change', () => applyCatalogFilters());

document.querySelectorAll('.franchise-block').forEach(section => {
  section.addEventListener('toggle', () => {
    if (isProgrammaticToggle || isRestoringState) return;
    const key = section.dataset.franchise || '';
    if (section.open) {
      manualOpenFranchises.add(key);
    } else {
      manualOpenFranchises.delete(key);
    }
    syncToggleAllButton();
  });
});

$('toggle-all-btn')?.addEventListener('click', () => {
  const visibleSections = [...document.querySelectorAll('.franchise-block')].filter(el => !el.hidden);
  const currentlyAllOpen = visibleSections.length > 0 && visibleSections.every(el => el.open);
  const nextOpen = !currentlyAllOpen;
  isProgrammaticToggle = true;
  document.querySelectorAll('.franchise-block').forEach(el => {
    el.open = nextOpen;
    const key = el.dataset.franchise || '';
    if (nextOpen) manualOpenFranchises.add(key);
    else manualOpenFranchises.delete(key);
  });
  isProgrammaticToggle = false;
  syncToggleAllButton();
});

function compareNamesAsc(a, b) {
  return String(a.dataset.name || '').localeCompare(String(b.dataset.name || ''), undefined, {
    numeric: true,
    sensitivity: 'base'
  });
}

function sortCatalogTables(column, forcedDirection = null) {
  let asc = true;
  if (forcedDirection === 'asc' || forcedDirection === 'desc') {
    asc = forcedDirection === 'asc';
  } else if (activeSortState.column === column) {
    asc = activeSortState.direction !== 'asc';
  } else {
    asc = true;
  }

  activeSortState = { column, direction: asc ? 'asc' : 'desc' };

  document.querySelectorAll('table.lora-table').forEach(table => {
    const tbody = table.querySelector('tbody');
    if (!tbody) return;
    const rows = [...tbody.querySelectorAll('tr.lora-row')];
    rows.sort((a, b) => {
      if (column === 'published' || column === 'size') {
        const rawA = column === 'published' ? a.dataset.publishedMs : a.dataset.sizeBytes;
        const rawB = column === 'published' ? b.dataset.publishedMs : b.dataset.sizeBytes;
        const numA = rawA !== undefined && rawA !== '' ? Number(rawA) : NaN;
        const numB = rawB !== undefined && rawB !== '' ? Number(rawB) : NaN;
        const knownA = Number.isFinite(numA);
        const knownB = Number.isFinite(numB);
        if (!knownA && !knownB) return compareNamesAsc(a, b);
        if (!knownA) return 1;
        if (!knownB) return -1;
        const diff = numA - numB;
        if (diff !== 0) return asc ? diff : -diff;
        return compareNamesAsc(a, b);
      }

      if (column === 'base') {
        const va = String(a.dataset.base || '').trim();
        const vb = String(b.dataset.base || '').trim();
        const knownA = Boolean(va) && va !== 'unknown';
        const knownB = Boolean(vb) && vb !== 'unknown';
        if (!knownA && !knownB) return compareNamesAsc(a, b);
        if (!knownA) return 1;
        if (!knownB) return -1;
        const cmp = va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
        if (cmp !== 0) return asc ? cmp : -cmp;
        return compareNamesAsc(a, b);
      }

      const va = String(a.dataset[column] || '');
      const vb = String(b.dataset[column] || '');
      const cmp = va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
      if (cmp !== 0) return asc ? cmp : -cmp;
      return column === 'name' ? 0 : compareNamesAsc(a, b);
    });
    tbody.replaceChildren(...rows);
  });

  document.querySelectorAll('table.lora-table th[data-sort]').forEach(th => {
    const isMatch = th.dataset.sort === column;
    th.classList.toggle('sort-active', isMatch);
    th.dataset.dir = isMatch ? activeSortState.direction : '';
    th.setAttribute('aria-sort', isMatch ? (asc ? 'ascending' : 'descending') : 'none');
    const ind = th.querySelector('.sort-indicator');
    if (ind) ind.textContent = isMatch ? (asc ? '▲' : '▼') : '';
  });
}

document.querySelectorAll('table.lora-table th[data-sort]').forEach(th => {
  th.addEventListener('click', (ev) => {
    if (ev.target.closest('.col-resizer') || justResized) return;
    sortCatalogTables(th.dataset.sort);
  });
});

// Column resizing (persists across sessions, double-click resets to balanced responsive percentages)
function applyColumnWidths(widths) {
  const rootStyle = document.documentElement.style;
  if (!Array.isArray(widths) || widths.length !== 5) {
    DEFAULT_COL_PCTS.forEach((pct, idx) => {
      rootStyle.setProperty('--lib-col-' + idx, pct);
    });
    rootStyle.setProperty('--lib-table-width', '100%');
    activeColWidthsPx = null;
    return;
  }
  const clamped = widths.map((val, idx) => {
    const n = Number(val);
    const fallback = MIN_COL_PX[idx] + 40;
    return Math.round(Math.max(MIN_COL_PX[idx], Math.min(MAX_COL_PX[idx], Number.isFinite(n) ? n : fallback)));
  });
  const totalPx = clamped.reduce((acc, w) => acc + w, 0);
  clamped.forEach((w, idx) => {
    rootStyle.setProperty('--lib-col-' + idx, w + 'px');
  });
  rootStyle.setProperty('--lib-table-width', totalPx + 'px');
  activeColWidthsPx = clamped;
}

try {
  const savedWidths = JSON.parse(localStorage.getItem(LIB_COL_WIDTHS_KEY) || 'null');
  if (Array.isArray(savedWidths) && savedWidths.length === 5) {
    applyColumnWidths(savedWidths);
  }
} catch {}

document.querySelectorAll('.col-resizer').forEach(handle => {
  handle.addEventListener('dblclick', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    justResized = true;
    applyColumnWidths(null);
    try { localStorage.removeItem(LIB_COL_WIDTHS_KEY); } catch {}
    setTimeout(() => { justResized = false; }, 50);
  });

  handle.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const colIdx = Number(handle.dataset.resize);
    if (!Number.isFinite(colIdx) || colIdx < 0 || colIdx > 4) return;

    const table = handle.closest('table');
    let baseWidths = activeColWidthsPx ? [...activeColWidthsPx] : null;
    if (!baseWidths && table) {
      const ths = [...table.querySelectorAll('thead th')];
      if (ths.length === 5) {
        baseWidths = ths.map((th, i) => Math.max(MIN_COL_PX[i], Math.round(th.getBoundingClientRect().width)));
      }
    }
    if (!baseWidths) {
      baseWidths = [340, 190, 170, 150, 150];
    }

    const startX = ev.clientX;
    const startW = baseWidths[colIdx];
    handle.classList.add('resizing');

    const onMove = (moveEv) => {
      justResized = true;
      const next = [...baseWidths];
      next[colIdx] = Math.max(MIN_COL_PX[colIdx], Math.min(MAX_COL_PX[colIdx], startW + (moveEv.clientX - startX)));
      applyColumnWidths(next);
    };

    const onUp = () => {
      handle.classList.remove('resizing');
      document.removeEventListener('pointermove', onMove);
      if (activeColWidthsPx) {
        try { localStorage.setItem(LIB_COL_WIDTHS_KEY, JSON.stringify(activeColWidthsPx)); } catch {}
      }
      setTimeout(() => { justResized = false; }, 50);
    };

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp, { once: true });
  });
});

// Preserve Main Library navigation position & highlight on return from Character page
function saveLibraryNavigationState(entryId, franchiseKey) {
  clearVisitedHighlight();
  const expandedFranchises = [...document.querySelectorAll('.franchise-block')]
    .filter(el => el.open)
    .map(el => el.dataset.franchise || '')
    .filter(Boolean);

  const state = {
    entryId: String(entryId || ''),
    franchise: String(franchiseKey || ''),
    searchQuery: $('catalog-filter')?.value || '',
    typeFilter: $('catalog-type-filter')?.value || '',
    weightsFilter: $('catalog-weights-filter')?.value || '',
    expandedFranchises,
    sort: { column: activeSortState.column || '', direction: activeSortState.direction || 'asc' },
    civitaiSearchOpen: Boolean($('civitai-search-section')?.open),
    scrollY: window.scrollY,
    scrollX: window.scrollX
  };
  try {
    sessionStorage.setItem(LIB_RETURN_STATE_KEY, JSON.stringify(state));
  } catch {}
}

document.querySelectorAll('tr.lora-row a.char-link').forEach(link => {
  const row = link.closest('tr.lora-row');
  const section = link.closest('.franchise-block');
  if (!row) return;
  const saveFn = () => {
    saveLibraryNavigationState(row.dataset.entryId || '', section ? section.dataset.franchise : '');
  };
  link.addEventListener('click', saveFn);
});

document.querySelectorAll('.topbar-nav a').forEach(navLink => {
  navLink.addEventListener('click', () => {
    const href = String(navLink.getAttribute('href') || '');
    if (href !== '/downloads/index.html' && href !== '/') {
      try {
        sessionStorage.removeItem(LIB_RETURN_ARMED_KEY);
        sessionStorage.removeItem(LIB_RETURN_STATE_KEY);
      } catch {}
    }
  });
});

function restoreLibraryReturnStateIfArmed() {
  let armedEntryId = '';
  let saved = null;
  try {
    armedEntryId = sessionStorage.getItem(LIB_RETURN_ARMED_KEY) || '';
    const rawSaved = sessionStorage.getItem(LIB_RETURN_STATE_KEY);
    if (rawSaved) saved = JSON.parse(rawSaved);
    sessionStorage.removeItem(LIB_RETURN_ARMED_KEY);
    sessionStorage.removeItem(LIB_RETURN_STATE_KEY);
  } catch {}

  if (!armedEntryId) {
    syncToggleAllButton();
    return;
  }

  isRestoringState = true;
  try {
    if (saved && typeof saved === 'object') {
      if ($('catalog-filter') && typeof saved.searchQuery === 'string') {
        $('catalog-filter').value = saved.searchQuery;
      }
      if ($('catalog-type-filter') && typeof saved.typeFilter === 'string') {
        $('catalog-type-filter').value = saved.typeFilter;
      }
      if ($('catalog-weights-filter') && typeof saved.weightsFilter === 'string') {
        $('catalog-weights-filter').value = saved.weightsFilter;
      }
      if (saved.civitaiSearchOpen && $('civitai-search-section')) {
        $('civitai-search-section').open = true;
      }
      if (saved.sort && saved.sort.column) {
        sortCatalogTables(saved.sort.column, saved.sort.direction || 'asc');
      }
      applyCatalogFilters({ preserveOpen: true, skipClearHighlight: true });

      const openSet = new Set(Array.isArray(saved.expandedFranchises) ? saved.expandedFranchises : []);
      manualOpenFranchises.clear();
      document.querySelectorAll('.franchise-block').forEach(sec => {
        const key = sec.dataset.franchise || '';
        const shouldOpen = openSet.has(key);
        sec.open = shouldOpen;
        if (shouldOpen) manualOpenFranchises.add(key);
      });
    }

    const targetId = armedEntryId || (saved && saved.entryId) || '';
    const targetRow = [...document.querySelectorAll('tr.lora-row')].find(
      row => row.dataset.entryId === targetId
    );
    if (targetRow) {
      const parentSection = targetRow.closest('.franchise-block');
      if (parentSection) {
        parentSection.hidden = false;
        parentSection.open = true;
        manualOpenFranchises.add(parentSection.dataset.franchise || '');
      }
      if (targetRow.hidden) {
        targetRow.hidden = false;
      }
      clearVisitedHighlight();
      targetRow.classList.add('last-visited-row');
    }

    syncToggleAllButton();

    requestAnimationFrame(() => {
      if (saved && typeof saved.scrollY === 'number' && Number.isFinite(saved.scrollY)) {
        window.scrollTo({
          left: Math.max(0, Number(saved.scrollX) || 0),
          top: Math.max(0, Number(saved.scrollY)),
          behavior: 'auto'
        });
      }
      if (targetRow && !targetRow.hidden) {
        const rect = targetRow.getBoundingClientRect();
        const minTop = 64;
        const maxBottom = window.innerHeight - 16;
        if (rect.top < minTop || rect.bottom > maxBottom) {
          targetRow.scrollIntoView({ block: 'center', behavior: 'auto' });
        }
      }
    });
  } finally {
    isRestoringState = false;
  }
}

restoreLibraryReturnStateIfArmed();
window.addEventListener('pageshow', (ev) => {
  if (ev.persisted) restoreLibraryReturnStateIfArmed();
});

// Hover thumbnail preview
const previewBox = $('hover-preview');
const previewImg = $('hover-preview-img');
document.querySelectorAll('tr.lora-row').forEach(row => {
  row.addEventListener('mouseenter', (ev) => {
    const url = row.dataset.preview;
    if (!url) return;
    previewImg.src = url;
    previewBox.style.display = 'block';
    previewBox.style.left = Math.min(window.innerWidth - 224, ev.clientX + 18) + 'px';
    previewBox.style.top = Math.min(window.innerHeight - 250, ev.clientY + 12) + 'px';
  });
  row.addEventListener('mousemove', (ev) => {
    if (previewBox.style.display !== 'block') return;
    previewBox.style.left = Math.min(window.innerWidth - 224, ev.clientX + 18) + 'px';
    previewBox.style.top = Math.min(window.innerHeight - 250, ev.clientY + 12) + 'px';
  });
  row.addEventListener('mouseleave', () => {
    previewBox.style.display = 'none';
  });
});
</script>`;

  return renderLayout({
    title: "Anime LoRA Library",
    activeNav: "library",
    extraStyles: LIBRARY_STYLES,
    bodyHtml,
    extraScripts,
  });
}
