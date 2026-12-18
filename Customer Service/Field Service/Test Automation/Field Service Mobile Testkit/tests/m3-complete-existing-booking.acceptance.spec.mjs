import { test, expect } from './fixtures.mjs';
import {
  deleteArrangedBooking,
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
const bookingId = normalizeId(process.env.FSM_M3_BOOKING_ID);

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('completes and cleans up an existing M3 booking', async ({ fsm }, testInfo) => {
  test.setTimeout(15 * 60_000);
  test.skip(!mutationAllowed, 'Set FSM_ALLOW_LIFECYCLE_MUTATION=1.');
  test.skip(!bookingId, 'Set FSM_M3_BOOKING_ID to the existing Booking GUID.');

  const evidence = { bookingId };
  const opened = await fsm.bookings.openFromAgenda({
    id: bookingId,
    status: 'In Progress',
    timeoutMs: 2 * 60_000,
    forceHydration: true,
  });
  expect(opened.ok, diagnostic(opened)).toBeTruthy();
  evidence.opened = opened;

  const local = await fsm.bookingLifecycle.readLocal();
  expect(local.ok, diagnostic(local)).toBeTruthy();
  expect(normalizeId(local.context.id)).toBe(bookingId);
  expect(normalizeId(local.status.id)).toBe(normalizeId(fixture.statuses.InProgress));
  evidence.before = local;

  const completed = await fsm.bookingLifecycle.transition('Completed', {
    completionMinutes: 45,
  });
  expect(completed.ok, diagnostic(completed)).toBeTruthy();
  evidence.completed = completed;

  const server = await waitForBookingStatus(
    fixture.org?.url,
    getToken(),
    bookingId,
    fixture.statuses.Completed,
    { timeoutMs: 10 * 60_000 },
  );
  expect(server.ok, diagnostic(server)).toBeTruthy();
  expect(server.state.timing.starttime).toBeTruthy();
  expect(server.state.timing.actualArrivalTime).toBeTruthy();
  expect(server.state.timing.endtime).toBeTruthy();
  evidence.server = server.state;

  await testInfo.attach('m3-existing-booking-completion', {
    body: JSON.stringify(evidence, null, 2),
    contentType: 'application/json',
  });

  const cleanup = await deleteArrangedBooking({
    orgUrl: fixture.org?.url,
    tenantId: fixture.org?.tenantId,
    bookingId,
  });
  expect(cleanup.ok, diagnostic(cleanup)).toBeTruthy();
});

function normalizeId(value) {
  return String(value || '').replace(/[{}]/g, '').trim().toLowerCase();
}

function diagnostic(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
