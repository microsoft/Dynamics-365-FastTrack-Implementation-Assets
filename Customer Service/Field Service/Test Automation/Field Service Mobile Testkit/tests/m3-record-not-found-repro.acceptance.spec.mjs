// Engineering repro for the repeatedly observed fresh Booking push-open
// failure. The target record remains in Dataverse throughout the observation.

import { test, expect } from './fixtures.mjs';
import {
  attachJson,
  dataverseRequest,
  deleteArrangedBooking,
  readFixtureConfig,
} from '../src/lib/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

let fixture;

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});
test.setTimeout(6 * 60_000);

test('reproduces Record Is Unavailable while the dispatched Booking still exists', async ({ fsm }, testInfo) => {
  let bookingId = null;
  let reproduced = false;

  try {
    const dispatch = await test.step('dispatch a fresh Booking and retain its notification', async () => {
      const result = await fsm.bookings.dispatch({
        namePrefix: 'FSM Record Not Found Repro',
      });
      await attachJson(testInfo, 'record-not-found-dispatch', result);
      expect(result.ok, JSON.stringify(result, null, 2)).toBeTruthy();
      return result;
    });
    bookingId = dispatch.booking.id;

    const beforeOpen = await readBookingServerState(bookingId);
    await attachJson(testInfo, 'record-not-found-server-before-open', beforeOpen);
    expect(beforeOpen.exists, JSON.stringify(beforeOpen, null, 2)).toBeTruthy();

    const localBeforeOpen = await dispatch.booking.offline.read().catch((error) => ({
      ok: false,
      error: String(error?.message || error),
    }));
    await attachJson(testInfo, 'record-not-found-offline-before-open', localBeforeOpen);

    await test.step('tap the correlated fresh Booking notification', async () => {
      const backgrounded = await fsm.app.background();
      expect(backgrounded.ok, JSON.stringify(backgrounded, null, 2)).toBeTruthy();

      const opened = await dispatch.notification.open({
        preTapDwellMs: Number(process.env.FSM_RECORD_NOT_FOUND_PRE_TAP_DWELL_MS || 0),
        settleMs: 3_000,
      });
      await attachJson(testInfo, 'record-not-found-notification-open', opened);
      expect(opened.ok, JSON.stringify(opened, null, 2)).toBeTruthy();
    });

    let dialog = await waitForRecordNotFoundDialog(fsm, { timeoutMs: 2 * 60_000 });
    reproduced = dialog.present;
    const serverDuringError = await readBookingServerState(bookingId);
    await attachJson(testInfo, 'record-not-found-server-during-error', serverDuringError);
    expect(serverDuringError.exists, JSON.stringify(serverDuringError, null, 2)).toBeTruthy();

    const showDetails = fsm.page
      .locator('button,[role="button"]')
      .filter({ hasText: /show details/i })
      .last();
    if (dialog.present && await showDetails.count()) {
      await showDetails.click({ force: true, timeout: 5_000 }).catch(() => {});
      await fsm.page.waitForTimeout(500);
      dialog = await fsm.dialogs.current().catch(() => dialog);
    }
    const unavailablePage = await fsm.form.unavailableRecord().catch((error) => ({
      present: false,
      error: String(error?.message || error),
    }));
    const deviceState = fsm.device.readInteractiveState?.() || null;
    const logcat = fsm.device.shell(
      `logcat -d -v threadtime | grep -Ei '${bookingId}|record is unavailable|requested record was not found' | tail -n 300 || true`
    );

    await attachJson(testInfo, 'record-not-found-dialog', dialog);
    await attachJson(testInfo, 'record-not-found-page-state', unavailablePage);
    await attachJson(testInfo, 'record-not-found-device-state', deviceState);
    await testInfo.attach('record-not-found-logcat.txt', {
      body: String(logcat || ''),
      contentType: 'text/plain',
    });
    await testInfo.attach('record-not-found-screen.png', {
      body: await fsm.page.screenshot(),
      contentType: 'image/png',
    });

    const text = `${dialog.title || ''} ${dialog.message || ''}`;
    expect(dialog.present, JSON.stringify(dialog, null, 2)).toBeTruthy();
    expect(text).toMatch(/record is unavailable/i);
    expect(text).toMatch(/requested record was not found/i);
    await attachJson(testInfo, 'record-not-found-preserved-for-review', {
      bookingId,
      dialogPreserved: true,
      bookingPreserved: true,
      instruction: 'Pause execution and review the persistent incident before dismissing or deleting.',
    });
  } finally {
    if (bookingId && !reproduced) {
      const cleanup = await deleteArrangedBooking({
        orgUrl: fixture.org?.url,
        tenantId: fixture.org?.tenantId,
        bookingId,
      }).catch((error) => ({
        ok: false,
        bookingId,
        error: String(error?.message || error),
      }));
      await attachJson(testInfo, 'record-not-found-cleanup', cleanup);
    } else if (bookingId) {
      await attachJson(testInfo, 'record-not-found-cleanup-deferred', {
        ok: true,
        bookingId,
        reason: 'reproduction-preserved-for-review',
      });
    }
  }
});

async function readBookingServerState(bookingId) {
  try {
    const record = await dataverseRequest(
      {
        orgUrl: fixture.org?.url,
        tenantId: fixture.org?.tenantId,
        userAgent: 'FieldServiceMobile-PlaywrightTestkit-0.1 (record-not-found-repro)',
      },
      `/bookableresourcebookings(${bookingId})?` +
        '$select=bookableresourcebookingid,name,createdon,modifiedon,statecode',
    );
    return {
      exists: true,
      statusCode: 200,
      record,
    };
  } catch (error) {
    const message = String(error?.message || error);
    const statusCode = Number(message.match(/failed \((\d{3})\b/)?.[1]) || null;
    if (statusCode === 404) {
      return {
        exists: false,
        statusCode,
        error: message,
      };
    }
    throw error;
  }
}

async function waitForRecordNotFoundDialog(fsm, {
  timeoutMs,
  intervalMs = 500,
} = {}) {
  const started = Date.now();
  let current = null;
  while (Date.now() - started < timeoutMs) {
    current = await fsm.dialogs.current().catch((error) => ({
      present: false,
      error: String(error?.message || error),
    }));
    const text = `${current?.title || ''} ${current?.message || ''}`;
    if (
      current?.present &&
      /record is unavailable/i.test(text) &&
      /requested record was not found/i.test(text)
    ) {
      return {
        ...current,
        elapsedMs: Date.now() - started,
      };
    }
    await fsm.page.waitForTimeout(intervalMs);
  }
  return {
    ...(current || {}),
    present: false,
    reason: 'record-not-found-dialog-timeout',
    elapsedMs: Date.now() - started,
  };
}
