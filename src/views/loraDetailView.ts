import { FRANCHISE_TYPES } from "../franchiseCatalog.js";
import type { LoraDetailViewData } from "../loraArchiveTools.js";
import { escapeHtml, renderLayout, safeJsonForHtml } from "./layout.js";

const DETAIL_STYLES = `
.detail-header {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 10px;
  padding: 20px 22px;
  margin-bottom: 20px;
}
.detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-bottom: 16px;
}
.detail-title-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 14px;
}
.detail-title-row h1 {
  font-size: 26px;
  color: var(--text-primary);
  margin-bottom: 6px;
}
.creator-line {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-secondary);
  font-size: 13px;
  flex-wrap: wrap;
}
.creator-avatar {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  object-fit: cover;
  border: 1px solid var(--border-strong);
}

.edit-drawer {
  margin-bottom: 20px;
  border-color: rgba(155, 112, 208, 0.45);
}
.edit-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 12px;
}
.edit-grid input, .edit-grid select, .edit-grid textarea { width: 100%; }

.version-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 20px;
}
.version-bar select { min-width: 260px; }

.checkpoint-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.checkpoint-list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border-hairline);
}
.checkpoint-list li:last-child { border-bottom: 0; }

.gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 16px;
  margin-bottom: 22px;
}
.image-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 9px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.image-stage {
  height: 270px;
  background: var(--bg-canvas);
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
}
.image-stage img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  cursor: zoom-in;
  display: block;
}
.image-fallback {
  padding: 18px;
  text-align: center;
  color: var(--text-muted);
  font-size: 12px;
}
.image-info {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1 1 auto;
}
.image-info h3 { font-size: 13px; color: var(--text-secondary); }
.image-info summary { cursor: pointer; font-size: 12px; color: #c7a9ef; }
.gen-params {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-secondary);
}
.prompt-block { margin-top: 10px; }
.prompt-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 4px;
}
.prompt-head span { font-size: 12px; font-weight: 600; color: var(--text-primary); }
.prompt-block pre {
  margin: 0;
  padding: 10px;
  background: var(--bg-canvas);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  font-size: 11px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 180px;
  overflow-y: auto;
}

.notes-card {
  background: var(--bg-surface);
  border: 1px solid rgba(155, 112, 208, 0.45);
  border-radius: 10px;
  padding: 20px;
  margin-bottom: 20px;
}
.notes-card h2 { font-size: 17px; margin-bottom: 8px; color: #e5d4fc; }
.notes-body { white-space: pre-wrap; font-size: 13px; color: var(--text-primary); }
.description-body { line-height: 1.7; overflow-wrap: anywhere; font-size: 14px; }
.description-body img { max-width: 100%; height: auto; border-radius: 6px; }

.details-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 13px;
}
.details-table th, .details-table td {
  padding: 10px 8px;
  border-bottom: 1px solid var(--border-hairline);
  text-align: left;
  vertical-align: top;
  overflow-wrap: anywhere;
}
.details-table th { width: 165px; color: var(--text-secondary); font-weight: 500; }
.details-table tr:last-child th, .details-table tr:last-child td { border-bottom: 0; }
.detail-job-box {
  margin-bottom: 12px;
  padding: 12px 14px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-hairline);
  border-radius: 8px;
}
.detail-progress-track {
  height: 7px;
  background: var(--bg-canvas);
  border-radius: 999px;
  overflow: hidden;
  margin-top: 8px;
}
.detail-progress-fill {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, var(--accent-iris), #58b8ac);
  transition: width 0.25s ease;
}

.stats-row { display: flex; flex-wrap: wrap; gap: 8px; }
.stat-cell {
  background: var(--bg-elevated);
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  padding: 6px 10px;
  min-width: 78px;
}
.stat-cell strong { display: block; font-size: 13px; }
.stat-cell small { font-size: 11px; color: var(--text-secondary); }

.trigger-list { display: flex; flex-direction: column; gap: 6px; }
.trigger-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 6px;
  background: var(--accent-iris-dim);
  border: 1px solid rgba(155, 112, 208, 0.35);
}
.trigger-val { font-family: var(--font-mono); font-size: 12px; color: #ede2fd; overflow-wrap: anywhere; }
.hash-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
.hash-row code { font-size: 11px; color: var(--text-secondary); overflow-wrap: anywhere; }
.file-item { display: flex; justify-content: space-between; gap: 8px; padding: 4px 0; font-size: 12px; }

.version-section { display: none; }
.version-section.active { display: block; }

#viewer {
  display: none;
  position: fixed;
  inset: 0;
  z-index: 450;
  background: rgba(6, 7, 10, 0.94);
  align-items: center;
  justify-content: center;
  cursor: zoom-out;
  padding: 20px;
}
#viewer img { max-width: 95%; max-height: 95%; object-fit: contain; }

@media (max-width: 720px) {
  .details-table th { width: 118px; }
}
`;

