import { fileURLToPath } from 'node:url';
import { test, expect } from './fixtures.mjs';
import {
  boundedDialogEvidence,
  captureMobileScriptErrorDialog,
  dataverseRequest,
  deleteArrangedBooking,
  persistSystemError,
  readFixtureConfig,
} from '../src/lib/index.mjs';
import {
  getToken,
  waitForBookingStatus,
} from '../src/lib/dataverse/oracle.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
  (mutationAllowed = process.env.FSM_ALLOW_LIFECYCLE_MUTATION === '1' ||
  fixture?.journey?.allowLifecycleMutation === true);
});

let fixture;
let mutationAllowed;
const fileNotePath = fileURLToPath(new URL('./fixtures/m3-file-note.txt', import.meta.url));

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('technician completes a dispatched booking through an offline work session', async ({ fsm, fsmStep }, testInfo) => {
  test.setTimeout(45 * 60_000);
  test.skip(!mutationAllowed, 'Set journey.allowLifecycleMutation=true or FSM_ALLOW_LIFECYCLE_MUTATION=1.');

  const journey = fixture.journey || {};
  const evidence = { transitions: [] };
  let booking;
  let cleanupBookingId = null;
  let networkStarted = false;
  let primaryError = null;
  const m3Step = createProgressStep(fsmStep, 8);

  try {
    await fsm.network.start({ label: 'm3-dispatch-to-completion' });
    networkStarted = true;

    const startupOnloadError = await captureExpectedScriptError({
      fsm,
      testInfo,
      stepTitle: 'prepare M3 from prior offline Booking state',
      timeoutMs: 1_000,
    });
    expect(startupOnloadError.ok, diagnostic(startupOnloadError)).toBeTruthy();
    if (startupOnloadError.present) {
      evidence.systemErrors ||= [];
      evidence.systemErrors.push(startupOnloadError);
    }

    await m3Step('cache app navigation metadata for offline use', async () => {
      let metadata;
      try {
        metadata = await fsm.discovery.load();
      } catch (error) {
        if (!/Target page, context or browser has been closed/i.test(String(error?.message || error))) {
          throw error;
        }
        await fsm.reacquire({ timeoutMs: 60_000 });
        metadata = await fsm.discovery.load({ refresh: true });
      }
      const sitemapXml =
        metadata?.sitemap?.sitemap?.sitemapxml ||
        metadata?.sitemap?.appmodule?.sitemapxml ||
        null;
      expect(sitemapXml, 'The Field Service app sitemap must be cached before radios are disabled.').toBeTruthy();
      evidence.offlineNavigationMetadata = {
        cached: true,
        sitemapBytes: sitemapXml.length,
      };
    });

    const staleSaveError = await dismissStaleSaveErrorDialog(fsm);
    expect(staleSaveError.ok, diagnostic(staleSaveError)).toBeTruthy();
    if (staleSaveError.present) {
      evidence.staleSaveError = staleSaveError;
    }

    await m3Step('dispatch a suitable booking and open its push notification', async () => {
      fsm.network.mark('dispatch');
      const dispatch = await fsm.bookings.dispatch({
        namePrefix: journey.bookingNamePrefix || 'FSM M3',
        pushTimeoutMs: journey.pushTimeoutMs ?? 3 * 60_000,
      }, {
        allowDialogs: [
          {
            route: 'alert',
            title: /record is unavailable/i,
            message: /requested record was not found/i,
          },
          {
            route: 'script-error',
            title: /scripts for this record has caused an error/i,
          },
        ],
      });
      evidence.arrangement = dispatch.arrangement || null;
      cleanupBookingId = dispatch.arrangement?.booking?.id || null;
      expect(dispatch.ok, diagnostic(dispatch)).toBeTruthy();
      evidence.push = notificationEvidence(dispatch.notification);
      evidence.notificationDelivery = notificationDeliveryEvidence(dispatch);
      evidence.booking = {
        id: dispatch.booking.id,
        name: dispatch.booking.name,
      };
      booking = dispatch.booking;
      cleanupBookingId = booking.id;

      fsm.network.mark('push-foreground', { bookingId: booking.id });
      const backgrounded = await fsm.app.background();
      expect(backgrounded.ok, diagnostic(backgrounded)).toBeTruthy();

      const opened = await booking.openFromNotification({
        preTapDwellMs: journey.pushNotificationDwellMs ?? 3_000,
      });
      evidence.pushOpen = opened;
      console.log('M3 push-open evidence:', JSON.stringify(notificationOpenLogEvidence(opened), null, 2));
      for (const attempt of opened.attempts || []) {
        if (attempt.event !== 'expected-script-error') continue;
        const record = await persistSystemError({
          stepTitle: 'dispatch a suitable booking and open its push notification',
          category: 'expected-script-error',
          evidence: attempt.dialog?.evidence || attempt.dialog,
          page: fsm.page,
          device: fsm.device,
          testInfo,
        });
        evidence.systemErrors ||= [];
        evidence.systemErrors.push({
          expectedScriptError: true,
          recordPath: record.recordPath,
        });
      }
      expect(opened.ok, diagnostic(opened)).toBeTruthy();
      expect(opened.opened.page).toBeTruthy();
      evidence.pushForeground = {
        backgrounded,
        reacquired: true,
        pageTitle: await fsm.page.title(),
        elapsedMs: opened.elapsedMs,
        attempts: opened.attempts,
        interactive: opened.interactive,
      };
    }, {
      allowDialogs: [
        {
          route: 'alert',
          title: /record is unavailable/i,
          message: /requested record was not found/i,
        },
        {
          route: 'script-error',
          title: /scripts for this record has caused an error/i,
        },
      ],
    });

    await m3Step('set Traveling, save, terminate FSM, and disable the network', async () => {
      fsm.network.mark('traveling');
      const traveling = await booking.status.set('Traveling');
      expect(traveling.ok, diagnostic(traveling)).toBeTruthy();
      evidence.transitions.push(summarizeTransition(traveling));

      const travelingUpsync = await booking.status.waitForServer('Traveling', {
        timeoutMs: 5 * 60_000,
      });
      expect(travelingUpsync.ok, diagnostic(travelingUpsync)).toBeTruthy();
      evidence.travelingUpsync = {
        elapsedMs: travelingUpsync.elapsedMs,
        bookingId: travelingUpsync.state?.id || booking.id,
        status: travelingUpsync.state?.status || null,
        timing: travelingUpsync.state?.timing || null,
      };

      const offlineHydration = await booking.offline.waitForHydration({
        status: 'Traveling',
        timeoutMs: 5 * 60_000,
      });
      expect(offlineHydration.ok, diagnostic(offlineHydration)).toBeTruthy();
      evidence.offlineHydration = offlineHydration;

      fsm.network.mark('terminate-and-offline');
      expect((await fsm.app.terminate()).ok).toBeTruthy();
      const offlineTransport = await fsm.network.goOffline();
      expect(offlineTransport.ok, diagnostic(offlineTransport)).toBeTruthy();
      evidence.offlineTransport = offlineTransport;
    }, { allowDialogs: ['booking-status-picker'] });

    await m3Step('relaunch offline and reopen the same booking from Agenda', async () => {
      fsm.network.mark('offline-relaunch');
      const launched = await fsm.app.launch({
        delayBeforeMs: journey.offlineRelaunchDelayMs ?? 5000,
        timeoutMs: 90_000,
      });
      expect(launched.ok, diagnostic(launched)).toBeTruthy();
      const onloadError = await captureExpectedScriptError({
        fsm,
        testInfo,
        stepTitle: 'relaunch offline and reopen the same booking from Agenda',
        timeoutMs: 15_000,
      });
      expect(onloadError.ok, diagnostic(onloadError)).toBeTruthy();
      if (onloadError.present) {
        evidence.systemErrors ||= [];
        evidence.systemErrors.push(onloadError);
      }
      const offline = await fsm.sync.waitForConnectivity('not-connected', {
        timeoutMs: 15_000,
      });
      evidence.offlineConnectivityIndicator = offline;

      fsm.network.mark('offline-agenda-open');
      let opened = await booking.openFromAgenda({
        status: 'Traveling',
      });
      if (!opened.ok) {
        const lateOnloadError = await captureExpectedScriptError({
          fsm,
          testInfo,
          stepTitle: 'relaunch offline and reopen the same booking from Agenda',
          timeoutMs: 1_000,
        });
        expect(lateOnloadError.ok, diagnostic(lateOnloadError)).toBeTruthy();
        if (lateOnloadError.present) {
          evidence.systemErrors ||= [];
          evidence.systemErrors.push(lateOnloadError);
          opened = await booking.openFromAgenda({ status: 'Traveling' });
        }
      }
      expect(opened.ok, diagnostic(opened)).toBeTruthy();
      const postOpenOnloadError = await captureExpectedScriptError({
        fsm,
        testInfo,
        stepTitle: 'relaunch offline and reopen the same booking from Agenda',
        timeoutMs: 1_000,
      });
      expect(postOpenOnloadError.ok, diagnostic(postOpenOnloadError)).toBeTruthy();
      if (postOpenOnloadError.present) {
        evidence.systemErrors ||= [];
        evidence.systemErrors.push(postOpenOnloadError);
      }
      evidence.offlineAgendaEntry = opened;
    }, {
      allowDialogs: [{
        route: 'script-error',
        title: /scripts for this record has caused an error/i,
      }],
    });

    await m3Step('set In Progress, return home, and reopen the same booking', async () => {
      fsm.network.mark('in-progress');
      const inProgress = await booking.status.set('In Progress');
      expect(inProgress.ok, diagnostic(inProgress)).toBeTruthy();
      evidence.transitions.push(summarizeTransition(inProgress));
      const transitionOnloadError = await captureExpectedScriptError({
        fsm,
        testInfo,
        stepTitle: 'set In Progress, return home, and reopen the same booking',
        timeoutMs: 1_000,
      });
      expect(transitionOnloadError.ok, diagnostic(transitionOnloadError)).toBeTruthy();
      if (transitionOnloadError.present) {
        evidence.systemErrors ||= [];
        evidence.systemErrors.push(transitionOnloadError);
      }

      const home = await booking.goHome();
      expect(home.ok, diagnostic(home)).toBeTruthy();
      const reopened = await booking.openFromAgenda({
        status: 'In Progress',
      });
      expect(reopened.ok, diagnostic(reopened)).toBeTruthy();
      const postOpenOnloadError = await captureExpectedScriptError({
        fsm,
        testInfo,
        stepTitle: 'set In Progress, return home, and reopen the same booking',
        timeoutMs: 1_000,
      });
      expect(postOpenOnloadError.ok, diagnostic(postOpenOnloadError)).toBeTruthy();
      if (postOpenOnloadError.present) {
        evidence.systemErrors ||= [];
        evidence.systemErrors.push(postOpenOnloadError);
      }
      evidence.offlineAgendaReentry = reopened;
    }, {
      allowDialogs: [
        'booking-status-picker',
        {
          route: 'script-error',
          title: /scripts for this record has caused an error/i,
        },
      ],
    });

    if (process.env.FSM_M3_STOP_AFTER_OFFLINE_REOPEN === '1') {
      evidence.boundedRun = {
        stoppedAfter: 'offline-in-progress-reopen',
        reason: 'focused-booking-onload-reproduction',
      };
      return;
    }

    await m3Step('complete two Service Tasks and add a Work Order Product offline', async () => {
      fsm.network.mark('offline-work-execution');
      const tasks = await booking.workOrder.serviceTasks.complete(2);
      console.log('M3 Service Task evidence:', JSON.stringify(tasks, null, 2));
      expect(tasks.ok, diagnostic(tasks)).toBeTruthy();
      expect(tasks.count).toBe(2);
      evidence.serviceTasks = tasks;

      const product = await booking.workOrder.products.add();
      expect(product.ok, diagnostic(product)).toBeTruthy();
      evidence.product = product;
    });

    await m3Step('add text and file Notes, then save the booking offline', async () => {
      fsm.network.mark('offline-notes');
      const textNote = await booking.workOrder.notes.addText(
        journey.noteText || 'M3 technician note created while offline.',
      );
      expect(textNote.ok, diagnostic(textNote)).toBeTruthy();
      const fileNote = await booking.workOrder.notes.addFile({
        path: fileNotePath,
        text: 'M3 file-note evidence.',
      });
      expect(fileNote.ok, diagnostic(fileNote)).toBeTruthy();
      evidence.notes = { text: textNote, file: fileNote };

      fsm.network.mark('offline-booking-save');
      const saved = await booking.save();
      expect(saved.ok, diagnostic(saved)).toBeTruthy();
      evidence.offlineSave = saved;
    });

    await m3Step('restore connectivity, wait for sync recovery, and complete the booking', async () => {
      fsm.network.mark('reconnect');
      expect((await fsm.network.goOnline()).ok).toBeTruthy();
      const serverToken = getToken();
      const waitForServer = (statusId, options) => waitForBookingStatus(
        fixture.org?.url,
        serverToken,
        booking.id,
        statusId,
        options,
      );
      const automatic = await waitForServer(fixture.statuses.InProgress, {
        timeoutMs: 15_000,
      });
      let upsync = {
        ok: automatic.ok,
        route: 'automatic',
        automatic,
      };
      if (!automatic.ok) {
        const triggered = await triggerUpsyncQueue(fsm, {
          timeoutMs: 10 * 60_000,
          waitForReady: false,
        });
        expect(triggered.ok, diagnostic(triggered)).toBeTruthy();
        let server = await waitForServer(fixture.statuses.InProgress, {
          timeoutMs: 2 * 60_000,
        });
        let lifecycleRecovery = null;
        if (!server.ok) {
          const backgrounded = await fsm.app.background();
          await fsm.page.waitForTimeout(2_000);
          const resumed = backgrounded.ok
            ? await fsm.app.launch({ timeoutMs: 90_000 })
            : { ok: false, reason: 'background-failed' };
          const recoveredServer = resumed.ok
            ? await waitForServer(fixture.statuses.InProgress, {
                timeoutMs: 2 * 60_000,
              })
            : { ok: false, reason: 'resume-failed' };
          lifecycleRecovery = {
            backgrounded,
            dwellMs: 2_000,
            resumed,
            serverBeforeRecovery: server,
            recoveredServer,
          };
          server = recoveredServer;
        }
        let coldRestartRecovery = null;
        if (!server.ok) {
          const terminated = await fsm.app.terminate();
          const relaunched = terminated.ok
            ? await fsm.app.launch({
                delayBeforeMs: 2_000,
                timeoutMs: 90_000,
              })
            : { ok: false, reason: 'terminate-failed' };
          const recoveredServer = relaunched.ok
            ? await waitForServer(fixture.statuses.InProgress, {
                timeoutMs: 2 * 60_000,
              })
            : { ok: false, reason: 'relaunch-failed' };
          coldRestartRecovery = {
            terminated,
            dwellMs: 2_000,
            relaunched,
            serverBeforeRecovery: server,
            recoveredServer,
          };
          server = recoveredServer;
        }
        upsync = {
          ok: server.ok,
          route: coldRestartRecovery
            ? 'check-for-updates-background-resume-cold-restart'
            : lifecycleRecovery
              ? 'check-for-updates-background-resume'
              : 'check-for-updates',
          automatic,
          triggered,
          lifecycleRecovery,
          coldRestartRecovery,
          server,
        };
      }
      expect(upsync.ok, diagnostic(upsync)).toBeTruthy();
      evidence.reconnect = upsync;

      fsm.network.mark('completed');
      const completed = await booking.status.set('Completed', {
        completionMinutes: 45,
      });
      expect(completed.ok, diagnostic(completed)).toBeTruthy();
      evidence.transitions.push(summarizeTransition(completed));

      const server = await waitForServer(fixture.statuses.Completed, {
        timeoutMs: 10 * 60_000,
      });
      expect(server.ok, diagnostic(server)).toBeTruthy();
      expect(server.state.timing.starttime).toBeTruthy();
      expect(server.state.timing.actualArrivalTime).toBeTruthy();
      expect(server.state.timing.endtime).toBeTruthy();
      evidence.server = server.state;
    }, { allowDialogs: ['booking-status-picker'] });
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (networkStarted && fsm.network.active) {
      evidence.network = await fsm.network.stop().catch((error) => ({
        ok: false,
        error: String(error?.message || error),
      }));
    }
    evidence.networkRestore = await fsm.network.goOnline().catch((error) => ({
      ok: false,
      error: String(error?.message || error),
    }));
    await testInfo.attach('m3-dispatch-to-completion', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
    if (cleanupBookingId) {
      let cleanupError = null;
      try {
        const upsync = booking
          ? await settleUpsyncQueueBeforeCleanup(fsm, {
              networkRestore: evidence.networkRestore,
            })
          : {
              ok: true,
              required: false,
              reason: 'booking-never-reached-mobile-lifecycle',
            };
        if (!upsync.ok) {
          throw new Error(
            `Booking cleanup deferred because the FSM upsync queue did not settle: ${diagnostic(upsync)}`,
          );
        }
        evidence.mutationCleanup = await cleanupM3WorkOrderMutations({
          evidence,
          orgUrl: fixture.org?.url,
          tenantId: fixture.org?.tenantId,
          token: getToken(),
        });
        if (!evidence.mutationCleanup.ok) {
          throw new Error(
            `M3 work-order mutation cleanup failed: ${diagnostic(evidence.mutationCleanup)}`,
          );
        }
        evidence.cleanup = await deleteArrangedBooking({
          orgUrl: fixture.org?.url,
          tenantId: fixture.org?.tenantId,
          bookingId: cleanupBookingId,
        });
        evidence.cleanup.upsync = upsync;
      } catch (error) {
        cleanupError = error;
        evidence.cleanup = {
          ok: false,
          bookingId: cleanupBookingId,
          deferred: true,
          error: String(error?.message || error),
        };
        console.error(`M3 Booking cleanup failed: ${evidence.cleanup.error}`);
      }
      await testInfo.attach('m3-booking-cleanup', {
        body: JSON.stringify(evidence.cleanup, null, 2),
        contentType: 'application/json',
      });
      if (cleanupError && !primaryError) throw cleanupError;
    }
  }
});

async function cleanupM3WorkOrderMutations({
  evidence,
  orgUrl,
  tenantId,
  token,
}) {
  const restoredTasks = [];
  const deletedProducts = [];
  const errors = [];
  const client = { orgUrl, tenantId, token, auth: 'none' };

  for (const completed of evidence.serviceTasks?.completed || []) {
    const id = normalizeGuid(
      completed.id ||
      completed.after?.recordState?.id ||
      completed.before?.recordState?.id,
    );
    if (!id) continue;
    const percentComplete = Number(completed.before?.recordState?.percentComplete ?? 0);
    try {
      await dataverseRequest(
        client,
        `/msdyn_workorderservicetasks(${id})`,
        {
          method: 'PATCH',
          body: { msdyn_percentcomplete: percentComplete },
        },
      );
      restoredTasks.push({ id, percentComplete });
    } catch (error) {
      errors.push({
        operation: 'restore-service-task',
        id,
        error: String(error?.message || error),
      });
    }
  }

  const productId = normalizeGuid(evidence.product?.created?.id);
  if (productId) {
    try {
      await dataverseRequest(
        client,
        `/msdyn_workorderproducts(${productId})`,
        { method: 'DELETE' },
      );
      deletedProducts.push(productId);
    } catch (error) {
      errors.push({
        operation: 'delete-work-order-product',
        id: productId,
        error: String(error?.message || error),
      });
    }
  }

  return {
    ok: errors.length === 0,
    restoredTasks,
    deletedProducts,
    errors,
  };
}

function normalizeGuid(value) {
  const id = String(value || '').replace(/[{}]/g, '').trim().toLowerCase();
  return id || null;
}

async function dismissStaleSaveErrorDialog(fsm) {
  const routed = await fsm.dialogs.route().catch(() => null);
  if (!routed?.ok) return { ok: true, present: false };
  const dialog = routed.evidence?.dialog || routed.info || {};
  const text = `${dialog.title || ''} ${dialog.message || ''}`;
  if (!/error saving changes/i.test(text)) {
    return {
      ok: false,
      present: true,
      reason: 'unexpected-startup-dialog',
      dialog: boundedDialogEvidence(dialog),
    };
  }
  const capabilities = await routed.handler.capabilities();
  const dismissed = capabilities.actions.includes('ok')
    ? await routed.handler.act('ok')
    : await routed.handler.close();
  return {
    ok: dismissed.ok,
    present: true,
    dialog: boundedDialogEvidence(dialog),
    dismissed,
  };
}

function createProgressStep(runStep, total) {
  let current = 0;
  return async (title, body, options) => {
    current += 1;
    const prefix = `[M3 ${current}/${total}]`;
    const started = Date.now();
    console.log(`${prefix} START ${title}`);
    try {
      const result = await runStep(title, body, options);
      console.log(`${prefix} PASS ${title} (${formatElapsed(Date.now() - started)})`);
      return result;
    } catch (error) {
      console.log(`${prefix} FAIL ${title} (${formatElapsed(Date.now() - started)}): ${error?.message || error}`);
      throw error;
    }
  };
}

function formatElapsed(elapsedMs) {
  const seconds = Math.round(elapsedMs / 1_000);
  return seconds >= 60
    ? `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    : `${seconds}s`;
}

async function settleUpsyncQueueBeforeCleanup(fsm, {
  networkRestore,
  timeoutMs = 5 * 60_000,
} = {}) {
  if (!networkRestore?.ok) {
    return {
      ok: false,
      reason: 'network-restore-failed',
      networkRestore,
    };
  }
  try {
    if (fsm.page?.isClosed?.()) {
      await fsm.reacquire({ timeoutMs: 60_000, delayBeforeMs: 2_000 });
    }
  } catch (error) {
    return {
      ok: false,
      reason: 'cleanup-webview-reacquire-failed',
      error: String(error?.message || error),
    };
  }
  return triggerUpsyncQueue(fsm, {
    timeoutMs,
    stableProbes: 3,
  });
}

async function triggerUpsyncQueue(fsm, {
  timeoutMs,
  stableProbes = 2,
  waitForReady = true,
} = {}) {
  const routed = await fsm.sync.route({ surface: 'offline-status' }).catch((error) => ({
    ok: false,
    reason: 'offline-status-route-failed',
    error: String(error?.message || error),
  }));
  if (!routed.ok) return routed;
  const triggered = await routed.handler.checkForUpdates({
    waitForReady: false,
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
  if (!triggered.ok) {
    return {
      ok: false,
      reason: 'upsync-trigger-failed',
      triggered,
      closed,
    };
  }
  if (!waitForReady) {
    return {
      ok: true,
      triggered,
      closed,
    };
  }
  const ready = await fsm.sync.waitForReady({
    timeoutMs,
    stableProbes,
  }).catch((error) => ({
    ok: false,
    reason: 'upsync-ready-read-failed',
    error: String(error?.message || error),
  }));
  return ready.ok
    ? {
        ok: true,
        triggered,
        closed,
        ready,
      }
    : {
        ok: false,
        reason: 'upsync-queue-not-settled',
        triggered,
        closed,
        ready,
      };
}

function summarizeTransition(result) {
  return {
    status: result.status,
    before: result.before?.status,
    after: result.after?.status,
    timing: result.after?.timing,
    elapsedMs: result.elapsedMs,
  };
}

function notificationEvidence(notification) {
  return {
    title: notification.title,
    text: notification.text,
    bigText: notification.bigText,
    channel: notification.channel,
    postedAt: notification.postedAt,
  };
}

function notificationDeliveryEvidence(dispatch) {
  const createdAtMs = Date.parse(dispatch.arrangement?.booking?.createdon || '');
  const dispatchStartedAtMs = dispatch.notificationCorrelation?.dispatchBoundaryMs || null;
  const payloadObservedAtMs = dispatch.notificationCorrelation?.payload?.observedAtMs || null;
  const notificationPostedAtMs = dispatch.notification?.postedAtMs || null;
  return {
    bookingCreatedAt: Number.isFinite(createdAtMs) ? new Date(createdAtMs).toISOString() : null,
    dispatchStartedAt: dispatchStartedAtMs ? new Date(dispatchStartedAtMs).toISOString() : null,
    payloadObservedAt: payloadObservedAtMs ? new Date(payloadObservedAtMs).toISOString() : null,
    notificationPostedAt: notificationPostedAtMs ? new Date(notificationPostedAtMs).toISOString() : null,
    createToPayloadMs:
      Number.isFinite(createdAtMs) && payloadObservedAtMs
        ? payloadObservedAtMs - createdAtMs
        : null,
    payloadToNotificationMs:
      payloadObservedAtMs && notificationPostedAtMs
        ? notificationPostedAtMs - payloadObservedAtMs
        : null,
    createToNotificationMs:
      Number.isFinite(createdAtMs) && notificationPostedAtMs
        ? notificationPostedAtMs - createdAtMs
        : null,
  };
}

function notificationOpenLogEvidence(opened) {
  return {
    ok: opened?.ok,
    reason: opened?.reason,
    expectedId: opened?.expectedId,
    elapsedMs: opened?.elapsedMs,
    activeBookingId: opened?.state?.context?.id || null,
    attemptCount: opened?.attempts?.length || 0,
    attempts: (opened?.attempts || []).map((attempt) => ({
      attempt: attempt.attempt,
      notificationKey: attempt.notification?.key || null,
      postedAtMs: attempt.notification?.postedAtMs || null,
      activeBookingId: attempt.activeBookingId || null,
      event: attempt.event || null,
    })),
    recovery: opened?.recovery
      ? {
          ok: opened.recovery.ok,
          reason: opened.recovery.reason,
          route: opened.recovery.agenda?.route || opened.recovery.route || null,
          rowCount: opened.recovery.rows?.count || null,
        }
      : null,
    interactive: opened?.interactive,
  };
}

function diagnostic(result) {
  return JSON.stringify({
    ok: result?.ok,
    reason: result?.reason,
    route: result?.route,
    status: result?.status,
    elapsedMs: result?.elapsedMs,
    error: result?.error,
    attempts: result?.attempts,
    interactive: result?.interactive,
  });
}

async function captureExpectedScriptError({
  fsm,
  testInfo,
  stepTitle,
  timeoutMs,
}) {
  const started = Date.now();
  let info = null;
  while (Date.now() - started < timeoutMs) {
    info = await fsm.dialogs.current().catch(() => ({ present: false }));
    if (info.present) break;
    await fsm.page.waitForTimeout(250);
  }
  if (!info?.present) {
    return { ok: true, present: false, elapsedMs: Date.now() - started };
  }

  const capture = await captureMobileScriptErrorDialog(fsm.page, {
    showDetails: true,
    downloadLog: false,
  }).catch(() => null);
  const structured = capture?.afterDetails?.present
    ? capture.afterDetails
    : capture?.before;
  const evidence = structured?.present
    ? {
        ...boundedDialogEvidence(info),
        title: structured.title,
        message: structured.message,
        details: structured.details,
        page: structured.page,
        form: structured.form,
      }
    : boundedDialogEvidence(info);
  const record = await persistSystemError({
    stepTitle,
    category: 'expected-script-error',
    evidence,
    page: fsm.page,
    device: fsm.device,
    testInfo,
  });

  const dismissed = await info.adapter.act('ok');
  return {
    ok: dismissed.ok,
    present: true,
    expectedScriptError: true,
    evidence,
    recordPath: record.recordPath,
    dismissed,
    elapsedMs: Date.now() - started,
  };
}
