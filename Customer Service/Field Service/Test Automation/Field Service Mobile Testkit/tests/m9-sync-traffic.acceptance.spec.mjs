import { writeFileSync } from 'node:fs';
import { test, expect } from './fixtures.mjs';
import { runPath, startBracket } from '../src/lib/index.mjs';

test.use({
  fsmAttachMetadata: false,
  fsmTraceEnabled: false,
  fsmTraceSnapshots: false,
});

test('measures app-attributed traffic during a rendered warm sync', async ({ fsm }, testInfo) => {
  test.setTimeout(12 * 60 * 1_000);
  const routed = await fsm.sync.route({ surface: 'offline-status' });
  expect(routed.ok, JSON.stringify(routed)).toBeTruthy();
  const opened = await routed.handler.open();
  expect(opened.ok, JSON.stringify(opened)).toBeTruthy();

  const status = await fsm.sync.route({ surface: 'status' });
  expect(status.ok, JSON.stringify(status)).toBeTruthy();
  const before = await status.handler.read();
  expect(before.ready, JSON.stringify(before)).toBeTruthy();

  const bracket = startBracket(fsm.device);
  let triggered;
  try {
    triggered = await routed.handler.checkForUpdates({
      waitForReady: true,
      timeoutMs: 10 * 60 * 1_000,
    });
  } finally {
    const network = bracket.close();
    const reportPath = runPath(testInfo, 'warm-sync-traffic.json');
    writeFileSync(reportPath, JSON.stringify({
        schemaVersion: 1,
        syncType: 'warm-check-for-updates',
        attribution: 'whole-app-uid-during-measurement-window',
        limitations: [
          'Includes other traffic from the app during the measurement window.',
          'Does not measure per-table bytes or native sync request payloads.',
          'One warm run is indicative, not a baseline/candidate comparison.',
        ],
        startedAt: new Date(network.pre.ts).toISOString(),
        endedAt: new Date(network.post.ts).toISOString(),
        measurementWindowMs: network.durationMs,
        syncReadyElapsedMs: triggered?.ready?.elapsedMs ?? null,
        bytes: network.diff,
        before,
        result: triggered ?? null,
      }, null, 2), 'utf8');
    await testInfo.attach('warm-sync-traffic', {
      path: reportPath,
      contentType: 'application/json',
    });
    const closed = await routed.handler.close();
    expect(closed.ok, JSON.stringify(closed)).toBeTruthy();
  }
  expect(triggered.ok, JSON.stringify(triggered)).toBeTruthy();
  expect(triggered.ready.status.ready).toBeTruthy();
});
