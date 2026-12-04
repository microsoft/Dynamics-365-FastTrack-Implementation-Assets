// f2-control-drivers.spec.mjs — F2 control driver inventory/focus smoke.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import { readControlCapabilities, focusRepresentativeControls, renderControlCapabilitiesMarkdown } from '../src/lib/index.mjs';
import { shot } from '../src/lib/evidence/reporting.mjs';

const BOOKING_ROWS = '[role="button"][aria-label*="booked" i]';

test('inventories and focuses representative mobile form controls', async ({ fsm }, testInfo) => {
  const { device, page, booking, form, controls, native } = fsm;

  await test.step('open a booking form', async () => {
    const home = await booking.ensureHome();
    expect(home.ok, 'bookings list is reachable').toBeTruthy();
    await expect(page.locator(BOOKING_ROWS).first()).toBeVisible({ timeout: 30_000 });
    await page.locator(BOOKING_ROWS).first().click({ force: true });
    const ready = await booking.waitForForm?.(45_000) ?? await waitForBookingForm(booking);
    expect(ready.ok, 'booking form became Xrm-ready').toBeTruthy();
    await fsm.expectNoBlockingDialog('after opening booking for control inventory');
    await shot(device, testInfo, 'f2-controls-01-form');
  });

  let capabilities;
  await test.step('read control capability matrix', async () => {
    capabilities = await readControlCapabilities({ form, controls, native });
    expect(capabilities.ok, `capability read failed: ${JSON.stringify(capabilities)}`).toBeTruthy();
    expect(capabilities.controls.length, 'form exposes controls').toBeGreaterThan(0);
    expect(Object.values(capabilities.byType).some((n) => n > 0), 'at least one control type is present').toBeTruthy();
  });

  await test.step('focus representative rendered controls', async () => {
    const focusResult = await focusRepresentativeControls({ form, controls, native }, capabilities);
    const markdown = renderControlCapabilitiesMarkdown(capabilities, focusResult);
    const outDir = testInfo.outputPath('f2-control-capability');
    mkdirSync(outDir, { recursive: true });
    const jsonPath = join(outDir, 'control-capability.json');
    const mdPath = join(outDir, 'control-capability.md');
    writeFileSync(jsonPath, JSON.stringify({ capabilities, focusResult }, null, 2));
    writeFileSync(mdPath, markdown);
    await testInfo.attach('control-capability', { body: markdown, contentType: 'text/markdown' });
    await testInfo.attach('control-capability-json', { body: JSON.stringify({ capabilities, focusResult }, null, 2), contentType: 'application/json' });
    await testInfo.attach('control-capability-file', { path: mdPath, contentType: 'text/markdown' });
    await testInfo.attach('control-capability-json-file', { path: jsonPath, contentType: 'application/json' });

    const safeFocusCount = focusResult.focused.length;
    const skippedPickerCount = focusResult.skipped.length;
    expect(capabilities.controls.length, 'control capability inventory is populated').toBeGreaterThan(0);
    testInfo.annotations.push({ type: 'safeFocusCount', description: String(safeFocusCount) });
    testInfo.annotations.push({ type: 'skippedPickerCount', description: String(skippedPickerCount) });
    await fsm.expectNoBlockingDialog('after control focus smoke');
    await shot(device, testInfo, 'f2-controls-02-focused');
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
