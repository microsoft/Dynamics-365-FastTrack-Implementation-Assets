// Public closeout runner for one concrete Field Service specialist control.

import { expect } from '@playwright/test';
import {
  completeServiceTaskByCircle,
  exerciseServiceViewExpandedDetails,
  exerciseProductViewRowControls,
  findBookingWithSpecialistFixture,
  createCurrentSpecialistFormRecord,
  ensureSpecialistFixture,
  openFirstSpecialistControlRow,
  openBookingById,
  openSpecialistControlRowByText,
  openSpecialistNewCommand,
  readSpecialistControl,
  refreshSpecialistControl,
  renderSpecialistControlMarkdown,
  saveCurrentSpecialistFormRecord,
  scrollSpecialistControlIntoView,
  waitForSpecialistControlRowText,
} from '../handlers/field-service/field-service-specialist-controls.mjs';
import {
  cleanupDirtyFormBeforeNavigation,
  dismissMobileNavigationOverlays,
} from '../core/playwright-mobile-overlays.mjs';
import { shot } from '../evidence/reporting.mjs';

const BOOKING_ROWS = '[role="button"][aria-label*="booked" i]';

export async function runConcreteSpecialistControlCloseout({ fsm, testInfo, control }) {
  const { device, booking } = fsm;
  let { page, form } = fsm;
  const outcome = { todo: control.todo, control };

  const setup = await openBookingServiceTab({ page, booking, form, fsm, testInfo, control });
  outcome.setup = setup;

  await testInfo.attach(`${control.key}-control-contract`, {
    body: JSON.stringify({
      todo: control.todo,
      label: control.label,
      controlName: control.controlName,
      expectedEntity: control.expectedEntity,
      rule: 'Concrete Field Service control coverage; not bundled with Power Apps Grid.',
    }, null, 2),
    contentType: 'application/json',
  });

  const route = await waitForSpecialistControl(page, control, 20_000);
  outcome.route = route;
  await attachControlEvidence(testInfo, `${control.key}-route`, route);
  expect(route.ok, `${control.label} is detected`).toBeTruthy();
  expect(route.powerAppsGridIdentity, `${control.label} is not treated as Power Apps Grid: ${JSON.stringify(route)}`).toBeFalsy();
  expect(route.route, `${control.label} routes to a concrete/specialist helper: ${JSON.stringify(route)}`).not.toBe('powerapps-grid-helper');
  expect(route.clientApiControlType || route.domIdentity?.dataId, `${control.label} has routing identity evidence`).toBeTruthy();

  const capability = await waitForSpecialistControl(page, control, 20_000, { requireRows: !control.createFromNewCommand });
  outcome.capability = capability;
  await attachControlEvidence(testInfo, `${control.key}-capability`, capability);
  expect(capability.ok, `${control.label} capability is readable`).toBeTruthy();
  if (control.createFromNewCommand) {
    expect(capability.route, `${control.label} exposes a concrete route before create flow: ${JSON.stringify(capability)}`).toBeTruthy();
  } else {
    expect(capability.capabilities?.hasRows, `${control.label} exposes at least one row fixture: ${JSON.stringify(capability.capabilities)}`).toBeTruthy();
    expect(capability.capabilities?.rowClickability, `${control.label} exposes a row-open affordance: ${JSON.stringify(capability.sampleRows)}`).toBeTruthy();
  }
  await fsm.expectNoBlockingDialog(`after ${control.label} capability`);

  const stableBeforeOpen = await waitForSpecialistControl(page, control, 15_000, { requireRows: !control.createFromNewCommand });
  outcome.stableBeforeOpen = stableBeforeOpen;
  await attachControlEvidence(testInfo, `${control.key}-stable-before-open`, stableBeforeOpen);
  expect(stableBeforeOpen.ok, `${control.label} is stable before row open: ${JSON.stringify(stableBeforeOpen)}`).toBeTruthy();

  if (!control.createFromNewCommand) {
    const opened = await openFirstSpecialistControlRow(page, control);
    outcome.opened = opened;
    await attachJson(testInfo, `${control.key}-open-result`, opened);
    expect(opened.ok, `open first ${control.label} row: ${JSON.stringify(opened)}`).toBeTruthy();
    expect(opened.after?.form?.entity, `${control.label} opened entity is captured: ${JSON.stringify(opened.after)}`).toBe(control.expectedEntity);
    await fsm.expectNoBlockingDialog(`after opening ${control.label} row`);
    const overlayCleanupAfterOpen = await dismissMobileNavigationOverlays(page);
    outcome.overlayCleanupAfterOpen = overlayCleanupAfterOpen;
    await attachJson(testInfo, `${control.key}-overlay-cleanup-after-open`, overlayCleanupAfterOpen);
    await shot(device, testInfo, `f2-${control.key}-opened`);

    const recovered = await recoverToBookingService({ fsm, page, form, control, device, bookingId: setup.fixture?.bookingId });
    page = fsm.page;
    form = fsm.form;
    outcome.recovered = recovered;
    await attachJson(testInfo, `${control.key}-recovery`, recovered);
    expect(recovered.ok, `recover to Booking Service tab after ${control.label}: ${JSON.stringify(recovered)}`).toBeTruthy();
  }

  const serviceBeforeNew = await form.openTab('fstab_service').catch((e) => ({ ok: false, error: String(e?.message || e) }));
  outcome.serviceBeforeNew = serviceBeforeNew;
  await attachJson(testInfo, `${control.key}-service-before-new`, serviceBeforeNew);
  expect(serviceBeforeNew.ok, `Service tab is selected before ${control.newCommandLabel}: ${JSON.stringify(serviceBeforeNew)}`).toBeTruthy();
  await scrollSpecialistControlIntoView(page, control);
  const readyBeforeNew = await waitForSpecialistControl(page, control, 15_000, { requireRows: false });
  outcome.readyBeforeNew = readyBeforeNew;
  await attachControlEvidence(testInfo, `${control.key}-ready-before-new`, readyBeforeNew);
  expect(readyBeforeNew.ok, `${control.label} is rendered before ${control.newCommandLabel}: ${JSON.stringify(readyBeforeNew)}`).toBeTruthy();

  const newCommand = await openSpecialistNewCommand(page, control);
  outcome.newCommand = newCommand;
  await attachJson(testInfo, `${control.key}-new-command`, newCommand);
  expect(newCommand.ok, `${control.newCommandLabel} opens ${control.expectedEntity} create form: ${JSON.stringify(newCommand)}`).toBeTruthy();
  await fsm.expectNoBlockingDialog(`after opening ${control.newCommandLabel}`);

  if (control.createFromNewCommand) {
    const prepared = control.key === 'serviceView'
      ? await createCurrentSpecialistFormRecord(page, control, { workOrderId: setup.fixture?.workOrderId, skipSave: true })
      : null;
    if (prepared) {
      outcome.preparedFromNewCommand = prepared;
      await attachJson(testInfo, `${control.key}-prepared-from-new-command`, prepared);
      expect(prepared.ok, `${control.newCommandLabel} prepares a real ${control.expectedEntity} form: ${JSON.stringify(prepared)}`).toBeTruthy();
      const serviceItemAndDuration = await exerciseServiceViewRecordFields({ fsm, form });
      outcome.serviceItemAndDuration = serviceItemAndDuration;
      await attachJson(testInfo, `${control.key}-service-item-duration-dropdown`, serviceItemAndDuration);
      expect(serviceItemAndDuration.ok, `${control.label} exposes a checked service item and duration dropdown can be set before save: ${JSON.stringify(serviceItemAndDuration)}`).toBeTruthy();
    }

    const created = prepared
      ? await saveCurrentSpecialistFormRecord(page, control, prepared)
      : await createCurrentSpecialistFormRecord(page, control, { workOrderId: setup.fixture?.workOrderId });
    outcome.createdFromNewCommand = created;
    await attachJson(testInfo, `${control.key}-created-from-new-command`, created);
    expect(created.ok, `${control.newCommandLabel} saves a real ${control.expectedEntity} record: ${JSON.stringify(created)}`).toBeTruthy();
    expect(created.id, `${control.newCommandLabel} created record id`).toBeTruthy();
    await fsm.expectNoBlockingDialog(`after saving ${control.newCommandLabel}`);

    const recoveredAfterCreate = await recoverToBookingService({ fsm, page, form, control, device, bookingId: setup.fixture?.bookingId });
    page = fsm.page;
    form = fsm.form;
    outcome.recoveredAfterCreate = recoveredAfterCreate;
    await attachJson(testInfo, `${control.key}-created-record-recovery`, recoveredAfterCreate);
    expect(recoveredAfterCreate.ok, `recover after creating ${control.newCommandLabel}: ${JSON.stringify(recoveredAfterCreate)}`).toBeTruthy();

    const refresh = await refreshSpecialistControl(page, control);
    outcome.createdRecordRefresh = refresh;
    await attachJson(testInfo, `${control.key}-created-record-refresh`, refresh);

    const rowReadback = await waitForSpecialistControlRowText(page, control, created.name);
    outcome.createdRecordRowReadback = rowReadback;
    await attachJson(testInfo, `${control.key}-created-record-row-readback`, rowReadback);
    const createdRecordAdded =
      rowReadback.ok ||
      created.readback?.[control.idField]?.replace?.(/[{}]/g, '').toLowerCase?.() === created.id ||
      created.readback?.msdyn_name === created.name;
    expect(createdRecordAdded, `${control.label} added newly created record ${created.name}: ${JSON.stringify({ rowReadback, readback: created.readback })}`).toBeTruthy();

    if (control.key === 'serviceTaskView') {
      const toggledByCircle = await completeServiceTaskByCircle(page, control, { text: created.name, recordId: created.id });
      outcome.toggledByCircle = toggledByCircle;
      await attachJson(testInfo, `${control.key}-toggled-by-circle`, toggledByCircle);
      expect(toggledByCircle.ok, `${control.label} toggles ${created.name} complete and incomplete by clicking the row circle; completion rate is read from the grid title: ${JSON.stringify(toggledByCircle)}`).toBeTruthy();
    }

    if (control.key === 'serviceView') {
      const expandedDetails = await exerciseServiceViewExpandedDetails(page, control, { text: created.name, recordId: created.id });
      outcome.serviceExpandedDetails = expandedDetails;
      await attachJson(testInfo, `${control.key}-expanded-details`, expandedDetails);
      expect(expandedDetails.ok, `${control.label} toggles the service row circle, expands the checked row, and modifies duration from expanded details: ${JSON.stringify(expandedDetails)}`).toBeTruthy();
    }

    if (control.key === 'productView') {
      const rowControls = await exerciseProductViewRowControls(page, control, { text: created.name, recordId: created.id });
      outcome.productRowControls = rowControls;
      await attachJson(testInfo, `${control.key}-row-controls`, rowControls);
      expect(rowControls.ok, `${control.label} toggles the product row check circle and changes quantity with +/- buttons: ${JSON.stringify(rowControls)}`).toBeTruthy();
    }

    const openedCreated = await openSpecialistControlRowByText(page, control, created.name, { recordId: created.id });
    outcome.openedCreatedRecord = openedCreated;
    await attachJson(testInfo, `${control.key}-created-record-opened`, openedCreated);
    expect(openedCreated.ok, `open newly created ${control.label} row: ${JSON.stringify(openedCreated)}`).toBeTruthy();
    expect(openedCreated.after?.form?.entity, `${control.label} opened created entity`).toBe(control.expectedEntity);
    expect(openedCreated.after?.form?.id, `${control.label} opened the created record id`).toBe(created.id);

    const recoveredAfterCreatedOpen = await recoverToBookingService({ fsm, page, form, control, device, bookingId: setup.fixture?.bookingId });
    page = fsm.page;
    form = fsm.form;
    outcome.recoveredAfterCreatedOpen = recoveredAfterCreatedOpen;
    await attachJson(testInfo, `${control.key}-created-record-open-recovery`, recoveredAfterCreatedOpen);
    expect(recoveredAfterCreatedOpen.ok, `recover after opening created ${control.label}: ${JSON.stringify(recoveredAfterCreatedOpen)}`).toBeTruthy();
  } else {
  const recoveredAfterNew = await recoverToBookingService({ fsm, page, form, control, device, bookingId: setup.fixture?.bookingId });
  page = fsm.page;
  form = fsm.form;
  outcome.recoveredAfterNew = recoveredAfterNew;
  await attachJson(testInfo, `${control.key}-new-command-recovery`, recoveredAfterNew);
  expect(recoveredAfterNew.ok, `recover after ${control.newCommandLabel}: ${JSON.stringify(recoveredAfterNew)}`).toBeTruthy();
  }

  await attachJson(testInfo, `${control.key}-outcome`, outcome);
  await shot(device, testInfo, `f2-${control.key}-final`);
}

