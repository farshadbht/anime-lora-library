import { renderLayout } from "./views/layout.js";

const DC_STYLES = `
.dc-head { margin-bottom: 18px; }
.dc-head h1 { font-size: 24px; margin-bottom: 4px; }
.dc-toolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 16px; }
.dc-stats { margin-left: auto; color: var(--text-secondary); font-size: 12px; }
.jobs-list { display: grid; gap: 12px; }
.job-card { background: var(--bg-surface); border: 1px solid var(--border-hairline); border-radius: 10px; padding: 16px; }
.job-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
.job-title { font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
.job-id { font-size: 11px; color: var(--text-muted); margin-top: 3px; font-family: var(--font-mono); }
.job-badge {
  font-size: 11px;
  padding: 4px 9px;
  border-radius: 6px;
  background: var(--accent-iris-dim);
  color: #decaf8;
  white-space: nowrap;
  font-weight: 500;
}
.job-badge.completed { background: rgba(52, 126, 117, 0.2); color: #9de2d8; }
.job-badge.failed, .job-badge.cancelled, .job-badge.completed_with_errors {
  background: rgba(184, 75, 89, 0.2);
  color: #f6bec5;
}
.job-badge.paused { background: rgba(199, 156, 73, 0.2); color: #f0d797; }
.job-msg { font-size: 12px; color: var(--text-secondary); margin: 10px 0 6px; line-height: 1.5; }
.track { height: 8px; background: var(--bg-canvas); border-radius: 99px; overflow: hidden; }
.fill { height: 100%; width: 0; background: var(--accent-iris); transition: width 0.2s; }
.fill.indeterminate { width: 30%; animation: dc-slide 1.2s ease-in-out infinite alternate; }
@keyframes dc-slide { from { transform: translateX(0); } to { transform: translateX(230%); } }
.job-details { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 8px; color: var(--text-secondary); font-size: 11px; }
.job-controls { display: flex; gap: 7px; flex-wrap: wrap; margin-top: 12px; }
.asset-errors { margin-top: 10px; color: #f1b3bb; font-size: 12px; line-height: 1.5; }
.asset-errors summary { cursor: pointer; }
.empty-jobs {
  padding: 36px 20px;
  text-align: center;
  color: var(--text-secondary);
  background: var(--bg-surface);
  border: 1px dashed var(--border-strong);
  border-radius: 10px;
}
@media (max-width: 560px) { .dc-stats { width: 100%; margin-left: 0; } }
`;

