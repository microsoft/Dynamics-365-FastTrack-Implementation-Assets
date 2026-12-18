import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import {
  arrangeBookingDispatch,
  deleteArrangedBooking,
  readFixtureConfig,
} from '../src/lib/index.mjs';
import { getToken, readBookingStatus } from '../src/lib/dataverse/oracle.mjs';

const AUTO_UPSYNC_TIMEOUT_MS = Number(process.env.FSM_AUTO_UPSYNC_TIMEOUT_MS || 120_000);
const MANUAL_RECOVERY_TIMEOUT_MS = 5 * 60_000;
const SAMPLE_INTERVAL_MS = 2_000;
let IN_PROGRESS_ID;
const CASES = (process.env.FSM_AUTO_UPSYNC_CASES || 'foreground,background-resume,cold-offline-launch')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

test.use({
  fsmAttachMetadata: false,
  fsmTraceEnabled: true,
  fsmTraceSnapshots: false,
});

test('spikes automatic upsync after Android reconnect', async ({ fsm }, testInfo) => {
  test.setTimeout(35 * 60_000);
  const { fixture } = readFixtureConfig();
  IN_PROGRESS_ID = String(fixture.statuses.InProgress).replace(/[{}]/g, '').toLowerCase();
  const orgUrl = normalizeOrgUrl(fixture.org?.url);
  const tenantId = fixture.org?.tenantId;
  const resourceId = fixture.resource?.id;
  const token = getToken('msal');
  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = join('benchmark-output', `m3-auto-upsync-${runId}`);
  const cleanup = [];
  const results = [];
  mkdirSync(outDir, { recursive: true });

  try {
    for (const lifecycle of CASES) {
      const arrangement = await arrangeBookingDispatch({
        orgUrl,
        tenantId,
        resourceId,
        statusId: fixture.statuses.Scheduled,
        token,
        namePrefix: `FSM M3 auto-upsync ${lifecycle}`,
      });
      const item = {
        bookingId: arrangement.booking.id,
        lifecycle,
        offlineMutation: false,
        deleted: false,
      };
      cleanup.push(item);
      const result = await runCase({
        fsm,
        lifecycle,
        booking: arrangement.booking,
        orgUrl,
        token,
        item,
      });
      results.push(result);
      writeResults(outDir, { runId, results, partial: true });
    }
  } finally {
    await fsm.network.goOnline().catch(() => null);
    await ensureForeground(fsm).catch(() => null);
    for (const item of cleanup) {
      if (item.deleted) continue;
      if (item.offlineMutation) {
        await triggerManualSync(fsm).catch(() => null);
        const server = await readBookingStatus(orgUrl, token, item.bookingId).catch(() => null);
        if (server?.statusId !== IN_PROGRESS_ID) continue;
      }
      await deleteArrangedBooking({
        orgUrl,
        tenantId,
        bookingId: item.bookingId,
        token,
      }).then(() => {
        item.deleted = true;
      }).catch(() => null);
    }
  }

  const payload = {
    runId,
    autoUpsyncTimeoutMs: AUTO_UPSYNC_TIMEOUT_MS,
    results,
    cleanup,
  };
  const resultPath = writeResults(outDir, { ...payload, partial: false });
  await testInfo.attach('auto-upsync-reconnect-results', {
    body: JSON.stringify(payload, null, 2),
    contentType: 'application/json',
  });
  await testInfo.attach('auto-upsync-reconnect-results-file', {
    path: resultPath,
    contentType: 'application/json',
  });

  expect(results).toHaveLength(CASES.length);
  expect(results.every((result) => result.serverConfirmed)).toBeTruthy();
});

