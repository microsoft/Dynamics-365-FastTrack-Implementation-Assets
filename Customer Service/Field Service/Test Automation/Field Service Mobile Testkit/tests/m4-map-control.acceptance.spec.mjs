import { test, expect } from './fixtures.mjs';
import {
  probeMapControl,
  readFixtureConfig,
} from '../src/lib/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
  (workOrderId = process.env.FSM_MAP_WORK_ORDER_ID ||
  fixture.controls?.map?.workOrderId ||
  null);
});

let fixture;
let workOrderId;

test('Work Order map presents its configured coordinates on mobile', async ({ fsm }, testInfo) => {
  test.setTimeout(3 * 60_000);
  expect(
    workOrderId,
    'Configure controls.map.workOrderId or FSM_MAP_WORK_ORDER_ID with a synced geocoded Work Order.',
  ).toBeTruthy();

  await fsm.cleanupDirtyFormBeforeNavigation();
  const offlineFixture = await readOfflineWorkOrder(fsm.page, workOrderId);
  expect(
    offlineFixture.ok,
    `The map Work Order is not in the FSM offline database. Keep its technician booking Scheduled and within today/next seven days, then refresh offline data: ${diagnostic(offlineFixture)}`,
  ).toBeTruthy();
  const current = await fsm.form.context().catch(() => null);
  const targetId = normalizeId(workOrderId);
  const alreadyOpen =
    current?.ok &&
    current.entity === 'msdyn_workorder' &&
    current.id === targetId;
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
  expect(context.ok, diagnostic({ opened, context })).toBeTruthy();
  expect(context.id).toBe(targetId);

  const location = await fsm.form.openTab('Location');
  expect(location.ok, diagnostic(location)).toBeTruthy();
  const coordinates = await readCoordinates(fsm.page);
  expect(coordinates.ok, diagnostic(coordinates)).toBeTruthy();
  expect(Number.isFinite(coordinates.latitude)).toBeTruthy();
  expect(Number.isFinite(coordinates.longitude)).toBeTruthy();

  const map = await probeMapControl(fsm.page, {
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    applyValues: false,
  });
  await testInfo.attach('m4-map-control', {
    body: JSON.stringify({ opened, context, location, coordinates, map }, null, 2),
    contentType: 'application/json',
  });
  expect(map.ok, diagnostic(map)).toBeTruthy();
  expect(map.rendered.controlType).toBe('customcontrol:MscrmControls.Map.MapControl');
  expect(['visual-map', 'coordinate-fields']).toContain(map.presentation);
  expect(map.coordinates.latitude.value).toBe(coordinates.latitude);
  expect(map.coordinates.longitude.value).toBe(coordinates.longitude);
});

async function readCoordinates(page) {
  return page.evaluate(() => {
    const latitude = window.Xrm?.Page?.getAttribute?.('msdyn_latitude')?.getValue?.();
    const longitude = window.Xrm?.Page?.getAttribute?.('msdyn_longitude')?.getValue?.();
    return {
      ok: Number.isFinite(latitude) && Number.isFinite(longitude),
      latitude,
      longitude,
    };
  });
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