async function exerciseServiceViewRecordFields({ fsm, form }) {
  const serviceHydration = await fsm.controls.hydrateField('msdyn_service');
  const serviceBefore = await form.getAttribute('msdyn_service').catch((e) => ({ ok: false, error: String(e?.message || e) }));
  const durationBefore = await form.getAttribute('msdyn_duration').catch((e) => ({ ok: false, error: String(e?.message || e) }));
  const serviceValue = Array.isArray(serviceBefore.value) ? serviceBefore.value[0] : null;
  if (!serviceBefore.ok || !serviceValue?.id) {
    return { ok: false, reason: 'service-item-not-set', serviceHydration, serviceBefore, durationBefore };
  }

  const durationHydration = await fsm.controls.hydrateField('msdyn_duration');
  const targetMinutes = Number(durationBefore.value) === 60 ? 30 : 60;
  const durationSet = await fsm.field.set('msdyn_duration', targetMinutes);
  const durationAfter = await form.getAttribute('msdyn_duration').catch((e) => ({ ok: false, error: String(e?.message || e) }));
  return {
    ok: Boolean(durationSet.ok && durationAfter.ok && Number(durationAfter.value) === targetMinutes),
    serviceItem: {
      id: String(serviceValue.id || '').replace(/[{}]/g, '').toLowerCase(),
      name: serviceValue.name || null,
      entityType: serviceValue.entityType || serviceValue.entitytype || null,
    },
    serviceHydration,
    durationBefore,
    durationHydration,
    durationSet,
    durationAfter,
    expectedDurationMinutes: targetMinutes,
  };
}