async function runCase({ fsm, lifecycle, booking, orgUrl, token, item }) {
  await ensureForeground(fsm);
  await ensureOnlineAndHydrated(fsm);
  await waitForOfflineBooking(fsm, booking.id);
  expect((await fsm.booking.ensureHome()).ok).toBeTruthy();
  expect((await fsm.booking.openBookingById(booking.id, 60_000)).ok).toBeTruthy();

  const traveling = await setStatusAndSave(fsm, 'Traveling');
  expect(traveling.ok, JSON.stringify(traveling)).toBeTruthy();
  const travelingServer = await observeServerStatus({
    fsm,
    orgUrl,
    token,
    bookingId: booking.id,
    expectedStatusId: traveling.transition.status.id,
    timeoutMs: 5 * 60_000,
  });
  expect(travelingServer.ok, JSON.stringify(travelingServer)).toBeTruthy();
  await waitForOfflineBooking(fsm, booking.id, 'Traveling');

  const lifecycleSetup = await prepareOfflineLifecycle(fsm, lifecycle, booking.id);
  const inProgress = await setStatusAndSave(fsm, 'In Progress');
  expect(inProgress.ok, JSON.stringify(inProgress)).toBeTruthy();
  item.offlineMutation = true;

  let backgrounded = null;
  if (lifecycle === 'background-resume') {
    backgrounded = await fsm.app.background();
    expect(backgrounded.ok, JSON.stringify(backgrounded)).toBeTruthy();
  }

  const reconnectStartedAt = new Date().toISOString();
  const reconnect = await fsm.network.goOnline();
  expect(reconnect.ok, JSON.stringify(reconnect)).toBeTruthy();
  const resumed = lifecycle === 'background-resume'
    ? await resumeAfterReconnect(fsm)
    : null;

  const automatic = await observeServerStatus({
    fsm,
    orgUrl,
    token,
    bookingId: booking.id,
    expectedStatusId: IN_PROGRESS_ID,
    timeoutMs: AUTO_UPSYNC_TIMEOUT_MS,
  });
  let manualRecovery = null;
  let lifecycleRecovery = null;
  let serverConfirmed = automatic.ok;

  if (!automatic.ok && lifecycle === 'foreground') {
    const background = await fsm.app.background();
    const resumed = background.ok ? await resumeAfterReconnect(fsm) : null;
    const server = resumed?.ok
      ? await observeServerStatus({
          fsm,
          orgUrl,
          token,
          bookingId: booking.id,
          expectedStatusId: IN_PROGRESS_ID,
          timeoutMs: 60_000,
        })
      : { ok: false, reason: 'foreground-lifecycle-recovery-unavailable' };
    lifecycleRecovery = { background, resumed, server };
    serverConfirmed = server.ok;
  }

  if (!serverConfirmed) {
    await ensureForeground(fsm);
    const trigger = await triggerManualSync(fsm);
    const server = await observeServerStatus({
      fsm,
      orgUrl,
      token,
      bookingId: booking.id,
      expectedStatusId: IN_PROGRESS_ID,
      timeoutMs: 60_000,
    });
    manualRecovery = { trigger, server };
    serverConfirmed = server.ok;
  }

  if (serverConfirmed) {
    await deleteArrangedBooking({
      orgUrl,
      tenantId: readFixtureConfig().fixture.org?.tenantId,
      bookingId: booking.id,
      token,
    });
    item.deleted = true;
  }

  return {
    lifecycle,
    booking,
    travelingServer,
    lifecycleSetup,
    inProgress: summarizeTransition(inProgress),
    backgrounded,
    reconnectStartedAt,
    reconnect,
    resumed,
    automatic,
    lifecycleRecovery,
    manualRecovery,
    serverConfirmed,
  };
}

async function prepareOfflineLifecycle(fsm, lifecycle, bookingId) {
  const offline = await fsm.network.goOffline();
  expect(offline.ok, JSON.stringify(offline)).toBeTruthy();
  await waitForConnectivity(fsm, 'not-connected', 60_000);
  if (lifecycle !== 'cold-offline-launch') return { offline };

  const terminated = await fsm.app.terminate();
  const launched = await fsm.app.launch({ timeoutMs: 90_000 });
  expect(launched.ok, JSON.stringify(launched)).toBeTruthy();
  await waitForConnectivity(fsm, 'not-connected', 60_000);
  expect((await fsm.booking.ensureHome()).ok).toBeTruthy();
  const opened = await fsm.booking.openBookingById(bookingId, 90_000);
  expect(opened.ok, JSON.stringify(opened)).toBeTruthy();
  return { offline, terminated, launched, opened };
}

async function resumeAfterReconnect(fsm) {
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  const launched = await fsm.app.launch({ timeoutMs: 90_000 });
  expect(launched.ok, JSON.stringify(launched)).toBeTruthy();
  return launched;
}

async function observeServerStatus({
  fsm,
  orgUrl,
  token,
  bookingId,
  expectedStatusId,
  timeoutMs,
}) {
  const started = Date.now();
  const samples = [];
  while (Date.now() - started < timeoutMs) {
    const server = await readBookingStatus(orgUrl, token, bookingId).catch((error) => ({
      error: String(error?.message || error),
    }));
    const sample = {
      elapsedMs: Date.now() - started,
      at: new Date().toISOString(),
      server,
      sync: await readSyncStatus(fsm),
      device: fsm.device.readInteractiveState?.() || null,
    };
    samples.push(sample);
    if (server.statusId === expectedStatusId) {
      return { ok: true, elapsedMs: sample.elapsedMs, samples };
    }
    await delay(SAMPLE_INTERVAL_MS);
  }
  return {
    ok: false,
    reason: 'booking-server-status-timeout',
    elapsedMs: Date.now() - started,
    samples,
  };
}