function detailsRow(label: string, valueHtml: string): string {
  return `<tr><th scope="row">${escapeHtml(label)}</th><td>${valueHtml}</td></tr>`;
}

function renderTriggerSection(words: string[]): string {
  if (!words.length) {
    return `<span class="muted">No trigger words specified.</span>`;
  }
  const items = words
    .map(
      (w) => `<div class="trigger-row">
        <span class="trigger-val">${escapeHtml(w)}</span>
        <button type="button" class="btn btn-sm" onclick="copyTrigger(this)">Copy</button>
      </div>`
    )
    .join("");
  return `<div class="trigger-list">${items}</div>
    <button type="button" class="btn btn-sm" style="margin-top:8px;" onclick="copyAllTriggers(this)">Copy All</button>`;
}

export function renderLoraDetailView(data: LoraDetailViewData): string {
  const catalogOptions = data.franchiseCatalog
    .map((f) => `<option value="${escapeHtml(f.name)}"></option>`)
    .join("");
  const typeOptions = FRANCHISE_TYPES.map(
    (t) =>
      `<option value="${escapeHtml(t)}" ${t === data.franchiseType ? "selected" : ""}>${escapeHtml(
        t
      )}</option>`
  ).join("");

  const statsHtml = `<div class="stats-row tabular-nums">
    <div class="stat-cell"><strong>${escapeHtml(data.stats.downloads)}</strong><small>Downloads</small></div>
    <div class="stat-cell"><strong>${escapeHtml(data.stats.favorites)}</strong><small>Favorites</small></div>
    <div class="stat-cell"><strong>${escapeHtml(data.stats.likes)}</strong><small>Likes</small></div>
  </div>`;

  const commonRows = [
    detailsRow("Type", escapeHtml(data.modelType)),
    detailsRow("Stats", statsHtml),
    detailsRow("Reviews", escapeHtml(data.stats.reviewsText)),
    detailsRow("Published", `<span class="tabular-nums">${escapeHtml(data.publishedAt)}</span>`),
    detailsRow("Tags", `<span id="detail-tags-cell">${escapeHtml(data.effectiveTags.join(", ") || "None")}</span>`),
    detailsRow("Archive", `<code style="font-size:11px;">${escapeHtml(data.storagePath)}</code>`),
  ];

  const versionOptions = data.versions
    .map(
      (v) =>
        `<option value="${escapeHtml(v.id)}">${escapeHtml(v.name)} (${escapeHtml(v.baseModel)})</option>`
    )
    .join("");

  const versionSections = data.versions
    .map((v, idx) => {
      const triggers =
        data.localEdits.custom_trigger_words !== undefined
          ? data.localEdits.custom_trigger_words
          : v.rawTriggerWords;
      const triggerHtml = `<div class="trigger-cell-slot">${renderTriggerSection(triggers)}</div>`;
      const hashHtml = v.primaryHash
        ? `<div class="hash-row"><span><b>${escapeHtml(v.primaryHash.algorithm)}</b> <code>${escapeHtml(v.primaryHash.value)}</code></span><button type="button" class="btn btn-sm" onclick="copyHash(this)">Copy</button></div>`
        : `<span class="muted">Not available</span>`;
      const usageHtml = v.usageTips.length
        ? escapeHtml(v.usageTips.join(" · "))
        : `<span class="muted">Not specified</span>`;
      const filesHtml = v.files.length
        ? v.files
            .map(
              (f) => `<div class="file-item">
                <span>${
                  f.downloadUrl
                    ? `<a href="${escapeHtml(f.downloadUrl)}" download>${escapeHtml(f.name)}</a>`
                    : escapeHtml(f.name)
                }</span>
                <span class="small-meta tabular-nums">${escapeHtml(f.type)} · ${escapeHtml(f.sizeText)}${
                  f.localExists ? "" : " (not downloaded)"
                }</span>
              </div>`
            )
            .join("")
        : `<span class="muted">No file manifest recorded.</span>`;

      const versionTableHtml = `<table class="details-table"><tbody>${[
        ...commonRows,
        detailsRow("Base Model", escapeHtml(v.baseModel)),
        detailsRow("Usage Tips", usageHtml),
        detailsRow("Hash", hashHtml),
        detailsRow("Trigger Words", triggerHtml),
        detailsRow("Model Files", filesHtml),
      ].join("")}</tbody></table>`;

      const galleryCards = v.images
        .map((img) => {
          return `<article class="image-card">
            <div class="image-stage">
              <img src="${escapeHtml(img.url)}" referrerpolicy="no-referrer" loading="lazy" alt="Preview ${img.index}" onclick="openViewer(this.src)" onerror="this.hidden=true;this.nextElementSibling.hidden=false;">
              <div class="image-fallback" hidden>Preview unavailable in browser</div>
            </div>
            <div class="image-info">
              <h3 class="tabular-nums">Image ${img.index}</h3>
              <details>
                <summary>Generation Information</summary>
                <div class="gen-params tabular-nums">
                  <div><b>Seed:</b> ${escapeHtml(img.seed)}</div>
                  <div><b>Checkpoint:</b> ${escapeHtml(img.checkpoint)}</div>
                  <div><b>Steps:</b> ${escapeHtml(img.steps)} · <b>CFG:</b> ${escapeHtml(img.cfgScale)}</div>
                  <div><b>Sampler:</b> ${escapeHtml(img.sampler)}</div>
                  <div><b>Size:</b> ${escapeHtml(img.width)} × ${escapeHtml(img.height)}</div>
                </div>
                <div class="prompt-block">
                  <div class="prompt-head">
                    <span>Positive Prompt</span>
                    <button type="button" class="btn btn-sm" onclick="copyPre(this)">Copy</button>
                  </div>
                  <pre>${escapeHtml(img.positivePrompt)}</pre>
                </div>
                <div class="prompt-block">
                  <div class="prompt-head">
                    <span>Negative Prompt</span>
                    <button type="button" class="btn btn-sm" onclick="copyPre(this)">Copy</button>
                  </div>
                  <pre>${escapeHtml(img.negativePrompt)}</pre>
                </div>
              </details>
            </div>
          </article>`;
        })
        .join("");

      return `<section class="version-section ${idx === 0 ? "active" : ""}" id="version-${escapeHtml(v.id)}">
        <div class="version-details-template" hidden>${versionTableHtml}</div>
        <div class="gallery">${
          galleryCards ||
          '<div class="card" style="grid-column:1/-1;text-align:center;color:var(--text-secondary);">No preview images available for this version.</div>'
        }</div>
      </section>`;
    })
    .join("");

  const initialDetailsTable =
    data.versions.length > 0
      ? ""
      : `<table class="details-table"><tbody>${commonRows.join("")}</tbody></table>`;

  const checkpointsListHtml = data.checkpointFiles.length
    ? data.checkpointFiles
        .map(
          (cp) => `<li>
            <a href="${escapeHtml(cp.url)}" download>${escapeHtml(cp.name)}</a>
            <span class="small-meta tabular-nums">${escapeHtml(cp.sizeText)}</span>
          </li>`
        )
        .join("")
    : `<li style="color:var(--text-secondary);">No local .safetensors weight files stored (metadata-only archive). Enable weights in <a href="/manage#settings">Settings</a> to download weights on repair/update or upload a folder with weights.</li>`;

  const bodyHtml = `
<datalist id="detail-franchise-list">${catalogOptions}</datalist>

<section class="detail-header">
  <div class="detail-actions">
    <a class="btn" id="back-to-library-btn" href="/downloads/index.html">&larr; Back to Library</a>
    <button type="button" class="btn btn-primary" id="toggle-edit-btn">Edit Details</button>
    <button type="button" class="btn" id="repair-lora-btn" ${
      data.storageType === "external" || !data.civitaiModelId
        ? 'disabled title="Available for Civitai-linked managed LoRA archives"'
        : ""
    }>Update / Repair LoRA</button>
    <button type="button" class="btn btn-teal" id="export-zip-btn">Export ZIP</button>
    <button type="button" class="btn" id="copy-comfy-btn" ${data.hasSafetensors ? "" : 'disabled title="No local .safetensors file in this archive"'}>Copy Safetensors to ComfyUI</button>
    <button type="button" class="btn btn-danger" id="remove-comfy-btn" ${data.hasSafetensors ? "" : 'disabled title="No local .safetensors file in this archive"'}>Remove from ComfyUI</button>
    ${
      data.civitaiUrl
        ? `<a class="btn" href="${escapeHtml(data.civitaiUrl)}" target="_blank" rel="noopener noreferrer">Open on Civitai</a>`
        : ""
    }
  </div>
  <div id="detail-job-box" class="detail-job-box" hidden>
    <div style="display:flex;justify-content:space-between;gap:12px;align-items:center;">
      <strong id="detail-job-title">Updating / Repairing LoRA...</strong>
      <span id="detail-job-pct" class="small-meta tabular-nums">0%</span>
    </div>
    <div id="detail-job-msg" class="small-meta" style="margin-top:4px;"></div>
    <div class="detail-progress-track"><div id="detail-job-fill" class="detail-progress-fill"></div></div>
  </div>
  <div id="detail-status" class="status-banner" role="status" style="margin-bottom:12px;"></div>
  <div class="detail-title-row">
    <div>
      <h1 id="detail-display-name">${escapeHtml(data.displayName)}</h1>
      <div class="creator-line">
        ${
          data.creatorAvatar
            ? `<img class="creator-avatar" src="${escapeHtml(data.creatorAvatar)}" referrerpolicy="no-referrer" alt="">`
            : ""
        }
        <span>Created by ${
          data.creatorUrl
            ? `<a href="${escapeHtml(data.creatorUrl)}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(data.creatorName)}</strong></a>`
            : `<strong>${escapeHtml(data.creatorName)}</strong>`
        }</span>
        <span>·</span>
        <span id="detail-franchise-label">${escapeHtml(data.franchise)}</span>
        <span>·</span>
        <span>${escapeHtml(data.storageType === "external" ? "External folder" : "Managed archive")}</span>
      </div>
    </div>
  </div>