async function openBookingServiceTab({ page, booking, form, fsm, testInfo, control }) {
  let ctx = await form.context().catch(() => ({ ok: false }));
  const fixture = await ensureSpecialistFixture(page, control).catch((e) => ({
    ok: false,
    reason: 'fixture-discovery-threw',
    error: String(e?.message || e),
  }));
  await attachJson(testInfo, `${control.key}-fixture-discovery`, fixture);
  if (fixture.ok) {
    await dismissMobileNavigationOverlays(page);
    const opened = await openBookingById(page, fixture.bookingId);
    const openedContext = await waitForFormContext(form, 'bookableresourcebooking', fixture.bookingId, 45_000);
    expect(opened.ok && openedContext.ok, `open booking with ${control.label} fixture: ${JSON.stringify({ opened, openedContext, fixture })}`).toBeTruthy();
  } else if (control.createFromNewCommand && fixture.attempts?.some((a) => a.bookingId && a.workOrderId)) {
    const target = fixture.attempts.find((a) => a.bookingId && a.workOrderId);
    fixture.ok = true;
    fixture.created = false;
    fixture.childFixture = false;
    fixture.bookingId = target.bookingId;
    fixture.bookingName = target.bookingName || null;
    fixture.workOrderId = target.workOrderId;
    fixture.setupRoute = 'empty-control-create-target-booking';
    await dismissMobileNavigationOverlays(page);
    const opened = await openBookingById(page, fixture.bookingId);
    const openedContext = await waitForFormContext(form, 'bookableresourcebooking', fixture.bookingId, 45_000);
    expect(opened.ok && openedContext.ok, `open booking with empty ${control.label} create target: ${JSON.stringify({ opened, openedContext, fixture })}`).toBeTruthy();
  } else if (!ctx.ok || ctx.entity !== 'bookableresourcebooking') {
    const home = await booking.ensureHome();
    expect(home.ok, `bookings list is reachable when no ${control.label} fixture was found: ${JSON.stringify(fixture)}`).toBeTruthy();
    await expect(page.locator(BOOKING_ROWS).first()).toBeVisible({ timeout: 30_000 });
    await page.locator(BOOKING_ROWS).first().click({ force: true });
  } else {
    await attachJson(testInfo, `${control.key}-current-booking-fallback`, ctx);
  }
  const ready = await waitForFormContext(form, 'bookableresourcebooking', fixture.bookingId || null, 45_000).catch(() => null) ?? await booking.waitForForm?.(45_000) ?? await waitForBookingForm(booking);
  expect(ready.ok, 'booking form is ready').toBeTruthy();
  await fsm.expectNoBlockingDialog(`after opening booking for ${control.label}`);
  const service = await form.openTab('fstab_service');
  expect(service.ok, `Service tab opens: ${JSON.stringify(service)}`).toBeTruthy();
  await scrollSpecialistControlIntoView(page, control);
  const found = await waitForSpecialistControl(page, control);
  expect(found.ok, `${control.label} is available on Service tab: ${JSON.stringify(found)}`).toBeTruthy();
  expect(fixture.ok || found.capabilities?.hasRows, `${control.label} needs a booking fixture row or create target before this todo can close: ${JSON.stringify(fixture)}`).toBeTruthy();
  return { fixture, found };
}

