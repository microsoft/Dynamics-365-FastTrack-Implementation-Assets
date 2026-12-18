// src/lib/storyboard-html.mjs — Renders a storyboard run's manifest.json
// into a self-contained index.html with the journey visible at a glance.
//
// One page, no external assets, no fancy framework. Each scene shows:
//   - The screenshot (referenced by relative path)
//   - Label + note
//   - Per-scene metrics: tap delta, ARIA connectivity state, [data-id] count
//
// Header shows run metadata: total wall time, total taps, scene count.
//
// Intended as a fast preview for product / customer demos. The manifest.json
// remains the canonical source for any deeper analysis.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Render the storyboard manifest into an index.html in the same folder.
 * Returns the full path of the written file.
 *
 * @param {string} runDir — directory containing manifest.json + PNG screenshots
 */
export function renderStoryboardHtml(runDir) {
  const manifestPath = join(runDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const events = (manifest.events || []).filter(e => e.kind === 'screenshot');
  const normalizedSummaryPath = join(runDir, 'fsm-test-summary.json');
  const normalizedSummary = existsSync(normalizedSummaryPath)
    ? JSON.parse(readFileSync(normalizedSummaryPath, 'utf8'))
    : null;

  const startMs = manifest.startedAt;
  const endMs = manifest.finishedAt;
  const durationMs = endMs - startMs;
  const lastTaps = events.length ? events[events.length - 1].tapCount : 0;

  const sceneCards = events.map((e, i) => {
    const m = e.meta || {};
    const imgFile = e.file ? e.file.split(/[\\/]/).pop() : null;
    const prev = i > 0 ? events[i - 1] : null;
    const tapDelta = prev ? (e.tapCount - prev.tapCount) : e.tapCount;
    const sceneMs = e.ts - startMs;
    return `
    <div class="scene">
      <div class="scene-img">
        ${imgFile ? `<img src="${escapeAttr(imgFile)}" alt="${escapeAttr(m.label || '')}">` : '<div class="no-img">(no screenshot)</div>'}
      </div>
      <div class="scene-body">
        <div class="scene-num">Scene ${e.idx ?? (i + 1)}</div>
        <h2>${escapeHtml(m.label || 'untitled')}</h2>
        <p class="note">${escapeHtml(e.note || '')}</p>
        <table class="metrics">
          <tr><th>At</th><td>+${fmtDuration(sceneMs)}</td></tr>
          <tr><th>Taps this scene</th><td>${tapDelta} ${tapDelta > 0 ? '<span class="tap-bar">' + '●'.repeat(Math.min(tapDelta, 10)) + '</span>' : ''}</td></tr>
          <tr><th>Cumulative taps</th><td>${e.tapCount}</td></tr>
          <tr><th>Connectivity</th><td>${badgeForAria(m.ariaConnectivity)}</td></tr>
          <tr><th>Client state</th><td>${escapeHtml(m.clientState || '—')}</td></tr>
          <tr><th>data-id count</th><td>${m.dataIdCount ?? '—'}</td></tr>
          ${m.title ? `<tr><th>Title</th><td>${escapeHtml(m.title)}</td></tr>` : ''}
        </table>
      </div>
    </div>
    `;
  }).join('');
  const findings = (normalizedSummary?.findings || []).map((finding) => `
    <article class="finding finding-${escapeAttr(finding.severity)}">
      <strong>${escapeHtml(finding.title)}</strong>
      <p>${escapeHtml(finding.explanation)}</p>
    </article>`).join('');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>FSM Storyboard — ${escapeHtml(manifest.label || 'run')}</title>
<script>
  (() => {
    const param = new URLSearchParams(window.location.search).get("scoutTheme");
    const theme =
      param || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.setAttribute("data-theme", theme);
  })();
</script>
<style>
:root {
  color-scheme: light;
  --cp-bg: #f7f4ef;
  --cp-bg-elevated: #fcfbf8;
  --cp-surface: #ffffff;
  --cp-surface-soft: #f5f5f5;
  --cp-border: #dedede;
  --cp-border-strong: #919191;
  --cp-text: #242424;
  --cp-text-muted: #5c5c5c;
  --cp-text-soft: #6f6f6f;
  --cp-accent: #b11f4b;
  --cp-accent-hover: #9a1a41;
  --cp-accent-soft: rgba(177, 31, 75, 0.08);
  --cp-accent-fg: #ffffff;
  --cp-success: #16a34a;
  --cp-danger: #dc2626;
  --cp-warning: #f59e0b;
  --cp-link: #0078d4;
  --cp-shadow: 0 18px 48px rgba(0, 0, 0, 0.12);
  --cp-overlay: rgba(255, 255, 255, 0.8);
  --cp-panel: rgba(255, 255, 255, 0.86);
  --cp-panel-strong: rgba(255, 255, 255, 0.96);
  --cp-sheen: rgba(255, 255, 255, 0.55);
  --cp-highlight: rgba(177, 31, 75, 0.12);
}
html[data-theme="dark"] {
  color-scheme: dark;
  --cp-bg: #3d3b3a;
  --cp-bg-elevated: #343231;
  --cp-surface: #292929;
  --cp-surface-soft: #2e2e2e;
  --cp-border: #474747;
  --cp-border-strong: #5f5f5f;
  --cp-text: #dedede;
  --cp-text-muted: #919191;
  --cp-text-soft: #b0b0b0;
  --cp-accent: #fd8ea1;
  --cp-accent-hover: #fb7b91;
  --cp-accent-soft: rgba(253, 142, 161, 0.14);
  --cp-accent-fg: #1a1a1a;
  --cp-success: #4ade80;
  --cp-danger: #f87171;
  --cp-warning: #fbbf24;
  --cp-link: #4da6ff;
  --cp-shadow: 0 18px 48px rgba(0, 0, 0, 0.32);
  --cp-overlay: rgba(41, 41, 41, 0.88);
  --cp-panel: rgba(41, 41, 41, 0.72);
  --cp-panel-strong: rgba(41, 41, 41, 0.96);
  --cp-sheen: rgba(255, 255, 255, 0.04);
  --cp-highlight: rgba(253, 142, 161, 0.12);
}
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Aptos, Calibri, -apple-system, BlinkMacSystemFont, sans-serif;
         margin: 0; padding: 0; background: var(--cp-bg); color: var(--cp-text); }
  header { background: var(--cp-link); color: var(--cp-accent-fg); padding: 24px 32px; }
  header h1 { margin: 0 0 8px 0; font-size: 28px; font-weight: 600; }
  header .sub { color: var(--cp-accent-fg); font-size: 14px; }
  header .summary { display: flex; gap: 24px; margin-top: 16px; flex-wrap: wrap; }
  header .stat { background: var(--cp-panel); color: var(--cp-text); padding: 8px 14px; border-radius: .625rem; }
  header .stat .label { color: var(--cp-text-muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; }
  header .stat .value { color: var(--cp-text); font-size: 20px; font-weight: 600; }
  main { max-width: 1200px; margin: 0 auto; padding: 32px; }
  .scene { background: var(--cp-surface); border: 1px solid var(--cp-border); border-radius: 16px; box-shadow: var(--cp-shadow); margin-bottom: 24px;
           display: grid; grid-template-columns: minmax(220px, 320px) 1fr; overflow: hidden; }
  .scene-img { background: var(--cp-surface-soft); display: flex; align-items: center; justify-content: center; padding: 12px; }
  .scene-img img { max-width: 100%; max-height: 480px; border-radius: 4px; }
  .no-img { color: var(--cp-text-muted); font-size: 14px; padding: 60px 20px; }
  .scene-body { padding: 20px 24px; }
  .scene-num { color: var(--cp-text-muted); font-size: 11px; text-transform: uppercase; letter-spacing: 1px; font-weight: 600; }
  .scene-body h2 { margin: 6px 0 8px 0; font-size: 22px; font-weight: 600; }
  .note { color: var(--cp-text-muted); margin: 0 0 16px 0; font-size: 14px; }
  table.metrics { width: 100%; border-collapse: collapse; font-size: 13px; }
  table.metrics th { text-align: left; color: var(--cp-text-muted); font-weight: 500; padding: 6px 12px 6px 0; vertical-align: top; width: 130px; }
  table.metrics td { padding: 6px 0; }
  .badge { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 500; }
  .badge-ok { color: var(--cp-success); border: 1px solid var(--cp-success); }
  .badge-warn { color: var(--cp-warning); border: 1px solid var(--cp-warning); }
  .badge-err { color: var(--cp-danger); border: 1px solid var(--cp-danger); }
  .badge-neutral { background: var(--cp-surface-soft); color: var(--cp-text-muted); }
  .tap-bar { color: var(--cp-link); margin-left: 8px; letter-spacing: 1px; }
  .findings { display: grid; gap: 10px; margin-bottom: 24px; }
  .finding { background: var(--cp-surface); border: 1px solid var(--cp-border); border-left: 5px solid var(--cp-border-strong); border-radius: .625rem; padding: 14px; }
  .finding p { color: var(--cp-text-muted); margin: 6px 0 0; }
  .finding-failure { border-left-color: var(--cp-danger); }
  .finding-warning { border-left-color: var(--cp-warning); }
  .finding-pass { border-left-color: var(--cp-success); }
  footer { text-align: center; padding: 24px; color: var(--cp-text-muted); font-size: 12px; }
</style>
</head>
<body>
<header>
  <h1>FSM Storyboard — ${escapeHtml(manifest.label || 'run')}</h1>
  <div class="sub">${escapeHtml(new Date(startMs).toISOString())} · ${events.length} scenes</div>
  <div class="summary">
    <div class="stat"><div class="label">Duration</div><div class="value">${fmtDuration(durationMs)}</div></div>
    <div class="stat"><div class="label">Scenes</div><div class="value">${events.length}</div></div>
    <div class="stat"><div class="label">Total taps</div><div class="value">${lastTaps}</div></div>
    ${normalizedSummary ? `<div class="stat"><div class="label">Evidence outcome</div><div class="value">${escapeHtml(normalizedSummary.outcome)}</div></div>` : ''}
    ${normalizedSummary?.deviceHealth?.captured ? `<div class="stat"><div class="label">Memory available</div><div class="value">${escapeHtml(normalizedSummary.deviceHealth.availablePctAfter)}%</div></div>` : ''}
  </div>
</header>
<main>
  ${findings ? `<h2>Evidence findings</h2><section class="findings">${findings}</section>` : ''}
  ${sceneCards}
</main>
<footer>
  Rendered from <code>manifest.json</code> · run started ${escapeHtml(new Date(startMs).toISOString())} ·
  finished ${escapeHtml(new Date(endMs).toISOString())}
</footer>
</body>
</html>
`;

  const outPath = join(runDir, 'index.html');
  writeFileSync(outPath, html, 'utf8');
  return outPath;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeAttr(s) { return escapeHtml(s); }

function fmtDuration(ms) {
  if (ms == null) return '—';
  if (ms < 1000) return `${ms}ms`;
  const s = Math.round(ms / 100) / 10;
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60); const rem = Math.round(s - m * 60);
  return `${m}m ${rem}s`;
}

function badgeForAria(aria) {
  if (!aria) return '<span class="badge badge-neutral">—</span>';
  const a = String(aria);
  if (/Connected/i.test(a) && !/Not /i.test(a)) return `<span class="badge badge-ok">${escapeHtml(a)}</span>`;
  if (/Refreshing/i.test(a)) return `<span class="badge badge-warn">${escapeHtml(a)}</span>`;
  if (/Not connected|Error/i.test(a)) return `<span class="badge badge-err">${escapeHtml(a)}</span>`;
  return `<span class="badge badge-neutral">${escapeHtml(a)}</span>`;
}
