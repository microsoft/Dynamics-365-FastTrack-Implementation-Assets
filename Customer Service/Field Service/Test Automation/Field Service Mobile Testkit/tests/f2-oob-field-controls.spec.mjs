// f2-oob-field-controls.spec.mjs — UI-first OOB field-control interaction coverage.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import {
  cleanupDirtyFormBeforeNavigation,
  exerciseOobFieldControlsOnOpenForm,
  oobCoreCovered,
  OOB_CORE_FIELD_KEYS,
  openOobBookingForm,
  openOobEntityList,
  openOobRelatedWorkOrder,
  renderOobFieldCoverageMarkdown,
  safeOobArtifactName,
  summarizeOobFieldCoverage,
} from '../src/lib/index.mjs';
import { shot } from '../src/lib/evidence/reporting.mjs';

test.setTimeout(12 * 60_000);

test('drives representative OOB field controls through rendered mobile UI and restores safely', async ({ fsm }, testInfo) => {
  const { device, page, booking, form, controls, native } = fsm;
  const results = [];
  let bookingAnchor = null;

  async function exerciseCurrent(label) {
    await fsm.expectNoBlockingDialog(`before ${label} OOB field exercise`);
    const ctx = await form.context();
    expect(ctx.ok, `${label} has form context: ${JSON.stringify(ctx)}`).toBeTruthy();
    const summarySoFar = summarizeOobFieldCoverage(results);
    const needed = [...new Set([...OOB_CORE_FIELD_KEYS, 'money', 'multiselect'].filter((k) => !summarySoFar.coveredKeys.includes(k)))];
    const result = await exerciseOobFieldControlsOnOpenForm({
      page,
      form,
      controls,
      native,
      controlRouter: fsm.controlRouter,
    }, { neededKeys: needed });
    results.push({ label, context: ctx, ...result });
    console.log(`${label} OOB coverage:`, JSON.stringify({
      entity: result.entity,
      coveredKeys: result.coveredKeys,
      missingKeys: result.missingKeys,
      skipped: result.skipped?.map((item) => ({
        key: item.key,
        field: item.field,
        reason: item.reason,
      })),
    }));
    await testInfo.attach(`${safeOobArtifactName(label)}-oob-field-exercise`, { body: JSON.stringify(result, null, 2), contentType: 'application/json' });
    await fsm.expectNoBlockingDialog(`after ${label} OOB field exercise`);
    await shot(device, testInfo, `f2-oob-fields-${results.length}-${safeOobArtifactName(label)}`);
  }

  await test.step('open booking form as navigation anchor', async () => {
    const ready = await openOobBookingForm({ page, booking, form });
    await testInfo.attach('booking-offline-anchor', {
      body: JSON.stringify(ready, null, 2),
      contentType: 'application/json',
    });
    console.log('Selected offline Booking:', JSON.stringify({
      id: ready.id,
      title: ready.title,
      hydration: ready.hydration,
      candidate: ready.candidate,
    }));
    expect(ready.ok, `booking form became Xrm-ready: ${JSON.stringify(ready)}`).toBeTruthy();
    bookingAnchor = ready;
  });

  await test.step('exercise booking form fields', async () => {
    await exerciseCurrent('Booking form');
  });

  await test.step('open related work order and exercise remaining fields', async () => {
    await cleanupDirtyFormBeforeNavigation(page);
    const opened = await openOobRelatedWorkOrder({ page, form, bookingId: bookingAnchor?.id });
    console.log('Offline Work Order navigation:', JSON.stringify(opened));
    await testInfo.attach('work-order-open-result', { body: JSON.stringify(opened, null, 2), contentType: 'application/json' });
    if (!opened.ok) {
      results.push({ label: 'Work Order form', skipped: true, reason: opened.reason || 'offline-work-order-unavailable', detail: opened });
      return;
    }
    await exerciseCurrent('Work Order form');
  });

  await test.step('open Account list row and exercise remaining fields', async () => {
    if (oobCoreCovered(results) && summarizeOobFieldCoverage(results).coveredKeys.includes('money')) return;
    await cleanupDirtyFormBeforeNavigation(page);
    const opened = await openOobEntityList({ page, entityName: 'account', fsm });
    await testInfo.attach('account-open-result', { body: JSON.stringify(opened, null, 2), contentType: 'application/json' });
    if (!opened.ok) {
      results.push({ label: 'Account form', skipped: true, reason: opened.reason || 'account-open-failed', detail: opened });
      return;
    }
    await exerciseCurrent('Account form');
  });

  await test.step('attach OOB field-control coverage report', async () => {
    const summary = summarizeOobFieldCoverage(results);
    const markdown = renderOobFieldCoverageMarkdown(results, summary);
    const outDir = testInfo.outputPath('f2-oob-field-controls');
    mkdirSync(outDir, { recursive: true });
    const jsonPath = join(outDir, 'oob-field-controls.json');
    const mdPath = join(outDir, 'oob-field-controls.md');
    writeFileSync(jsonPath, JSON.stringify({ summary, results }, null, 2));
    writeFileSync(mdPath, markdown);
    await testInfo.attach('oob-field-controls', { body: markdown, contentType: 'text/markdown' });
    await testInfo.attach('oob-field-controls-json', { body: JSON.stringify({ summary, results }, null, 2), contentType: 'application/json' });
    await testInfo.attach('oob-field-controls-file', { path: mdPath, contentType: 'text/markdown' });
    await testInfo.attach('oob-field-controls-json-file', { path: jsonPath, contentType: 'application/json' });

    for (const key of OOB_CORE_FIELD_KEYS) {
      expect(summary.coveredKeys, `core OOB field key ${key} is covered: ${JSON.stringify(summary)}`).toContain(key);
    }
    testInfo.annotations.push({ type: 'oobFieldCoverage', description: summary.coveredKeys.join(',') });
    if (!summary.coveredKeys.includes('money')) {
      testInfo.annotations.push({ type: 'moneyCoverage', description: 'No editable money field was rendered on captured OOB mobile forms.' });
    }
    if (!summary.coveredKeys.includes('multiselect')) {
      testInfo.annotations.push({ type: 'multiselectCoverage', description: 'No editable multi-select field was rendered on captured OOB mobile forms.' });
    }
  });
});
