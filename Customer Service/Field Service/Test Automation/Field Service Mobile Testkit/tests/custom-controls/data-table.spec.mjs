import { test, expect } from '../fixtures.mjs';
import { readFixtureConfig } from '../../src/lib/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

const BOOKING_ROWS = '[role="button"][aria-label*="Scheduled" i]';
const CONTROL = 'FsWorkOrderIncidentsGrid';
let fixture;

test('DataTable reads, selects, filters, sorts, opens, and restores on mobile', async ({ fsm }, testInfo) => {
  test.setTimeout(5 * 60_000);
  const evidence = {};

  await fsm.cleanupDirtyFormBeforeNavigation();
  let context = await fsm.form.context().catch(() => null);
  if (!context?.ok || context.entity !== 'bookableresourcebooking') {
    const fixtureBookingId = fixture.target?.id;
    if (fixtureBookingId) {
      const opened = await fsm.booking.openBookingById(fixtureBookingId);
      expect(opened.ok, JSON.stringify(opened, null, 2)).toBeTruthy();
    } else {
      const firstBooking = fsm.page.locator(BOOKING_ROWS).first();
      if (!await firstBooking.isVisible().catch(() => false)) {
        const home = await fsm.booking.ensureHome();
        expect(home.ok, JSON.stringify(home, null, 2)).toBeTruthy();
      }
      await expect(firstBooking).toBeVisible({ timeout: 30_000 });
      await firstBooking.click();
    }
  }
  await expect.poll(async () => {
    context = await fsm.form.context();
    return context.ok && context.entity === 'bookableresourcebooking';
  }, {
    timeout: 45_000,
    message: 'a Booking record form becomes ready',
  }).toBe(true);

  const service = await fsm.form.openTab('Service');
  expect(service.ok, JSON.stringify(service, null, 2)).toBeTruthy();
  await expect(
    fsm.page.locator(`[data-id="dataSetRoot_${CONTROL}"] .pcf-datatable-container`)
  ).toBeVisible({ timeout: 45_000 });

  await fsm.discovery.load({ refresh: true });
  const booking = await fsm.tables.bookableresourcebooking.current();
  const control = await booking.datasets.byId(CONTROL);
  const original = await control.readRows();
  expect(original.length).toBeGreaterThan(0);
  evidence.bookingId = booking.id;
  evidence.original = original;

  let activeControl = control;
  try {
    evidence.selected = await activeControl.selectRow(original[0].id);
    expect(evidence.selected.ok).toBe(true);
    expect((await activeControl.readRows()).some((row) =>
      row.id === original[0].id && row.selected
    )).toBe(true);

    evidence.opened = await activeControl.openRow(original[0].id);
    evidence.navigationDialog = await fsm.expectAndDiscardUnsavedChanges();
    expect(evidence.navigationDialog.ok).toBe(true);
    evidence.openedContext = await waitForEntityAfterReconnect(
      fsm,
      'msdyn_workorderincident',
      30_000,
    );
    await fsm.page.locator('[aria-label="Back"]').first().click({ force: true });
    await waitForEntityAfterReconnect(
      fsm,
      'bookableresourcebooking',
      30_000,
    );
    await fsm.form.openTab('Service');
    await fsm.discovery.load({ refresh: true });
    const returnedBooking = await fsm.tables.bookableresourcebooking.current();
    activeControl = await returnedBooking.datasets.byId(CONTROL);

    evidence.filtered = await activeControl.filter(0, original[0].cells[0]);
    expect(evidence.filtered.length).toBeGreaterThan(0);
    expect(evidence.filtered.every((row) =>
      row.cells[0].toLowerCase().includes(original[0].cells[0].toLowerCase())
    )).toBe(true);

    await activeControl.filter(0, '');
    evidence.sorted = await activeControl.sort('Name');
    expect(evidence.sorted.length).toBeGreaterThan(0);
    await activeControl.clearSelection();
  } finally {
    const current = await fsm.form.context().catch(() => null);
    const title = await fsm.page.title().catch(() => '');
    if (
      current?.entity === 'msdyn_workorderincident' ||
      /Work Order Incident/i.test(title)
    ) {
      await fsm.page.locator('[aria-label="Back"]').first().click({ force: true }).catch(() => {});
      await waitForEntityAfterReconnect(
        fsm,
        'bookableresourcebooking',
        30_000,
      ).catch(() => {});
    }
    await fsm.form.openTab('Service').catch(() => {});
    await fsm.discovery.load({ refresh: true }).catch(() => {});
    const restoredBooking = await fsm.tables.bookableresourcebooking.current().catch(() => null);
    let restoredControl = null;
    if (restoredBooking) {
      try {
        restoredControl = await restoredBooking.datasets.byId(CONTROL);
      } catch {}
    }
    await restoredControl?.filter(0, '').catch(() => {});
    await restoredControl?.clearSelection().catch(() => {});
    await fsm.cleanupDirtyFormBeforeNavigation().catch(() => {});
    await fsm.booking.ensureHome().catch(() => {});
    await testInfo.attach('m5-data-table', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

async function waitForEntityAfterReconnect(fsm, expectedEntity, timeoutMs) {
  const started = Date.now();
  const attempts = [];
  while (Date.now() - started < timeoutMs) {
    await fsm.reacquire({
      delayBeforeMs: attempts.length === 0 ? 3_000 : 1_000,
      forceReconnect: true,
    });
    const context = await fsm.form.context().catch(() => null);
    const title = await fsm.page.title().catch(() => '');
    attempts.push({ context, title });
    if (context?.entity === expectedEntity) {
      return { ...context, title, attempts };
    }
    await fsm.page.waitForTimeout(1_000).catch(() => {});
  }
  throw new Error(
    `Expected ${expectedEntity} after WebView navigation: ${JSON.stringify(attempts)}`,
  );
}
