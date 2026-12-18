import { actionFailure, actionSuccess } from '../core/result.mjs';
import { dataverseRequest } from '../discovery/offline-profile.mjs';
import { decodeInspectionDefinition } from './inspection-template-fixture.mjs';
import { waitForInspectionSurveyState } from '../handlers/field-service/inspection-survey-control.mjs';
import {
  BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS,
  openSpecialistControlRowByText,
  waitForSpecialistControlRowText,
} from '../handlers/field-service/field-service-specialist-controls.mjs';

const INSPECTION_USER_AGENT = 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-inspection-response-oracle)';
const INSPECTION_RETRY_DELAY_MS = 1_000;
const INSPECTION_CONTEXT_POLL_MS = 500;
const INSPECTION_RESPONSE_POLL_MS = 2_000;

export function normalizeId(value) {
  return String(value || '').replace(/[{}]/g, '').trim().toLowerCase();
}

export async function openInspectionTask({
  fsm,
  bookingId,
  serviceTaskId,
  serviceTaskName,
  attempts = 3,
  contextTimeoutMs = 60_000,
  retryDelayMs = INSPECTION_RETRY_DELAY_MS,
} = {}) {
  const attemptResults = [];
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await openInspectionTaskOnce({
        fsm,
        bookingId,
        serviceTaskId,
        serviceTaskName,
        contextTimeoutMs,
      });
      attemptResults.push({ attempt, result });
      if (result.ok) {
        return actionSuccess({
          ...result,
          attempt,
          attempts: attemptResults,
        });
      }
    } catch (error) {
      attemptResults.push({
        attempt,
        error: String(error?.message || error),
        pageClosed: fsm.page?.isClosed?.() || false,
      });
    }
    await resetInspectionOpenState(fsm).catch(() => null);
    if (fsm.page && !fsm.page.isClosed()) {
      await fsm.page.waitForTimeout(retryDelayMs).catch(() => null);
    }
  }
  return actionFailure('inspection-task-open-retries-exhausted', {
    attempts: attemptResults,
    last: attemptResults.at(-1) || null,
  });
}

export async function answerInspection(page, {
  safeToOperate,
  observation,
  meterReading,
  outcome,
}) {
  const radio = page.getByRole('radio', { name: safeToOperate, exact: true });
  await radio.check();
  const observationInput = page.getByRole('textbox', {
    name: 'Technician observation',
    exact: true,
  });
  await observationInput.fill(observation);
  const meterInput = page.getByRole('textbox', {
    name: 'Meter reading',
    exact: true,
  });
  await meterInput.click();
  await meterInput.press('Control+A');
  await meterInput.pressSequentially(String(meterReading), { delay: 100 });
  await meterInput.press('Tab');
  const outcomeSelect = page.locator('select[aria-label="Inspection outcome"]');
  await outcomeSelect.selectOption({ label: outcome });
  return readInspectionAnswers(page);
}

export async function readInspectionAnswers(page) {
  const yes = page.getByRole('radio', { name: 'Yes', exact: true });
  const no = page.getByRole('radio', { name: 'No', exact: true });
  const observation = page.getByRole('textbox', {
    name: 'Technician observation',
    exact: true,
  });
  await observation.waitFor({ state: 'visible', timeout: 30_000 });
  const safeToOperate = await yes.isChecked()
    ? 'Yes'
    : await no.isChecked()
      ? 'No'
      : null;
  return {
    safeToOperate,
    observation: await observation.inputValue(),
    meterReading: await page.getByRole('textbox', {
      name: 'Meter reading',
      exact: true,
    }).inputValue(),
    outcome: await page.locator('select[aria-label="Inspection outcome"]').inputValue(),
  };
}

export async function readInspectionTaskServer({
  fixture,
  serviceTaskId,
  request = dataverseRequest,
  userAgent = INSPECTION_USER_AGENT,
} = {}) {
  return request(
    createInspectionDataverseOptions(fixture, { userAgent }),
    `/msdyn_workorderservicetasks(${normalizeId(serviceTaskId)})?` +
      '$select=msdyn_workorderservicetaskid,_msdyn_inspectionresponseid_value,' +
      'msdyn_percentcomplete,msdyn_surveyboundedoutput',
  );
}

export async function readInspectionResponseServer({
  fixture,
  serviceTaskId,
  request = dataverseRequest,
  userAgent = INSPECTION_USER_AGENT,
} = {}) {
  const task = await readInspectionTaskServer({
    fixture,
    serviceTaskId,
    request,
    userAgent,
  });
  const responseId = normalizeId(task?._msdyn_inspectionresponseid_value);
  if (!responseId) {
    return parseInspectionResponseRecord({
      task,
      responseId: null,
      row: null,
    });
  }
  const row = await request(
    createInspectionDataverseOptions(fixture, { userAgent }),
    `/msdyn_inspectionresponses(${responseId})?` +
      '$select=msdyn_inspectionresponseid,msdyn_name,msdyn_responsejsoncontent,statecode,statuscode',
  );
  return parseInspectionResponseRecord({
    task,
    responseId,
    row,
  });
}