</section>

<section class="card edit-drawer" id="edit-drawer" hidden>
  <h2 style="font-size:17px;margin-bottom:12px;">Edit LoRA Metadata</h2>
  <form id="edit-metadata-form">
    <div class="edit-grid">
      <div>
        <label class="field-label" for="edit-name">Display Name</label>
        <input type="text" id="edit-name" value="${escapeHtml(data.displayName)}" required>
      </div>
      <div>
        <label class="field-label" for="edit-franchise">Franchise / Source</label>
        <input type="text" id="edit-franchise" list="detail-franchise-list" value="${escapeHtml(data.franchise)}" required>
      </div>
      <div>
        <label class="field-label" for="edit-franchise-type">Franchise Type (if new)</label>
        <select id="edit-franchise-type">${typeOptions}</select>
      </div>
    </div>
    <div class="edit-grid" style="margin-top:12px;">
      <div>
        <label class="field-label" for="edit-triggers">Curated Trigger Words (comma or newline separated)</label>
        <textarea id="edit-triggers" rows="3" style="font-family:var(--font-mono);font-size:12px;">${escapeHtml(
          data.effectiveTriggerWords.join(", ")
        )}</textarea>
      </div>
      <div>
        <label class="field-label" for="edit-tags">Custom Tags (comma separated)</label>
        <textarea id="edit-tags" rows="3">${escapeHtml(data.effectiveTags.join(", "))}</textarea>
      </div>
    </div>
    <div style="margin-top:12px;">
      <label class="field-label" for="edit-notes">Curator Notes</label>
      <textarea id="edit-notes" rows="3" style="width:100%;" placeholder="Recommended weights, outfit tags, CFG notes...">${escapeHtml(
        data.localEdits.custom_notes || ""
      )}</textarea>
    </div>
    <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;">
      <button type="submit" class="btn btn-primary" id="save-edit-btn">Save Changes</button>
      <button type="button" class="btn" id="cancel-edit-btn">Cancel</button>
    </div>
  </form>
