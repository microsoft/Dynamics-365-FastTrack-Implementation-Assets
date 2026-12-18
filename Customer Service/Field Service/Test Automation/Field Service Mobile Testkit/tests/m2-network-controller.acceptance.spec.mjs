import { test, expect } from './fixtures.mjs';

test.use({
  fsmAttachMetadata: false,
  fsmTraceEnabled: false,
  fsmTraceSnapshots: false,
});

test('controls and measures network conditions independently of sync', async ({ fsm }, testInfo) => {
  test.setTimeout(12 * 60 * 1_000);
  let report;
  try {
    await test.step('apply and restore a validated slow-network profile', async () => {
      const shaped = await fsm.network.applyProfile('lag-100');
      expect(shaped.ok).toBeTruthy();
      expect(shaped.profile.lagMs).toBe(100);
      const restored = await fsm.network.restore();
      expect(restored.ok).toBeTruthy();
    });

    await test.step('transition offline and recover online', async () => {
      const offline = await fsm.network.goOffline();
      expect(offline.ok).toBeTruthy();
      await expect.poll(async () => {
        await fsm.reacquire().catch(() => {});
        const routed = await fsm.sync.route({ surface: 'status' });
        return routed.ok ? (await routed.handler.read()).connectivityStatus : 'unknown';
      }, { timeout: 60_000 }).toMatch(/not-connected|error/);

      const online = await fsm.network.goOnline();
      expect(online.ok).toBeTruthy();
      await fsm.reacquire().catch(() => {});
      const routed = await fsm.sync.route({ surface: 'status' });
      expect(routed.ok).toBeTruthy();
      const ready = await routed.handler.waitForReady({ timeoutMs: 3 * 60 * 1_000 });
      expect(ready.ok, JSON.stringify(ready.status)).toBeTruthy();
    });

    await test.step('measure a visible manual sync with both adapters', async () => {
      const measured = await fsm.network.measure('manual-sync', async () => {
        const routed = await fsm.sync.route({ surface: 'offline-status' });
        expect(routed.ok).toBeTruthy();
        const result = await routed.handler.checkForUpdates({
          waitForReady: true,
          timeoutMs: 10 * 60 * 1_000,
        });
        expect(result.ok).toBeTruthy();
        const closed = await routed.handler.close();
        expect(closed.ok).toBeTruthy();
        return { syncReady: result.ready.status.ready };
      });
      report = measured.network;
      expect(measured.action.syncReady).toBeTruthy();
      expect(report.adapters.android.uid).toBeGreaterThan(0);
      expect(report.adapters.webview.requestCount).toBeGreaterThanOrEqual(0);
      expect(
        report.summary.totalAppBytes > 0 || report.summary.webRequestCount > 0,
        JSON.stringify(report.summary)
      ).toBeTruthy();
    });
  } finally {
    await fsm.network.restore().catch(() => {});
  }

  await testInfo.attach('network-controller', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  });
});
