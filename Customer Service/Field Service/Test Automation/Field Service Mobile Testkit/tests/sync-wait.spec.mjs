// sync-wait.spec.mjs — wait for FSM sync/readiness as a Playwright test.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import { renderSyncStatusMarkdown, waitForSyncReady } from './lib/sync-status.mjs';

function intEnv(name, fallback) {
  const n = Number.parseInt(process.env[name] || String(fallback), 10);
  if (!Number.isFinite(n) || n < 1) throw new Error(`${name} must be a positive integer`);
  return n;
}

test('waits for Field Service Mobile sync to complete', async ({ fsm }, testInfo) => {
  const timeoutMs = intEnv('FSM_SYNC_TIMEOUT_MS', 10 * 60 * 1000);
  const pollMs = intEnv('FSM_SYNC_POLL_MS', 2000);
  test.setTimeout(timeoutMs + 60_000);

  const result = await waitForSyncReady({
    device: fsm.device,
    page: fsm.page,
    timeoutMs,
    pollMs,
    onProgress: (s) => console.log(`sync status: ${s.connectivity || '(missing)'} native=${s.nativeSyncNotification} overlay=${s.webOverlay.text || ''}`),
  });
  const markdown = result.status ? renderSyncStatusMarkdown(result.status) : '# Field Service Mobile sync status\n\nNo status samples captured.';
  const outDir = testInfo.outputPath('sync-wait');
  mkdirSync(outDir, { recursive: true });
  const jsonPath = join(outDir, 'sync-wait.json');
  const mdPath = join(outDir, 'sync-wait.md');
  writeFileSync(jsonPath, JSON.stringify(result, null, 2));
  writeFileSync(mdPath, markdown);
  await testInfo.attach('sync-wait', { body: markdown, contentType: 'text/markdown' });
  await testInfo.attach('sync-wait-json', { body: JSON.stringify(result, null, 2), contentType: 'application/json' });
  await testInfo.attach('sync-wait-file', { path: mdPath, contentType: 'text/markdown' });
  await testInfo.attach('sync-wait-json-file', { path: jsonPath, contentType: 'application/json' });

  expect(result.ok, `sync did not become ready within ${timeoutMs}ms; last status: ${JSON.stringify(result.status)}`).toBeTruthy();
});
