// upsync-onsave.spec.mjs — Playwright-report wrapper for the raw-CDP upsync UX matrix.
//
// The measurement engine still owns the low-level device/CDP flow; this spec
// gives customers Playwright HTML reporting, attachments, and one command.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { runExperiment } from './upsync-experiment.mjs';
import { evaluateUpsyncSummary, failedThresholds, renderUpsyncThresholdMarkdown } from './lib/upsync-thresholds.mjs';
import { normalizeUpsyncMatrix } from './lib/upsync-config.mjs';

const configuredMatrix = normalizeUpsyncMatrix({
  preset: process.env.FSM_UPSYNC_PRESET || 'smoke',
  modes: process.env.FSM_UPSYNC_MODES,
  conditions: process.env.FSM_UPSYNC_CONDITIONS,
  reps: process.env.FSM_UPSYNC_REPS,
  timeoutMinutes: process.env.FSM_UPSYNC_TIMEOUT_MIN,
});

test.skip(!process.env.FSM_UPSYNC, 'Run with `npm run test:upsync` so the long-running upsync matrix is explicit.');
test.setTimeout(configuredMatrix.timeoutMinutes * 60 * 1000);

function renderMarkdown(payload) {
  const evaluations = evaluateUpsyncSummary(payload.summary);
  const lines = [
    '# Upsync vs UI impact report',
    '',
    `Run ID: \`${payload.runId}\``,
    `Org: \`${payload.orgUrl}\``,
    `Partial: \`${Boolean(payload.partial)}\``,
    '',
    '## Matrix',
    '',
    `- Modes: ${payload.matrix.modes.join(', ')}`,
    `- Conditions: ${payload.matrix.conditions.join(', ')}`,
    `- Reps: ${payload.matrix.reps}`,
    `- Preset: ${payload.matrix.preset}`,
    '',
    '## Summary (p50 / p95 ms)',
    '',
    '| Mode | Condition | Success / expected | Failed | Missing | Save return | Home return | Open Booking B | Upsync confirmed | Reconnect → confirmed |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const row of payload.summary) {
    const fmt = (metric) => {
      const v = row[metric];
      return v?.p50 == null ? '-' : `${v.p50} / ${v.p95}`;
    };
    lines.push(`| ${row.mode} | ${row.condition} | ${row.n} / ${row.expectedN} | ${row.failedN} | ${row.missingN} | ${fmt('saveReturnMs')} | ${fmt('homeReturnMs')} | ${fmt('bookingBOpenMs')} | ${fmt('upsyncConfirmedMs')} | ${fmt('upsyncAfterReconnectMs')} |`);
  }
  lines.push('', '## Failed reps', '');
  const failed = payload.results.filter((r) => !r.ok);
  if (!failed.length) {
    lines.push('None.');
  } else {
    for (const r of failed) lines.push(`- ${r.mode}/${r.condition}/rep ${r.rep}: ${r.error || 'failed'}`);
  }
  lines.push('', '## Interpretation guide', '');
  lines.push('- `saveReturnMs`: how long the local save call blocked the UI.');
  lines.push('- `homeReturnMs`: whether navigation back to the list was delayed while upsync was in flight.');
  lines.push('- `bookingBOpenMs`: whether another booking could open while the first booking upsync was pending.');
  lines.push('- `upsyncConfirmedMs`: host-side Dataverse confirmation that the saved value reached the server.');
  lines.push('- `upsyncAfterReconnectMs`: offline-only confirmation measured from Android radio restoration.');
  lines.push('', renderUpsyncThresholdMarkdown(evaluations));
  return lines.join('\n');
}

test('upsync vs UI impact matrix produces a Playwright report artifact', async ({}, testInfo) => {
  const matrix = configuredMatrix;
  const outDir = process.env.FSM_UPSYNC_OUT || testInfo.outputPath('upsync');

  const payload = await runExperiment({ ...matrix, outDir });
  const json = JSON.stringify(payload, null, 2);
  const markdown = renderMarkdown(payload);
  const markdownPath = join(outDir, 'report.md');
  writeFileSync(markdownPath, markdown);

  await testInfo.attach('upsync-results', { body: json, contentType: 'application/json' });
  await testInfo.attach('upsync-report', { body: markdown, contentType: 'text/markdown' });
  await testInfo.attach('upsync-results-file', { path: join(outDir, 'results.json'), contentType: 'application/json' });
  await testInfo.attach('upsync-report-file', { path: markdownPath, contentType: 'text/markdown' });

  const failures = payload.results.filter((r) => !r.ok);
  const thresholdFailures = failedThresholds(evaluateUpsyncSummary(payload.summary));
  expect(failures, `failed reps:\n${failures.map((r) => `${r.mode}/${r.condition}/${r.rep}: ${r.error}`).join('\n')}`).toHaveLength(0);
  if (process.env.FSM_UPSYNC_ENFORCE_THRESHOLDS === '1') {
    expect(
      thresholdFailures,
      `evidence-grade failures:\n${thresholdFailures.map((failure) =>
        failure.metric
          ? `${failure.mode}/${failure.condition}/${failure.metric}: p95=${failure.p95} fail>=${failure.failP95Ms}`
          : `${failure.mode}/${failure.condition}: ${failure.status} (success=${failure.n}/${failure.expectedN}, failed=${failure.failedN}, missing=${failure.missingN})`
      ).join('\n')}`,
    ).toHaveLength(0);
  }
  expect(payload.partial, 'matrix completed before report assertion').toBeFalsy();
  expect(payload.summary, 'one summary row per configured matrix cell').toHaveLength(
    matrix.modes.length * matrix.conditions.length,
  );

  // Read back the file to prove the evidence folder is complete before passing.
  expect(JSON.parse(readFileSync(join(outDir, 'results.json'), 'utf8')).runId).toBe(payload.runId);
});