</section>

<section class="card version-bar">
  <div>
    <h2 style="font-size:16px;">Model Versions</h2>
    <div class="small-meta">${data.versions.length} archived version(s)</div>
  </div>
  <select id="versionSelector" onchange="changeVersion(this.value)">${versionOptions}</select>
</section>

${versionSections}

<section class="card" style="margin-bottom:20px;">
  <h2 style="font-size:16px;margin-bottom:8px;">Checkpoint &amp; Weight Files</h2>
  <ul class="checkpoint-list">${checkpointsListHtml}</ul>
</section>

<section class="card" style="margin-bottom:20px;">
  <h2 style="font-size:17px;margin-bottom:10px;">LoRA Details</h2>
  <div id="selectedVersionDetails">${initialDetailsTable}</div>
</section>

<section id="curator-notes-card" class="notes-card" ${data.localEdits.custom_notes ? "" : "hidden"}>
  <h2>Curator Notes</h2>
  <div id="curator-notes-text" class="notes-body">${escapeHtml(data.localEdits.custom_notes || "")}</div>
</section>

<section class="card" style="margin-bottom:20px;">
  <h2 style="font-size:17px;margin-bottom:10px;">LoRA Description</h2>
  <div class="description-body">${data.descriptionHtml}</div>
</section>