async function recoverToBookingService({ fsm = null, page, form, control, device = null, bookingId = null }) {
  let activePage = page;
  let activeForm = form;
  const reacquire = async (reason) => {
    if (!fsm?.reacquire) return { ok: false, reason: 'reacquire-unavailable', trigger: reason };
    try {
      await fsm.reacquire();
      activePage = fsm.page;
      activeForm = fsm.form;
      return { ok: true, trigger: reason, pageUrl: activePage?.url?.() || null };
    } catch (e) {
      return { ok: false, trigger: reason, error: String(e?.message || e) };
    }
  };
  const safePageWait = async (ms, reason) => {
    if (activePage?.isClosed?.()) return reacquire(`${reason}:page-already-closed`);
    try {
      await activePage.waitForTimeout(ms);
      return { ok: true };
    } catch (e) {
      if (/Target page, context or browser has been closed/i.test(String(e?.message || e))) {
        return reacquire(`${reason}:page-closed`);
      }
      return { ok: false, reason, error: String(e?.message || e) };
    }
  };

  const initialCleanup = await cleanupDirtyFormBeforeNavigation(activePage).catch((e) => ({ ok: false, error: String(e?.message || e) }));
  await activePage.keyboard.press('Escape').catch(() => {});
  let ctx = await activeForm.context().catch(() => ({ ok: false }));
  let reopened = null;
  if ((!ctx.ok || ctx.entity !== 'bookableresourcebooking') && bookingId) {
    reopened = await openBookingById(activePage, bookingId).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    const waited = await waitForFormContext(activeForm, 'bookableresourcebooking', bookingId, 20_000);
    await dismissMobileNavigationOverlays(activePage).catch(() => {});
    ctx = waited.ok ? waited.ctx : await activeForm.context().catch(() => ({ ok: false }));
    reopened = { ...reopened, waited };
  }
  for (let i = 0; i < 2 && (!ctx.ok || ctx.entity !== 'bookableresourcebooking'); i++) {
    await cleanupDirtyFormBeforeNavigation(activePage).catch(() => {});
    await activePage.locator('[aria-label="Back"]').first().click({ force: true }).catch(() => {});
    const wait = await safePageWait(1200, `dom-back-${i + 1}`);
    await dismissMobileNavigationOverlays(activePage).catch(() => {});
    ctx = await activeForm.context().catch(() => ({ ok: false, wait }));
  }
  let nativeBack = null;
  if ((!ctx.ok || ctx.entity !== 'bookableresourcebooking') && device) {
    await cleanupDirtyFormBeforeNavigation(activePage).catch(() => {});
    nativeBack = await runNativeBack(device);
    const wait = await safePageWait(1500, 'native-back');
    await dismissMobileNavigationOverlays(activePage).catch(() => {});
    ctx = await activeForm.context().catch(() => ({ ok: false, wait }));
  }
  if ((!ctx.ok || ctx.entity !== 'bookableresourcebooking') && bookingId) {
    reopened = await openBookingById(activePage, bookingId).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    const waited = await waitForFormContext(activeForm, 'bookableresourcebooking', bookingId, 20_000);
    ctx = waited.ok ? waited.ctx : await activeForm.context().catch(() => ({ ok: false }));
    reopened = { ...reopened, waited };
  }
  if (!ctx.ok || ctx.entity !== 'bookableresourcebooking') return { ok: false, reason: 'booking-form-not-restored', ctx, initialCleanup, nativeBack, reopened };
  const service = await activeForm.openTab('fstab_service').catch((e) => ({ ok: false, error: String(e?.message || e) }));
  await scrollSpecialistControlIntoView(activePage, control).catch(() => {});
  const found = await waitForSpecialistControl(activePage, control, 15_000);
  const finalCleanup = await dismissMobileNavigationOverlays(activePage).catch((e) => ({ ok: false, error: String(e?.message || e) }));
  return { ok: Boolean(service.ok && found.ok), service, found, initialCleanup, finalCleanup, nativeBack, reopened };
}

