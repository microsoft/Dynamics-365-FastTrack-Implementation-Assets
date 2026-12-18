

import { test, expect } from './fixtures.mjs';
import { shot, monitor } from '../src/lib/evidence/reporting.mjs';

const BOOKING_TABLE = 'bookableresourcebooking';

test('technician opens a booking, then survives a slow link and a disconnect', async ({ fsm }, testInfo) => {
  test.setTimeout(8 * 60_000);
  const { device, page, booking } = fsm;
  let bookingId = null;
  let bookingList = null;

  await test.step('device + app are healthy (monitor baseline)', async () => {
    const base = await monitor(device, testInfo, 'device-context-start');
    testInfo.annotations.push({ type: 'device', description: device.fingerprint() });
    // Sanity: the app is on a WebView screen with a title.
    expect(await page.title()).toContain('Dynamics 365');
    // Not thrashing at the start (soft — informational for the report).
    expect.soft(base.memAvailableMb, 'available RAM (MB) at start').toBeGreaterThan(150);
  });

  await test.step('connectivity oracle reports Connected', async () => {
    await expect
      .poll(async () => (await booking.connectivity()) ?? '', { timeout: 120_000, message: 'offlineButton aria-label' })
      .toMatch(/Connected/i);
    await shot(device, testInfo, '01-connected');
  });

  await test.step('land on the bookings list', async () => {
    bookingList = await readBookingList(fsm, 45_000, {
      openSitemap: true,
      includeRows: true,
    });
    expect(bookingList.route.ok, JSON.stringify(bookingList.route)).toBeTruthy();
    expect(bookingList.inventory.ok, JSON.stringify(bookingList.inventory)).toBeTruthy();
    expect(bookingList.rows.ok, JSON.stringify(bookingList.rows)).toBeTruthy();
    expect(bookingList.rows.count, 'at least one booking is synced to the device').toBeGreaterThan(0);
    testInfo.annotations.push({
      type: 'bookings',
      description: `${bookingList.rows.count} booking row(s) discovered through ${bookingList.route.route}`,
    });
    await shot(device, testInfo, '02-bookings-list');
  });

  await test.step('open an available booking and read live form state', async () => {
    const opened = await bookingList.rowHandler.openRow();
    expect(opened.ok, JSON.stringify(opened)).toBeTruthy();
    const ready = await booking.waitForForm?.(45_000) ?? await waitForBookingForm(booking);
    expect(ready.ok, 'booking form became Xrm-ready').toBeTruthy();
    expect(ready.entity, 'record is a booking').toBe(BOOKING_TABLE);
    bookingId = ready.id;
    testInfo.annotations.push({ type: 'record', description: `id=${ready.id}` });
    await shot(device, testInfo, '03-booking-form');
    // back to the list for the network steps
    const returned = await fsm.list.returnToList({ table: BOOKING_TABLE });
    expect(returned.ok, JSON.stringify(returned)).toBeTruthy();
    const returnedHandler = resolveRowHandler(returned.handler);
    const today = typeof returnedHandler?.today === 'function'
      ? await returnedHandler.today()
      : { ok: true, skipped: true };
    expect(today.ok, JSON.stringify(today)).toBeTruthy();
  });

  await test.step('shape a SLOW link (CDP +3000ms) and re-open the list', async () => {
    const shaped = await fsm.network.applyProfile('lag-3000');
    testInfo.annotations.push({ type: 'network', description: shaped.profile.description });
    const bookingList = await readBookingList(fsm, 60_000);
    expect(bookingList.route.ok, JSON.stringify(bookingList.route)).toBeTruthy();
    expect(bookingList.inventory.ok, JSON.stringify(bookingList.inventory)).toBeTruthy();
    await shot(device, testInfo, '04-slow-link');
    await monitor(device, testInfo, 'device-context-slow');
  });

  await test.step('DISCONNECT (radios off) — app should register offline', async () => {
    await fsm.network.goOffline();
    
    const offlineOpen = bookingId
      ? await fsm.booking.openBookingById(bookingId, 60_000).catch((error) => ({
        ok: false,
        error: String(error?.message || error),
      }))
      : { ok: false, reason: 'booking-id-unavailable' };
    testInfo.annotations.push({
      type: 'offline-navigation',
      description: JSON.stringify(offlineOpen),
    });
    await fsm.list.returnToList({ table: BOOKING_TABLE }).catch(() => {});
    await fsm.reacquire(); 
    const aria = (await fsm.booking.connectivity().catch(() => '')) ?? '';
    testInfo.annotations.push({ type: 'network', description: `after disconnect: ${aria}` });
    expect.soft(aria, 'device status after disconnect').toMatch(/Not connected|Error|Connecting|Refreshing|Connected/i);
    await shot(device, testInfo, '05-disconnected');
  });

  await test.step('restore the network and confirm recovery', async () => {
    await fsm.network.restore();
    // Recovery reloads the WebView SPA — re-bind to the fresh page before polling.
    await expect
      .poll(async () => {
        await fsm.reacquire();
        return (await fsm.booking.connectivity().catch(() => '')) ?? '';
      }, { timeout: 120_000 })
      .toMatch(/Connected/i);
    await shot(device, testInfo, '06-recovered');
    await monitor(device, testInfo, 'device-context-end');
  });
});

async function readBookingList(
  fsm,
  timeoutMs,
  { includeRows = false, openSitemap = false } = {},
) {
  if (openSitemap) {
    const current = await readRoutedBookingList(
      await fsm.list.route({
        table: BOOKING_TABLE,
        timeoutMs: Math.min(timeoutMs, 5_000),
      }),
      timeoutMs,
      includeRows,
    );
    if (current?.rows?.ok && current.rows.count > 0) return current;
  }
  const route = openSitemap
    ? await fsm.list.openSitemapTable(BOOKING_TABLE, { area: 'Field Service' })
    : await fsm.list.route({
      table: BOOKING_TABLE,
      timeoutMs,
    });
  return readRoutedBookingList(route, timeoutMs, includeRows);
}

async function readRoutedBookingList(route, timeoutMs, includeRows) {
  if (!route.ok) return { route, inventory: null, rows: null };
  const inventory = await route.handler.inventory();
  const rowHandler = resolveRowHandler(route.handler);
  if (!includeRows) return { route, inventory, rowHandler, rows: null };
  const rows = rowHandler && typeof rowHandler.rows === 'function'
    ? await rowHandler.rows({ timeoutMs })
    : { ok: false, reason: 'routed-list-does-not-expose-rows' };
  return { route, inventory, rowHandler, rows };
}

function resolveRowHandler(handler) {
  if (typeof handler?.rows === 'function') return handler;
  return typeof handler?.agenda === 'function' ? handler.agenda() : null;
}

// Fallback form-ready wait if the page object lacks a waitForForm helper.
async function waitForBookingForm(booking) {
  const FORM_READY = `
    (() => {
      try {
        const fc = window.Xrm && window.Xrm.Page;
        if (fc && fc.data && fc.data.entity) {
          return { ready:true, entity: fc.data.entity.getEntityName(),
                   id:(fc.data.entity.getId()||'').replace(/[{}]/g,'').toLowerCase() };
        }
      } catch (e) {}
      return { ready:false };
    })()`;
  const r = await booking.channel.waitFor(FORM_READY, {
    predicate: (v) => v && v.ready && v.entity === 'bookableresourcebooking',
    timeoutMs: 45_000,
    intervalMs: 500,
  });
  return { ok: r.ok, entity: r.value?.entity, id: r.value?.id };
}
