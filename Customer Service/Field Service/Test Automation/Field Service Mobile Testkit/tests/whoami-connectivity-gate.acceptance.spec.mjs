import { test, expect } from './fixtures.mjs';

const FAILED_PING_PROFILE = {
  name: 'whoami-timeout',
  description: 'Exceeds the FSM WhoAmI connectivity timeout',
  lagMs: Number(process.env.FSM_WHOAMI_TIMEOUT_LAG_MS || 1_500),
  downloadBps: -1,
  uploadBps: -1,
  connectionType: 'cellular3g',
  blockedUrls: process.env.FSM_WHOAMI_BLOCK_REQUEST === '1'
    ? ['*://*/api/data/v9.0/WhoAmI*']
    : [],
};

const BASELINE_PROFILE = {
  name: 'baseline',
  description: 'No CDP network shaping',
  lagMs: 0,
  downloadBps: -1,
  uploadBps: -1,
  connectionType: 'none',
  blockedUrls: [],
};

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('validates the sitemap and OS network-change WhoAmI connectivity gate', async ({ fsm }, testInfo) => {
  test.setTimeout(15 * 60_000);
  test.skip(
    process.env.FSM_ALLOW_WHOAMI_GATE_TEST !== '1',
    'Set FSM_ALLOW_WHOAMI_GATE_TEST=1 to permit temporary network shaping and radio changes.',
  );

  const evidence = { phases: [] };
  let measurementStarted = false;

  try {
    expect((await fsm.network.goOnline()).ok).toBeTruthy();
    expect((await fsm.booking.ensureHome()).ok).toBeTruthy();
    expect((await fsm.sync.waitForConnectivity('connected', { timeoutMs: 60_000 })).ok).toBeTruthy();

    await fsm.network.start({ label: 'whoami-connectivity-gate' });
    measurementStarted = true;

    evidence.phases.push(await navigateAndRead(fsm, 'msdyn_workorder', 'baseline-sitemap'));

    evidence.failedProfile = await fsm.network.applyProfile(FAILED_PING_PROFILE);
    evidence.phases.push(await navigateAndRead(fsm, 'bookableresourcebooking', 'timeout-sitemap'));
    const failed = await fsm.sync.waitForConnectivity('not-connected', { timeoutMs: 30_000 });
    expect(failed.ok, diagnostic(failed)).toBeTruthy();
    evidence.failedConnectivity = failed;

    evidence.baselineProfile = await fsm.network.applyProfile(BASELINE_PROFILE);
    await fsm.page.waitForTimeout(500);
    evidence.stickyAfterProfileRestore = await fsm.sync.read();
    expect(evidence.stickyAfterProfileRestore.connectivityStatus).toBe('not-connected');

    fsm.network.mark('recovery-reping-after-latency-restore');
    evidence.phases.push(await navigateAndRead(fsm, 'msdyn_workorder', 'recovery-sitemap'));
    const sitemapRecovered = await fsm.sync.waitForConnectivity('connected', { timeoutMs: 30_000 });
    expect(sitemapRecovered.ok, diagnostic(sitemapRecovered)).toBeTruthy();
    evidence.sitemapRecovered = sitemapRecovered;

    evidence.failedProfileForOsTrigger = await fsm.network.applyProfile(FAILED_PING_PROFILE);
    evidence.phases.push(await navigateAndRead(fsm, 'bookableresourcebooking', 'timeout-before-os-change'));
    expect((await fsm.sync.waitForConnectivity('not-connected', { timeoutMs: 30_000 })).ok).toBeTruthy();
    await fsm.network.applyProfile(BASELINE_PROFILE);

    evidence.osOffline = await fsm.network.goOffline();
    expect(evidence.osOffline.ok).toBeTruthy();
    expect((await fsm.sync.waitForConnectivity('not-connected', { timeoutMs: 30_000 })).ok).toBeTruthy();
    evidence.osOnline = await fsm.network.goOnline();
    expect(evidence.osOnline.ok).toBeTruthy();
    const osRecovered = await fsm.sync.waitForConnectivity('connected', { timeoutMs: 60_000 });
    expect(osRecovered.ok, diagnostic(osRecovered)).toBeTruthy();
    evidence.osRecovered = osRecovered;
  } finally {
    await fsm.network.applyProfile(BASELINE_PROFILE).catch(() => null);
    await fsm.network.goOnline().catch(() => null);
    if (measurementStarted && fsm.network.active) {
      evidence.network = await fsm.network.stop().catch((error) => ({
        ok: false,
        error: String(error?.message || error),
      }));
    }
    evidence.whoAmIRequests = (evidence.network?.adapters?.webview?.requests || [])
      .filter((request) => /\/whoami(?:\?|$)/i.test(request.url || ''));
    console.log('WhoAmI direct network evidence:', JSON.stringify({
      requestCount: evidence.network?.adapters?.webview?.requests?.length || 0,
      whoAmIRequestCount: evidence.whoAmIRequests.length,
      whoAmIRequests: evidence.whoAmIRequests,
    }, null, 2));
    await testInfo.attach('whoami-connectivity-gate', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }

  expect(evidence.whoAmIRequests.length, JSON.stringify(evidence.network?.adapters?.webview, null, 2))
    .toBeGreaterThan(0);
});

async function navigateAndRead(fsm, table, label) {
  fsm.network.mark(label, { table });
  const routed = await fsm.chrome.route({ surface: 'sitemap' });
  expect(routed.ok, diagnostic(routed)).toBeTruthy();
  const opened = await routed.handler.openTable(table, { timeoutMs: 60_000 });
  expect(opened.ok, diagnostic(opened)).toBeTruthy();
  return {
    label,
    table,
    opened,
    connectivity: await fsm.sync.read(),
  };
}

function diagnostic(result) {
  return JSON.stringify({
    ok: result?.ok,
    reason: result?.reason,
    expected: result?.expected,
    status: result?.state?.connectivityStatus || result?.connectivityStatus,
    elapsedMs: result?.elapsedMs,
  });
}
