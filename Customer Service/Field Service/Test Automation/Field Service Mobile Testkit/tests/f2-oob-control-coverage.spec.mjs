// f2-oob-control-coverage.spec.mjs — OOB form/control coverage across common FSM records.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import {
  BOOKING_SERVICE_TAB_GRIDS,
  focusRepresentativeControls,
  openFirstGridRow,
  openOobBookingForm,
  openOobEntityList,
  readControlCapabilities,
  renderOobControlCoverageMarkdown,
  safeOobArtifactName,
  summarizeOobControlTargets,
  waitForOobFormContext,
} from '../src/lib/index.mjs';
import { shot } from '../src/lib/evidence/reporting.mjs';

test.setTimeout(8 * 60_000);

test('inventories OOB controls across booking, work order, account, contact, and child records', async ({ fsm }, testInfo) => {
  const { device, page, booking, form, controls, native } = fsm;
  const targets = [];

  async function captureTarget(label, options = {}) {
    await fsm.expectNoBlockingDialog(`before ${label} control inventory`);
    const ctx = await form.context();
    expect(ctx.ok, `${label} has form context: ${JSON.stringify(ctx)}`).toBeTruthy();
    if (options.entity) expect(ctx.entity, `${label} entity`).toBe(options.entity);
    const capabilities = await readControlCapabilities({ form, controls, native });
    expect(capabilities.ok, `${label} control capabilities read: ${JSON.stringify(capabilities)}`).toBeTruthy();
    const focusResult = await focusRepresentativeControls({ form, controls, native }, capabilities, 1);
    targets.push({ label, context: ctx, capabilities, focusResult });
    await shot(device, testInfo, `f2-oob-controls-${targets.length}-${safeOobArtifactName(label)}`);
    await fsm.expectNoBlockingDialog(`after ${label} control inventory`);
  }

  await test.step('open booking form and inventory controls', async () => {
    const ready = await openOobBookingForm({ page, booking, form });
    expect(ready.ok, `booking form became Xrm-ready: ${JSON.stringify(ready)}`).toBeTruthy();
    await captureTarget('Booking form', { entity: 'bookableresourcebooking' });
  });

  await test.step('open related work order and inventory controls', async () => {
    const opened = await fsm.recordNavigator.openByLookupFields(
      'msdyn_workorder',
      ['msdyn_workorder', 'msdyn_workorderid', 'msdyn_workorder_msdyn_workorder'],
      {
        query: {
          entityName: 'bookableresourcebooking',
          query: '?$select=bookableresourcebookingid,_msdyn_workorder_value&$filter=_msdyn_workorder_value ne null&$orderby=starttime desc&$top=10',
          idField: '_msdyn_workorder_value',
        },
      },
    );
    await testInfo.attach('work-order-open-result', { body: JSON.stringify(opened, null, 2), contentType: 'application/json' });
    if (!opened.ok) {
      targets.push({ label: 'Work Order form', skipped: true, reason: opened.reason || 'work-order-lookup-unavailable', detail: opened });
      return;
    }
    const ready = await waitForOobFormContext(form, 'msdyn_workorder');
    expect(ready.ok, `work order form opens: ${JSON.stringify(ready)}`).toBeTruthy();
    await captureTarget('Work Order form', { entity: 'msdyn_workorder' });
  });

  await test.step('open first Work Order child row from Service tab and inventory controls', async () => {
    const onWorkOrder = await waitForOobFormContext(form, 'msdyn_workorder', 1000);
    if (!onWorkOrder.ok) {
      targets.push({ label: 'Work Order child row', skipped: true, reason: 'work-order-not-open' });
      return;
    }
    const tab = await form.openTab('Service');
    if (!tab.ok) {
      targets.push({ label: 'Work Order child row', skipped: true, reason: 'service-tab-not-found', detail: tab });
      return;
    }
    await page.waitForTimeout(1500);
    const childGridDefs = BOOKING_SERVICE_TAB_GRIDS.filter((g) => g.key === 'incidents' || g.key === 'serviceTasks' || g.key === 'services' || g.key === 'products');
    let opened = null;
    for (const grid of childGridDefs) {
      opened = await openFirstGridRow(page, grid, 12_000).catch((e) => ({ ok: false, reason: String(e.message || e), grid: grid.key }));
      if (opened.ok) break;
    }
    await testInfo.attach('work-order-child-open-result', { body: JSON.stringify(opened, null, 2), contentType: 'application/json' });
    if (!opened?.ok) {
      targets.push({ label: 'Work Order child row', skipped: true, reason: 'no-openable-child-grid-row', detail: opened });
      return;
    }
    const ctx = await form.context();
    if (!ctx.ok || ctx.entity === 'msdyn_workorder') {
      targets.push({ label: 'Work Order child row', skipped: true, reason: 'child-row-did-not-open-form', detail: { opened, ctx } });
      return;
    }
    await captureTarget(`Work Order child form (${ctx.entity})`);
  });

  await test.step('open Contact list row and inventory controls', async () => {
    const opened = await openOobEntityList({ page, entityName: 'contact', fsm });
    await testInfo.attach('contact-open-result', { body: JSON.stringify(opened, null, 2), contentType: 'application/json' });
    expect(opened.ok, `contact row opens: ${JSON.stringify(opened)}`).toBeTruthy();
    await captureTarget('Contact form', { entity: 'contact' });
  });

  await test.step('open Account list row and inventory controls', async () => {
    const opened = await openOobEntityList({ page, entityName: 'account', fsm });
    await testInfo.attach('account-open-result', { body: JSON.stringify(opened, null, 2), contentType: 'application/json' });
    expect(opened.ok, `account row opens: ${JSON.stringify(opened)}`).toBeTruthy();
    await captureTarget('Account form', { entity: 'account' });
  });

  await test.step('attach OOB control coverage matrix', async () => {
    const summary = summarizeOobControlTargets(targets);
    const markdown = renderOobControlCoverageMarkdown(targets, summary);
    const outDir = testInfo.outputPath('f2-oob-control-coverage');
    mkdirSync(outDir, { recursive: true });
    const jsonPath = join(outDir, 'oob-control-coverage.json');
    const mdPath = join(outDir, 'oob-control-coverage.md');
    writeFileSync(jsonPath, JSON.stringify({ summary, targets }, null, 2));
    writeFileSync(mdPath, markdown);
    await testInfo.attach('oob-control-coverage', { body: markdown, contentType: 'text/markdown' });
    await testInfo.attach('oob-control-coverage-json', { body: JSON.stringify({ summary, targets }, null, 2), contentType: 'application/json' });
    await testInfo.attach('oob-control-coverage-file', { path: mdPath, contentType: 'text/markdown' });
    await testInfo.attach('oob-control-coverage-json-file', { path: jsonPath, contentType: 'application/json' });

    expect(summary.formsCaptured, `captured OOB forms: ${JSON.stringify(summary)}`).toBeGreaterThanOrEqual(4);
    expect(summary.typesCovered.length, `standard OOB attribute types covered: ${JSON.stringify(summary)}`).toBeGreaterThanOrEqual(5);
  });
});
