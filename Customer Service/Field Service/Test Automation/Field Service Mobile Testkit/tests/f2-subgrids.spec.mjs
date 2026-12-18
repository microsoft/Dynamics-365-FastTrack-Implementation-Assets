// f2-subgrids.spec.mjs — F2 subgrid/related-list capability inventory.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import { BOOKING_SERVICE_TAB_GRIDS, openFirstGridRow, readGridInventory, renderGridInventoryMarkdown } from '../src/lib/index.mjs';
import { shot } from '../src/lib/evidence/reporting.mjs';

const BOOKING_ROWS = '[role="button"][aria-label*="booked" i]';

test('inventories booking Service tab specialist grids and standard Incidents subgrid', async ({ fsm }, testInfo) => {
  const { device, page, booking, form } = fsm;

  await test.step('open booking and Service tab', async () => {
    const home = await booking.ensureHome();
    expect(home.ok, 'bookings list is reachable').toBeTruthy();
    await expect(page.locator(BOOKING_ROWS).first()).toBeVisible({ timeout: 30_000 });
    await page.locator(BOOKING_ROWS).first().click({ force: true });
    const ready = await booking.waitForForm?.(45_000) ?? await waitForBookingForm(booking);
    expect(ready.ok, 'booking form became Xrm-ready').toBeTruthy();
    await fsm.expectNoBlockingDialog('after opening booking for subgrid inventory');
    const opened = await form.openTab('Service');
    expect(opened.ok, `Service tab opens: ${JSON.stringify(opened)}`).toBeTruthy();
    await page.waitForTimeout(1500);
    await shot(device, testInfo, 'f2-subgrid-01-service-tab');
  });

  let inventory;
  await test.step('read adaptive grid capability inventory', async () => {
    inventory = await readGridInventory(page, BOOKING_SERVICE_TAB_GRIDS);
    const markdown = renderGridInventoryMarkdown(inventory);
    const outDir = testInfo.outputPath('f2-grid-capability');
    mkdirSync(outDir, { recursive: true });
    const jsonPath = join(outDir, 'grid-capability.json');
    const mdPath = join(outDir, 'grid-capability.md');
    writeFileSync(jsonPath, JSON.stringify(inventory, null, 2));
    writeFileSync(mdPath, markdown);
    await testInfo.attach('grid-capability', { body: markdown, contentType: 'text/markdown' });
    await testInfo.attach('grid-capability-json', { body: JSON.stringify(inventory, null, 2), contentType: 'application/json' });
    await testInfo.attach('grid-capability-file', { path: mdPath, contentType: 'text/markdown' });
    await testInfo.attach('grid-capability-json-file', { path: jsonPath, contentType: 'application/json' });

    const keys = new Set(inventory.grids.map((g) => g.key).filter(Boolean));
    for (const expected of BOOKING_SERVICE_TAB_GRIDS) {
      expect(keys.has(expected.key), `${expected.label} grid detected`).toBeTruthy();
    }
    const incidents = inventory.grids.find((g) => g.key === 'incidents');
    expect(incidents?.kind).toBe('standard-subgrid');
    await fsm.expectNoBlockingDialog('after subgrid inventory');
  });

  await test.step('open first Incidents standard subgrid row and return', async () => {
    const incidents = inventory.grids.find((g) => g.key === 'incidents');
    expect(incidents?.capabilities?.hasRows, 'Incidents subgrid has at least one row for open-row validation').toBeTruthy();
    const opened = await openFirstGridRow(page, BOOKING_SERVICE_TAB_GRIDS.find((g) => g.key === 'incidents'));
    await testInfo.attach('incident-open-result', { body: JSON.stringify(opened, null, 2), contentType: 'application/json' });
    expect(opened.ok, `open first Incidents row: ${JSON.stringify(opened)}`).toBeTruthy();
    await fsm.expectNoBlockingDialog('after opening incident subgrid row');
    await shot(device, testInfo, 'f2-subgrid-02-incident-row');
    const back = await booking.backToHome(45_000, 5);
    expect(back.ok, `return after incident open: ${JSON.stringify(back)}`).toBeTruthy();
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
