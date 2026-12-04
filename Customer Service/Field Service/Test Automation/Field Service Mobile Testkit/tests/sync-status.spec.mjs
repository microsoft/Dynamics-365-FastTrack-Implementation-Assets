// sync-status.spec.mjs — report current FSM sync state as a Playwright artifact.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from './fixtures.mjs';
import { readSyncStatus, renderSyncStatusMarkdown } from './lib/sync-status.mjs';

test('reports current Field Service Mobile sync status', async ({ fsm }, testInfo) => {
  const status = await readSyncStatus({ device: fsm.device, page: fsm.page });
  const markdown = renderSyncStatusMarkdown(status);
  const outDir = testInfo.outputPath('sync-status');
  mkdirSync(outDir, { recursive: true });
  const jsonPath = join(outDir, 'sync-status.json');
  const mdPath = join(outDir, 'sync-status.md');
  writeFileSync(jsonPath, JSON.stringify(status, null, 2));
  writeFileSync(mdPath, markdown);
  console.log(markdown);
  await testInfo.attach('sync-status', { body: markdown, contentType: 'text/markdown' });
  await testInfo.attach('sync-status-json', { body: JSON.stringify(status, null, 2), contentType: 'application/json' });
  await testInfo.attach('sync-status-file', { path: mdPath, contentType: 'text/markdown' });
  await testInfo.attach('sync-status-json-file', { path: jsonPath, contentType: 'application/json' });
});
