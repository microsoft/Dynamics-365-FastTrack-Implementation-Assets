import { test, expect } from './fixtures.mjs';
import {
  arrangeInspectionDispatch,
  dataverseRequest,
  deleteArrangedBooking,
  deleteArrangedInspectionDispatch,
  readFixtureConfig,
} from '../src/lib/index.mjs';
import { normalizeId, openInspectionTask } from '../src/lib/handlers/field-service/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

let fixture;
const PREFIX = 'FSM M4 Types ';

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('renders the Field Service structured Inspection question-type matrix', async ({ fsm }, testInfo) => {
  test.setTimeout(15 * 60_000);
  const evidence = {};
  let arrangement = null;
  let rendered = false;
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
    evidence.hydrated = hydrated;

    const opened = await openInspectionTask({
      fsm,
      bookingId: arrangement.booking.id,
      serviceTaskId: arrangement.serviceTask.id,
      serviceTaskName: arrangement.serviceTask.name,
    });
    expect(opened.ok, diagnostic(opened)).toBeTruthy();
    evidence.opened = opened;

    const titles = [
      'Single line text',
      'Multiline text',
      'Checkbox choices',
      'Radio group',
      'Dropdown',
      'Number',
      'Date and time',
      'Date only',
      'Time only',
      'Barcode',
      'Account lookup',
      'File or image',
      'Dynamic matrix',
    ];
    for (const title of titles) {
      await expect(fsm.page.getByText(title, { exact: true }).first()).toBeVisible({
        timeout: 60_000,
      });
    }
    const inventory = await fsm.page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 && rect.bottom > 0 && rect.right > 0;
      };
      return [...document.querySelectorAll('input,textarea,select,button,[role]')]
        .filter(visible)
        .map((element) => ({
          tag: element.tagName,
          type: element.getAttribute('type'),
          role: element.getAttribute('role'),
          aria: element.getAttribute('aria-label'),
          name: element.getAttribute('name'),
          text: (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
          className: typeof element.className === 'string' ? element.className : null,
        }))
        .filter((item) =>
          item.name?.startsWith('fsm_') ||
          /Single line text|Multiline text|Checkbox choices|Radio group|Dropdown|Number|Date and time|Date only|Time only|Barcode|Account lookup|File or image|Dynamic matrix|Add Row/i.test(
            `${item.aria || ''} ${item.text || ''}`,
          ),
        );
    });
    expect(inventory.length, diagnostic(inventory)).toBeGreaterThan(10);
    const detailedInventory = await fsm.page.evaluate(() => {
      const result = {};
      for (const title of ['Checkbox choices', 'Date and time', 'Account lookup', 'File or image', 'Dynamic matrix']) {
        const heading = [...document.querySelectorAll('h5,[aria-label]')]
          .find((element) => element.getAttribute('aria-label') === title || element.textContent?.trim() === title);
        const root = heading?.closest('.sv_q') || heading?.parentElement?.parentElement || null;
        result[title] = root
          ? [...root.querySelectorAll('input,textarea,select,button,[role]')].map((element) => ({
              tag: element.tagName,
              type: element.getAttribute('type'),
              role: element.getAttribute('role'),
              aria: element.getAttribute('aria-label'),
              name: element.getAttribute('name'),
              value: element.value ?? null,
              text: (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
              className: typeof element.className === 'string' ? element.className : null,
            }))
          : [];
      }
      return result;
    });
    evidence.inventory = inventory;
    evidence.detailedInventory = detailedInventory;
    rendered = true;
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (arrangement && rendered) {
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
        reason: 'render-not-verified',
        bookingId: arrangement?.booking?.id || null,
        serviceTaskId: arrangement?.serviceTask?.id || null,
      };
    }
    await testInfo.attach('m4-inspection-types-render', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

async function cleanupStaleFixtures() {
  const opts = {
    orgUrl: fixture.org?.url,
    tenantId: fixture.org?.tenantId,
    userAgent: 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-types-stale-cleanup)',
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
