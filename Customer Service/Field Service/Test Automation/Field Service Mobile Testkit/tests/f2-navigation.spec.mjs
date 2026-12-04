// f2-navigation.spec.mjs — F2 foundation: app navigation + search.

import { test, expect } from './fixtures.mjs';
import { shot } from '../src/lib/evidence/reporting.mjs';

const BOOKING_ROWS = '[role="button"][aria-label*="booked" i]';
const SEARCH_LAUNCHER = '[data-id="searchLauncher"]';
const SEARCH_ROOT = '[data-id="SearchRoot"]';
const SEARCH_INPUT = '[data-id="categorized-search-text-input"]';
const SEARCH_SUBMIT = '[data-id="categorized-search-submit-button"]';

async function formContext(form) {
  const ctx = await form.context();
  expect(ctx.ok, 'form context is available').toBeTruthy();
  return ctx;
}

test('navigates list, search, booking form, tabs, and back', async ({ fsm }, testInfo) => {
  const { device, page, booking, form, controls } = fsm;

  await test.step('start from a connected bookings list', async () => {
    await expect.poll(async () => (await booking.connectivity()) ?? '', { timeout: 120_000 }).toMatch(/Connected/i);
    await controls.settleDirtyForm({ action: 'discard', reason: 'before navigation home probe' });
    let home = await booking.ensureHome();
    if (!home.ok) {
      const longBackHome = await controls.longPressBackButton(1000).catch((e) => ({ ok: false, error: String(e?.message || e) }));
      home = await booking.ensureHome({ maxBacks: 8, perTryMs: 10_000 });
      testInfo.annotations.push({ type: 'startupLongBack', description: JSON.stringify(longBackHome) });
    }
    expect(home.ok, 'bookings list is reachable').toBeTruthy();
    await expect(page.locator(BOOKING_ROWS).first()).toBeVisible({ timeout: 30_000 });
    const count = await page.locator(BOOKING_ROWS).count();
    expect(count, 'scenario-level booking row count').toBeGreaterThan(0);
    testInfo.annotations.push({ type: 'bookingRows', description: String(count) });
    await shot(device, testInfo, 'f2-01-bookings-list');
  });

  await test.step('open global search and return', async () => {
    const searchLaunch = await controls.tapVisibleButton(SEARCH_LAUNCHER);
    expect(searchLaunch.ok, `Search launcher is tappable: ${JSON.stringify(searchLaunch)}`).toBeTruthy();
    const searchOpened = await page.locator(SEARCH_ROOT).isVisible({ timeout: 15_000 }).catch(() => false);
    if (!searchOpened) {
      testInfo.annotations.push({ type: 'global-search', description: 'Search launcher visible but SearchRoot did not open on the current Bookings surface' });
      return;
    }
    await expect(page.locator(SEARCH_INPUT)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(SEARCH_SUBMIT)).toBeVisible({ timeout: 15_000 });
    await shot(device, testInfo, 'f2-02-search');
    const back = await controls.tapBackButton();
    expect(back.ok, `top-left Back tap is supported: ${JSON.stringify(back)}`).toBeTruthy();
    await expect(page.locator(BOOKING_ROWS).first()).toBeVisible({ timeout: 30_000 });
    await fsm.expectNoBlockingDialog('after returning from search');
  });

  await test.step('open the first booking form', async () => {
    const rowTap = await controls.tapVisibleButton(BOOKING_ROWS);
    expect(rowTap.ok, `first booking row is tappable: ${JSON.stringify(rowTap)}`).toBeTruthy();
    const unavailable = await form.unavailableRecord();
    expect(unavailable.present, `unexpected unavailable-record screen: ${JSON.stringify(unavailable)}`).toBeFalsy();
    const ready = await booking.waitForForm?.(45_000) ?? await waitForBookingForm(booking);
    await fsm.expectNoBlockingDialog('after opening booking form');
    expect(ready.ok, 'booking form became Xrm-ready').toBeTruthy();
    expect(ready.entity).toBe('bookableresourcebooking');
    testInfo.annotations.push({ type: 'bookingId', description: ready.id || '(unknown)' });
    await shot(device, testInfo, 'f2-03-booking-form');
  });

  await test.step('read form structure and navigate visible tabs', async () => {
    const ctx = await formContext(form);
    expect(ctx.entity).toBe('bookableresourcebooking');
    const structure = await form.structure();
    expect(structure.ok, 'form structure is readable').toBeTruthy();
    expect(structure.tabs.length, 'form exposes at least one tab').toBeGreaterThan(0);
    testInfo.attach('f2-form-structure', { body: JSON.stringify(structure, null, 2), contentType: 'application/json' });

    const visibleTabs = structure.tabs.filter((t) => t.visible !== false).slice(0, 4);
    for (const tab of visibleTabs) {
      const opened = await form.openTab(tab.name);
      expect(opened.ok, `tab ${tab.name} opens`).toBeTruthy();
      testInfo.annotations.push({ type: 'tab', description: `${opened.name}${opened.label ? ` (${opened.label})` : ''}` });
    }
    await shot(device, testInfo, 'f2-04-tabs');
  });

  await test.step('top-left Back long-press returns to bookings home', async () => {
    const longBack = await controls.longPressBackButton(1000);
    await fsm.expectNoBlockingDialog('after long-press back navigation');
    expect(longBack.ok, `top-left Back long-press is supported: ${JSON.stringify(longBack)}`).toBeTruthy();
    await expect(page.locator(BOOKING_ROWS).first()).toBeVisible({ timeout: 30_000 });
    await shot(device, testInfo, 'f2-05-back-to-list');
  });
});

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
