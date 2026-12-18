import { writeFileSync } from 'node:fs';

const FACT_KINDS = new Set([
  'action',
  'form-save',
  'script',
  'sync',
  'request',
  'error',
  'resource-sample',
  'server-confirmation',
  'reliability-event',
  'unknown',
]);

export function buildFsmEvidenceModel(input = {}, { now = new Date() } = {}) {
  const facts = [];
  const add = (fact) => facts.push(normalizeFact(fact, facts.length + 1));

  for (const step of input.reproduction?.steps || []) {
    add({
      kind: 'action',
      timestamp: step.endedAt,
      name: step.title || 'Test step',
      status: step.status === 'failed' ? 'failure' : step.status === 'completed' ? 'pass' : 'info',
      durationMs: step.durationMs ?? null,
      details: { depth: step.depth, location: step.location },
      source: { artifact: 'reproduction-steps.json', sequence: step.sequence },
    });
  }

  for (const [index, event] of (input.lifecycleEvents || []).entries()) {
    add({
      kind: classifyNamedEvent(event),
      timestamp: event?.timestamp || event?.at || event?.capturedAt,
      name: event?.type || event?.kind || event?.name || 'Lifecycle event',
      status: inferStatus(event),
      details: event,
      source: { artifact: 'startup-lifecycle-prompts', index },
    });
  }

  for (const [index, event] of asArray(input.uiPolicy?.events || input.uiPolicy).entries()) {
    add({
      kind: 'reliability-event',
      timestamp: event?.timestamp || event?.at || event?.capturedAt,
      name: event?.type || event?.kind || event?.name || 'UI policy event',
      status: inferStatus(event),
      details: event,
      source: { artifact: 'fsm-ui-policy-events', index },
    });
  }

  if (input.closeoutCleanup) {
    add({
      kind: 'reliability-event',
      name: 'Dirty-form closeout',
      status: input.closeoutCleanup.ok ? 'pass' : 'failure',
      details: input.closeoutCleanup,
      source: { artifact: 'fsm-closeout-cleanup' },
    });
  }

  for (const [index, entry] of (input.console?.entries || []).entries()) {
    const isDialog = entry?.kind === 'dialog';
    const isError = entry?.kind === 'pageerror' || entry?.level === 'error';
    add({
      kind: isError ? 'error' : 'script',
      timestamp: entry?.timestamp,
      name: isDialog
        ? `Native dialog (${entry?.dialogType || 'unknown'})`
        : entry?.kind === 'pageerror' ? entry?.name || 'Page error' : `Console ${entry?.level || 'log'}`,
      status: isError ? 'failure' : entry?.level === 'warning' ? 'warning' : 'info',
      details: entry,
      source: { artifact: 'webview-console.jsonl', index },
    });
  }

  for (const [index, entry] of (input.telemetry?.entries || []).entries()) {
    const eventName = telemetryEventName(entry);
    const values = entry?.event?.EventValues || {};
    const metricMs = eventName === 'uci_monitor_performance' ? finiteOrNull(values.MetricValue) : null;
    const fieldName = telemetryFieldName(eventName, values);
    add({
      kind: classifyTelemetry(eventName, entry),
      timestamp: entry?.timestamp || entry?.capturedAt,
      name: fieldName || eventName || entry?.label || 'Unknown telemetry event',
      status: telemetryStatus(eventName, entry),
      durationMs: metricMs,
      details: entry,
      source: { artifact: 'fsm-telemetry.json', index },
    });
  }

  for (const [measurementIndex, measurement] of (input.networkMeasurements || []).entries()) {
    add({
      kind: 'request',
      timestamp: measurement?.endedAt || measurement?.startedAt,
      name: measurement?.label || 'Network measurement',
      status: measurement?.summary?.webFailedRequestCount > 0 ? 'warning' : 'pass',
      durationMs: measurement?.durationMs,
      metrics: {
        totalAppBytes: measurement?.summary?.totalAppBytes ?? null,
        appRxBytes: measurement?.summary?.appRxBytes ?? null,
        appTxBytes: measurement?.summary?.appTxBytes ?? null,
        webRequestCount: measurement?.summary?.webRequestCount ?? null,
        webFailedRequestCount: measurement?.summary?.webFailedRequestCount ?? null,
      },
      details: measurement,
      source: { artifact: 'network-measurement', index: measurementIndex },
    });
  }

  if (input.device?.before) addDeviceSnapshot(add, input.device.before, 'before');
  if (input.device?.after) addDeviceSnapshot(add, input.device.after, 'after');
  if (input.device?.presentation) {
    add({
      kind: 'resource-sample',
      name: 'Device and app presentation context',
      status: 'info',
      details: input.device.presentation,
      source: { artifact: 'device-context' },
    });
  }
  if (input.device?.diff) {
    add({
      kind: 'resource-sample',
      name: 'Device contention window',
      status: Object.values(input.device.diff.flags || {}).some(Boolean) ? 'warning' : 'pass',
      durationMs: input.device.diff.windowMs,
      metrics: {
        memoryAvailablePct: input.device.diff.mem?.availablePctAfter ?? null,
        swapFreePct: input.device.diff.mem?.swapFreePctAfter ?? null,
      },
      details: input.device.diff,
      source: { artifact: 'device-resource-diff.json' },
    });
  }

  if (input.systemError) {
    add({
      kind: 'error',
      timestamp: input.systemError?.capturedAt || input.systemError?.createdAt,
      name: input.systemError?.category || 'Persistent system error',
      status: 'failure',
      details: input.systemError,
      source: { artifact: 'persistent-system-error-record.json' },
    });
  }

  for (const [index, attachment] of asArray(input.attachments).entries()) {
    if (!/dataverse|server|oracle|confirmation/i.test(attachment?.name || '')) continue;
    add({
      kind: 'server-confirmation',
      name: attachment.name,
      status: 'info',
      details: {
        contentType: attachment.contentType || null,
        path: attachment.path || null,
      },
      source: { artifact: attachment.name, index },
    });
  }

  facts.sort((a, b) => timestampValue(a.timestamp) - timestampValue(b.timestamp) || a.sequence - b.sequence);
  facts.forEach((fact, index) => { fact.sequence = index + 1; });

  const findings = buildFindings({ facts, input });
  const counts = countBy(facts, (fact) => fact.kind);
  const severities = countBy(findings, (finding) => finding.severity);
  const summary = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    test: input.reproduction?.test || input.test || null,
    outcome: findings.some((item) => item.severity === 'failure')
      ? 'failure'
      : findings.some((item) => item.severity === 'warning') ? 'warning' : 'pass',
    factCount: facts.length,
    factKinds: counts,
    findingCount: findings.length,
    findingSeverities: severities,
    performance: summarizePerformance(facts),
    clientTelemetry: summarizeClientTelemetry(facts),
    deviceHealth: summarizeDeviceHealth(input.device?.diff),
    evidenceCoverage: {
      reproduction: Boolean(input.reproduction),
      lifecycle: Boolean(input.lifecycleEvents?.length),
      uiPolicy: Boolean(input.uiPolicy),
      console: Boolean(input.console),
      telemetry: Boolean(input.telemetry),
      network: Boolean(input.networkMeasurements?.length),
      deviceResources: Boolean(input.device?.before && input.device?.after),
      persistentError: Boolean(input.systemError),
    },
    findings,
  };

  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    sources: summary.evidenceCoverage,
    facts,
    summary,
  };
}