<div id="viewer" onclick="closeViewer()"><img id="viewerImage" src="" referrerpolicy="no-referrer" alt=""></div>
`;

  const extraScripts = `<script>
const ENTRY_ID = ${safeJsonForHtml(data.entryId)};
let CURRENT_DISPLAY_NAME = ${safeJsonForHtml(data.displayName)};
const $ = id => document.getElementById(id);

try {
  sessionStorage.setItem('animeLoraReturnArmed', String(ENTRY_ID || ''));
} catch {}

$('back-to-library-btn')?.addEventListener('click', () => {
  try {
    sessionStorage.setItem('animeLoraReturnArmed', String(ENTRY_ID || ''));
  } catch {}
});

document.querySelectorAll('.topbar-nav a, .topbar-brand').forEach(link => {
  link.addEventListener('click', () => {
    const href = String(link.getAttribute('href') || '');
    if (href !== '/downloads/index.html' && href !== '/') {
      try {
        sessionStorage.removeItem('animeLoraReturnArmed');
        sessionStorage.removeItem('animeLoraMainLibraryState');
      } catch {}
    }
  });
});

function setDetailStatus(msg, tone = '') {
  const el = $('detail-status');
  el.textContent = msg || '';
  el.className = 'status-banner' + (tone ? ' ' + tone : '');
}

