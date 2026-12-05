import { renderLayout } from "./views/layout.js";

const BULK_STYLES = `
.bulk-head { margin-bottom: 18px; }
.bulk-head h1 { font-size: 24px; margin-bottom: 4px; }
.controls { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
#paste { width: 100%; min-height: 95px; margin: 12px 0; font-family: var(--font-mono); font-size: 12px; }
.bulk-table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 13px; }
.bulk-table th, .bulk-table td { text-align: left; padding: 10px; border-bottom: 1px solid var(--border-hairline); vertical-align: top; }
.bulk-table th { color: #d5baf8; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; }
.bulk-table td input { width: 100%; }
#preview { overflow-x: auto; margin-top: 18px; }
.row-status { font-size: 12px; color: var(--text-secondary); min-width: 190px; }
.row-status.error { color: #f6bec5; }
.row-status.done { color: #9de2d8; }
.progress-track { height: 7px; background: var(--bg-canvas); border-radius: 99px; overflow: hidden; margin: 7px 0 4px; min-width: 150px; }
.progress-fill { height: 100%; width: 0; background: var(--accent-iris); transition: width 0.25s; }
.progress-fill.indeterminate { width: 35%; animation: bulk-slide 1.2s ease-in-out infinite alternate; }
@keyframes bulk-slide { from { transform: translateX(0); } to { transform: translateX(185%); } }
.progress-meta { font-size: 11px; color: var(--text-secondary); line-height: 1.5; }
.batch-progress { margin: 14px 0 8px; padding: 14px; background: var(--bg-elevated); border: 1px solid var(--border-hairline); border-radius: 8px; }
.batch-track { height: 9px; background: var(--bg-canvas); border-radius: 99px; overflow: hidden; margin: 9px 0; }
.batch-fill { height: 100%; width: 0; background: var(--accent-iris); transition: width 0.25s; }
.batch-stats { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--text-secondary); }
.job-controls, .batch-controls { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
`;