export function writeFsmEvidenceArtifacts({
  model,
  factsPath,
  summaryPath,
  htmlPath,
}) {
  writeFileSync(factsPath, JSON.stringify({
    schemaVersion: model.schemaVersion,
    generatedAt: model.generatedAt,
    sources: model.sources,
    facts: model.facts,
  }, null, 2), 'utf8');
  writeFileSync(summaryPath, JSON.stringify(model.summary, null, 2), 'utf8');
  writeFileSync(htmlPath, renderFsmInsightsHtml(model), 'utf8');
  return { factsPath, summaryPath, htmlPath };
}

export function renderFsmInsightsHtml(model) {
  const summary = model.summary || {};
  const findings = summary.findings || [];
  const facts = model.facts || [];
  const actionFacts = facts.filter((fact) => fact.kind === 'action' && fact.durationMs != null);
  const syncFacts = facts.filter((fact) => fact.kind === 'sync' || fact.kind === 'form-save');
  const networkFacts = facts.filter((fact) => fact.kind === 'request');
  const resourceFacts = facts.filter((fact) => fact.kind === 'resource-sample');
  const maxActionMs = Math.max(...actionFacts.map((fact) => fact.durationMs), 1);
  const performance = summary.performance || {};
  const health = summary.deviceHealth || {};
  const coverage = summary.evidenceCoverage || {};
  const kindCounts = Object.entries(summary.factKinds || {}).sort((a, b) => b[1] - a[1]);
  const sourceArtifacts = [...new Set(facts.map((fact) => fact.source?.artifact).filter(Boolean))];
  const findingCards = findings.map((finding) => `
    <article class="finding finding-${escapeAttr(finding.severity)}">
      <div class="finding-head">
        <span class="severity severity-${escapeAttr(finding.severity)}">${escapeHtml(finding.severity)}</span>
        <strong>${escapeHtml(finding.title)}</strong>
        <span class="confidence">${escapeHtml(finding.confidence || 'medium')} confidence</span>
      </div>
      <p class="finding-explanation">${escapeHtml(finding.explanation)}</p>
      <p class="finding-impact"><strong>Impact:</strong> ${escapeHtml(finding.impact || 'No additional impact guidance.')}</p>
      ${finding.factSequences?.length ? `<div class="references">Evidence facts: ${finding.factSequences.map((sequence) => `<button type="button" class="fact-link" data-fact="${sequence}">#${sequence}</button>`).join(' ')}</div>` : ''}
    </article>`).join('');
  const actionRows = actionFacts
    .sort((a, b) => b.durationMs - a.durationMs)
    .map((fact) => `
      <div class="action-row">
        <div class="action-label"><strong>${escapeHtml(fact.name)}</strong><span>Fact #${fact.sequence}</span></div>
        <div class="bar-track"><span class="bar-fill" style="width:${Math.max(3, Math.round(fact.durationMs / maxActionMs * 100))}%"></span></div>
        <div class="action-time">${escapeHtml(formatDuration(fact.durationMs))}</div>
      </div>`).join('');
  const syncRows = syncFacts.map((fact) => `
    <div class="event-row">
      <span class="event-dot status-dot-${escapeAttr(fact.status)}"></span>
      <div><strong>${escapeHtml(fact.name)}</strong><small>${escapeHtml(formatTime(fact.timestamp))}</small></div>
      <span class="kind">${escapeHtml(fact.kind)}</span>
    </div>`).join('');
  const kindRows = kindCounts.map(([kind, count]) => `
    <div class="distribution-row">
      <span>${escapeHtml(kind)}</span>
      <div class="distribution-track"><span style="width:${Math.max(4, Math.round(count / Math.max(facts.length, 1) * 100))}%"></span></div>
      <strong>${count}</strong>
    </div>`).join('');
  const networkRows = networkFacts.map((fact) => `
    <article class="measurement-card">
      <div class="measurement-title"><strong>${escapeHtml(fact.name)}</strong><span>${escapeHtml(formatDuration(fact.durationMs))}</span></div>
      <div class="mini-stats">
        <div><span>Traffic</span><strong>${formatBytes(fact.metrics?.totalAppBytes)}</strong></div>
        <div><span>Download</span><strong>${formatBytes(fact.metrics?.appRxBytes)}</strong></div>
        <div><span>Upload</span><strong>${formatBytes(fact.metrics?.appTxBytes)}</strong></div>
        <div><span>Requests</span><strong>${fact.metrics?.webRequestCount ?? '—'}</strong></div>
        <div><span>Failed</span><strong>${fact.metrics?.webFailedRequestCount ?? '—'}</strong></div>
      </div>
    </article>`).join('');
  const cpuRows = (health.topCpu || []).map((proc) => `
    <tr>
      <td><code>${escapeHtml(proc.cmd)}</code>${proc.isApp ? '<span class="tag">FSM</span>' : proc.isNew ? '<span class="tag">new</span>' : ''}</td>
      <td>${proc.cpuSecDelta ?? '—'} s</td>
      <td>${proc.cores ?? '—'}</td>
      <td>${proc.rssKb == null ? '—' : `${Math.round(proc.rssKb / 1024)} MB`}</td>
    </tr>`).join('');
  const flagCards = Object.entries(health.flags || {}).map(([name, active]) => `
    <div class="health-flag ${active ? 'health-active' : 'health-clear'}">
      <span class="health-icon">${active ? '!' : '✓'}</span>
      <div><strong>${escapeHtml(splitCamelCase(name))}</strong><small>${active ? 'Observed during this run' : 'Not observed'}</small></div>
    </div>`).join('');
  const coverageCards = Object.entries(coverage).map(([name, available]) => `
    <div class="coverage-item ${available ? 'coverage-present' : 'coverage-missing'}">
      <span>${available ? '✓' : '–'}</span>
      <div><strong>${escapeHtml(splitCamelCase(name))}</strong><small>${available ? 'Captured' : 'Not available'}</small></div>
    </div>`).join('');
  const timeline = facts.map((fact) => `
    <tr id="fact-${fact.sequence}" data-kind="${escapeAttr(fact.kind)}" data-status="${escapeAttr(fact.status)}" data-search="${escapeHtml(`${fact.name} ${fact.kind} ${fact.status}`.toLowerCase())}">
      <td><a href="#fact-${fact.sequence}">#${fact.sequence}</a></td>
      <td>${escapeHtml(formatTime(fact.timestamp))}</td>
      <td><span class="kind">${escapeHtml(fact.kind)}</span></td>
      <td>${escapeHtml(fact.name)}</td>
      <td><span class="status ${escapeAttr(fact.status)}">${escapeHtml(fact.status)}</span></td>
      <td>${fact.durationMs == null ? '—' : escapeHtml(formatDuration(fact.durationMs))}</td>
    </tr>`).join('');
  const outcome = summary.outcome || 'unknown';
  const testDurationMs = actionFacts.reduce((sum, fact) => sum + fact.durationMs, 0);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>
  (() => {
    const param = new URLSearchParams(window.location.search).get("scoutTheme");
    const theme =
      param || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.setAttribute("data-theme", theme);
  })();
</script>
<title>FSM Test Insights</title>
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
html { scroll-behavior: smooth; }
body { margin: 0; background: var(--cp-bg); color: var(--cp-text); font-family: "Segoe UI", Aptos, Calibri, -apple-system, BlinkMacSystemFont, sans-serif; }
button, input, select { font: inherit; }
.brand-strip { height: 6px; background: var(--cp-link); }
header { background: var(--cp-surface); border-bottom: 1px solid var(--cp-border); }
.header-inner { max-width: 1240px; margin: 0 auto; padding: 28px 24px 24px; display: grid; grid-template-columns: 1fr auto; gap: 24px; align-items: center; }
.eyebrow { color: var(--cp-link); text-transform: uppercase; font-size: 12px; font-weight: 700; letter-spacing: .08em; }
h1 { margin: 6px 0 8px; font-size: clamp(28px, 4vw, 42px); line-height: 1.1; }
.subtitle { color: var(--cp-text-muted); margin: 0; max-width: 800px; }
.outcome { min-width: 140px; padding: 18px; border: 2px solid var(--cp-border-strong); border-radius: 16px; text-align: center; background: var(--cp-surface-soft); }
.outcome strong { display: block; font-size: 24px; text-transform: capitalize; }
.outcome span { color: var(--cp-text-muted); font-size: 12px; }
.outcome-warning { border-color: var(--cp-warning); }
.outcome-failure { border-color: var(--cp-danger); }
.outcome-pass { border-color: var(--cp-success); }
.tabs { border-bottom: 1px solid var(--cp-border); background: var(--cp-surface); position: sticky; top: 0; z-index: 5; }
.tab-inner { max-width: 1240px; margin: 0 auto; padding: 0 24px; display: flex; gap: 4px; overflow-x: auto; }
.tab { border: 0; border-bottom: 3px solid transparent; background: transparent; color: var(--cp-text-muted); padding: 14px 16px; cursor: pointer; white-space: nowrap; }
.tab:hover { color: var(--cp-link); background: var(--cp-surface-soft); }
.tab[aria-selected="true"] { color: var(--cp-link); border-bottom-color: var(--cp-link); font-weight: 700; }
main { max-width: 1240px; margin: 0 auto; padding: 24px 24px 56px; }
.panel { display: none; }
.panel.active { display: block; }
.grid { display: grid; gap: 16px; }
.stats { grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); }
.two-col { grid-template-columns: minmax(0, 1.4fr) minmax(280px, .6fr); }
.card, .finding, .table-wrap, .measurement-card, .section-card { background: var(--cp-surface); border: 1px solid var(--cp-border); border-radius: 16px; box-shadow: 0 0 2px var(--cp-border), 0 1px 2px var(--cp-border); }
.card { padding: 18px; min-height: 112px; }
.metric-label { color: var(--cp-text-muted); font-size: 12px; text-transform: uppercase; letter-spacing: .05em; }
.metric-value { font-size: 28px; font-weight: 700; margin-top: 6px; }
.metric-note { color: var(--cp-text-muted); font-size: 12px; margin-top: 4px; }
h2 { margin: 30px 0 12px; font-size: 21px; }
h3 { margin: 0 0 14px; font-size: 17px; }
.section-card { padding: 20px; }
.findings { display: grid; gap: 12px; }
.finding { padding: 18px; border-left: 6px solid var(--cp-border-strong); }
.finding-failure { border-left-color: var(--cp-danger); }
.finding-warning { border-left-color: var(--cp-warning); }
.finding-pass { border-left-color: var(--cp-success); }
.finding-info { border-left-color: var(--cp-link); }
.finding-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.confidence { color: var(--cp-text-muted); font-size: 12px; margin-left: auto; }
.severity, .kind, .status, .tag { display: inline-block; border-radius: .625rem; padding: 3px 8px; background: var(--cp-surface-soft); font-size: 12px; }
.severity-failure, .status.failure { color: var(--cp-danger); }
.severity-warning, .status.warning { color: var(--cp-warning); }
.severity-pass, .status.pass { color: var(--cp-success); }
.severity-info { color: var(--cp-link); }
.finding-explanation { margin: 12px 0 8px; }
.finding-impact { color: var(--cp-text-muted); margin: 0; }
.references { margin-top: 12px; color: var(--cp-text-muted); font-size: 12px; }
.fact-link { border: 1px solid var(--cp-border); background: var(--cp-surface-soft); color: var(--cp-link); border-radius: .625rem; cursor: pointer; padding: 2px 7px; }
.action-row { display: grid; grid-template-columns: minmax(180px, 1fr) minmax(160px, 2fr) 80px; gap: 14px; align-items: center; padding: 12px 0; border-bottom: 1px solid var(--cp-border); }
.action-row:last-child { border-bottom: 0; }
.action-label { display: grid; gap: 2px; }
.action-label span { color: var(--cp-text-muted); font-size: 11px; }
.bar-track, .distribution-track { height: 10px; background: var(--cp-surface-soft); border-radius: 999px; overflow: hidden; }
.bar-fill, .distribution-track span { display: block; height: 100%; background: var(--cp-link); border-radius: 999px; }
.action-time { text-align: right; font-weight: 700; }
.event-row { display: grid; grid-template-columns: 12px 1fr auto; gap: 10px; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--cp-border); }
.event-row:last-child { border-bottom: 0; }
.event-row div { display: grid; gap: 3px; }
.event-row small { color: var(--cp-text-muted); }
.event-dot { width: 10px; height: 10px; border-radius: 999px; background: var(--cp-border-strong); }
.status-dot-pass { background: var(--cp-success); }
.status-dot-warning { background: var(--cp-warning); }
.status-dot-failure { background: var(--cp-danger); }
.distribution-row { display: grid; grid-template-columns: 130px 1fr 44px; gap: 10px; align-items: center; padding: 8px 0; }
.distribution-row strong { text-align: right; }
.measurement-card { padding: 18px; }
.measurement-title { display: flex; justify-content: space-between; gap: 16px; margin-bottom: 14px; }
.measurement-title span { color: var(--cp-text-muted); }
.mini-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(100px, 1fr)); gap: 10px; }
.mini-stats div { background: var(--cp-surface-soft); border-radius: .625rem; padding: 10px; display: grid; gap: 4px; }
.mini-stats span { color: var(--cp-text-muted); font-size: 11px; }
.mini-stats strong { font-size: 17px; }
.health-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
.health-flag, .coverage-item { border: 1px solid var(--cp-border); border-radius: .625rem; padding: 12px; display: flex; align-items: center; gap: 10px; background: var(--cp-surface); }
.health-icon, .coverage-item > span { width: 28px; height: 28px; border-radius: 999px; display: grid; place-items: center; background: var(--cp-surface-soft); font-weight: 700; }
.health-active { border-color: var(--cp-warning); }
.health-active .health-icon { color: var(--cp-warning); }
.health-clear .health-icon, .coverage-present > span { color: var(--cp-success); }
.coverage-missing > span { color: var(--cp-text-muted); }
.health-flag div, .coverage-item div { display: grid; gap: 2px; }
.health-flag small, .coverage-item small { color: var(--cp-text-muted); }
.coverage-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
.notes { margin: 14px 0 0; padding-left: 20px; color: var(--cp-text-muted); }
.filter-bar { display: grid; grid-template-columns: minmax(220px, 1fr) 180px 180px; gap: 10px; margin-bottom: 12px; }
.filter-bar input, .filter-bar select { width: 100%; border: 1px solid var(--cp-border); border-radius: .625rem; background: var(--cp-surface); color: var(--cp-text); padding: 10px 12px; }
.table-wrap { overflow: auto; max-height: 640px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { padding: 10px 12px; border-bottom: 1px solid var(--cp-border); text-align: left; vertical-align: top; }
th { background: var(--cp-surface-soft); color: var(--cp-text-muted); position: sticky; top: 0; z-index: 1; }
td a { color: var(--cp-link); text-decoration: none; }
tr:target { background: var(--cp-highlight); }
code { font-family: Consolas, "Courier New", Courier, monospace; font-size: 12px; }
.tag { margin-left: 6px; color: var(--cp-link); }
.source-list { display: flex; flex-wrap: wrap; gap: 8px; }
.source-list code { background: var(--cp-surface-soft); border: 1px solid var(--cp-border); border-radius: .625rem; padding: 7px 9px; }
.empty { color: var(--cp-text-muted); padding: 16px 0; }
.footnote { color: var(--cp-text-muted); font-size: 12px; margin-top: 20px; }
@media (max-width: 820px) {
  .header-inner { grid-template-columns: 1fr; }
  .outcome { width: fit-content; }
  .two-col { grid-template-columns: 1fr; }
  .action-row { grid-template-columns: 1fr; }
  .action-time { text-align: left; }
  .filter-bar { grid-template-columns: 1fr; }
}
</style>
</head>
<body>
<div class="brand-strip"></div>
<header>
  <div class="header-inner">
    <div>
      <div class="eyebrow">Dynamics 365 Field Service Mobile · Test intelligence</div>
      <h1>${escapeHtml(summary.test?.title || 'Field Service Mobile test insights')}</h1>
      <p class="subtitle">${escapeHtml(summary.test?.file || 'Normalized local evidence')} · generated ${escapeHtml(model.generatedAt)}</p>
    </div>
    <div class="outcome outcome-${escapeAttr(outcome)}"><span>Evidence outcome</span><strong>${escapeHtml(outcome)}</strong></div>
  </div>
</header>
<nav class="tabs" aria-label="Report sections">
  <div class="tab-inner">
    <button class="tab" data-panel="overview" aria-selected="true">Overview</button>
    <button class="tab" data-panel="performance" aria-selected="false">Performance</button>
    <button class="tab" data-panel="sync-network" aria-selected="false">Sync &amp; network</button>
    <button class="tab" data-panel="device" aria-selected="false">Device health</button>
    <button class="tab" data-panel="timeline" aria-selected="false">Timeline</button>
    <button class="tab" data-panel="evidence" aria-selected="false">Evidence</button>
  </div>
</nav>
<main>
  <section class="panel active" data-panel-content="overview">
    <section class="grid stats">
      <div class="card"><div class="metric-label">Normalized facts</div><div class="metric-value">${summary.factCount ?? facts.length}</div><div class="metric-note">${kindCounts.length} evidence categories</div></div>
      <div class="card"><div class="metric-label">Findings</div><div class="metric-value">${summary.findingCount ?? findings.length}</div><div class="metric-note">${summary.findingSeverities?.failure || 0} failure · ${summary.findingSeverities?.warning || 0} warning</div></div>
      <div class="card"><div class="metric-label">Measured actions</div><div class="metric-value">${actionFacts.length}</div><div class="metric-note">${testDurationMs ? `${formatDuration(testDurationMs)} total step time` : 'No timed Playwright steps'}</div></div>
      <div class="card"><div class="metric-label">Network traffic</div><div class="metric-value">${formatBytes(performance.totalAppBytes)}</div><div class="metric-note">${performance.failedRequests || 0} failed requests</div></div>
      <div class="card"><div class="metric-label">Memory available</div><div class="metric-value">${health.availablePctAfter == null ? '—' : `${health.availablePctAfter}%`}</div><div class="metric-note">${health.captured ? 'End-of-run device state' : 'Not captured'}</div></div>
      <div class="card"><div class="metric-label">Swap free</div><div class="metric-value">${health.swapFreePctAfter == null ? '—' : `${health.swapFreePctAfter}%`}</div><div class="metric-note">${health.flags?.swapSaturated ? 'Saturation detected' : 'No saturation flag'}</div></div>
    </section>
    <h2>What needs attention</h2>
    <section class="findings">${findingCards || '<article class="finding finding-pass"><strong>No evidence-based concerns detected.</strong></article>'}</section>
    <h2>Run composition</h2>
    <div class="grid two-col">
      <section class="section-card"><h3>Evidence distribution</h3>${kindRows || '<p class="empty">No facts captured.</p>'}</section>
      <section class="section-card"><h3>Evidence coverage</h3><div class="coverage-grid">${coverageCards}</div></section>
    </div>
  </section>

  <section class="panel" data-panel-content="performance">
    <section class="grid stats">
      <div class="card"><div class="metric-label">Timed actions</div><div class="metric-value">${actionFacts.length}</div><div class="metric-note">Playwright user steps</div></div>
      <div class="card"><div class="metric-label">Slowest action</div><div class="metric-value">${actionFacts.length ? formatDuration(Math.max(...actionFacts.map((fact) => fact.durationMs))) : '—'}</div><div class="metric-note">${escapeHtml(actionFacts.sort((a, b) => b.durationMs - a.durationMs)[0]?.name || 'No action timing')}</div></div>
      <div class="card"><div class="metric-label">Measured windows</div><div class="metric-value">${performance.measuredWindows || 0}</div><div class="metric-note">Network-attributed operations</div></div>
      <div class="card"><div class="metric-label">Device contention</div><div class="metric-value">${Object.values(health.flags || {}).some(Boolean) ? 'Observed' : 'Clear'}</div><div class="metric-note">CPU, memory, swap, competing apps</div></div>
    </section>
    <h2>Action duration</h2>
    <section class="section-card">${actionRows || '<p class="empty">Use <code>fsmStep</code> or Playwright <code>test.step</code> to populate per-action timing.</p>'}</section>
    <p class="footnote">Action timing is shown separately from device-health warnings so application latency is not misattributed to device contention.</p>
  </section>

  <section class="panel" data-panel-content="sync-network">
    <div class="grid two-col">
      <section class="section-card"><h3>Save and synchronization timeline</h3>${syncRows || '<p class="empty">No save or sync facts were captured.</p>'}</section>
      <section class="section-card">
        <h3>Traffic summary</h3>
        <div class="mini-stats">
          <div><span>Total</span><strong>${formatBytes(performance.totalAppBytes)}</strong></div>
          <div><span>Download</span><strong>${formatBytes(performance.appRxBytes)}</strong></div>
          <div><span>Upload</span><strong>${formatBytes(performance.appTxBytes)}</strong></div>
          <div><span>Failed requests</span><strong>${performance.failedRequests || 0}</strong></div>
        </div>
      </section>
    </div>
    <h2>Measured network windows</h2>
    <section class="grid">${networkRows || '<article class="section-card"><p class="empty">No explicit <code>fsm.network.measure(...)</code> window was captured.</p></article>'}</section>
  </section>

  <section class="panel" data-panel-content="device">
    <section class="grid stats">
      <div class="card"><div class="metric-label">Observation window</div><div class="metric-value">${health.windowMs == null ? '—' : formatDuration(health.windowMs)}</div><div class="metric-note">Before/after process snapshot</div></div>
      <div class="card"><div class="metric-label">Memory available</div><div class="metric-value">${health.availablePctAfter == null ? '—' : `${health.availablePctAfter}%`}</div><div class="metric-note">At test closeout</div></div>
      <div class="card"><div class="metric-label">Swap free</div><div class="metric-value">${health.swapFreePctAfter == null ? '—' : `${health.swapFreePctAfter}%`}</div><div class="metric-note">At test closeout</div></div>
      <div class="card"><div class="metric-label">Resource samples</div><div class="metric-value">${resourceFacts.length}</div><div class="metric-note">Device and presentation facts</div></div>
    </section>
    <h2>Health flags</h2>
    <section class="health-summary">${flagCards || '<p class="empty">No device-health diff was captured.</p>'}</section>
    ${health.notes?.length ? `<ul class="notes">${health.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>` : ''}
    <h2>Top CPU consumers during the test</h2>
    <div class="table-wrap"><table><thead><tr><th>Process</th><th>CPU time</th><th>Cores</th><th>RSS</th></tr></thead><tbody>${cpuRows || '<tr><td colspan="4">No process deltas captured.</td></tr>'}</tbody></table></div>
  </section>

  <section class="panel" data-panel-content="timeline">
    <div class="filter-bar">
      <input id="timeline-search" type="search" placeholder="Search event, kind, or status">
      <select id="timeline-kind"><option value="">All fact kinds</option>${kindCounts.map(([kind]) => `<option value="${escapeAttr(kind)}">${escapeHtml(kind)}</option>`).join('')}</select>
      <select id="timeline-status"><option value="">All statuses</option><option value="failure">Failure</option><option value="warning">Warning</option><option value="pass">Pass</option><option value="info">Info</option></select>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Fact</th><th>Time</th><th>Kind</th><th>Event</th><th>Status</th><th>Duration</th></tr></thead>
      <tbody id="timeline-body">${timeline || '<tr><td colspan="6">No facts captured.</td></tr>'}</tbody>
    </table></div>
  </section>

  <section class="panel" data-panel-content="evidence">
    <div class="grid two-col">
      <section class="section-card"><h3>Captured channels</h3><div class="coverage-grid">${coverageCards}</div></section>
      <section class="section-card"><h3>Source artifacts</h3><div class="source-list">${sourceArtifacts.map((artifact) => `<code>${escapeHtml(artifact)}</code>`).join('') || '<p class="empty">No source references recorded.</p>'}</div></section>
    </div>
    <h2>Interpretation contract</h2>
    <section class="section-card">
      <p>This report is derived from the versioned normalized fact model. Unknown telemetry remains in the timeline as <code>unknown</code>; missing optional evidence is shown explicitly and never changes the functional Playwright result.</p>
      <p class="footnote">Use fact links in findings to move directly to the supporting timeline entries. Retain the raw artifacts when sharing this report with support or engineering.</p>
    </section>
  </section>
</main>
<script>
  const tabs = [...document.querySelectorAll('.tab')];
  const panels = [...document.querySelectorAll('[data-panel-content]')];
  function activatePanel(name) {
    for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.panel === name));
    for (const panel of panels) panel.classList.toggle('active', panel.dataset.panelContent === name);
  }
  for (const tab of tabs) tab.addEventListener('click', () => activatePanel(tab.dataset.panel));
  for (const link of document.querySelectorAll('.fact-link')) {
    link.addEventListener('click', () => {
      activatePanel('timeline');
      requestAnimationFrame(() => document.getElementById('fact-' + link.dataset.fact)?.scrollIntoView({ block: 'center' }));
    });
  }
  const search = document.getElementById('timeline-search');
  const kind = document.getElementById('timeline-kind');
  const status = document.getElementById('timeline-status');
  function filterTimeline() {
    const query = search.value.trim().toLowerCase();
    for (const row of document.querySelectorAll('#timeline-body tr[data-kind]')) {
      const visible =
        (!query || row.dataset.search.includes(query)) &&
        (!kind.value || row.dataset.kind === kind.value) &&
        (!status.value || row.dataset.status === status.value);
      row.hidden = !visible;
    }
  }
  search.addEventListener('input', filterTimeline);
  kind.addEventListener('change', filterTimeline);
  status.addEventListener('change', filterTimeline);