export function renderDownloadCenterPage(): string {
  const bodyHtml = `
<div class="dc-head">
  <h1>Download Center</h1>
  <div class="small-meta">Monitor and control Civitai downloads, health checks, and repair/update jobs running in the background.</div>
</div>

<div class="dc-toolbar">
  <button type="button" class="btn" id="refresh">Refresh</button>
  <button type="button" class="btn" id="pause-all">Pause active</button>
  <button type="button" class="btn" id="resume-all">Resume paused</button>
  <button type="button" class="btn btn-danger" id="cancel-all">Cancel active</button>
  <span id="stats" class="dc-stats tabular-nums"></span>
</div>

<div id="error" class="status-banner error" role="status" style="margin-bottom:14px;"></div>
<div id="empty" class="empty-jobs" hidden>No download or maintenance jobs yet. Start one from the Library or Bulk Import page.</div>
<div id="jobs" class="jobs-list"></div>
`;

  const extraScripts = `<script>
const $ = id => document.getElementById(id);
let latestJobs = [];
const terminal = new Set(['completed', 'completed_with_errors', 'failed', 'cancelled']);

function bytes(value) {
  const n = Number(value || 0);
  if (n < 1024) return n + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = n / 1024, i = 0;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return size.toFixed(size >= 100 ? 0 : 1) + ' ' + units[i];
}
function eta(value) {
  const n = Math.max(0, Math.round(Number(value || 0))), m = Math.floor(n / 60), s = n % 60;
  return m ? m + 'm ' + s + 's' : s + 's';
}
async function control(jobId, action) {
  const response = await fetch('/download-control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job_id: jobId, action })
  });
  const payload = await response.json();
  if (!response.ok || !payload.success) throw new Error(payload.error || 'Could not update this job.');
  return payload.job;
}
function addAction(container, job, action, label, danger = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.className = danger ? 'btn btn-sm btn-danger' : 'btn btn-sm';
  button.addEventListener('click', async () => {
    button.disabled = true;
    if (action === 'cancel') {
      const ok = await window.appConfirm(
        'Cancel Download',
        'Cancel this job? Safe partial files are kept for later retries.',
        'Cancel Job',
        true
      );
      if (!ok) { button.disabled = false; return; }
    }
    try { await control(job.job_id, action); await refresh(); }
    catch (error) { $('error').textContent = error.message; }
    finally { button.disabled = false; }
  });
  container.appendChild(button);
}
function renderJob(job) {
  const card = document.createElement('section');
  card.className = 'job-card';
  const head = document.createElement('div');
  head.className = 'job-head';
  const titleWrap = document.createElement('div');
  const title = document.createElement('div');
  title.className = 'job-title';
  title.textContent = (job.model_name || (job.result && job.result.model) || (['checking', 'updating'].includes(job.stage) ? 'Library maintenance' : 'LoRA download')) + ' · ' + (job.stage || job.status || '');
  const id = document.createElement('div');
  id.className = 'job-id';
  id.textContent = 'Job ' + job.job_id;
  titleWrap.append(title, id);

  const badge = document.createElement('span');
  badge.className = 'job-badge ' + job.status;
  badge.textContent = (job.status || 'unknown').replaceAll('_', ' ');
  head.append(titleWrap, badge);
  card.append(head);

  const message = document.createElement('div');
  message.className = 'job-msg';
  message.textContent = job.error || job.message || '';
  card.append(message);

  const track = document.createElement('div');
  track.className = 'track';
  const fill = document.createElement('div');
  fill.className = 'fill';
  const percent = job.asset_progress_percent ?? job.progress_percent;
  if (percent == null && !terminal.has(job.status)) fill.classList.add('indeterminate');
  else fill.style.width = Math.max(0, Math.min(100, Number(percent || 0))) + '%';
  track.append(fill);
  card.append(track);

  const details = document.createElement('div');
  details.className = 'job-details tabular-nums';
  const info = [];
  if (job.asset_name) info.push('File: ' + job.asset_name);
  if (job.downloaded_bytes != null) info.push('Downloaded: ' + bytes(job.downloaded_bytes) + (job.total_bytes ? ' / ' + bytes(job.total_bytes) : ''));
  if (job.speed_bytes_per_second > 0) info.push('Speed: ' + bytes(job.speed_bytes_per_second) + '/s');
  if (job.eta_seconds != null) info.push('ETA: ' + eta(job.eta_seconds));
  if (job.version_total) info.push('Version: ' + (job.version_index || 1) + ' / ' + job.version_total);
  if (job.result && job.result.errors) info.push('Asset errors: ' + job.result.errors);
  details.textContent = info.join(' · ');
  card.append(details);

  if (job.result && Array.isArray(job.result.error_details) && job.result.error_details.length) {
    const errors = document.createElement('details');
    errors.className = 'asset-errors';
    const summary = document.createElement('summary');
    summary.textContent = job.result.error_details.length + ' asset error(s) · View details';
    const list = document.createElement('ul');
    job.result.error_details.forEach(msg => {
      const item = document.createElement('li');
      item.textContent = msg;
      list.appendChild(item);
    });
    errors.append(summary, list);
    card.append(errors);
  }

  const actions = document.createElement('div');
  actions.className = 'job-controls';
  if (job.can_pause) addAction(actions, job, 'pause', 'Pause');
  if (job.can_resume) addAction(actions, job, 'resume', 'Resume');
  if (job.can_cancel) addAction(actions, job, 'cancel', 'Cancel', true);
  if (job.result && job.result.url) {
    const openLink = document.createElement('a');
    openLink.className = 'btn btn-sm btn-primary';
    openLink.href = job.result.url;
    openLink.textContent = 'Open LoRA Page';
    actions.appendChild(openLink);
  }
  if (actions.children.length) card.append(actions);
  return card;
}
function updateToolbar() {
  const active = latestJobs.filter(j => ['queued', 'running', 'cancelling'].includes(j.status));
  const paused = latestJobs.filter(j => j.status === 'paused');
  $('pause-all').hidden = !active.some(j => j.can_pause);
  $('resume-all').hidden = !paused.length;
  $('cancel-all').hidden = !active.length && !paused.length;
  const completed = latestJobs.filter(j => j.status === 'completed').length;
  const errors = latestJobs.filter(j => j.status === 'completed_with_errors').length;
  const failed = latestJobs.filter(j => j.status === 'failed').length;
  $('stats').textContent = active.length + ' active · ' + paused.length + ' paused · ' + completed + ' completed · ' + errors + ' with errors · ' + failed + ' failed · ' + latestJobs.length + ' total';
}
async function refresh() {
  try {
    const response = await fetch('/download-jobs', { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || 'Could not load download jobs.');
    latestJobs = payload.jobs || [];
    $('error').textContent = '';
    $('jobs').replaceChildren(...latestJobs.map(renderJob));
    $('empty').hidden = latestJobs.length > 0;
    updateToolbar();
    if (latestJobs.some(j => ['queued', 'running', 'cancelling'].includes(j.status))) window.setTimeout(refresh, 1000);
  } catch (error) {
    $('error').textContent = error.message;
    window.setTimeout(refresh, 2500);
  }
}
async function controlAll(action) {
  const jobs = latestJobs.filter(j => action === 'pause' ? ['queued', 'running'].includes(j.status) : action === 'resume' ? j.status === 'paused' : ['queued', 'running', 'paused'].includes(j.status));
  for (const job of jobs) { try { await control(job.job_id, action); } catch (_error) {} }
  await refresh();
}
$('pause-all').addEventListener('click', () => controlAll('pause'));
$('resume-all').addEventListener('click', () => controlAll('resume'));
$('cancel-all').addEventListener('click', async () => {
  const ok = await window.appConfirm(
    'Cancel All Downloads',
    'Cancel all queued and active downloads? Safe partial files will be kept for later retries.',
    'Cancel All',
    true
  );
  if (!ok) return;
  await controlAll('cancel');
});
$('refresh').addEventListener('click', refresh);
refresh();
</script>`;

  return renderLayout({
    title: "Download Center · Anime LoRA Library",
    activeNav: "downloads",
    extraStyles: DC_STYLES,
    bodyHtml,
    extraScripts,
  });
}
