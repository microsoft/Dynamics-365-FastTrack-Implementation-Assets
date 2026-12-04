import { test, expect } from './fixtures.mjs';
import {
  arrangeInspectionDispatch,
  dataverseRequest,
  deleteArrangedBooking,
  deleteArrangedInspectionDispatch,
  readFixtureConfig,
} from '../src/lib/index.mjs';
import {
  normalizeId,
  openInspectionTask,
  waitForInspectionResponse,
} from '../src/lib/handlers/field-service/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

let fixture;
const PREFIX = 'FSM M4 Types Answer ';

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('answers structured Inspection types including a dynamic matrix', async ({ fsm }, testInfo) => {
  test.setTimeout(18 * 60_000);
  const expected = {
    fsm_single_line: 'Structured inspection baseline',
    fsm_multiline: 'Line one\nLine two',
    fsm_checkbox: ['Visual', 'Electrical'],
    fsm_radio: 'Monitor',
    fsm_dropdown: 'High',
    fsm_number: 88,
    fsm_barcode: 'FSM-M4-12345',
    fsm_matrix: [
      { item: 'Pump A', status: 'OK', reading: 12 },
      { item: 'Pump B', status: 'Attention', reading: 34 },
    ],
  };
  const evidence = {};
  let arrangement = null;
  let responseVerified = false;
  let primaryError = null;

  try {
    expect((await fsm.network.goOnline()).ok).toBeTruthy();
    const cleanup = await fsm.cleanupDirtyFormBeforeNavigation();
    expect(cleanup.ok, diagnostic(cleanup)).toBeTruthy();
    const sync = await triggerManualSync(fsm, 5 * 60_000);
    expect(sync.ok, diagnostic(sync)).toBeTruthy();
    const staleCleanup = await cleanupStaleFixtures();
    evidence.preflight = { cleanup, sync, staleCleanup };

    arrangement = await arrangeInspectionDispatch({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      resourceId: fixture.resource?.id,
      namePrefix: `${PREFIX}${new Date().toISOString().replace(/[:.]/g, '-')}`,
      templateKind: 'structured',
    });
    evidence.arrangement = arrangement;
    const hydrated = await triggerManualSync(fsm, 5 * 60_000);
    expect(hydrated.ok, diagnostic(hydrated)).toBeTruthy();
    const opened = await openInspectionTask({
      fsm,
      bookingId: arrangement.booking.id,
      serviceTaskId: arrangement.serviceTask.id,
      serviceTaskName: arrangement.serviceTask.name,
    });
    expect(opened.ok, diagnostic(opened)).toBeTruthy();
    evidence.opened = opened;

    await fsm.page.getByRole('textbox', { name: 'Single line text', exact: true })
      .fill(expected.fsm_single_line);
    await fsm.page.getByRole('textbox', { name: 'Multiline text', exact: true })
      .fill(expected.fsm_multiline);
    await fsm.page.getByRole('checkbox', { name: 'Visual', exact: true }).check();
    await fsm.page.getByRole('checkbox', { name: 'Electrical', exact: true }).check();
    await fsm.page.getByRole('radio', { name: 'Monitor', exact: true }).check();
    await fsm.page.locator('select[aria-label="Dropdown"]')
      .selectOption({ label: expected.fsm_dropdown });
    await enterCommittedNumber(
      fsm.page.getByRole('textbox', { name: 'Number', exact: true }),
      expected.fsm_number,
    );
    await fsm.page.locator('input[type="barcode"][aria-label="Barcode"]')
      .fill(expected.fsm_barcode);

    const itemInputs = fsm.page.getByRole('textbox', { name: 'Item', exact: true });
    const statusSelects = fsm.page.locator('select[aria-label="Status"]');
    const readingInputs = fsm.page.getByRole('textbox', { name: 'Reading', exact: true });
    await enterCommittedText(itemInputs.nth(0), expected.fsm_matrix[0].item);
    await statusSelects.nth(0).selectOption({ label: expected.fsm_matrix[0].status });
    await enterCommittedNumber(readingInputs.nth(0), expected.fsm_matrix[0].reading);
    await fsm.page.getByRole('button', { name: 'Add row', exact: true }).click();
    await expect(itemInputs).toHaveCount(2);
    await enterCommittedText(itemInputs.nth(1), expected.fsm_matrix[1].item);
    await statusSelects.nth(1).selectOption({ label: expected.fsm_matrix[1].status });
    await enterCommittedNumber(readingInputs.nth(1), expected.fsm_matrix[1].reading);

    const saved = await fsm.form.save(90_000);
    expect(saved.ok, diagnostic(saved)).toBeTruthy();
    const response = await waitForInspectionResponse({
      fixture,
      serviceTaskId: arrangement.serviceTask.id,
      expected,
      timeoutMs: 60_000,
    });
    expect(response.ok, diagnostic(response)).toBeTruthy();
    responseVerified = true;
    evidence.result = { saved, response };
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (arrangement && responseVerified) {
      evidence.cleanup = await deleteArrangedInspectionDispatch({
        orgUrl: fixture.org?.url,
        tenantId: fixture.org?.tenantId,
        bookingId: arrangement.booking.id,
        serviceTaskId: arrangement.serviceTask.id,
      }).catch((error) => ({
        ok: false,
        error: String(error?.message || error),
      }));
      if (!evidence.cleanup.ok && !primaryError) {
        throw new Error(`Structured Inspection cleanup failed: ${diagnostic(evidence.cleanup)}`);
      }
    } else {
      evidence.cleanup = {
        ok: false,
        skipped: true,
        reason: 'response-not-verified',
        bookingId: arrangement?.booking?.id || null,
        serviceTaskId: arrangement?.serviceTask?.id || null,
      };
    }
    await testInfo.attach('m4-inspection-types-answer', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

async function enterCommittedNumber(locator, value) {
  await locator.click();
  await locator.press('Control+A');
  await locator.pressSequentially(String(value), { delay: 75 });
  await locator.press('Tab');
}

async function enterCommittedText(locator, value) {
  await locator.click();
  await locator.press('Control+A');
  await locator.pressSequentially(String(value), { delay: 50 });
  await locator.press('Tab');
}

async function cleanupStaleFixtures() {
  const opts = {
    orgUrl: fixture.org?.url,
    tenantId: fixture.org?.tenantId,
    userAgent: 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-types-answer-cleanup)',
  };
  const tasks = await dataverseRequest(
    opts,
    '/msdyn_workorderservicetasks?' +
      '$select=msdyn_workorderservicetaskid,msdyn_name&' +
      `$filter=startswith(msdyn_name,'${PREFIX}')&$top=100`,
  );
  const deletedTasks = [];
  for (const row of tasks?.value || []) {
    const id = normalizeId(row.msdyn_workorderservicetaskid);
    if (!id) continue;
    await dataverseRequest(opts, `/msdyn_workorderservicetasks(${id})`, { method: 'DELETE' });
    deletedTasks.push(id);
  }
  const bookings = await dataverseRequest(
    opts,
    '/bookableresourcebookings?' +
      '$select=bookableresourcebookingid,name&' +
      `$filter=startswith(name,'${PREFIX}')&$top=100`,
  );
  const deletedBookings = [];
  for (const row of bookings?.value || []) {
    const id = normalizeId(row.bookableresourcebookingid);
    if (!id) continue;
    await deleteArrangedBooking({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      bookingId: id,
      userAgent: opts.userAgent,
    });
    deletedBookings.push(id);
  }
  return { ok: true, deletedTasks, deletedBookings };
}

async function triggerManualSync(fsm, timeoutMs) {
  const routed = await fsm.sync.route({ surface: 'offline-status' });
  if (!routed.ok) return routed;
  const triggered = await routed.handler.checkForUpdates({
    waitForReady: true,
    timeoutMs,
  });
  const closed = await routed.handler.close();
  return triggered.ok && closed.ok
    ? { ok: true, triggered, closed }
    : { ok: false, reason: 'manual-sync-failed', triggered, closed };
}

function diagnostic(value) {
  return JSON.stringify(value, null, 2);
}
