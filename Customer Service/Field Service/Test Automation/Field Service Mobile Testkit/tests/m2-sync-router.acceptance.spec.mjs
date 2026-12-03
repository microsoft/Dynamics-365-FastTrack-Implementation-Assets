import { test, expect } from './fixtures.mjs';

test.use({
  fsmAttachMetadata: false,
  fsmTraceEnabled: false,
  fsmTraceSnapshots: false,
});

test('routes sync readiness and visible offline status actions', async ({ fsm }, testInfo) => {
  test.setTimeout(12 * 60 * 1_000);
  const outcome = {};

  await test.step('read and checkpoint sync readiness', async () => {
    const routed = await fsm.sync.route({ surface: 'status' });
    expect(routed.ok, diagnostic(routed)).toBeTruthy();
    const status = await routed.handler.read();
    outcome.before = status;
    expect(status.connectivityStatus).not.toBe('unknown');
    expect(status.error).toBeFalsy();
    const checkpoint = await routed.handler.checkpoint('before-manual-sync');
    expect(checkpoint.ok).toBeTruthy();
  });

  await test.step('open and inventory offline status drawer', async () => {
    const routed = await fsm.sync.route({ surface: 'offline-status' });
    expect(routed.ok, diagnostic(routed)).toBeTruthy();
    const opened = await routed.handler.open();
    expect(opened.ok, diagnostic(opened)).toBeTruthy();
    outcome.drawer = opened.inventory;
    expect(opened.inventory.syncStatus).toBeTruthy();
    expect(opened.inventory.commands.some((command) => command.label === 'Check for updates')).toBeTruthy();
  });

  await test.step('check for updates and wait for stable ready', async () => {
    const routed = await fsm.sync.route({ surface: 'offline-status' });
    expect(routed.ok, diagnostic(routed)).toBeTruthy();
    const triggered = await routed.handler.checkForUpdates({
      waitForReady: true,
      timeoutMs: 10 * 60 * 1_000,
    });
    expect(triggered.ok, diagnostic(triggered)).toBeTruthy();
    outcome.manualSync = {
      elapsedMs: triggered.ready.elapsedMs,
      final: triggered.ready.status,
      sampleCount: triggered.ready.samples.length,
    };
    expect(triggered.ready.status.ready).toBeTruthy();
  });

  await test.step('close drawer and take final sync checkpoint', async () => {
    const offline = await fsm.sync.route({ surface: 'offline-status' });
    expect(offline.ok, diagnostic(offline)).toBeTruthy();
    const closed = await offline.handler.close();
    expect(closed.ok, diagnostic(closed)).toBeTruthy();

    const status = await fsm.sync.route({ surface: 'status' });
    expect(status.ok, diagnostic(status)).toBeTruthy();
    const final = await status.handler.read();
    outcome.after = final;
    expect(final.ready).toBeTruthy();
  });

  await testInfo.attach('sync-router', {
    body: JSON.stringify(outcome, null, 2),
    contentType: 'application/json',
  });
});

function diagnostic(result) {
  return JSON.stringify({
    ok: result?.ok,
    reason: result?.reason,
    route: result?.route,
    surface: result?.surface,
    elapsedMs: result?.elapsedMs,
  });
}