export function renderBulkImportPage(): string {
  const bodyHtml = `
<div class="bulk-head">
  <h1>Bulk LoRA Downloader</h1>
  <div class="small-meta">Import Chrome bookmarks HTML or paste Civitai links. Bookmark folder names become franchise categories; bookmark titles identify characters.</div>
</div>

<section class="card">
  <h2 style="font-size:17px;margin-bottom:6px;">1. Import Chrome Bookmarks or Civitai URLs</h2>
  <p class="muted" style="margin-top:0;">In Chrome, open Bookmark Manager (Ctrl+Shift+O), click the three-dot menu, choose Export bookmarks, then select the exported HTML file below — or paste Civitai model URLs directly.</p>
  <div class="controls">
    <input id="file" type="file" accept=".html,.htm,text/html">
    <button type="button" class="btn btn-primary" id="parse-file">Read bookmarks file</button>
  </div>
  <textarea id="paste" placeholder="Or paste Civitai URLs, one per line..."></textarea>
  <div class="controls">
    <button type="button" class="btn btn-primary" id="parse-links">Parse pasted links</button>
    <button type="button" class="btn" id="clear">Clear</button>
  </div>
  <div id="status" class="status-banner" role="status" style="margin-top:12px;"></div>
</section>

<section class="card" id="preview" hidden>
  <h2 style="font-size:17px;margin-bottom:6px;">2. Review &amp; Queue</h2>
  <p class="muted" style="margin-top:0;">Edit character names and franchise categories below before queueing downloads.</p>
  <div class="controls">
    <button type="button" class="btn btn-primary" id="queue">Queue selected downloads</button>
    <span id="count" class="small-meta tabular-nums"></span>
  </div>
  <div id="batch-progress" class="batch-progress" hidden>
    <strong id="batch-heading">Download progress</strong>
    <div class="batch-track"><div id="batch-fill" class="batch-fill"></div></div>
    <div id="batch-stats" class="batch-stats tabular-nums"></div>
    <div id="batch-current" class="progress-meta"></div>
    <div id="batch-controls" class="batch-controls" hidden>
      <button type="button" class="btn btn-sm" data-action="pause">Pause all</button>
      <button type="button" class="btn btn-sm" data-action="resume" hidden>Resume all</button>
      <button type="button" class="btn btn-sm btn-danger" data-action="cancel">Cancel remaining</button>
    </div>
  </div>
  <table class="bulk-table">
    <thead>
      <tr>
        <th><input type="checkbox" id="all" checked></th>
        <th>Character name</th>
        <th>Franchise category</th>
        <th>Bookmark title / URL</th>
        <th>Status</th>
      </tr>
    </thead>
    <tbody id="rows"></tbody>
  </table>
</section>
`;

  const extraScripts = `<script>
const $ = id => document.getElementById(id);
let entries = [];
let seenLinks = new Set();
let duplicateCount = 0;
let enrichRunToken = 0;
let queueStarted = false;

function hasLatin(s) { return /[A-Za-z]/.test(s || ''); }
function preferEnglish(text) {
  let s = String(text || '').trim().replace(/^#+\\s*/, '');
  const groups = [...s.matchAll(/([^()（）]+?)\\s*[（(]([^()（）]+)[）)]/g)];
  for (const m of groups) {
    const a = m[1].trim(), b = m[2].trim();
    if (hasLatin(a) && !hasLatin(b)) return a;
    if (!hasLatin(a) && hasLatin(b)) return b;
  }
  const parts = s.split(/\\s*(?:\\/|｜|\\|)\\s*/).filter(Boolean);
  if (parts.length > 1) {
    const english = parts.find(hasLatin);
    if (english) return english;
  }
  return s;
}
function parseTitle(title, category) {
  let raw = String(title || '').trim().replace(/^#+\\s*/, '');
  const tagMatch = raw.match(/\\s*\\|\\s*(\\[[^\\]]+\\])\\s*$/);
  if (tagMatch) raw = raw.slice(0, tagMatch.index).trim();
  let character = raw, alternate = '';
  const m = raw.match(/^(.+?)\\s*[（(]([^()（）]+)[）)]\\s*$/);
  if (m) {
    const first = m[1].trim(), inside = m[2].trim(), cat = String(category || '').trim().toLocaleLowerCase();
    const detail = inside.toLocaleLowerCase();
    const isFranchiseDetail = cat && (cat.includes(detail) || detail.includes(cat));
    if (isFranchiseDetail) { character = preferEnglish(first); }
    else if (!hasLatin(first) && hasLatin(inside)) { character = inside; alternate = first; }
    else { character = preferEnglish(first); alternate = hasLatin(first) ? inside : ''; }
  } else {
    character = preferEnglish(raw);
  }
  return { character: character || raw, alternate, tag: tagMatch ? tagMatch[1] : '', original: String(title || '') };
}
function addEntry(url, title, category) {
  if (!/^https:\\/\\/(www\\.)?civitai\\.(com|red)\\/models\\/\\d+/i.test(url)) return;
  const parsedUrl = new URL(url);
  const modelVersion = parsedUrl.searchParams.get('modelVersionId') || '';
  const key = parsedUrl.pathname.toLowerCase() + '?modelVersionId=' + modelVersion;
  if (seenLinks.has(key)) { duplicateCount++; return; }
  seenLinks.add(key);
  const isUrlTitle = !title || /^https?:\\/\\//i.test(title.trim());
  const parsed = parseTitle(isUrlTitle ? '' : title, category);
  entries.push({
    url,
    title: title || url,
    character: isUrlTitle ? '' : parsed.character,
    alternate: parsed.alternate,
    tag: parsed.tag,
    category: category || 'Uncategorized',
    franchise_type: 'Anime / Manga',
    charDirty: false,
    catDirty: false,
    selected: true,
    status: 'Ready',
    jobId: null
  });
}
function parseBookmarks(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  entries = []; seenLinks = new Set(); duplicateCount = 0;
  function walk(dl, folder) {
    for (const dt of [...dl.children]) {
      if (dt.tagName !== 'DT') continue;
      const heading = dt.querySelector(':scope > H3');
      const anchor = dt.querySelector(':scope > A');
      const child = dt.querySelector(':scope > DL');
      if (heading && child) { walk(child, preferEnglish(heading.textContent.trim()) || folder); }
      else if (anchor) addEntry(anchor.href, anchor.textContent.trim(), folder);
    }
  }
  const root = doc.querySelector('DL');
  if (root) walk(root, 'Uncategorized');
  render();
  enrichEntriesWithMetadata('bookmark');
}
function parsePasted() {
  entries = []; seenLinks = new Set(); duplicateCount = 0; queueStarted = false;
  const lines = $('paste').value.split(/\\r?\\n/);
  for (const line of lines) {
    const match = line.match(/https:\\/\\/(?:www\\.)?civitai\\.(?:com|red)\\/models\\/\\d+(?:\\?[^\\s]*)?/i);
    if (match) addEntry(match[0], match[0], 'Uncategorized');
  }
  render();
  enrichEntriesWithMetadata('paste');
}
function render() {
  $('preview').hidden = !entries.length;
  $('rows').innerHTML = '';
  entries.forEach((e, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td><input type="checkbox" class="pick" checked></td><td><input class="character"></td><td><input class="category"></td><td><div class="small-meta"></div><a target="_blank" rel="noopener noreferrer"></a><div class="small-meta alt"></div></td><td><div class="row-status">Ready</div><div class="progress-track" hidden><div class="progress-fill"></div></div><div class="progress-meta"></div><div class="job-controls" hidden><button type="button" class="btn btn-sm" data-action="pause">Pause</button><button type="button" class="btn btn-sm" data-action="resume" hidden>Resume</button><button type="button" class="btn btn-sm btn-danger" data-action="cancel">Cancel</button></div></td>';
    tr.querySelector('.character').value = e.character;
    tr.querySelector('.character').placeholder = 'Auto-detect from Civitai title';
    tr.querySelector('.category').value = e.category;
    tr.querySelector('td .small-meta').textContent = e.title + (e.tag ? ' · ' + e.tag : '');
    const a = tr.querySelector('a'); a.href = e.url; a.textContent = e.url;
    tr.querySelector('.alt').textContent = e.alternate ? 'Alternate name: ' + e.alternate : '';
    tr.querySelector('.pick').checked = e.selected;
    tr.dataset.index = i;
    $('rows').appendChild(tr);
  });
  $('count').textContent = entries.length + ' bookmark(s) found' + (duplicateCount ? ' · ' + duplicateCount + ' duplicate(s) ignored' : '');
}
$('rows').addEventListener('input', event => {
  const tr = event.target.closest('tr');
  if (!tr) return;
  const e = entries[Number(tr.dataset.index)];
  if (!e) return;
  if (event.target.classList.contains('character')) {
    e.charDirty = true;
    e.character = event.target.value;
  } else if (event.target.classList.contains('category')) {
    e.catDirty = true;
    e.category = event.target.value;
  }
});
async function enrichEntriesWithMetadata(mode) {
  const token = ++enrichRunToken;
  const targets = entries
    .map((e, idx) => ({ e, idx }))
    .filter(({ e }) => !e.character.trim() || e.category === 'Uncategorized');
  if (!targets.length) return;
  let resolvedCount = 0;
  let cursor = 0;
  async function worker() {
    while (cursor < targets.length && token === enrichRunToken) {
      const current = targets[cursor++];
      const { e, idx } = current;
      try {
        const res = await fetch('/resolve-civitai-metadata', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: e.url, fetch_remote: true })
        });
        const data = await res.json();
        if (token !== enrichRunToken) return;
        if (!res.ok || !data.success) continue;
        if (data.franchise_type) e.franchise_type = data.franchise_type;
        const tr = $('rows').children[idx];
        if (!e.charDirty && !e.character.trim() && data.character_name) {
          e.character = data.character_name;
          if (tr) tr.querySelector('.character').value = data.character_name;
        }
        if (!e.catDirty && (!e.category || e.category === 'Uncategorized') && data.franchise) {
          e.category = data.franchise;
          if (tr) tr.querySelector('.category').value = data.franchise;
        }
        if (tr) {
          const titleEl = tr.querySelector('td .small-meta');
          if (titleEl && data.model_name && /^https?:\\/\\//i.test(e.title)) {
            titleEl.textContent = data.model_name + (e.tag ? ' · ' + e.tag : '');
          }
          const altEl = tr.querySelector('.alt');
          if (altEl && data.already_in_library && !altEl.textContent) {
            altEl.textContent = 'Already in library (' + data.already_in_library.franchise + ')';
          }
        }
        if (data.character_name || data.franchise) resolvedCount++;
      } catch (_err) {
        // ignore network lookup errors and keep editable fields intact
      }
    }
  }
  const workers = Array.from({ length: Math.min(3, targets.length) }, () => worker());
  await Promise.all(workers);
  if (token === enrichRunToken && !queueStarted && resolvedCount > 0) {
    const noun = mode === 'paste' ? 'link(s)' : 'bookmark(s)';
    $('status').textContent = entries.length + ' Civitai ' + noun + ' found · Auto-recognized metadata for ' + resolvedCount + ' item(s).';
  }
}
$('parse-file').onclick = async () => {
  const f = $('file').files[0];
  if (!f) { $('status').textContent = 'Choose the Chrome bookmarks HTML file first.'; return; }
  try {
    queueStarted = false;
    parseBookmarks(await f.text());
    $('status').textContent = entries.length + ' Civitai bookmark(s) found. Check categories and names before queueing.';
  } catch (e) {
    $('status').textContent = 'Could not read bookmarks: ' + e.message;
  }
};
$('parse-links').onclick = () => { parsePasted(); $('status').textContent = entries.length + ' Civitai link(s) found.'; };
$('clear').onclick = () => {
  enrichRunToken++;
  queueStarted = false;
  entries = []; seenLinks = new Set(); duplicateCount = 0;
  $('rows').innerHTML = ''; $('preview').hidden = true; $('status').textContent = '';
  $('paste').value = ''; $('file').value = '';
};
$('all').onchange = () => document.querySelectorAll('.pick').forEach(x => { x.checked = $('all').checked; });

function formatBytes(value) {
  if (!Number.isFinite(Number(value)) || Number(value) < 0) return '';
  const n = Number(value);
  if (n < 1024) return n + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = n / 1024, index = 0;
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index++; }
  return size.toFixed(size >= 100 ? 0 : 1) + ' ' + units[index];
}
function formatEta(seconds) {
  if (!Number.isFinite(Number(seconds)) || seconds < 0) return '';
  const total = Math.round(Number(seconds)), mins = Math.floor(total / 60), secs = total % 60;
  return mins ? mins + 'm ' + secs + 's' : secs + 's';
}
function updateBatchSummary() {
  const tracked = entries.filter(e => e.jobId);
  const box = $('batch-progress');
  box.hidden = !tracked.length;
  if (!tracked.length) return;
  let completed = 0, withErrors = 0, failed = 0, cancelled = 0, running = 0, queued = 0, paused = 0, activeFraction = 0, current = '';
  for (const e of tracked) {
    const j = e.lastJob || {};
    if (j.status === 'completed') completed++;
    else if (j.status === 'completed_with_errors') withErrors++;
    else if (j.status === 'failed') failed++;
    else if (j.status === 'cancelled') cancelled++;
    else if (j.status === 'paused') { paused++; activeFraction += Number(j.asset_progress_percent || 0) / 100; }
    else if (j.status === 'running' || j.status === 'cancelling') { running++; activeFraction += Number(j.asset_progress_percent || 0) / 100; current = j.asset_name || j.message || 'Preparing download...'; }
    else if (j.status === 'queued') queued++;
  }
  const total = tracked.length, finished = completed + withErrors + failed + cancelled;
  const percent = Math.min(100, Math.round((finished + activeFraction) / total * 100));
  $('batch-fill').style.width = percent + '%';
  $('batch-heading').textContent = 'Overall progress · ' + percent + '%';
  $('batch-stats').textContent = completed + ' completed · ' + withErrors + ' with errors · ' + running + ' active · ' + queued + ' queued · ' + paused + ' paused · ' + cancelled + ' cancelled · ' + failed + ' failed · ' + total + ' total';
  $('batch-current').textContent = running ? 'Currently active: ' + current : (paused ? 'One or more downloads are paused' : (queued ? 'Next in queue: waiting for current download to finish' : (finished === total ? 'Batch finished.' : '')));
  const controls = $('batch-controls');
  controls.hidden = !(queued || running || paused);
  controls.querySelector('[data-action="pause"]').hidden = !(queued || running);
  controls.querySelector('[data-action="resume"]').hidden = !paused;
  controls.querySelector('[data-action="cancel"]').hidden = !(queued || running || paused);
}
async function controlDownload(jobId, action) {
  const response = await fetch('/download-control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job_id: jobId, action })
  });
  const payload = await response.json();
  if (!response.ok || !payload.success) throw new Error(payload.error || 'Could not update download.');
  return payload.job;
}
$('rows').addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const tr = button.closest('tr');
  const e = entries[Number(tr.dataset.index)];
  if (!e || !e.jobId) return;
  button.disabled = true;
  try { await controlDownload(e.jobId, button.dataset.action); await refreshJobs(); }
  catch (error) { tr.querySelector('.row-status').textContent = error.message; }
  finally { button.disabled = false; }
});
$('batch-controls').addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'cancel') {
    const ok = await window.appConfirm('Cancel Remaining Downloads', 'Cancel all queued and active downloads in this batch?', 'Cancel All', true);
    if (!ok) return;
  }
  button.disabled = true;
  try {
    for (const e of entries.filter(item => item.jobId)) {
      let job = e.lastJob;
      if (!job) {
        const response = await fetch('/download-status?job_id=' + encodeURIComponent(e.jobId));
        const payload = await response.json();
        job = payload.job;
      }
      if (!job) continue;
      const shouldControl = action === 'pause' ? ['queued', 'running'].includes(job.status) : action === 'resume' ? job.status === 'paused' : ['queued', 'running', 'paused', 'cancelling'].includes(job.status);
      if (shouldControl) { try { await controlDownload(e.jobId, action); } catch (_error) {} }
    }
    await refreshJobs();
  } finally { button.disabled = false; }
});
async function refreshJobs() {
  let active = false;
  const rows = [...$('rows').children];
  await Promise.all(rows.map(async tr => {
    const e = entries[Number(tr.dataset.index)];
    if (!e.jobId) return;
    try {
      const response = await fetch('/download-status?job_id=' + encodeURIComponent(e.jobId));
      const payload = await response.json();
      if (!response.ok || !payload.job) return;
      const job = payload.job;
      e.lastJob = job;
      const status = tr.querySelector('.row-status'), track = tr.querySelector('.progress-track'), fill = tr.querySelector('.progress-fill'), meta = tr.querySelector('.progress-meta');
      const controls = tr.querySelector('.job-controls');
      let label = job.status === 'queued' ? 'Queued' : job.status === 'running' ? (job.stage || 'Downloading') : job.status === 'paused' ? 'Paused' : job.status === 'cancelling' ? 'Cancelling' : job.status === 'completed' ? 'Completed' : job.status === 'completed_with_errors' ? 'Completed with errors' : job.status === 'cancelled' ? 'Cancelled' : job.status === 'failed' ? 'Failed' : (job.message || job.status);
      if (job.status === 'completed_with_errors' && job.result && job.result.errors) label += ' · ' + job.result.errors + ' asset error(s)';
      status.textContent = label + (job.error ? ': ' + job.error : '');
      status.className = 'row-status ' + (['failed', 'completed_with_errors', 'cancelled'].includes(job.status) ? 'error' : job.status === 'completed' ? 'done' : '');
      controls.hidden = ['completed', 'completed_with_errors', 'failed', 'cancelled'].includes(job.status);
      controls.querySelector('[data-action="pause"]').hidden = !['queued', 'running'].includes(job.status);
      controls.querySelector('[data-action="resume"]').hidden = job.status !== 'paused';
      controls.querySelector('[data-action="cancel"]').hidden = !job.can_cancel || job.status === 'cancelling';
      if (['running', 'queued', 'paused', 'cancelling'].includes(job.status)) {
        track.hidden = false;
        const pct = job.asset_progress_percent;
        fill.classList.toggle('indeterminate', pct == null);
        fill.style.width = pct == null ? '35%' : Math.max(0, Math.min(100, Number(pct))) + '%';
        const bytesText = job.total_bytes ? formatBytes(job.downloaded_bytes || 0) + ' / ' + formatBytes(job.total_bytes) : formatBytes(job.downloaded_bytes || 0);
        const speed = job.speed_bytes_per_second ? formatBytes(job.speed_bytes_per_second) + '/s' : '';
        const etaText = job.eta_seconds != null ? 'ETA ' + formatEta(job.eta_seconds) : '';
        meta.textContent = [job.asset_name || job.message, bytesText, pct != null ? Number(pct).toFixed(1) + '%' : '', speed, etaText].filter(Boolean).join(' · ');
      } else {
        track.hidden = !['completed', 'completed_with_errors', 'failed', 'cancelled'].includes(job.status);
        fill.classList.remove('indeterminate');
        fill.style.width = ['completed', 'completed_with_errors'].includes(job.status) ? '100%' : '0%';
        meta.textContent = job.status === 'completed_with_errors' && job.result ? 'Processed with ' + (job.result.errors || 0) + ' asset error(s)' : job.status === 'completed' ? 'All assets processed' : (job.message || '');
      }
      if (['queued', 'running', 'cancelling'].includes(job.status)) active = true;
    } catch (_error) { active = true; }
  }));
  updateBatchSummary();
  if (active) window.setTimeout(refreshJobs, 1000);
}
$('queue').onclick = async () => {
  const trs = [...$('rows').children];
  const selected = trs.filter(tr => tr.querySelector('.pick').checked);
  if (!selected.length) return;
  queueStarted = true;
  $('queue').disabled = true;
  let queued = 0;
  const selectedCount = selected.length;
  for (const tr of selected) {
    const e = entries[Number(tr.dataset.index)];
    const character = tr.querySelector('.character').value.trim();
    const anime = tr.querySelector('.category').value.trim();
    const status = tr.querySelector('.row-status');
    if (!anime) { status.textContent = 'Missing category'; status.className = 'row-status error'; continue; }
    status.textContent = 'Submitting...';
    try {
      const response = await fetch('/start-download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: e.url, anime, character_name: character || null, franchise_type: e.franchise_type || 'Anime / Manga' })
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Could not queue');
      queued++;
      e.jobId = result.job_id;
      status.textContent = 'Queued · ' + result.job_id;
      status.className = 'row-status done';
    } catch (err) {
      status.textContent = 'Error: ' + err.message;
      status.className = 'row-status error';
    }
  }
  $('queue').disabled = false;
  $('status').textContent = queued + ' of ' + selectedCount + ' download(s) queued. Live progress is shown below.';
  if (queued) { updateBatchSummary(); refreshJobs(); }
};
</script>`;

  return renderLayout({
    title: "Bulk LoRA Import · Anime LoRA Library",
    activeNav: "bulk",
    extraStyles: BULK_STYLES,
    bodyHtml,
    extraScripts,
  });
}
