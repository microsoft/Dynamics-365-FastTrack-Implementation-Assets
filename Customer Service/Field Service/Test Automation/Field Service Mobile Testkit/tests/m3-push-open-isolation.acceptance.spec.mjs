import { test, expect } from './fixtures.mjs';
import { deleteArrangedBooking, readFixtureConfig } from '../src/lib/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

let fixture;

test.use({
  fsmTraceEnabled: false,
  fsmTraceSnapshots: false,
});

test('opens and hydrates a fresh dispatch notification', async ({ fsm }, testInfo) => {
  let bookingId = null;
  let primaryError = null;
  try {
    const dispatch = await fsm.bookings.dispatch({
      namePrefix: 'FSM M3 Push Isolation',
    });
    expect(dispatch.ok, JSON.stringify(dispatch, null, 2)).toBeTruthy();
    bookingId = dispatch.booking.id;

    const backgrounded = await fsm.app.background();
    expect(backgrounded.ok, JSON.stringify(backgrounded, null, 2)).toBeTruthy();

    const opened = await dispatch.booking.openFromNotification({
      timeoutMs: 3 * 60_000,
      preTapDwellMs: Number(process.env.FSM_PUSH_PRE_TAP_DWELL_MS || 0),
    });
    console.log('Settled push-open evidence:', JSON.stringify(opened, null, 2));

    expect(opened.ok, JSON.stringify(opened, null, 2)).toBeTruthy();
    expect(opened.opened.page).toBeTruthy();
    expect(opened.interactive.ok, JSON.stringify(opened.interactive, null, 2)).toBeTruthy();
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (bookingId) {
      let cleanupError = null;
      let cleanup;
      try {
        cleanup = await deleteArrangedBooking({
          orgUrl: fixture.org?.url,
          tenantId: fixture.org?.tenantId,
          bookingId,
        });
      } catch (error) {
        cleanupError = error;
        cleanup = {
          ok: false,
          bookingId,
          error: String(error?.message || error),
        };
      }
      await testInfo.attach('push-isolation-booking-cleanup', {
        body: JSON.stringify(cleanup, null, 2),
        contentType: 'application/json',
      });
      if (cleanupError && !primaryError) throw cleanupError;
    }
  }
});
