// f2-drawerlookupcontrol.spec.mjs — configured DrawerLookupControl coverage.

import { test, expect } from './fixtures.mjs';
import { shot, attachJson } from '../src/lib/evidence/reporting.mjs';

test('routes Booking Service form-component DrawerLookupControl', async ({ fsm }, testInfo) => {
  const { device, page, form, controls } = fsm;
  let drawerDetection = null;
  let drawerHandler = null;

  await test.step('open Booking Service tab', async () => {
    await controls.handleUnsavedChanges('discard');
    await controls.closeDrawerLookupSurface();
    const opened = await fsm.recordNavigator.openByQuery(
      'bookableresourcebooking',
      '?$select=bookableresourcebookingid,name,starttime&$orderby=starttime desc&$top=10',
    );
    await attachJson(testInfo, 'drawer-booking-open-result', opened);
    expect(opened.ok, `Booking form opens for DrawerLookupControl coverage: ${JSON.stringify(opened)}`).toBeTruthy();
    const service = await form.openTab('Service');
    await attachJson(testInfo, 'drawer-service-tab-open', service);
    expect(service.ok, `Booking Service tab opens: ${JSON.stringify(service)}`).toBeTruthy();
    await page.waitForTimeout(1500);
    await shot(device, testInfo, 'f2-lookup-drawer-01-service-tab');
  });

  await test.step('detect nested Work Order - Service DrawerLookupControl configuration', async () => {
    const routed = await fsm.controlRouter.forField('msdyn_customerasset', {
      formComponent: {
        quickFormNameMatch: 'Work Order - Service',
        sourceLookupField: 'msdyn_workorder',
      },
    });
    const detection = routed.detection;
    drawerDetection = detection;
    drawerHandler = routed.handler;
    await attachJson(testInfo, 'drawer-lookup-control-detection', detection);
    expect(detection.ok, `DrawerLookupControl metadata is detected from Booking Service form component: ${JSON.stringify(detection)}`).toBeTruthy();
    expect(detection.formComponent?.base?.id, `Detected from Work Order form component: ${JSON.stringify(detection)}`).toBe('msdyn_workorder');
    expect(detection.nestedForm?.name, `Detected Work Order - Service quick form: ${JSON.stringify(detection)}`).toMatch(/Work Order - Service/i);
    expect(detection.field, 'Drawer lookup logical field').toBe('msdyn_customerasset');
    expect(detection.family, `Primary Incident Customer Asset routes as DrawerLookupControl: ${JSON.stringify(detection)}`).toBe('DrawerLookupControl');
    expect(detection.configured?.implementationName, `DrawerLookupControl implementation name is captured: ${JSON.stringify(detection)}`).toMatch(/DrawerLookupControl/i);
    expect(detection.configured?.disableLookupClickthrough, `DrawerLookupControl click-through is enabled by config: ${JSON.stringify(detection)}`).toBe(false);
    expect(detection.value?.ok, `DrawerLookupControl source lookup value is set on nested Work Order: ${JSON.stringify(detection)}`).toBeTruthy();
    expect(routed.route, `nested lookup routes through the public DrawerLookupControl handler: ${routed.route || routed.reason}`).toBe('drawer-lookup-control');
    testInfo.annotations.push({
      type: 'drawer-lookup-field',
      description: `${detection.field} (${detection.configured?.implementationName}) on ${detection.nestedForm?.name}`,
    });
  });

  await test.step('validate DrawerLookupControl drawer actions without clearing value', async () => {
    expect(drawerDetection?.family, `DrawerLookupControl must be detected before probing UI: ${JSON.stringify(drawerDetection)}`).toBe('DrawerLookupControl');
    const searchText = drawerDetection.value?.name || 'CRAC';
    const features = await drawerHandler.probeFeatures({
      entityLabel: 'Customer Asset',
      searchText,
    });
    await attachJson(testInfo, 'drawer-lookup-feature-surface', features);
    expect(features.opened?.ok, `DrawerLookupControl opens from the field-specific lookup button: ${JSON.stringify(features)}`).toBeTruthy();
    expect(features.initial?.capabilities?.newRecord, `Drawer exposes New record (+): ${JSON.stringify(features.initial)}`).toBeTruthy();
    expect(features.initial?.capabilities?.search, `Drawer exposes search: ${JSON.stringify(features.initial)}`).toBeTruthy();
    expect(features.initial?.capabilities?.recent, `Drawer exposes View recent records: ${JSON.stringify(features.initial)}`).toBeTruthy();
    expect(features.initial?.capabilities?.unselect, `Drawer exposes Unselect: ${JSON.stringify(features.initial)}`).toBeTruthy();
    expect(features.search?.ok, `Drawer search returns the current asset: ${JSON.stringify(features.search)}`).toBeTruthy();
    expect(features.recent?.ok, `Drawer View recent records can be invoked: ${JSON.stringify(features.recent)}`).toBeTruthy();
    expect(features.newRecord?.ok, `Drawer New record (+) opens and closes/discards without saving: ${JSON.stringify(features.newRecord)}`).toBeTruthy();
    await controls.settleDirtyForm({ action: 'discard', reason: 'after drawer lookup feature probe' });
    await shot(device, testInfo, 'f2-lookup-drawer-02-feature-surface');
  });

  await test.step('scroll DrawerLookupControl results deeply and restore original selection', async () => {
    expect(drawerDetection?.family, `DrawerLookupControl must be detected before infinite-scroll probe: ${JSON.stringify(drawerDetection)}`).toBe('DrawerLookupControl');
    const scrolled = await drawerHandler.selectDeep({
      entityLabel: 'Customer Asset',
      tabName: 'Service',
      targetIndex: 100,
      original: drawerDetection.value,
    });
    await attachJson(testInfo, 'drawer-lookup-infinite-scroll', scrolled);
    expect(scrolled.opened?.ok, `Drawer opens before infinite-scroll probe: ${JSON.stringify(scrolled)}`).toBeTruthy();
    expect(scrolled.scroll?.ok, `Drawer result list can scroll/load to a deep result: ${JSON.stringify(scrolled.scroll)}`).toBeTruthy();
    expect(scrolled.selected?.ok, `Deep DrawerLookupControl result can be selected: ${JSON.stringify(scrolled.selected)}`).toBeTruthy();
    expect(scrolled.restored?.ok, `Original Customer Asset selection restored after deep selection: ${JSON.stringify(scrolled.restored)}`).toBeTruthy();
    await shot(device, testInfo, 'f2-lookup-drawer-03-infinite-scroll');
  });

  await test.step('create a Customer Asset from DrawerLookupControl and restore original selection', async () => {
    expect(drawerDetection?.family, `DrawerLookupControl must be detected before create/select: ${JSON.stringify(drawerDetection)}`).toBe('DrawerLookupControl');
    const created = await drawerHandler.createAndSelect({
      entityLabel: 'Customer Asset',
      entityName: 'msdyn_customerasset',
      namePrefix: 'FSM-DRAWER-ASSET',
      sourceLookupField: 'msdyn_workorder',
      original: drawerDetection.value,
      tabName: 'Service',
    });
    await attachJson(testInfo, 'drawer-lookup-create-asset', created);
    expect(created.opened?.ok, `Drawer opens before Customer Asset create: ${JSON.stringify(created)}`).toBeTruthy();
    expect(created.populated?.ok, `Customer Asset create form required fields are populated: ${JSON.stringify(created.populated)}`).toBeTruthy();
    expect(created.saved?.ok, `Customer Asset created from drawer: ${JSON.stringify(created.saved)}`).toBeTruthy();
    expect(created.selectedNew?.ok, `Created Customer Asset can be selected in drawer: ${JSON.stringify(created.selectedNew)}`).toBeTruthy();
    expect(created.afterSelectNew?.valueText, `Rendered lookup shows created Customer Asset: ${JSON.stringify(created.afterSelectNew)}`).toContain(created.name);
    expect(created.restored?.ok, `Original Customer Asset selection restored: ${JSON.stringify(created.restored)}`).toBeTruthy();
    await shot(device, testInfo, 'f2-lookup-drawer-04-create-asset');
  });
});