export async function waitForInspectionResponse({
  fixture,
  serviceTaskId,
  expected = {},
  timeoutMs = 60_000,
  intervalMs = INSPECTION_RESPONSE_POLL_MS,
  request = dataverseRequest,
  userAgent = INSPECTION_USER_AGENT,
} = {}) {
  const started = Date.now();
  let evidence = null;
  while (Date.now() - started < timeoutMs) {
    let current;
    try {
      current = await readInspectionResponseServer({
        fixture,
        serviceTaskId,
        request,
        userAgent,
      });
    } catch (error) {
      evidence = {
        transientReadError: String(error?.message || error),
      };
      await delay(intervalMs);
      continue;
    }
    const { task, responseId, row, decoded, answers, decodeError } = current;
    if (responseId) {
      if (decodeError) {
        evidence = {
          task,
          responseId,
          row,
          decodeError,
        };
      }
      if (decoded) {
        evidence = { task, responseId, row, decoded, answers };
        if (matchesInspectionAnswers(answers, expected)) {
          return {
            ok: true,
            responseId,
            answers,
            decoded,
            elapsedMs: Date.now() - started,
          };
        }
      }
    } else {
      evidence = { task, responseId: null };
    }
    await delay(intervalMs);
  }
  return {
    ok: false,
    reason: 'inspection-response-timeout',
    evidence,
    elapsedMs: Date.now() - started,
  };
}

export function collectInspectionAnswerValues(value, answers = {}) {
  if (Array.isArray(value)) {
    for (const item of value) collectInspectionAnswerValues(item, answers);
    return answers;
  }
  if (!value || typeof value !== 'object') return answers;
  for (const [key, child] of Object.entries(value)) {
    if (key.startsWith('fsm_')) {
      answers[key] = child;
    }
    collectInspectionAnswerValues(child, answers);
  }
  return answers;
}

export function inspectionComparable(value) {
  return value && typeof value === 'object'
    ? JSON.stringify(value)
    : String(value ?? '');
}

export function matchesInspectionAnswers(answers = {}, expected = {}) {
  return Object.entries(expected || {}).every(
    ([key, value]) => inspectionComparable(answers[key]) === inspectionComparable(value),
  );
}

export function parseInspectionResponseRecord({
  task = null,
  responseId = null,
  row = null,
} = {}) {
  let decoded = null;
  let decodeError = null;
  if (row?.msdyn_responsejsoncontent != null) {
    try {
      decoded = decodeInspectionDefinition(row.msdyn_responsejsoncontent);
    } catch (error) {
      decodeError = String(error?.message || error);
    }
  }
  return {
    task,
    responseId,
    row,
    decoded,
    answers: decoded ? collectInspectionAnswerValues(decoded) : {},
    decodeError,
  };
}

export async function waitForInspectionTaskContext(fsm, expectedId, timeoutMs = 60_000) {
  const started = Date.now();
  let context = null;
  while (Date.now() - started < timeoutMs) {
    context = await fsm.form.context().catch(() => null);
    if (
      context?.ok &&
      context.entity === 'msdyn_workorderservicetask' &&
      normalizeId(context.id) === normalizeId(expectedId)
    ) {
      return actionSuccess({
        context,
        elapsedMs: Date.now() - started,
      });
    }
    await fsm.page.waitForTimeout(INSPECTION_CONTEXT_POLL_MS).catch(() => null);
  }
  return actionFailure('inspection-task-context-timeout', {
    context,
    elapsedMs: Date.now() - started,
  });
}

async function openInspectionTaskOnce({
  fsm,
  bookingId,
  serviceTaskId,
  serviceTaskName,
  contextTimeoutMs,
}) {
  if (fsm.page?.isClosed?.()) {
    await fsm.reacquire({ timeoutMs: contextTimeoutMs, delayBeforeMs: INSPECTION_RETRY_DELAY_MS });
  }
  const home = await fsm.booking.ensureHome();
  const booking = await fsm.booking.openBookingById(bookingId, 90_000);
  if (!booking.ok) {
    return actionFailure('booking-open-failed', { home, booking });
  }
  const serviceTab = await fsm.form.openTab('fstab_service');
  if (!serviceTab.ok) {
    return actionFailure('service-tab-open-failed', { home, booking, serviceTab });
  }
  const row = await waitForSpecialistControlRowText(
    fsm.page,
    BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS.serviceTaskView,
    serviceTaskName,
    60_000,
  );
  if (!row.ok) {
    return actionFailure('inspection-task-row-unavailable', { home, booking, serviceTab, row });
  }
  const task = await openSpecialistControlRowByText(
    fsm.page,
    BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS.serviceTaskView,
    serviceTaskName,
    { recordId: serviceTaskId, timeoutMs: 60_000 },
  );
  if (!task.ok) {
    return actionFailure('inspection-task-open-failed', { home, booking, serviceTab, row, task });
  }
  const context = await waitForInspectionTaskContext(fsm, serviceTaskId, contextTimeoutMs);
  if (!context.ok) {
    return actionFailure('inspection-task-context-timeout', {
      home,
      booking,
      serviceTab,
      row,
      task,
      context,
    });
  }
  const survey = await waitForInspectionSurveyState(fsm.page, { timeoutMs: 60_000 });
  return survey.ok
    ? actionSuccess({
      home,
      booking,
      serviceTab,
      row,
      task,
      context,
      survey,
    })
    : actionFailure('inspection-survey-ready-timeout', {
      home,
      booking,
      serviceTab,
      row,
      task,
      context,
      survey,
    });
}

async function resetInspectionOpenState(fsm) {
  await fsm.cleanupDirtyFormBeforeNavigation().catch(() => null);
  await fsm.booking.ensureHome().catch(() => null);
  if (fsm.page && !fsm.page.isClosed()) {
    await fsm.page.waitForTimeout(INSPECTION_RETRY_DELAY_MS).catch(() => null);
  }
}

function createInspectionDataverseOptions(fixture, { userAgent = INSPECTION_USER_AGENT } = {}) {
  return {
    orgUrl: fixture?.org?.url,
    tenantId: fixture?.org?.tenantId,
    userAgent,
  };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