async function waitForFormContext(form, entityName, id = null, timeoutMs = 20_000) {
  const expectedId = id ? String(id).replace(/[{}]/g, '').toLowerCase() : null;
  const started = Date.now();
  let ctx = null;
  while (Date.now() - started < timeoutMs) {
    ctx = await form.context().catch(() => ({ ok: false }));
    if (ctx.ok && ctx.entity === entityName && (!expectedId || ctx.id === expectedId)) {
      return { ok: true, ctx, elapsedMs: Date.now() - started };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { ok: false, ctx, expected: { entityName, id: expectedId }, elapsedMs: Date.now() - started };
}

async function runNativeBack(device) {
  try {
    device.shell('input keyevent 4');
    return { ok: true, route: 'adb-keyevent-back' };
  } catch (e) {
    return { ok: false, route: 'adb-keyevent-back', error: String(e?.message || e) };
  }
}

async function waitForSpecialistControl(page, control, timeoutMs = 30_000, { requireRows = false } = {}) {
  const started = Date.now();
  let state = null;
  while (Date.now() - started < timeoutMs) {
    state = await readSpecialistControl(page, control).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    if (state.ok && (!requireRows || state.capabilities?.hasRows)) return state;
    await scrollSpecialistControlIntoView(page, control).catch(() => {});
    await page.waitForTimeout(750);
  }
  return state || { ok: false, reason: 'timeout', control: control.key };
}

async function attachControlEvidence(testInfo, name, control) {
  await testInfo.attach(name, { body: renderSpecialistControlMarkdown(control), contentType: 'text/markdown' });
  await attachJson(testInfo, `${name}-json`, control);
}

async function attachJson(testInfo, name, obj) {
  await testInfo.attach(name, { body: JSON.stringify(obj, null, 2), contentType: 'application/json' });
}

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
