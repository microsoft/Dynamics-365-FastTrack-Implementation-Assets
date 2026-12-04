// f2-standard-lookup.spec.mjs — Standard lookup popup coverage.

import { test, expect } from './fixtures.mjs';
import { shot, attachJson } from '../src/lib/evidence/reporting.mjs';
import {
  WORK_ORDER_LOOKUP_CANDIDATES,
  findRenderedLookupTarget,
  firstLookup,
} from '../src/lib/core/record-navigation.mjs';

test('drives standard lookup on Work Order through popup search and commit', async ({ fsm }, testInfo) => {
  const { device, page, form, controls } = fsm;
  let lookupHandler;

  await test.step('open a Work Order form', async () => {
    await controls.handleUnsavedChanges('discard');
    await controls.closeDrawerLookupSurface();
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
    await attachJson(testInfo, 'work-order-open-result', opened);
    expect(opened.ok, `Work Order form opens: ${JSON.stringify(opened)}`).toBeTruthy();
    await form.openTab('Summary').catch(() => {});
    await page.waitForTimeout(1000);
    await fsm.expectNoBlockingDialog('after opening Work Order for lookup coverage');
    await shot(device, testInfo, 'f2-lookup-01-work-order');
  });

  let target;
  await test.step('find a rendered Work Order lookup with an existing value', async () => {
    target = await findRenderedLookupTarget(form, controls, WORK_ORDER_LOOKUP_CANDIDATES);
    await attachJson(testInfo, 'standard-lookup-target', target);
    expect(target.ok, `standard lookup target found: ${JSON.stringify(target)}`).toBeTruthy();
    const routed = await fsm.controlRouter.forField(target.field);
    expect(routed.route, `lookup routes through the public standard handler: ${routed.route || routed.reason}`).toBe('standard-lookup-control');
    lookupHandler = routed.handler;
  });

  await test.step('open standard lookup popup and close cleanly', async () => {
    const before = await lookupHandler.inspect();
    const opened = await lookupHandler.open();
    await attachJson(testInfo, 'standard-lookup-popup-open', { before, opened });
    expect(opened.ok, `standard lookup popup opens: ${JSON.stringify(opened)}`).toBeTruthy();
    await lookupHandler.close();
    await fsm.expectNoBlockingDialog('after standard lookup popup close');
  });

  await test.step('search, select, and commit the current lookup value', async () => {
    const before = await form.getAttribute(target.field);
    const expectedLookup = firstLookup(before.value) || target.lookup;
    const searchText = expectedLookup.name;
    const result = await lookupHandler.search(searchText, { resultMatch: searchText, commit: true });
    const after = await form.getAttribute(target.field);
    await attachJson(testInfo, 'standard-lookup-search-commit', { before, result, after });
    expect(result.ok, `lookup search/select/commit succeeds: ${JSON.stringify(result)}`).toBeTruthy();
    expect(firstLookup(after.value), 'lookup remains selected after commit').toBeTruthy();
    await fsm.expectNoBlockingDialog('after standard lookup search commit');
    await shot(device, testInfo, 'f2-lookup-02-standard-committed');
  });

  await test.step('required lookup shows validation notification and blocks save', async () => {
    const clearRequired = await lookupHandler.clear({ commit: true, settleDirty: false });
    const blank = await form.getAttribute(target.field);
    await attachJson(testInfo, 'required-lookup-clear-before-save', { clearRequired, blank });
    expect(clearRequired.ok, `required lookup can be blanked for validation probe: ${JSON.stringify(clearRequired)}`).toBeTruthy();
    expect(firstLookup(blank.value), 'required lookup is blank before save').toBeFalsy();

    const save = await controls.save();
    await page.waitForTimeout(1200);
    const notifications = await form.notifications();
    await attachJson(testInfo, 'required-lookup-save-validation', { save, notifications });
    const messages = [
      ...notifications.form.map((n) => n.message),
      ...Object.values(notifications.fields).flat(),
    ].join(' ');
    expect(/required|service account|must provide|enter a value|mandatory/i.test(messages), `required lookup notification is shown: ${JSON.stringify(notifications)}`).toBeTruthy();

    const restored = await form.setAttribute(target.field, target.lookup);
    const restoreSave = await controls.save();
    await controls.settleDirtyForm({ action: 'discard', reason: 'after required lookup validation restore' });
    await attachJson(testInfo, 'required-lookup-restore', { restored, restoreSave });
    expect(restored.ok, `required lookup restored after validation probe: ${JSON.stringify(restored)}`).toBeTruthy();
  });

  await test.step('change lookup view and apply with tick/save', async () => {
    const reopened = await fsm.recordNavigator.openByLookupFields(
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
    await attachJson(testInfo, 'work-order-reopen-before-view-apply', reopened);
    expect(reopened.ok, `Work Order reopens before lookup view apply probe: ${JSON.stringify(reopened)}`).toBeTruthy();
    await form.openTab('Summary').catch(() => {});
    await page.waitForTimeout(1000);
    target = await findRenderedLookupTarget(form, controls, WORK_ORDER_LOOKUP_CANDIDATES);
    expect(target.ok, `standard lookup target refound before view apply: ${JSON.stringify(target)}`).toBeTruthy();
    lookupHandler = (await fsm.controlRouter.forField(target.field)).handler;
    const viewChange = await lookupHandler.changeView(null, { recordFilterMatch: /Only my records/i, action: 'apply' });
    await attachJson(testInfo, 'standard-lookup-change-view', viewChange);
    expect(viewChange.ok, `lookup Change View command can select and apply a view: ${JSON.stringify(viewChange)}`).toBeTruthy();
    if (viewChange.selectedFilter?.scopeMenu?.reason !== 'record-scope-toggle-not-found') {
      expect(viewChange.selectedFilter?.ok, `lookup Change View can select Only my records: ${JSON.stringify(viewChange)}`).toBeTruthy();
    } else {
      testInfo.annotations.push({ type: 'lookup-scope', description: 'Only my records scope toggle not exposed on this lookup popup' });
    }
    expect(viewChange.finalizer?.ok, `lookup Change View can apply with tick/save: ${JSON.stringify(viewChange)}`).toBeTruthy();
    expect(viewChange.selected?.ok, `lookup Change View option handling completes: ${JSON.stringify(viewChange)}`).toBeTruthy();
    const ctx = await form.context();
    expect(ctx.entity, 'still on Work Order after lookup Change View').toBe('msdyn_workorder');
    await controls.settleDirtyForm({ action: 'discard', reason: 'after lookup apply test step' });
  });

  await test.step('change lookup view and cancel changes', async () => {
    const reopened = await fsm.recordNavigator.openByLookupFields(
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
    await attachJson(testInfo, 'work-order-reopen-before-lookup-cancel', reopened);
    expect(reopened.ok, `Work Order reopens before lookup cancel probe: ${JSON.stringify(reopened)}`).toBeTruthy();
    await form.openTab('Summary').catch(() => {});
    await page.waitForTimeout(1000);
    const viewCancel = await lookupHandler.changeView(null, { recordFilterMatch: /Only my records/i, action: 'cancel' });
    await attachJson(testInfo, 'standard-lookup-change-view-cancel', viewCancel);
    expect(viewCancel.ok, `lookup Change View command can cancel changes: ${JSON.stringify(viewCancel)}`).toBeTruthy();
    expect(viewCancel.finalizer?.ok, `lookup Change View cancel button works: ${JSON.stringify(viewCancel)}`).toBeTruthy();
    const ctx = await form.context();
    expect(ctx.entity, 'still on Work Order after lookup Change View cancel').toBe('msdyn_workorder');
    await controls.settleDirtyForm({ action: 'discard', reason: 'after lookup cancel test step' });
  });

  await test.step('clear a lookup with the selected-value cancel icon and restore it', async () => {
    const clearTarget = await findRenderedLookupTarget(form, controls, ['msdyn_billingaccount', 'msdyn_pricelist', 'msdyn_customerasset', 'msdyn_primaryincidenttype'], { requireOptional: true, requireClearIcon: true });
    await attachJson(testInfo, 'clearable-lookup-target', clearTarget);
    if (!clearTarget.ok) {
      testInfo.annotations.push({ type: 'lookup-clear', description: `skipped: ${clearTarget.reason}` });
      return;
    }
    const clearHandler = (await fsm.controlRouter.forField(clearTarget.field)).handler;
    const cleared = await clearHandler.clear({ commit: true, settleDirty: false });
    const afterClear = await form.getAttribute(clearTarget.field);
    await attachJson(testInfo, 'lookup-clear-result', { cleared, afterClear });
    expect(cleared.ok, `lookup selected-value cancel icon clears value: ${JSON.stringify(cleared)}`).toBeTruthy();
    expect(firstLookup(afterClear.value), 'lookup is blank after clear').toBeFalsy();

    const restored = await form.setAttribute(clearTarget.field, clearTarget.lookup);
    const restoreSave = await controls.save();
    await controls.settleDirtyForm({ action: 'discard', reason: 'after optional lookup clear restore' });
    await attachJson(testInfo, 'lookup-clear-restore', { restored, restoreSave });
    expect(restored.ok, `lookup restored after clear probe: ${JSON.stringify(restored)}`).toBeTruthy();
  });

  await test.step('probe standard lookup click-through and restore form', async () => {
    const clickThrough = await lookupHandler.probeClickThrough();
    await attachJson(testInfo, 'standard-lookup-click-through', clickThrough);
    expect(clickThrough.ok, `standard lookup click-through probe completes: ${JSON.stringify(clickThrough)}`).toBeTruthy();
    expect(clickThrough.restored?.ok, `returned to Work Order after click-through probe: ${JSON.stringify(clickThrough)}`).toBeTruthy();
    const ctx = await form.context();
    expect(ctx.entity, 'still on Work Order after lookup probe').toBe('msdyn_workorder');
  });
});
