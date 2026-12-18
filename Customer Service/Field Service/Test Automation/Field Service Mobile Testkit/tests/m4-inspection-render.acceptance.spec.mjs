import { test, expect } from './fixtures.mjs';
import {
  BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS,
  openSpecialistControlRowByText,
  waitForSpecialistControlRowText,
} from '../src/lib/index.mjs';
import {
  normalizeId,
  waitForInspectionTaskContext,
} from '../src/lib/handlers/field-service/index.mjs';

const bookingId = normalizeId(process.env.FSM_M4_BOOKING_ID);
const serviceTaskId = normalizeId(process.env.FSM_M4_SERVICE_TASK_ID);
const serviceTaskName = process.env.FSM_M4_SERVICE_TASK_NAME ||
  'FSM M4 Inspection - FSM Testkit - Basic Mobile Inspection';

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('opens the arranged M4 Inspection in Field Service Mobile', async ({ fsm }, testInfo) => {
  test.setTimeout(12 * 60_000);
  test.skip(!bookingId, 'Set FSM_M4_BOOKING_ID.');
  test.skip(!serviceTaskId, 'Set FSM_M4_SERVICE_TASK_ID.');

  const initialCleanup = await fsm.cleanupDirtyFormBeforeNavigation();
  expect(initialCleanup.ok, JSON.stringify(initialCleanup)).toBeTruthy();
  const offlineRoute = await fsm.sync.route({ surface: 'offline' });
  expect(offlineRoute.ok, JSON.stringify(offlineRoute)).toBeTruthy();
  const synced = await offlineRoute.handler.checkForUpdates({
    waitForReady: true,
    timeoutMs: 8 * 60_000,
  });
  expect(synced.ok, JSON.stringify(synced)).toBeTruthy();
  const postSyncCleanup = await fsm.cleanupDirtyFormBeforeNavigation();
  expect(postSyncCleanup.ok, JSON.stringify(postSyncCleanup)).toBeTruthy();

  const openedBooking = await fsm.booking.openBookingById(bookingId, 90_000);
  expect(openedBooking.ok, JSON.stringify(openedBooking)).toBeTruthy();
  const serviceTab = await fsm.form.openTab('fstab_service');
  expect(serviceTab.ok, JSON.stringify(serviceTab)).toBeTruthy();

  const row = await waitForSpecialistControlRowText(
    fsm.page,
    BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS.serviceTaskView,
    serviceTaskName,
    60_000,
  );
  expect(row.ok, JSON.stringify(row)).toBeTruthy();
  const openedTask = await openSpecialistControlRowByText(
    fsm.page,
    BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS.serviceTaskView,
    serviceTaskName,
    { recordId: serviceTaskId, timeoutMs: 60_000 },
  );
  expect(openedTask.ok, JSON.stringify(openedTask)).toBeTruthy();

  const context = await waitForInspectionTaskContext(fsm, serviceTaskId, 60_000);
  expect(context.ok, JSON.stringify(context)).toBeTruthy();
  await expect(
    fsm.page.getByText('Is the equipment safe to operate?', { exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    fsm.page.getByText('Technician observation', { exact: true }),
  ).toBeVisible();
  await expect(
    fsm.page.getByText('Meter reading', { exact: true }),
  ).toBeVisible();
  await expect(
    fsm.page.getByText('Inspection outcome', { exact: true }),
  ).toBeVisible();

  const evidence = await fsm.page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 && rect.bottom > 0 && rect.right > 0;
    };
    const roots = [...document.querySelectorAll(
      '[data-id*="msdyn_surveyboundedoutput"],[data-lp-id*="SurveyControl"]',
    )].filter(visible);
    return {
      title: document.title,
      roots: roots.map((element) => ({
        dataId: element.getAttribute('data-id'),
        lpId: element.getAttribute('data-lp-id'),
        text: (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 1000),
      })),
    };
  });
  expect(evidence.roots.length, JSON.stringify(evidence)).toBeGreaterThan(0);
  await testInfo.attach('m4-inspection-render', {
    body: JSON.stringify({ bookingId, serviceTaskId, context, evidence }, null, 2),
    contentType: 'application/json',
  });
});
