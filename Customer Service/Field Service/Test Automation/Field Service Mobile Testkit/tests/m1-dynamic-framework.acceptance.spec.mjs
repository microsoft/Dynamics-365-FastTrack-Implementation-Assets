import { test, expect } from './fixtures.mjs';

const BOOKING_ROWS = '[role="button"][aria-label*="booked" i]';
const FIELD_CONTAINER_SUFFIX = '-FieldSectionItemContainer';
const SAFE_ATTRIBUTE_TYPES = new Set(['string', 'memo', 'integer', 'double', 'decimal', 'money']);

test('M1 dynamic framework resolves the live form through one routed model', async ({ fsm }, testInfo) => {
  const evidence = {
    presentation: fsm.presentation,
    lifecycleEvents: fsm.lifecycleEvents,
  };

  await test.step('open a live booking without changing customer data', async () => {
    const home = await fsm.booking.ensureHome();
    expect(home.ok, 'bookings home is available').toBeTruthy();
    const firstBooking = fsm.page.locator(BOOKING_ROWS).first();
    await expect(firstBooking).toBeVisible({ timeout: 30_000 });
    await firstBooking.click();
    await expect.poll(async () => {
      const context = await fsm.form.context();
      return context.ok && context.id && context.formId ? context.entity : null;
    }, {
      timeout: 45_000,
      message: 'booking record and form GUIDs become ready',
    }).toBe('bookableresourcebooking');
  });

  await test.step('load app metadata and resolve the active table', async () => {
    const context = await fsm.form.context();
    expect(context.ok).toBeTruthy();
    expect(context.entity).toBe('bookableresourcebooking');
    expect(context.id).toBeTruthy();
    expect(context.formId).toBeTruthy();
    expect(context.dirty).toBeFalsy();

    const manifest = await fsm.discovery.load();
    const tableMetadata = await fsm.tables[context.entity].metadata();
    const record = await fsm.tables[context.entity].current();

    expect(manifest.app).toBeTruthy();
    expect(manifest.app.appId).toBeTruthy();
    expect(manifest.app.appModuleUniqueId).toBeTruthy();
    expect(manifest.components.count).toBeGreaterThan(0);
    expect(manifest.tableNames.length).toBe(manifest.componentIds.entities.length);
    expect(manifest.forms.length).toBe(manifest.componentIds.forms.length);
    expect(manifest.views.length).toBe(manifest.componentIds.views.length);
    expect(manifest.charts.length).toBe(manifest.componentIds.charts.length);
    expect(manifest.workflows.length).toBe(manifest.componentIds.workflows.length);
    expect(manifest.componentIds.sitemaps).toHaveLength(1);
    expect(manifest.sitemap.sitemap.sitemapid).toBe(manifest.componentIds.sitemaps[0]);
    expect(manifest.tableNames).toContain(context.entity);
    expect(tableMetadata.logicalName).toBe(context.entity);
    expect(tableMetadata.forms.some((form) => form.id === context.formId), 'active form GUID exists in the catalog').toBeTruthy();
    expect(Object.keys(tableMetadata.attributes).length).toBeGreaterThan(100);
    expect(tableMetadata.metadata.relationships.manyToOne.length).toBeGreaterThan(0);
    expect(tableMetadata.metadata.relationships.oneToMany.length).toBeGreaterThan(0);
    expect(
      Object.values(tableMetadata.attributes).some((attribute) => attribute.optionSet?.options?.length),
      'typed choice definitions are present'
    ).toBeTruthy();
    expect(record.logicalName).toBe(context.entity);
    expect(record.id).toBe(context.id);

    evidence.context = context;
    evidence.app = manifest.app;
    evidence.catalog = {
      generatedAt: manifest.generatedAt,
      tableCount: manifest.tableNames.length,
      controlCount: manifest.tracker?.controls ?? null,
    };
    evidence.table = {
      logicalName: tableMetadata.logicalName,
      attributeCount: Object.keys(tableMetadata.attributes).length,
      controlCount: tableMetadata.controls.length,
    };
  });

  await test.step('route a rendered field using its configured control metadata', async () => {
    const context = await fsm.form.context();
    const table = fsm.metadata.getTable(context.entity);
    const renderedFields = await fsm.page.evaluate((suffix) => (
      [...document.querySelectorAll(`[data-id$="${suffix}"]`)]
        .map((element) => element.getAttribute('data-id').slice(0, -suffix.length).toLowerCase())
    ), FIELD_CONTAINER_SUFFIX);
    const renderedAttributes = await Promise.all(renderedFields.map(async (field) => [
      field,
      await fsm.form.getAttribute(field),
    ]));
    const attributeTypes = new Map(renderedAttributes
      .filter(([, attribute]) => attribute.ok)
      .map(([field, attribute]) => [field, attribute.type.toLowerCase()]));
    const configured = table.controls.filter((control) =>
      control.formId === context.formId &&
      renderedFields.includes(control.field) &&
      SAFE_ATTRIBUTE_TYPES.has(attributeTypes.get(control.field))
    );
    expect(configured.length, 'a safe rendered configured field is available').toBeGreaterThan(0);

    const control = configured[0];
    const record = await fsm.tables[context.entity].current();
    const handler = await record.field(control.field);
    const before = await handler.read();
    const focused = await handler.focus();
    const afterContext = await fsm.form.context();

    expect(before.ok, `${control.field} can be read`).toBeTruthy();
    expect(focused.ok, `${control.field} can be focused through its routed handler`).toBeTruthy();
    expect(handler.metadata.logicalName).toBe(control.field);
    expect(handler.routing.ok).toBeTruthy();
    expect(handler.routing.evidence.control.implementation).toBe(control.configuredImplementation);
    expect(handler.routing.registration.id).toBeTruthy();
    expect(afterContext.dirty, 'read/focus acceptance must not mutate the record').toBeFalsy();

    evidence.field = {
      logicalName: control.field,
      attributeType: attributeTypes.get(control.field),
      configuredImplementation: control.configuredImplementation,
      route: handler.routing.route,
      registration: handler.routing.registration,
      read: before,
      focus: focused,
    };
  });

  await testInfo.attach('m1-dynamic-framework-acceptance', {
    body: JSON.stringify(evidence, null, 2),
    contentType: 'application/json',
  });
});
