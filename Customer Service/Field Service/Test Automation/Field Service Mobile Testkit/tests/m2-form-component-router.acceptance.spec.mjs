import { test, expect } from './fixtures.mjs';

const BOOKING = 'bookableresourcebooking';

test.use({
  fsmAttachMetadata: false,
  fsmTraceEnabled: false,
  fsmTraceSnapshots: false,
});

test('routes form components and their nested controls', async ({ fsm }, testInfo) => {
  test.setTimeout(8 * 60 * 1_000);

  await test.step('open a booking on the Service tab', async () => {
    await returnToAppList(fsm);
    let list = await fsm.list.route({ table: BOOKING });
    if (!['agenda-control', 'booking-calendar-control'].includes(list.route)) {
      list = await fsm.list.switchRenderer('Booking Calendar Control', { table: BOOKING });
    }
    await attach(testInfo, 'booking-entry-route', summarizeRoute(list));
    expect(list.ok, JSON.stringify(list.evidence)).toBeTruthy();
    expect(['agenda-control', 'booking-calendar-control']).toContain(list.route);
    let opener = list.route === 'agenda-control'
      ? list.handler
      : list.handler.agenda();
    const calendar = await opener.inventory();
    if (calendar.mode !== 'agenda') {
      const agenda = await opener.selectView('agenda');
      expect(agenda.ok, JSON.stringify(agenda)).toBeTruthy();
    }
    expect(typeof opener.openRow).toBe('function');
    const opened = await opener.openRow();
    expect(opened.ok, JSON.stringify(opened)).toBeTruthy();
    await expect.poll(async () => (await fsm.form.context()).entity, {
      timeout: 45_000,
    }).toBe('bookableresourcebooking');
    const service = await fsm.form.openTab('Service');
    await attach(testInfo, 'booking-service-tab', service);
    expect(service.ok, JSON.stringify(service)).toBeTruthy();
    await fsm.page.waitForTimeout(1_500);
  });

  const inventory = await fsm.formComponents.inventory();
  console.log(JSON.stringify(inventory, null, 2));
  await testInfo.attach('form-component-inventory', {
    body: JSON.stringify(inventory, null, 2),
    contentType: 'application/json',
  });
  expect(inventory.ok).toBeTruthy();
  expect(inventory.surfaces).toEqual(expect.arrayContaining([
    expect.objectContaining({
      route: 'form-component-control',
      name: 'msdyn_workorder2',
      routable: true,
    }),
    expect.objectContaining({
      route: 'form-component-powerapps-grid',
      name: 'FsWorkOrderIncidentsGrid',
      routable: true,
    }),
    expect.objectContaining({
      route: 'form-component-service-task-view',
      routable: true,
    }),
    expect.objectContaining({
      route: 'form-component-service-view',
      routable: true,
    }),
    expect.objectContaining({
      route: 'form-component-product-view',
      routable: true,
    }),
  ]));

  await test.step('route a nested field through byId and implicit index syntax', async () => {
    const booking = await fsm.tables.bookableresourcebooking.current();
    const explicit = await booking.formComponents
      .byId('msdyn_workorder2')
      .fields.msdyn_customerasset;
    const implicit = await booking.formComponents[
      'msdyn_workorder2'
    ].fields.msdyn_customerasset;
    await attach(testInfo, 'form-component-customer-asset', {
      explicit: summarizeControlRoute(explicit.routing),
      implicit: summarizeControlRoute(implicit.routing),
    });
    expect(explicit.routing.route).toBe('drawer-lookup-control');
    expect(implicit.routing.route).toBe('drawer-lookup-control');
  });

  await test.step('route the scoped Incidents grid and return from a child record', async () => {
    const incidents = await fsm.formComponents.route({
      target: { route: 'form-component-powerapps-grid', name: 'FsWorkOrderIncidentsGrid' },
    });
    await attach(testInfo, 'form-component-incidents-route', summarizeFormComponentRoute(incidents));
    expect(incidents.ok, JSON.stringify(incidents.evidence)).toBeTruthy();
    const list = await incidents.handler.routeList({ table: 'msdyn_workorderincident' });
    await attach(testInfo, 'form-component-incidents-list-route', summarizeRoute(list));
    expect(list.ok, JSON.stringify(list.evidence)).toBeTruthy();
    expect(list.route).toBe('powerapps-grid-control');
    const listInventory = await list.handler.inventory();
    await attach(testInfo, 'form-component-incidents-list-inventory', listInventory);
    console.log(JSON.stringify({ formComponentIncidentsListInventory: listInventory }, null, 2));
    expect(listInventory.scope?.dataId).toBe('dataSetRoot_FsWorkOrderIncidentsGrid');
  });
});

function summarizeRoute(result) {
  return {
    ok: result.ok,
    route: result.route,
    family: result.family,
    mode: result.mode,
    reason: result.reason,
    handler: result.handler?.constructor?.name || null,
    surface: result.evidence?.surface || null,
  };
}

function summarizeFormComponentRoute(result) {
  return {
    ok: result.ok,
    route: result.route,
    family: result.family,
    name: result.name,
    label: result.label,
    reason: result.reason,
    handler: result.handler?.constructor?.name || null,
    surface: result.evidence?.surface || null,
  };
}

function summarizeControlRoute(result) {
  return {
    ok: result.ok,
    route: result.route,
    family: result.family,
    field: result.field,
    reason: result.reason,
    source: result.source,
    detection: result.detection,
    handler: result.handler?.constructor?.name || null,
  };
}

async function attach(testInfo, name, value) {
  await testInfo.attach(name, {
    body: JSON.stringify(value, null, 2),
    contentType: 'application/json',
  });
}

async function returnToAppList(fsm) {
  for (let backs = 0; backs < 4; backs++) {
    const formVisible = await fsm.page.evaluate(() => {
      const root = document.querySelector('[data-id="editFormRoot"]');
      const rect = root?.getBoundingClientRect?.();
      return Boolean(rect && rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight);
    });
    if (!formVisible) return;
    await fsm.cleanupDirtyFormBeforeNavigation({ action: 'discard' });
    const chrome = await fsm.chrome.route({ surface: 'header' });
    expect(chrome.ok, JSON.stringify(chrome.evidence)).toBeTruthy();
    const backed = await chrome.handler.back();
    expect(backed.ok, JSON.stringify(backed)).toBeTruthy();
    await fsm.page.waitForTimeout(1_000);
  }
  throw new Error('Unable to recover from the current form to the app-level booking list.');
}