</script>
</body>
</html>`;
}

function normalizeFact(fact, sequence) {
  const kind = FACT_KINDS.has(fact.kind) ? fact.kind : 'unknown';
  return {
    schemaVersion: 1,
    sequence,
    kind,
    timestamp: validTimestamp(fact.timestamp),
    name: String(fact.name || 'Unnamed event').slice(0, 240),
    status: ['pass', 'info', 'warning', 'failure'].includes(fact.status) ? fact.status : 'info',
    durationMs: finiteOrNull(fact.durationMs),
    metrics: fact.metrics || {},
    details: fact.details ?? null,
    source: fact.source || null,
  };
}

function classifyNamedEvent(event) {
  const name = `${event?.type || ''} ${event?.kind || ''} ${event?.name || ''}`.toLowerCase();
  if (/sync|offline|online|refresh/.test(name)) return 'sync';
  if (/error|fail|exception/.test(name)) return 'error';
  return 'reliability-event';
}

function classifyTelemetry(name, entry) {
  const values = entry?.event?.EventValues || {};
  switch (name) {
    case 'uci_monitor_performance':
      if (values.MetricName === 'XMLHttpRequest') return 'request';
      if (values.MetricName === 'LongAnimationFrame') return 'script';
      return 'reliability-event';
    case 'uci_monitor_failure':
      return 'error';
    case 'uci_trace':
      return String(values.TraceLevel).toLowerCase() === 'error' ? 'error' : 'script';
    case 'uci_monitor_success':
    case 'uci_controlframework_usage':
      return 'reliability-event';
    case 'MoCAServerPingTelemetryEvent':
      return 'sync';
    default:
      break;
  }
  const text = `${name || ''} ${entry?.label || ''} ${entry?.source || ''}`.toLowerCase();
  if (/save|onsave/.test(text)) return 'form-save';
  if (/sync|offline|upsync|download/.test(text)) return 'sync';
  if (/request|network|http|fetch|xhr/.test(text)) return 'request';
  if (/error|exception|failure/.test(text)) return 'error';
  if (entry?.source === 'test-marker') return 'action';
  return 'unknown';
}

function telemetryFieldName(eventName, values) {
  if (eventName === 'uci_monitor_performance' && values.MetricName) return `${eventName}:${values.MetricName}`;
  if (eventName === 'uci_monitor_failure' || eventName === 'uci_monitor_success') {
    return values.ComponentName ? `${eventName}:${values.ComponentName}` : null;
  }
  if (eventName === 'uci_trace' && values.ComponentName) return `${eventName}:${values.ComponentName}`;
  if (eventName === 'uci_controlframework_usage' && values.ControlId) return `${eventName}:${values.ControlId}`;
  return null;
}

// The app reports expected offline-unsupported failures on every form load, so app-reported
// failures and error traces are warnings; only test-level failures should be 'failure'.
function telemetryStatus(eventName, entry) {
  const values = entry?.event?.EventValues || {};
  if (eventName === 'uci_monitor_failure') return 'warning';
  if (eventName === 'uci_trace') return String(values.TraceLevel).toLowerCase() === 'error' ? 'warning' : 'info';
  if (eventName?.startsWith?.('uci_') || eventName === 'MoCAServerPingTelemetryEvent') return 'info';
  return inferStatus(entry);
}

function summarizeClientTelemetry(facts) {
  const telemetry = facts.filter((fact) => fact.source?.artifact === 'fsm-telemetry.json' && fact.name !== 'test-marker');
  if (!telemetry.length) return null;
  const byName = (name) => telemetry.filter((fact) => fact.name.startsWith(name));
  const frames = byName('uci_monitor_performance:LongAnimationFrame');
  const phases = telemetry
    .filter((fact) => fact.name.startsWith('uci_monitor_performance:') && fact.kind === 'reliability-event' && fact.durationMs != null)
    .sort((a, b) => b.durationMs - a.durationMs);
  const failures = new Map();
  for (const fact of byName('uci_monitor_failure')) {
    failures.set(fact.name, (failures.get(fact.name) || 0) + 1);
  }
  return {
    eventCount: telemetry.length,
    longAnimationFrames: {
      count: frames.length,
      totalMs: frames.reduce((sum, fact) => sum + fact.durationMs, 0),
    },
    slowestPhases: phases.slice(0, 5).map((fact) => ({
      name: fact.name.replace('uci_monitor_performance:', ''),
      durationMs: fact.durationMs,
      factSequence: fact.sequence,
    })),
    appReportedFailures: [...failures].map(([name, count]) => ({ name: name.replace('uci_monitor_failure:', ''), count })),
  };
}

function telemetryEventName(entry) {
  return entry?.event?.EventName || entry?.event?.eventName || entry?.event?.name || null;
}

function inferStatus(value) {
  const eventValues = value?.event?.EventValues || value?.eventValues || {};
  const name = [
    value?.type,
    value?.kind,
    value?.name,
    value?.label,
    value?.event?.EventName,
    value?.message,
  ].filter(Boolean).join(' ').toLowerCase();
  const explicitStatus = String(value?.status || value?.disposition || '').toLowerCase();
  const errorValue = value?.error ?? eventValues?.error ?? eventValues?.exception;
  const errorCount = Number(
    eventValues?.errorCount ??
    eventValues?.errorsCount ??
    eventValues?.failureCount ??
    value?.errorCount ??
    0
  );
  if (
    value?.ok === false ||
    value?.success === false ||
    errorCount > 0 ||
    hasMeaningfulError(errorValue) ||
    /(^|\b)(failed|failure|exception|fatal)(\b|$)/.test(explicitStatus)
  ) return 'failure';
  if (
    /(^|\b)(error|exception|failed|failure|fatal)(\b|$)/.test(name) &&
    !/\b(errorcount|errorscount)\b/.test(name)
  ) return 'failure';
  if (
    /(^|\b)(warning|warn|retry|timeout|unavailable)(\b|$)/.test(name) ||
    /(^|\b)(warning|warn|retry|timeout)(\b|$)/.test(explicitStatus)
  ) return 'warning';
  if (
    value?.ok === true ||
    value?.success === true ||
    /(^|\b)(success|completed|dismissed|handled|pass|passed)(\b|$)/.test(explicitStatus)
  ) return 'pass';
  return 'info';
}

function hasMeaningfulError(value) {
  if (value == null || value === false || value === 0 || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

function addDeviceSnapshot(add, snapshot, phase) {
  const total = Number(snapshot?.mem?.totalKb) || 0;
  const available = Number(snapshot?.mem?.availableKb) || 0;
  const swapTotal = Number(snapshot?.mem?.swapTotalKb) || 0;
  const swapFree = Number(snapshot?.mem?.swapFreeKb) || 0;
  add({
    kind: 'resource-sample',
    timestamp: snapshot?.ts ? new Date(snapshot.ts).toISOString() : null,
    name: `Device resources ${phase}`,
    status: 'info',
    metrics: {
      memoryAvailablePct: total ? Number((available / total * 100).toFixed(1)) : null,
      swapFreePct: swapTotal ? Number((swapFree / swapTotal * 100).toFixed(1)) : null,
    },
    details: {
      phase,
      mem: snapshot?.mem,
      topCpu: snapshot?.topCpu,
      topRss: snapshot?.topRss,
    },
    source: { artifact: `device-resource-${phase}.json` },
  });
}

function buildFindings({ facts, input }) {
  const findings = [];
  const failureFacts = facts.filter((fact) => fact.status === 'failure');
  const consoleErrors = facts.filter((fact) => fact.kind === 'error' && fact.source?.artifact === 'webview-console.jsonl');
  const failedRequests = facts.reduce((sum, fact) => sum + (Number(fact.metrics?.webFailedRequestCount) || 0), 0);
  const flags = input.device?.diff?.flags || {};

  if (failureFacts.length) {
    findings.push(finding('failure', 'Failure evidence captured',
      `${failureFacts.length} timeline fact(s) indicate an error or failed action.`,
      'Use the referenced timeline entries and raw artifacts to reproduce the failure.',
      failureFacts.slice(0, 50).map((fact) => fact.sequence)));
  }

  if (consoleErrors.length) {
    findings.push(finding('warning', 'WebView errors observed',
      `${consoleErrors.length} console or page error(s) were captured during the test.`,
      'Client-side errors may explain UI latency or incomplete transitions.',
      consoleErrors.map((fact) => fact.sequence)));
  }
  if (failedRequests > 0) {
    findings.push(finding('warning', 'Network requests failed',
      `${failedRequests} measured WebView request(s) failed.`,
      'Compare request timing with the affected test steps before attributing the issue to the app.',
      facts.filter((fact) => Number(fact.metrics?.webFailedRequestCount) > 0).map((fact) => fact.sequence)));
  }
  if (flags.neighborPinnedCore || flags.swapSaturated || flags.memPressure || flags.newHeavyProcess) {
    findings.push(finding('warning', 'Device contention affected attribution',
      input.device.diff.notes?.join(' ') || 'One or more device-health thresholds were exceeded.',
      'Treat app latency as contended until the scenario is repeated on a healthy device.',
      facts.filter((fact) => fact.name === 'Device contention window').map((fact) => fact.sequence)));
  }
  if (!input.telemetry) {
    findings.push(finding('info', 'No customer telemetry was supplied',
      'The report is based on available UI, lifecycle, console, network, and device evidence.',
      'Use authorized customer Application Insights data for deeper client-event correlation.', []));
  }
  if (!input.networkMeasurements?.length) {
    findings.push(finding('info', 'No measured network window',
      'No NetworkController measurement completed during this test.',
      'Wrap important actions with fsm.network.measure(...) to attribute bytes and failed requests.', []));
  }
  if (!findings.some((item) => item.severity === 'failure' || item.severity === 'warning')) {
    findings.push(finding('pass', 'No reliability or device-health warnings',
      'The available normalized evidence did not cross any failure or warning rule.',
      'This is evidence coverage, not proof that uncaptured systems were healthy.', []));
  }
  return findings;
}

function finding(severity, title, explanation, impact, factSequences) {
  return {
    id: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    severity,
    confidence: factSequences.length ? 'high' : 'medium',
    title,
    explanation,
    impact,
    factSequences,
  };
}

function summarizePerformance(facts) {
  const actions = facts
    .filter((fact) => fact.kind === 'action' && fact.durationMs != null)
    .sort((a, b) => b.durationMs - a.durationMs);
  return {
    actionCount: actions.length,
    totalActionMs: actions.reduce((sum, fact) => sum + fact.durationMs, 0),
    slowestActions: actions.slice(0, 5).map((fact) => ({
      name: fact.name,
      durationMs: fact.durationMs,
      factSequence: fact.sequence,
    })),
    measuredWindows: facts.filter((fact) => fact.kind === 'request' && fact.source?.artifact === 'network-measurement').length,
    totalAppBytes: facts.reduce((sum, fact) => sum + (Number(fact.metrics?.totalAppBytes) || 0), 0),
    appRxBytes: facts.reduce((sum, fact) => sum + (Number(fact.metrics?.appRxBytes) || 0), 0),
    appTxBytes: facts.reduce((sum, fact) => sum + (Number(fact.metrics?.appTxBytes) || 0), 0),
    failedRequests: facts.reduce((sum, fact) => sum + (Number(fact.metrics?.webFailedRequestCount) || 0), 0),
  };
}

function summarizeDeviceHealth(diff) {
  if (!diff) return { captured: false, flags: {} };
  return {
    captured: true,
    windowMs: diff.windowMs,
    availablePctAfter: diff.mem?.availablePctAfter ?? null,
    swapFreePctAfter: diff.mem?.swapFreePctAfter ?? null,
    flags: diff.flags || {},
    notes: diff.notes || [],
    topCpu: (diff.cpu || []).slice(0, 5),
  };
}

function countBy(items, selector) {
  return items.reduce((result, item) => {
    const key = selector(item);
    result[key] = (result[key] || 0) + 1;
    return result;
  }, {});
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function validTimestamp(value) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function timestampValue(value) {
  return value ? Date.parse(value) || Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
}

function finiteOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function formatTime(value) {
  return value ? new Date(value).toISOString() : '—';
}

function formatDuration(ms) {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function splitCamelCase(value) {
  return String(value || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .replace(/^./, (character) => character.toUpperCase());
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/\s+/g, '-');
}
