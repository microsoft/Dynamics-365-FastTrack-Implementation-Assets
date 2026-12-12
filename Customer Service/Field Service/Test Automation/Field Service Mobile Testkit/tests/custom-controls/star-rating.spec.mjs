import { test, expect } from '../fixtures.mjs';

const BOOKING_ROWS = '[role="button"][aria-label*="Scheduled" i]';
const FIELD = 'jdp_m5starrating';

test('Star Rating reads, selects, clears, saves, and restores on mobile', async ({ fsm }, testInfo) => {
  test.setTimeout(3 * 60_000);
  const evidence = {};

  await fsm.cleanupDirtyFormBeforeNavigation();
  const current = await fsm.form.context().catch(() => null);
  if (!current?.ok || current.entity !== 'bookableresourcebooking') {
    const home = await fsm.booking.ensureHome();
    expect(home.ok, JSON.stringify(home, null, 2)).toBeTruthy();
    const firstBooking = fsm.page.locator(BOOKING_ROWS).first();
    await expect(firstBooking).toBeVisible({ timeout: 30_000 });
    await firstBooking.click();
  }
  await expect.poll(async () => {
    const context = await fsm.form.context();
    return context.ok && context.entity === 'bookableresourcebooking'
      ? context.id
      : null;
  }, {
    timeout: 45_000,
    message: 'a Booking record form becomes ready',
  }).toBeTruthy();

  await fsm.discovery.load();
  const record = await fsm.tables.bookableresourcebooking.current();
  const control = await record.fields[FIELD];
  const original = await control.read();
  const sample = original.value === 5 ? 4 : 5;
  evidence.bookingId = record.id;
  evidence.original = original;

  try {
    evidence.selected = await control.selectRating(sample);
    expect(evidence.selected.value).toBe(sample);
    await record.save();
    evidence.saved = await control.read();
    expect(evidence.saved.value).toBe(sample);

    evidence.cleared = await control.clear();
    expect(evidence.cleared.value).toBeNull();
  } finally {
    evidence.restored = original.value == null
      ? await control.clear().catch((error) => ({ ok: false, error: String(error?.message || error) }))
      : await control.setValue(original.value)
        .catch((error) => ({ ok: false, error: String(error?.message || error) }));
    await record.save().catch((error) => {
      evidence.restoreSaveError = String(error?.message || error);
    });
    await testInfo.attach('m5-star-rating', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }

  expect(evidence.restored?.ok, JSON.stringify(evidence, null, 2)).toBeTruthy();
  expect(evidence.restoreSaveError, JSON.stringify(evidence, null, 2)).toBeUndefined();
});