async function ensureOnlineAndHydrated(fsm) {
  const online = await fsm.network.goOnline();
  expect(online.ok, JSON.stringify(online)).toBeTruthy();
  await ensureForeground(fsm);
  const cleanup = await fsm.cleanupDirtyFormBeforeNavigation();
  expect(cleanup.ok, JSON.stringify(cleanup)).toBeTruthy();
  const home = await fsm.booking.ensureHome();
  expect(home.ok, JSON.stringify(home)).toBeTruthy();
  const synced = await triggerManualSync(fsm);
  expect(synced.ok, JSON.stringify(synced)).toBeTruthy();
}

async function triggerManualSync(fsm) {
  await ensureForeground(fsm);
  const routed = await fsm.sync.route({ surface: 'offline-status' });
  if (!routed.ok) return routed;
  const triggered = await routed.handler.checkForUpdates({
    waitForReady: true,
    timeoutMs: MANUAL_RECOVERY_TIMEOUT_MS,
  });
  const closed = await routed.handler.close().catch((error) => ({
    ok: false,
    error: String(error?.message || error),
  }));
  return triggered.ok && closed.ok
    ? { ...triggered, closed }
    : { ok: false, reason: triggered.reason || closed.reason || 'manual-sync-close-failed', triggered, closed };
}

async function waitForOfflineBooking(fsm, bookingId, status = null) {
  const hydrated = await fsm.bookingLifecycle.waitForOfflineRecord(bookingId, {
    status,
    timeoutMs: 5 * 60_000,
  });
  expect(hydrated.ok, JSON.stringify(hydrated)).toBeTruthy();
  return hydrated;
}

async function ensureForeground(fsm) {
  const state = fsm.device.readInteractiveState?.() || null;
  if (state?.focus?.includes(fsm.device.pkg) && !fsm.page.isClosed?.()) return state;
  const launched = await fsm.app.launch({ timeoutMs: 90_000 });
  expect(launched.ok, JSON.stringify(launched)).toBeTruthy();
  return fsm.device.readInteractiveState?.() || null;
}

async function waitForConnectivity(fsm, expected, timeoutMs) {
  const started = Date.now();
  let state = null;
  while (Date.now() - started < timeoutMs) {
    if (fsm.page.isClosed?.()) {
      await fsm.reacquire({ timeoutMs: Math.min(30_000, timeoutMs) });
    }
    state = await fsm.sync.read().catch((error) => ({
      error: String(error?.message || error),
    }));
    if (!state?.error && state?.connectivityStatus === expected) {
      return { ok: true, expected, state, elapsedMs: Date.now() - started };
    }
    await delay(500);
  }
  const result = {
    ok: false,
    reason: 'connectivity-wait-timeout',
    expected,
    state,
    elapsedMs: Date.now() - started,
  };
  expect(result.ok, JSON.stringify(result)).toBeTruthy();
  return result;
}

async function readSyncStatus(fsm) {
  try {
    if (fsm.page.isClosed?.()) await fsm.reacquire({ timeoutMs: 10_000 });
    return fsm.sync.read();
  } catch (error) {
    return { error: String(error?.message || error) };
  }
}

function summarizeTransition(result) {
  return {
    ok: result.ok,
    status: result.transition?.status,
    before: result.transition?.before?.status,
    after: result.after?.status,
    saveReturnMs: result.save?.ms,
  };
}

async function setStatusAndSave(fsm, status) {
  let transition = await fsm.bookingLifecycle.transition(status, { save: false });
  if (!transition.ok && transition.reason === 'booking-status-option-unavailable') {
    await delay(1_000);
    transition = await fsm.bookingLifecycle.transition(status, { save: false });
  }
  if (!transition.ok) return transition;
  const save = await fsm.booking.save(60_000);
  if (!save.ok) return { ok: false, reason: 'booking-direct-save-failed', transition, save };
  const started = Date.now();
  let after = null;
  while (Date.now() - started < 15_000) {
    after = await fsm.bookingLifecycle.readLocal();
    if (after.ok && !after.context.dirty) {
      return { ok: true, transition, save, after };
    }
    await delay(300);
  }
  return { ok: false, reason: 'booking-direct-save-settle-timeout', transition, save, after };
}

function writeResults(outDir, payload) {
  const path = join(outDir, 'results.json');
  writeFileSync(path, JSON.stringify(payload, null, 2));
  return path;
}

function normalizeOrgUrl(value) {
  const url = String(value || '').replace(/\/+$/, '');
  if (!url) throw new Error('Fixture org URL is required.');
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
