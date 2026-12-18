// readiness.spec.mjs — Playwright readiness/preflight gate.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { collectReadiness, renderReadinessMarkdown } from './lib/readiness.mjs';

test('environment is ready for Field Service Mobile tests', async ({}, testInfo) => {
  const result = await collectReadiness();
  const markdown = renderReadinessMarkdown(result);
  const outDir = testInfo.outputPath('readiness');
  mkdirSync(outDir, { recursive: true });
  const jsonPath = join(outDir, 'readiness-report.json');
  const mdPath = join(outDir, 'readiness-report.md');
  writeFileSync(jsonPath, JSON.stringify(result, null, 2));
  writeFileSync(mdPath, markdown);

  for (const check of result.checks) {
    const prefix = check.ok ? (check.warning ? 'WARN' : 'OK') : 'FAIL';
    console.log(`${prefix} ${check.name}${check.detail ? ` — ${check.detail}` : ''}`);
  }
  console.log(`Readiness: ${result.ok ? 'PASSED' : 'FAILED'} (${result.passed}/${result.total} checks ok, ${result.warnings} warning(s))`);

  await testInfo.attach('readiness-report', { body: markdown, contentType: 'text/markdown' });
  await testInfo.attach('readiness-json', { body: JSON.stringify(result, null, 2), contentType: 'application/json' });
  await testInfo.attach('readiness-report-file', { path: mdPath, contentType: 'text/markdown' });
  await testInfo.attach('readiness-json-file', { path: jsonPath, contentType: 'application/json' });

  expect(result.failures, result.failures.map((f) => `${f.name}: ${f.detail}`).join('\n')).toHaveLength(0);
});
