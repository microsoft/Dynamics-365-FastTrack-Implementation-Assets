import { test, expect } from './fixtures.mjs';
import {
  arrangeInspectionDispatch,
  dataverseRequest,
  deleteArrangedBooking,
  deleteArrangedInspectionDispatch,
  readFixtureConfig,
} from '../src/lib/index.mjs';
import {
  answerInspection,
  normalizeId,
  openInspectionTask,
  readInspectionAnswers,
  readInspectionResponseServer,
  waitForInspectionResponse,
} from '../src/lib/handlers/field-service/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

let fixture;

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('persists an Inspection offline and upsynces its canonical response', async ({ fsm }, testInfo) => {
  test.setTimeout(25 * 60_000);
  const runKey = new Date().toISOString().replace(/[:.]/g, '-');
  const expectedUi = {
    safeToOperate: 'No',
    observation: `M4 offline inspection ${runKey}`,
    meterReading: '84',
    outcome: 'Follow-up required',
  };
  const expectedServer = {
    fsm_safe_to_operate: expectedUi.safeToOperate,
    fsm_observation: expectedUi.observation,
    fsm_meter_reading: expectedUi.meterReading,
    fsm_outcome: expectedUi.outcome,
  };
  const evidence = {};
  let arrangement = null;
  let responseVerified = false;
  let primaryError = null;

  try {
    expect((await fsm.network.goOnline()).ok).toBeTruthy();
    const cleanup = await fsm.cleanupDirtyFormBeforeNavigation();
    expect(cleanup.ok, diagnostic(cleanup)).toBeTruthy();
    const preflightSync = await triggerManualSync(fsm, 5 * 60_000);
    expect(preflightSync.ok, diagnostic(preflightSync)).toBeTruthy();
    const staleCleanup = await cleanupStaleOfflineFixtures();
    evidence.preflight = { sync: preflightSync, staleCleanup };
    arrangement = await arrangeInspectionDispatch({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      resourceId: fixture.resource?.id,
      namePrefix: `FSM M4 Offline ${runKey}`,
    });
    evidence.arrangement = arrangement;

    const initialSync = await triggerManualSync(fsm, 5 * 60_000);
    expect(initialSync.ok, diagnostic(initialSync)).toBeTruthy();
    evidence.initialSync = initialSync;
    const opened = await openInspectionTask({
      fsm,
      bookingId: arrangement.booking.id,
      serviceTaskId: arrangement.serviceTask.id,
      serviceTaskName: arrangement.serviceTask.name,
    });
    expect(opened.ok, diagnostic(opened)).toBeTruthy();
    evidence.initialOpen = opened;
    const baseline = await readInspectionResponseServer({
      fixture,
      serviceTaskId: arrangement.serviceTask.id,
    });
    expect(serverMatches(baseline.answers, expectedServer)).toBeFalsy();
    evidence.serverBaseline = baseline;

    const offline = await fsm.network.goOffline();
    expect(offline.ok, diagnostic(offline)).toBeTruthy();
    const disconnected = await waitForFsmOfflineState(fsm, 60_000);
    expect(disconnected.ok, diagnostic(disconnected)).toBeTruthy();
    evidence.offline = { transport: offline, connectivity: disconnected };

    const entered = await answerInspection(fsm.page, expectedUi);
    expect(entered).toEqual(expectedUi);
    const saved = await fsm.form.save(90_000);
    expect(saved.ok, diagnostic(saved)).toBeTruthy();
    const savedContext = await fsm.form.context();
    expect(savedContext.dirty).toBeFalsy();
    const serverWhileOffline = await readInspectionResponseServer({
      fixture,
      serviceTaskId: arrangement.serviceTask.id,
    });
    expect(serverMatches(serverWhileOffline.answers, expectedServer)).toBeFalsy();
    evidence.offlineSave = { entered, saved, savedContext, serverWhileOffline };

    const reopenedAfterNavigation = await reopenAndRead(fsm, arrangement);
    expect(reopenedAfterNavigation.ok, diagnostic(reopenedAfterNavigation)).toBeTruthy();
    expect(reopenedAfterNavigation.answers).toEqual(expectedUi);
    evidence.navigationPersistence = reopenedAfterNavigation;

    const terminated = await fsm.app.terminate();
    const launched = await fsm.app.launch({ timeoutMs: 90_000 });
    expect(launched.ok, diagnostic(launched)).toBeTruthy();
    const stillDisconnected = await waitForFsmOfflineState(fsm, 60_000);
    expect(stillDisconnected.ok, diagnostic(stillDisconnected)).toBeTruthy();
    const reopenedAfterRelaunch = await reopenAndRead(fsm, arrangement);
    expect(reopenedAfterRelaunch.ok, diagnostic(reopenedAfterRelaunch)).toBeTruthy();
    expect(reopenedAfterRelaunch.answers).toEqual(expectedUi);
    evidence.relaunchPersistence = {
      terminated,
      launched,
      connectivity: stillDisconnected,
      reopened: reopenedAfterRelaunch,
    };

    const online = await fsm.network.goOnline();
    expect(online.ok, diagnostic(online)).toBeTruthy();
    const upsync = await triggerManualSync(fsm, 10 * 60_000);
    expect(upsync.ok, diagnostic(upsync)).toBeTruthy();
    const response = await waitForInspectionResponse({
      fixture,
      serviceTaskId: arrangement.serviceTask.id,
      expected: expectedServer,
      timeoutMs: 3 * 60_000,
    });
    expect(response.ok, diagnostic(response)).toBeTruthy();
    responseVerified = true;
    evidence.upsync = { online, upsync, response };
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    evidence.networkRestore = await fsm.network.goOnline().catch((error) => ({
      ok: false,
      error: String(error?.message || error),
    }));
    if (arrangement && responseVerified) {
      evidence.cleanup = await deleteArrangedInspectionDispatch({
        orgUrl: fixture.org?.url,
        tenantId: fixture.org?.tenantId,
        bookingId: arrangement.booking.id,
        serviceTaskId: arrangement.serviceTask.id,
      }).catch((error) => ({
        ok: false,
        error: String(error?.message || error),
      }));
      if (!evidence.cleanup.ok && !primaryError) {
        throw new Error(`Inspection cleanup failed: ${diagnostic(evidence.cleanup)}`);
      }
    } else {
      evidence.cleanup = {
        ok: false,
        skipped: true,
        reason: 'response-not-verified',
        bookingId: arrangement?.booking?.id || null,
        serviceTaskId: arrangement?.serviceTask?.id || null,
      };
    }
    await testInfo.attach('m4-inspection-offline', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

async function reopenAndRead(fsm, arrangement) {
  let last = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      if (fsm.page?.isClosed?.()) {
        await fsm.reacquire({ timeoutMs: 60_000, delayBeforeMs: 1_000 });
      }
      const opened = await openInspectionTask({
        fsm,
        bookingId: arrangement.booking.id,
        serviceTaskId: arrangement.serviceTask.id,
        serviceTaskName: arrangement.serviceTask.name,
      });
      if (!opened.ok) {
        last = { attempt, opened };
        continue;
      }
      const answers = await readInspectionAnswers(fsm.page);
      return { ok: true, attempt, opened, answers };
    } catch (error) {
      last = {
        attempt,
        error: String(error?.message || error),
        pageClosed: fsm.page?.isClosed?.() || false,
      };
      if (!last.pageClosed) break;
    }
  }
  return { ok: false, reason: 'inspection-reopen-read-failed', last };
}

async function triggerManualSync(fsm, timeoutMs) {
  if (fsm.page?.isClosed?.()) {
    await fsm.reacquire({ timeoutMs: 60_000, delayBeforeMs: 2_000 });
  }
  const routed = await fsm.sync.route({ surface: 'offline-status' });
  if (!routed.ok) return routed;
  const triggered = await routed.handler.checkForUpdates({
    waitForReady: true,
    timeoutMs,
  }).catch((error) => ({
    ok: false,
    reason: 'check-for-updates-failed',
    error: String(error?.message || error),
  }));
  const closed = await routed.handler.close().catch((error) => ({
    ok: false,
    reason: 'offline-status-close-failed',
    error: String(error?.message || error),
  }));
  return triggered.ok && closed.ok
    ? { ok: true, triggered, closed }
    : { ok: false, reason: triggered.reason || closed.reason || 'manual-sync-failed', triggered, closed };
}

async function cleanupStaleOfflineFixtures() {
  const opts = {
    orgUrl: fixture.org?.url,
    tenantId: fixture.org?.tenantId,
    userAgent: 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-offline-stale-cleanup)',
  };
  const tasks = await dataverseRequest(
    opts,
    '/msdyn_workorderservicetasks?' +
      '$select=msdyn_workorderservicetaskid,msdyn_name&' +
      "$filter=startswith(msdyn_name,'FSM M4 Offline ')&$top=100",
  );
  const deletedTasks = [];
  for (const row of tasks?.value || []) {
    const id = normalizeId(row.msdyn_workorderservicetaskid);
    if (!id) continue;
    await dataverseRequest(opts, `/msdyn_workorderservicetasks(${id})`, { method: 'DELETE' });
    deletedTasks.push({ id, name: row.msdyn_name });
  }
  const bookings = await dataverseRequest(
    opts,
    '/bookableresourcebookings?' +
      '$select=bookableresourcebookingid,name&' +
      "$filter=startswith(name,'FSM M4 Offline ')&$top=100",
  );
  const deletedBookings = [];
  for (const row of bookings?.value || []) {
    const id = normalizeId(row.bookableresourcebookingid);
    if (!id) continue;
    await deleteArrangedBooking({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      bookingId: id,
      userAgent: opts.userAgent,
    });
    deletedBookings.push({ id, name: row.name });
  }
  return { ok: true, deletedTasks, deletedBookings };
}

async function waitForFsmOfflineState(fsm, timeoutMs) {
  const started = Date.now();
  let state = null;
  while (Date.now() - started < timeoutMs) {
    if (fsm.page?.isClosed?.()) {
      try {
        await fsm.reacquire({ timeoutMs: 30_000, delayBeforeMs: 1_000 });
      } catch (error) {
        state = { error: String(error?.message || error) };
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }
    }
    try {
      state = await fsm.sync.read();
    } catch (error) {
      state = { error: String(error?.message || error) };
      try {
        await fsm.reacquire({ timeoutMs: 30_000, delayBeforeMs: 1_000 });
      } catch (reacquireError) {
        state.reacquireError = String(reacquireError?.message || reacquireError);
      }
    }
    if (
      !state?.error &&
      ['not-connected', 'pending-changes'].includes(state?.connectivityStatus)
    ) {
      return {
        ok: true,
        state,
        elapsedMs: Date.now() - started,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return {
    ok: false,
    reason: 'offline-state-timeout',
    state,
    elapsedMs: Date.now() - started,
  };
}

function diagnostic(value) {
  return JSON.stringify(value, null, 2);
}

function serverMatches(actual, expected) {
  return Object.entries(expected).every(
    ([key, value]) => String(actual?.[key] ?? '') === String(value),
  );
}
