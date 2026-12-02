import { injectEditContextMenu } from "../editContextMenu.js";

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeJsonForHtml(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

export type ActiveNavSection = "library" | "downloads" | "bulk" | "manage" | "detail";

export const SHARED_STYLES = `
:root {
  --bg-canvas: #13141a;
  --bg-surface: #1c1d26;
  --bg-elevated: #22232f;
  --bg-input: #14151c;
  --bg-hover: #292b39;
  --border-hairline: #2e303d;
  --border-strong: #434659;
  --text-primary: #f0f0f5;
  --text-secondary: #989ba8;
  --text-muted: #6f7280;
  --accent-iris: #9b70d0;
  --accent-iris-hover: #7d56b2;
  --accent-iris-dim: rgba(155, 112, 208, 0.14);
  --accent-teal: #347e75;
  --accent-teal-hover: #2b6861;
  --accent-crimson: #b84b59;
  --accent-crimson-hover: #963a46;
  --accent-amber: #c79c49;
  --font-display: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
  --font-sans: 'Public Sans', -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--bg-canvas);
  color: var(--text-primary);
  font-family: var(--font-sans);
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
h1, h2, h3, h4 {
  font-family: var(--font-display);
  margin: 0;
  letter-spacing: -0.015em;
}
code, pre, .mono, .tabular {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.tabular-nums { font-variant-numeric: tabular-nums; }
a { color: #c7a9ef; text-decoration: none; }
a:hover { color: #dfd0f8; text-decoration: underline; }

.app-topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  height: 56px;
  background: rgba(28, 29, 38, 0.94);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--border-hairline);
  padding: 0 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.topbar-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-primary);
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 15px;
  text-decoration: none;
  white-space: nowrap;
}
.topbar-brand:hover { text-decoration: none; color: #fff; }
.topbar-brand img {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  object-fit: cover;
}
.topbar-nav {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
}
.topbar-nav a {
  padding: 6px 12px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-secondary);
  white-space: nowrap;
  transition: background 0.15s, color 0.15s;
}
.topbar-nav a:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
  text-decoration: none;
}
.topbar-nav a.active {
  background: var(--accent-iris-dim);
  color: #e6d7fa;
  border: 1px solid rgba(155, 112, 208, 0.35);
}
.topbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}

.page-shell {
  max-width: 1400px;
  margin: 0 auto;
  padding: 24px;
}
.card {
  background: var(--bg-surface);
  border: 1px solid var(--border-hairline);
  border-radius: 10px;
  padding: 20px;
}
.card-subtle {
  background: var(--bg-elevated);
  border: 1px solid var(--border-hairline);
  border-radius: 8px;
  padding: 16px;
}
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  padding: 8px 14px;
  background: var(--bg-elevated);
  color: var(--text-primary);
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  text-decoration: none;
  white-space: nowrap;
  transition: background 0.15s, border-color 0.15s, opacity 0.15s;
}
.btn:hover:not(:disabled) {
  background: var(--bg-hover);
  border-color: #5b5f77;
  text-decoration: none;
}
.btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}
.btn-primary {
  background: var(--accent-iris);
  border-color: var(--accent-iris);
  color: #110d18;
  font-weight: 600;
}
.btn-primary:hover:not(:disabled) {
  background: #ad84e0;
  border-color: #ad84e0;
  color: #0e0a14;
}
.btn-teal {
  background: var(--accent-teal);
  border-color: var(--accent-teal);
  color: #fff;
  font-weight: 600;
}
.btn-teal:hover:not(:disabled) {
  background: #40958b;
  border-color: #40958b;
}
.btn-danger {
  background: rgba(184, 75, 89, 0.18);
  border-color: rgba(184, 75, 89, 0.55);
  color: #f8c6cd;
}
.btn-danger:hover:not(:disabled) {
  background: var(--accent-crimson);
  border-color: var(--accent-crimson);
  color: #fff;
}
.btn-sm {
  padding: 5px 10px;
  font-size: 12px;
  border-radius: 6px;
}

input[type="text"],
input[type="url"],
input[type="password"],
input[type="search"],
select,
textarea {
  background: var(--bg-input);
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  color: var(--text-primary);
  font-family: var(--font-sans);
  font-size: 13px;
  padding: 9px 12px;
  outline: none;
  transition: border-color 0.15s;
}
input:focus, select:focus, textarea:focus {
  border-color: var(--accent-iris);
}
label.field-label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 6px;
}
.muted { color: var(--text-secondary); font-size: 12px; }
.small-meta { color: var(--text-secondary); font-size: 12px; }
.status-banner {
  padding: 11px 14px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: var(--bg-elevated);
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
}
.status-banner:empty { display: none; }
.status-banner.error {
  border-color: rgba(184, 75, 89, 0.65);
  background: rgba(184, 75, 89, 0.12);
  color: #f7c5cc;
}
.status-banner.success {
  border-color: rgba(52, 126, 117, 0.65);
  background: rgba(52, 126, 117, 0.15);
  color: #aee8df;
}
.status-banner.warning {
  border-color: rgba(199, 156, 73, 0.65);
  background: rgba(199, 156, 73, 0.12);
  color: #f1dba5;
}

.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 500;
  background: rgba(8, 9, 14, 0.78);
  display: none;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.modal-backdrop.open { display: flex; }
.modal-box {
  width: 100%;
  max-width: 460px;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  padding: 22px;
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.55);
}
.modal-box h3 { margin: 0 0 8px; font-size: 17px; color: var(--text-primary); }
.modal-box p { margin: 0 0 16px; color: var(--text-secondary); font-size: 13px; line-height: 1.6; white-space: pre-wrap; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }

@media (max-width: 720px) {
  .app-topbar { padding: 0 14px; height: auto; min-height: 56px; flex-wrap: wrap; padding-top: 8px; padding-bottom: 8px; }
  .page-shell { padding: 14px; }
}
`;

export function renderTopBar(active: ActiveNavSection, rightActionHtml = ""): string {
  return `<header class="app-topbar">
  <a class="topbar-brand" href="/downloads/index.html">
    <img src="/app-assets/app_icon.png" alt="">
    <span>Anime LoRA Library</span>
  </a>
  <nav class="topbar-nav" aria-label="Main navigation">
    <a href="/downloads/index.html" class="${active === "library" ? "active" : ""}">Library</a>
    <a href="/downloads" class="${active === "downloads" ? "active" : ""}">Download Center</a>
    <a href="/bulk-import" class="${active === "bulk" ? "active" : ""}">Bulk Import</a>
    <a href="/manage" class="${active === "manage" ? "active" : ""}">Manage &amp; Settings</a>
  </nav>
  <div class="topbar-actions">${rightActionHtml}</div>
</header>`;
}

export const MODAL_MARKUP = `<div id="app-confirm-modal" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="app-modal-title">
  <div class="modal-box">
    <h3 id="app-modal-title">Confirm</h3>
    <p id="app-modal-message"></p>
    <div id="app-modal-input-wrap" hidden style="margin-bottom:12px;">
      <label class="field-label" id="app-modal-input-label" for="app-modal-input"></label>
      <input type="text" id="app-modal-input" style="width:100%;">
    </div>
    <div class="modal-actions">
      <button type="button" class="btn" id="app-modal-no">Cancel</button>
      <button type="button" class="btn btn-danger" id="app-modal-yes">Confirm</button>
    </div>
  </div>
</div>`;

export const MODAL_SCRIPT = `<script>
window.appConfirm = function(title, message, confirmLabel = 'Confirm', danger = true, requireExactText = null) {
  return new Promise(resolve => {
    const modal = document.getElementById('app-confirm-modal');
    const titleEl = document.getElementById('app-modal-title');
    const msgEl = document.getElementById('app-modal-message');
    const yesBtn = document.getElementById('app-modal-yes');
    const noBtn = document.getElementById('app-modal-no');
    const inputWrap = document.getElementById('app-modal-input-wrap');
    const inputLabel = document.getElementById('app-modal-input-label');
    const inputEl = document.getElementById('app-modal-input');

    titleEl.textContent = title;
    msgEl.textContent = message;
    yesBtn.textContent = confirmLabel;
    yesBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';

    if (requireExactText) {
      inputWrap.hidden = false;
      inputLabel.textContent = 'Type "' + requireExactText + '" to confirm';
      inputEl.value = '';
      yesBtn.disabled = true;
    } else {
      inputWrap.hidden = true;
      yesBtn.disabled = false;
    }

    modal.classList.add('open');

    const onInput = () => {
      if (requireExactText) {
        yesBtn.disabled = inputEl.value.trim() !== requireExactText;
      }
    };
    const cleanup = ans => {
      modal.classList.remove('open');
      yesBtn.removeEventListener('click', onYes);
      noBtn.removeEventListener('click', onNo);
      inputEl.removeEventListener('input', onInput);
      resolve(ans);
    };
    const onYes = () => cleanup(true);
    const onNo = () => cleanup(false);

    inputEl.addEventListener('input', onInput);
    yesBtn.addEventListener('click', onYes);
    noBtn.addEventListener('click', onNo);
    if (requireExactText) inputEl.focus();
  });
};
window.appCopyText = async function(text, button) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    if (button) {
      const old = button.textContent;
      button.textContent = 'Copied';
      setTimeout(() => { button.textContent = old; }, 1200);
    }
    return true;
  } catch {
    return false;
  }
};
</script>`;

export function renderLayout(options: {
  title: string;
  activeNav: ActiveNavSection;
  rightActionHtml?: string;
  extraStyles?: string;
  bodyHtml: string;
  extraScripts?: string;
}): string {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(options.title)}</title>
<link rel="icon" type="image/png" href="/app-assets/app_icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@500;600;700&family=Public+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>${SHARED_STYLES}\n${options.extraStyles || ""}</style>
</head>
<body>
${renderTopBar(options.activeNav, options.rightActionHtml || "")}
<main class="page-shell">
${options.bodyHtml}
</main>
${MODAL_MARKUP}
${MODAL_SCRIPT}
${options.extraScripts || ""}
</body>
</html>`;
  return injectEditContextMenu(html);
}