window.changeVersion = function(id) {
  document.querySelectorAll('.version-section').forEach(sec => sec.classList.remove('active'));
  const target = document.getElementById('version-' + id);
  if (target) {
    target.classList.add('active');
    const tpl = target.querySelector('.version-details-template');
    if (tpl) $('selectedVersionDetails').innerHTML = tpl.innerHTML;
  }
};
const sel = $('versionSelector');
if (sel && sel.options.length > 0) changeVersion(sel.value);

window.openViewer = function(src) {
  $('viewerImage').src = src;
  $('viewer').style.display = 'flex';
};
window.closeViewer = function() {
  $('viewer').style.display = 'none';
};

window.copyPre = btn => window.appCopyText(btn.closest('.prompt-block').querySelector('pre').innerText, btn);
window.copyTrigger = btn => window.appCopyText(btn.closest('.trigger-row').querySelector('.trigger-val').textContent.trim(), btn);
window.copyHash = btn => window.appCopyText(btn.closest('.hash-row').querySelector('code').textContent.trim(), btn);
window.copyAllTriggers = btn => {
  const words = [...btn.closest('td').querySelectorAll('.trigger-val')].map(el => el.textContent.trim());
  if (words.length) window.appCopyText(words.join(', '), btn);
};

// Inline edit drawer
$('toggle-edit-btn').addEventListener('click', () => {
  $('edit-drawer').hidden = !$('edit-drawer').hidden;
});
$('cancel-edit-btn').addEventListener('click', () => {
  $('edit-drawer').hidden = true;
});

function renderTriggerSlotHtml(words) {
  if (!words.length) return '<span class="muted">No trigger words specified.</span>';
  const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  return '<div class="trigger-list">' + words.map(w =>
    '<div class="trigger-row"><span class="trigger-val">' + esc(w) + '</span><button type="button" class="btn btn-sm" onclick="copyTrigger(this)">Copy</button></div>'
  ).join('') + '</div><button type="button" class="btn btn-sm" style="margin-top:8px;" onclick="copyAllTriggers(this)">Copy All</button>';
}

$('edit-metadata-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('save-edit-btn').disabled = true;
  setDetailStatus('Saving LoRA edits...');
  try {
    const res = await fetch('/lora/' + encodeURIComponent(ENTRY_ID) + '/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: $('edit-name').value.trim(),
        anime: $('edit-franchise').value.trim(),
        franchise_type: $('edit-franchise-type').value,
        custom_trigger_words: $('edit-triggers').value,
        custom_tags: $('edit-tags').value,
        custom_notes: $('edit-notes').value
      })
    });
    const payload = await res.json();
    if (!res.ok || !payload.success) throw new Error(payload.error || 'Could not save metadata.');

    CURRENT_DISPLAY_NAME = payload.name;
    $('detail-display-name').textContent = payload.name;
    document.title = payload.name + ' · Anime LoRA Library';
    $('detail-franchise-label').textContent = payload.franchise;

    const notes = payload.local_edits?.custom_notes || '';
    $('curator-notes-text').textContent = notes;
    $('curator-notes-card').hidden = !notes;

    const tags = payload.local_edits?.custom_tags || [];
    document.querySelectorAll('#detail-tags-cell').forEach(el => {
      el.textContent = tags.length ? tags.join(', ') : 'None';
    });

    const words = payload.local_edits?.custom_trigger_words || [];
    const slotHtml = renderTriggerSlotHtml(words);
    document.querySelectorAll('.trigger-cell-slot').forEach(el => { el.innerHTML = slotHtml; });
    if (sel) changeVersion(sel.value);

    $('edit-drawer').hidden = true;
    setDetailStatus('Saved metadata updates locally (raw Civitai Metadata.json preserved).', 'success');
  } catch (err) {
    setDetailStatus(err.message, 'error');
  } finally {
    $('save-edit-btn').disabled = false;
  }
});

