import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SUMMARY_FILE = 'fsm-test-summary.json';

/**
 * Builds a benchmark `journey` hook that runs existing Playwright specs
 * (for example the customer's standard usage test) and folds the evidence each
 * test emits (`fsm-test-summary.json`) into one comparable result. The optimizer
 * is a tool; the specs stay ordinary tests with their own fixtures and reports.
 *
 * `runSpecs` is injectable so the hook can be unit tested without a device.
 */
export function createSpecJourney({
  specs,
  cwd = process.cwd(),
  outRoot = resolve('artifacts', 'offline-profile'),
  runSpecs = runPlaywrightSpecs,
  readSummaries = readEvidenceSummaries,
  now = () => Date.now(),
} = {}) {
  const list = (Array.isArray(specs) ? specs : [specs]).filter(Boolean);
  if (list.length === 0) throw new Error('createSpecJourney requires at least one spec path.');

  return async function specJourney({ profile }) {
    const outputDir = join(outRoot, `journey-${profile?.role ?? 'run'}-${now()}`);
    const run = await runSpecs({ specs: list, cwd, outputDir });
    const evidence = aggregateEvidence(await readSummaries(outputDir));
    return {
      ok: run.exitCode === 0 && evidence.failureFindings.length === 0,
      error: run.exitCode === 0 ? null : `Playwright exited with code ${run.exitCode}`,
      specs: list,
      outputDir,
      evidence,
    };
  };
}

export function aggregateEvidence(summaries = []) {
  const failureFindings = [];
  const warningFindings = [];
  const totals = { totalAppBytes: 0, appRxBytes: 0, appTxBytes: 0, totalActionMs: 0, failedRequests: 0 };
  for (const summary of summaries) {
    for (const finding of summary.findings ?? []) {
      const entry = { test: summary.test ?? null, title: finding.title ?? finding.message ?? finding.id ?? 'finding' };
      if (finding.severity === 'failure') failureFindings.push(entry);
      else if (finding.severity === 'warning') warningFindings.push(entry);
    }
    for (const key of Object.keys(totals)) totals[key] += Number(summary.performance?.[key]) || 0;
  }
  return { testCount: summaries.length, failureFindings, warningFindings, ...totals };
}

export function compareJourneyEvidence(baseline, candidate) {
  const b = baseline?.evidence;
  const c = candidate?.evidence;
  if (!b || !c) return null;
  const titles = new Set(b.failureFindings.map((f) => f.title));
  return {
    newFailures: c.failureFindings.filter((f) => !titles.has(f.title)),
    bytes: delta(b.totalAppBytes, c.totalAppBytes),
    actionMs: delta(b.totalActionMs, c.totalActionMs),
    failedRequests: delta(b.failedRequests, c.failedRequests),
  };
}

function delta(before, after) {
  return { before, after, delta: after - before, ratio: before > 0 ? after / before : null };
}

export function readEvidenceSummaries(dir) {
  const found = [];
  const walk = (current) => {
    let entries;
    try { entries = readdirSync(current); } catch { return; }
    for (const name of entries) {
      const full = join(current, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === SUMMARY_FILE) {
        try { found.push(JSON.parse(readFileSync(full, 'utf8'))); } catch { /* unreadable evidence is skipped */ }
      }
    }
  };
  walk(dir);
  return found;
}

function runPlaywrightSpecs({ specs, cwd, outputDir }) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['playwright', 'test', ...specs, '--output', outputDir],
      { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
    child.on('error', reject);
    child.on('close', (exitCode) => resolveRun({ exitCode }));
  });
}
