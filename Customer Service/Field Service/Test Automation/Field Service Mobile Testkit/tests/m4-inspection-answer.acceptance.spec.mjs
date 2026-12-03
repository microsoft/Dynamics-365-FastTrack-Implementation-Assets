import { test, expect } from './fixtures.mjs';
import {
  readFixtureConfig,
} from '../src/lib/index.mjs';
import {
  answerInspection,
  normalizeId,
  openInspectionTask,
  waitForInspectionResponse,
} from '../src/lib/handlers/field-service/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

let fixture;
const bookingId = normalizeId(process.env.FSM_M4_BOOKING_ID);
const serviceTaskId = normalizeId(process.env.FSM_M4_SERVICE_TASK_ID);
const serviceTaskName = process.env.FSM_M4_SERVICE_TASK_NAME ||
  'FSM M4 Inspection - FSM Testkit - Basic Mobile Inspection';

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('answers and saves the arranged M4 Inspection', async ({ fsm }, testInfo) => {
  test.setTimeout(12 * 60_000);
  test.skip(!bookingId, 'Set FSM_M4_BOOKING_ID.');
  test.skip(!serviceTaskId, 'Set FSM_M4_SERVICE_TASK_ID.');

  const cleanup = await fsm.cleanupDirtyFormBeforeNavigation();
  expect(cleanup.ok, JSON.stringify(cleanup)).toBeTruthy();
  const opened = await openInspectionTask({
    fsm,
    bookingId,
    serviceTaskId,
    serviceTaskName,
  });
  expect(opened.ok, JSON.stringify(opened)).toBeTruthy();
  const entered = await answerInspection(fsm.page, {
    safeToOperate: 'Yes',
    observation: 'M4 online inspection response',
    meterReading: '42',
    outcome: 'Pass',
  });
  expect(entered).toEqual({
    safeToOperate: 'Yes',
    observation: 'M4 online inspection response',
    meterReading: '42',
    outcome: 'Pass',
  });

  const saved = await fsm.form.save(90_000);
  expect(saved.ok, JSON.stringify(saved)).toBeTruthy();
  const response = await waitForInspectionResponse({
    fixture,
    serviceTaskId,
    expected: {
      fsm_safe_to_operate: 'Yes',
      fsm_observation: 'M4 online inspection response',
      fsm_meter_reading: '42',
      fsm_outcome: 'Pass',
    },
    timeoutMs: 90_000,
  });
  expect(response.ok, JSON.stringify(response)).toBeTruthy();

  await testInfo.attach('m4-inspection-answer', {
    body: JSON.stringify({
      bookingId,
      serviceTaskId,
      opened,
      entered,
      saved,
      response,
    }, null, 2),
    contentType: 'application/json',
  });
});
