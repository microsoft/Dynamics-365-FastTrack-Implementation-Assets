import assert from 'node:assert/strict';
import {
  BookingJourneyHandler,
  BookingLifecycleHandler,
  BOOKING_STATUS,
  resolveBookingStatus,
} from '../src/lib/index.mjs';

assert.equal(resolveBookingStatus('Scheduled'), BOOKING_STATUS.scheduled);
assert.equal(resolveBookingStatus('Traveling'), BOOKING_STATUS.traveling);
assert.equal(resolveBookingStatus('Travelling'), BOOKING_STATUS.traveling);
assert.equal(resolveBookingStatus('In Progress'), BOOKING_STATUS.inprogress);
assert.equal(resolveBookingStatus('completed'), BOOKING_STATUS.completed);
assert.equal(resolveBookingStatus(BOOKING_STATUS.completed.id), BOOKING_STATUS.completed);
assert.equal(resolveBookingStatus('unknown'), null);
const customStatuses = { InProgress: '11111111-2222-4333-8444-555555555555' };
assert.equal(resolveBookingStatus('In Progress', customStatuses).id, customStatuses.InProgress);
assert.equal(resolveBookingStatus(customStatuses.InProgress, customStatuses).key, 'inprogress');
assert.equal(resolveBookingStatus('Completed', { Completed: '00000000-0000-0000-0000-000000000000' }), null);
assert.equal(resolveBookingStatus('Completed', { Completed: '<YOUR_STATUS_ID>' }), null);

const expectedBookingId = '11111111-2222-4333-8444-000000000001';
let rendererSwitches = 0;
const configuredListWaits = [];
const bookingJourney = new BookingJourneyHandler({
  page: {
    waitForTimeout: async (timeoutMs) => configuredListWaits.push(timeoutMs),
    evaluate: async () => ({
      blockingOverlay: false,
      statusControlVisible: true,
      statusText: 'Traveling',
      statusId: BOOKING_STATUS.traveling.id,
      starttime: '2026-08-18T08:00:00.000Z',
      endtime: '2026-08-18T08:30:00.000Z',
      bookingValuesHydrated: true,
    }),
  },
  form: {
    context: async () => ({
      ok: true,
      entity: 'bookableresourcebooking',
      id: expectedBookingId,
    }),
  },
  list: {
    openSitemapTable: async () => ({
      ok: true,
      route: 'readonly-grid-control',
      handler: {
        rows: async () => ({
          ok: true,
          rows: [{ aria: 'Contoso Traveling', text: 'Contoso Traveling' }],
        }),
        openRow: async () => ({ ok: true }),
      },
    }),
    switchRenderer: async () => {
      rendererSwitches += 1;
      return { ok: false };
    },
  },
});
const openedFromConfiguredList = await bookingJourney.openFromAgenda({
  id: expectedBookingId,
  customer: 'Contoso',
  status: 'Traveling',
});
assert.equal(openedFromConfiguredList.ok, true);
assert.equal(openedFromConfiguredList.agenda, 'readonly-grid-control');
assert.equal(rendererSwitches, 0);
assert.equal(configuredListWaits.at(-1), 1_000);