// ComfyUI Copy / Remove
$('copy-comfy-btn').addEventListener('click', async () => {
  const btn = $('copy-comfy-btn');
  btn.disabled = true;
  setDetailStatus('Copying .safetensors to ComfyUI...');
  try {
    const sRes = await fetch('/app-settings');
    const settings = await sRes.json();
    const dest = String(settings.comfyui_lora_directory || '').trim();
    if (!dest) throw new Error('Configure your ComfyUI LoRA folder in Manage & Settings first.');
    const vId = sel ? sel.value : null;
    const res = await fetch('/copy-checkpoint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry_id: ENTRY_ID, destination: dest, version_id: vId })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not copy to ComfyUI.');
    const copiedList = Array.isArray(data.copied) ? data.copied.join(', ') : '';
    setDetailStatus(data.message + (copiedList ? '\\nFiles: ' + copiedList : '') + '\\nDestination: ' + data.destination, 'success');
  } catch (err) {
    setDetailStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

$('remove-comfy-btn').addEventListener('click', async () => {
  const ok = await window.appConfirm(
    'Remove from ComfyUI',
    'Remove copied .safetensors files for this LoRA from the configured ComfyUI directory? Your archive copy remains intact.',
    'Remove Copies',
    true
  );
  if (!ok) return;
  const btn = $('remove-comfy-btn');
  btn.disabled = true;
  try {
    const sRes = await fetch('/app-settings');
    const settings = await sRes.json();
    const dest = String(settings.comfyui_lora_directory || '').trim();
    if (!dest) throw new Error('Configure your ComfyUI LoRA folder in Manage & Settings first.');
    const res = await fetch('/remove-comfyui-copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry_id: ENTRY_ID, destination: dest })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not remove from ComfyUI.');
    setDetailStatus(data.message, 'success');
  } catch (err) {
    setDetailStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

// Export ZIP with destination picker
$('export-zip-btn').addEventListener('click', () => {
  window.appExportZip(ENTRY_ID, CURRENT_DISPLAY_NAME);
});

// Single-LoRA Update / Repair
$('repair-lora-btn').addEventListener('click', async () => {
  const btn = $('repair-lora-btn');
  const box = $('detail-job-box');
  btn.disabled = true;
  setDetailStatus('Queueing Update / Repair for this LoRA...');
  try {
    const res = await fetch('/library-maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update', entry_id: ENTRY_ID })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not queue repair/update job.');
    const jobId = data.job_id;
    box.hidden = false;
    setDetailStatus('Update / Repair running in background (Job ' + jobId + ')...');

    const pollTimer = setInterval(async () => {
      try {
        const jRes = await fetch('/download-jobs?job_id=' + encodeURIComponent(jobId), { cache: 'no-store' });
        const jData = await jRes.json();
        const job = jData.job || {};
        const pct = Math.max(0, Math.min(100, Number(job.progress_percent || 0)));
        $('detail-job-title').textContent = 'Update / Repair · ' + String(job.status || 'running').toUpperCase();
        $('detail-job-pct').textContent = pct + '%';
        $('detail-job-msg').textContent = job.message || '';
        $('detail-job-fill').style.width = pct + '%';

        if (job.status === 'completed') {
          clearInterval(pollTimer);
          setDetailStatus('LoRA updated & repaired successfully. Reloading...', 'success');
          setTimeout(() => location.reload(), 800);
        } else if (job.status === 'failed' || job.status === 'cancelled') {
          clearInterval(pollTimer);
          btn.disabled = false;
          setDetailStatus(job.error || job.message || 'Repair / update stopped.', 'error');
        }
      } catch (pollErr) {
        clearInterval(pollTimer);
        btn.disabled = false;
        setDetailStatus(pollErr.message || 'Could not poll job progress.', 'error');
      }
    }, 900);
  } catch (err) {
    btn.disabled = false;
    setDetailStatus(err.message, 'error');
  }
});
</script>`;

  return renderLayout({
    title: `${data.displayName} · Anime LoRA Library`,
    activeNav: "detail",
    extraStyles: DETAIL_STYLES,
    bodyHtml,
    extraScripts,
  });
}
