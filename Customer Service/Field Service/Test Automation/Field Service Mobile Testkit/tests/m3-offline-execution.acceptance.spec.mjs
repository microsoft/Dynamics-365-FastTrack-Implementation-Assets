import { writeFileSync } from 'node:fs';
import { test, expect } from './fixtures.mjs';
import {
  deleteArrangedBooking,
  dismissMobileNavigationOverlays,
  readFixtureConfig,
} from '../src/lib/index.mjs';
import {
  deleteDataverseRecord,
  getToken,
  waitForRelatedRecords,
} from '../src/lib/dataverse/oracle.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
  (mutationAllowed = process.env.FSM_ALLOW_LIFECYCLE_MUTATION === '1' ||
  fixture?.journey?.allowLifecycleMutation === true);
});

let fixture;
let mutationAllowed;

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('validates Product and Notes offline before reconnect and completion', async ({ fsm, fsmStep }, testInfo) => {
  test.setTimeout(30 * 60_000);
  test.skip(!mutationAllowed, 'Set journey.allowLifecycleMutation=true or FSM_ALLOW_LIFECYCLE_MUTATION=1.');

  const journey = fixture.journey || {};
  const orgUrl = fixture.org?.url;
  const tenantId = fixture.org?.tenantId;
  const token = getToken('msal');
  const runKey = new Date().toISOString().replace(/[:.]/g, '-');
  const skipProduct = process.env.FSM_M3_FOCUSED_SKIP_PRODUCT === '1';
  const textNote = `M3 focused offline note ${runKey}`;
  const fileName = `m3-focused-note-${runKey}.txt`;
  const filePath = testInfo.outputPath(fileName);
  writeFileSync(filePath, `M3 focused offline file note ${runKey}\n`);

  const evidence = { transitions: [] };
  let booking = null;
  let cleanupBookingId = null;
  let cleanupProductId = null;
  let cleanupNoteIds = [];
  let networkStarted = false;
  let primaryError = null;

  try {
    await fsm.network.start({ label: 'm3-focused-offline-execution' });
    networkStarted = true;
    const startupHome = await fsm.booking.ensureHome({
      maxBacks: 5,
      perTryMs: 8_000,
    });
    expect(startupHome.ok, diagnostic(startupHome)).toBeTruthy();
    evidence.startupHome = startupHome;

    await fsmStep('arrange and hydrate the exact Booking without push entry', async () => {
      const metadata = await fsm.discovery.load();
      const sitemapXml =
        metadata?.sitemap?.sitemap?.sitemapxml ||
        metadata?.sitemap?.appmodule?.sitemapxml ||
        null;
      expect(sitemapXml, 'The app sitemap must be cached before offline navigation.').toBeTruthy();

      expect((await fsm.network.goOnline()).ok).toBeTruthy();
      const prepared = await fsm.bookings.arrange({
        namePrefix: journey.bookingNamePrefix || 'FSM M3 focused',
      });
      console.log('M3 focused Booking arranged:', prepared.arrangement?.booking?.id || prepared.reason);
      expect(prepared.ok, diagnostic(prepared)).toBeTruthy();
      booking = prepared.booking;
      cleanupBookingId = booking.id;
      evidence.arrangement = prepared.arrangement;

      const synced = await triggerUpsyncQueue(fsm, { timeoutMs: 5 * 60_000 });
      console.log('M3 focused initial sync:', synced.ok, synced.reason || 'ready');
      expect(synced.ok, diagnostic(synced)).toBeTruthy();
      evidence.initialSync = synced;

      const hydrated = await booking.offline.waitForHydration({
        status: 'Scheduled',
        timeoutMs: 5 * 60_000,
      });
      console.log('M3 focused initial hydration:', hydrated.ok, hydrated.reason || 'hydrated');
      expect(hydrated.ok, diagnostic(hydrated)).toBeTruthy();
      evidence.initialHydration = hydrated;

      const home = await fsm.booking.ensureHome();
      expect(home.ok, diagnostic(home)).toBeTruthy();
      const opened = await fsm.booking.openBookingById(booking.id, 60_000);
      console.log('M3 focused exact Booking open:', opened.ok, opened.reason || 'opened');
      expect(opened.ok, diagnostic(opened)).toBeTruthy();
      expect(opened.id).toBe(booking.id);
      evidence.bookingOpen = { home, opened };
      const overlays = await dismissMobileNavigationOverlays(fsm.page);
      expect(overlays.gone, diagnostic(overlays)).toBeTruthy();
      evidence.initialOverlays = overlays;
    }, { allowDialogs: ['native-coachmark'] });

    await fsmStep('prepare a hydrated In Progress Booking online', async () => {
      fsm.network.mark('focused-traveling');
      const traveling = await booking.status.set('Traveling');
      expect(traveling.ok, diagnostic(traveling)).toBeTruthy();
      evidence.transitions.push(summarizeTransition(traveling));
      const travelingServer = await booking.status.waitForServer('Traveling', {
        timeoutMs: 5 * 60_000,
      });
      expect(travelingServer.ok, diagnostic(travelingServer)).toBeTruthy();

      fsm.network.mark('focused-in-progress');
      const inProgress = await booking.status.set('In Progress');
      expect(inProgress.ok, diagnostic(inProgress)).toBeTruthy();
      evidence.transitions.push(summarizeTransition(inProgress));
      const inProgressServer = await booking.status.waitForServer('In Progress', {
        timeoutMs: 5 * 60_000,
      });
      expect(inProgressServer.ok, diagnostic(inProgressServer)).toBeTruthy();
      const hydrated = await booking.offline.waitForHydration({
        status: 'In Progress',
        timeoutMs: 5 * 60_000,
      });
      expect(hydrated.ok, diagnostic(hydrated)).toBeTruthy();
      evidence.preOffline = { travelingServer, inProgressServer, hydrated };
    }, { allowDialogs: ['booking-status-picker'] });

    await fsmStep('add the Product and both Note types offline', async () => {
      fsm.network.mark('focused-offline');
      const offline = await fsm.network.goOffline();
      expect(offline.ok, diagnostic(offline)).toBeTruthy();
      const disconnected = await fsm.sync.waitForConnectivity('not-connected', {
        timeoutMs: 60_000,
      });
      expect(disconnected.ok, diagnostic(disconnected)).toBeTruthy();
      evidence.offline = { transport: offline, connectivity: disconnected };

      if (!skipProduct) {
        const product = await booking.workOrder.products.add();
        console.log('M3 focused Product:', JSON.stringify({
          ok: product.ok,
          reason: product.reason,
          id: product.created?.id,
          displayName: product.created?.displayName,
          visible: product.visible?.ok,
          recovery: product.recovered?.back?.route || product.recovered?.route || null,
        }));
        expect(product.ok, JSON.stringify(product, null, 2)).toBeTruthy();
        expect(product.visible?.ok, diagnostic(product.visible)).toBeTruthy();
        cleanupProductId = product.created?.id || null;
        evidence.product = product;
      } else {
        evidence.product = { skipped: true, reason: 'focused-notes-iteration' };
      }

      const text = await booking.workOrder.notes.addText(textNote);
      console.log('M3 focused text Note:', JSON.stringify(text, null, 2));
      expect.soft(text.ok, JSON.stringify(text, null, 2)).toBeTruthy();
      if (text.ok) expect(text.visible?.ok, diagnostic(text.visible)).toBeTruthy();
      const file = await booking.workOrder.notes.addFile({
        path: filePath,
      });
      expect(file.ok, diagnostic(file)).toBeTruthy();
      expect(file.visible?.ok, diagnostic(file.visible)).toBeTruthy();
      evidence.notes = { text, file };

      const saved = await booking.save();
      expect(saved.ok, diagnostic(saved)).toBeTruthy();
      evidence.offlineSave = saved;
    });

    await fsmStep('reconnect, prove related records on Dataverse, and complete the Booking', async () => {
      fsm.network.mark('focused-reconnect');
      expect((await fsm.network.goOnline()).ok).toBeTruthy();
      const automatic = await booking.status.waitForServer('In Progress', {
        timeoutMs: 15_000,
      });
      let upsync = { ok: automatic.ok, route: 'automatic', automatic };
      if (!automatic.ok) {
        const triggered = await triggerUpsyncQueue(fsm, {
          timeoutMs: 10 * 60_000,
          waitForReady: false,
        });
        expect(triggered.ok, diagnostic(triggered)).toBeTruthy();
        const server = await booking.status.waitForServer('In Progress', {
          timeoutMs: 2 * 60_000,
        });
        upsync = {
          ok: server.ok,
          route: 'check-for-updates',
          automatic,
          triggered,
          server,
        };
      }
      expect(upsync.ok, diagnostic(upsync)).toBeTruthy();
      evidence.reconnect = upsync;

      const related = await waitForRelatedRecords(orgUrl, token, {
        bookingId: booking.id,
        productId: cleanupProductId,
        noteText: evidence.notes?.text?.ok ? textNote : null,
        filename: fileName,
        timeoutMs: 5 * 60_000,
      });
      expect(related.ok, diagnostic(related)).toBeTruthy();
      cleanupNoteIds = [
        related.textNotes[0]?.id,
        related.fileNotes[0]?.id,
      ].filter(Boolean);
      evidence.serverRelatedRecords = related;

      fsm.network.mark('focused-completed');
      const completed = await booking.status.set('Completed', {
        completionMinutes: 45,
      });
      expect(completed.ok, diagnostic(completed)).toBeTruthy();
      evidence.transitions.push(summarizeTransition(completed));
      const server = await booking.status.waitForServer('Completed', {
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
    await testInfo.attach('m3-focused-offline-execution', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });

    let cleanupError = null;
    try {
      if (booking && evidence.networkRestore?.ok) {
        const settled = await triggerUpsyncQueue(fsm, { timeoutMs: 90_000, stableProbes: 2 });
        if (!settled.ok) throw new Error(`Upsync queue did not settle: ${diagnostic(settled)}`);
      }
      for (const noteId of cleanupNoteIds) {
        await deleteDataverseRecord(orgUrl, token, 'annotations', noteId);
      }
      if (cleanupProductId) {
        await deleteDataverseRecord(orgUrl, token, 'msdyn_workorderproducts', cleanupProductId);
      }
      if (cleanupBookingId) {
        await deleteArrangedBooking({
          orgUrl,
          tenantId,
          bookingId: cleanupBookingId,
          token,
        });
      }
      evidence.cleanup = {
        ok: true,
        bookingId: cleanupBookingId,
        productId: cleanupProductId,
        noteIds: cleanupNoteIds,
      };
    } catch (error) {
      cleanupError = error;
      evidence.cleanup = {
        ok: false,
        bookingId: cleanupBookingId,
        productId: cleanupProductId,
        noteIds: cleanupNoteIds,
        error: String(error?.message || error),
      };
    }
    await testInfo.attach('m3-focused-offline-execution-cleanup', {
      body: JSON.stringify(evidence.cleanup, null, 2),
      contentType: 'application/json',
    });
    if (cleanupError && !primaryError) throw cleanupError;
  }
});

async function triggerUpsyncQueue(fsm, {
  timeoutMs,
  stableProbes = 2,
  waitForReady = true,
} = {}) {
  if (fsm.page?.isClosed?.()) {
    await fsm.reacquire({ timeoutMs: 60_000, delayBeforeMs: 2_000 });
  }
  const routed = await fsm.sync.route({ surface: 'offline-status' });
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
  if (!triggered.ok) return { ok: false, reason: 'upsync-trigger-failed', triggered, closed };
  if (!waitForReady) return { ok: true, triggered, closed };
  const ready = await fsm.sync.waitForReady({ timeoutMs, stableProbes });
  return ready.ok
    ? { ok: true, triggered, closed, ready }
    : { ok: false, reason: 'upsync-queue-not-settled', triggered, closed, ready };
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

function diagnostic(result) {
  return JSON.stringify({
    ok: result?.ok,
    reason: result?.reason,
    route: result?.route,
    status: result?.status,
    elapsedMs: result?.elapsedMs,
    error: result?.error,
  });
}
