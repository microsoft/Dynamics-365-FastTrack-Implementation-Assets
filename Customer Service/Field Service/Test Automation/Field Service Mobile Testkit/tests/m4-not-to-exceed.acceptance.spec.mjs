import { test, expect } from './fixtures.mjs';
import {
  readMobileFormDirtyState,
  readFirstPartyFieldControl,
  readFixtureConfig,
  setFormValues,
} from '../src/lib/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
  (workOrderId = process.env.FSM_NTE_WORK_ORDER_ID ||
  fixture.controls?.nte?.workOrderId ||
  null);
});

let fixture;
let workOrderId;
const fieldName = 'msdyn_pricentepercent';
const estimateField = 'msdyn_totalestimatedaftertaxprice';

test('Price Not To Exceed renders below, near, and above its threshold', async ({ fsm }, testInfo) => {
  test.setTimeout(3 * 60_000);
  expect(
    workOrderId,
    'Configure controls.nte.workOrderId or FSM_NTE_WORK_ORDER_ID with a synced Work Order that has Price NTE configured.',
  ).toBeTruthy();

  await fsm.cleanupDirtyFormBeforeNavigation();
  const offlineFixture = await readOfflineWorkOrder(fsm.page, workOrderId);
  expect(
    offlineFixture.ok,
    `The NTE Work Order is not in the FSM offline database. Keep its technician booking Scheduled and within today/next seven days, then refresh offline data: ${diagnostic(offlineFixture)}`,
  ).toBeTruthy();
  const current = await fsm.form.context().catch(() => null);
  const alreadyOpen =
    current?.ok &&
    current.entity === 'msdyn_workorder' &&
    current.id === normalizeId(workOrderId);
  const opened = alreadyOpen
    ? { ok: true, route: 'current-context', id: current.id }
    : await fsm.recordNavigator.openById(
        'msdyn_workorder',
        workOrderId,
        { timeoutMs: 30_000 },
      );
  if (!opened.ok && opened.attempts?.some((attempt) => attempt.ok)) {
    await fsm.reacquire({
      timeoutMs: 45_000,
      pollMs: 500,
      delayBeforeMs: 1_000,
    });
  }

  const context = alreadyOpen
    ? current
    : await waitForFormContext(fsm.form, 'msdyn_workorder');
  expect(context.ok, diagnostic(context)).toBeTruthy();
  expect(context.id).toBe(normalizeId(workOrderId));

  const enabled = await fsm.page.evaluate(() =>
    window.Xrm?.Utility?.getGlobalContext?.()
      .getCurrentAppSetting('msdyn_FieldServiceNottoexceed'),
  );
  expect(enabled, 'Enable not-to-exceed must be enabled in the test environment.').toBe(true);

  const general = await fsm.form.openTab('General');
  expect(general.ok, diagnostic(general)).toBeTruthy();

  const initial = await waitForNteControl(fsm.page, fieldName);
  expect(initial.ok, diagnostic(initial)).toBeTruthy();
  expect(initial.controlType).toBe('customcontrol:MscrmControls.FieldService.NotToExceed');
  const initialEstimate = await readAttributeValue(fsm.page, estimateField);
  expect(initialEstimate.ok, diagnostic(initialEstimate)).toBeTruthy();
  expect(initial.value, 'Dedicated NTE fixture must expose a non-zero initial percentage.').toBeGreaterThan(0);
  const inferredLimit = initialEstimate.value / (initial.value / 100);
  expect(
    inferredLimit,
    'Dedicated NTE fixture must use a Price NTE limit of 100.',
  ).toBeCloseTo(100, 2);

  const evidence = {
    workOrderId: normalizeId(workOrderId),
    opened,
    initial,
    initialEstimate,
    inferredLimit,
    states: [],
  };
  try {
    for (const percent of [50, 95, 105]) {
      const changed = await setFormValues(fsm.page, { [estimateField]: percent });
      expect(changed.ok, diagnostic(changed)).toBeTruthy();
      await fsm.page.waitForTimeout(500);

      const rendered = await readFirstPartyFieldControl(fsm.page, fieldName);
      evidence.states.push({ percent, rendered });
      expect(rendered.ok, diagnostic(rendered)).toBeTruthy();
      expect(rendered.value).toBe(percent);
      expect(rendered.warningVisible).toBe(percent >= 95);
    }
  } finally {
    evidence.restore = await setFormValues(fsm.page, {
      [estimateField]: initialEstimate.value,
    }).catch((error) => ({ ok: false, error: String(error?.message || error) }));
    await fsm.page.waitForTimeout(1_000).catch(() => null);
    evidence.restoredDirtyState = await readMobileFormDirtyState(fsm.page)
      .catch((error) => ({ ok: false, error: String(error?.message || error) }));
    if (evidence.restoredDirtyState.dirty) {
      evidence.fallbackCloseout = await fsm.cleanupDirtyFormBeforeNavigation()
        .catch((error) => ({ ok: false, error: String(error?.message || error) }));
    }
    await testInfo.attach('m4-price-not-to-exceed', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

async function readAttributeValue(page, name) {
  return page.evaluate((fieldName) => {
    const attribute = window.Xrm?.Page?.getAttribute?.(fieldName);
    return attribute
      ? { ok: true, fieldName, value: attribute.getValue() }
      : { ok: false, reason: 'form-attribute-unavailable', fieldName };
  }, name);
}

async function readOfflineWorkOrder(page, id) {
  return page.evaluate(async (recordId) => {
    try {
      const row = await window.Xrm?.WebApi?.offline?.retrieveRecord(
        'msdyn_workorder',
        recordId.replace(/[{}]/g, '').toLowerCase(),
        '?$select=msdyn_workorderid,msdyn_name',
      );
      return {
        ok: true,
        id: row?.msdyn_workorderid || recordId,
        name: row?.msdyn_name || null,
      };
    } catch (error) {
      return {
        ok: false,
        reason: 'work-order-not-in-offline-db',
        error: String(error?.message || error),
      };
    }
  }, id);
}

async function waitForNteControl(page, name, timeoutMs = 20_000) {
  const started = Date.now();
  let rendered = null;
  while (Date.now() - started < timeoutMs) {
    rendered = await readFirstPartyFieldControl(page, name);
    if (
      rendered.ok &&
      rendered.controlType === 'customcontrol:MscrmControls.FieldService.NotToExceed'
    ) {
      return rendered;
    }
    await page.waitForTimeout(250);
  }
  return rendered || { ok: false, reason: 'not-to-exceed-control-timeout' };
}

async function waitForFormContext(form, entityName, timeoutMs = 30_000) {
  const started = Date.now();
  let context = null;
  while (Date.now() - started < timeoutMs) {
    context = await form.context().catch(() => null);
    if (context?.ok && context.entity === entityName) return context;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { ok: false, reason: 'form-context-timeout', entityName, context };
}

function normalizeId(value) {
  return String(value || '').replace(/[{}]/g, '').toLowerCase();
}

function diagnostic(value) {
  return JSON.stringify(value);
}