{
  let listAttempts = 0;
  const expectedId = '11111111-2222-4333-8444-000000000002';
  const journey = new BookingJourneyHandler({
    page: {
      evaluate: async () => listAttempts < 2
        ? ({ ok: false, reason: 'no-form', kind: null })
        : ({
            blockingOverlay: false,
            statusControlVisible: true,
            statusText: 'Scheduled',
            statusId: BOOKING_STATUS.scheduled.id,
            starttime: '2026-08-18T08:00:00.000Z',
            endtime: '2026-08-18T08:30:00.000Z',
            bookingValuesHydrated: true,
          }),
      waitForTimeout: async () => {},
    },
    form: {
      context: async () => ({
        ok: true,
        entity: 'bookableresourcebooking',
        id: expectedId,
      }),
    },
    list: {
      openSitemapTable: async () => {
        listAttempts += 1;
        return listAttempts === 1
          ? { ok: false, reason: 'sitemap-unavailable' }
          : {
              ok: true,
              route: 'readonly-grid-control',
              handler: {
                rows: async () => ({
                  ok: true,
                  rows: [{ aria: 'Contoso Scheduled', text: 'Contoso Scheduled' }],
                }),
                openRow: async () => ({ ok: true }),
              },
            };
      },
    },
    chrome: {
      route: async () => ({
        ok: true,
        handler: {
          backHome: async () => ({ ok: true }),
        },
      }),
    },
  });
  const opened = await journey.openFromAgenda({
    id: expectedId,
    customer: 'Contoso',
    status: 'Scheduled',
  });
  assert.equal(opened.ok, true);
  assert.equal(opened.rootRecovery.ok, true);
  assert.equal(listAttempts, 2);
}

{
  let presses = 0;
  const journey = new BookingJourneyHandler({
    page: {
      evaluate: async () => ({
        navVisible: presses > 0,
        formVisible: false,
      }),
    },
    form: {},
    list: {},
    chrome: {
      route: async () => ({ ok: false, reason: 'app-chrome-unavailable' }),
      controls: {
        longPressBackButton: async () => {
          presses += 1;
          return { ok: true };
        },
      },
    },
  });
  const home = await journey.returnHome();
  assert.equal(home.ok, true);
  assert.equal(home.fallback.ok, true);
  assert.equal(presses, 1);
}

{
  let inventoryReads = 0;
  const expectedId = '11111111-2222-4333-8444-000000000003';
  const journey = new BookingJourneyHandler({
    page: {
      waitForTimeout: async () => {},
      evaluate: async () => ({
        blockingOverlay: false,
        statusControlVisible: true,
        statusText: 'Traveling',
        statusId: BOOKING_STATUS.traveling.id,
        starttime: '2026-08-18T08:00:00.000Z',
        endtime: '2026-08-18T08:30:00.000Z',
        bookingValuesHydrated: true,
      }),
    },
    form: {
      context: async () => ({
        ok: true,
        entity: 'bookableresourcebooking',
        id: expectedId,
      }),
    },
    list: {
      openSitemapTable: async () => ({
        ok: true,
        route: 'agenda-control',
        handler: {
          inventory: async () => {
            inventoryReads += 1;
            return inventoryReads < 3
              ? { ok: false, reason: 'unsupported-list-control' }
              : { ok: true, mode: 'agenda' };
          },
          rows: async () => ({
            ok: true,
            rows: [{ aria: 'Status: Contoso, booked Traveling', text: 'Contoso Traveling' }],
          }),
          openRow: async () => ({ ok: true }),
        },
      }),
    },
  });
  const opened = await journey.openFromAgenda({
    id: expectedId,
    customer: 'Contoso',
    status: 'Traveling',
  });
  assert.equal(opened.ok, true);
  assert.equal(inventoryReads, 3);
}

{
  let offlineReads = 0;
  const lifecycle = new BookingLifecycleHandler({
    page: {
      evaluate: async () => {
        offlineReads += 1;
        return offlineReads < 3
          ? { ok: false, reason: 'booking-offline-read-failed' }
          : {
              ok: true,
              id: expectedBookingId,
              status: { id: BOOKING_STATUS.traveling.id, label: 'Traveling' },
            };
      },
      waitForTimeout: async () => {},
    },
    form: {},
    controls: {},
  });
  const hydrated = await lifecycle.waitForOfflineRecord(expectedBookingId, {
    status: 'Traveling',
    timeoutMs: 1_000,
    intervalMs: 1,
  });
  assert.equal(hydrated.ok, true);
  assert.equal(hydrated.attempts, 3);
  assert.equal(hydrated.state.id, expectedBookingId);
}

console.log('booking lifecycle unit checks passed');
